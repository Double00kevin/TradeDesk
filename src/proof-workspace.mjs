// Bounded proof format, deliberately independent of existing desk layouts.
export const PROOF_KEY = 'tradedesk.dockview-proof.v1';
export const PROOF_CLEANUP_KEY = 'tradedesk.dockview-proof.cleanup';
export function writeProofCleanup(ownsWorkspace, storage, evidence) {
  if (!ownsWorkspace) return false;
  storage.setItem(PROOF_CLEANUP_KEY, JSON.stringify(evidence()));
  return true;
}
export const PANEL_IDS = ['chart-a', 'chart-b', 'watch'];
export function validateProofWorkspace(value) {
  const fail = () => { throw Error('Invalid or unsupported proof workspace'); };
  if (!value || value.version !== 1 || value.library !== 'dockview-core@8.4.0' || JSON.stringify(value).length > 50000) fail();
  if (!value.settings || Object.keys(value.settings).sort().join(',') !== 'chart-a,chart-b') fail();
  for (const id of ['chart-a', 'chart-b']) {
    const p = value.settings?.[id];
    if (!p || !/^[a-z0-9-]{1,80}$/.test(p.dataset) || ![60, 300, 900].includes(p.timeframe) || !Number.isInteger(p.cursor) || p.cursor < 1 || p.cursor > 10000000) fail();
    if (p.range && (!Number.isFinite(p.range.from) || !Number.isFinite(p.range.to) || p.range.from >= p.range.to || Math.abs(p.range.from) > 10000000 || Math.abs(p.range.to) > 10000000)) fail();
    if (p.viewMode !== undefined && (!['fit','range'].includes(p.viewMode) || p.viewMode==='range'&&!p.range || p.viewMode==='fit'&&p.range)) fail();
  }
  const d = value.dock;
  if (!d || !d.panels || Object.keys(d.panels).some(id => !PANEL_IDS.includes(id)) || Object.keys(d.panels).length !== 3 || d.edgeGroups) fail();
  for (const id of PANEL_IDS) if (d.panels[id]?.id !== id || d.panels[id]?.contentComponent !== (id === 'watch' ? 'watch' : 'chart') || d.panels[id]?.tabComponent || d.panels[id]?.params) fail();
  const seen = new Set(), groups = new Set(); let nodes = 0;
  const group = g => {
    // Dockview retains empty hidden grid placeholders while a group is popped out.
    if (!g || typeof g.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(g.id) || groups.has(g.id) || !Array.isArray(g.views) || g.views.length > 3 || g.tabGroups) fail();
    groups.add(g.id);
    for (const id of g.views) { if (!PANEL_IDS.includes(id) || seen.has(id)) fail(); seen.add(id); }
    if (g.activeView && !g.views.includes(g.activeView)) fail();
  };
  const node = (n, depth = 0) => {
    if (!n || ++nodes > 24 || depth > 8 || n.size !== undefined && (!Number.isFinite(n.size) || n.size < 0 || n.size > 100000)) fail();
    if (n.type === 'leaf') group(n.data);
    else if (n.type === 'branch' && Array.isArray(n.data) && n.data.length <= 6) n.data.forEach(c => node(c, depth + 1));
    else fail();
  };
  const grid = g => { if (!g || !['HORIZONTAL','VERTICAL'].includes(g.orientation) || !Number.isFinite(g.width) || !Number.isFinite(g.height) || g.width <= 0 || g.height <= 0 || g.width > 100000 || g.height > 100000) fail(); node(g.root); };
  grid(d.grid);
  for (const kind of ['popoutGroups', 'floatingGroups']) {
    if (d[kind] !== undefined && (!Array.isArray(d[kind]) || d[kind].length > 3)) fail();
    for (const entry of d[kind] || []) {
      if (entry.url && entry.url !== '/proof-popout.html') fail();
      if (entry.grid && entry.data || !entry.grid && !entry.data) fail();
      entry.grid ? grid(entry.grid) : group(entry.data);
      if (entry.position != null && Object.values(entry.position).some(n => !Number.isFinite(n) || Math.abs(n) > 100000)) fail();
    }
  }
  if (seen.size !== 3 || d.activeGroup && !groups.has(d.activeGroup)) fail();
  return value;
}
export function dockedRestore(value) {
  validateProofWorkspace(value);
  const dock = structuredClone(value.dock), pendingWindows = (dock.popoutGroups || []).length;
  // Empty grid leaves are return destinations, not panels. Consume them on
  // docked restore, recursively, so every close/reopen roundtrip stays bounded.
  const prune = n => {
    if (n.type === 'leaf') return n.data.views.length ? n : null;
    const data = n.data.map(prune).filter(Boolean);
    return data.length ? { ...n, data } : null;
  };
  const main = prune(dock.grid.root);
  // Never auto-open a saved window or trust a saved physical monitor coordinate.
  const extras = [...(dock.popoutGroups || []), ...(dock.floatingGroups || [])].map(g => prune(g.grid?.root || { type: 'leaf', data: g.data, size: 300 })).filter(Boolean);
  if (extras.length) {
    const children = main ? main.type === 'branch' ? main.data : [main] : [];
    dock.grid.root = { type: 'branch', data: [...children, ...extras] };
  } else dock.grid.root = main;
  delete dock.popoutGroups; delete dock.floatingGroups;
  const groupIds = [];
  const collect = n => { if(n.type === 'leaf') groupIds.push(n.data.id); else n.data.forEach(collect); };
  collect(dock.grid.root);
  if (!groupIds.includes(dock.activeGroup)) dock.activeGroup = groupIds[0];
  validateProofWorkspace({ ...value, dock });
  return { dock, pendingWindows };
}
