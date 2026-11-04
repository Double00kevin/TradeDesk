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
import { METRICS, SOURCES, CAP_LETTERS, readScan, scanRows, daysToExpiry, rowConfluence, type ScanOptions, type GammaLevel } from '../scanner-filter';
import { toTick } from '../../core/instrument.mjs';
import { correlationMatrix, MISSING_MODES, RETURN_KINDS } from '../../core/correlation.mjs';
export { daysToExpiry };

/**
 * Movers: the stream first, the REST list when the stream has sent nothing (outside Schwab's hours, no stream). A list the stream
 * did send counts even when it is empty. "Avg % volume" exists on the stream only: without it the answer is empty, with the reason in `error`.
 */
export async function fetchMovers(request: (op: string, args: any, ms?: number) => Promise<any>, ask: { index: string; sort: string; frequency: number }) {
  let error: string | null = null;
  const s: any = await request('schwab-screener', ask, 20000).catch((e: any) => { error = String(e?.message || e); return null; });
  if (s?.rows?.length || s?.at) return s;
  if (ask.sort === 'AVERAGE_PERCENT_VOLUME') return { ...(s || {}), rows: [], at: s?.at ?? null, index: ask.index, error };
  return request('schwab-movers', ask, 20000);
}
/** The line above the movers table: where the rows came from and when. */
export function moversAsOf(r: any) {
  if (r?.error) return 'Stream: ' + r.error;
  const at = r?.at ? new Date(r.at).toLocaleTimeString() : null;
  return r?.service ? (at ? 'Streamed, as of ' + at : 'Streamed: nothing from Schwab yet') : at ? 'Schwab list as of ' + at + ' (not streaming; this list came back in the same order for every sort and window tried on November 3)' : '';
}
/** One refresh of the open dialog: a list the stream sent replaces the rows, even an empty one; no list yet keeps them (`rows` null). */
export function moversRefresh(s: any, shown: number, latest: any): { rows: any[] | null; line: string } {
  if (s?.rows?.length || s?.at) return { rows: s.rows || [], line: moversAsOf(s) };
  return { rows: null, line: shown ? 'The stream has sent nothing new. ' + moversAsOf(latest) : moversAsOf(s) };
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
  const moversIndex = h('select', { doc, title: 'Schwab movers: index or exchange' }, ...['$SPX', '$COMPX', '$DJI', 'INDEX_ALL', 'NYSE', 'NASDAQ', 'OTCBB', 'EQUITY_ALL', 'OPTION_ALL', 'OPTION_CALL', 'OPTION_PUT'].map(v => h('option', { value: v, doc }, v))) as HTMLSelectElement; moversIndex.value = state.moversIndex || '$SPX';
  const moversSort = h('select', { doc, title: 'Schwab movers: sort' }, ...[['VOLUME', 'Volume'], ['TRADES', 'Trades'], ['PERCENT_CHANGE_UP', '% up'], ['PERCENT_CHANGE_DOWN', '% down'], ['AVERAGE_PERCENT_VOLUME', 'Avg % volume']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; moversSort.value = state.moversSort || 'VOLUME';
  const moversFrequency = h('select', { doc, title: 'Schwab movers: over the whole day or the last minutes' }, ...[['0', 'All day'], ['1', '1 min'], ['5', '5 min'], ['10', '10 min'], ['30', '30 min'], ['60', '60 min']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; moversFrequency.value = String(state.moversFrequency ?? 0);
  const movers = h('button', { class: 'btn small outline', title: 'Movers from Schwab, streamed while this is open (needs the Schwab connection); choose one to show it in this link group', doc, onclick: () => void showMovers() }, 'Movers');
  async function showMovers() {
    const frequency = Number(moversFrequency.value), ask = { index: moversIndex.value, sort: moversSort.value, frequency };
    Object.assign(state, { moversIndex: ask.index, moversSort: ask.sort, moversFrequency: frequency });
    let r: any; try { r = await fetchMovers((op, a, ms) => ctx.conn.request(op, a, ms), ask); } catch (e: any) { toast('Movers: ' + String(e?.message || e), 'warn', doc); return; }
    const volume = (v: any) => v == null ? '—' : formatVolume(v);
    const moverRow = (x: any) => h('tr', { doc }, h('td', { doc }, x.symbol), h('td', { class: 'dim', doc }, x.description), h('td', { doc }, x.last == null ? '—' : String(x.last)),
        h('td', { doc }, x.change == null ? '—' : (x.change > 0 ? '+' : '') + x.change.toFixed(2)), h('td', { doc }, volume(x.volume)), h('td', { doc }, x.trades == null ? '—' : String(x.trades)), h('td', { doc }, x.share == null ? '—' : x.share.toFixed(2)),
        h('td', { doc }, /^[A-Z][A-Z0-9.\-/]{0,9}$/.test(x.symbol) ? h('button', { class: 'btn small', doc, onclick: () => { ctx.setLinked(group.value, 'schwab|US:' + x.symbol); (doc.querySelector('.modal-shade .btn.primary') as HTMLButtonElement | null)?.click(); } }, 'Show') : ''));
    const body = h('tbody', { doc }), list = h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Symbol', 'Description', 'Last', 'Change %', 'Volume', 'Trades', 'Share %', ''].map(t => h('th', { doc }, t))), body);
    const asOf = h('div', { class: 'dim scan-movers-asof', doc }), wrap = h('div', { doc }, asOf, list); let shown: any[] = [], latest = r, showScan = () => {};
    const scanIds = () => shown.map((x: any) => x.symbol).filter((x: string) => /^[A-Z][A-Z0-9.\-/]{0,9}$/.test(x)).map((x: string) => 'schwab|US:' + x);
    const paint = (rows: any[]) => { shown = rows; showScan(); body.replaceChildren(...(rows.length ? rows.map(moverRow) : [h('tr', { doc }, h('td', { colSpan: 8, class: 'dim', doc }, 'Schwab returned no movers.'))])); };
    paint(r.rows || []); asOf.textContent = moversAsOf(r);
    // Only with rows to scan: an empty table would replace "my list" with nothing.
    const scanRow = h('div', { doc }, h('button', { class: 'btn small outline scan-movers-list', doc, title: 'Replace "my list" with these movers and scan them', onclick: () => { const ids = scanIds(); if (!ids.length) return; setList(ids); (doc.querySelector('.modal-shade .btn.primary') as HTMLButtonElement | null)?.click(); } }, 'Scan these'));
    showScan = () => { scanRow.style.display = scanIds().length ? '' : 'none'; }; showScan();
    if (!ask.index.startsWith('OPTION_')) wrap.append(scanRow);
    const timer = setInterval(() => { void ctx.conn.request('schwab-screener', ask, 20000).then((s: any) => { const u = moversRefresh(s, shown.length, latest); if (u.rows) { latest = s; paint(u.rows); } asOf.textContent = u.line; }, (e: any) => { asOf.textContent = 'Stream: ' + String(e?.message || e) + (shown.length ? '. These rows may be old. ' + moversAsOf(latest) : ''); }); }, 5000);
    try { await dialog('Schwab movers — ' + ask.index + ' · ' + moversSort.selectedOptions[0]?.textContent + ' · ' + moversFrequency.selectedOptions[0]?.textContent, wrap, [{ id: 'close', label: 'Close', kind: 'primary' }], doc); }
    finally { clearInterval(timer); }
  }
  // Universe and filters (docs/SCANNER.md#universe, #filters), saved with the panel; an older scanner reads as 'desk', no filters.
  const scan: ScanOptions = readScan(state);
  const universe = h('select', { class: 'scan-universe', doc, title: 'Scanner universe: which instruments are candidates' }, ...[['desk', 'Universe: desk markets'], ['list', 'Universe: my list'], ['replay', 'Universe: replay markets']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; universe.value = scan.universe;
  const listBtn = h('button', { class: 'btn small outline scan-list', doc, title: 'Edit the instruments of "my list"', onclick: () => void editList() }, 'List…');
  const filtersBtn = h('button', { class: 'btn small outline scan-filters', doc, title: 'Metric conditions, sources, required data and quality', onclick: () => void editFilters() }, 'Filters…');
  const summary = h('span', { class: 'dim scan-summary', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, filter, compareTop, moversIndex, moversSort, moversFrequency, movers, h('span', { class: 'tb-spacer', doc }), group),
    h('div', { class: 'panel-toolbar scan-toolbar', doc }, universe, listBtn, filtersBtn, summary), h('div', { class: 'grid-wrap', doc }, table));
  // "My list" instruments are watched by the scanner itself (opened on the desk when needed), released when removed.
  const listWatches = new Map<string, { release: () => void }>();
  const syncList = () => {
    const want = new Set(scan.universe === 'list' ? scan.list : []);
    for (const [id, w] of listWatches) if (!want.has(id)) { w.release(); listWatches.delete(id); }
    for (const id of want) if (!listWatches.has(id)) listWatches.set(id, ctx.stores.watch(id));
  };
  const saveScan = () => { Object.assign(state, { universe: scan.universe, list: [...scan.list], conditions: scan.conditions.map(c => ({ ...c })), sources: [...scan.sources], needs: scan.needs, quality: scan.quality }); syncList(); render(last); };
  universe.addEventListener('change', () => { scan.universe = universe.value as any; saveScan(); });
  async function editList() {
    const area = h('textarea', { doc, rows: 8, style: { width: '420px' }, placeholder: 'One per line: source|EXCHANGE:SYMBOL, e.g. rithmic|CME:ESZ6 or schwab|US:AAPL' }) as HTMLTextAreaElement; area.value = scan.list.join('\n');
    const add = h('button', { class: 'btn small outline', doc, onclick: async () => { const id = await ctx.pickInstrument(doc); if (id) area.value = (area.value.trim() ? area.value.trim() + '\n' : '') + id; } }, '+ Instrument');
    const ok = await dialog('Scanner list (up to 60)', h('div', { class: 'form', doc }, area, add), [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Save', kind: 'primary' }], doc);
    if (ok !== 'ok') return;
    setList(area.value.split(/[\n,]+/).map(x => x.trim()).filter(Boolean));
  }
  /** Replace "my list" and switch to it (List… dialog, movers "Scan these"; also used by tests). */
  function setList(ids: string[]) {
    const r = readScan({ list: ids }), bad = ids.length - r.list.length;
    scan.list = [...new Set(r.list)]; if (bad > 0) toast(bad + ' line(s) not read (format source|EXCHANGE:SYMBOL, at most 60).', 'warn', doc);
    scan.universe = 'list'; universe.value = 'list'; saveScan();
  }
  async function editFilters() {
    const rows = scan.conditions.map(c => ({ ...c }));
    const box = h('div', { class: 'scan-conds', doc });
    const drawConds = () => box.replaceChildren(...rows.map((c, i) => {
      const k = h('select', { doc }, ...Object.entries(METRICS).map(([v, m]) => h('option', { value: v, doc }, m.label))) as HTMLSelectElement; k.value = c.key; k.addEventListener('change', () => { c.key = k.value; });
      const num = (key: 'min' | 'max') => { const el = h('input', { type: 'number', doc, placeholder: key, style: { width: '90px' }, value: c[key] == null ? '' : String(c[key]) }) as HTMLInputElement; el.addEventListener('change', () => { c[key] = el.value === '' || !Number.isFinite(Number(el.value)) ? null : Number(el.value); }); return el; };
      return h('div', { class: 'form-row scan-cond', doc }, k, num('min'), num('max'), h('button', { class: 'icon-button', doc, title: 'Remove', onclick: () => { rows.splice(i, 1); drawConds(); } }, '✕'));
    }));
    drawConds();
    const addCond = h('button', { class: 'btn small outline', doc, onclick: () => { if (rows.length < 8) { rows.push({ key: 'chg', min: null, max: null }); drawConds(); } } }, '+ Condition');
    const srcBoxes = SOURCES.map(src => { const cb = h('input', { type: 'checkbox', doc }) as HTMLInputElement; cb.checked = scan.sources.includes(src); return [src, cb] as const; });
    const needBoxes = CAP_LETTERS.map(L => { const cb = h('input', { type: 'checkbox', doc }) as HTMLInputElement; cb.checked = scan.needs.includes(L); return [L, cb] as const; });
    const quality = h('select', { doc }, ...[['any', 'Any'], ['priced', 'Priced (last known)'], ['trading', 'Trading (volume > 0)'], ['realtime', 'Priced, not delayed (DLY)']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; quality.value = scan.quality;
    const body = h('div', { class: 'form scan-filter-form', doc },
      h('p', { class: 'form-hint', doc }, 'All conditions must hold. A row whose value is unknown (—) fails a condition on that column. Rules: docs/SCANNER.md.'), box, addCond,
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Sources (none = all)'), ...srcBoxes.map(([src, cb]) => h('label', { doc }, cb, ' ' + src + ' '))),
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Required data (available, upper case)'), ...needBoxes.map(([L, cb]) => h('label', { doc }, cb, ' ' + L + ' '))),
      h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Quality'), quality));
    const ok = await dialog('Scanner filters', body, [{ id: 'clear', label: 'Clear all', kind: 'outline' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Apply', kind: 'primary' }], doc);
    if (ok === 'clear') { Object.assign(scan, { conditions: [], sources: [], needs: '', quality: 'any' }); saveScan(); return; }
    if (ok !== 'ok') return;
    applyFilters({ conditions: rows, sources: srcBoxes.filter(([, cb]) => cb.checked).map(([s]) => s), needs: needBoxes.filter(([, cb]) => cb.checked).map(([L]) => L).join(''), quality: quality.value as any });
  }
  /** Apply filter settings (the Filters dialog; also used by tests). */
  function applyFilters(f: Partial<Pick<ScanOptions, 'conditions' | 'sources' | 'needs' | 'quality'>>) {
    const r = readScan({ conditions: f.conditions ?? scan.conditions, sources: f.sources ?? scan.sources, needs: f.needs ?? scan.needs, quality: f.quality ?? scan.quality });
    Object.assign(scan, { conditions: r.conditions, sources: r.sources, needs: r.needs, quality: r.quality }); saveScan();
  }
  let sortKey: string = state.sort || 'chg', sortDir: number = state.dir ?? -1;
  const t = () => theme();
  const up = (v: any) => v == null ? undefined : v > 0 ? t().candleUp : v < 0 ? t().candleDown : undefined;
  const px = (m: any, tick: number | null) => tick == null ? '—' : formatTick({ tickSize: m.tickSize, priceDecimals: m.priceDecimals, display: m.display } as any, tick);
  const cols: Col[] = [
    { key: 'symbol', label: 'Symbol', value: m => m.symbol, fmt: (v, m) => v + (m.id.startsWith('sim|') ? ' ·SIM' : '') },
    { key: 'last', label: 'Last', value: m => m.last, fmt: (v, m) => px(m, v) },
    { key: 'chg', label: 'Chg %', value: METRICS.chg.value, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%', color: up },
    { key: 'range', label: 'Range', title: 'Session high − low in ticks', value: m => m.high != null && m.low != null ? m.high - m.low : null, fmt: v => v == null ? '—' : String(v) },
    { key: 'volume', label: 'Volume', value: m => m.volume, fmt: v => v == null ? '—' : formatVolume(v) },
    { key: 'delta', label: 'Δ', value: METRICS.delta.value, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + formatVolume(v), color: up },
    { key: 'deltaPct', label: 'Δ %', value: m => m.volume ? (m.buy - m.sell) / m.volume * 100 : null, fmt: v => v == null ? '—' : v.toFixed(1), color: up },
    { key: 'v5', label: '5m vol', title: 'Volume in the last 5 minutes', value: m => m.recent?.volume ?? null, fmt: v => v == null ? '—' : formatVolume(v) },
    { key: 'd5', label: '5m Δ', value: m => m.recent?.delta ?? null, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + formatVolume(v), color: up },
    { key: 'vwap', label: 'vs VWAP', title: 'Last minus session VWAP, in ticks', value: m => m.vwap != null && m.last != null ? Math.round(m.last - m.vwap) : null, fmt: v => v == null ? '—' : (v > 0 ? '+' : '') + v, color: up },
    { key: 'ice', label: 'ICE', title: 'Iceberg signals this session', value: m => m.signals?.iceberg ?? 0, fmt: v => String(v) },
    { key: 'swp', label: 'SWP', title: 'Sweep signals this session', value: m => m.signals?.sweep ?? 0, fmt: v => String(v) },
    { key: 'abs', label: 'ABS', title: 'Absorption signals this session', value: m => m.signals?.absorption ?? 0, fmt: v => String(v) },
    { key: 'conf', label: 'Conf', title: 'Confluence nearest the last price (DEFINITIONS #watchlist-confluence): distance in ticks (cluster − last) × distinct source types; ~ provisional (a developing member); hover: members', value: METRICS.conf.value, fmt: (_v, m) => m.confluence ? m.confluence.text : '—' },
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
    if (m.waiting) return { code: '·······', title: 'Waiting for the desk to report this instrument.' };
    const { source, recordedFrom } = sourceOf(m.id, last), inst: any = makeInstrument(m.exchange, m.symbol, { expiration: m.expiration } as any);
    const mx: any = capabilityMatrix(source, inst, observedFor(m.id, last), recordedFrom);
    const off = Object.keys(FEATURES).map(k => featureState(mx, k)).filter((f: any) => f.state !== 'enabled');
    return { code: capabilityCode(mx), title: off.length ? off.map((f: any) => (f.state === 'disabled' ? '✕ ' : '~ ') + f.reason).join('\n') : 'Every desk feature available.' };
  };
  let last: any = null;
  const render = (status: any) => {
    last = status; scan.text = filter.value;
    const rows = scanRows((status?.markets || []).map((m: any) => ({ ...m, confluence: rowConfluence(m, gammaOf(ctx, m)) })), scan, m => capsOf(m).code, m => realtimeTag(m.id, last) || '');
    const active = [scan.universe === 'list' ? scan.list.length + ' listed' : scan.universe === 'replay' ? 'replay markets' : 'desk markets', ...scan.conditions.map(c => METRICS[c.key].label + (c.min != null ? ' ≥ ' + c.min : '') + (c.max != null ? ' ≤ ' + c.max : '')),
      scan.sources.length ? 'sources ' + scan.sources.join('/') : '', scan.needs ? 'needs ' + scan.needs : '', scan.quality !== 'any' ? scan.quality : ''].filter(Boolean);
    summary.textContent = rows.length + ' shown · ' + active.join(' · ');
    const col = cols.find(c => c.key === sortKey) || cols[2];
    rows.sort((a: any, b: any) => { const x = col.value(a), y = col.value(b); if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    table.replaceChildren(h('tr', { doc }, ...cols.map(c => h('th', { class: 'sortable' + (c.key === sortKey ? ' sorted' : ''), title: c.title || '', doc, onclick: () => { if (sortKey === c.key) sortDir = -sortDir; else { sortKey = c.key; sortDir = -1; } Object.assign(state, { sort: sortKey, dir: sortDir }); render(last); } }, c.label + (c.key === sortKey ? (sortDir > 0 ? ' ▲' : ' ▼') : ''))), h('th', { doc }, '')),
      ...rows.map((m: any) => h('tr', { class: 'clickable', title: m.description, doc, onclick: () => ctx.setLinked(group.value, m.id) }, ...cols.map(c => { const v = c.value(m); return h('td', { doc, title: c.key === 'data' ? capsOf(m).title : c.key === 'contract' ? contractOf(m).title : c.key === 'conf' ? (m.confluence ? m.confluence.members.join(', ') + (m.confluence.confirmed ? '' : ' (provisional)') : 'No level cluster of ≥ 3 source types within 4 ticks') : undefined, style: { color: c.color?.(v) || '' } }, c.fmt ? c.fmt(v, m) : String(v ?? '—')); }),
        h('td', { class: 'row-actions', doc }, h('button', { class: 'icon-button', title: 'Compare in the correlation panel of this link group', doc, onclick: (e: Event) => { e.stopPropagation?.(); compare([m.id]); } }, '⇄'),
          h('button', { class: 'icon-button', title: 'Instrument details: contract, tick table, capabilities', doc, onclick: (e: Event) => { e.stopPropagation?.(); void showInstrumentInfo({ id: m.id }, last, doc, (op, args, ms) => ctx.conn.request(op, args, ms)); } }, 'ⓘ')))));
    ctx.setDiscovery(group.value, rows.map((m: any) => m.id));
    if (!rows.length) table.append(h('tr', { doc }, h('td', { colSpan: cols.length + 1, class: 'dim', doc }, scan.universe === 'list' && !scan.list.length ? 'My list is empty: choose List… to add instruments.' : 'No instruments match. Add instruments from the watchlist or any chart, or change the filters.')));
  };
  filter.addEventListener('input', () => { state.filter = filter.value; render(last); });
  group.addEventListener('change', () => { state.link = group.value; });
  syncList();
  const off = ctx.stores.onStatus(render);
  return { element: root, kind: 'scanner', state: () => ({ ...state, link: group.value, filter: filter.value, sort: sortKey, dir: sortDir, moversIndex: moversIndex.value, moversSort: moversSort.value, universe: scan.universe, list: [...scan.list], conditions: scan.conditions.map(c => ({ ...c })), sources: [...scan.sources], needs: scan.needs, quality: scan.quality }),
    dispose: () => { off(); for (const w of listWatches.values()) w.release(); listWatches.clear(); }, applyFilters, setList } as Panel & { applyFilters: typeof applyFilters; setList: typeof setList };
}

/** The market's gamma levels for its row confluence (the chart's mapping; DEFINITIONS #watchlist-confluence), or null. */
export function gammaOf(ctx: DeskContext, m: any): GammaLevel[] | null {
  const g: any = (ctx.stores as any).gex?.get?.(m.id); if (!g || g.status === 'unavailable' || !g.levels?.length || !(m.tickSize > 0)) return null;
  const map: [RegExp, string, string][] = [[/call_wall/, 'callWall', 'call wall'], [/put_wall/, 'putWall', 'put wall'], [/flip|zero/, 'zeroGamma', 'zero γ']];
  const out: GammaLevel[] = []; for (const l of g.levels) { if (l.zeroDte) continue; const k = map.find(([re]) => re.test(l.kind)); if (k && Number.isFinite(l.price)) out.push({ type: k[1], name: k[2], tick: toTick({ tickSize: m.tickSize } as any, l.price) }); }
  return out.length ? out : null;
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
  const bucket = h('select', { doc, title: 'Sampling interval (last trade price per interval)' }, ...[['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; bucket.value = String(state.bucket || 60);
  // Window, returns and missing-data controls (docs/SCANNER.md#correlation); an older panel reads as time window, log, forward-fill.
  const windowMode = h('select', { class: 'corr-window-mode', doc, title: 'Window: a time lookback or the last N samples' }, h('option', { value: 'time', doc }, 'Window: time'), h('option', { value: 'samples', doc }, 'Window: last N samples')) as HTMLSelectElement; windowMode.value = state.windowMode === 'samples' ? 'samples' : 'time';
  const windowSel = h('select', { doc, title: 'Lookback' }, ...[['1800', '30 min'], ['3600', '1 h'], ['14400', '4 h'], ['86400', 'Session']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; windowSel.value = String(state.window || 3600);
  const samplesIn = h('input', { type: 'number', class: 'corr-samples', doc, min: '3', max: '5000', step: '1', title: 'Number of returns (samples)', style: { width: '70px' }, value: String(Number.isInteger(state.samples) && state.samples >= 3 ? state.samples : 60) }) as HTMLInputElement;
  const returnsSel = h('select', { class: 'corr-returns', doc, title: 'Return type' }, ...RETURN_KINDS.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; returnsSel.value = state.returns === 'simple' ? 'simple' : 'log';
  const missingSel = h('select', { class: 'corr-missing', doc, title: 'Intervals without a trade' }, ...MISSING_MODES.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; missingSel.value = ['pairwise', 'complete'].includes(state.missing) ? state.missing : 'ffill';
  const showWindow = () => { windowSel.style.display = windowMode.value === 'time' ? '' : 'none'; samplesIn.style.display = windowMode.value === 'samples' ? '' : 'none'; };
  showWindow();
  const scale = h('select', { doc, title: 'Overlay scale' }, ...SCALE_MODES.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; scale.value = state.scale || 'percent';
  const group = h('select', { doc, title: 'Link group: the scanner of this group sends instruments here' }, ...['green', 'red', 'blue', 'yellow', 'purple', 'orange'].map(g => h('option', { value: g, doc }, 'Group ' + g))) as HTMLSelectElement; group.value = state.link || 'green';
  const fx: any = { rate: null, from: 'EUR', to: 'USD', source: '', asOf: null, ...(state.fx || {}) };
  const fxBox = h('div', { class: 'corr-fx', doc });
  const fromScanner = h('button', { class: 'btn small outline', title: "Take the top six rows of this group's scanner (as sorted)", doc, onclick: () => { const top = (ctx.discovery.get(group.value) || []).slice(0, 6); if (!top.length) { toast('No scanner rows in group ' + group.value + '.', 'warn', doc); return; } ids.splice(0, ids.length, ...top); sync(); } }, 'From scanner');
  const canvas = h('canvas', { class: 'corr-chart', doc }) as HTMLCanvasElement, caption = h('div', { class: 'corr-caption dim', doc }), matrix = h('table', { class: 'grid corr-matrix', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small outline', doc, onclick: () => void add() }, '+ Instrument'), fromScanner, picks, h('span', { class: 'tb-spacer', doc }), scale, bucket, windowMode, windowSel, samplesIn, returnsSel, missingSel, group), fxBox, canvas, caption, matrix);
  const ids: string[] = state.ids || [];
  const watches = new Map<string, { store: MarketStore; release: () => void }>();
  const COLORS = ['#29b6f6', '#ff8a3d', '#22d3ee', '#f2d01b', '#e0e0e0', '#ff4fa3'];
  // Declared before the first sync() (which clears `seen`): declared after it, opening the panel threw (temporal dead zone).
  let seen = '', lastDraw = 0;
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
  for (const el of [bucket, windowSel, samplesIn, returnsSel, missingSel, windowMode]) el.addEventListener('change', () => { showWindow(); seen = ''; });
  const stop = frameLoop(root, () => {
    const key = ids.map(id => watches.get(id)?.store.tradesVersion ?? -1).join(',') + bucket.value + windowMode.value + windowSel.value + samplesIn.value + returnsSel.value + missingSel.value + scale.value + canvas.clientWidth + 'x' + canvas.clientHeight;
    if (key === seen || Date.now() - lastDraw < 1000 && seen) return; seen = key; lastDraw = Date.now();
    draw();
  });
  /** The correlation of the shown instruments with the panel's settings (also used by tests). */
  function compute() {
    const stores = ids.map(id => watches.get(id)?.store).filter((s): s is MarketStore => Boolean(s?.ready && s.tape.length));
    if (!stores.length) return null;
    const step = Number(bucket.value) * 1e6, to = Math.max(...stores.map(s => s.tape.time[s.tape.length - 1]));
    const samples = windowMode.value === 'samples' ? Math.max(3, Math.min(5000, Math.round(Number(samplesIn.value) || 60))) : null;
    const from = to - (samples ? (samples + 1) * step : Number(windowSel.value) * 1e6);
    const sampled = stores.map(s => sampleSeries(s.tape, s.inst.tickSize, step, from, to));
    const result = correlationMatrix(sampled.map(x => x.prices), { missing: missingSel.value, returns: returnsSel.value, before: sampled.map(x => x.before) });
    return { stores, step, from, to, samples, result };
  }
  function draw() {
    const data = compute(), stores = data?.stores || [], t = theme();
    renderMatrix(data);
    const w = canvas.clientWidth, hh = canvas.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = w * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, w, hh);
    const note = (text: string) => { c.fillStyle = t.textDim; c.font = '12px "Segoe UI", system-ui'; c.fillText(text, 12, 20); };
    if (!data) { note('Add instruments to compare.'); caption.textContent = ''; return; }
    const { step, from } = data, all = data.result.prices, times = all[0].map((_, b) => from + b * step);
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
  }
  /** The ρ matrix with each cell's sample count n; the header states interval, returns, missing-data mode and window. */
  function renderMatrix(data: ReturnType<typeof compute>) {
    if (!data) { matrix.replaceChildren(); return; }
    const t = theme(), names = data.stores.map(s => s.inst.symbol), { r, n, complete } = data.result;
    const label = 'ρ (' + bucket.selectedOptions[0]?.textContent + ' ' + returnsSel.value + ' returns · ' + (MISSING_MODES.find(([v]) => v === missingSel.value)?.[1] || '') + ' · ' + (data.samples ? 'last ' + data.samples + ' samples' : windowSel.selectedOptions[0]?.textContent) + (complete != null ? ' · ' + complete + ' complete' : '') + ')';
    matrix.replaceChildren(h('tr', { doc }, h('th', { doc }, label), ...names.map(n2 => h('th', { doc }, n2))),
      ...r.map((row, i) => h('tr', { doc }, h('th', { doc }, names[i]), ...row.map((v, j) => h('td', { doc, 'data-n': String(n[i][j]), style: { color: v == null ? '' : v > 0.5 ? t.candleUp : v < -0.5 ? t.candleDown : '' } }, (v == null ? '—' : v.toFixed(2)) + (i !== j ? ' (n ' + n[i][j] + ')' : ''))))));
  }
  return { element: root, kind: 'correlation', state: () => ({ ...state, ids, bucket: Number(bucket.value), window: Number(windowSel.value), windowMode: windowMode.value, samples: Math.round(Number(samplesIn.value) || 60), returns: returnsSel.value, missing: missingSel.value, scale: scale.value, link: group.value, fx: { ...fx } }),
    dispose: () => { stop(); offCompare(); for (const w of watches.values()) w.release(); }, correlation: () => compute()?.result ?? null } as Panel & { correlation: () => any };
}
/**
 * Last trade price per interval [from + b·step, from + (b+1)·step) (cancelled trades set no price; null = no trade in it), and
 * the last price before `from` (forward-fill only). docs/SCANNER.md#correlation.
 */
export function sampleSeries(tp: { length: number; time: ArrayLike<number>; tick: ArrayLike<number>; flags: ArrayLike<number>; lowerBound: (t: number) => number }, tickSize: number, step: number, from: number, to: number) {
  const n = Math.floor((to - from) / step), out = new Array<number | null>(n).fill(null);
  let i = tp.lowerBound(from), before: number | null = null;
  for (let k = i - 1; k >= 0 && before === null; k--) if (!(tp.flags[k] & 8)) before = tp.tick[k] * tickSize;
  for (let b = 0; b < n; b++) { const end = from + (b + 1) * step; while (i < tp.length && tp.time[i] < end) { if (!(tp.flags[i] & 8)) out[b] = tp.tick[i] * tickSize; i++; } }
  return { prices: out, before };
}
/** Pearson correlation over positions where both values exist (null with fewer than 3 pairs or zero variance). */
export function pearson(a: (number | null)[], b: (number | null)[]) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  if (n < 3) return null;
  const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
}
