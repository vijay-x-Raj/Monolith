/* ============================================================
   graph.js — D3.js Force-Directed Knowledge Graph
   Fetches graph data (documents, entities, similarity edges)
   from FastAPI backend and renders it with tooltips.
   ============================================================ */

const NODE_COLORS = {
  document: '#1F3D2B',
  workspace: '#0f172a',
  concept:  '#4A7C59',
  method:   '#8B6E47',
  person:   '#2563EB',
  org:      '#7C3AED',
  location: '#C2410C',
};

const EDGE_STYLES = {
  'extracted':  { stroke: '#1F3D2B', dasharray: 'none',  width: 1.5 },
  'entity-sim': { stroke: '#8B6E47', dasharray: '5,3',   width: 1.5 },
  'doc-sim':    { stroke: '#4A7C59', dasharray: '2,4',   width: 3   },
  'workspace-link': { stroke: '#cbd5e1', dasharray: 'none', width: 2 },
};

let graphZoom = null;
let svgRoot = null;
let graphG = null;
let simulation = null;
let graphData = null;
let nodeSelection = null;
let linkSelection = null;
let tooltip = null;

let isGlobalView = false;

// If navigated here via "Open Graph" from dashboard, always start in workspace view
if (sessionStorage.getItem('latticework_graph_view') === 'workspace') {
  isGlobalView = false;
  sessionStorage.removeItem('latticework_graph_view');
}

async function fetchGraphData() {
  try {
    const ws = Store.getActiveWorkspace();
    const base = window.API_BASE || 'http://localhost:8000/api';
    const url = (ws && !isGlobalView)
      ? `${base}/graph?workspace_id=${encodeURIComponent(ws.id)}` 
      : `${base}/graph`;
    const res = await fetch(url);
    return await res.json();
  } catch (e) {
    console.error('Failed to fetch graph data:', e);
    return { nodes: [], links: [] };
  }
}

async function initGraph() {
  const svg = d3.select('#graph-svg');
  if (svg.empty()) return;

  svgRoot = svg;
  
  // Create tooltip div
  tooltip = d3.select('body').append('div')
    .attr('class', 'graph-tooltip')
    .style('position', 'absolute')
    .style('background', 'var(--surface)')
    .style('border', '1px solid var(--border-soft)')
    .style('padding', 'var(--space-2) var(--space-3)')
    .style('border-radius', 'var(--radius-sm)')
    .style('box-shadow', '0 4px 6px -1px rgba(0, 0, 0, 0.1)')
    .style('pointer-events', 'none')
    .style('opacity', 0)
    .style('z-index', 100)
    .style('font-size', 'var(--text-xs)')
    .style('max-width', '250px');

  const container = document.getElementById('graph-canvas-area');
  const width  = container.clientWidth  || 800;
  const height = container.clientHeight || 600;

  graphData = await fetchGraphData();

  const emptyState = document.getElementById('graph-empty-state');
  if (emptyState) {
    emptyState.style.display = graphData.nodes.length === 0 ? 'flex' : 'none';
  }
  if (graphData.nodes.length === 0) return;

  graphG = svg.append('g').attr('class', 'graph-g');

  graphZoom = d3.zoom()
    .scaleExtent([0.15, 5])
    .on('zoom', e => graphG.attr('transform', e.transform));

  svg.call(graphZoom);

  svg.on('click', (e) => {
    if (e.target === svg.node() || e.target.tagName === 'rect') {
      clearSelection();
      const firstDoc = graphData.nodes.find(n => n.type === 'document');
      if (firstDoc) window.RelatedPanel?.setPanelMode('related', { docId: firstDoc.id });
    }
  });

  svg.append('defs').append('marker')
    .attr('id', 'arrow')
    .attr('viewBox', '0 -4 8 8')
    .attr('refX', 14).attr('refY', 0)
    .attr('markerWidth', 6).attr('markerHeight', 6)
    .attr('orient', 'auto')
    .append('path')
    .attr('d', 'M0,-4L8,0L0,4')
    .attr('fill', '#1F3D2B')
    .attr('opacity', 0.5);

  simulation = d3.forceSimulation(graphData.nodes)
    .force('link', d3.forceLink(graphData.links)
      .id(d => d.id)
      .distance(d => d.type === 'workspace-link' ? 120 : d.type === 'doc-sim' ? 150 : d.type === 'entity-sim' ? 75 : 50)
      .strength(d => d.type === 'workspace-link' ? 1.0 : d.type === 'doc-sim' ? 0.4 : 0.8)
    )
    .force('charge', d3.forceManyBody().strength(d => d.type === 'workspace' ? -700 : d.type === 'document' ? -200 : -75))
    .force('center', d3.forceCenter(width / 2, height / 2))
    .force('x', d3.forceX(width / 2).strength(0.01))
    .force('y', d3.forceY(height / 2).strength(0.01))
    .force('collide', d3.forceCollide(d => (d.type === 'workspace' ? 34 : d.type === 'document' ? 24 : 14) + 10));

  // Edges
  linkSelection = graphG.append('g').attr('class', 'edges')
    .selectAll('line')
    .data(graphData.links)
    .join('line')
    .attr('class', d => `edge ${d.type}`)
    .attr('stroke', d => EDGE_STYLES[d.type]?.stroke || '#ccc')
    .attr('stroke-width', d => EDGE_STYLES[d.type]?.width || 1)
    .attr('stroke-dasharray', d => {
      const da = EDGE_STYLES[d.type]?.dasharray;
      return da && da !== 'none' ? da : null;
    })
    .attr('opacity', 0.6)
    .on('mouseover', (e, d) => {
      if (d.type === 'doc-sim' && d.rationale) {
        d3.select(e.currentTarget).attr('stroke-width', EDGE_STYLES[d.type].width + 2).attr('opacity', 1);
        tooltip.transition().duration(200).style('opacity', .9);
        tooltip.html(`<strong>Similarity: ${(d.score*100).toFixed(0)}%</strong><br/>${d.rationale}`)
          .style('left', (e.pageX + 10) + 'px')
          .style('top', (e.pageY - 28) + 'px');
      }
    })
    .on('mouseout', (e, d) => {
      if (d.type === 'doc-sim') {
        d3.select(e.currentTarget).attr('stroke-width', EDGE_STYLES[d.type].width).attr('opacity', 0.6);
        tooltip.transition().duration(500).style('opacity', 0);
      }
    });

  // Nodes
  nodeSelection = graphG.append('g').attr('class', 'nodes')
    .selectAll('g')
    .data(graphData.nodes)
    .join('g')
    .attr('class', 'node-g')
    .call(d3.drag()
      .on('start', dragStart)
      .on('drag',  dragged)
      .on('end',   dragEnd)
    )
    .on('click', (e, d) => {
      e.stopPropagation();
      selectNode(d);
    });

  nodeSelection.append('circle')
    .attr('class', 'node-circle')
    .attr('r', d => d.type === 'workspace' ? 32 : (d.type === 'document' ? 22 : 12))
    .attr('fill', d => NODE_COLORS[d.type] || '#6B6B6B')
    .attr('opacity', d => (d.type === 'document' || d.type === 'workspace') ? 1 : 0.82)
    .attr('stroke', '#fff')
    .attr('stroke-width', 2);

  nodeSelection.append('text')
    .attr('class', 'node-label')
    .attr('dy', d => (d.type === 'workspace' ? 32 : (d.type === 'document' ? 22 : 12)) + 14)
    .attr('text-anchor', 'middle')
    .text(d => d.label.length > 20 ? d.label.slice(0, 19) + '…' : d.label)
    .attr('fill', '#4A4A4A')
    .attr('font-size', d => d.type === 'workspace' ? 13 : (d.type === 'document' ? 11 : 10))
    .attr('font-weight', d => d.type === 'workspace' ? 'bold' : 'normal')
    .attr('font-family', "'Inter', sans-serif");

  simulation.on('tick', () => {
    linkSelection
      .attr('x1', d => d.source.x)
      .attr('y1', d => d.source.y)
      .attr('x2', d => d.target.x)
      .attr('y2', d => d.target.y);
    nodeSelection.attr('transform', d => `translate(${d.x},${d.y})`);
  });

  updateStats();
  renderDocFilterList();

  const firstDoc = graphData.nodes.find(n => n.type === 'document');
  if (firstDoc) {
    window.RelatedPanel?.setPanelMode('related', { docId: firstDoc.id });
  } else {
    window.RelatedPanel?.setPanelMode('empty', {});
  }

  if (!window._graphEventsBound) {
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => {
      svgRoot.transition().duration(300).call(graphZoom.scaleBy, 1.4);
    });
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => {
      svgRoot.transition().duration(300).call(graphZoom.scaleBy, 0.7);
    });
    document.getElementById('btn-fit')?.addEventListener('click', fitGraph);
    window._graphEventsBound = true;
  }
}

function fitGraph() {
  if (!svgRoot || !graphG || !graphData || !graphData.nodes.length) return;
  const container = document.getElementById('graph-canvas-area');
  const w = container.clientWidth || 800;
  const h = container.clientHeight || 600;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  graphData.nodes.forEach(d => {
    if (d.x != null && d.y != null && !isNaN(d.x) && !isNaN(d.y)) {
      if (d.x < minX) minX = d.x;
      if (d.x > maxX) maxX = d.x;
      if (d.y < minY) minY = d.y;
      if (d.y > maxY) maxY = d.y;
    }
  });

  if (!isFinite(minX) || !isFinite(maxX)) {
    svgRoot.transition().duration(600).call(
      graphZoom.transform,
      d3.zoomIdentity.translate(w / 2, h / 2).scale(0.8)
    );
    return;
  }

  const padding = 60;
  const dx = (maxX - minX) + padding * 2;
  const dy = (maxY - minY) + padding * 2;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const scale = Math.min(2.0, Math.max(0.15, Math.min(w / dx, h / dy)));

  svgRoot.transition().duration(600).call(
    graphZoom.transform,
    d3.zoomIdentity.translate(w / 2 - scale * cx, h / 2 - scale * cy).scale(scale)
  );
}

function updateStats() {
  if (!graphData) return;
  const docNodes = graphData.nodes.filter(n => n.type === 'document').length;
  const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
  setEl('stat-nodes', graphData.nodes.length);
  setEl('stat-edges', graphData.links.length);
  setEl('stat-docs', docNodes);
  setEl('graph-info', `${graphData.nodes.length} nodes · ${graphData.links.length} edges`);
}

function renderDocFilterList() {
  const container = document.getElementById('doc-filter-list');
  if (!container || !graphData) return;
  const docNodes = graphData.nodes.filter(n => n.type === 'document');
  container.innerHTML = docNodes.map(d => `
    <label class="check-item">
      <input type="checkbox" class="filter-check doc-filter" checked data-doc="${d.id}"/>
      ${d.label}
    </label>
  `).join('');
}

function dragStart(e, d) {
  if (!e.active) simulation.alphaTarget(0.3).restart();
  d.fx = d.x; d.fy = d.y;
}
function dragged(e, d) { d.fx = e.x; d.fy = e.y; }
function dragEnd(e, d) {
  if (!e.active) simulation.alphaTarget(0);
  d.fx = null; d.fy = null;
}

let selectedId = null;

function selectNode(d) {
  selectedId = d.id;
  nodeSelection?.selectAll('circle')
    .attr('stroke', n => n.id === d.id ? '#F59E0B' : '#fff')
    .attr('stroke-width', n => n.id === d.id ? 3 : 2);

  if (d.type === 'workspace') {
    window.RelatedPanel?.setPanelMode('empty', {});
  } else if (d.type === 'document') {
    window.RelatedPanel?.setPanelMode('related', { docId: d.id });
  } else {
    window.RelatedPanel?.setPanelMode('entity', {
      entity: {
        label: d.fullLabel || d.label,
        type:  d.type.charAt(0).toUpperCase() + d.type.slice(1),
        degree: graphData.links.filter(l =>
          l.source.id === d.id || l.target.id === d.id ||
          l.source    === d.id || l.target    === d.id
        ).length,
      },
    });
  }
}

function clearSelection() {
  selectedId = null;
  nodeSelection?.selectAll('circle')
    .attr('stroke', '#fff')
    .attr('stroke-width', 2);
}

function initFilters() {
  document.addEventListener('change', e => {
    if (e.target.classList.contains('filter-check')) applyFilters();
  });
}

function applyFilters() {
  if (!nodeSelection || !linkSelection || !graphData) return;
  const checkedTypes = new Set();
  document.querySelectorAll('.filter-check[data-filter]:checked').forEach(cb => {
    checkedTypes.add(cb.dataset.filter);
  });
  checkedTypes.add('document'); 

  const checkedDocs = new Set();
  document.querySelectorAll('.doc-filter:checked').forEach(cb => {
    checkedDocs.add(cb.dataset.doc);
  });

  const checkedEdgeTypes = new Set();
  document.querySelectorAll('.filter-edge:checked').forEach(cb => {
    if (cb.dataset.edgeType) checkedEdgeTypes.add(cb.dataset.edgeType);
  });

  nodeSelection.attr('opacity', d => {
    if (d.type === 'workspace') return 1;
    if (d.type === 'document') return checkedDocs.has(d.id) ? 1 : 0.1;
    return checkedTypes.has(d.type) ? 1 : 0.1;
  });

  linkSelection.attr('opacity', d => {
    if (d.type === 'workspace-link') return 0.6;
    if (checkedEdgeTypes.size > 0 && !checkedEdgeTypes.has(d.type)) return 0.03;
    const srcId = d.source.id || d.source;
    const tgtId = d.target.id || d.target;
    const srcDoc = graphData.nodes.find(n => n.id === srcId);
    const tgtDoc = graphData.nodes.find(n => n.id === tgtId);
    if (srcDoc?.type === 'document' && !checkedDocs.has(srcId)) return 0.05;
    if (tgtDoc?.type === 'document' && !checkedDocs.has(tgtId)) return 0.05;
    return 0.6;
  });
}

function initPanelTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      const firstDoc = graphData?.nodes.find(n => n.type === 'document');
      window.RelatedPanel?.setPanelMode(mode, firstDoc ? { docId: firstDoc.id } : {});
    });
  });
}

function initPanelCollapse() {
  const btn   = document.getElementById('panel-collapse-btn');
  const panel = document.getElementById('graph-right-panel');
  if (!btn || !panel) return;

  let collapsed = false;
  btn.addEventListener('click', () => {
    collapsed = !collapsed;
    panel.classList.toggle('collapsed', collapsed);
    btn.classList.toggle('panel-collapsed', collapsed);
    btn.innerHTML = collapsed
      ? `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M15 19l-7-7 7-7"/></svg>`
      : `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 5l7 7-7 7"/></svg>`;
  });
}

function updateSidebarWorkspace() {
  const ws = Store.getActiveWorkspace();
  const el = document.getElementById('sidebar-ws-name');
  if (el && ws) el.textContent = isGlobalView ? 'All Workspaces (Global)' : ws.name;
  
  const globalBtn = document.getElementById('btn-global-view');
  const wsBtn = document.getElementById('btn-workspace-view');

  if (globalBtn) {
    globalBtn.className = isGlobalView
      ? 'btn btn-secondary btn-sm'
      : 'btn btn-ghost btn-sm';
    globalBtn.style.width = '100%';
    globalBtn.textContent = isGlobalView ? 'Viewing Global Graph' : 'View Global Graph';
  }
  if (wsBtn) {
    wsBtn.className = !isGlobalView
      ? 'btn btn-secondary btn-sm'
      : 'btn btn-ghost btn-sm';
    wsBtn.style.width = '100%';
    // keep innerHTML (icon + text) intact — only update text node
    const textNode = wsBtn.childNodes[wsBtn.childNodes.length - 1];
    if (textNode && textNode.nodeType === Node.TEXT_NODE) {
      textNode.textContent = '\n        Workspace Graph\n      ';
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  updateSidebarWorkspace();
  
  const globalBtn = document.getElementById('btn-global-view');
  if (globalBtn) {
    globalBtn.addEventListener('click', () => {
      isGlobalView = !isGlobalView;
      updateSidebarWorkspace();
      
      if (svgRoot) {
        svgRoot.selectAll('*').remove();
      }
      initGraph();
    });
  }

  const wsGraphBtn = document.getElementById('btn-workspace-view');
  if (wsGraphBtn) {
    wsGraphBtn.addEventListener('click', () => {
      if (isGlobalView) {
        isGlobalView = false;
        updateSidebarWorkspace();
        if (svgRoot) svgRoot.selectAll('*').remove();
        initGraph();
      }
    });
  }

  if (typeof d3 !== 'undefined') {
    initGraph();
  } else {
    const canvas = document.getElementById('graph-canvas-area');
    if (canvas) {
      canvas.innerHTML = `<div class="empty-state" style="height:100%;">
        <div class="empty-state-title">D3.js not loaded</div>
        <div class="empty-state-sub">Check your internet connection (D3 is loaded from CDN).</div>
      </div>`;
    }
  }
  initFilters();
  initPanelTabs();
  initPanelCollapse();
});
