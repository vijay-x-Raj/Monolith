/* ============================================================
   dashboard.js — Workspace Dashboard
   Renders workspace cards using real Store data.
   ============================================================ */

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDate(dateStr) {
  if (!dateStr) return '—';
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return dateStr; }
}

function statusPill(status) {
  if (status === 'ready') {
    return `<span class="pill pill-ready"><span class="pill-dot"></span>Ready</span>`;
  }
  return `<span class="pill pill-processing"><span class="pill-dot"></span>Processing</span>`;
}

/* ─── Custom Modal Dialog ─────────────────────────────────── */

function injectModalStyles() {
  if (document.getElementById('modal-styles')) return;
  const style = document.createElement('style');
  style.id = 'modal-styles';
  style.textContent = `
    .modal-backdrop {
      position: fixed; inset: 0; z-index: 1000;
      background: rgba(0,0,0,0.45);
      backdrop-filter: blur(4px);
      display: flex; align-items: center; justify-content: center;
      opacity: 0; transition: opacity 0.2s ease;
    }
    .modal-backdrop.modal-visible { opacity: 1; }
    .modal-box {
      background: var(--surface);
      border: 1px solid var(--border-soft);
      border-radius: var(--radius-md);
      box-shadow: 0 20px 60px rgba(0,0,0,0.3), 0 4px 16px rgba(0,0,0,0.15);
      padding: var(--space-8);
      width: 440px; max-width: calc(100vw - 2rem);
      transform: translateY(12px) scale(0.97);
      transition: transform 0.2s ease, opacity 0.2s ease;
      opacity: 0;
    }
    .modal-backdrop.modal-visible .modal-box {
      transform: translateY(0) scale(1);
      opacity: 1;
    }
    .modal-title {
      font-family: var(--font-serif);
      font-size: var(--text-lg);
      font-weight: 600;
      color: var(--text-primary);
      margin-bottom: var(--space-1);
    }
    .modal-sub {
      font-size: var(--text-sm);
      color: var(--text-muted);
      margin-bottom: var(--space-6);
    }
    .modal-field { margin-bottom: var(--space-4); }
    .modal-label {
      display: block;
      font-size: var(--text-xs);
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--text-muted);
      margin-bottom: var(--space-2);
    }
    .modal-input {
      width: 100%; box-sizing: border-box;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: var(--space-3) var(--space-4);
      font-family: var(--font-sans);
      font-size: var(--text-sm);
      color: var(--text-primary);
      outline: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .modal-input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(31,61,43,0.12);
    }
    .modal-input::placeholder { color: var(--text-muted); }
    .modal-actions {
      display: flex; gap: var(--space-3); justify-content: flex-end;
      margin-top: var(--space-6);
    }
    .modal-error {
      font-size: var(--text-xs);
      color: #c0392b;
      margin-top: var(--space-1);
      min-height: 16px;
    }
    /* Confirm/Delete modal variant */
    .modal-danger-title { color: #c0392b; }
    .btn-danger {
      background: #c0392b; color: #fff;
      border: none; border-radius: var(--radius-sm);
      padding: var(--space-2) var(--space-5);
      font-family: var(--font-sans); font-size: var(--text-sm); font-weight: 500;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    .btn-danger:hover { background: #a93226; }
  `;
  document.head.appendChild(style);
}

/**
 * Show a custom "New Workspace" creation modal.
 * Returns a Promise that resolves with { name, description } or null if cancelled.
 */
function showCreateWorkspaceModal() {
  injectModalStyles();
  return new Promise(resolve => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-title" id="modal-title">New Workspace</div>
        <div class="modal-sub">Create a new research collection to organise your papers.</div>
        <div class="modal-field">
          <label class="modal-label" for="modal-ws-name">Name</label>
          <input id="modal-ws-name" class="modal-input" type="text" placeholder="e.g. Climate Research 2025" maxlength="80" />
          <div class="modal-error" id="modal-name-error"></div>
        </div>
        <div class="modal-field">
          <label class="modal-label" for="modal-ws-desc">Description <span style="font-weight:400;text-transform:none;">(optional)</span></label>
          <input id="modal-ws-desc" class="modal-input" type="text" placeholder="Brief description of this collection" maxlength="200" />
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="modal-cancel">Cancel</button>
          <button class="btn btn-primary" id="modal-create">Create Workspace</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    requestAnimationFrame(() => backdrop.classList.add('modal-visible'));

    const nameInput = backdrop.querySelector('#modal-ws-name');
    const descInput = backdrop.querySelector('#modal-ws-desc');
    const nameError = backdrop.querySelector('#modal-name-error');
    const cancelBtn = backdrop.querySelector('#modal-cancel');
    const createBtn = backdrop.querySelector('#modal-create');

    nameInput.focus();
    nameInput.value = 'New Research Collection';
    nameInput.select();

    function close(result) {
      backdrop.classList.remove('modal-visible');
      setTimeout(() => backdrop.remove(), 220);
      resolve(result);
    }

    cancelBtn.addEventListener('click', () => close(null));
    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(null); });

    nameInput.addEventListener('input', () => { nameError.textContent = ''; });

    createBtn.addEventListener('click', () => {
      const name = nameInput.value.trim();
      if (!name) { nameError.textContent = 'Please enter a workspace name.'; nameInput.focus(); return; }
      close({ name, description: descInput.value.trim() });
    });

    nameInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') createBtn.click();
      if (e.key === 'Escape') close(null);
    });
    descInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') createBtn.click();
      if (e.key === 'Escape') close(null);
    });
  });
}

/**
 * Show a custom confirm/delete modal.
 * Returns a Promise<boolean>.
 */
function showDeleteWorkspaceModal(wsName) {
  injectModalStyles();
  return new Promise(resolve => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="del-modal-title">
        <div class="modal-title modal-danger-title" id="del-modal-title">Delete Workspace</div>
        <div class="modal-sub">Are you sure you want to delete <strong>${escHtml(wsName)}</strong>? This will permanently remove all documents and knowledge graph data in this workspace.</div>
        <div class="modal-actions">
          <button class="btn btn-ghost" id="del-modal-cancel">Cancel</button>
          <button class="btn-danger" id="del-modal-confirm">Delete Workspace</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);
    requestAnimationFrame(() => backdrop.classList.add('modal-visible'));

    const cancelBtn = backdrop.querySelector('#del-modal-cancel');
    const confirmBtn = backdrop.querySelector('#del-modal-confirm');

    function close(result) {
      backdrop.classList.remove('modal-visible');
      setTimeout(() => backdrop.remove(), 220);
      resolve(result);
    }

    cancelBtn.addEventListener('click', () => close(false));
    confirmBtn.addEventListener('click', () => close(true));
    backdrop.addEventListener('click', e => { if (e.target === backdrop) close(false); });
    document.addEventListener('keydown', function handler(e) {
      if (e.key === 'Escape') { close(false); document.removeEventListener('keydown', handler); }
    });
  });
}

/* ─── Create new workspace modal ─────────────────────────── */

let _creatingWorkspace = false; // BUG-05 FIX: prevent double-submit

async function showNewWorkspaceModal() {
  if (_creatingWorkspace) return; // guard against rapid double-click

  const result = await showCreateWorkspaceModal();
  if (!result) return;

  _creatingWorkspace = true;
  const btn = document.querySelector('.btn-primary');
  if (btn) { btn.disabled = true; btn.textContent = 'Creating…'; }

  try {
    // GAP-07 + BUG-05 FIX: properly await createWorkspace before rendering
    const ws = await Store.createWorkspace(result.name, result.description);
    Store.setActiveWorkspace(ws.id);
    renderWorkspaceCards();
    if (btn) { btn.textContent = '✓ Created'; }
  } catch (e) {
    console.error('Failed to create workspace:', e);
    if (btn) { btn.textContent = '✗ Failed'; }
  } finally {
    _creatingWorkspace = false;
    setTimeout(() => {
      if (btn) { btn.disabled = false; btn.textContent = '+ New Workspace'; }
    }, 1500);
  }
}

async function deleteWorkspace(id, name, event) {
  event.stopPropagation(); // don't trigger openWorkspace
  const confirmed = await showDeleteWorkspaceModal(name);
  if (!confirmed) return;
  try {
    await Store.deleteWorkspace(id);
    renderWorkspaceCards();
  } catch (e) {
    console.error('Failed to delete workspace:', e);
  }
}

/* ─── Workspace cards ────────────────────────────────────── */

function renderWorkspaceCards() {
  const grid = document.getElementById('workspace-grid');
  if (!grid) return;

  const workspaces = Store.getWorkspaces();

  // Compute aggregate stats
  let totalDocs = 0, totalEntities = 0, totalRelations = 0;
  workspaces.forEach(ws => {
    const stats = Store.getStats(ws.id);
    totalDocs += stats.docCount;
    totalEntities += stats.estimatedEntities;
    totalRelations += stats.relationCount || 0;
  });

  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setEl('stat-workspaces', workspaces.length);
  setEl('stat-papers',     totalDocs);
  setEl('stat-entities',   totalEntities.toLocaleString());
  setEl('stat-relations',  totalRelations.toLocaleString());

  if (workspaces.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column: 1/-1; padding: var(--space-16);">
        <div class="empty-state-title">No workspaces yet</div>
        <div class="empty-state-sub">Create your first workspace to start uploading documents.</div>
      </div>
    `;
    return;
  }

  const cards = workspaces.map(ws => {
    const stats = Store.getStats(ws.id);
    const docs = Store.getDocuments(ws.id);
    const lastUpdated = docs.length > 0
      ? docs.reduce((latest, d) => d.uploaded > latest ? d.uploaded : latest, docs[0].uploaded)
      : ws.created?.split('T')[0] || '—';
    const wsStatus = stats.readyCount === stats.docCount && stats.docCount > 0 ? 'ready' : 'processing';

    return `
      <article class="card card-interactive workspace-card" onclick="openWorkspace('${ws.id}')">
        <div class="workspace-card-header">
          <div style="flex:1;min-width:0;">
            <div class="workspace-card-name">${escHtml(ws.name)}</div>
            <div class="workspace-card-desc">${escHtml(ws.description || 'No description')}</div>
          </div>
          <div style="display:flex;align-items:flex-start;gap:var(--space-2);flex-shrink:0;">
            <button
              class="btn btn-icon btn-sm ws-action-btn"
              title="Open Graph"
              onclick="openWorkspaceGraph('${ws.id}',event)"
              style="color:var(--accent);border-color:var(--accent-dim);"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <circle cx="5" cy="12" r="2"/><circle cx="19" cy="5" r="2"/><circle cx="19" cy="19" r="2"/>
                <path d="M7 11.3l10-5M7 12.7l10 5"/>
              </svg>
            </button>
            <button
              class="btn btn-icon btn-sm ws-action-btn"
              title="Delete workspace"
              onclick="deleteWorkspace('${ws.id}','${escHtml(ws.name)}',event)"
              style="color:#c0392b;border-color:rgba(192,57,43,0.25);"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M3 6h18M19 6l-1 14H6L5 6m5 0V4h4v2"/>
              </svg>
            </button>
          </div>
        </div>

        <div class="workspace-card-stats">
          <div class="stat-block">
            <span class="stat-label">Papers</span>
            <span class="stat-value">${stats.docCount}</span>
          </div>
          <div class="stat-block">
            <span class="stat-label">Entities</span>
            <span class="stat-value">${stats.estimatedEntities.toLocaleString()}</span>
          </div>
          <div class="stat-block">
            <span class="stat-label">Words</span>
            <span class="stat-value">${(stats.wordCount / 1000).toFixed(0)}K</span>
          </div>
        </div>

        <div class="workspace-card-footer">
          ${statusPill(stats.docCount === 0 ? 'ready' : wsStatus)}
          <span class="workspace-card-time">Updated ${formatDate(lastUpdated)}</span>
          ${ws.active ? '<span class="pill" style="background:var(--accent-dim); color:var(--accent); font-size:var(--text-xs);">Active</span>' : ''}
        </div>
      </article>
    `;
  }).join('');

  // New workspace card
  const newCard = `
    <div class="card workspace-card-new" onclick="showNewWorkspaceModal()">
      <div class="workspace-card-new-icon">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15"/>
        </svg>
      </div>
      <div class="workspace-card-new-label">New Workspace</div>
      <div class="workspace-card-new-sub">Start a new research collection</div>
    </div>
  `;

  grid.innerHTML = cards + newCard;
}

function openWorkspace(id) {
  Store.setActiveWorkspace(id);
  window.location.href = 'workspace.html';
}

function openWorkspaceGraph(id, event) {
  event.stopPropagation();
  Store.setActiveWorkspace(id);
  // Signal that graph.html should open in workspace (not global) view
  sessionStorage.setItem('latticework_graph_view', 'workspace');
  window.location.href = 'graph.html';
}

document.addEventListener('DOMContentLoaded', () => {
  renderWorkspaceCards();
  window.addEventListener('latticework:docs-updated', renderWorkspaceCards);
});
