// Read-only depth-of-market ladder with order-flow columns (no order entry by design).
// Resting size comes from market-by-price (includes implied) inside the published depth
// and market-by-order beyond it; traded volume, session volume/delta profiles, pull/stack
// and order counts are shown per price. Multiple profile columns can be reordered.

import { h, icon, menu, dialog, form, toast } from '../ui';
import { theme, rgba } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { marketBinding, frameLoop } from './market-panel';
import { renderInfo, type RenderInfo } from '../render-info';
import { BarBuilder } from '../bars';
import { vwapConfig, anchorToUs, parseAnchor, ladderMarks, vwapCoverage } from '../../core/vwap.mjs';
import { segmentStart } from '../../core/session.mjs';
import { deepDelta } from '../../core/deepdelta.mjs';
import { bookStateText } from '../../core/source-status.mjs';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

type Column = 'sellTraded' | 'bid' | 'price' | 'ask' | 'buyTraded' | 'noSideTraded' | 'volume' | 'delta' | 'pullstack' | 'orders' | 'lastSize' | 'vwap';
const COLUMN_INFO: Record<Column, { label: string; width: number }> = {
  sellTraded: { label: 'Sold', width: 52 }, bid: { label: 'Bid', width: 64 }, price: { label: 'Price', width: 76 }, ask: { label: 'Ask', width: 64 }, buyTraded: { label: 'Bought', width: 52 },
  noSideTraded: { label: 'No side', width: 52 },
  volume: { label: 'VP', width: 80 }, delta: { label: 'Δ', width: 56 }, pullstack: { label: 'P/S', width: 50 }, orders: { label: '#Ord', width: 44 }, lastSize: { label: 'Last', width: 44 }, vwap: { label: 'VWAP', width: 58 },
};
const DEFAULT_COLUMNS: Column[] = ['pullstack', 'sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume', 'delta', 'orders'];

export function createDomPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel dom-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const canvas = h('canvas', { class: 'dom-canvas', tabIndex: 0, doc });
  root.append(header, h('div', { class: 'dom-area', doc }, canvas));
  let columns: Column[] = state.columns || DEFAULT_COLUMNS, rowH: number = state.rowH || 17, psSeconds: number = state.psSeconds || 5;
  let store: MarketStore | null = null, center: number | null = null, follow = true, tradedFrom = state.tradedFrom || 0, seen = -1, lastW = 0, lastH = 0;
  const history: { t: number; levels: Map<number, number> }[] = [];
  // Traded since reset per price: [sold (hit bid), bought (lifted offer), no aggressor reported, size of the latest print].
  let tradedState = { resets: -1, from: -1, session: 0, index: 0, map: new Map<number, [number, number, number, number]>(), lastTick: null as number | null };
  header.append(h('span', { class: 'tb-spacer', doc }),
    h('button', { class: 'btn small outline', title: 'Reset traded columns', doc, onclick: () => { tradedFrom = Date.now() * 1000; state.tradedFrom = tradedFrom; seen = -1; } }, 'Reset'),
    h('button', { class: 'btn small outline', title: 'Center on last price (C)', doc, onclick: () => { follow = true; center = null; seen = -1; } }, 'Center'),
    h('button', { class: 'icon-button', title: 'Columns and settings', doc, onclick: () => void settings() }, icon('settings', '', doc)));
  const binding = marketBinding(ctx, state, doc, header, (s, keepView) => { store = s; if (!keepView) { center = null; follow = true; } history.length = 0; seen = -1; }, title, 'DOM');
  // VWAP + envelopes on the ladder (DeepDOM-style "VWAP + Envelopes"; src/core/vwap.mjs, the same
  // calculation as the chart study): the rows nearest the VWAP and each envelope are marked in the
  // VWAP column; the exact VWAP price is in the footer.
  let vwapCfg: { mode: string; value: number; anchor: string; envelope: string; bands: number[] } = { mode: 'session', value: 30, anchor: '', envelope: 'sd', bands: [1, 2, 0], ...(state.vwap || {}) };
  let vwapState: { resets: number; tape: unknown; builder: BarBuilder; cache: Record<string, any> } | null = null, vwapCov: { complete: boolean; text: string } | null = null;
  function vwapNow(s: MarketStore) {
    if (!vwapState || vwapState.resets !== s.resets || vwapState.tape !== s.tape) vwapState = { resets: s.resets, tape: s.tape, builder: new BarBuilder({ kind: 'time', seconds: 60 }, s.sessionStart), cache: {} };
    vwapState.builder.update(s.tape);
    const bars = vwapState.builder.bars; if (!bars.length) return null;
    const exchange = String(s.inst.exchange), bands = vwapCfg.bands.filter(b => b > 0);
    // Session (ETH), RTH (the RTH split: overnight, regular hours and post-close each reset), weekly and monthly anchors (docs/STUDIES.md#vwap).
    const rth = vwapCfg.mode === 'rth', cfg = { mode: rth ? 'session' : vwapCfg.mode, value: vwapCfg.value, anchorUs: anchorToUs(vwapCfg.anchor, exchange), envelope: vwapCfg.envelope as 'sd' | 'percent', bands, sessionOf: (start: number) => segmentStart(exchange, start / 1000, rth ? 'rth' : 'eth'), exchange };
    const r = vwapConfig(bars, s.tape, cfg, vwapState.cache);
    vwapCov = vwapCoverage(bars, s.tape, cfg, r);
    const k = bars.length - 1; if (r.mid[k] == null) return null;
    return { mid: r.mid[k]!, bands, upper: r.upper.map(u => u[k]), lower: r.lower.map(l => l[k]), last: bars[k].last };
  }
  // Deep Delta strip (the DOM's own Deep Delta, settings separate from any chart's; src/core/deepdelta.mjs):
  // the last N time bars of `seconds` each, one slim bar per enabled range, under the ladder.
  type DdCfg = { on: boolean; seconds: number; count: number; mode: string; input: string; ranges: { enabled: boolean; min: number; max: number }[]; threshold: number };
  let ddCfg: DdCfg = { on: false, seconds: 60, count: 30, mode: 'ranges', input: 'volume', ranges: [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: false, min: 0, max: 0 }], threshold: 0, ...(state.deepDelta || {}) };
  let ddState: { resets: number; tape: unknown; builder: BarBuilder; cache: Record<string, any> } | null = null;
  function ddNow(s: MarketStore) {
    if (!ddState || ddState.resets !== s.resets || ddState.tape !== s.tape) ddState = { resets: s.resets, tape: s.tape, builder: new BarBuilder({ kind: 'time', seconds: ddCfg.seconds }, s.sessionStart), cache: {} };
    ddState.builder.update(s.tape);
    return { bars: ddState.builder.bars, ...deepDelta(ddState.builder.bars, s.tape, { mode: ddCfg.mode as any, input: ddCfg.input, ranges: ddCfg.ranges, threshold: ddCfg.threshold }, ddState.cache) };
  }
  const vwapLabel = () => vwapCfg.mode === 'session' || vwapCfg.mode === 'rth' || vwapCfg.mode === 'week' || vwapCfg.mode === 'month' ? ({ session: 'session', rth: 'RTH', week: 'weekly', month: 'monthly' } as Record<string, string>)[vwapCfg.mode] + (vwapCov && !vwapCov.complete ? ' ⚠' : '') : vwapCfg.mode === 'anchored' ? 'from ' + (vwapCfg.anchor || '(no anchor set)') : 'rolling ' + vwapCfg.value + ({ seconds: 's', minutes: 'm', orders: ' orders' } as Record<string, string>)[vwapCfg.mode];

  async function settings() {
    const fields = (Object.keys(COLUMN_INFO) as Column[]).map(c => ({ key: c, label: 'Show ' + COLUMN_INFO[c].label + ' column', type: 'toggle' as const }));
    const values: any = Object.fromEntries((Object.keys(COLUMN_INFO) as Column[]).map(c => [c, columns.includes(c)]));
    values.rowH = rowH; values.psSeconds = psSeconds;
    Object.assign(values, { ddOn: ddCfg.on, ddSeconds: ddCfg.seconds, ddCount: ddCfg.count, ddMode: ddCfg.mode, ddInput: ddCfg.input, ddThreshold: ddCfg.threshold, ...Object.fromEntries(ddCfg.ranges.flatMap((r, k) => [['dd' + k + 'On', r.enabled], ['dd' + k + 'Min', r.min], ['dd' + k + 'Max', r.max]])) });
    Object.assign(values, { vwapMode: vwapCfg.mode, vwapValue: vwapCfg.value, vwapAnchor: vwapCfg.anchor, vwapEnvelope: vwapCfg.envelope, vwapBand1: vwapCfg.bands[0] ?? 0, vwapBand2: vwapCfg.bands[1] ?? 0, vwapBand3: vwapCfg.bands[2] ?? 0 });
    const f = form([...fields, { key: 'rowH', label: 'Row height (px)', type: 'number', min: 11, max: 32, step: 1 }, { key: 'psSeconds', label: 'Pull/stack window (seconds)', type: 'number', min: 1, max: 60, step: 1 },
      { key: 'vwapMode', label: 'VWAP column: period', type: 'select', options: [['session', 'Session (ETH)'], ['rth', 'RTH (resets at the RTH open and close)'], ['week', 'Weekly'], ['month', 'Monthly'], ['anchored', 'Anchored (from a chosen time)'], ['seconds', 'Rolling — seconds'], ['minutes', 'Rolling — minutes'], ['orders', 'Rolling — aggressive orders']] },
      { key: 'vwapValue', label: 'VWAP column: rolling length (seconds, minutes or orders)', type: 'number', min: 1, max: 100000, step: 1 },
      { key: 'vwapAnchor', label: 'VWAP column: anchor (exchange time, YYYY-MM-DD HH:MM[:SS])', type: 'text' },
      { key: 'vwapEnvelope', label: 'VWAP column: envelopes', type: 'select', options: [['sd', 'Standard deviations'], ['percent', 'Percent of VWAP']] },
      { key: 'vwapBand1', label: 'VWAP envelope 1 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 }, { key: 'vwapBand2', label: 'VWAP envelope 2 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 }, { key: 'vwapBand3', label: 'VWAP envelope 3 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 },
      { key: 'ddOn', label: 'Deep Delta strip under the ladder', type: 'toggle' },
      { key: 'ddSeconds', label: 'Deep Delta: seconds per bar', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'ddCount', label: 'Deep Delta: bars shown', type: 'number', min: 5, max: 200, step: 1 },
      { key: 'ddMode', label: 'Deep Delta: mode', type: 'select', options: [['classic', 'Classic (all executions)'], ['ranges', 'Size ranges (each its own filter)'], ['bands', 'Magnitude bands of the bar\'s delta |Δ|']] },
      { key: 'ddInput', label: 'Deep Delta: execution unit', type: 'select', options: [['volume', 'Volume (each print)'], ['aggregate', 'Aggregated orders'], ['trades', 'Trades (count)']] },
      ...[0, 1, 2, 3].flatMap(k => [{ key: 'dd' + k + 'On', label: 'Deep Delta range ' + (k + 1) + ' on', type: 'toggle' as const }, { key: 'dd' + k + 'Min', label: 'Deep Delta range ' + (k + 1) + ' minimum size (≥, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }, { key: 'dd' + k + 'Max', label: 'Deep Delta range ' + (k + 1) + ' maximum size (<, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }]),
      { key: 'ddThreshold', label: 'Deep Delta: marker threshold (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 }], values, doc);
    const order = h('p', { class: 'form-hint', doc }, 'Column order: drag is not needed — use the menu on a column header to move it left/right.');
    const body = h('div', { doc }, f.el, order);
    if (await dialog('DOM settings', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get();
    const next = columns.filter(c => v[c]); for (const c of Object.keys(COLUMN_INFO) as Column[]) if (v[c] && !next.includes(c)) next.push(c);
    if (!next.includes('price')) next.push('price');
    columns = next; rowH = v.rowH; psSeconds = v.psSeconds; state.columns = columns; state.rowH = rowH; state.psSeconds = psSeconds; seen = -1;
    // VWAP settings: an anchor that is not a real date/time (or a skipped clock hour) is refused and the previous one kept.
    const clamp = (x: any, lo: number, hi: number, d: number) => { const n = Number(x); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
    const typed = String(v.vwapAnchor ?? '').trim(), parsed = parseAnchor(typed, store ? String(store.inst.exchange) : undefined);
    if (parsed.error) toast(parsed.error + ' — the previous anchor is kept', 'warn', doc); else if (parsed.note) toast(parsed.note, 'info', doc);
    vwapCfg = { mode: ['session', 'rth', 'week', 'month', 'anchored', 'seconds', 'minutes', 'orders'].includes(v.vwapMode) ? v.vwapMode : 'session', value: Math.round(clamp(v.vwapValue, 1, 100000, 30)), anchor: parsed.error ? vwapCfg.anchor : typed,
      envelope: v.vwapEnvelope === 'percent' ? 'percent' : 'sd', bands: [v.vwapBand1, v.vwapBand2, v.vwapBand3].map(b => clamp(b, 0, 20, 0)) };
    state.vwap = vwapCfg; vwapState = null;
    ddCfg = { on: Boolean(v.ddOn), seconds: Math.round(clamp(v.ddSeconds, 1, 3600, 60)), count: Math.round(clamp(v.ddCount, 5, 200, 30)), mode: v.ddMode === 'classic' ? 'classic' : v.ddMode === 'bands' ? 'bands' : 'ranges', input: ['volume', 'aggregate', 'trades'].includes(v.ddInput) ? v.ddInput : 'volume',
      ranges: [0, 1, 2, 3].map(k => ({ enabled: Boolean(v['dd' + k + 'On']), min: clamp(v['dd' + k + 'Min'], 0, 1e7, 0), max: clamp(v['dd' + k + 'Max'], 0, 1e7, 0) })), threshold: clamp(v.ddThreshold, 0, 1e9, 0) };
    state.deepDelta = ddCfg; ddState = null;
  }
  canvas.addEventListener('wheel', e => { e.preventDefault(); if (center === null) return; center += Math.sign(e.deltaY) * 3; follow = false; seen = -1; }, { passive: false });
  canvas.addEventListener('dblclick', () => { follow = true; center = null; seen = -1; });
  canvas.addEventListener('keydown', e => { if (e.key === 'c' || e.key === 'C') { follow = true; center = null; seen = -1; } });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault(); const col = columnAt(e.offsetX); if (!col) return;
    const i = columns.indexOf(col);
    menu({ x: e.clientX, y: e.clientY, doc }, [
      { label: 'Move left', disabled: i <= 0, action: () => { columns.splice(i, 1); columns.splice(i - 1, 0, col); state.columns = columns; seen = -1; } },
      { label: 'Move right', disabled: i >= columns.length - 1, action: () => { columns.splice(i, 1); columns.splice(i + 1, 0, col); state.columns = columns; seen = -1; } },
      { label: 'Hide column', disabled: col === 'price', action: () => { columns = columns.filter(c => c !== col); state.columns = columns; seen = -1; } },
    ]);
  });
  function columnAt(x: number) { let left = 0; for (const c of columns) { const w = COLUMN_INFO[c].width * scaleX(); if (x >= left && x < left + w) return c; left += w; } return null; }
  function scaleX() { const total = columns.reduce((n, c) => n + COLUMN_INFO[c].width, 0); return Math.max(0.6, canvas.clientWidth / total); }

  let lastHistory = 0, rendered: RenderInfo | null = null;
  const stop = frameLoop(root, () => {
    const s = store, w = canvas.clientWidth, hgt = canvas.clientHeight; if (!w || !hgt) return;
    const now = Date.now();
    if (s?.ready && now - lastHistory >= 1000) {
      lastHistory = now; const levels = new Map<number, number>();
      for (const [t, q] of (s.mboState === 'ready' ? s.mboBid : s.bids)) levels.set(t, q);
      for (const [t, q] of (s.mboState === 'ready' ? s.mboAsk : s.asks)) levels.set(t, -q);
      history.push({ t: now, levels }); while (history.length > 70) history.shift();
    }
    const version = (s?.version ?? -1) + w * 7 + hgt * 13;
    if (version === seen && w === lastW && hgt === lastH) return; seen = version; lastW = w; lastH = hgt;
    draw(w, hgt);
  });

  function draw(w: number, hgt: number) {
    const dpr = (canvas.ownerDocument.defaultView || window).devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    const g = canvas.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = t.panelBg; g.fillRect(0, 0, w, hgt);
    const s = store; if (!s?.ready) { g.fillStyle = t.textDim; g.font = '12px "Segoe UI", system-ui'; g.fillText(s ? 'Waiting for market data…' : 'Select an instrument', 10, 24); rendered = renderInfo(s, rendered); return; }
    // The status footer gets its own strip below the last row.
    const headerH = 18, footerH = 14, stripH = ddCfg.on ? 72 : 0, rows = Math.max(1, Math.floor((hgt - headerH - footerH - stripH) / rowH)), last = s.last ?? s.bbo.bid ?? s.bbo.ask ?? 0;
    if (center === null || (follow && (last > center + rows * 0.25 || last < center - rows * 0.25))) center = last;
    const top = center + Math.floor(rows / 2);
    const useMbo = s.mboState === 'ready';
    const vw = columns.includes('vwap') ? vwapNow(s) : null, vwMarks = vw ? ladderMarks(vw, vwapCfg.envelope as 'sd' | 'percent') : null;
    canvas.dataset.vwap = vw ? [vw.mid, ...vw.upper, ...vw.lower, vw.last].map(x => x == null ? '' : String(x)).join('|') : ''; // inspection hook
    canvas.dataset.vwapCoverage = vw && vwapCov ? JSON.stringify(vwapCov) : ''; // inspection hook: coverage (footer ⚠ when incomplete)
    let lowBid = Infinity, highAsk = -Infinity; for (const k of s.bids.keys()) lowBid = Math.min(lowBid, k); for (const k of s.asks.keys()) highAsk = Math.max(highAsk, k);
    const bidAt = (k: number) => s.bids.get(k) ?? (useMbo && k < lowBid ? s.mboBid.get(k) : undefined);
    const askAt = (k: number) => s.asks.get(k) ?? (useMbo && k > highAsk ? s.mboAsk.get(k) : undefined);
    // Traded volume since reset, accumulated incrementally (rebuilt after a reset/snapshot).
    if (tradedState.resets !== s.resets || tradedState.from !== tradedFrom || tradedState.session !== s.sessionStart || tradedState.index > s.tape.length) { tradedState = { resets: s.resets, from: tradedFrom, session: s.sessionStart, index: s.tape.lowerBound(Math.max(tradedFrom, s.sessionStart)), map: new Map(), lastTick: null }; }
    for (let i = tradedState.index; i < s.tape.length; i++) {
      const size = s.tape.size[i]; if (!(size > 0)) continue; // price-only prints (level 1) carry no size
      let r = tradedState.map.get(s.tape.tick[i]); if (!r) tradedState.map.set(s.tape.tick[i], r = [0, 0, 0, 0]);
      if (s.tape.side[i] > 0) r[1] += size; else if (s.tape.side[i] < 0) r[0] += size; else r[2] += size;
      r[3] = size; tradedState.lastTick = s.tape.tick[i];
    }
    tradedState.index = s.tape.length;
    const traded = tradedState.map;
    const visible: number[] = []; for (let i = 0; i < rows; i++) visible.push(top - i);
    let maxBook = 1, maxTraded = 1, maxVol = 1, maxDelta = 1;
    for (const k of visible) {
      maxBook = Math.max(maxBook, bidAt(k) || 0, askAt(k) || 0);
      const tr = traded.get(k); if (tr) maxTraded = Math.max(maxTraded, tr[0], tr[1], tr[2]);
      const p = s.profile.get(k); if (p) { maxVol = Math.max(maxVol, p[0] + p[1] + p[2]); maxDelta = Math.max(maxDelta, Math.abs(p[1] - p[0])); }
    }
    const old = history.find(x => x.t >= Date.now() - psSeconds * 1000) || history[0];
    const sx = scaleX(); g.font = Math.min(12, rowH - 4) + 'px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
    let x = 0;
    for (const col of columns) {
      const cw = COLUMN_INFO[col].width * sx;
      g.fillStyle = t.headerBg; g.fillRect(x, 0, cw, headerH); g.fillStyle = t.textDim; g.textAlign = 'center'; g.fillText(COLUMN_INFO[col].label, x + cw / 2, headerH / 2);
      visible.forEach((k, i) => {
        const y = headerH + i * rowH, cy = y + rowH / 2;
        const bid = bidAt(k), ask = askAt(k), tr = traded.get(k), p = s.profile.get(k);
        let bg = '', text = '', fg = t.text, bar = 0, barColor = '';
        switch (col) {
          case 'price': bg = t.domPriceBg; text = formatTick(s.inst, k); fg = k === s.bbo.bid ? t.domBid : k === s.bbo.ask ? t.domAsk : t.text; break;
          case 'bid': bg = t.domBidBg; if (bid) { text = formatVolume(bid); bar = bid / maxBook; barColor = rgba(t.domBid, 0.35); fg = k > lowBid - 1 || !useMbo ? t.text : t.textDim; } break;
          case 'ask': bg = t.domAskBg; if (ask) { text = formatVolume(ask); bar = ask / maxBook; barColor = rgba(t.domAsk, 0.35); fg = k < highAsk + 1 || !useMbo ? t.text : t.textDim; } break;
          case 'sellTraded': if (tr?.[0]) { text = formatVolume(tr[0]); bar = tr[0] / maxTraded; barColor = rgba(t.bidStrong, 0.45); } break;
          case 'buyTraded': if (tr?.[1]) { text = formatVolume(tr[1]); bar = tr[1] / maxTraded; barColor = rgba(t.askStrong, 0.4); } break;
          case 'noSideTraded': if (tr?.[2]) { text = formatVolume(tr[2]); bar = tr[2] / maxTraded; barColor = rgba(t.textDim, 0.35); fg = t.textDim; } break;
          case 'lastSize': if (tr?.[3]) { text = formatVolume(tr[3]); fg = k === tradedState.lastTick ? t.domLast : t.textDim; } break;
          case 'volume': if (p) { const v = p[0] + p[1] + p[2]; text = formatVolume(Math.round(v)); bar = v / maxVol; barColor = rgba(t.profileVolume, 0.8); } break;
          case 'delta': if (p) { const d = Math.round(p[1] - p[0]); text = (d > 0 ? '+' : '') + formatVolume(d); fg = d >= 0 ? t.imbalanceAsk : t.imbalanceBid; bar = Math.abs(d) / maxDelta; barColor = rgba(d >= 0 ? t.askRange3 : t.bidRange3, 0.6); } break;
          case 'pullstack': if (old) { const now = (bid || 0) - (ask || 0), then = old.levels.get(k) || 0, change = Math.abs(now) - Math.abs(then); if (change && (bid || ask || then)) { text = (change > 0 ? '+' : '') + formatVolume(change); fg = change > 0 ? t.imbalanceAsk : t.danger; } } break;
          case 'vwap': { const marks = vwMarks?.get(k); if (marks) { text = marks.join(' '); fg = t.vwap; bg = rgba(t.vwap, marks.includes('VWAP') ? 0.22 : 0.1); } } break; // rows nearest the VWAP and each envelope
          case 'orders': { // individual-order counts: MBO when ready, else the counts the MBP feed reports (never inferred)
            const n = useMbo ? (s.mboBidN.get(k) || s.mboAskN.get(k)) : (s.bidsN.get(k) || s.asksN.get(k));
            if (n) { text = String(n); fg = t.textDim; } break; }
        }
        if (bg) { g.fillStyle = bg; g.fillRect(x, y, cw, rowH); }
        if (bar > 0) { g.fillStyle = barColor; const bw = (cw - 2) * Math.min(1, bar); if (col === 'bid' || col === 'sellTraded') g.fillRect(x + cw - 1 - bw, y + 1, bw, rowH - 2); else g.fillRect(x + 1, y + 1, bw, rowH - 2); }
        if (text) { g.fillStyle = fg; g.textAlign = col === 'bid' || col === 'sellTraded' ? 'right' : col === 'price' ? 'center' : 'left'; g.fillText(text, col === 'bid' || col === 'sellTraded' ? x + cw - 4 : col === 'price' ? x + cw / 2 : x + 4, cy); }
        if (col === 'price' && k === last) { g.strokeStyle = t.domLast; g.lineWidth = 1.5; g.strokeRect(x + 1, y + 1, cw - 2, rowH - 2); }
      });
      g.strokeStyle = t.panelBorder; g.lineWidth = 1; g.beginPath(); g.moveTo(Math.round(x + cw) + 0.5, 0); g.lineTo(Math.round(x + cw) + 0.5, hgt); g.stroke();
      x += cw;
    }
    // Spread separator between best bid and best ask.
    if (s.bbo.ask != null) { const i = top - s.bbo.ask; if (i >= 0 && i < rows) { g.strokeStyle = rgba(t.text, 0.25); g.beginPath(); g.moveTo(0, headerH + (i + 1) * rowH + 0.5); g.lineTo(w, headerH + (i + 1) * rowH + 0.5); g.stroke(); } }
    g.textAlign = 'left';
    const lag = s.tape.length ? Date.now() - s.tape.time[s.tape.length - 1] / 1000 : null;
    g.fillStyle = t.panelBg; g.fillRect(0, hgt - footerH, w, footerH);
    if (ddCfg.on) { // Deep Delta strip: last N bars, slim bar per range (not stacked), intrabar shadow, ▲ two-sided / ◆ opposite markers
      const y0 = hgt - footerH - stripH, dd = ddNow(s), n = dd.series.length, from = Math.max(0, dd.bars.length - ddCfg.count), cols = [t.studyA, t.studyB, t.vwap, t.studyC];
      g.fillStyle = t.panelBg; g.fillRect(0, y0, w, stripH); g.strokeStyle = t.panelBorder; g.beginPath(); g.moveTo(0, y0 + 0.5); g.lineTo(w, y0 + 0.5); g.stroke();
      const nums = [0]; for (const ser of dd.series) for (let i = from; i < dd.bars.length; i++) { const x = ser[i]; if (x) nums.push(x.delta, x.max ?? x.delta, x.min ?? x.delta); }
      let lo = Math.min(...nums), hi = Math.max(...nums); if (hi === lo) { hi += 1; lo -= 1; }
      const yOf = (x: number) => y0 + 12 + (hi - x) / (hi - lo) * (stripH - 16), zero = yOf(0), bw = w / ddCfg.count, slot = Math.max(1, bw * 0.8 / Math.max(1, n));
      g.strokeStyle = rgba(t.textDim, 0.5); g.beginPath(); g.moveTo(0, Math.round(zero) + 0.5); g.lineTo(w, Math.round(zero) + 0.5); g.stroke();
      for (let i = from; i < dd.bars.length; i++) {
        const x0 = (i - from) * bw + bw * 0.1;
        dd.series.forEach((ser, k) => { const x = ser[i]; if (!x) return; const cx = x0 + slot * (k + 0.5), c = cols[dd.ranges[k].index % cols.length];
          if (x.max != null && x.min != null) { g.strokeStyle = rgba(c, 0.55); g.beginPath(); g.moveTo(Math.round(cx) + 0.5, yOf(x.max)); g.lineTo(Math.round(cx) + 0.5, yOf(x.min)); g.stroke(); }
          const y = yOf(x.delta); g.fillStyle = rgba(c, x.delta >= 0 ? 0.95 : 0.6); g.fillRect(cx - Math.max(1, slot * 0.4), Math.min(y, zero), Math.max(1, slot * 0.8), Math.max(1, Math.abs(zero - y))); });
        const m = dd.markers[i]; g.font = '9px "Segoe UI", system-ui'; g.textBaseline = 'top';
        if (m?.twoSided.length) { g.fillStyle = t.warn; g.fillText('▲', x0, y0 + 1); } if (m?.opposite.length) { g.fillStyle = t.studyB; g.fillText('◆', x0 + 6, y0 + 1); }
      }
      const k = dd.bars.length - 1, latest = dd.series.map(ser => ser[k]);
      g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'top';
      g.fillText('Deep Delta ' + ddCfg.seconds + 's · ' + (n ? latest.map((x, j) => 'R' + (dd.ranges[j].index + 1) + ' ' + (x ? (x.delta > 0 ? '+' : '') + x.delta + (x.unknown ? ' (?' + x.unknown + ')' : '') : '—')).join('  ') : 'no range on'), w * 0.25, y0 + 1);
      canvas.dataset.dd = JSON.stringify({ i: k, last: dd.bars[k]?.last ?? null, start: dd.bars[k]?.start ?? null, ranges: dd.ranges.map(r => r.index), values: latest.map(x => x && [x.delta, x.max, x.min, x.unknown]), markers: dd.markers[k] ?? null }); // inspection hook
    } else canvas.dataset.dd = '';
    canvas.dataset.lastRowBottom = String(headerH + rows * rowH); canvas.dataset.footerTop = String(hgt - footerH); // inspection hook: rows never reach the footer
    g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'bottom';
    const spread = s.bbo.bid != null && s.bbo.ask != null && s.bbo.ask >= s.bbo.bid ? s.bbo.ask - s.bbo.bid : null;
    g.fillText(`${bookStateText(s.bookState, s.bookRefused)}${useMbo ? ' + MBO' : ''} · spread ${spread == null ? '—' : spread + (spread === 1 ? ' tick' : ' ticks')} · traded since ${tradedFrom ? new Date(tradedFrom / 1000).toLocaleTimeString() : 'session'}${lag != null && lag < 60000 ? '' : ''}${vw ? ' · VWAP ' + (vw.mid * s.inst.tickSize).toFixed((s.inst.priceDecimals ?? 2) + 2) + ' (' + vwapLabel() + ')' : columns.includes('vwap') ? ' · VWAP — (' + vwapLabel() + ': not available yet)' : ''}`, 4, hgt - 2);
    rendered = renderInfo(s, rendered, { top, bottom: top - rows + 1, rows, bid: s.bbo.bid, ask: s.bbo.ask, last: s.last, follow });
  }
  return { element: root, kind: 'dom', state: () => ({ ...state, marketId: binding.id, link: binding.link, columns, rowH, psSeconds }), dispose: () => { stop(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget, rendered: () => rendered };
}
