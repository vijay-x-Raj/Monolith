/* ============================================================
   search.js — Semantic Search View
   Calls the FastAPI backend search endpoint.
   ============================================================ */

let currentQuery = '';
let debounceTimer = null;
let currentResults = [];

function getApiBase() {
  return window.API_BASE || 'http://localhost:8000/api';
}

const FALLBACK_SUGGESTIONS = [
  'attention mechanism transformers',
  'dense passage retrieval',
  'hallucination in language models',
  'long context reasoning',
  'contrastive learning embeddings',
];

function renderSuggestions() {
  const list = document.getElementById('suggestions-list');
  if (!list) return;
  list.innerHTML = FALLBACK_SUGGESTIONS.map(s => `
    <button class="suggestion-chip" onclick="runSearch(${JSON.stringify(s)})">${s}</button>
  `).join('');
}

async function runSearch(query) {
  if (!query || !query.trim()) return;
  currentQuery = query.trim();

  const input = document.getElementById('search-input');
  if (input) input.value = currentQuery;

  const docs = Store.getDocuments();

  if (docs.length === 0) {
    showNoDocsState();
    return;
  }

  const readyDocs = docs.filter(d => d.status === 'ready');
  if (readyDocs.length === 0) {
    showProcessingState();
    return;
  }

  const t0 = performance.now();
  try {
    const ws = Store.getActiveWorkspace();
    const base = getApiBase();
    const url = ws
      ? `${base}/search?q=${encodeURIComponent(currentQuery)}&workspace_id=${encodeURIComponent(ws.id)}`
      : `${base}/search?q=${encodeURIComponent(currentQuery)}`;
    const res = await fetch(url);
    currentResults = await res.json();
    const elapsed = Math.round(performance.now() - t0);
    renderResults(currentResults, currentQuery, elapsed);
  } catch (e) {
    console.error("Search failed:", e);
    renderResults([], currentQuery, 0);
  }
}

function showNoDocsState() {
  const container = document.getElementById('search-results');
  const meta = document.getElementById('results-meta');
  if (meta) { meta.textContent = ''; meta.style.display = 'none'; }
  if (!container) return;
  container.innerHTML = `
    <div class="empty-state" style="margin-top: var(--space-12);">
      <svg class="empty-state-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.2" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"/>
      </svg>
      <div class="empty-state-title">No documents yet</div>
      <div class="empty-state-sub">Upload research papers to search across them.</div>
      <a href="workspace.html" class="btn btn-primary" style="margin-top: var(--space-4);">Upload Documents</a>
    </div>
  `;
}

function showProcessingState() {
  const container = document.getElementById('search-results');
  const meta = document.getElementById('results-meta');
  if (meta) { meta.textContent = ''; meta.style.display = 'none'; }
  if (!container) return;
  container.innerHTML = `
    <div class="empty-state" style="margin-top: var(--space-12);">
      <div class="empty-state-title">Documents are processing…</div>
      <div class="empty-state-sub">Wait for embedding to complete before searching.</div>
    </div>
  `;
}

function renderResults(results, query, elapsed) {
  const container = document.getElementById('search-results');
  const meta      = document.getElementById('results-meta');
  const hero      = document.getElementById('search-hero');
  const suggestEl = document.getElementById('search-suggestions');
  const filtersEl = document.getElementById('search-filters');

  if (hero)     hero.style.textAlign = 'left';
  if (suggestEl) suggestEl.style.display = 'none';

  if (meta) {
    meta.style.display = 'block';
    if (results.length === 0) {
      meta.textContent = `No results for "${query}"`;
    } else {
      meta.innerHTML = `
        <span style="font-family: var(--font-mono);">${results.length}</span> results for
        <em>"${escapeHtml(query)}"</em> — <span style="font-family: var(--font-mono);">${elapsed}ms</span>
      `;
    }
  }

  if (filtersEl) {
    filtersEl.style.display = 'flex';
    const docs = Store.getDocuments();
    const chips = ['<div class="chip selected" onclick="filterByDoc(null, this)">All papers</div>'];
    docs.forEach(doc => {
      chips.push(`<div class="chip" onclick="filterByDoc('${doc.id}', this)">${escapeHtml(doc.name.slice(0, 30))}</div>`);
    });
    filtersEl.innerHTML = chips.join('');
  }

  if (!container) return;

  if (results.length === 0) {
    container.innerHTML = `
      <div class="empty-state" style="margin-top: var(--space-8);">
        <div class="empty-state-title">No matches found</div>
        <div class="empty-state-sub">Try different keywords, or check that your documents are fully processed.</div>
      </div>
    `;
    return;
  }

  container.innerHTML = results.map((r, idx) => `
    <article class="card result-card card-interactive" onclick="window.location.href='document.html?doc=${r.docId}'">
      <div class="result-card-header">
        <div class="result-card-rank">${String(idx + 1).padStart(2, '0')}</div>
        <div class="result-card-title">${escapeHtml(r.title)}</div>
        <div class="result-card-score">
          <span class="score-num">${r.score.toFixed(3)}</span>
          <div class="score-bar-track" style="width:64px;">
            <div class="score-bar-fill" style="width:${(r.score * 100).toFixed(1)}%;"></div>
          </div>
        </div>
      </div>
      <div class="result-card-excerpt">${escapeHtml(r.excerpt)}</div>
      <div class="result-card-source">
        <span class="entity-tag entity-concept">${r.year}</span>
        <span class="result-card-source-label">${escapeHtml(r.source)}</span>
      </div>
    </article>
  `).join('');
}

let currentDocFilter = null;

function filterByDoc(docId, chipEl) {
  currentDocFilter = docId;
  document.querySelectorAll('.search-filters .chip').forEach(c => c.classList.remove('selected'));
  if (chipEl) chipEl.classList.add('selected');

  if (!currentQuery) return;
  
  let filtered = currentResults;
  if (docId) filtered = currentResults.filter(r => r.docId === docId);
  renderResults(filtered, currentQuery, 0);
}

function initLiveSearch(input) {
  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = input.value.trim();
    if (!q) return;
    debounceTimer = setTimeout(() => runSearch(q), 400);
  });
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initSearch() {
  const form  = document.getElementById('search-form');
  const input = document.getElementById('search-input');
  if (!form || !input) return;

  form.addEventListener('submit', e => {
    e.preventDefault();
    const q = input.value.trim();
    if (q) runSearch(q);
  });

  initLiveSearch(input);
  renderSuggestions();

  window.addEventListener('latticework:docs-updated', () => {
    if (currentQuery) runSearch(currentQuery);
  });

  const ws = Store.getActiveWorkspace();
  const sidebarEl = document.getElementById('sidebar-ws-name');
  if (sidebarEl && ws) sidebarEl.textContent = ws.name;
}

document.addEventListener('DOMContentLoaded', initSearch);
