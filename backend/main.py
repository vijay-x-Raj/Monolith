import os
import shutil
import uuid
import time
import re
from datetime import datetime, timedelta
from typing import List, Optional, Dict, Set
from contextlib import asynccontextmanager

from fastapi import FastAPI, Depends, UploadFile, File, BackgroundTasks, Form, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

# ── Load .env FIRST — before importing database (chromadb reads env at import time) ──
_env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
if not os.path.exists(_env_path):
    _env_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
if os.path.exists(_env_path):
    try:
        with open(_env_path, "r", encoding="utf-8") as _f:
            for _line in _f:
                _line = _line.strip()
                if _line and not _line.startswith("#") and "=" in _line:
                    _k, _v = _line.split("=", 1)
                    os.environ.setdefault(_k.strip(), _v.strip().strip('"').strip("'"))
    except Exception:
        pass

from database import get_db, DocumentDB, WorkspaceDB, EntityDB, RelationDB, collection, SessionLocal
from pipeline import process_document_pipeline
from rationale import generate_rationale


UPLOAD_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "uploads")
os.makedirs(UPLOAD_DIR, exist_ok=True)
MAX_FILE_SIZE = 50 * 1024 * 1024  # 50MB


# ──────────────────────────────────────────────────────────────────────────────
# Startup cleanup & Lifespan
# ──────────────────────────────────────────────────────────────────────────────

def startup_cleanup():
    """
    On startup:
    1. Mark documents stuck in 'processing' for > 15 minutes as 'error'.
    2. Remove duplicate workspaces (same name, keep oldest).
    3. Remove duplicate documents (same workspace_id and filename/name, keep newest ready).
    """
    db = SessionLocal()
    try:
        # 1. Stuck documents
        cutoff = datetime.utcnow() - timedelta(minutes=15)
        stuck = db.query(DocumentDB).filter(
            DocumentDB.status == "processing",
            DocumentDB.uploaded < cutoff
        ).all()
        for doc in stuck:
            print(f"[Startup] Marking stuck doc {doc.id} ({doc.name}) as error")
            doc.status = "error"
        if stuck:
            db.commit()

        # 2. Duplicate workspaces: keep oldest per name
        workspaces = db.query(WorkspaceDB).order_by(WorkspaceDB.created).all()
        seen_names = {}
        ws_to_delete = []
        for ws in workspaces:
            key = ws.name.strip().lower()
            if key in seen_names:
                ws_to_delete.append(ws.id)
            else:
                seen_names[key] = ws.id
        for ws_id in ws_to_delete:
            print(f"[Startup] Removing duplicate workspace {ws_id}")
            db.query(WorkspaceDB).filter(WorkspaceDB.id == ws_id).delete()
        if ws_to_delete:
            db.commit()

        # 3. Duplicate documents (ISSUE-04): keep newest ready per workspace & filename
        all_docs = db.query(DocumentDB).order_by(DocumentDB.uploaded.desc()).all()
        seen_docs = {}
        docs_to_delete = []
        for d in all_docs:
            key = (d.workspace_id, (d.filename or d.name).strip().lower())
            if key in seen_docs:
                existing = seen_docs[key]
                if d.status == "ready" and existing.status != "ready":
                    docs_to_delete.append(existing.id)
                    seen_docs[key] = d
                else:
                    docs_to_delete.append(d.id)
            else:
                seen_docs[key] = d

        for did in docs_to_delete:
            print(f"[Startup] Removing duplicate document {did}")
            db.query(DocumentDB).filter(DocumentDB.id == did).delete()
            db.query(EntityDB).filter(EntityDB.doc_id == did).delete()
            db.query(RelationDB).filter(RelationDB.doc_id == did).delete()
            try:
                chunks = collection.get(where={"doc_id": did})
                if chunks and chunks["ids"]:
                    collection.delete(ids=chunks["ids"])
            except Exception:
                pass
        if docs_to_delete:
            db.commit()

    except Exception as e:
        print(f"[Startup] Cleanup error: {e}")
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    startup_cleanup()
    yield


app = FastAPI(title="Monolith API", version="2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ──────────────────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────────────────

def cosine_dist_to_score(dist: float) -> float:
    """
    ChromaDB uses cosine distance in range [0, 2].
    0 = identical vectors, 2 = perfectly opposite.
    Convert to a similarity score in [0, 1].
    """
    return max(0.0, min(1.0, 1.0 - (dist / 2.0)))


def _doc_to_dict(doc: DocumentDB, db: Optional[Session] = None, include_text: bool = False) -> dict:
    entity_count = None
    relation_count = None
    if db:
        try:
            entity_count = db.query(EntityDB).filter(EntityDB.doc_id == doc.id).count()
            relation_count = db.query(RelationDB).filter(RelationDB.doc_id == doc.id).count()
        except Exception:
            pass

    return {
        "id": doc.id,
        "workspace_id": doc.workspace_id,
        "name": doc.name,
        "filename": doc.filename,
        "size": doc.size,
        "uploaded": doc.uploaded.isoformat() if doc.uploaded else None,
        "status": doc.status,
        "pipeline_step": doc.pipeline_step,
        "word_count": doc.word_count,
        "entity_count": entity_count,
        "relation_count": relation_count,
        "text": (doc.text or "") if include_text else "",
    }


def _ws_to_dict(ws: WorkspaceDB) -> dict:
    return {
        "id": ws.id,
        "name": ws.name,
        "description": ws.description or "",
        "created": ws.created.isoformat() if ws.created else None,
        "active": ws.active,
    }


def _jaccard(set_a: set, set_b: set) -> float:
    """Simple Jaccard similarity for entity label sets."""
    if not set_a or not set_b:
        return 0.0
    inter = len(set_a & set_b)
    union = len(set_a | set_b)
    return inter / union if union else 0.0


# ──────────────────────────────────────────────────────────────────────────────
# Workspaces
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/api/workspaces")
def get_workspaces(db: Session = Depends(get_db)):
    ws_list = db.query(WorkspaceDB).order_by(WorkspaceDB.created).all()
    if not ws_list:
        default_ws = WorkspaceDB(
            id="ws-default",
            name="My Research",
            description="Default workspace",
            active=True
        )
        db.add(default_ws)
        db.commit()
        ws_list = [default_ws]
    return [_ws_to_dict(w) for w in ws_list]


@app.post("/api/workspaces")
def create_workspace(
    name: str = Form(...),
    description: str = Form(""),
    db: Session = Depends(get_db)
):
    existing = db.query(WorkspaceDB).filter(
        WorkspaceDB.name == name.strip()
    ).first()
    if existing:
        return _ws_to_dict(existing)

    ws_id = f"ws-{uuid.uuid4().hex[:8]}"
    ws = WorkspaceDB(id=ws_id, name=name.strip(), description=description)
    db.add(ws)
    db.commit()
    return _ws_to_dict(ws)


@app.delete("/api/workspaces/{ws_id}")
def delete_workspace(ws_id: str, db: Session = Depends(get_db)):
    ws = db.query(WorkspaceDB).filter(WorkspaceDB.id == ws_id).first()
    if not ws:
        raise HTTPException(status_code=404, detail="Workspace not found")

    docs = db.query(DocumentDB).filter(DocumentDB.workspace_id == ws_id).all()
    for doc in docs:
        db.query(EntityDB).filter(EntityDB.doc_id == doc.id).delete()
        db.query(RelationDB).filter(RelationDB.doc_id == doc.id).delete()
        try:
            existing = collection.get(where={"doc_id": doc.id})
            if existing and existing["ids"]:
                collection.delete(ids=existing["ids"])
        except Exception:
            pass
        db.delete(doc)
    db.delete(ws)
    db.commit()
    return {"success": True}


# ──────────────────────────────────────────────────────────────────────────────
# Documents
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/api/documents")
def get_documents(
    workspace_id: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """
    ISSUE-07 FIX: Do not include full text in list endpoint (saves MBs per poll).
    """
    q = db.query(DocumentDB).order_by(DocumentDB.uploaded.desc())
    if workspace_id:
        q = q.filter(DocumentDB.workspace_id == workspace_id)
    return [_doc_to_dict(d, db=None, include_text=False) for d in q.all()]


@app.get("/api/documents/{doc_id}")
def get_document(doc_id: str, db: Session = Depends(get_db)):
    """Single document fetch — returns full text, entity/relation counts, and entity list."""
    doc = db.query(DocumentDB).filter(DocumentDB.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")
    result = _doc_to_dict(doc, db=db, include_text=True)
    # BUG-04 FIX: include real extracted entities so mini-graph can use actual NER data
    entities = db.query(EntityDB).filter(EntityDB.doc_id == doc_id).all()
    result["entities"] = [{"label": e.label, "type": e.type} for e in entities]
    return result


@app.post("/api/documents/upload")
async def upload_document(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    workspace_id: str = Form("ws-default"),
    db: Session = Depends(get_db)
):
    # ISSUE-12 FIX: Check file size limit
    file.file.seek(0, os.SEEK_END)
    file_size = file.file.tell()
    file.file.seek(0)
    if file_size > MAX_FILE_SIZE:
        raise HTTPException(status_code=413, detail="File too large. Maximum size is 50 MB.")

    doc_id = f"doc-{uuid.uuid4().hex[:8]}"
    doc_name = (file.filename
                .replace('.pdf', '').replace('.txt', '').replace('.md', '')
                .replace('_', ' ').replace('-', ' ').title())

    # Deduplication check for same file in same workspace
    existing = db.query(DocumentDB).filter(
        DocumentDB.workspace_id == workspace_id,
        DocumentDB.filename == file.filename
    ).first()
    
    if existing:
        if existing.status in ["ready", "processing"]:
            return {"id": existing.id, "name": existing.name, "status": existing.status}
        else:
            db.delete(existing)
            db.commit()

    filepath = os.path.join(UPLOAD_DIR, f"{doc_id}_{file.filename}")
    with open(filepath, "wb") as buffer:
        shutil.copyfileobj(file.file, buffer)

    size_bytes = os.path.getsize(filepath)
    size_mb = size_bytes / (1024 * 1024)
    size_str = f"{size_mb:.1f} MB" if size_mb > 1 else f"{size_bytes / 1024:.0f} KB"

    new_doc = DocumentDB(
        id=doc_id,
        workspace_id=workspace_id,
        name=doc_name,
        filename=file.filename,
        size=size_str,
        status="processing",
        pipeline_step=0,
    )
    db.add(new_doc)
    db.commit()

    background_tasks.add_task(
        process_document_pipeline,
        doc_id, filepath, file.filename, workspace_id
    )

    return {"id": doc_id, "name": doc_name, "status": "processing"}


@app.delete("/api/documents/{doc_id}")
def delete_document(doc_id: str, db: Session = Depends(get_db)):
    doc = db.query(DocumentDB).filter(DocumentDB.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found")

    db.query(EntityDB).filter(EntityDB.doc_id == doc_id).delete()
    db.query(RelationDB).filter(RelationDB.doc_id == doc_id).delete()
    db.delete(doc)
    db.commit()

    try:
        existing = collection.get(where={"doc_id": doc_id})
        if existing and existing["ids"]:
            collection.delete(ids=existing["ids"])
    except Exception:
        pass

    return {"success": True}


# ──────────────────────────────────────────────────────────────────────────────
# Semantic Search
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/api/search")
def search_documents(
    q: str,
    workspace_id: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """
    Hybrid semantic search: Vector search + query concept matching.
    """
    if not q or not q.strip():
        return []

    query_str = q.strip()
    try:
        where_filter = {"workspace_id": workspace_id} if workspace_id else None
        results = collection.query(
            query_texts=[query_str],
            n_results=25,
            where=where_filter,
        )
    except Exception as e:
        print(f"[Search] ChromaDB error: {e}")
        return []

    if not results or not results["ids"] or not results["ids"][0]:
        return []

    distances = results["distances"][0]
    docs_text = results["documents"][0]
    metadatas = results["metadatas"][0]

    # Preload docs
    found_doc_ids = list({meta["doc_id"] for meta in metadatas})
    docs_map = {d.id: d for d in db.query(DocumentDB).filter(DocumentDB.id.in_(found_doc_ids)).all()}

    # Extract query terms for concept relevance
    query_terms = set(re.findall(r'\b\w{3,}\b', query_str.lower()))

    out = []
    seen_docs = set()

    for i in range(len(docs_text)):
        meta = metadatas[i]
        doc_id = meta["doc_id"]
        if doc_id in seen_docs:
            continue

        doc = docs_map.get(doc_id)
        if not doc:
            continue

        seen_docs.add(doc_id)
        score = cosine_dist_to_score(distances[i])
        
        excerpt_text = docs_text[i]
        excerpt_lower = excerpt_text.lower()
        matched_terms = [t for t in query_terms if t in excerpt_lower]
        if matched_terms:
            score = min(1.0, score + 0.04 * len(matched_terms))

        excerpt = excerpt_text[:300] + "…"

        out.append({
            "docId": doc_id,
            "title": doc.name,
            "score": round(score, 3),
            "excerpt": excerpt,
            "source": doc.filename,
            "year": doc.uploaded.year if doc.uploaded else 0,
        })

    return sorted(out, key=lambda x: x["score"], reverse=True)


# ──────────────────────────────────────────────────────────────────────────────
# Related Documents (Smart Connections & Semantic Concept Retrieval)
# ──────────────────────────────────────────────────────────────────────────────

def _get_related_internal(doc_id: str, workspace_id: Optional[str], db: Session, n: int = 10):
    """
    ISSUE-08 FIX: Multi-chunk representative sampling across document.
    Hybrid retrieval combining dense vector similarity with symbolic concept overlap (EntityDB).
    """
    try:
        doc_chunks = collection.get(where={"doc_id": doc_id})
        if not doc_chunks or not doc_chunks["ids"]:
            return []

        all_chunks = doc_chunks["documents"]
        if not all_chunks:
            return []

        # Select representative chunks across the document (up to 6)
        if len(all_chunks) <= 6:
            query_chunks = all_chunks
        else:
            step = max(1, len(all_chunks) // 6)
            indices = list(range(0, len(all_chunks), step))[:6]
            query_chunks = [all_chunks[i] for i in indices]

        if workspace_id:
            where_filter = {
                "$and": [
                    {"workspace_id": {"$eq": workspace_id}},
                    {"doc_id": {"$ne": doc_id}}
                ]
            }
        else:
            where_filter = {"doc_id": {"$ne": doc_id}}

        results = collection.query(
            query_texts=query_chunks,
            n_results=min(25, 10 + n * 2),
            where=where_filter,
        )
    except Exception as e:
        print(f"[Related] ChromaDB error: {e}")
        return []

    if not results or not results["ids"]:
        return []

    # Source document entities
    source_entities = db.query(EntityDB).filter(EntityDB.doc_id == doc_id).all()
    source_concepts = {e.label.lower().strip() for e in source_entities}

    # Aggregate matches per candidate doc
    candidate_matches: Dict[str, list] = {}  # rel_id -> list of (score, query_text, match_text)

    for q_idx in range(len(results["ids"])):
        q_text = query_chunks[q_idx] if q_idx < len(query_chunks) else ""
        ids_list = results["ids"][q_idx]
        distances = results["distances"][q_idx]
        docs_text = results["documents"][q_idx]
        metadatas = results["metadatas"][q_idx]

        for dist, match_text, meta in zip(distances, docs_text, metadatas):
            rel_id = meta["doc_id"]
            if rel_id == doc_id:
                continue

            score = cosine_dist_to_score(dist)
            if rel_id not in candidate_matches:
                candidate_matches[rel_id] = []
            candidate_matches[rel_id].append((score, q_text, match_text))

    if not candidate_matches:
        return []

    # Pre-fetch candidate documents and their entities
    cand_doc_ids = list(candidate_matches.keys())
    cand_docs = {d.id: d for d in db.query(DocumentDB).filter(DocumentDB.id.in_(cand_doc_ids)).all()}
    cand_entities_all = db.query(EntityDB).filter(EntityDB.doc_id.in_(cand_doc_ids)).all()
    
    cand_entities_map: Dict[str, set] = {did: set() for did in cand_doc_ids}
    for e in cand_entities_all:
        cand_entities_map[e.doc_id].add(e.label.lower().strip())

    out = []
    for rel_id, matches in candidate_matches.items():
        rel_doc = cand_docs.get(rel_id)
        if not rel_doc:
            continue

        # Sort matches by vector score descending
        matches.sort(key=lambda x: x[0], reverse=True)
        best_score, best_q, best_match = matches[0]
        
        # Average of top matches for document-level resonance
        top_scores = [m[0] for m in matches[:3]]
        avg_vec_score = sum(top_scores) / len(top_scores)

        # Concept overlap
        cand_concepts = cand_entities_map.get(rel_id, set())
        shared_concepts = source_concepts & cand_concepts
        jaccard = len(shared_concepts) / len(source_concepts | cand_concepts) if (source_concepts | cand_concepts) else 0.0

        # Composite score: 70% vector + 30% concept resonance
        composite_score = min(1.0, 0.70 * avg_vec_score + 0.15 * min(1.0, len(shared_concepts) * 0.2) + 0.15 * jaccard)

        # Topic explanation
        if shared_concepts:
            concept_list = sorted([c.title() for c in shared_concepts])[:3]
            shared_topic = f"Shared Concepts: {', '.join(concept_list)}"
        else:
            shared_topic = generate_rationale(best_q, best_match)

        out.append({
            "id": rel_id,
            "title": rel_doc.name,
            "score": round(composite_score, 3),
            "snippets": [{
                "text": f"…{best_match[:160].strip()}…",
                "shared_topic": shared_topic,
            }],
        })

    return sorted(out, key=lambda x: x["score"], reverse=True)[:n]


@app.get("/api/documents/{doc_id}/related")
def get_related(
    doc_id: str,
    workspace_id: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    doc = db.query(DocumentDB).filter(DocumentDB.id == doc_id).first()
    if not doc:
        return []
    ws_id = workspace_id or doc.workspace_id
    return _get_related_internal(doc_id, ws_id, db, n=6)


# ──────────────────────────────────────────────────────────────────────────────
# Graph Data
# ──────────────────────────────────────────────────────────────────────────────

@app.get("/api/graph")
def get_graph_data(
    workspace_id: Optional[str] = Query(None),
    db: Session = Depends(get_db)
):
    """
    ISSUE-05 FIX: Pre-fetch all entities and relations in single queries (0 SQL in loops).
    ISSUE-06 FIX: Fast concept-aware rationale generation (no blocking external LLM calls).
    Multi-chunk doc-sim evaluation.
    """
    nodes = []
    links = []

    query = db.query(DocumentDB).filter(DocumentDB.status == "ready")
    if workspace_id:
        query = query.filter(DocumentDB.workspace_id == workspace_id)
    docs = query.all()

    if not docs:
        return {"nodes": [], "links": []}

    doc_ids = [d.id for d in docs]

    # If global view, add workspace nodes
    if not workspace_id:
        workspaces = db.query(WorkspaceDB).all()
        for ws in workspaces:
            nodes.append({
                "id": ws.id,
                "label": ws.name,
                "type": "workspace",
                "r": 24,
            })

    # Pre-fetch all entities and relations in bulk
    all_entities = db.query(EntityDB).filter(EntityDB.doc_id.in_(doc_ids)).all()
    all_relations = db.query(RelationDB).filter(RelationDB.doc_id.in_(doc_ids)).all()

    doc_entities: Dict[str, list] = {d: [] for d in doc_ids}
    doc_entity_map: Dict[str, set] = {d: set() for d in doc_ids}
    entity_lookup: Dict[tuple, EntityDB] = {}  # (doc_id, label_lower) -> EntityDB

    for e in all_entities:
        doc_entities[e.doc_id].append(e)
        label_clean = e.label.strip().lower()
        doc_entity_map[e.doc_id].add(label_clean)
        entity_lookup[(e.doc_id, label_clean)] = e

    doc_relations: Dict[str, list] = {d: [] for d in doc_ids}
    for r in all_relations:
        doc_relations[r.doc_id].append(r)

    # 1. Build document and entity nodes + extraction links
    for doc in docs:
        nodes.append({
            "id": doc.id,
            "label": doc.name,
            "type": "document",
            "r": 16,
        })

        if not workspace_id:
            links.append({
                "source": doc.workspace_id,
                "target": doc.id,
                "type": "workspace-link",
            })

        if workspace_id:
            ents = doc_entities.get(doc.id, [])
            for e in ents:
                eid = f"e_{e.id}"
                if not any(n["id"] == eid for n in nodes):
                    nodes.append({
                        "id": eid,
                        "label": e.label.title(),
                        "fullLabel": e.label,
                        "type": e.type,
                        "r": 8,
                    })
                links.append({
                    "source": doc.id,
                    "target": eid,
                    "type": "extracted",
                })

            # Relations within same document
            rels = doc_relations.get(doc.id, [])
            for rel in rels:
                src_ent = entity_lookup.get((doc.id, rel.source_label.strip().lower()))
                tgt_ent = entity_lookup.get((doc.id, rel.target_label.strip().lower()))
                if src_ent and tgt_ent:
                    links.append({
                        "source": f"e_{src_ent.id}",
                        "target": f"e_{tgt_ent.id}",
                        "type": "extracted",
                        "label": rel.relation_type,
                    })

    # 2. Entity similarity edges (cross-doc, Jaccard on entity labels)
    ENTITY_SIM_THRESHOLD = 0.12
    if workspace_id:
        for i in range(len(doc_ids)):
            for j in range(i + 1, len(doc_ids)):
                sim = _jaccard(doc_entity_map[doc_ids[i]], doc_entity_map[doc_ids[j]])
                if sim >= ENTITY_SIM_THRESHOLD:
                    shared = doc_entity_map[doc_ids[i]] & doc_entity_map[doc_ids[j]]
                    for shared_label in list(shared)[:3]:
                        ent_i = entity_lookup.get((doc_ids[i], shared_label))
                        ent_j = entity_lookup.get((doc_ids[j], shared_label))
                        if ent_i and ent_j:
                            links.append({
                                "source": f"e_{ent_i.id}",
                                "target": f"e_{ent_j.id}",
                                "type": "entity-sim",
                                "score": round(sim, 3),
                            })

    # 3. Document similarity edges (cross-doc vector + concept overlap)
    if workspace_id:
        DOC_SIM_THRESHOLD = 0.50
        ws_filter = {"workspace_id": workspace_id}
        seen_pairs: set = set()

        for doc in docs:
            try:
                doc_chunks = collection.get(where={"doc_id": doc.id})
                if not doc_chunks or not doc_chunks["ids"]:
                    continue
                all_chunks = doc_chunks["documents"]
                if not all_chunks:
                    continue

                # Pick 2 representative chunks (start and middle)
                test_chunks = [all_chunks[0]]
                if len(all_chunks) > 2:
                    test_chunks.append(all_chunks[len(all_chunks) // 2])

                results = collection.query(
                    query_texts=test_chunks,
                    n_results=min(10, len(docs) * 3),
                    where=ws_filter,
                )
            except Exception:
                continue

            if not results or not results["ids"]:
                continue

            for q_idx in range(len(results["ids"])):
                for dist, meta in zip(results["distances"][q_idx], results["metadatas"][q_idx]):
                    rel_id = meta["doc_id"]
                    if rel_id == doc.id:
                        continue

                    pair_key = tuple(sorted([doc.id, rel_id]))
                    if pair_key in seen_pairs:
                        continue

                    score = cosine_dist_to_score(dist)
                    if score < DOC_SIM_THRESHOLD:
                        continue

                    seen_pairs.add(pair_key)
                    
                    # Check shared concepts
                    shared = doc_entity_map.get(doc.id, set()) & doc_entity_map.get(rel_id, set())
                    if shared:
                        concept_list = sorted([c.title() for c in shared])[:3]
                        rationale = f"Shared concepts: {', '.join(concept_list)}"
                    else:
                        rationale = "High semantic overlap in algorithmic & conceptual content."

                    links.append({
                        "source": doc.id,
                        "target": rel_id,
                        "type": "doc-sim",
                        "score": round(score, 3),
                        "rationale": rationale,
                    })

    return {"nodes": nodes, "links": links}
