/* ============================================================
   workspace.js — Workspace Detail / Upload View
   Uploads files to the FastAPI backend.
   ============================================================ */

const STEP_LABELS = ['Parsing', 'NER', 'Rel. Extract.', 'Embedding'];

function getStepStates(doc) {
  if (doc.status === 'ready') return ['done', 'done', 'done', 'done'];
  const step = doc.pipeline_step || 0;
  return STEP_LABELS.map((_, i) => {
    if (step === 0) return 'pending';
    if (i < step - 1) return 'done';
    if (i === step - 1) return 'active';
    return 'pending';
  });
}

function renderStepper(steps) {
  return steps.map((state, i) => `
    <div class="step">
      ${i > 0 ? '<div class="step-arrow"></div>' : ''}
      <span class="step-pill ${state}">${STEP_LABELS[i]}</span>
    </div>
  `).join('');
}

function docStatus(doc) {
  if (doc.status === 'ready') {
    return `<span class="pill pill-ready"><span class="pill-dot"></span>Ready</span>`;
  }
  return `<span class="pill pill-processing"><span class="pill-dot"></span>Processing</span>`;
}

let dateSortDesc = true;

function renderDocTable() {
  const tbody = document.getElementById('doc-tbody');
  if (!tbody) return;

  let docs = [...Store.getDocuments()];
  docs.sort((a, b) => {
    const ta = new Date(a.uploaded || 0).getTime();
    const tb = new Date(b.uploaded || 0).getTime();
    return dateSortDesc ? (tb - ta) : (ta - tb);
  });

  const countEl = document.getElementById('doc-count');
  if (countEl) countEl.textContent = docs.length;

  if (docs.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" style="padding: var(--space-10); text-align:center; color: var(--text-muted); font-size: var(--text-sm);">
          No documents yet — upload some files above.
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = docs.map(doc => {
    const steps = getStepStates(doc);
    return `
      <tr>
        <td>
          <div class="doc-table-name">${escapeHtml(doc.name)}</div>
          <div class="doc-table-meta">${escapeHtml(doc.filename)}</div>
        </td>
        <td class="doc-table-size">${doc.size || '—'}</td>
        <td>
          <div class="stepper">${renderStepper(steps)}</div>
        </td>
        <td>${docStatus(doc)}</td>
        <td style="display:flex; gap: var(--space-2); align-items:center;">
          <a href="document.html?doc=${doc.id}" class="btn btn-ghost btn-sm">View</a>
          <button class="btn btn-icon btn-sm" onclick="deleteDoc('${doc.id}')" title="Delete" style="color:var(--text-muted);">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M3 6h18M19 6l-1 14H6L5 6m5 0V4h4v2"/>
            </svg>
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

async function deleteDoc(id) {
  if (!confirm('Remove this document from the workspace?')) return;
  await Store.deleteDocument(id);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function handleFiles(files) {
  const valid = files.filter(f =>
    f.type === 'application/pdf' ||
    f.name.endsWith('.pdf') ||
    f.type === 'text/plain' ||
    f.name.endsWith('.txt')
  );

  if (valid.length === 0) {
    showUploadError('Please upload PDF or TXT files only.');
    return;
  }

  const zone = document.getElementById('upload-zone');
  if (zone) zone.classList.add('uploading');

  const activeWs = Store.getActiveWorkspace();

  for (const file of valid) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('workspace_id', activeWs ? activeWs.id : 'ws-default');
    
    try {
      const base = window.API_BASE || 'http://localhost:8000/api';
      await fetch(`${base}/documents/upload`, {
        method: 'POST',
        body: formData
      });
      // Fetch immediately to show it in table
      await Store.fetchDocuments();
    } catch (e) {
      console.error('Upload failed:', e);
      showUploadError(`Failed to upload ${file.name}`);
    }
  }

  if (zone) zone.classList.remove('uploading');
}

function showUploadError(msg) {
  const zone = document.getElementById('upload-zone');
  if (!zone) { alert(msg); return; }
  const errEl = document.createElement('div');
  errEl.style.cssText = 'color:#8B2828; font-size:var(--text-sm); margin-top:var(--space-2);';
  errEl.textContent = msg;
  zone.appendChild(errEl);
  setTimeout(() => errEl.remove(), 3000);
}

function initUploadZone() {
  const zone      = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');
  if (!zone || !fileInput) return;

  zone.addEventListener('click', () => fileInput.click());
  zone.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') fileInput.click();
  });
  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('drag-over');
  });
  zone.addEventListener('dragleave', e => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove('drag-over');
  });
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    const files = Array.from(e.dataTransfer.files);
    handleFiles(files);
  });
  fileInput.addEventListener('change', () => {
    const files = Array.from(fileInput.files);
    handleFiles(files);
    fileInput.value = '';
  });
}

function renderWorkspaceMeta() {
  const ws = Store.getActiveWorkspace();
  const stats = Store.getStats(ws?.id);

  const setEl = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  };

  setEl('ws-papers',   stats.docCount);
  setEl('ws-entities', stats.estimatedEntities.toLocaleString());
  setEl('ws-ready',    `${stats.readyCount} / ${stats.docCount}`);

  const titleEl = document.getElementById('ws-page-title') || document.querySelector('.page-title');
  if (titleEl && ws) titleEl.textContent = ws.name;

  const descEl = document.getElementById('ws-page-subtitle') || document.querySelector('.page-subtitle');
  if (descEl && ws) descEl.textContent = ws.description || 'Workspace documents and knowledge base.';

  if (ws) {
    document.title = `${ws.name} — Latticework`;
  }

  const sidebarEl = document.getElementById('sidebar-ws-name');
  if (sidebarEl && ws) sidebarEl.textContent = ws.name;

  const processing = stats.docCount - stats.readyCount;
  const pillEl = document.getElementById('processing-pill');
  if (pillEl) {
    pillEl.style.display = processing > 0 ? '' : 'none';
    pillEl.textContent = `${processing} Processing`;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  renderDocTable();
  initUploadZone();
  renderWorkspaceMeta();

  document.getElementById('btn-sort-date')?.addEventListener('click', () => {
    dateSortDesc = !dateSortDesc;
    renderDocTable();
  });

  window.addEventListener('latticework:docs-updated', () => {
    renderDocTable();
    renderWorkspaceMeta();
  });
});
