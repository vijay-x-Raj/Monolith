/* ============================================================
   document.js — Document Detail View
   Loads real document from Store by ?doc= URL param.
   Shows inline entity highlights (keyword-based), mini-graph,
   and related panel from Semantic engine.
   ============================================================ */

/* ─── URL param ──────────────────────────────────────────── */

function getDocId() {
  const params = new URLSearchParams(window.location.search);
  return params.get('doc') || params.get('id') || null;
}

/* ─── Keyword extractor for inline highlighting ──────────── */

function extractKeywordsFromText(text, count = 12) {
  const stopWords = new Set(['that','this','with','have','from','they','been','were','will',
    'when','what','your','more','also','some','into','than','then','these','those',
    'about','their','which','there','other','would','could','should','after','before',
    'model','models','learning','training','using','data','based','results']);
  const freq = {};
  const tokens = text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/);
  tokens.forEach(t => {
    if (t.length > 4 && !stopWords.has(t)) freq[t] = (freq[t] || 0) + 1;
  });
  return Object.entries(freq)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([term]) => term);
}

const ENTITY_TYPE_COLORS = ['concept', 'method', 'concept', 'org', 'concept', 'method'];

function highlightKeywordsInText(text, keywords) {
  if (!text || !keywords.length) return escHtml(text || '');

  // Build a regex that matches any of the keywords (word-boundary aware)
  const escaped = keywords.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp(`\\b(${escaped.join('|')})\\b`, 'gi');

  const typeMap = {};
  keywords.forEach((kw, i) => { typeMap[kw.toLowerCase()] = ENTITY_TYPE_COLORS[i % ENTITY_TYPE_COLORS.length]; });

  return text.replace(re, (match) => {
    const type = typeMap[match.toLowerCase()] || 'concept';
    const kId = `kw-${match.toLowerCase().replace(/\s+/g, '-')}`;
    return `<span class="entity entity-${type}" data-id="${kId}" onclick="inspectKeyword('${escHtmlAttr(match)}', '${type}')">${escHtml(match)}</span>`;
  });
}

function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function escHtmlAttr(str) {
  return String(str || '').replace(/'/g, "\\'").replace(/"/g, '&quot;');
}

/* ─── Render document ────────────────────────────────────── */

let currentDoc = null;
let docKeywords = [];

function renderDocument(doc) {
  currentDoc = doc;

  const titleEl   = document.getElementById('doc-title');
  const authorEl  = document.getElementById('doc-authors');
  const bodyEl    = document.getElementById('doc-body');
  const eyebrowEl = document.getElementById('doc-eyebrow');

  const year = new Date(doc.uploaded || Date.now()).getFullYear();

  if (titleEl)   titleEl.textContent  = doc.name || 'Untitled Document';
  if (authorEl)  authorEl.textContent = doc.authors || '';
  if (eyebrowEl) eyebrowEl.textContent = `${year} · ${doc.filename || ''}`;

  // Update page title
  document.title = `${doc.name} — Latticework`;

  const ws = window.Store?.getActiveWorkspace();
  const backText = document.getElementById('doc-back-text');
  if (backText && ws) backText.textContent = ws.name;

  // GAP-03 FIX: Backend returns snake_case field 'word_count' not camelCase
  const wordCount = doc.word_count || 0;
  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setEl('doc-word-count', wordCount.toLocaleString());
  setEl('doc-entities-count', doc.entity_count != null ? doc.entity_count : '—');
  setEl('doc-relations-count', doc.relation_count != null ? doc.relation_count : '—');

  const statusLabel = doc.status === 'ready' ? 'Ready' : (doc.status === 'error' ? 'Error' : 'Processing');
  setEl('doc-status', statusLabel);

  const statusEl = document.getElementById('doc-status');
  if (statusEl) {
    statusEl.classList.toggle('accent', doc.status === 'ready');
    if (doc.status === 'ready') statusEl.style.color = 'var(--accent)';
    else if (doc.status === 'error') statusEl.style.color = '#c92a2a';
    else statusEl.style.color = 'var(--status-processing)';
  }

  if (!bodyEl) return;

  if (doc.status === 'error') {
    bodyEl.innerHTML = `
      <div style="padding: var(--space-8) 0; color: #c92a2a;">
        <h3 style="font-family: var(--font-serif); font-size: var(--text-lg); margin-bottom: var(--space-2);">Document Processing Error</h3>
        <p style="color: var(--text-secondary); font-size: var(--text-sm); line-height: 1.6;">
          This document encountered an error during parsing or embedding. Check the backend logs or re-upload the file.
        </p>
      </div>
    `;
    return;
  }

  if (!doc.text || doc.text.length < 10) {
    bodyEl.innerHTML = `
      <div style="color: var(--text-muted); font-style:italic; padding: var(--space-8) 0;">
        ${doc.status === 'processing' ? 'Document is still being processed…' : 'No text content available for this document.'}
      </div>
    `;
    return;
  }

  // Extract keywords for highlighting
  docKeywords = extractKeywordsFromText(doc.text, 15);

  // Split text into paragraphs and render with highlights
  const paragraphs = doc.text.split(/\n{2,}/).filter(p => p.trim().length > 20);
  const displayParagraphs = paragraphs.slice(0, 40); // cap at 40 paragraphs

  bodyEl.innerHTML = displayParagraphs.map(para => {
    const highlighted = highlightKeywordsInText(para.trim(), docKeywords);
    return `<p>${highlighted}</p>`;
  }).join('');

  if (paragraphs.length > 40) {
    bodyEl.innerHTML += `<p style="color:var(--text-muted); font-style:italic; margin-top: var(--space-6);">… ${paragraphs.length - 40} more paragraphs not shown.</p>`;
  }

  // Entity legend (from extracted keywords)
  renderEntityLegend();
}

function renderEntityLegend() {
  const legend = document.getElementById('entity-legend');
  if (!legend) return;

  const types = [
    { type: 'concept',  label: 'Concept'  },
    { type: 'method',   label: 'Method'   },
    { type: 'org',      label: 'Org'      },
    { type: 'person',   label: 'Person'   },
    { type: 'location', label: 'Location' },
  ];

  legend.innerHTML = types.map(t => `
    <span class="entity-tag entity-${t.type}">${t.label}</span>
  `).join('');
}

/* ─── Entity / keyword inspection ───────────────────────── */

function inspectKeyword(keyword, type) {
  document.querySelectorAll('.entity').forEach(el => {
    el.classList.toggle('selected', el.dataset.id === `kw-${keyword.toLowerCase().replace(/\s+/g, '-')}`);
  });

  window.RelatedPanel?.setPanelMode('entity', {
    entity: {
      label: keyword,
      type: type.charAt(0).toUpperCase() + type.slice(1),
      degree: document.querySelectorAll(`.entity[data-id="kw-${keyword.toLowerCase().replace(/\s+/g, '-')}"]`).length,
      sentences: findSentencesContaining(keyword),
      source: currentDoc?.name || 'Current document',
    },
  });
}

function findSentencesContaining(keyword) {
  if (!currentDoc?.text) return [];
  const sentences = currentDoc.text.split(/[.!?]+/).filter(s => s.trim().length > 20);
  const kw = keyword.toLowerCase();
  return sentences
    .filter(s => s.toLowerCase().includes(kw))
    .slice(0, 2)
    .map(s => `"…${s.trim()}…"`);
}

/* ─── Mini Graph ─────────────────────────────────────────── */

function initMiniGraph(doc) {
  const svg = d3.select('#mini-graph-svg');
  if (svg.empty() || !doc) return;

  const width  = svg.node().clientWidth  || 480;
  const height = 280;

  svg.attr('height', height);

  // BUG-04 FIX: Use real NER entities from doc.entities (returned by API).
  // Fall back to keyword extraction if entities are not yet available.
  const NODE_TYPE_ORDER = ['person', 'org', 'location', 'concept', 'method'];
  let graphNodes;
  if (doc.entities && doc.entities.length > 0) {
    // Use real extracted entities (up to 10, prioritise by type variety)
    const real = doc.entities.slice(0, 10);
    graphNodes = real.map((e, i) => ({
      id: `ent-${i}`,
      label: e.label.length > 16 ? e.label.slice(0, 15) + '…' : e.label,
      type: e.type || 'concept',
      r: 7,
    }));
  } else {
    // Fallback: use frequency-extracted keywords
    const keywords = docKeywords.slice(0, 8);
    graphNodes = keywords.map((kw, i) => ({
      id: `kw-${i}`,
      label: kw.charAt(0).toUpperCase() + kw.slice(1),
      type: ENTITY_TYPE_COLORS[i % ENTITY_TYPE_COLORS.length],
      r: 7 + Math.floor(i / 3),
    }));
  }

  const nodes = [
    { id: doc.id, label: doc.name.slice(0, 20), type: 'document', r: 14 },
    ...graphNodes,
  ];

  const links = graphNodes.map((n) => ({
    source: doc.id,
    target: n.id,
    type: 'extracted',
  }));

  const g = svg.append('g');

  svg.call(d3.zoom()
    .scaleExtent([0.4, 3])
    .on('zoom', e => g.attr('transform', e.transform))
  );

  const sim = d3.forceSimulation(nodes)
    .force('link', d3.forceLink(links).id(d => d.id).distance(65))
    .force('charge', d3.forceManyBody().strength(-120))
    .force('center', d3.forceCenter(width / 2, height / 2))
    .force('collide', d3.forceCollide(d => d.r + 8));

  const nodeColors = {
    document: '#1F3D2B',
    concept: '#4A7C59',
    method: '#8B6E47',
    org: '#7C3AED',
  };

  const link = g.append('g')
    .selectAll('line')
    .data(links)
    .join('line')
    .attr('stroke', '#1F3D2B')
    .attr('stroke-width', 1.2)
    .attr('opacity', 0.45);

  const node = g.append('g')
    .selectAll('g')
    .data(nodes)
    .join('g')
    .style('cursor', 'pointer')
    .on('click', (e, d) => {
      if (d.type !== 'document') {
        inspectKeyword(d.label, d.type);
      }
    });

  node.append('circle')
    .attr('r', d => d.r)
    .attr('fill', d => nodeColors[d.type] || '#6B6B6B')
    .attr('stroke', '#fff')
    .attr('stroke-width', 1.5);

  node.append('text')
    .attr('dy', d => d.r + 11)
    .attr('text-anchor', 'middle')
    .attr('font-size', 9)
    .attr('font-family', "'Inter', sans-serif")
    .attr('fill', '#4A4A4A')
    .text(d => d.label.length > 14 ? d.label.slice(0, 13) + '…' : d.label);

  sim.on('tick', () => {
    link
      .attr('x1', d => d.source.x).attr('y1', d => d.source.y)
      .attr('x2', d => d.target.x).attr('y2', d => d.target.y);
    node.attr('transform', d => `translate(${d.x},${d.y})`);
  });
}

/* ─── Boot ───────────────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', async () => {
  const docId = getDocId();
  let doc = null;

  // GAP-04 FIX: Await Store.ready before trying to read documents.
  // Previously, getDocument() was called synchronously before fetchDocuments()
  // resolved, so the cache was always empty on a fresh page load.
  if (window.Store) {
    await Store.ready;

    if (docId) {
      // Try cache first, then fetch directly from API
      doc = Store.getDocument(docId) || await Store.fetchDocumentById(docId);
    }

    // If no specific doc or not found, fall back to first available
    if (!doc) {
      const docs = Store.getDocuments();
      doc = docs.length > 0 ? docs[0] : null;
    }
  }

  if (doc) {
    renderDocument(doc);
    if (typeof d3 !== 'undefined') initMiniGraph(doc);
    window.RelatedPanel?.setPanelMode('related', { docId: doc.id });
  } else {
    // No documents at all — show empty state
    const bodyEl = document.getElementById('doc-body');
    const titleEl = document.getElementById('doc-title');
    if (titleEl) titleEl.textContent = 'No document selected';
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div style="padding: var(--space-12) 0; text-align:center;">
          <div style="font-family: var(--font-serif); font-size: var(--text-lg); color: var(--text-muted); margin-bottom: var(--space-4);">
            No documents found
          </div>
          <a href="workspace.html" class="btn btn-primary">Upload Documents</a>
        </div>
      `;
    }
    window.RelatedPanel?.setPanelMode('empty', {});
  }

  // Update sidebar workspace
  if (window.Store) {
    const ws = Store.getActiveWorkspace();
    const sidebarEl = document.getElementById('sidebar-ws-name');
    if (sidebarEl && ws) sidebarEl.textContent = ws.name;
  }

  // Panel tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      window.RelatedPanel?.setPanelMode(mode, doc ? { docId: doc.id } : {});
    });
  });
});
