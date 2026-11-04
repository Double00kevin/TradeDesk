// Chart residuals batch (`feat/chart-residuals`, October 22, 2026): the code residuals of PROJECT steps 1–4 (F06–F09,
// F19.02) and the chart wiring the other batches left — the TD Hedging Profile column and TD GEX Heatmap overlay (11c), the
// Call/Put Volume pane's live option-subset flow (Schwab capabilities), E04's developing-leg outline and hover statement and
// Session Imbalance edge marks (11b), continuous series and corporate actions in the main chart (10b), and the TD Regime
// strip's band (6c). Expected values are worked by hand in the comments from the definitions (docs/DEFINITIONS.md,
// docs/SESSIONS.md, docs/CHART.md) — never read from the code under test. Synthetic fixtures only: not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { packChain, chainContracts } from '../src/core/gex.mjs';
import { captureTiles } from '../src/core/gex-heatmap.mjs';
import { hedgingProfile } from '../src/core/hedging.mjs';
import { selectChain, unpackChain } from '../src/core/gex.mjs';
import { sessionImbalances } from '../src/core/ownstudies.mjs';

const { BarBuilder, parseSpec, readSpec, specLabel } = await import('../src/desk/bars.ts');

const us = iso => Date.parse(iso) * 1000;
const within = (a, b, tol) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} ≠ ${b} (±${tol})`);
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const T0 = us('2026-10-07T14:00:00Z'); // 09:00 CDT, trading date 2026-10-07
const tapeOf = (trades, t0 = T0) => { const t = new Tape(4); for (const [s, tick, size, side, flags] of trades) t.push(t0 + s * 1e6, tick, size, side ?? 0, flags ?? 0); return t; };

/** A chart on the minimal DOM with the given trades and config; every fillRect / strokeRect / fillText is recorded with its style. */
async function chartWith({ trades = [], config = {}, host = {}, inst = ES, id = 'sim|CME:ESZ6', t0 = T0, store: extra = {}, width = 900, height = 500 } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = width; root.clientHeight = height; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 130, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  c.calls = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (t, x, y) => c.calls.push(['text', String(t), x, y, o.fillStyle]) : k === 'fillRect' ? (x, y, w, h) => c.calls.push(['fill', x, y, w, h, o.fillStyle]) : k === 'strokeRect' ? (x, y, w, h) => c.calls.push(['stroke', x, y, w, h, o.strokeStyle, (o._dash || []).join(',')]) : k === 'setLineDash' ? d => { o._dash = d; } : k === 'measureText' ? t => ({ width: String(t).length * 6 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, t0 / 1000) * 1000, tape: tapeOf(trades, t0), ready: true, version: 1, ...extra });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, doc };
}
const redraw = c => { c.calls = []; c.invalidate(); c.frame(); };

test('a tick that arrives after the chart asked: its history is read again, on the new grid', async () => {
  const PL = { key: 'NYMEX:PLF7', exchange: 'NYMEX', symbol: 'PLF7', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD' }; let asks = 0;
  const { c, store } = await chartWith({ inst: PL, id: 'schwab|NYMEX:PLF7', trades: [], config: { spec: { kind: 'time', seconds: 60 }, historyDays: 1, historyPrecision: 'minute' },
    host: { requestHistory: async s => { asks++; const at = s.sessionStart - 3600e6; return [['BAR', 'x', 'NYMEX:PLF7', 'minute', at, at + 60e6, 1428, 1428.5, 1427.5, 1428, 100, 0, -1, -1, null, null, '', null]]; } } });
  try {
    await new Promise(r => setTimeout(r, 10)); redraw(c);
    assert.equal(asks, 1); assert.equal(c.history[0].close, 142800, '1428 in ticks of 0.01');
    store.inst = { ...PL, tickSize: 0.1, priceDecimals: 1 }; store.resets++; store.version++;
    c.frame(); await new Promise(r => setTimeout(r, 10)); redraw(c);
    assert.equal(asks, 2); assert.equal(c.history[0].close, 14280, '1428 in ticks of 0.1');
    store.resets++; store.version++; c.frame(); await new Promise(r => setTimeout(r, 10));
    assert.equal(asks, 2, 'the same tick does not ask again');
  } finally { c.destroy?.(); }
});

// ---- F06.03 point and figure, close method ---------------------------------------------------------------------------

// Box 2 ticks, reversal 2 boxes, boxes from 1-minute closes. Trades (s, tick): minute 0: 10, 14, 11 (close 11); minute 1: 12, 15
// (close 15); minute 2: 16, 9 (close 9); minute 3: 9.
//  · 61 s (first trade of minute 1): minute 0's close 11 → box 5 sets the first column (top = bottom = 5).
//  · 121 s: minute 1's close 15 → box 7 > top 5 → an X column, top 7.
//  · 181 s: minute 2's close 9 → box 4 ≤ top − reversal = 5 → reversal: a new O column starts with this trade, top 7 − 1 = 6,
//    bottom 4. Minute 2's trades (16, 9) stay in the X column they printed in.
// Column 0: boxes 5–7 → low 10, high (7 + 1)·2 − 1 = 15, open 10, close 15; 7 trades; its volume includes 16 and 9 (traded
// prices outside its boxes: boxes come from closes). Column 1: boxes 4–6 → low 8, high 13, open 13, close 8; 1 trade.
// The high / low method on the same trades reverses at 50 s already (11 is box 5 ≤ 7 − 2): the close method ignores the
// minute's 14 and 11 until the minute closes.
const PF = [[1, 10, 1], [30, 14, 1], [50, 11, 1], [61, 12, 1], [90, 15, 1], [121, 16, 1], [150, 9, 1], [181, 9, 1]];
const pnfBars = (spec, trades) => { const b = new BarBuilder(spec, T0); b.update(tapeOf(trades)); return b; };
test('F06.03 point and figure close method by hand: boxes from completed 1-minute closes; the reversing close starts the next column with the next trade', () => {
  const spec = parseSpec('2x2PFc1m');
  assert.deepEqual(spec, { kind: 'pnf', box: 2, reversal: 2, method: 'close', base: 60 });
  assert.equal(specLabel(spec), '2x2PFc1m'); assert.equal(specLabel(readSpec({ kind: 'pnf', box: 4, reversal: 3 })), '4x3PF');
  assert.equal(readSpec({ kind: 'pnf', box: 2, reversal: 2, method: 'close', base: 0 }), null); assert.equal(parseSpec('8/4VBc1m'), null);
  const b = pnfBars(spec, PF), [c0, c1] = b.bars;
  assert.equal(b.bars.length, 2);
  assert.deepEqual([c0.low, c0.high, c0.open, c0.close, c0.trades, c0.volume], [10, 15, 10, 15, 7, 7]);
  assert.deepEqual([...c0.fp.keys()].sort((x, y) => x - y), [9, 10, 11, 12, 14, 15, 16]);
  assert.deepEqual([c1.low, c1.high, c1.open, c1.close, c1.trades, c1.first, c1.start], [8, 13, 13, 8, 1, 7, T0 + 181e6]);
  assert.deepEqual(b.state().pnf, { dir: -1, top: 6, bottom: 4 });
  // High / low method on the same trades: three columns (10–15 up, a reversal at 50 s, …) — a different construction.
  assert.ok(pnfBars({ kind: 'pnf', box: 2, reversal: 2 }, PF).bars.length >= 3);
  // No future data: built from the tape cut at 150 s (minute 2 still forming) the boxes are 5–7 up (minute 1's close only);
  // cut at 120 s minute 1's close (15) is not read yet (no later trade): one box 5, no direction.
  assert.deepEqual(pnfBars(spec, PF.filter(([s]) => s <= 150)).state().pnf, { dir: 1, top: 7, bottom: 5 });
  assert.deepEqual(pnfBars(spec, PF.filter(([s]) => s <= 120)).state().pnf, { dir: 0, top: 5, bottom: 5 });
  // Built incrementally (one trade at a time) = built at once.
  const inc = new BarBuilder(spec, T0), tape = new Tape(4);
  for (const [s, tick, size] of PF) { tape.push(T0 + s * 1e6, tick, size, 1, 0); inc.update(tape); }
  assert.deepEqual(inc.bars.map(x => [x.low, x.high, x.trades]), b.bars.map(x => [x.low, x.high, x.trades]));
});

// ---- F06.05 series colours, F09.02 footprint colours ------------------------------------------------------------------

test('F06.05 per-element series colours: chosen ones replace the theme\'s on the real candle draw path; malformed choices are dropped', async () => {
  const { seriesPalette, readSeriesColors } = await import('../src/desk/chart/series.ts');
  const t = { candleUp: '#0f0', candleDown: '#f0f', wickUp: '#0a0', wickDown: '#a0a', unknown: '#999', textDim: '#777', studyC: '#ccc' };
  assert.deepEqual(seriesPalette(t, { up: '#112233', wickDown: 'red' }), { up: '#112233', down: '#f0f', wickUp: '#0a0', wickDown: '#a0a', neutral: '#999', line: '#ccc' });
  assert.deepEqual(readSeriesColors({ up: '#112233', down: 'blue', other: '#fff' }), { up: '#112233' }); assert.equal(readSeriesColors({ up: 'x' }), undefined);
  // Bar 0 up (100 → 104), bar 1 down (104 → 101): bodies in the chosen colours.
  const { c } = await chartWith({ trades: [[1, 100, 1, 1], [2, 104, 1, 1], [61, 104, 1, -1], [62, 101, 1, -1]], config: { seriesColors: { up: '#112233', down: '#445566', wickUp: '#778899' } } });
  try {
    const fills = c.calls.filter(x => x[0] === 'fill').map(x => x[5]);
    assert.ok(fills.includes('#112233') && fills.includes('#445566') && fills.includes('#778899'));
    // A saved config with a bad colour reads as absent (the theme's).
    const { readChartView } = await import('../src/desk/chart/chart.ts');
    assert.equal(readChartView({ ...c.config, seriesColors: { up: 'nope' } }).seriesColors, undefined);
  } finally { c.dispose(); }
});

test('F09.02 footprint colour per cell part: read and reported; the profile cells drawn in the chosen bid / ask colours', async () => {
  const { readFootprintSettings, footprintPalette } = await import('../src/desk/footprint.ts');
  const r = readFootprintSettings({ colors: { bid: '#ff0000', ask: 'green', poc: '#00f' } });
  assert.deepEqual(r.settings.colors, { bid: '#ff0000', poc: '#00f' }); assert.equal(r.problems.length, 1);
  assert.equal(readFootprintSettings({}).settings.colors, undefined); // older charts: the theme's, silently
  assert.equal(footprintPalette({ profileSell: 'S', profileBuy: 'B', poc: 'P', profileVolume: 'V', text: 'T', imbalanceBid: 'IB', imbalanceAsk: 'IA' }, { ask: '#123' }).ask, '#123');
  const { c } = await chartWith({ trades: [[1, 100, 4, -1], [2, 100, 6, 1], [3, 101, 2, 1]], config: { style: 'footprint', footprint: { ...readFootprintSettings({}).settings, mode: 'profile', rowTicks: 1, colors: { bid: '#aa0000', ask: '#00aa00' } } } });
  try {
    c.view.spacing = 120; redraw(c);
    const fills = c.calls.filter(x => x[0] === 'fill').map(x => x[5]);
    assert.ok(fills.includes('#aa0000') && fills.includes('#00aa00'), JSON.stringify([...new Set(fills)]));
  } finally { c.dispose(); }
});

// ---- F06.06 market state, F07.05 study values, F19.02 column settings ---------------------------------------------------

test('F06.06: the calendar market state (with the exchange mode) in the readout when not open; F07.05: profile / level study values at a bar', async () => {
  // Bar 0 (14:00): 100 ×3 buy, 102 ×7 sell, 101 ×2 no side, a cancelled 110 ×50; bar 1 (14:01): 104 ×4 buy. Profile through bar 0:
  // 102 (7) is the POC; through bar 1 the POC is still 102 (7 > 4). One 1-hour HTF candle: O 100 H 104 L 100 C 104.
  const trades = [[1, 100, 3, 1], [2, 102, 7, -1], [3, 101, 2, 0], [4, 110, 50, 1, 8], [61, 104, 4, 1]]; // 8 = FLAG.CANCELLED
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const { c } = await chartWith({ trades, host: { marketState: () => ({ state: 'halted', phase: null, reason: 'Thanksgiving Day halt 12:00', source: 'calendar' }) },
    config: { studies: [{ id: 'pl', type: 'plevels', enabled: true, settings: { ...STUDY_DEFS.plevels.defaults, naked: false } }, { id: 'h', type: 'htf', enabled: true, settings: { seconds: 3600 } }] } });
  try {
    assert.ok(c.markerSpans(1).some(([k, t]) => k === 'warn chart-mode' && t === 'market halted — Thanksgiving Day halt 12:00 (calendar)'));
    const x0 = c.inspect(0), x1 = c.inspect(1);
    assert.deepEqual(x0.studies.find(s => s.label === 'Profile levels').values, [['dPOC', 102]]);
    assert.deepEqual(x1.studies.find(s => s.label === 'Profile levels').values, [['dPOC', 102]]);
    assert.deepEqual(x1.studies.find(s => s.label.startsWith('HTF 1h')).values, [['O', 100], ['H', 104], ['L', 100], ['C', 104]]);
  } finally { c.dispose(); }
  // Open: nothing is said.
  const { c: d } = await chartWith({ trades, host: { marketState: () => ({ state: 'open', phase: 'regular', reason: null, source: 'calendar' }) } });
  try { assert.ok(!d.markerSpans(0).some(([k]) => k === 'warn chart-mode')); } finally { d.dispose(); }
});

test('F19.02 per-column settings: the visible column\'s value area at 95 % (hand-worked), read and kept; numbers off', async () => {
  // Visible profile of both bars: 100: 3, 101: 2, 102: 7, 104: 4 (16). 70 %: from the POC 102 (7), pairs above (103 + 104 = 4) and
  // below (101 + 100 = 5) → the larger, below → 12 ≥ 11.2 → VAL 100, VAH 102. 95 % (15.2): then above → 16 → VAH 104.
  const trades = [[1, 100, 3, 1], [2, 102, 7, -1], [3, 101, 2, 0], [61, 104, 4, 1]];
  const { readColumnSettings } = await import('../src/desk/chart/chart.ts');
  assert.deepEqual(readColumnSettings({ vaPercent: 95, numbers: 'off' }), { vaPercent: 95, numbers: 'off' }); assert.deepEqual(readColumnSettings({ vaPercent: 40, numbers: 'x' }), {});
  let { c } = await chartWith({ trades, config: { profiles: [{ column: 'visible', width: 90 }] } });
  try { assert.deepEqual(JSON.parse(c.canvas.dataset.col_visible), { poc: 102, vah: 102, val: 100, total: 16, va: 70 }); } finally { c.dispose(); }
  ({ c } = await chartWith({ trades, config: { profiles: [{ column: 'visible', width: 90, settings: { vaPercent: 95, numbers: 'off' } }] } }));
  try {
    assert.deepEqual(JSON.parse(c.canvas.dataset.col_visible), { poc: 102, vah: 104, val: 100, total: 16, va: 95 });
    c.view.tickPx = 14; redraw(c); // rows tall enough for numbers in 'auto' — 'off' draws none
    const colX = c.layout.profiles[0].x; assert.ok(!c.calls.some(x => x[0] === 'text' && x[2] >= colX && /^\d+$/.test(x[1])));
  } finally { c.dispose(); }
});

// ---- F09.04 / F09.05 developing levels on scopes, drag-picked ranges; naked TPO VAH / VAL --------------------------------

test('F09.04 / F09.05 developing (per-bar) POC / value area of a whole-bar profile by hand; on the visible-bars scope of the chart', async () => {
  const { developingWholeBars, readLayoutSettings } = await import('../src/desk/profiles.ts');
  // Bar 0: 100 ×3, 101 ×2, 102 ×7 (12) → POC 102; 70 % = 8.4: below pair 101 + 100 = 5 vs above 0 → 12 → VAL 100, VAH 102.
  // Bar 1 adds 104 ×10 (22) → POC 104 (10); 15.4: above pair 105 + 106 = 0 vs below 103 + 102 = 7 → 17 → VAL 102, VAH 104.
  const trades = [[1, 100, 3, 1], [2, 102, 7, -1], [3, 101, 2, 0], [61, 104, 10, 1]];
  const { c } = await chartWith({ trades, config: { studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...readLayoutSettings({}).settings, layout: 'visible', developing: true } }] } });
  try {
    assert.deepEqual(developingWholeBars(c.bars, 0, 1, 0.7), { poc: [102, 104], vah: [102, 104], val: [100, 102] });
    assert.deepEqual(JSON.parse(c.canvas.dataset.vprofiles_vp).developing, [[0, [104, 104, 102]]]);
    assert.equal(readLayoutSettings({ developing: 'yes' }).problems.length, 1); assert.equal(readLayoutSettings({}).settings.developing, undefined);
    // Inspection at bar 0: the profile that holds it and its developing values then.
    assert.deepEqual(c.inspect(0).studies.find(s => s.label.startsWith('Session profile')).values.slice(3), [['dPOC', 102], ['dVAH', 102], ['dVAL', 100]]);
  } finally { c.dispose(); }
});

test('F09.04 drag-picked range: the span of the bars under the drag, from the first bar\'s start to the last bar\'s end', async () => {
  const { c } = await chartWith({ trades: [[1, 100, 1, 1], [61, 101, 1, 1], [121, 102, 1, 1]] });
  try {
    // Bars at 14:00, 14:01, 14:02 (1-minute). A drag from bar 0's left half to bar 1's centre: [14:00, 14:02).
    assert.deepEqual(c.pickedRange({ x0: c.x(0) - 5, x1: c.x(1) }), { fromUs: T0, toUs: T0 + 120e6 });
    // To the newest bar: its end is its start + the period.
    assert.deepEqual(c.pickedRange({ x0: c.x(2), x1: c.x(2) + 4 }), { fromUs: T0 + 120e6, toUs: T0 + 180e6 });
    assert.equal(c.pickedRange({ x0: 10, x1: 11 }), null); // under 2 px: no range
  } finally { c.dispose(); }
});

test('F09.05 naked TPO VAH / VAL by hand (the naked-POC fixture of desk-tpo-step2): value areas of the complete windows, the same touch rule', async () => {
  const { tpoNakedPocs, readTpoSettings } = await import('../src/desk/tpo.ts');
  // S1 (10-06): 100 in A, B, C (3), 101 in A (1) → POC 100 = 75 % ≥ 70 %: VAH = VAL = 100, traded again at 10-08 13:00 (bar 9).
  // S2 (10-07): 105 in A, B (2), 101 C, 106 C → 50 %: above 106 (1) ≥ below 104 + 103 (0) → 75 %: VAH 106, VAL 105; never traded again.
  const NK = [['2026-10-05T22:00:30Z', 101], ['2026-10-05T22:05:00Z', 100], ['2026-10-05T22:35:00Z', 100], ['2026-10-05T23:05:00Z', 100],
    ['2026-10-06T22:05:00Z', 105], ['2026-10-06T22:40:00Z', 105], ['2026-10-06T23:10:00Z', 101], ['2026-10-06T23:15:00Z', 106],
    ['2026-10-07T22:05:00Z', 103], ['2026-10-08T13:00:00Z', 100], ['2026-10-08T13:05:00Z', 104]];
  const tape = new Tape(4); for (const [iso, tick] of NK) tape.push(us(iso), tick, 1, 1, 0);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, us('2026-10-05T22:00:00Z')); b.update(tape);
  const o = { session: 'eth', exchange: 'CME', sessionOpenUs: u => segmentStart('CME', u / 1000) * 1000, periodMinutes: 30, tape, barSeconds: 60, max: 5 };
  const r = tpoNakedPocs(b.bars, { ...o, vaPercent: 70 });
  assert.deepEqual(r.levels.map(l => [l.label, l.kind ?? 'poc', l.tick, l.touchedAt]), [['2026-10-07', 'poc', 105, null], ['2026-10-07', 'vah', 106, null], ['2026-10-07', 'val', 105, null], ['2026-10-06', 'poc', 100, 9], ['2026-10-06', 'vah', 100, 9], ['2026-10-06', 'val', 100, 9]]);
  assert.deepEqual(tpoNakedPocs(b.bars, o).levels.map(l => l.kind), [undefined, undefined]); // off: the POCs only, as before
  assert.equal(readTpoSettings({ nakedVa: true }).settings.nakedVa, true); assert.equal(readTpoSettings({ nakedVa: 1 }).problems.length, 1);
});

// ---- F07.02 drawing style manager -----------------------------------------------------------------------------------

test('F07.02 style manager: list with defaults, rename (defaults follow), refusals, delete (defaults cleared)', async () => {
  installFakeDom();
  const t = await import('../src/desk/panels/drawing-tools.ts');
  t.saveStyle('Blue', { color: '#0000ff', width: 2, dash: 0 }); t.saveStyle('Red', { color: '#ff0000', width: 1, dash: 2, fill: 0.2 });
  t.setDefaultStyle('hline', 'Blue'); t.setDefaultStyle('rect', 'Blue'); t.setDefaultStyle('trend', 'Red');
  assert.deepEqual(t.styleList().map(s => [s.name, s.body.color, s.defaultFor]), [['Blue', '#0000ff', ['hline', 'rect']], ['Red', '#ff0000', ['trend']]]);
  assert.deepEqual(t.renameStyle('Blue', 'Red'), { error: 'a style named "Red" exists already' });
  assert.deepEqual(t.renameStyle('Blue', 'default:x'), { error: 'style names cannot start with "default:"' });
  assert.deepEqual(t.renameStyle('Nope', 'X'), { error: 'no style named "Nope"' });
  assert.deepEqual(t.renameStyle('Blue', 'Navy'), { ok: true });
  assert.deepEqual(t.styleList().map(s => [s.name, s.defaultFor]), [['Navy', ['hline', 'rect']], ['Red', ['trend']]]);
  assert.equal(t.defaultStyleFor('hline').name, 'Navy'); assert.equal(t.defaultStyleFor('hline').color, '#0000ff');
  assert.deepEqual(t.deleteStyle('Navy'), ['hline', 'rect']); assert.equal(t.defaultStyleFor('rect'), null);
  assert.deepEqual(t.styleList().map(s => s.name), ['Red']);
});

// ---- 11c: TD Hedging Profile column, TD GEX Heatmap overlay -----------------------------------------------------------

// DEFINITIONS E29 example: S0 = 100, T = 30/365 (captured 2026-10-01 16:00 EDT, PM expiry 2026-10-31 16:00 EDT), IV 0.20, r = q = 0,
// mult 100; call K 100 OI 1,000; put K 95 OI 2,000 → D(100) 86,731.6, G(100) −2,131.8 (amplifying), D(101) 85,286.0 → hedge change
// +1,445.6 shares. On ESZ6 through an ETF chain with ratio 41.5 (point value 50): the 101 grid price is 4,191.50 → tick 16,766;
// futures = 1,445.6 ÷ (41.5 × 50) = 0.6967; spot → 4,150.00 = tick 16,600; the neutral crossing 101.728484 × 41.5 = 4,221.73 → tick 16,887.
const CAPTURED = Date.parse('2026-10-01T20:00:00Z');
const e29Chain = () => packChain({ source: 'schwab', underlying: 'XYZ', spot: 100, capturedAt: CAPTURED, contracts: [
  { symbol: 'XYZ C100', expiration: '2026-10-31', settlement: 'P', putCall: 'CALL', strike: 100, multiplier: 100, nonStandard: false, gamma: 0.07, iv: 0.2, openInterest: 1000, volume: 1 },
  { symbol: 'XYZ P95', expiration: '2026-10-31', settlement: 'P', putCall: 'PUT', strike: 95, multiplier: 100, nonStandard: false, gamma: 0.045, iv: 0.2, openInterest: 2000, volume: 1 }] });
test('E29 on the chart (hand-worked): grid prices projected to the chart\'s ticks, hedge change in shares and futures, crossing; no hindsight', async () => {
  const { chartHedging, hedgingBands } = await import('../src/desk/chart/options-chart.ts');
  const reply = { chain: e29Chain(), ratio: 41.5 };
  const h = chartHedging(reply, ES, CAPTURED + 60e3);
  assert.equal(h.status, 'ok'); assert.equal(h.units, 'shares'); assert.equal(h.model, 'bs'); assert.equal(h.cls, 'amplifying'); assert.equal(h.used, 2);
  const r101 = h.rows.find(r => r.tick === 16766);
  within(r101.change, 1445.6, 0.1); within(r101.changeFutures, 0.6967, 1e-4); within(r101.x, 101, 1e-9);
  assert.equal(h.spotTick, 16600); assert.deepEqual(h.crossings.map(c => c.tick), [16887]);
  assert.equal(h.rows.length, 41); assert.ok(h.rows[0].tick > h.rows[40].tick); // highest price first
  // The class at each grid price is the shared calculation's (the gamma panel's), not re-decided here.
  const ref = hedgingProfile(selectChain(unpackChain(e29Chain()), { expiries: 'near', strikes: 'count', count: 40, pct: 5, minDte: 0, maxDte: 45 }).contracts, { spot: 100 });
  assert.deepEqual(h.rows.map(r => r.cls), ref.grid.slice().reverse().map(g => g.cls));
  // Row bands: half-way to the neighbours (grid step 0.25 × 41.5 = 10.375 → ticks 41 or 42 apart).
  const b = hedgingBands(h.rows).find(x => x.row.tick === 16766); assert.ok(b.hi > 16766 && b.lo < 16766 && b.hi - b.lo > 40 && b.hi - b.lo < 43);
  // No hindsight: a data clock before the capture refuses it; no chain is unavailable with the reason.
  assert.match(chartHedging(reply, ES, CAPTURED - 1).reason, /captured after the chart's data clock/);
  assert.match(chartHedging({ chain: null, note: 'no chain captured' }, ES, CAPTURED).reason, /no chain captured/);
});

test('E29 the price-pane side column (real draw path): rows, class background, crossing, label and the hover statement', async () => {
  const reply = { chain: e29Chain(), ratio: 41.5 }, t0 = CAPTURED * 1000 + 3600e6;
  const { c } = await chartWith({ t0, trades: [[1, 16600, 1, 1], [61, 16610, 1, -1]], config: { profiles: [{ column: 'hedging', width: 120 }], scaleView: { top: 16950, tickPx: 1 } }, host: { optionChain: () => reply } });
  try {
    const d = JSON.parse(c.canvas.dataset.hedgingColumn);
    assert.equal(d.status, 'ok'); assert.equal(d.cls, 'amplifying'); assert.deepEqual(d.crossings, [16887]);
    const row = d.rows.find(r => r[0] === 16766); within(row[1], 1445.6, 0.1);
    const col = c.layout.profiles[0];
    assert.ok(c.calls.some(x => x[0] === 'text' && x[1] === 'neutral' && x[2] >= col.x)); // the crossing marked in the column
    assert.ok(c.calls.some(x => x[0] === 'text' && /^est\. · /.test(x[1]))); // snapshot time on top
    c.hover = { x: col.x + 60, y: c.y(16766) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /estimated, assumed \+call\/−put dealer position, as of /);
    assert.match(c.tooltip.innerHTML, /4191\.50 \(underlying 101\): buy 1\.4K shares \(0\.70 futures\) from spot · amplifying/);
  } finally { c.dispose(); }
  // Without a chain the column says why (never empty bars).
  const { c: e } = await chartWith({ trades: [[1, 100, 1, 1]], config: { profiles: [{ column: 'hedging', width: 120 }] }, host: { optionChain: () => ({ chain: null, note: 'replay: no chain captured' }) } });
  try { assert.match(JSON.parse(e.canvas.dataset.hedgingColumn).reason, /no chain captured/); } finally { e.dispose(); }
});

// DEFINITIONS E28 example: spot 450; call 450 gamma 0.02 OI 1,000; put 450 gamma 0.018 OI 1,500; mult 100 → 0.02·1000·100·450² −
// 0.018·1500·100·450² = 405,000,000 − 546,750,000 = −141,750,000. Projected ×10 onto a tick-0.25 instrument: 4,500 → tick 18,000.
test('E28 overlay cells (hand-worked): tiles at projected ticks, half-gaps, blank buckets stay blank, captures after the clock left out', async () => {
  const { heatOverlayCells } = await import('../src/desk/chart/options-chart.ts');
  const chain = { spot: 450, capturedAt: Date.parse('2026-10-07T13:34:00Z'), standardMultiplier: 100, contracts: [
    { symbol: 'C450', expiration: '2026-10-09', settlement: 'P', putCall: 'CALL', strike: 450, multiplier: 100, nonStandard: false, gamma: 0.02, iv: 0.2, openInterest: 1000, volume: 1 },
    { symbol: 'P450', expiration: '2026-10-09', settlement: 'P', putCall: 'PUT', strike: 450, multiplier: 100, nonStandard: false, gamma: 0.018, iv: 0.2, openInterest: 1500, volume: 1 },
    { symbol: 'C455', expiration: '2026-10-09', settlement: 'P', putCall: 'CALL', strike: 455, multiplier: 100, nonStandard: false, gamma: 0.01, iv: 0.2, openInterest: 100, volume: 1 },
    { symbol: 'C445', expiration: '2026-10-09', settlement: 'P', putCall: 'CALL', strike: 445, multiplier: 100, nonStandard: false, gamma: 0.01, iv: 0.2, openInterest: 100, volume: 1 }] };
  const tiles = captureTiles(chain, { sel: { expiries: 'all', strikes: 'all' }, ratio: 10 }).tiles;
  within(tiles.find(x => x.strike === 450).value, -141750000, 1e-6 * 141750000);
  const t = iso => Date.parse(iso), inst = { tickSize: 0.25 };
  const buckets = [{ start: t('2026-10-07T13:30:00Z'), end: t('2026-10-07T13:35:00Z'), final: true, capturedAt: t('2026-10-07T13:34:00Z'), tiles },
    { start: t('2026-10-07T13:35:00Z'), end: t('2026-10-07T13:40:00Z'), final: true, capturedAt: null, tiles: [] },
    { start: t('2026-10-07T13:40:00Z'), end: t('2026-10-07T13:45:00Z'), final: false, capturedAt: t('2026-10-07T13:41:00Z'), tiles: tiles.map(x => ({ ...x, price: null })) }];
  // Clock 13:36: bucket 1 placed and final; bucket 2 blank (no cell); bucket 3's capture is later than the clock: left out.
  let r = heatOverlayCells(buckets, inst, t('2026-10-07T13:36:00Z'));
  assert.deepEqual(r.cells.map(x => [x.tick, x.hi, x.lo, x.final]), [[18200, 18300, 18100], [18000, 18100, 17900], [17800, 17900, 17700]].map(a => [...a, true]));
  assert.deepEqual([r.later, r.unplaced], [1, 0]);
  // Clock 13:33: even bucket 1's capture (13:34) is after it — nothing placed (no hindsight).
  r = heatOverlayCells(buckets, inst, t('2026-10-07T13:33:00Z')); assert.deepEqual([r.cells.length, r.later], [0, 2]);
  // Clock 13:42: bucket 3 has a capture but no futures ratio → not placed, counted.
  r = heatOverlayCells(buckets, inst, t('2026-10-07T13:42:00Z')); assert.deepEqual([r.cells.length, r.unplaced], [3, 1]);
  // On the chart: tiles drawn under the series, the scale over the tiles in view, the hover statement.
  const t0 = us('2026-10-07T13:30:00Z');
  const { c } = await chartWith({ t0, trades: [[0, 18000, 1, 1], [300, 18010, 1, 1], [600, 18020, 1, 1], [700, 18000, 1, 1]], config: { spec: { kind: 'time', seconds: 300 }, gexHeat: { enabled: true, opacity: 0.5 }, scaleView: { top: 18400, tickPx: 0.6 } },
    host: { gexHeat: () => ({ buckets: buckets.slice(0, 2) }) } });
  try {
    c.clock = () => us('2026-10-07T13:42:00Z'); redraw(c);
    const g = JSON.parse(c.canvas.dataset.gexHeat);
    assert.equal(g.cells, 3); within(g.scale, 141750000, 1); assert.deepEqual(g.provisional, []);
    const cell = c.gexHeatDrawn.find(x => x.cell.tick === 18000);
    c.hover = { x: (cell.x0 + cell.x1) / 2, y: (cell.y0 + cell.y1) / 2 }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /450 strike → 4500\.00 · net GEX −141\.75M \$ per 1\.00 move/);
    assert.match(c.tooltip.innerHTML, /capture 09:34 EDT/);
  } finally { c.dispose(); }
});

test('Call/Put Volume pane: the live Schwab subset\'s per-minute flow when present, else the chain-sample increments (never mixed)', async () => {
  const { optionVolumeSource } = await import('../src/desk/chart/options-chart.ts');
  const ms = s => T0 / 1000 + s * 1000, F = ['t', 'spot', 'cv', 'pv', 'coi', 'poi', 'callG', 'putG', 'net', 'gross', 'n'];
  const series = { date: '2026-10-07', fields: F, rows: [[ms(70), 25, 7, 2, 11, 20, 0, 0, 3, 4, 1]] };
  // Live flow: minute 14:01 calls 40 / puts 15, minute 14:02 calls 5 / puts 30 (unsigned contract volume per minute).
  const live = { symbols: 10, at: ms(150), updated: 3, flow: { date: '2026-10-07', fields: ['t', 'cv', 'pv'], rows: [[ms(60), 40, 15], [ms(120), 5, 30]] } };
  assert.equal(optionVolumeSource({ series, liveOptions: live }).source, 'live');
  assert.equal(optionVolumeSource({ series, liveOptions: { ...live, flow: { ...live.flow, rows: [] } } }).source, 'chain');
  assert.equal(optionVolumeSource({ liveOptions: null }).source, 'none');
  const trades = [[1, 100, 1, 1], [61, 101, 1, 1], [121, 102, 1, 1]];
  for (const [g, want] of [[{ source: 'schwab', status: 'ok', reason: '', levels: [], profile: [], series, liveOptions: live }, { i: 2, a: 5, b: 30, source: 'live' }],
    [{ source: 'schwab', status: 'ok', reason: '', levels: [], profile: [], series, liveOptions: null }, { i: 1, a: 7, b: 2, source: 'chain' }]]) {
    const { c } = await chartWith({ trades, height: 600, config: { panes: [{ study: 'opt:volume', height: 0.2 }] }, host: { gex: () => g } });
    try {
      const v = JSON.parse(c.canvas.dataset.opt_opt_volume); assert.deepEqual([v.i, v.a, v.b, v.source], [want.i, want.a, want.b, want.source]);
      const head = c.calls.find(x => x[0] === 'text' && /^Call\/Put Volume/.test(x[1]))[1];
      assert.match(head, want.source === 'live' ? /live near-ATM subset \(10 contracts, unsigned, per minute from 09:01\)/ : / · chain samples/);
    } finally { c.dispose(); }
  }
});

// ---- 11b: E04 developing leg, Session Imbalance edge marks ------------------------------------------------------------

// DEFINITIONS E04 example, reversal 4 ticks, 1-minute bars (H / L): b0 10/8, b1 14/11, b2 13/9 (volume 300), b3 12/7 (500), b4 12/10.
// Swing high b1 confirmed at b2 (14 − 9 ≥ 4), swing low b3 confirmed at b4 (12 − 7 ≥ 4). With b4: the leg b2–b3 is complete
// (volume 800) and the developing leg is b4 (outlined, high 12, low 10). Without b4 (the tape before it): b2–b3 develop.
const E04 = [[1, 8, 10, -1], [2, 10, 10, 1], [61, 11, 10, 1], [62, 14, 10, 1], [121, 13, 150, -1], [122, 9, 150, -1], [181, 12, 250, 1], [182, 7, 250, -1], [241, 10, 10, 1], [242, 12, 10, 1]];
test('E04: the developing swing leg outlined dashed and its hover statement; the completed leg names its confirmed swings (prefix: before b4)', async () => {
  const { readLayoutSettings } = await import('../src/desk/profiles.ts');
  const st = { id: 'sw', type: 'vprofiles', enabled: true, settings: { ...readLayoutSettings({}).settings, layout: 'swings', reversal: 4, sessions: 5, scale: 'each' } };
  let { c } = await chartWith({ trades: E04, config: { studies: [st], scaleView: { top: 20, tickPx: 20 } }, height: 600 });
  try {
    const d = JSON.parse(c.canvas.dataset.vprofiles_sw);
    assert.deepEqual(d.outline, [[4, 4, 12, 10]]);
    assert.ok(c.calls.some(x => x[0] === 'stroke' && x[6] === '5,4')); // dashed outline drawn
    // Hover on the completed leg's profile row (b2–b3; drawn from b2): its swings with confirming bars and statistics.
    const g = c.layoutGeom.find(q => q.id === 'sw' && c.layoutDrawn.get('sw').profiles[q.i].first === 2);
    c.hover = { x: g.x0 + 1, y: c.y(9) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /from swing high 3\.50 at 09:01 \(confirmed by the bar of 09:02\) to swing low 1\.75 at 09:03 \(confirmed by the bar of 09:04\)/);
    assert.match(c.tooltip.innerHTML, /V 800 · Δ /);
    const dv = c.layoutGeom.find(q => q.id === 'sw' && c.layoutDrawn.get('sw').profiles[q.i].developing);
    c.hover = { x: dv.x0 + 1, y: c.y(12) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /developing leg \(outlined dashed\): its end swing is not confirmed yet — provisional: when it is confirmed, the bars after that swing bar move to the next leg/);
  } finally { c.dispose(); }
  // The tape before b4: the swing low is not confirmed — b2–b3 are the developing leg (outlined), as the definition says.
  ({ c } = await chartWith({ trades: E04.filter(([s]) => s < 240), config: { studies: [st], scaleView: { top: 20, tickPx: 20 } }, height: 600 }));
  try { assert.deepEqual(JSON.parse(c.canvas.dataset.vprofiles_sw).outline, [[2, 3, 13, 7]]); } finally { c.dispose(); }
});

// DEFINITIONS Session Imbalance example: rows bid / ask 5000 400/300, 5001 100/1,350, 5002 120/500, 5003 90/420 → buy imbalances at
// 5001 (1,350 ≥ 3 × 400), 5002 (500 ≥ 300), 5003 (420 ≥ 360); 5000's ask has no row below (zero rule "skip": not counted) → stacked
// buy 5001–5003; ratio (2,570 − 710) ÷ 3,280 = 0.567073.
const SI = [[1, 5000, 400, -1], [2, 5000, 300, 1], [3, 5001, 100, -1], [4, 5001, 1350, 1], [5, 5002, 120, -1], [6, 5002, 500, 1], [7, 5003, 90, -1], [8, 5003, 420, 1]];
test('Session Imbalance marks on the session profile edge (hand-worked) — the same rows and runs as the study\'s own zones', async () => {
  const { sessionImbalanceEdge } = await import('../src/desk/chart/edge-marks.ts');
  const { c } = await chartWith({ trades: SI, config: { profiles: [{ column: 'session', width: 90 }], studies: [{ id: 'si', type: 'lib:tdsessimb', enabled: true, settings: {} }], scaleView: { top: 5010, tickPx: 10 } } });
  try {
    const e = JSON.parse(c.canvas.dataset.sessImbEdge);
    assert.deepEqual([e.buy, e.sell, e.stackedBuy, e.stackedSell, e.unsided], [[5001, 5002, 5003], [], [[5001, 5003]], [], 0]); within(e.ratio, 1860 / 3280, 1e-12);
    // The study's own zones (core/ownstudies.mjs sessionImbalances) for the same bars: one buy zone 5001–5003.
    const seg = u => segmentStart('CME', u / 1000);
    const own = sessionImbalances(c.bars, { ratio: 3, minVolume: 50, stack: 3, zero: 'skip' }, seg)._zones.filter(z => z.known === c.bars.length - 1);
    assert.deepEqual(own.map(z => [z.bottom, z.top, z.kind]), [[5001, 5003, 'bull']]);
    assert.deepEqual(sessionImbalanceEdge(c.bars, { ratio: 3, minVolume: 50, stack: 3, zero: 'skip' }, seg).stackedBuy, own.map(z => [z.bottom, z.top]));
    // Marks at the column's right edge in the buy-imbalance colour, the ratio label at its top.
    redraw(c); const col = c.layout.profiles[0]; assert.ok(c.calls.some(x => x[0] === 'text' && x[1] === 'SI +0.567' && x[2] >= col.x));
    assert.equal(c.calls.filter(x => x[0] === 'fill' && x[1] === col.x + col.w - 4).length, 3);
  } finally { c.dispose(); }
});

// ---- 10b: continuous series and corporate actions in the main chart -----------------------------------------------------

test('continuous series rows (hand-worked): the roll chain ends at the chart\'s contract; back-adjusted by the roll difference; nothing after the clock', async () => {
  const { continuousHistoryOf, rollsToContract, continuousRows } = await import('../src/desk/chart/adjust.ts');
  const day = d => Date.parse(d + 'T22:00:00Z') * 1000 - 86400e6; // a daily row's start (the session open the evening before)
  const row = (d, c, v) => ['BAR', 'x', 'k', 'daily', day(d), day(d) + 86400e6 - 1, c - 1, c + 1, c - 2, c, v, 10, 4, 5, null, null, d.replace(/-/g, ''), null];
  // ESU6 closes 100 (09-08), 101 (09-09); ESZ6 104 (09-08), 105 (09-09), 106 (09-10), 107 (09-11). Roll ESU6 → ESZ6 on 09-10: the
  // reference is the last bar both have before it (09-09: 101 / 105) → difference +4: ESU6's bars become 104, 105; ESZ6 is actual.
  const rows = { ESU6: [row('2026-09-08', 100, 50), row('2026-09-09', 101, 60), row('2026-09-10', 102, 5)], ESZ6: [row('2026-09-08', 104, 7), row('2026-09-09', 105, 8), row('2026-09-10', 106, 70), row('2026-09-11', 107, 80), row('2026-09-14', 108, 90)] };
  const rollRows = [{ from: 'ESM6', to: 'ESU6', rollDate: '2026-06-10' }, { from: 'ESU6', to: 'ESZ6', rollDate: '2026-09-10' }, { from: 'ESZ6', to: 'ESH7', rollDate: '2026-12-10' }];
  assert.deepEqual(rollsToContract(rollRows, 'ESZ6', '2026-09-12'), { rows: rollRows.slice(0, 2) });
  assert.deepEqual(rollsToContract(rollRows, 'ESU6', '2026-09-12'), { rows: rollRows.slice(0, 1) }); // an older contract: the series ends at it
  assert.match(rollsToContract(rollRows, 'NQZ6', '2026-09-12').error, /not a contract of the roll calendar/);
  const fetched = [];
  const r = await continuousHistoryOf({ symbol: 'ESZ6', exchange: 'CME', root: 'ES', tickSize: 0.25, clockMs: Date.parse('2026-09-12T15:00:00Z'), mode: 'back',
    rollRows: rollRows.slice(1), rollAt: d => Date.parse(d + 'T22:00:00Z') - 86400e3, fetch: async c => { fetched.push(c); return rows[c]; } });
  assert.deepEqual(fetched, ['ESU6', 'ESZ6']);
  assert.deepEqual(r.rows.map(x => [x[16], x[18], x[9], x[10], x[19]]), [['20260908', 'ESU6', 104, 50, true], ['20260909', 'ESU6', 105, 60, true], ['20260910', 'ESZ6', 106, 70, false], ['20260911', 'ESZ6', 107, 80, false]]);
  assert.deepEqual(r.rolls.map(x => [x.from, x.to, x.diff]), [['ESU6', 'ESZ6', 4]]);
  assert.match(r.label, /ES continuous · back-adjusted \(difference\) · 1 roll\(s\): ESU6→ESZ6/);
  // Trades and aggressor volumes stay the contract's (never adjusted); the 09-14 row is after the clock and never used.
  assert.deepEqual(r.rows[0].slice(10, 14), [50, 10, 4, 5]); assert.ok(!r.rows.some(x => x[16] === '20260914'));
  // Ratio: 105 ÷ 101 → ESU6 101 × 1.039604 = 105.
  const q = await continuousHistoryOf({ symbol: 'ESZ6', exchange: 'CME', root: 'ES', tickSize: 0.25, clockMs: Date.parse('2026-09-12T15:00:00Z'), mode: 'ratio', rollRows: rollRows.slice(1), rollAt: d => Date.parse(d + 'T22:00:00Z') - 86400e3, fetch: async c => rows[c] });
  within(q.rows[1][9], 105, 1e-9); within(q.rows[0][9], 100 * 105 / 101, 1e-9);
  // A roll without a common bar refuses back-adjustment (the chart then shows the contract's own history).
  const none = await continuousHistoryOf({ symbol: 'ESZ6', exchange: 'CME', root: 'ES', tickSize: 0.25, clockMs: Date.parse('2026-09-12T15:00:00Z'), mode: 'back', rollRows: rollRows.slice(1), rollAt: d => Date.parse(d + 'T22:00:00Z') - 86400e3, fetch: async c => c === 'ESZ6' ? rows.ESZ6.slice(2) : rows.ESU6 });
  assert.match(none.error, /refused/);
  assert.deepEqual(continuousRows({ bars: [{ t: 1, o: 1, h: 1, l: 1, c: 1, contract: 'X', adjusted: false }] }, { X: [] }), []);
});

test('continuous series on a day chart (real path): bars from the series, roll marks, the label in the readout; refused → the contract\'s own history', async () => {
  const day = d => Date.parse(d + 'T22:00:00Z') * 1000 - 86400e6;
  const row = (d, c) => ['BAR', 'x', 'k', 'daily', day(d), day(d) + 86400e6 - 1, c, c + 1, c - 1, c, 100, 10, 40, 50, null, null, d.replace(/-/g, ''), null, d < '2026-09-10' ? 'ESU6' : 'ESZ6', d < '2026-09-10'];
  const res = { rows: [row('2026-09-08', 4000), row('2026-09-09', 4001), row('2026-09-10', 4002)], label: 'ES continuous · back-adjusted (difference) · 1 roll(s): ESU6→ESZ6', notes: [], rolls: [{ from: 'ESU6', to: 'ESZ6', atMs: day('2026-09-10') / 1000, diff: 4.25, ratio: null }] };
  const own = [['BAR', 'x', 'k', 'daily', day('2026-09-09'), day('2026-09-09') + 86400e6 - 1, 3990, 3991, 3989, 3990, 100, 10, 40, 50, null, null, '20260909', null]];
  const asked = [];
  const { c } = await chartWith({ t0: us('2026-09-11T14:00:00Z'), trades: [[1, 16008, 1, 1]], config: { spec: { kind: 'period', unit: 'day', count: 1 }, continuous: 'back', periodDays: 30, historyPrecision: 'minute' },
    host: { continuousHistory: async (s, mode) => { asked.push(mode); return res; }, requestHistory: async () => own } });
  try {
    await new Promise(r => setTimeout(r, 10)); redraw(c);
    assert.deepEqual(asked, ['back']);
    assert.deepEqual(c.bars.slice(0, 3).map(b => b.close), [16000, 16004, 16008]); // prices on the tick grid (0.25)
    assert.deepEqual(JSON.parse(c.canvas.dataset.rollMarks), [['ESU6', 'ESZ6', 2, '+4.25']]);
    assert.ok(c.markerSpans(c.bars.length - 1).some(([k, t]) => k === 'dim chart-adjusted' && t.startsWith('ES continuous · back-adjusted')));
  } finally { c.dispose(); }
  const { c: d } = await chartWith({ t0: us('2026-09-11T14:00:00Z'), trades: [[1, 16008, 1, 1]], config: { spec: { kind: 'period', unit: 'day', count: 1 }, continuous: 'back', periodDays: 30 },
    host: { continuousHistory: async () => ({ error: 'ESZ6 is not in the roll calendar' }), requestHistory: async () => own } });
  try {
    await new Promise(r => setTimeout(r, 10)); redraw(d);
    assert.equal(d.bars[0].close, 15960); // the contract's own 3,990.00
    assert.ok(d.markerSpans(0).some(([, t]) => t === 'continuous series refused: ESZ6 is not in the roll calendar — the contract\'s own history is shown'));
  } finally { d.dispose(); }
});

test('corporate actions on history rows (DEFINITIONS example 2-for-1: 200 → 100, 1,000 → 2,000; dividend factor 0.99) and on a stock chart', async () => {
  const { adjustHistoryRows } = await import('../src/desk/chart/adjust.ts');
  const day = d => Date.parse(d + 'T13:30:00Z') * 1000;
  const row = (d, c, v, prof = null) => ['BAR', 'x', 'k', 'daily', day(d), day(d) + 23400e6, c, c, c, c, v, 5, 10, 20, c, null, d.replace(/-/g, ''), prof];
  const rows = [row('2026-08-27', 100, 900), row('2026-08-28', 200, 1000, [[200, 10, 20, 30]]), row('2026-08-31', 101, 1500)];
  const split = [{ type: 'split', symbol: 'XYZ', exDate: '2026-08-31', ratio: 2 }];
  let r = adjustHistoryRows(rows, 'XYZ', split, { mode: 'splits', clockDate: '2026-09-01', exchange: 'US' });
  assert.deepEqual(r.rows.map(x => [x[9], x[10], x[12], x[13]]), [[50, 1800, 20, 40], [100, 2000, 20, 40], [101, 1500, 10, 20]]);
  assert.deepEqual(r.rows[1][17], [[100, 20, 40, 60]]); assert.equal(r.applied, 2);
  assert.equal(rows[1][9], 200); // the provider's rows are not changed
  // At a clock before the ex-date the split has not happened: nothing applied, stated.
  r = adjustHistoryRows(rows, 'XYZ', split, { mode: 'splits', clockDate: '2026-08-28', exchange: 'US' });
  assert.equal(r.applied, 0); assert.match(r.notes[0], /1 action\(s\) with an ex-date after 2026-08-28 not applied yet/);
  // Dividend 1.00 ex 08-28 with the previous close 100 (08-27): prices before × (1 − 1 ÷ 100) = 0.99; off unless chosen.
  const div = [{ type: 'dividend', symbol: 'XYZ', exDate: '2026-08-28', amount: 1 }];
  within(adjustHistoryRows(rows, 'XYZ', div, { mode: 'splitsDividends', clockDate: '2026-09-01', exchange: 'US' }).rows[0][9], 99, 1e-9);
  assert.equal(adjustHistoryRows(rows, 'XYZ', div, { mode: 'splits', clockDate: '2026-09-01', exchange: 'US' }).applied, 0);
  // On a US stock's day chart: 2-for-1 halves the history bars before the ex-date (tick 0.01: 200 → 100.00 = 10,000 ticks).
  const XYZ = { key: 'US:XYZ', exchange: 'US', symbol: 'XYZ', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD' };
  let actions = split;
  const { c } = await chartWith({ inst: XYZ, id: 'schwab|US:XYZ', t0: us('2026-09-01T14:00:00Z'), trades: [[1, 10100, 1, 1]], config: { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 30 },
    host: { requestHistory: async () => rows, corporateActions: () => actions } });
  try {
    await new Promise(r => setTimeout(r, 10)); redraw(c);
    assert.deepEqual(c.bars.slice(0, 3).map(b => b.close), [5000, 10000, 10100]);
    assert.ok(c.markerSpans(0).some(([k, t]) => k === 'dim chart-adjusted' && /^split-adjusted history: split 2:1 ex 2026-08-31 · 2 row\(s\) before the ex-date\(s\)/.test(t)));
    // The table changes (Sessions panel): the kept rows are adjusted again — no new history request.
    actions = []; c.corporateCheck = 0; redraw(c);
    assert.deepEqual(c.bars.slice(0, 2).map(b => b.close), [10000, 20000]);
    c.setConfig({ corporate: 'off' }); actions = split; c.corporateCheck = 0; redraw(c); assert.equal(c.bars[1].close, 20000);
  } finally { c.dispose(); }
});

// ---- 6c: the TD Regime strip's band ----------------------------------------------------------------------------------

test('TD Regime strip: its own band under the price plot (never over the bars) with the heatmap or when chosen; label in the readout', async () => {
  const trades = [[1, 100, 1, 1], [61, 101, 1, 1]];
  let { c } = await chartWith({ trades });
  try { assert.equal(c.layout.regime, null); assert.equal(c.canvas.dataset.regimeStrip, ''); } finally { c.dispose(); }
  ({ c } = await chartWith({ trades, config: { heatmap: { ...(await import('../src/desk/chart/types.ts')).defaultChartConfig().heatmap, enabled: true } } }));
  try {
    const L = c.layout; assert.deepEqual([L.regime.y, L.regime.h, L.regime.w], [L.plot.h, 7, L.plot.w]); assert.equal(L.time.y, L.plot.h + 7);
    assert.equal(JSON.parse(c.canvas.dataset.regimeStrip).y, L.plot.h);
    assert.ok(c.markerSpans(1).some(([k, t]) => k === 'dim chart-regime' && t.startsWith('Regime')));
    c.setConfig({ heatmap: { ...c.config.heatmap, regime: false } }); c.frame(); assert.equal(c.layout.regime, null); // the heatmap's own toggle turns it off
  } finally { c.dispose(); }
  ({ c } = await chartWith({ trades, config: { regimeAlways: true } }));
  try { assert.equal(c.layout.regime.h, 7); } finally { c.dispose(); }
});

test('F09.06 TPO chosen dates (each side by side or combined) and side-by-side sessions scrolled back, by hand on the naked-POC fixture', async () => {
  const { tpoScopeProfile, readTpoSettings, parseTpoDates } = await import('../src/desk/tpo.ts');
  // S1 (10-06): 100 ×3 TPOs, 101 ×1 → POC 100. S2 (10-07): 105 ×2, 101, 106 → POC 105. S3 (10-08, current): 103, 100, 104 once each.
  const NK = [['2026-10-05T22:00:30Z', 101], ['2026-10-05T22:05:00Z', 100], ['2026-10-05T22:35:00Z', 100], ['2026-10-05T23:05:00Z', 100],
    ['2026-10-06T22:05:00Z', 105], ['2026-10-06T22:40:00Z', 105], ['2026-10-06T23:10:00Z', 101], ['2026-10-06T23:15:00Z', 106],
    ['2026-10-07T22:05:00Z', 103], ['2026-10-08T13:00:00Z', 100], ['2026-10-08T13:05:00Z', 104]];
  const tape = new Tape(4); for (const [iso, tick] of NK) tape.push(us(iso), tick, 1, 1, 0);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, us('2026-10-05T22:00:00Z')); b.update(tape);
  const o = { session: 'eth', exchange: 'CME', sessionOpenUs: u => segmentStart('CME', u / 1000) * 1000, periodMinutes: 30, tape, barSeconds: 60 };
  let r = tpoScopeProfile(b.bars, { ...o, scope: 'dates', dates: '2026-10-08, 2026-10-06' });
  assert.deepEqual(r.units.map(u => [u.label, u.result.poc]), [['2026-10-06', 100], ['2026-10-08', r.units[1].result.poc]]);
  assert.equal(r.result, r.units[1].result); // the values are the newest shown's
  // Combined: 100 = 3 + 1 TPOs, 101, 103, 104 once → POC 100.
  r = tpoScopeProfile(b.bars, { ...o, scope: 'dates', dates: '2026-10-06, 2026-10-08', datesCombine: true });
  assert.equal(r.units.length, 1); assert.equal(r.result.poc, 100); assert.equal(r.result.rows.get(100).length, 4);
  // A date the loaded data does not reach is stated, never filled.
  r = tpoScopeProfile(b.bars, { ...o, scope: 'dates', dates: '2026-10-05, 2026-10-07' });
  assert.deepEqual(r.units.map(u => u.label), ['2026-10-07']); assert.ok(r.result.notes.some(n => n.level === 'warn' && /not in the loaded data or no session that day: 2026-10-05/.test(n.text)));
  assert.equal(tpoScopeProfile(b.bars, { ...o, scope: 'dates', dates: '' }).scope, 'current'); // none chosen: the current session, said
  assert.deepEqual(parseTpoDates('2026-10-08 2026-02-30, 2026-10-06'), { dates: ['2026-10-06', '2026-10-08'], problems: ['TPO date "2026-02-30" is not a date (YYYY-MM-DD): left out'] });
  assert.deepEqual([readTpoSettings({ scope: 'dates', dates: '2026-10-06', datesCombine: true }).settings.scope, readTpoSettings({ datesCombine: 'x' }).problems.length], ['dates', 1]);
  // Last 2 side by side scrolled back 1: S1 and S2, the values S2's (POC 105); back 5 stops where the loaded data ends (2: S1 newest).
  r = tpoScopeProfile(b.bars, { ...o, scope: 'multiple', sessions: 2, offset: 1 });
  assert.deepEqual([r.units.map(u => u.label), r.result.poc, r.offset], [['2026-10-06', '2026-10-07'], 105, 1]);
  r = tpoScopeProfile(b.bars, { ...o, scope: 'multiple', sessions: 2, offset: 5 });
  assert.deepEqual([r.units.map(u => u.label), r.offset], [['2026-10-05', '2026-10-06'], 2]);
  assert.equal(tpoScopeProfile(b.bars, { ...o, scope: 'multiple', sessions: 2 }).offset, undefined); // not scrolled: as before
});

test('chart panel wiring: the hedging column gets the panel\'s chain, a dragged profile range becomes a typed range, corporate actions from the Sessions table', async () => {
  const { win, doc } = installFakeDom();
  const { MarketStore } = await import('../src/desk/store.ts');
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createChartPanel } = await import('../src/desk/panels/chart-panel.ts');
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape: tapeOf([[0, 16600, 1, 1], [600, 16604, 1, -1]], us('2026-10-12T14:00:00Z')), ready: true, version: 1 });
  const asked = [];
  const stores = { status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {}, watch: () => ({ store, release() {} }),
    requestChain: async (id, at) => { asked.push(['chain', id, at]); return { chain: e29Chain(), ratio: 41.5, captures: [], note: '' }; } };
  const ctx = new DeskContext({ request: async (kind, x) => { asked.push([kind, x?.id]); return kind === 'gex-heatmap' ? { buckets: [] } : { rows: [] }; }, onState: () => () => {} }, stores);
  stores.conn = ctx.conn;
  const panel = createChartPanel(ctx, { marketId: 'sim|CME:ESZ6', link: 'none', config: { historyDays: 0, profiles: [{ column: 'hedging', width: 110 }], gexHeat: { enabled: true, opacity: 0.4 }, spec: { kind: 'time', seconds: 300 } } }, doc, () => {});
  doc.body.append(panel.element);
  const area = panel.element.querySelector('.chart-area'); area.clientWidth = 900; area.clientHeight = 500;
  try {
    win.runFrames(); await new Promise(r => setTimeout(r, 5)); win.runFrames(); win.runFrames();
    assert.ok(asked.some(a => a[0] === 'chain' && a[1] === 'sim|CME:ESZ6' && a[2] === null));
    assert.ok(asked.some(a => a[0] === 'gex-heatmap'));
    const canvas = area.querySelector('.chart-canvas');
    assert.equal(JSON.parse(canvas.dataset.hedgingColumn).status, 'ok');
    // The Profile range tool's drag (09:00 → 09:10 CDT): one typed range of new session profiles, whole minutes, exchange time.
    area.dispatchEvent({ type: 'chart-pick-range', detail: { fromUs: us('2026-10-12T14:00:00Z'), toUs: us('2026-10-12T14:10:00Z') } });
    const st = panel.state().config.studies.find(x => x.type === 'vprofiles');
    assert.deepEqual([st.settings.layout, st.settings.ranges], ['ranges', '2026-10-12 09:00 → 2026-10-12 09:10']);
    area.dispatchEvent({ type: 'chart-pick-range', detail: { fromUs: us('2026-10-12T14:20:30Z'), toUs: us('2026-10-12T14:25:10Z') } });
    assert.equal(panel.state().config.studies.find(x => x.type === 'vprofiles').settings.ranges, '2026-10-12 09:00 → 2026-10-12 09:10; 2026-10-12 09:20 → 2026-10-12 09:26');
  } finally { panel.dispose(); }
});
