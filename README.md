# Latticework

> *"Like Obsidian Smart Connections, but for research papers — with a full NLP pipeline, an interactive knowledge graph, and semantic document clustering."*

Latticework is a local-first research workspace designed for academics and researchers. It allows you to upload academic papers (PDF or TXT), automatically extracts named entities and relations using NLP, builds an interactive force-directed knowledge graph, and uncovers semantic connections between your documents — all through a beautiful, editorial-grade web interface.

---

## ✨ Features

- **Automated NLP Pipeline:** Upload documents and let Latticework do the heavy lifting. The built-in pipeline extracts text, runs Named Entity Recognition (NER), and performs dependency parsing to extract relations.
- **Interactive Knowledge Graph:** Visualize your research collection through a force-directed graph. Explore extracted relations, entity semantic similarity, and document-level semantic similarity.
- **Workspace Clustering:** Organize your research into distinct workspaces. The global graph view groups documents around their workspaces in a clean, hub-and-spoke layout.
- **Semantic Search:** Go beyond keyword search. Latticework uses vector embeddings to provide natural language search ranked by semantic similarity.
- **Related Documents:** Instantly discover semantically related documents within your workspace, complete with AI-generated rationales explaining the connection.
- **Editorial UI:** A carefully crafted, typography-driven user interface featuring a warm color palette, serif display fonts, and monospace data displays.

---

## 🗂️ Project Structure

```
Latticework/
├── backend/               # FastAPI Python backend
│   ├── main.py            # API routes and app entry point
│   ├── database.py        # SQLAlchemy + ChromaDB setup
│   ├── pipeline.py        # NLP processing pipeline
│   ├── requirements.txt   # Python dependencies
│   └── .env               # Environment variables (not committed)
└── frontend/              # Static HTML/CSS/JS frontend
    ├── index.html         # Workspaces dashboard
    ├── workspace.html     # Workspace upload & document list
    ├── graph.html         # Knowledge graph explorer
    ├── search.html        # Semantic search
    ├── document.html      # Document detail view
    ├── js/                # JavaScript modules
    └── styles/            # CSS design system
```

---

## 🚀 Quick Start

### Prerequisites

- **Python 3.10+**
- **Node.js / npm** (optional, only for tooling)
- A modern browser (Chrome, Firefox, Edge)

### 1. Clone the repository

```bash
git clone https://github.com/vijay-x-Raj/Latticework.git
cd Latticework
```

### 2. Set up the backend

```bash
cd backend

# Create and activate a virtual environment
python -m venv venv
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Copy the environment template and fill in your values
cp .env.example .env
```

### 3. Configure `.env`

Edit `backend/.env`:

```env
# Optional: OpenAI API key for AI-generated rationales
OPENAI_API_KEY=sk-...

# Database path (defaults to backend/monolith.db)
DATABASE_URL=sqlite:///./latticework.db
```

### 4. Start the backend

```bash
# From the backend/ directory (with venv active):
uvicorn main:app --reload --port 8000
```

The API will be available at `http://localhost:8000`.

### 5. Serve the frontend

```bash
cd ../frontend
python -m http.server 5500
```

Open `http://localhost:5500` in your browser.

---

## 🌐 Deployment

### Backend (e.g. Railway, Render, Fly.io)

The backend is a standard **FastAPI** ASGI app. Deploy with any platform that supports Python:

```bash
# Procfile (for Heroku / Railway)
web: uvicorn main:app --host 0.0.0.0 --port $PORT
```

Set the following environment variables on your platform:
- `OPENAI_API_KEY` — for AI rationale generation
- `DATABASE_URL` — SQLite path or a PostgreSQL URL

### Frontend (e.g. Vercel, Netlify, GitHub Pages)

The frontend is **fully static** (plain HTML/CSS/JS). Deploy by pointing your host at the `frontend/` directory.

Set the API base URL by adding a `config.js` (or via environment injection) that sets:

```js
window.API_BASE = 'https://your-backend-url.com/api';
```

Or, for a quick GitHub Pages deploy:
1. Push to `main`
2. Go to **Settings → Pages → Source: Deploy from branch → `/frontend`**

---

## 🔧 Environment Variables

| Variable | Default | Description |
|---|---|---|
| `OPENAI_API_KEY` | — | OpenAI key for rationale generation (optional) |
| `DATABASE_URL` | `sqlite:///./latticework.db` | SQLAlchemy database URL |
| `CHROMA_PERSIST_DIR` | `./chroma_db` | ChromaDB persistence directory |

---

## 📦 Requirements

See [`backend/requirements.txt`](backend/requirements.txt).

Key dependencies:
- `fastapi` — web framework
- `uvicorn` — ASGI server
- `sqlalchemy` — ORM
- `chromadb` — vector database for embeddings
- `spacy` — NLP pipeline (NER + relation extraction)
- `sentence-transformers` — semantic embeddings
- `pypdf2` — PDF text extraction

---

## 📄 License

MIT License. See [LICENSE](LICENSE) for details.
