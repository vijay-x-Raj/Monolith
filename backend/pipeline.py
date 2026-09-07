import time
import spacy
from sqlalchemy.orm import Session
from database import SessionLocal, DocumentDB, EntityDB, RelationDB, collection
import fitz  # PyMuPDF
import re

# Load spaCy model — en_core_web_sm includes dep parser + NER
try:
    nlp = spacy.load("en_core_web_sm")
except OSError:
    import subprocess
    import sys
    subprocess.run([sys.executable, "-m", "spacy", "download", "en_core_web_sm"], check=True)
    nlp = spacy.load("en_core_web_sm")


LABEL_TYPE_MAP = {
    "PERSON": "person",
    "ORG": "org",
    "GPE": "location",
    "LOC": "location",
    "WORK_OF_ART": "concept",
    "PRODUCT": "concept",
    "EVENT": "concept",
    "NORP": "org",
}

ENTITY_LABEL_FILTERS = set(LABEL_TYPE_MAP.keys())


def extract_text_from_pdf(filepath: str) -> str:
    try:
        doc = fitz.open(filepath)
        text = ""
        for page in doc:
            text += page.get_text() + "\n"
        return text.strip()
    except Exception as e:
        print(f"Error extracting PDF: {e}")
        return ""


def get_chunks(text: str, chunk_size: int = 150) -> list:
    """Split text into chunks of ~chunk_size words, respecting sentence boundaries."""
    sentences = re.split(r'(?<=[.!?])\s+', text)
    chunks = []
    buf = []
    wc = 0
    for s in sentences:
        words = len(s.split())
        if wc + words > chunk_size and buf:
            chunks.append(" ".join(buf))
            buf = []
            wc = 0
        buf.append(s)
        wc += words
    if buf:
        chunks.append(" ".join(buf))
    return chunks


def extract_relations(spacy_doc, entity_labels: set) -> list:
    """
    Extract subject-verb-object triples from sentences where both
    subject and object are known entities. Uses spaCy dep parser.
    Returns list of (source_label, relation_type, target_label, sentence_text).

    BUG-01 FIX: Build sent_ents from ent SPANS (not per-token ent_type_).
    In spaCy's IOB encoding only the first token of a multi-token entity
    carries a non-empty ent_type_; inner tokens have ent_type_ == "".
    By iterating sent.ents and mapping every token in the span we correctly
    capture multi-token entities like "Thomas Cormen" or "United States".
    """
    relations = []
    for sent in spacy_doc.sents:
        # Build a lookup of entity spans in this sentence
        # Map every token index -> full entity text for the span
        sent_ents = {}
        for ent in sent.ents:
            if ent.label_ in ENTITY_LABEL_FILTERS:
                for tok in ent:
                    sent_ents[tok.i] = ent.text

        for tok in sent:
            # Look for ROOT verb tokens with both nsubj and dobj/pobj
            if tok.dep_ == "ROOT" and tok.pos_ in ("VERB", "AUX"):
                subj = None
                obj = None
                for child in tok.children:
                    if child.dep_ in ("nsubj", "nsubjpass") and child.i in sent_ents:
                        subj = sent_ents[child.i]
                    if child.dep_ in ("dobj", "pobj", "attr") and child.i in sent_ents:
                        obj = sent_ents[child.i]
                
                if subj and obj and subj != obj:
                    relations.append((
                        subj,
                        tok.lemma_.lower(),
                        obj,
                        sent.text[:300]
                    ))
    return relations


# ──────────────────────────────────────────────────────────────────────────────
# BUG-01 FIX: This is now a SYNCHRONOUS function.
# FastAPI BackgroundTasks.add_task() runs sync functions in a thread pool.
# The previous async def caused the pipeline to silently stall because
# BackgroundTasks doesn't properly drive async coroutines.
# ──────────────────────────────────────────────────────────────────────────────
def process_document_pipeline(doc_id: str, filepath: str, filename: str, workspace_id: str = "ws-default"):
    db: Session = SessionLocal()
    doc_db = db.query(DocumentDB).filter(DocumentDB.id == doc_id).first()
    if not doc_db:
        db.close()
        return

    try:
        # ── Step 1: Parsing ────────────────────────────────────────────────────
        doc_db.pipeline_step = 1
        db.commit()

        if filename.lower().endswith(".pdf"):
            text = extract_text_from_pdf(filepath)
        else:
            try:
                with open(filepath, "r", encoding="utf-8") as f:
                    text = f.read()
            except UnicodeDecodeError:
                with open(filepath, "r", encoding="latin-1") as f:
                    text = f.read()

        if not text.strip():
            raise ValueError(f"No text could be extracted from {filename}")

        word_count = len(text.split())
        doc_db.text = text
        doc_db.word_count = word_count
        db.commit()

        # ── Step 2: NER (Named Entity Recognition) ────────────────────────────
        doc_db.pipeline_step = 2
        db.commit()

        # Process first 50k chars to keep NER fast
        spacy_doc = nlp(text[:50000])

        entities_to_save = []
        seen_labels = set()
        entity_label_set = set()  # for relation filtering

        for ent in spacy_doc.ents:
            if ent.label_ not in ENTITY_LABEL_FILTERS:
                continue
            label = ent.text.strip().replace("\n", " ")
            if len(label) < 3:
                continue
            key = label.lower()
            if key in seen_labels:
                continue
            seen_labels.add(key)
            entity_label_set.add(label)
            mapped_type = LABEL_TYPE_MAP.get(ent.label_, "concept")
            entities_to_save.append(EntityDB(doc_id=doc_id, label=label, type=mapped_type))

        # Limit to top 30 entities per doc
        db.bulk_save_objects(entities_to_save[:30])
        db.commit()

        # ── Step 3: Relation Extraction (dep parser) ──────────────────────────
        # GAP-01 FIX: Real relation extraction using spaCy dependency parser
        doc_db.pipeline_step = 3
        db.commit()

        relations_found = extract_relations(spacy_doc, entity_label_set)
        relations_to_save = []
        seen_pairs = set()

        for src, rel, tgt, sentence in relations_found:
            pair_key = (src.lower(), tgt.lower())
            if pair_key in seen_pairs:
                continue
            seen_pairs.add(pair_key)
            relations_to_save.append(RelationDB(
                doc_id=doc_id,
                source_label=src,
                target_label=tgt,
                relation_type=rel,
                sentence=sentence
            ))

        if relations_to_save:
            db.bulk_save_objects(relations_to_save[:50])  # cap at 50 relations
            db.commit()

        # ── Step 4: Embedding (ChromaDB) ──────────────────────────────────────
        doc_db.pipeline_step = 4
        db.commit()

        chunks = get_chunks(text, 150)
        if chunks:
            # Delete any stale chunks for this doc before re-adding
            try:
                existing = collection.get(where={"doc_id": doc_id})
                if existing and existing["ids"]:
                    collection.delete(ids=existing["ids"])
            except Exception:
                pass

            ids = [f"{doc_id}_chunk_{i}" for i in range(len(chunks))]
            metadatas = [
                {"doc_id": doc_id, "workspace_id": workspace_id, "chunk_idx": i}
                for i in range(len(chunks))
            ]
            # Batch in groups of 500 to avoid Chroma payload limits
            batch = 500
            for start in range(0, len(chunks), batch):
                collection.add(
                    documents=chunks[start:start + batch],
                    metadatas=metadatas[start:start + batch],
                    ids=ids[start:start + batch],
                )

        # ── Mark as ready ─────────────────────────────────────────────────────
        doc_db.status = "ready"
        db.commit()
        print(f"[Pipeline] {doc_id} complete — {word_count} words, "
              f"{len(entities_to_save[:30])} entities, "
              f"{len(relations_to_save[:50])} relations, "
              f"{len(chunks)} chunks")

    except Exception as e:
        import traceback
        print(f"[Pipeline] ERROR for {doc_id}: {e}")
        traceback.print_exc()
        doc_db.status = "error"
        db.commit()
    finally:
        db.close()
