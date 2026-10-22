// Market scanner (every subscribed instrument, sortable) and correlation viewer.

import { h, toast, dialog } from '../ui';
import { theme } from '../theme';
import { formatTick, formatVolume, makeInstrument } from '../../core/instrument.mjs';
import { contractInfo, SERIES } from '../../core/reference.mjs';
import { capabilityMatrix, capabilityCode, featureState, FEATURES } from '../../core/capabilities.mjs';
import { overlay, SCALE_MODES } from '../../core/overlay.mjs';
import { showInstrumentInfo, sourceOf, observedFor, realtimeTag } from '../instrument-info';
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
  // Coordinated discovery (F17.05): send rows to the correlation panels of the same link group.
  const compare = (ids: string[]) => { if (!ids.length) return; if (!ctx.sendCompare(group.value, ids)) ctx.openPanel?.('correlation', { ids: ids.slice(0, 6), link: group.value }); };
  const compareTop = h('button', { class: 'btn small outline', title: 'Compare the top six rows (as sorted) in a correlation panel of this link group', doc, onclick: () => compare((ctx.discovery.get(group.value) || []).slice(0, 6)) }, 'Compare top 6');
  // Discovery from Schwab movers (F17.05): the top 10 for an index/exchange; choosing a row drives this link group.
  const moversIndex = h('select', { doc, title: 'Schwab movers: index or exchange' }, ...['$SPX', '$COMPX', '$DJI', 'NYSE', 'NASDAQ', 'EQUITY_ALL'].map(v => h('option', { value: v, doc }, v))) as HTMLSelectElement; moversIndex.value = state.moversIndex || '$SPX';
  const moversSort = h('select', { doc, title: 'Schwab movers: sort' }, ...[['VOLUME', 'Volume'], ['TRADES', 'Trades'], ['PERCENT_CHANGE_UP', '% up'], ['PERCENT_CHANGE_DOWN', '% down']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; moversSort.value = state.moversSort || 'VOLUME';
  const movers = h('button', { class: 'btn small outline', title: 'Top 10 movers from Schwab (needs the Schwab connection); choose one to show it in this link group', doc, onclick: () => void showMovers() }, 'Movers');
  async function showMovers() {
    Object.assign(state, { moversIndex: moversIndex.value, moversSort: moversSort.value });
    let r: any; try { r = await ctx.conn.request('schwab-movers', { index: moversIndex.value, sort: moversSort.value }, 20000); } catch (e: any) { toast('Movers: ' + String(e?.message || e), 'warn', doc); return; }
    const list = h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Symbol', 'Description', 'Last', 'Change', 'Volume', ''].map(t => h('th', { doc }, t))),
      ...(r.rows || []).map((x: any) => h('tr', { doc }, h('td', { doc }, x.symbol), h('td', { class: 'dim', doc }, x.description), h('td', { doc }, x.last == null ? '—' : String(x.last)),
        h('td', { doc }, x.change == null ? '—' : (x.change > 0 ? '+' : '') + x.change.toFixed(2)), h('td', { doc }, x.volume == null ? '—' : formatVolume(x.volume)),
        h('td', { doc }, /^[A-Z][A-Z0-9.\-]{0,9}$/.test(x.symbol) ? h('button', { class: 'btn small', doc, onclick: () => { ctx.setLinked(group.value, 'schwab|US:' + x.symbol); (doc.querySelector('.modal-shade .btn.primary') as HTMLButtonElement | null)?.click(); } }, 'Show') : ''))));
    if (!(r.rows || []).length) list.append(h('tr', { doc }, h('td', { colSpan: 6, class: 'dim', doc }, 'Schwab returned no movers.')));
    await dialog('Schwab movers — ' + r.index + ' · ' + moversSort.selectedOptions[0]?.textContent + ' (top 10, ' + new Date(r.at).toLocaleTimeString() + ')', list, [{ id: 'close', label: 'Close', kind: 'primary' }], doc);
  }
  root.append(h('div', { class: 'panel-toolbar', doc }, filter, compareTop, moversIndex, moversSort, movers, h('span', { class: 'tb-spacer', doc }), group), h('div', { class: 'grid-wrap', doc }, table));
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
    { key: 'contract', label: 'Contract', title: 'Contract month and last trading day (reference data, or estimated)', value: m => contractOf(m).sort, fmt: (_v, m) => contractOf(m).text },
    { key: 'data', label: 'Data', title: 'T trades · S side · Q quotes · D depth · M MBO · H history · G Greeks/OI (lower case: depends on entitlement/route; hover a row cell for reasons) · RT real time / DLY delayed (Schwab, per symbol)', value: m => capsOf(m).code, fmt: (v, m) => { const rt = realtimeTag(m.id, last); return rt ? v + ' ' + rt : v; } },
  ];
  // Per-row reference and capability facts (cached per id; recomputed when the status' facts change).
  const contractCache = new Map<string, { k: string; v: { text: string; sort: string | null; title: string } }>();
  const contractOf = (m: any) => {
    const k = m.symbol + m.exchange + (m.expiration || ''), hit = contractCache.get(m.id); if (hit && hit.k === k) return hit.v;
    const c: any = contractInfo(m.symbol, { exchange: m.exchange, ref: m.expiration ? { expiration: m.expiration } : null });
    const v = c.kind !== 'future' ? { text: c.kind === 'stock' ? 'stock' : '—', sort: null, title: '' }
      : c.status === 'ambiguous' ? { text: 'ambiguous', sort: null, title: c.warnings.join(' ') }
      : { text: c.label + (c.status === 'expired' ? ' ✕' : ''), sort: c.expiry || null, title: (c.expiry ? 'Last trade ' + c.expiry + ' — ' + c.expiryBasis : 'No expiry known') + (c.warnings.length ? '. ' + c.warnings.join(' ') : '') };
    contractCache.set(m.id, { k, v }); return v;
  };
  const capsOf = (m: any) => {
    const { source, recordedFrom } = sourceOf(m.id, last), inst: any = makeInstrument(m.exchange, m.symbol, { expiration: m.expiration } as any);
    const mx: any = capabilityMatrix(source, inst, observedFor(m.id, last), recordedFrom);
    const off = Object.keys(FEATURES).map(k => featureState(mx, k)).filter((f: any) => f.state !== 'enabled');
    return { code: capabilityCode(mx), title: off.length ? off.map((f: any) => (f.state === 'disabled' ? '✕ ' : '~ ') + f.reason).join('\n') : 'Every desk feature available.' };
  };
  let last: any = null;
  const render = (status: any) => {
    last = status; const q = filter.value.trim().toUpperCase();
    const rows = (status?.markets || []).filter((m: any) => !m.id.startsWith('replay-') && (!q || m.symbol.includes(q) || (m.description || '').toUpperCase().includes(q)));
    const col = cols.find(c => c.key === sortKey) || cols[2];
    rows.sort((a: any, b: any) => { const x = col.value(a), y = col.value(b); if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    table.replaceChildren(h('tr', { doc }, ...cols.map(c => h('th', { class: 'sortable' + (c.key === sortKey ? ' sorted' : ''), title: c.title || '', doc, onclick: () => { if (sortKey === c.key) sortDir = -sortDir; else { sortKey = c.key; sortDir = -1; } Object.assign(state, { sort: sortKey, dir: sortDir }); render(last); } }, c.label + (c.key === sortKey ? (sortDir > 0 ? ' ▲' : ' ▼') : ''))), h('th', { doc }, '')),
      ...rows.map((m: any) => h('tr', { class: 'clickable', title: m.description, doc, onclick: () => ctx.setLinked(group.value, m.id) }, ...cols.map(c => { const v = c.value(m); return h('td', { doc, title: c.key === 'data' ? capsOf(m).title : c.key === 'contract' ? contractOf(m).title : undefined, style: { color: c.color?.(v) || '' } }, c.fmt ? c.fmt(v, m) : String(v ?? '—')); }),
        h('td', { class: 'row-actions', doc }, h('button', { class: 'icon-button', title: 'Compare in the correlation panel of this link group', doc, onclick: (e: Event) => { e.stopPropagation?.(); compare([m.id]); } }, '⇄'),
          h('button', { class: 'icon-button', title: 'Instrument details: contract, tick table, capabilities', doc, onclick: (e: Event) => { e.stopPropagation?.(); void showInstrumentInfo({ id: m.id }, last, doc); } }, 'ⓘ')))));
    ctx.setDiscovery(group.value, rows.map((m: any) => m.id));
    if (!rows.length) table.append(h('tr', { doc }, h('td', { colSpan: cols.length + 1, class: 'dim', doc }, 'No instruments. Add instruments from the watchlist or any chart.')));
  };
  filter.addEventListener('input', () => { state.filter = filter.value; render(last); });
  group.addEventListener('change', () => { state.link = group.value; });
  const off = ctx.stores.onStatus(render);
  return { element: root, kind: 'scanner', state: () => ({ ...state, link: group.value, filter: filter.value, sort: sortKey, dir: sortDir, moversIndex: moversIndex.value, moversSort: moversSort.value }), dispose: () => off() };
}

/**
 * Correlation viewer: price overlay on a chosen scale (F17.05: % change, indexed, own price scales, mapped by a ratio at
 * the anchor or by a stated FX rate — every mapping labelled with its anchor/rate, source and as-of) and the Pearson
 * correlation of bucketed returns. Joins a link group: the scanner's Compare action and "From scanner" fill it.
 */
export function createCorrelationPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Correlation');
  const root = h('div', { class: 'panel corr-panel', doc });
  const picks = h('div', { class: 'corr-picks', doc });
  const bucket = h('select', { doc, title: 'Return interval' }, ...[['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; bucket.value = String(state.bucket || 60);
  const windowSel = h('select', { doc, title: 'Lookback' }, ...[['1800', '30 min'], ['3600', '1 h'], ['14400', '4 h'], ['86400', 'Session']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; windowSel.value = String(state.window || 3600);
  const scale = h('select', { doc, title: 'Overlay scale' }, ...SCALE_MODES.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; scale.value = state.scale || 'percent';
  const group = h('select', { doc, title: 'Link group: the scanner of this group sends instruments here' }, ...['green', 'red', 'blue', 'yellow', 'purple', 'orange'].map(g => h('option', { value: g, doc }, 'Group ' + g))) as HTMLSelectElement; group.value = state.link || 'green';
  const fx: any = { rate: null, from: 'EUR', to: 'USD', source: '', asOf: null, ...(state.fx || {}) };
  const fxBox = h('div', { class: 'corr-fx', doc });
  const fromScanner = h('button', { class: 'btn small outline', title: "Take the top six rows of this group's scanner (as sorted)", doc, onclick: () => { const top = (ctx.discovery.get(group.value) || []).slice(0, 6); if (!top.length) { toast('No scanner rows in group ' + group.value + '.', 'warn', doc); return; } ids.splice(0, ids.length, ...top); sync(); } }, 'From scanner');
  const canvas = h('canvas', { class: 'corr-chart', doc }) as HTMLCanvasElement, caption = h('div', { class: 'corr-caption dim', doc }), matrix = h('table', { class: 'grid corr-matrix', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small outline', doc, onclick: () => void add() }, '+ Instrument'), fromScanner, picks, h('span', { class: 'tb-spacer', doc }), scale, bucket, windowSel, group), fxBox, canvas, caption, matrix);
  const ids: string[] = state.ids || [];
  const watches = new Map<string, { store: MarketStore; release: () => void }>();
  const COLORS = ['#29b6f6', '#ff8a3d', '#22d3ee', '#f2d01b', '#e0e0e0', '#ff4fa3'];
  const sync = () => {
    for (const [id, w] of watches) if (!ids.includes(id)) { w.release(); watches.delete(id); }
    for (const id of ids) if (!watches.has(id)) watches.set(id, ctx.stores.watch(id));
    picks.replaceChildren(...ids.map((id, i) => h('span', { class: 'corr-chip', doc, style: { borderColor: COLORS[i % COLORS.length] } }, id.split('|')[1].split(':')[1], h('button', { class: 'icon-button', title: 'Remove', doc, onclick: () => { ids.splice(i, 1); sync(); } }, '✕'))));
    seen = '';
  };
  const addIds = (more: string[]) => {
    let full = false; for (const id of more) { if (ids.includes(id)) continue; if (ids.length >= 6) { full = true; break; } ids.push(id); }
    if (full) toast('Up to six instruments.', 'warn', doc); sync();
  };
  async function add() { const id = await ctx.pickInstrument(doc); if (id) addIds([id]); }
  let offCompare = ctx.joinCompare(group.value, addIds);
  group.addEventListener('change', () => { offCompare(); offCompare = ctx.joinCompare(group.value, addIds); });
  const renderFx = () => {
    if (scale.value !== 'fx') { fxBox.replaceChildren(); return; }
    const inp = (k: string, ph: string, w: string, type = 'text') => { const el = h('input', { type, placeholder: ph, doc, style: { width: w }, value: fx[k] == null ? '' : type === 'datetime-local' ? new Date(fx[k]).toISOString().slice(0, 16) : String(fx[k]) }) as HTMLInputElement;
      el.addEventListener('change', () => { fx[k] = type === 'number' ? (Number(el.value) > 0 ? Number(el.value) : null) : type === 'datetime-local' ? (el.value ? Date.parse(el.value + 'Z') : null) : el.value.trim().toUpperCase().slice(0, 40) || (k === 'source' ? '' : fx[k]); if (k === 'source') fx.source = el.value.trim().slice(0, 80); seen = ''; }); return el; };
    fxBox.replaceChildren(h('span', { class: 'dim', doc }, '1 '), inp('from', 'EUR', '48px'), h('span', { class: 'dim', doc }, ' = '), inp('rate', 'rate', '80px', 'number'), inp('to', 'USD', '48px'), h('span', { class: 'dim', doc }, ' source '), inp('source', 'where the rate is from', '160px'), h('span', { class: 'dim', doc }, ' as of (UTC) '), inp('asOf', '', '170px', 'datetime-local'));
  };
  scale.addEventListener('change', () => { renderFx(); seen = ''; }); renderFx();
  if (!ids.length) { const g = ctx.lastByGroup.get('green'); if (g) ids.push(g); }
  sync();
  let seen = '', lastDraw = 0;
  bucket.addEventListener('change', () => { seen = ''; }); windowSel.addEventListener('change', () => { seen = ''; });
  const stop = frameLoop(root, () => {
    const key = ids.map(id => watches.get(id)?.store.tradesVersion ?? -1).join(',') + bucket.value + windowSel.value + scale.value + canvas.clientWidth + 'x' + canvas.clientHeight;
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
    const note = (text: string) => { c.fillStyle = t.textDim; c.font = '12px "Segoe UI", system-ui'; c.fillText(text, 12, 20); };
    if (stores.length < 1) { note('Add instruments to compare.'); matrix.replaceChildren(); caption.textContent = ''; return; }
    const step = Number(bucket.value) * 1e6, to = Math.max(...stores.map(s => s.tape.time[s.tape.length - 1])), from = to - Number(windowSel.value) * 1e6;
    const all = stores.map(s => series(s, step, from, to)), times = all[0].map((_, b) => from + b * step);
    const insts = stores.map(s => ({ symbol: s.inst.symbol, currency: s.inst.currency, priceUnit: (SERIES as any)[s.inst.root]?.priceUnit }));
    const ov: any = overlay(all, { mode: scale.value, times, insts, fx });
    const color = (k: number) => COLORS[ids.indexOf(stores[k].id) % COLORS.length];
    const n = all[0].length, x = (b: number) => 40 + b / Math.max(1, n - 1) * (w - 50);
    if (!ov.ok) { note(ov.reason); caption.textContent = ''; }
    else {
      c.font = '10px "Segoe UI", system-ui';
      ov.axes.forEach((axis: any, ai: number) => {
        const vals = axis.series.flatMap((k: number) => ov.values[k]).filter((v: any): v is number => v != null);
        const pct = ov.mode === 'percent', lo = pct ? Math.min(0, ...vals) : Math.min(...vals), hi = pct ? Math.max(0, ...vals) : Math.max(...vals), span = hi - lo || 1;
        const y = (v: number) => 10 + (hi - v) / span * (hh - 30);
        const fmt = (v: number) => pct ? v.toFixed(2) + '%' : ov.mode === 'indexed' ? v.toFixed(2) : v.toFixed(stores[axis.series[0]].inst.priceDecimals);
        if (pct) { c.strokeStyle = t.grid; c.beginPath(); c.moveTo(40, y(0)); c.lineTo(w, y(0)); c.stroke(); }
        c.fillStyle = ov.axes.length > 1 ? color(axis.series[0]) : t.axisText; c.fillText(fmt(hi), 2, 14 + ai * 11); c.fillText(fmt(lo), 2, hh - 20 - ai * 11);
        for (const k of axis.series) { c.strokeStyle = color(k); c.lineWidth = 1.5; c.beginPath(); let started = false; ov.values[k].forEach((v: number | null, b: number) => { if (v == null) return; if (!started) { c.moveTo(x(b), y(v)); started = true; } else c.lineTo(x(b), y(v)); }); c.stroke(); }
      });
      // How the overlay was made: anchor, ratios, FX rate with its source and as-of.
      const at = ov.anchor?.time != null ? new Date(ov.anchor.time / 1000).toISOString().slice(11, 19) + ' UTC' : '—';
      const parts = [ov.axes.map((a: any) => a.unit).join(' · ')];
      if (ov.mode === 'percent' || ov.mode === 'indexed') parts.push('anchor ' + at);
      if (ov.mode === 'ratio') parts.push(...ov.mappings.filter((m: any) => m.kind === 'ratio').map((m: any) => stores[m.series].inst.symbol + ' × ' + m.factor.toPrecision(6) + ' (anchor ' + at + ')'));
      if (ov.mode === 'fx') parts.push(...ov.mappings.filter((m: any) => m.kind === 'fx').map((m: any) => stores[m.series].inst.symbol + ' × ' + m.rate + ' ' + m.pair + ' — ' + m.source + ', as of ' + new Date(m.asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'), ...(ov.warnings || []));
      if (ov.mode === 'price') parts.push('each instrument on its own scale; no comparability implied');
      caption.textContent = parts.join(' · ');
    }
    // Correlation of bucket returns.
    const rets = all.map(sr => sr.map((v, b) => b > 0 && v != null && sr[b - 1] != null && sr[b - 1]! > 0 ? Math.log(v / sr[b - 1]!) : null));
    const names = stores.map(s => s.inst.symbol);
    matrix.replaceChildren(h('tr', { doc }, h('th', { doc }, 'ρ (' + bucket.selectedOptions[0].textContent + ' returns)'), ...names.map(n2 => h('th', { doc }, n2))),
      ...rets.map((a, i) => h('tr', { doc }, h('th', { doc }, names[i]), ...rets.map((b, j) => { const r = i === j ? 1 : pearson(a, b); return h('td', { doc, style: { color: r == null ? '' : r > 0.5 ? t.candleUp : r < -0.5 ? t.candleDown : '' } }, r == null ? '—' : r.toFixed(2) + (i !== j ? ' (' + pairs(a, b) + ')' : '')); }))));
  }
  return { element: root, kind: 'correlation', state: () => ({ ...state, ids, bucket: Number(bucket.value), window: Number(windowSel.value), scale: scale.value, link: group.value, fx: { ...fx } }), dispose: () => { stop(); offCompare(); for (const w of watches.values()) w.release(); } };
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
