import os
import chromadb
from sqlalchemy import create_engine, Column, String, Integer, Text, Boolean, DateTime
from sqlalchemy.orm import declarative_base, sessionmaker
from datetime import datetime

# --- SQLite Setup for Metadata ---
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "monolith.db")
engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


class WorkspaceDB(Base):
    __tablename__ = "workspaces"
    id = Column(String, primary_key=True, index=True)
    name = Column(String, index=True)
    description = Column(String, default="")
    created = Column(DateTime, default=datetime.utcnow)
    active = Column(Boolean, default=False)


class DocumentDB(Base):
    __tablename__ = "documents"
    id = Column(String, primary_key=True, index=True)
    workspace_id = Column(String, index=True)
    name = Column(String)
    filename = Column(String)
    size = Column(String)
    uploaded = Column(DateTime, default=datetime.utcnow)
    status = Column(String, default="processing")
    pipeline_step = Column(Integer, default=0)
    text = Column(Text, default="")
    word_count = Column(Integer, default=0)


class EntityDB(Base):
    __tablename__ = "entities"
    id = Column(Integer, primary_key=True, autoincrement=True)
    doc_id = Column(String, index=True)
    label = Column(String)
    type = Column(String)


class RelationDB(Base):
    """Entity-entity relations extracted by the NLP pipeline via dependency parsing."""
    __tablename__ = "relations"
    id = Column(Integer, primary_key=True, autoincrement=True)
    doc_id = Column(String, index=True)
    source_label = Column(String)   # subject entity label
    target_label = Column(String)   # object entity label
    relation_type = Column(String)  # root verb / relation
    sentence = Column(Text, default="")  # source sentence for provenance


# Create all tables (idempotent — safe to run on existing DB)
Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# --- ChromaDB Setup for Vector Embeddings ---
# Uses default embedding: all-MiniLM-L6-v2 managed by Chroma
# Cosine distance metric: range [0, 2]; 0 = identical, 2 = opposite
CHROMA_PATH = os.path.join(BASE_DIR, "chroma_data")
chroma_client = chromadb.PersistentClient(path=CHROMA_PATH)
collection = chroma_client.get_or_create_collection(
    name="monolith_docs",
    metadata={"hnsw:space": "cosine"},
)

