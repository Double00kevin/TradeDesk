// Market scanner (every subscribed instrument, sortable) and correlation viewer.

import { h, toast } from '../ui';
import { theme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { frameLoop } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

type Col = { key: string; label: string; title?: string; value: (m: any) => number | string | null; fmt?: (v: any, m: any) => string; color?: (v: any) => string | undefined };
const pct = (a: number | null, b: number | null) => a == null || b == null || !b ? null : (a - b) / b * 100;
export function daysToExpiry(exp: string | null | undefined, now = Date.now()) {
  const d = String(exp || '').replace(/[^0-9]/g, '').slice(0, 8); if (d.length !== 8) return null;
  return Math.ceil((Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) - now) / 86400e3);
}

export function createScannerPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Scanner');
  const root = h('div', { class: 'panel scanner-panel', doc });
  const filter = h('input', { type: 'search', placeholder: 'Filter symbols', doc, value: state.filter || '' }) as HTMLInputElement;
  const group = h('select', { doc }, ...['green', 'red', 'blue', 'yellow', 'purple', 'orange'].map(g => h('option', { value: g, doc }, 'Drive ' + g))) as HTMLSelectElement; group.value = state.link || 'green';
  const table = h('table', { class: 'grid', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, filter, h('span', { class: 'tb-spacer', doc }), group), h('div', { class: 'grid-wrap', doc }, table));
  let sortKey: string = state.sort || 'chg', sortDir: number = state.dir ?? -1;
  const t = () => theme();
  const up = (v: any) => v == null ? undefined : v > 0 ? t().candleUp : v < 0 ? t().candleDown : undefined;
  const px = (m: any, tick: number | null) => tick == null ? '—' : formatTick({ tickSize: m.tickSize, priceDecimals: m.priceDecimals, display: m.display } as any, tick);
  const cols: Col[] = [
    { key: 'symbol', label: 'Symbol', value: m => m.symbol, fmt: (v, m) => v + (m.id.startsWith('sim|') ? ' ·SIM' : '') },
    { key: 'last', label: 'Last', value: m => m.last, fmt: (v, m) => px(m, v) },
    { key: 'chg', label: 'Chg %', value: m => pct(m.last, m.settle ?? m.open), fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%', color: up },
    { key: 'range', label: 'Range', title: 'Session high − low in ticks', value: m => m.high != null && m.low != null ? m.high - m.low : null, fmt: v => v == null ? '—' : String(v) },
    { key: 'volume', label: 'Volume', value: m => m.volume, fmt: v => formatVolume(v) },
    { key: 'delta', label: 'Δ', value: m => m.buy - m.sell, fmt: v => (v > 0 ? '+' : '') + formatVolume(v), color: up },
    { key: 'deltaPct', label: 'Δ %', value: m => m.volume ? (m.buy - m.sell) / m.volume * 100 : null, fmt: v => v == null ? '—' : v.toFixed(1), color: up },
    { key: 'v5', label: '5m vol', title: 'Volume in the last 5 minutes', value: m => m.recent?.volume ?? null, fmt: v => v == null ? '—' : formatVolume(v) },
    { key: 'd5', label: '5m Δ', value: m => m.recent?.delta ?? null, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + formatVolume(v), color: up },
    { key: 'vwap', label: 'vs VWAP', title: 'Last minus session VWAP, in ticks', value: m => m.vwap != null && m.last != null ? Math.round(m.last - m.vwap) : null, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + v, color: up },
    { key: 'ice', label: 'ICE', title: 'Iceberg signals this session', value: m => m.signals?.iceberg ?? 0, fmt: v => String(v) },
    { key: 'swp', label: 'SWP', title: 'Sweep signals this session', value: m => m.signals?.sweep ?? 0, fmt: v => String(v) },
    { key: 'abs', label: 'ABS', title: 'Absorption signals this session', value: m => m.signals?.absorption ?? 0, fmt: v => String(v) },
    { key: 'exp', label: 'Expires', title: 'Days to expiration (roll warning ≤ 8)', value: m => daysToExpiry(m.expiration), fmt: v => v == null ? '—' : v + 'd', color: v => v != null && v <= 8 ? t().warn : undefined },
  ];
  let last: any = null;
  const render = (status: any) => {
    last = status; const q = filter.value.trim().toUpperCase();
    const rows = (status?.markets || []).filter((m: any) => !m.id.startsWith('replay-') && (!q || m.symbol.includes(q) || (m.description || '').toUpperCase().includes(q)));
    const col = cols.find(c => c.key === sortKey) || cols[2];
    rows.sort((a: any, b: any) => { const x = col.value(a), y = col.value(b); if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    table.replaceChildren(h('tr', { doc }, ...cols.map(c => h('th', { class: 'sortable' + (c.key === sortKey ? ' sorted' : ''), title: c.title || '', doc, onclick: () => { if (sortKey === c.key) sortDir = -sortDir; else { sortKey = c.key; sortDir = -1; } Object.assign(state, { sort: sortKey, dir: sortDir }); render(last); } }, c.label + (c.key === sortKey ? (sortDir > 0 ? ' ▲' : ' ▼') : '')))),
      ...rows.map((m: any) => h('tr', { class: 'clickable', title: m.description, doc, onclick: () => ctx.setLinked(group.value, m.id) }, ...cols.map(c => { const v = c.value(m); return h('td', { doc, style: { color: c.color?.(v) || '' } }, c.fmt ? c.fmt(v, m) : String(v ?? '—')); }))));
    if (!rows.length) table.append(h('tr', { doc }, h('td', { colSpan: cols.length, class: 'dim', doc }, 'No instruments. Add instruments from the watchlist or any chart.')));
  };
  filter.addEventListener('input', () => { state.filter = filter.value; render(last); });
  group.addEventListener('change', () => { state.link = group.value; });
  const off = ctx.stores.onStatus(render);
  return { element: root, kind: 'scanner', state: () => ({ ...state, link: group.value, filter: filter.value, sort: sortKey, dir: sortDir }), dispose: () => off() };
}

/** Correlation viewer: normalised price overlay and Pearson correlation of bucketed returns. */
export function createCorrelationPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Correlation');
  const root = h('div', { class: 'panel corr-panel', doc });
  const picks = h('div', { class: 'corr-picks', doc });
  const bucket = h('select', { doc, title: 'Return interval' }, ...[['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; bucket.value = String(state.bucket || 60);
  const windowSel = h('select', { doc, title: 'Lookback' }, ...[['1800', '30 min'], ['3600', '1 h'], ['14400', '4 h'], ['86400', 'Session']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; windowSel.value = String(state.window || 3600);
  const canvas = h('canvas', { class: 'corr-chart', doc }) as HTMLCanvasElement, matrix = h('table', { class: 'grid corr-matrix', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small outline', doc, onclick: () => void add() }, '+ Instrument'), picks, h('span', { class: 'tb-spacer', doc }), bucket, windowSel), canvas, matrix);
  const ids: string[] = state.ids || [];
  const watches = new Map<string, { store: MarketStore; release: () => void }>();
  const COLORS = ['#29b6f6', '#ff8a3d', '#22d3ee', '#f2d01b', '#e0e0e0', '#ff4fa3'];
  const sync = () => {
    for (const [id, w] of watches) if (!ids.includes(id)) { w.release(); watches.delete(id); }
    for (const id of ids) if (!watches.has(id)) watches.set(id, ctx.stores.watch(id));
    picks.replaceChildren(...ids.map((id, i) => h('span', { class: 'corr-chip', doc, style: { borderColor: COLORS[i % COLORS.length] } }, id.split('|')[1].split(':')[1], h('button', { class: 'icon-button', title: 'Remove', doc, onclick: () => { ids.splice(i, 1); sync(); } }, '✕'))));
    seen = '';
  };
  async function add() {
    const id = await ctx.pickInstrument(doc); if (!id) return;
    if (ids.includes(id)) return; if (ids.length >= 6) { toast('Up to six instruments.', 'warn', doc); return; }
    ids.push(id); sync();
  }
  if (!ids.length) { const g = ctx.lastByGroup.get('green'); if (g) ids.push(g); }
  sync();
  let seen = '', lastDraw = 0;
  bucket.addEventListener('change', () => { seen = ''; }); windowSel.addEventListener('change', () => { seen = ''; });
  const stop = frameLoop(root, () => {
    const key = ids.map(id => watches.get(id)?.store.tradesVersion ?? -1).join(',') + bucket.value + windowSel.value + canvas.clientWidth + 'x' + canvas.clientHeight;
    if (key === seen || Date.now() - lastDraw < 1000 && seen) return; seen = key; lastDraw = Date.now();
    draw();
  });
  function series(store: MarketStore, step: number, from: number, to: number) {
    // Last trade price per bucket (carried forward), as tick prices.
    const n = Math.floor((to - from) / step), out = new Array<number | null>(n).fill(null), tp = store.tape;
    let i = tp.lowerBound(from), lastTick: number | null = null;
    for (let k = i - 1; k >= 0 && lastTick === null; k--) if (!(tp.flags[k] & 8)) lastTick = tp.tick[k];
    for (let b = 0; b < n; b++) { const end = from + (b + 1) * step; while (i < tp.length && tp.time[i] < end) { if (!(tp.flags[i] & 8)) lastTick = tp.tick[i]; i++; } out[b] = lastTick; } // cancelled trades set no price
    return out.map(v => v == null ? null : v * store.inst.tickSize);
  }
  function draw() {
    const stores = ids.map(id => watches.get(id)?.store).filter((s): s is MarketStore => Boolean(s?.ready && s.tape.length));
    const w = canvas.clientWidth, hh = canvas.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = w * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!, t = theme(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, w, hh);
    if (stores.length < 1) { c.fillStyle = t.textDim; c.font = '12px "Segoe UI", system-ui'; c.fillText('Add instruments to compare.', 12, 20); matrix.replaceChildren(); return; }
    const step = Number(bucket.value) * 1e6, to = Math.max(...stores.map(s => s.tape.time[s.tape.length - 1])), from = to - Number(windowSel.value) * 1e6;
    const all = stores.map(s => series(s, step, from, to));
    // Normalised % change from the first common bucket.
    const first = all[0].findIndex((_, b) => all.every(sr => sr[b] != null));
    const norm = all.map(sr => sr.map(v => first < 0 || v == null ? null : (v / sr[first]! - 1) * 100));
    const vals = norm.flat().filter((v): v is number => v != null), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = hi - lo || 1;
    const n = all[0].length, x = (b: number) => 40 + b / Math.max(1, n - 1) * (w - 50), y = (v: number) => 10 + (hi - v) / span * (hh - 30);
    c.strokeStyle = t.grid; c.beginPath(); c.moveTo(40, y(0)); c.lineTo(w, y(0)); c.stroke();
    c.fillStyle = t.axisText; c.font = '10px "Segoe UI", system-ui'; c.fillText(hi.toFixed(2) + '%', 2, 14); c.fillText(lo.toFixed(2) + '%', 2, hh - 20);
    norm.forEach((sr, k) => { c.strokeStyle = COLORS[ids.indexOf(stores[k].id) % COLORS.length]; c.lineWidth = 1.5; c.beginPath(); let started = false; sr.forEach((v, b) => { if (v == null) return; if (!started) { c.moveTo(x(b), y(v)); started = true; } else c.lineTo(x(b), y(v)); }); c.stroke(); });
    // Correlation of bucket returns.
    const rets = all.map(sr => sr.map((v, b) => b > 0 && v != null && sr[b - 1] != null && sr[b - 1]! > 0 ? Math.log(v / sr[b - 1]!) : null));
    const names = stores.map(s => s.inst.symbol);
    matrix.replaceChildren(h('tr', { doc }, h('th', { doc }, 'ρ (' + bucket.selectedOptions[0].textContent + ' returns)'), ...names.map(n2 => h('th', { doc }, n2))),
      ...rets.map((a, i) => h('tr', { doc }, h('th', { doc }, names[i]), ...rets.map((b, j) => { const r = i === j ? 1 : pearson(a, b); return h('td', { doc, style: { color: r == null ? '' : r > 0.5 ? t.candleUp : r < -0.5 ? t.candleDown : '' } }, r == null ? '—' : r.toFixed(2) + (i !== j ? ' (' + pairs(a, b) + ')' : '')); }))));
  }
  return { element: root, kind: 'correlation', state: () => ({ ...state, ids, bucket: Number(bucket.value), window: Number(windowSel.value) }), dispose: () => { stop(); for (const w of watches.values()) w.release(); } };
}
function pairs(a: (number | null)[], b: (number | null)[]) { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] != null && b[i] != null) n++; return n; }
/** Pearson correlation over positions where both values exist (null with fewer than 3 pairs or zero variance). */
export function pearson(a: (number | null)[], b: (number | null)[]) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  if (n < 3) return null;
  const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
}
