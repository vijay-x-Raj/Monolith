/* ============================================================
   store.js — API Client for Backend
   Connects to the FastAPI backend running on localhost:8000
   ============================================================ */

window.API_BASE = window.API_BASE || 'http://localhost:8000/api';

const Store = (() => {

  let workspacesCache = [];
  let documentsCache = [];

  // BUG-04 + GAP-04 FIX: Persist active workspace across page reloads via localStorage
  let activeWorkspaceId = localStorage.getItem('latticework_active_ws') || null;

  // GAP-04 FIX: Expose a `ready` promise so pages can await initial document load
  let _readyResolve;
  const ready = new Promise(resolve => { _readyResolve = resolve; });

  // ── Workspaces ──────────────────────────────────────────────────────────────

  async function fetchWorkspaces() {
    try {
      const res = await fetch(`${window.API_BASE}/workspaces`);
      workspacesCache = await res.json();
      if (!activeWorkspaceId && workspacesCache.length > 0) {
        const active = workspacesCache.find(w => w.active);
        activeWorkspaceId = active?.id || workspacesCache[0].id;
        localStorage.setItem('latticework_active_ws', activeWorkspaceId);
      }
      return workspacesCache;
    } catch (e) {
      console.error('Store.fetchWorkspaces error:', e);
      return [];
    }
  }

  async function createWorkspace(name, description = '') {
    const formData = new FormData();
    formData.append('name', name);
    formData.append('description', description);
    const res = await fetch(`${window.API_BASE}/workspaces`, {
      method: 'POST',
      body: formData,
    });
    const newWs = await res.json();
    await fetchWorkspaces(); // refresh cache
    return newWs;
  }

  async function deleteWorkspace(id) {
    await fetch(`${window.API_BASE}/workspaces/${id}`, { method: 'DELETE' });
    if (activeWorkspaceId === id) {
      activeWorkspaceId = null;
      localStorage.removeItem('latticework_active_ws');
    }
    await fetchWorkspaces();
  }

  function getActiveWorkspace() {
    return workspacesCache.find(w => w.id === activeWorkspaceId) || workspacesCache[0] || null;
  }

  function setActiveWorkspace(id) {
    activeWorkspaceId = id;
    localStorage.setItem('latticework_active_ws', id);
  }

  function getWorkspaces() {
    return workspacesCache;
  }

  // ── Documents ───────────────────────────────────────────────────────────────

  async function fetchDocuments() {
    try {
      const wsId = activeWorkspaceId;
      const url = wsId
        ? `${window.API_BASE}/documents?workspace_id=${encodeURIComponent(wsId)}`
        : `${window.API_BASE}/documents`;
      const res = await fetch(url);
      documentsCache = await res.json();
      window.dispatchEvent(new CustomEvent('latticework:docs-updated'));
      return documentsCache;
    } catch (e) {
      console.error('Store.fetchDocuments error:', e);
      return [];
    }
  }

  /** Fetch a single document directly from the API — bypasses cache.
   *  GAP-04 FIX: Needed when document.html loads fresh (cache is empty). */
  async function fetchDocumentById(id) {
    try {
      const res = await fetch(`${window.API_BASE}/documents/${id}`);
      if (!res.ok) return null;
      const doc = await res.json();
      // Merge into cache
      const idx = documentsCache.findIndex(d => d.id === id);
      if (idx >= 0) documentsCache[idx] = doc;
      else documentsCache.push(doc);
      return doc;
    } catch (e) {
      console.error('Store.fetchDocumentById error:', e);
      return null;
    }
  }

  function getDocuments(workspaceId = null) {
    // BUG-04 FIX: always filter by workspace on the client side too
    const wsId = workspaceId || activeWorkspaceId;
    return wsId ? documentsCache.filter(d => d.workspace_id === wsId) : documentsCache;
  }

  function getDocument(id) {
    return documentsCache.find(d => d.id === id) || null;
  }

  async function deleteDocument(id) {
    await fetch(`${window.API_BASE}/documents/${id}`, { method: 'DELETE' });
    await fetchDocuments();
  }

  function getStats(workspaceId) {
    const docs = getDocuments(workspaceId);
    const totalWords = docs.reduce((s, d) => s + (d.word_count || 0), 0);
    const ready = docs.filter(d => d.status === 'ready').length;
    const entities = docs.reduce((s, d) => s + (d.entity_count || 0), 0);
    const relations = docs.reduce((s, d) => s + (d.relation_count || 0), 0);
    return {
      docCount: docs.length,
      readyCount: ready,
      wordCount: totalWords,
      // Use real extracted entity count; fall back to word-rate estimate if not yet available
      estimatedEntities: entities || Math.floor(totalWords / 20),
      // BUG-05 FIX: use real relation count from API, not fabricated estimate
      relationCount: relations,
    };
  }

  // ── Polling ─────────────────────────────────────────────────────────────────

  // GAP-06 FIX: Track when processing started so we can give up after 10 minutes
  const processingStart = {};

  setInterval(async () => {
    const now = Date.now();
    const processing = documentsCache.filter(d => d.status === 'processing');
    if (processing.length === 0) return;

    // Track start time for each processing doc
    processing.forEach(d => {
      if (!processingStart[d.id]) processingStart[d.id] = now;
    });

    // Stop polling docs stuck for > 10 minutes — treat as errored in UI
    const stillPending = processing.some(d => (now - processingStart[d.id]) < 10 * 60 * 1000);
    if (stillPending) {
      await fetchDocuments();
    }

    // Clean up tracking for docs no longer processing
    const processingIds = new Set(processing.map(d => d.id));
    Object.keys(processingStart).forEach(id => {
      if (!processingIds.has(id)) delete processingStart[id];
    });
  }, 3000);

  // ── Initial load ─────────────────────────────────────────────────────────────

  (async () => {
    await fetchWorkspaces();
    await fetchDocuments();
    _readyResolve(); // signal that the store is ready
  })();

  return {
    // Workspace
    getWorkspaces,
    getActiveWorkspace,
    createWorkspace,
    deleteWorkspace,
    setActiveWorkspace,
    // Documents
    getDocuments,
    getDocument,
    fetchDocumentById,
    deleteDocument,
    fetchDocuments,
    fetchWorkspaces,
    // Stats
    getStats,
    // Ready signal
    ready,
  };

})();

window.Store = Store;
