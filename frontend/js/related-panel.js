/* ============================================================
   related-panel.js — Shared "Related Documents" side panel
   Calls the FastAPI backend for related documents and LLM rationales.
   ============================================================ */

function getApiBase() {
  return window.API_BASE || 'http://localhost:8000/api';
}

async function getRankings(docId) {
  try {
    const ws = window.Store?.getActiveWorkspace();
    const base = getApiBase();
    const url = ws
      ? `${base}/documents/${docId}/related?workspace_id=${encodeURIComponent(ws.id)}`
      : `${base}/documents/${docId}/related`;
    const res = await fetch(url);
    return await res.json();
  } catch (e) {
    console.error('Related API error:', e);
    return [];
  }
}

async function renderRelatedPanel(docId, container) {
  const doc = Store.getDocument(docId);
  const docTitle = doc ? doc.name : 'Selected document';
  
  // Show loading state
  container.innerHTML = `
    <div style="margin-bottom: var(--space-4); padding-bottom: var(--space-3); border-bottom: 1px solid var(--border-soft);">
      <div style="font-family: var(--font-sans); font-size: var(--text-xs); font-weight:600; letter-spacing:0.1em; text-transform:uppercase; color: var(--text-muted); margin-bottom: var(--space-1);">Comparing to</div>
      <div style="font-family: var(--font-serif); font-size: var(--text-sm); color: var(--text-primary); line-height:1.3;">${escHtml(docTitle)}</div>
    </div>
    <div style="padding: var(--space-4); text-align:center; color: var(--text-muted);">
      <span class="pill-dot" style="animation: pulse 1.5s infinite;"></span> Finding semantic matches...
    </div>
  `;

  const rankings = await getRankings(docId);

  if (!rankings || rankings.length === 0) {
    const docCount = Store.getDocuments().length;
    container.innerHTML = `
      <div class="empty-state">
        <svg class="empty-state-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.2" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z"/>
        </svg>
        <div class="empty-state-title">${docCount <= 1 ? 'Upload more documents' : 'No related documents'}</div>
        <div class="empty-state-sub">${docCount <= 1 ? 'Add at least two documents to see semantic connections.' : 'Select a document node on the graph to see semantic matches.'}</div>
        ${docCount <= 1 ? `<a href="workspace.html" class="btn btn-ghost btn-sm" style="margin-top: var(--space-3);">Upload</a>` : ''}
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div style="margin-bottom: var(--space-4); padding-bottom: var(--space-3); border-bottom: 1px solid var(--border-soft);">
      <div style="font-family: var(--font-sans); font-size: var(--text-xs); font-weight:600; letter-spacing:0.1em; text-transform:uppercase; color: var(--text-muted); margin-bottom: var(--space-1);">Comparing to</div>
      <div style="font-family: var(--font-serif); font-size: var(--text-sm); color: var(--text-primary); line-height:1.3;">${escHtml(docTitle)}</div>
    </div>
    ${rankings.map((rel, idx) => renderRelatedItem(rel, idx)).join('')}
  `;
}

function renderRelatedItem(rel, idx) {
  const hasSnippets = rel.snippets && rel.snippets.length > 0;
  return `
    <div class="related-doc-item" data-doc-id="${rel.id}">
      <div class="related-doc-header" onclick="toggleRelatedSnippets('${rel.id}')">
        <div class="related-doc-rank">${String(idx + 1).padStart(2, '0')}</div>
        <div class="related-doc-info">
          <div class="related-doc-title">${escHtml(rel.title)}</div>
          <div class="score-bar-wrap" style="margin-top:6px; display:flex; align-items:center; gap: 8px;">
            <div style="font-size: var(--text-xs); color: var(--text-muted); font-weight: 500;">Semantic Match:</div>
            <span class="score-num" style="min-width: 45px;">${(rel.score * 100).toFixed(1)}%</span>
            <div class="score-bar-track" style="flex:1;">
              <div class="score-bar-fill" style="width:${(rel.score * 100).toFixed(1)}%"></div>
            </div>
          </div>
        </div>
        ${hasSnippets ? `
          <div class="related-doc-chevron" id="chevron-${rel.id}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M6 9l6 6 6-6"/>
            </svg>
          </div>
        ` : ''}
      </div>
      ${hasSnippets ? `
        <div class="related-doc-snippets" id="snippets-${rel.id}" style="display:block;">
          ${rel.snippets.map(s => `
            <div class="snippet-item">
              <div class="snippet-topic">${escHtml(s.shared_topic)}</div>
              <div class="snippet-quote">${escHtml(s.text)}</div>
            </div>
          `).join('')}
          <a href="document.html?doc=${rel.id}" class="btn btn-ghost btn-sm" style="margin-top:8px; width:100%; justify-content:center;">
            Open Document
          </a>
        </div>
      ` : `
        <div style="margin-top: var(--space-2); padding-left: calc(20px + var(--space-3));">
          <a href="document.html?doc=${rel.id}" class="btn btn-ghost btn-sm">Open →</a>
        </div>
      `}
    </div>
  `;
}

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toggleRelatedSnippets(docId) {
  const snippets = document.getElementById(`snippets-${docId}`);
  const chevron  = document.getElementById(`chevron-${docId}`);
  if (!snippets) return;

  const open = snippets.style.display !== 'none';
  snippets.style.display = open ? 'none' : 'block';
  if (chevron) {
    chevron.style.transform = open ? '' : 'rotate(180deg)';
    chevron.style.transition = 'transform 180ms ease';
  }
}

function setPanelMode(mode, data = {}) {
  const modeBar = document.getElementById('panel-mode-bar');
  const content = document.getElementById('right-panel-content');
  if (!modeBar || !content) return;

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });

  if (mode === 'related') {
    const docs = Store.getDocuments();
    const docId = data.docId || (docs.length > 0 ? docs[0].id : null);
    content.innerHTML = '';
    if (docId) renderRelatedPanel(docId, content);
    else content.innerHTML = '<div class="empty-state">No documents</div>';

  } else if (mode === 'entity' && data.entity) {
    renderEntityPanel(data.entity, content);

  } else {
    content.innerHTML = `
      <div class="empty-state">
        <svg class="empty-state-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.2" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15.042 21.672L13.684 16.6m0 0l-2.51 2.225.569-9.47 5.227 7.917-3.286-.672zm-7.518-.267A8.25 8.25 0 1120.25 10.5M8.288 14.212A5.25 5.25 0 1117.25 10.5"/>
        </svg>
        <div class="empty-state-title">Click a node</div>
        <div class="empty-state-sub">Select an entity or document node in the graph to inspect it here.</div>
      </div>
    `;
  }
}

function renderEntityPanel(entity, container) {
  container.innerHTML = `
    <div style="display:flex; flex-direction:column; gap: var(--space-5);">
      <div>
        <div style="font-family: var(--font-sans); font-size: var(--text-xs); font-weight:600; letter-spacing:0.1em; text-transform:uppercase; color: var(--text-muted); margin-bottom: var(--space-2);">Entity</div>
        <div style="font-family: var(--font-serif); font-size: var(--text-xl); font-weight:400; color: var(--text-primary); line-height:1.2;">${escHtml(entity.label)}</div>
        <div style="margin-top: var(--space-2);">
          <span class="entity-tag entity-${(entity.type || 'concept').toLowerCase()}">${escHtml(entity.type)}</span>
        </div>
      </div>

      <div>
        <div style="font-family: var(--font-sans); font-size: var(--text-xs); font-weight:600; letter-spacing:0.1em; text-transform:uppercase; color: var(--text-muted); margin-bottom: var(--space-3);">Connections</div>
        <div class="stat-block">
          <span class="stat-value">${entity.degree || 0}</span>
          <span class="stat-label">Direct relations</span>
        </div>
      </div>

      ${entity.source ? `
      <div>
        <div style="font-family: var(--font-sans); font-size: var(--text-xs); font-weight:600; letter-spacing:0.1em; text-transform:uppercase; color: var(--text-muted); margin-bottom: var(--space-2);">Source</div>
        <div style="font-size: var(--text-sm); color: var(--accent);">${escHtml(entity.source)}</div>
      </div>
      ` : ''}
    </div>
  `;
}

window.RelatedPanel = { renderRelatedPanel, setPanelMode, renderEntityPanel };
