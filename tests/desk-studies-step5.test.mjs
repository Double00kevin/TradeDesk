// PROJECT ordered-plan step 5 — studies, inputs and alerts (F08.01, F08.02, F08.03, F08.04, F08.05, F08.08, F08.09).
// Rules: docs/STUDIES.md (#instances, #chart-inputs, #variants, #dynamic-poc, #vwap, #deep-delta, #alert-conditions,
// #context-studies). Expected values are worked by hand in the comments, never read back from the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { computeStudy } from '../src/core/studylib.mjs';

const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const T0 = us('2026-10-07T14:00:00Z'); // 09:00 CDT
const _ = null;
const sd = await import('../src/desk/chart/study-defs.ts');

async function chartOf(trades, extra = {}, inst = ES, id = 'sim|CME:ESZ6') {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4); for (const [s, tick, size, side, flags] of trades) tape.push(T0 + s * 1e6, tick, size, side, flags ?? 0);
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 120, tickPx: 10 }, ...extra },
    { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, tape };
}
const redraw = c => { c.invalidate(); c.frame(); };
const hook = (c, prefix, id) => c.canvas.dataset[prefix + id.replace(/[^a-zA-Z0-9]/g, '_')];
// One-minute bars with closes 100, 104, 108, 104 (one buy print each, sizes 1, 2, 3, 4): bar i at 14:0i.
const FOUR = [[1, 100, 1, 1], [61, 104, 2, 1], [121, 108, 3, 1], [181, 104, 4, 1]];

// ---- F08.01 instances ---------------------------------------------------------------------------------------------------

test('instances: order, names, hidden, value labels and per-output styles (pure rules)', () => {
  const A = { id: 'a', type: 'lib:ma', enabled: true, settings: { place: 'pane', src: 'volume' } }, B = { id: 'b', type: 'lib:rsi', enabled: true, settings: { place: 'pane' } }, C = { id: 'c', type: 'ema', enabled: true, settings: { length: 9 } };
  assert.deepEqual(sd.moveStudy([A, B, C], 'c', -1).map(s => s.id), ['a', 'c', 'b']);
  assert.deepEqual(sd.moveStudy([A, B, C], 'a', -1).map(s => s.id), ['a', 'b', 'c'], 'out of range: unchanged');
  // Study panes follow the list order; volume and delta keep their slots (0 and 2).
  const panes = [{ study: 'volume', height: 0.1 }, { study: 'study:a', height: 0.2 }, { study: 'delta', height: 0.1 }, { study: 'study:b', height: 0.3 }];
  assert.deepEqual(sd.orderStudyPanes(panes, [B, A]).map(p => p.study + ':' + p.height), ['volume:0.1', 'study:b:0.3', 'delta:0.1', 'study:a:0.2']);
  // Hidden: computed, but its pane goes away; off: likewise; on again: back at the bottom.
  assert.deepEqual(sd.syncStudyPanes(panes, [{ ...A, hidden: true }, B]).map(p => p.study), ['volume', 'delta', 'study:b']);
  assert.deepEqual(sd.syncStudyPanes([{ study: 'volume', height: 0.1 }], [A, B]).map(p => p.study), ['volume', 'study:a', 'study:b']);
  assert.equal(sd.isComputed({ ...A, hidden: true }), true); assert.equal(sd.isDrawn({ ...A, hidden: true }), false); assert.equal(sd.isDrawn({ ...A, enabled: false }), false);
  // Titles: the name when set (trimmed), otherwise the generated description.
  assert.equal(sd.studyTitle({ ...C, name: '  Fast  ' }), 'Fast'); assert.equal(sd.studyTitle(C), 'EMA 9'); assert.equal(sd.studyTitle({ ...C, name: '   ' }), 'EMA 9');
  // Styles: saved values over defaults; width clamped 0.5–6; dash 0/1/2 → solid / [6,3] / [2,3]; unknown outputs and bad colours dropped.
  assert.deepEqual(sd.readStyles('lib:bollinger', { upper: { color: '#ff0000', width: 9, dash: 2, show: false }, bogus: { color: '#00ff00' }, lower: { color: 'red' } }), { upper: { color: '#ff0000', width: 6, dash: 2, show: false } });
  const st = { ...A, type: 'lib:bollinger', styles: { upper: { color: '#ff0000', width: 9, dash: 2, show: false } } };
  assert.deepEqual(sd.outputStyle(st, 'upper', { color: '#111111', width: 1.2 }), { color: '#ff0000', width: 6, dash: [2, 3], show: false });
  assert.deepEqual(sd.outputStyle(st, 'mid', { color: '#111111', width: 1.2, dash: [4, 3] }), { color: '#111111', width: 1.2, dash: [4, 3], show: true });
  assert.deepEqual(sd.studyOutputs('lib:bollinger').map(o => o[0]), ['mid', 'upper', 'lower']);
  // Template-bar toggles: off keeps the instance (settings, name, styles) off; on enables it again (not a new one).
  const ib = { id: 'ib1', type: 'ib', enabled: true, settings: { minutes: 30 }, name: 'IB 30' };
  const off = sd.toggleStudyInstance([C, ib], 'ib', false, { minutes: 60 }, 'new');
  assert.deepEqual(off[1], { ...ib, enabled: false });
  assert.deepEqual(sd.toggleStudyInstance(off, 'ib', true, { minutes: 60 }, 'new')[1], { ...ib, enabled: true, hidden: false });
  assert.deepEqual(sd.toggleStudyInstance([C], 'ib', true, { minutes: 60 }, 'new')[1], { id: 'new', type: 'ib', enabled: true, settings: { minutes: 60 } });
  // State kept per instance: computed ones only; 'layout:' keys belong to their instance.
  const caches = [new Map([['a', 1], ['gone', 2]]), new Map([['layout:a', 1], ['layout:gone', 1], ['b', 3]])];
  assert.equal(sd.pruneInstanceCaches(caches, sd.keptStateIds([A, { ...B, enabled: false }])), 3);
  assert.deepEqual(caches.map(m => [...m.keys()]), [['a'], ['layout:a']]);
});

test('instances on the chart: two averages, a hidden one in the hover values, names and value labels; removal drops kept state', async () => {
  const fast = { id: 'f', type: 'lib:ma', enabled: true, settings: { length: 2, type: 'sma', place: 'overlay' }, name: 'Fast' };
  const slow = { id: 's', type: 'lib:ma', enabled: true, settings: { length: 3, type: 'sma', place: 'overlay' }, hidden: true };
  const bb = { id: 'bb', type: 'lib:bollinger', enabled: true, settings: { length: 2, mult: 1, place: 'overlay' }, styles: { upper: { show: false } } };
  const vw = { id: 'vw', type: 'vwapx', enabled: true, settings: { mode: 'session', value: 30, anchor: '', envelope: 'sd', band1: 1, band2: 0, band3: 0 } };
  const dd = { id: 'dd', type: 'deepdelta', enabled: true, settings: { ...sd.STUDY_DEFS.deepdelta.defaults } };
  const { c } = await chartOf(FOUR, { studies: [fast, slow, bb, vw, dd] });
  try {
    // Fast SMA(2) at bar 3: (108 + 104) / 2 = 106 ticks = 26.50; SMA(3) = (104 + 108 + 104) / 3 = 105.33 ticks.
    const at = c.studiesAt(3);
    assert.deepEqual(at.map(s => s.label.split(' ⚠')[0]), ['Fast', 'Moving average (hidden)', 'Bollinger Bands', 'VWAP (session)']);
    assert.match(at[3].label, /⚠ .*may have started before the loaded data/); // one session loaded: coverage says so in the hover details
    assert.equal(at[0].values[0][1], 26.5); assert.ok(Math.abs(at[1].values[0][1] - 316 / 3 * 0.25) < 1e-9);
    // Drawn: the named one labels "Average 26.50" at the right edge; the hidden one is not drawn at all.
    assert.deepEqual(JSON.parse(hook(c, 'ovl_', 'f')), { title: 'Fast', labels: ['Average 26.50'] });
    assert.equal(hook(c, 'ovl_', 's'), undefined);
    // Bollinger(2, ×1) at bar 3: mid 106, σ = 2 → lower 104 = 26.00; the upper output is styled hidden: not labelled.
    assert.deepEqual(JSON.parse(hook(c, 'ovl_', 'bb')).labels, ['Middle 26.50', 'Lower 26.00']);
    // Value labels off: drawn, unlabelled.
    c.setConfig({ studies: [{ ...fast, labels: false }, slow, bb, vw, dd] }); redraw(c);
    assert.deepEqual(JSON.parse(hook(c, 'ovl_', 'f')).labels, []);
    // Kept per-instance state (resumable VWAP and Deep Delta) exists, and goes with its instance.
    assert.deepEqual(c.instanceStateIds().vwap, ['vw']); assert.deepEqual(c.instanceStateIds().deepDelta, ['dd']);
    c.setConfig({ studies: [fast, { ...vw, enabled: false }] }); redraw(c);
    assert.deepEqual(c.instanceStateIds(), { vwap: [], deepDelta: [], levels: [] });
  } finally { c.dispose(); }
});

// ---- F08.02 inputs -----------------------------------------------------------------------------------------------------

test('chart inputs: a study of another study, of volume and of counts; units, placement, refused cycles and off sources', async () => {
  const base = { id: 'base', type: 'lib:ma', enabled: true, settings: { length: 1, type: 'sma', place: 'overlay' } };
  const nested = { id: 'nested', type: 'lib:ma', enabled: true, settings: { length: 2, type: 'sma', place: 'overlay', src: 'study:base#ma' } };
  const volMa = { id: 'vol', type: 'lib:ma', enabled: true, settings: { length: 2, type: 'sma', place: 'overlay', src: 'volume' } };
  const ofVol = { id: 'ofvol', type: 'lib:ma', enabled: true, settings: { length: 1, type: 'sma', place: 'overlay', src: 'study:vol#ma' } };
  const kelt = { id: 'k', type: 'lib:keltner', enabled: true, settings: { length: 2, mult: 1, atrLength: 2, src: 'study:vol#ma' } };
  const { c } = await chartOf(FOUR, { studies: [nested, base, volMa, ofVol, kelt] });
  try {
    const v = c.studyValues();
    // SMA(1) of close = close; SMA(2) of that at bar 3 = (108 + 104) / 2 = 106 ticks — computed after its input although listed first.
    assert.deepEqual(v.nested.values.ma, [_, 102, 106, 106]);
    // SMA(2) of volume (1 2 3 4) = 1.5 2.5 3.5 contracts; a study of it is volume, so a lower pane (never the price scale), not × tick size.
    assert.deepEqual(v.ofvol.values.ma, [_, 1.5, 2.5, 3.5]);
    assert.equal(sd.libPlace('lib:ma', ofVol.settings, c.config.studies), 'pane');
    assert.deepEqual(sd.syncStudyPanes([], c.config.studies).map(p => p.study), ['study:vol', 'study:ofvol', 'study:k']); // the price-input studies stay on the price scale
    assert.deepEqual(sd.libDisplayValues('lib:ma', ofVol.settings, v.ofvol.values, 0.25, c.config.studies).values.ma, [_, 1.5, 2.5, 3.5]);
    assert.equal(sd.chartOutputUnit(nested, 'ma', c.config.studies), 'level');
    // A price-only study refuses a volume input.
    assert.match(v.k.error, /needs a price input/);
    // A cycle is refused with a message (never a value), on both sides.
    c.setConfig({ studies: [{ ...base, settings: { ...base.settings, src: 'study:nested#ma' } }, nested] }); redraw(c);
    const w = c.studyValues(); assert.match(w.base.error, /input cycle/); assert.match(w.nested.error, /input cycle|input study/);
    // The source turned off or removed: unknown with the reason.
    c.setConfig({ studies: [{ ...base, enabled: false }, nested] }); redraw(c);
    assert.match(c.studyValues().nested.error, /is off/);
    c.setConfig({ studies: [nested] }); redraw(c);
    assert.match(c.studyValues().nested.error, /input study removed/);
    // The dialog offers the other instances' outputs, never itself nor a study that reads it (no cycle can be chosen).
    const choices = sd.studyInputChoices(base, [base, nested, volMa]).map(x => x[0]);
    assert.ok(choices.includes('study:vol#ma') && !choices.includes('study:base#ma') && !choices.includes('study:nested#ma'), choices.join());
    // A saved study input survives the settings validation.
    assert.equal(sd.studySettings('lib:ma', { ...nested.settings }).src, 'study:base#ma');
  } finally { c.dispose(); }
});

test('chart inputs: executions (trades), aggregate trades (orders) and delta stay distinct; unknown side is unknown', async () => {
  // Bar 0: prints 100×2 buy and 100×3 buy at the same second (one aggregate order, two executions) and 101×4 no side.
  const { c } = await chartOf([[1, 100, 2, 1], [1, 100, 3, 1], [2, 101, 4, 0], [61, 102, 1, -1]], {
    studies: ['trades', 'orders', 'delta', 'volume'].map(src => ({ id: src, type: 'lib:ma', enabled: true, settings: { length: 1, type: 'sma', src } })) });
  try {
    const v = c.studyValues();
    assert.deepEqual([v.trades.values.ma, v.orders.values.ma, v.delta.values.ma, v.volume.values.ma], [[3, 1], [2, 1], [5, -1], [9, 1]]);
    // MBO-derived inputs are not offered (no per-bar MBO series): the sources are bar values only.
    assert.deepEqual(sd.CHART_SOURCES.map(s => s[0]), ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'delta', 'trades', 'orders']);
  } finally { c.dispose(); }
});

// ---- F08.03 conventional variants, Dynamic POC, CVD histogram -----------------------------------------------------------

const near = (a, b, tol = 1e-9) => a == null || b == null ? a === b : Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const close = (actual, expected, tol = 1e-9, msg = '') => { assert.equal(actual.length, expected.length, msg + ' length'); actual.forEach((v, i) => assert.ok(near(v, expected[i], tol), msg + ' [' + i + '] ' + v + ' ≠ ' + expected[i])); };
/** Bars from closes: high = close + 1, low = close − 1, open = previous close (first: close), volume 1. */
const fromCloses = cs => cs.map((c, i) => ({ start: i * 60e6, open: i ? cs[i - 1] : c, high: c + 1, low: c - 1, close: c, volume: 1, trades: 1 }));
const hlc = rows => rows.map(([h, l, c], i) => ({ start: i * 60e6, open: c, high: h, low: l, close: c, volume: 1, trades: 1 }));
const lib = (id, bars, p, extra = {}) => computeStudy(id, bars, { p, ...extra });

test('variants worked by hand: MA offset, Bollinger average / estimator, RSI and ATR smoothing, MACD types, Keltner, Stochastic, regression width', () => {
  // SMA(2) of 1 2 3 4 5 = 1.5 2.5 3.5 4.5 from bar 1; offset 1 shows each one bar later.
  close(lib('ma', fromCloses([1, 2, 3, 4, 5]), { length: 2, offset: 1 }).ma, [_, _, 1.5, 2.5, 3.5]);
  // Bollinger(2, ×1), EMA middle on 1 2 4: EMA2 (k = 2/3, seeded 1) = 5/3, 29/9; population σ of {1,2} = 0.5, of {2,4} = 1; sample: √0.5, √2.
  const be = lib('bollinger', fromCloses([1, 2, 4]), { length: 2, mult: 1, maType: 'ema' }); close(be.mid, [_, 5 / 3, 29 / 9]); close(be.upper, [_, 5 / 3 + 0.5, 29 / 9 + 1]);
  close(lib('bollinger', fromCloses([1, 2, 4]), { length: 2, mult: 1, sample: 1 }).lower, [_, 1.5 - Math.SQRT1_2, 3 - Math.SQRT2]);
  // RSI(2) on 1 2 3 2 (changes +1 +1 −1). Cutler (SMA): gains 1, ½; losses 0, ½ → 100, 50. EMA: gains 1, ⅓; losses 0, ⅔ → 100, 33.33.
  close(lib('rsi', fromCloses([1, 2, 3, 2]), { length: 2, smoothing: 'sma' }).rsi, [_, _, 100, 50]);
  close(lib('rsi', fromCloses([1, 2, 3, 2]), { length: 2, smoothing: 'ema' }).rsi, [_, _, 100, 100 - 100 / 1.5]);
  // MACD with simple averages: SMA1 − SMA2 of 1 2 4 = 0.5, 1; SMA2 signal 0.75; histogram 0.25.
  const m = lib('macd', fromCloses([1, 2, 4]), { fast: 1, slow: 2, signal: 2, oscType: 'sma', signalType: 'sma' }); close(m.macd, [_, 0.5, 1]); close(m.signal, [_, _, 0.75]); close(m.hist, [_, _, 0.25]);
  // ATR(2) on (10,8,9) (12,9,11) (13,10,12): true range 2, 3, 3 → Wilder 2.5, 2.75; SMA 2.5, 3; EMA (seeded 2) 8/3, 26/9.
  const tb = hlc([[10, 8, 9], [12, 9, 11], [13, 10, 12]]);
  close(lib('atr', tb, { length: 2 }).atr, [_, 2.5, 2.75]); close(lib('atr', tb, { length: 2, smoothing: 'sma' }).atr, [_, 2.5, 3]); close(lib('atr', tb, { length: 2, smoothing: 'ema' }).atr, [_, 8 / 3, 26 / 9]);
  // Keltner(2, ×1) with an SMA middle and range bands: SMA2 of closes 9 11 12 = 10, 11.5; mean (high − low) 2.5, 3 → 12.5 / 7.5, 14.5 / 8.5.
  const k = lib('keltner', tb, { length: 2, mult: 1, atrLength: 2, maType: 'sma', bands: 'range' }); close(k.upper, [_, 12.5, 14.5]); close(k.lower, [_, 7.5, 8.5]);
  // Stochastic(2, 2, 1) on closes 1 3 2 5: raw %K 75, 33.33, 80. SMA2 → 54.17, 56.67; EMA2 (seeded 75) → 47.22, 69.07.
  close(lib('stochastic', fromCloses([1, 3, 2, 5]), { length: 2, smoothK: 2, smoothD: 1 }).k, [_, _, (75 + 100 / 3) / 2, (100 / 3 + 80) / 2]);
  const ek = 100 / 3 * 2 / 3 + 75 / 3; close(lib('stochastic', fromCloses([1, 3, 2, 5]), { length: 2, smoothK: 2, smoothD: 1, smoothType: 'ema' }).k, [_, _, ek, 80 * 2 / 3 + ek / 3]);
  // Regression channel(3) of 1 2 4: residuals 1/6, −1/3, 1/6 → largest |residual| 1/3; ×2 → 23/6 ± 2/3.
  close(lib('regchannel', fromCloses([1, 2, 4]), { length: 3, mult: 2, width: 'maxdev' }).upper, [_, _, 23 / 6 + 2 / 3]);
});

test('variants worked by hand: Super Trend with an SMA ATR, Zig Zag in percent', () => {
  // Closes 10 11 12 9 8 13 11 (high = close + 1, low = close − 1). True range 2 2 2 4 2 6 3 → SMA(2) ATR 2 2 3 3 4 4.5.
  // Bands hl2 ± ATR, ratcheting: down-trend line 13, 13, 12, 11; bar 5 closes 13 above the upper band 11 → up, line = lower band 9 (13 − 4);
  // bar 6: lower band 11 − 4.5 = 6.5 would be lower, kept at 9.
  const st = lib('supertrend', fromCloses([10, 11, 12, 9, 8, 13, 11]), { length: 2, mult: 1, atrSmoothing: 'sma' });
  close(st.value, [_, 13, 13, 12, 11, 9, 9]); close(st.trend, [_, -1, -1, -1, -1, 1, 1]);
  // Zig Zag on (h, l): (100,95) (110,105) (100,98) (105,99) (109,104).
  // Percent 10: low 95 confirmed at bar 1 (110 − 95 = 15 ≥ 9.5); high 110 at bar 2 (110 − 98 = 12 ≥ 11); low 98 at bar 4 (109 − 98 = 11 ≥ 9.8).
  const zb = [[100, 95], [110, 105], [100, 98], [105, 99], [109, 104]].map(([h, l], i) => ({ start: i, open: l, high: h, low: l, close: l, volume: 1, trades: 1 }));
  const zp = lib('zigzag', zb, { mode: 'percent', percent: 10 }); assert.deepEqual(zp._pivots.map(q => [q.index, q.price, q.confirmedAt]), [[0, 95, 1], [1, 110, 2], [2, 98, 4]]);
  // Ticks 12: the same first two pivots; 109 − 98 = 11 < 12 → no third.
  assert.deepEqual(lib('zigzag', zb, { reversal: 12 })._pivots.map(q => [q.index, q.price, q.confirmedAt]), [[0, 95, 1], [1, 110, 2]]);
});

test('variants worked by hand: weekly / monthly pivots and ADR, Price Movement Levels custom base and level growth (CME calendar)', async () => {
  const { segmentStart } = await import('../src/core/session.mjs');
  const sessionOf = start => segmentStart('CME', start / 1000);
  const day = (date, hh, mm, o, h, l, c) => ({ start: Date.parse(date + 'T' + hh + ':' + mm + ':00Z') * 1000, open: o, high: h, low: l, close: c, volume: 1, trades: 1 });
  // One 15:00 UTC (10:00 CDT) bar per trading day, Mon 2026-10-05 … Fri 10-09, then Mon 10-12 and Tue 10-13.
  const bars = [day('2026-10-05', 15, '00', 100, 110, 95, 105), day('2026-10-06', 15, '00', 105, 112, 100, 108), day('2026-10-07', 15, '00', 108, 115, 104, 110), day('2026-10-08', 15, '00', 110, 111, 90, 92),
    day('2026-10-09', 15, '00', 92, 100, 91, 99), day('2026-10-12', 15, '00', 99, 104, 97, 101), day('2026-10-13', 15, '00', 101, 106, 96, 100)];
  // Week of Oct 5: H 115, L 90, C 99 → classic P = 304/3, R1 = 2P − L, S1 = 2P − H; nothing before the week completes.
  const wk = lib('pivots', bars, { period: 'week' }, { sessionOf, exchange: 'CME' });
  close(wk.p, [_, _, _, _, _, 304 / 3, 304 / 3]); close(wk.r1, [_, _, _, _, _, 608 / 3 - 90, 608 / 3 - 90]); close(wk.s1, [_, _, _, _, _, 608 / 3 - 115, 608 / 3 - 115]);
  // Session pivots (default) on Tue use Mon: (110 + 95 + 105) / 3.
  close(lib('pivots', bars, {}, { sessionOf, exchange: 'CME' }).p.slice(0, 2), [_, 310 / 3]);
  // Weekly ADR(1): last week's range 25; this week so far Mon (L 97, H 104) → 122 / 79; with Tue (H 106, L 96) → 121 / 81.
  const adr = lib('adr', bars, { length: 1, period: 'week' }, { sessionOf, exchange: 'CME' });
  close(adr.adr.slice(5), [25, 25]); close(adr.up.slice(5), [122, 121]); close(adr.down.slice(5), [79, 81]); close(adr.adr.slice(0, 5), [_, _, _, _, _]);
  // Monthly: bars on Tue Sep 1 (H 120, L 80, C 90) and Wed Sep 30 (H 118, L 85, C 88), then Thu Oct 1: September H 120, L 80, C 88.
  const mb = [day('2026-09-01', 15, '00', 100, 120, 80, 90), day('2026-09-30', 15, '00', 90, 118, 85, 88), day('2026-10-01', 15, '00', 88, 95, 86, 94)];
  close(lib('pivots', mb, { period: 'month' }, { sessionOf, exchange: 'CME' }).p, [_, _, 96]); // (120 + 80 + 88) / 3
  // A first week / month that does not start on its first trading date may be partial: never used as the prior period.
  close(lib('pivots', mb.slice(1), { period: 'month' }, { sessionOf, exchange: 'CME' }).p, [_, _], 'September loaded from the 30th only');
  close(lib('pivots', bars.slice(1), { period: 'week' }, { sessionOf, exchange: 'CME' }).p, [_, _, _, _, _, _], 'the week of Oct 5 loaded from Tuesday only');
  close(lib('adr', bars.slice(1), { length: 1, period: 'week' }, { sessionOf, exchange: 'CME' }).adr, [_, _, _, _, _, _]);
  // Price Movement Levels with a custom 08:30 base: bars 08:00, 08:30, 09:00 CDT on Oct 7, then 07:00 and 08:30 CDT on Oct 8.
  const pb = [day('2026-10-07', 13, '00', 90, 91, 89, 90), day('2026-10-07', 13, '30', 100, 101, 99, 100), day('2026-10-07', 14, '00', 101, 102, 100, 101), day('2026-10-08', 12, '00', 103, 104, 102, 103), day('2026-10-08', 13, '30', 110, 111, 109, 110)];
  const pml = lib('pml', pb, { base: 'custom', time: '08:30', mode: 'ticks', step: 4, levels: 1 }, { sessionOf, exchange: 'CME' });
  close(pml.base, [_, 100, 100, 100, 110]); close(pml.up1, [_, 104, 104, 104, 114]);
  // An evening time (18:00) is on the calendar day before the trading date: Oct 8's base is the first bar at or after 18:00 CDT Oct 7 (23:00 UTC).
  const eb = [day('2026-10-07', 22, '30', 50, 51, 49, 50), day('2026-10-07', 23, '00', 60, 61, 59, 60), day('2026-10-08', 14, '00', 61, 62, 60, 61)];
  close(lib('pml', eb, { base: 'custom', time: '18:00', mode: 'ticks', step: 1, levels: 1 }, { sessionOf, exchange: 'CME' }).base, [_, 60, 60]);
  // Growth: base 100 (open), 4-tick steps, 1 level; the session reaches 109 / 99 → levels grow to 3 (112 lies beyond 109).
  const gb = [{ start: 0, open: 100, high: 101, low: 99, close: 100, volume: 1, trades: 1 }, { start: 1, open: 100, high: 109, low: 99, close: 108, volume: 1, trades: 1 }];
  const g = lib('pml', gb, { mode: 'ticks', step: 4, levels: 1, grow: 1 });
  assert.deepEqual([g.up1, g.up2, g.up3, g.up4, g.dn3], [[104, 104], [_, 108], [_, 112], [_, _], [_, 88]]);
  assert.deepEqual(lib('pml', gb, { mode: 'ticks', step: 4, levels: 1 }).up2, [_, _], 'without growth: one level');
  // Settings: a typed clock that is not a time of day is refused.
  const { checkStudyParams } = await import('../src/core/studylib.mjs');
  assert.deepEqual(checkStudyParams('pml', { time: '25:00' }), ['time must be a time of day HH:MM']);
});

test('variants keep the earlier defaults; rule wording names them only when set', async () => {
  const { describeNode } = await import('../src/core/pattern.mjs');
  // Defaults reproduce the earlier study exactly (the TA-Lib and hand tests in desk-studylib run on the defaults).
  const b = fromCloses([3, 1, 4, 1, 5, 9, 2, 6, 5, 3, 5, 8, 9, 7, 9, 3, 2, 3, 8, 4]);
  for (const [id, p] of [['ma', { offset: 0 }], ['bollinger', { maType: 'sma', sample: 0 }], ['rsi', { smoothing: 'wilder' }], ['macd', { oscType: 'ema', signalType: 'ema' }], ['atr', { smoothing: 'wilder' }], ['keltner', { maType: 'ema', bands: 'atr' }], ['stochastic', { smoothType: 'sma' }], ['regchannel', { width: 'stdev' }], ['zigzag', { mode: 'ticks' }], ['pivots', { period: 'session' }], ['adr', { period: 'day' }], ['supertrend', { atrSmoothing: 'wilder' }]])
    assert.deepEqual(lib(id, b, p), lib(id, b, {}), id);
  assert.equal(describeNode({ k: 'study', s: 'rsi', p: {}, off: 0 }), 'RSI 14');
  assert.equal(describeNode({ k: 'study', s: 'rsi', p: { smoothing: 'sma' }, off: 0 }), 'RSI 14 smoothing sma');
  // Chart forms that do not carry a variant leave it unset (its default applies); a bad clock text keeps the default.
  assert.deepEqual(sd.studySettings('lib:rsi', { length: 9 }), { length: 9, src: 'close', place: 'pane', color: '' });
  assert.equal(sd.studySettings('lib:pml', { time: '7:5' }).time, '08:30');
  assert.equal(sd.studySettings('lib:pml', { time: '07:05' }).time, '07:05');
});

test('Dynamic POC (developing POC / value area, the profile levels calculation), CVD histogram and "draw only the newest N sessions"', async () => {
  // Bar 0 (14:00): 100 ×5 buy, 101 ×2 sell → POC 100. Bar 1 (14:01): 101 ×6 buy → session 100 ×5, 101 ×8 → POC 101.
  // Delta: bar 0 = 5 − 2 = +3, bar 1 = +6 → cumulative 3, 9.
  const dp = { id: 'dp', type: 'dpoc', enabled: true, settings: { va: true, vaPercent: 70 } };
  const pv = { id: 'pv', type: 'lib:pivots', enabled: true, settings: { place: 'overlay', lastSessions: 1 } };
  const { c } = await chartOf([[1, 100, 5, 1], [2, 101, 2, -1], [61, 101, 6, 1]], { studies: [dp, pv], panes: [{ study: 'cvdh', height: 0.2 }] });
  try {
    const v = c.studyValues().dp;
    assert.deepEqual(v.poc, [100, 101]);
    // Value area 70 %: bar 0 (7 contracts, 4.9 needed) is the POC row 100 alone (5); bar 1 (13, 9.1 needed): 101 (8) + 100 (5).
    assert.deepEqual([v.vah, v.val], [[100, 101], [100, 100]]);
    assert.deepEqual(JSON.parse(hook(c, 'dpoc_', 'dp')), { i: 1, poc: 101, vah: 101, val: 100 });
    assert.deepEqual(c.studiesAt(1).find(s => s.label === 'Dynamic POC').values, [['POC', 101], ['VAH', 101], ['VAL', 100]]);
    assert.equal(c.canvas.dataset.cvdh, '3|9');
    // The same session through the profile-levels study gives the same developing POC (one calculation).
    c.setConfig({ studies: [dp, { id: 'pl', type: 'plevels', enabled: true, settings: { developing: true, developingVa: true } }] }); redraw(c);
    assert.deepEqual(c.studyValues().pl.developing.poc, v.poc);
  } finally { c.dispose(); }
  // Two sessions (Oct 7 and Oct 8, 09:00 CDT): pivots of the prior session drawn only for the newest one (bars from index 2);
  // Oct 8's P = (101 + 100 + 101) / 3 = 302/3 ticks = 25.17.
  const two = await chartOf([[1, 100, 5, 1], [2, 101, 2, -1], [61, 101, 6, 1], [86401, 104, 1, 1]], { studies: [pv] });
  try {
    redraw(two.c);
    const o = JSON.parse(hook(two.c, 'ovl_', 'pv')); assert.equal(o.from, 2); assert.equal(o.labels[0], 'P 25.17');
    assert.ok(near(two.c.studyValues().pv.values.p[2], 302 / 3));
  } finally { two.c.dispose(); }
});

// ---- F08.04 VWAP ------------------------------------------------------------------------------------------------------

test('VWAP weekly and monthly anchors, the RTH split, coverage; the rule input uses the same calculation', async () => {
  const { vwapConfig, vwapCoverage } = await import('../src/core/vwap.mjs');
  const { segmentStart } = await import('../src/core/session.mjs');
  const eth = start => segmentStart('CME', start / 1000), rthOf = start => segmentStart('CME', start / 1000, 'rth');
  const bar = (iso, rows) => ({ start: Date.parse(iso) * 1000, history: true, last: -1, first: -1, volume: rows.reduce((a, r) => a + r[1], 0), fp: new Map(rows.map(([t, q]) => [t, [0, q, 0]])), fpMissing: false });
  // Fri Oct 9 15:00Z: 100 ×2. Sun Oct 11 23:00Z (18:00 CDT: the session trading for Mon Oct 12): 110 ×1. Tue Oct 13: 108 ×3.
  const wb = [bar('2026-10-09T15:00:00Z', [[100, 2]]), bar('2026-10-11T23:00:00Z', [[110, 1]]), bar('2026-10-13T15:00:00Z', [[108, 3]])];
  const w = vwapConfig(wb, null, { mode: 'week', sessionOf: eth, exchange: 'CME' });
  // The Sunday-evening bar starts the week of Oct 12 (its trading date is Monday): 110, then (110 + 3·108) / 4 = 108.5.
  assert.deepEqual(w.mid, [100, 110, 108.5]);
  assert.deepEqual(vwapConfig(wb, null, { mode: 'session', sessionOf: eth }).mid, [100, 110, 108], 'session: every bar its own session');
  // Monthly: Wed Sep 30 100 ×1, Thu Oct 1 120 ×1, Fri Oct 2 110 ×3 → 100, 120, (120 + 330)/4 = 112.5.
  const mb = [bar('2026-09-30T15:00:00Z', [[100, 1]]), bar('2026-10-01T15:00:00Z', [[120, 1]]), bar('2026-10-02T15:00:00Z', [[110, 3]])];
  assert.deepEqual(vwapConfig(mb, null, { mode: 'month', sessionOf: eth, exchange: 'CME' }).mid, [100, 120, 112.5]);
  // RTH split (the DOM's RTH period): 08:00 CDT overnight 100 ×1, 09:00 CDT regular hours 110 ×1 → reset at the 08:30 open.
  const rb = [bar('2026-10-07T13:00:00Z', [[100, 1]]), bar('2026-10-07T14:00:00Z', [[110, 1]])];
  assert.deepEqual(vwapConfig(rb, null, { mode: 'session', sessionOf: rthOf }).mid, [100, 110]);
  assert.deepEqual(vwapConfig(rb, null, { mode: 'session', sessionOf: eth }).mid, [100, 105]);
  // Coverage: the current week begins inside the loaded data (a bar of the earlier week exists) → complete; one week alone → may start late.
  assert.equal(vwapCoverage(wb, null, { mode: 'week' }, w).complete, true);
  const only = vwapCoverage(wb.slice(1), null, { mode: 'week' }, vwapConfig(wb.slice(1), null, { mode: 'week', sessionOf: eth, exchange: 'CME' }));
  assert.equal(only.complete, false); assert.match(only.text, /may have started before the loaded data/);
  // Anchored: an anchor before the tape is not covered; rolling: covered once the window lies inside the tape.
  const tape = new Tape(4); for (let k = 0; k < 6; k++) tape.push(T0 + k * 10e6, 100 + k, 1, 1, 0);
  const tb = [{ start: T0, first: 0, last: 5, history: false, volume: 6, fp: new Map() }];
  assert.equal(vwapCoverage(tb, tape, { mode: 'anchored', anchorUs: T0 - 60e6 }, vwapConfig(tb, tape, { mode: 'anchored', anchorUs: T0 - 60e6 })).complete, false);
  assert.equal(vwapCoverage(tb, tape, { mode: 'anchored', anchorUs: T0 + 20e6 }, vwapConfig(tb, tape, { mode: 'anchored', anchorUs: T0 + 20e6 })).complete, true);
  assert.equal(vwapCoverage(tb, tape, { mode: 'seconds', value: 20 }, vwapConfig(tb, tape, { mode: 'seconds', value: 20 })).complete, true);
  assert.equal(vwapCoverage(tb, tape, { mode: 'seconds', value: 600 }, vwapConfig(tb, tape, { mode: 'seconds', value: 600 })).complete, false);
  // Rules and alerts: the library's vwapx in weekly mode is the same calculation.
  assert.deepEqual(computeStudy('vwapx', wb, { p: { mode: 'week' }, tape: new Tape(4), sessionOf: eth, exchange: 'CME' }).mid, [100, 110, 108.5]);
});

test('VWAP on the chart: the anchor tool anchors at the clicked bar; coverage is shown with the value; a weekly instance is its own configuration', async () => {
  const wk = { id: 'w', type: 'vwapx', enabled: true, settings: { ...sd.STUDY_DEFS.vwapx.defaults, mode: 'week' } };
  const { c } = await chartOf(FOUR, { studies: [wk] });
  try {
    // Four buy prints 100×1, 104×2, 108×3, 104×4 in one week → (100 + 208 + 324 + 416) / 10 = 104.8 ticks; the week starts before the data → ⚠.
    assert.ok(Math.abs(c.studyValues().w.mid[3] - 104.8) < 1e-9);
    assert.equal(JSON.parse(hook(c, 'vwapcov_', 'w')).complete, false);
    assert.equal(sd.studyTitle(wk), 'VWAP weekly ±1/2σ');
    // Anchor tool: a click on bar 2 asks the panel for an anchored VWAP from that bar's start.
    let anchored = null; c.root.addEventListener('chart-anchor', e => { anchored = e.detail.barStart; });
    c.setTool('avwap'); c.pointerDown({ offsetX: c.x(2), offsetY: 100, pointerId: 1 });
    assert.equal(anchored, T0 + 120e6); assert.equal(c.tool, null);
  } finally { c.dispose(); }
});

// ---- F08.05 Deep Delta: magnitude bands, grouping, colours, the refused "Order" unit ------------------------------------

test('Deep Delta magnitude bands and bars grouped, by hand; chart, DOM settings and rules share the calculation', async () => {
  const { deepDelta } = await import('../src/core/deepdelta.mjs');
  const { validateRule, evaluateRule, describeNode, PATTERN_VERSION } = await import('../src/core/pattern.mjs');
  const { BarBuilder } = await import('../src/desk/bars.ts');
  // Bar 0: buy 10, sell 3 → Δ +7. Bar 1: buy 2, sell 30 → Δ −28. Bar 2: buy 60 → Δ +60 (plus 5 with no side: unknown).
  const tape = new Tape(8);
  for (const [s, size, side] of [[1, 10, 1], [2, 3, -1], [61, 2, 1], [62, 30, -1], [121, 60, 1], [122, 5, 0]]) tape.push(T0 + s * 1e6, 100, size, side, 0);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, T0); b.update(tape); const bars = b.bars;
  const bands = [{ enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 50 }, { enabled: true, min: 50, max: 0 }, { enabled: true, min: 0, max: 30 }];
  const r = deepDelta(bars, tape, { mode: 'bands', input: 'volume', ranges: bands });
  // |Δ| 7 → bands 1 and 4 (0–30 overlaps 5–20); 28 → bands 2 and 4; 60 → band 3. Out of a band: 0.
  assert.deepEqual(r.series.map(ser => ser.map(x => x.delta)), [[7, 0, 0], [0, -28, 0], [0, 0, 60], [7, -28, 0]]);
  assert.deepEqual(r.series[2].map(x => x.unknown), [0, 0, 5], 'unknown side kept with the bar, in its band');
  // Grouped by 2 (classic): the sum of the last two bars: −21, +32; the first is unknown (window not full); no running high/low.
  const g = deepDelta(bars, tape, { mode: 'classic', input: 'volume', group: 2 });
  assert.deepEqual(g.series[0].map(x => x && [x.delta, x.max]), [null, [-21, null], [32, null]]);
  // The chart study reads the same settings (mode, group, colours) through deepDeltaConfig.
  assert.deepEqual(sd.deepDeltaConfig({ ...sd.STUDY_DEFS.deepdelta.defaults, mode: 'bands', group: 3 }).mode, 'bands');
  assert.equal(sd.deepDeltaConfig({ mode: 'ranges', group: 0 }).group, undefined, 'no grouping: the configuration is as before'); assert.equal(sd.deepDeltaConfig({ mode: 'ranges', group: 3 }).group, 3);
  // Rules: band 2's delta = 0, −28, 0; a sum of two overlapping bands of the same bar is refused, of disjoint bands allowed.
  const dd = (range, extra = {}) => ({ k: 'dd', p: { mode: 'bands', input: 'volume', ranges: bands, ...extra }, range, out: 'delta', off: 0 });
  const rule = expr => ({ version: PATTERN_VERSION, name: 'b', trigger: 'every', expr });
  const ok = rule({ k: 'cmp', op: '<', a: dd(2), b: { k: 'num', v: 0 } });
  assert.deepEqual(validateRule(ok).errors, []);
  assert.deepEqual(evaluateRule(ok, bars, { tape }).values, [false, true, false]);
  assert.match(validateRule(rule({ k: 'cmp', op: '>', a: { k: 'math', op: '+', a: dd(1), b: dd(4) }, b: { k: 'num', v: 0 } })).errors.map(e => e.message).join(), /overlap/);
  assert.deepEqual(validateRule(rule({ k: 'cmp', op: '>', a: { k: 'math', op: '+', a: dd(1), b: dd(3) }, b: { k: 'num', v: 0 } })).errors, []);
  assert.equal(describeNode(dd(2, { group: 2 })), 'Deep Delta band 2 (|Δ| 20–50), sum of 2 bars net delta (volume, contracts)');
  // The "Order" unit reads the per-order MBO feed (feat/rules-inputs-final, DEFINITIONS B1): accepted, and it needs that feed.
  const order = validateRule(rule({ k: 'cmp', op: '>', a: { ...dd(1), p: { mode: 'ranges', input: 'order', ranges: bands } }, b: { k: 'num', v: 0 } }));
  assert.deepEqual(order.errors, []); assert.ok(order.needs.has('orders'));
});

// ---- F08.09 context studies ---------------------------------------------------------------------------------------------

const hl = (rows, extra = {}) => rows.map(([h, l, c, v], i) => ({ start: i * 60e6, open: c ?? l, high: h, low: l, close: c ?? l, volume: v ?? 1, trades: 1, ...extra }));

test('Swing Point by hand: confirmed only after the right bars, provisional meanwhile; ties are no swing', () => {
  // Highs 10 12 11 13 12 12 14 · lows 8 9 9 10 11 10 12 (left 1, right 1).
  const b = [[10, 8], [12, 9], [11, 9], [13, 10], [12, 11], [12, 10], [14, 12]].map(([h, l], i) => ({ start: i, open: l, high: h, low: l, close: l, volume: 1, trades: 1 }));
  const s = lib('swing', b, { left: 1, right: 1 });
  // High 12 (bar 1) confirmed at bar 2; 13 (bar 3) at bar 4; 12 = 12 at bars 4–5 is no swing. Low 10 (bar 5) at bar 6; 9 = 9 is none.
  assert.deepEqual([s.high, s.low], [[_, _, 12, 12, 13, 13, 13], [_, _, _, _, _, _, 10]]);
  // Provisional: a bar above (below) its left bar with no right bar yet.
  assert.deepEqual([s.provHigh, s.provLow], [[_, 12, _, 13, _, _, 14], [_, _, _, _, _, 10, _]]);
  assert.deepEqual(s._marks.filter(m => m.confirmed).map(m => [m.index, m.kind, m.known]), [[1, 'high', 2], [3, 'high', 4], [5, 'low', 6]]);
  assert.deepEqual(s._marks.filter(m => !m.confirmed).map(m => [m.index, m.kind]), [[6, 'high']], 'the newest bar is a provisional high, drawn hollow');
});

test('Gap Detector by hand (session gaps and their fill), FVG Identifier (three-bar gaps, fill), Volume Swing, Divergence', () => {
  const sessionOf = start => Math.floor(start / 1e9);
  const ses = [[1, 100, 102, 99, 101], [1, 101, 103, 100, 102], [2, 106, 107, 105, 106], [2, 106, 106, 101, 103], [3, 103, 104, 102, 104]].map(([s, o, h, l, c], i) => ({ start: s * 1e9 + i, open: o, high: h, low: l, close: c, volume: 1, trades: 1 }));
  // Session 2 opens 106 over session 1's close 102: +4, filled at bar 3 (low 101 ≤ 102). Session 3 opens at 103 = prior close: 0 (filled).
  const g = lib('gaps', ses, {}, { sessionOf });
  assert.deepEqual([g.gap, g.priorClose, g.open, g.fill], [[_, _, 4, 4, 0], [_, _, 102, 102, 103], [_, _, 106, 106, 103], [_, _, 0, 1, 1]]);
  assert.deepEqual(g._zones.map(z => [z.from, z.to, z.top, z.bottom, z.kind, z.filled]), [[2, 3, 106, 102, 'up', true]]);
  assert.deepEqual(lib('gaps', ses, { minTicks: 5 }, { sessionOf }).fill, [_, _, 1, 1, 1], 'below the minimum: no gap zone');
  // FVG: (10,8) (14,11) (16,12): low 12 > high 10 two bars back → bullish 10–12 at bar 2; bar 4's low 9 fills it.
  // … (12,10) (11,9) (8,6): high 8 < low 10 two bars back → bearish 8–10 at bar 7.
  const f = lib('fvg', hl([[10, 8], [14, 11], [16, 12], [13, 11], [12, 9], [12, 10], [11, 9], [8, 6]]), {});
  assert.deepEqual([f.bullTop, f.bullBottom, f.bearTop, f.bearBottom, f.count], [[_, _, 12, 12, _, _, _, _], [_, _, 10, 10, _, _, _, _], [_, _, _, _, _, _, _, 10], [_, _, _, _, _, _, _, 8], [0, 0, 1, 1, 0, 0, 0, 1]]);
  assert.deepEqual(f._zones.map(z => [z.from, z.to, z.kind, z.filled, z.known]), [[1, 4, 'bull', true, 2], [6, null, 'bear', false, 7]]);
  // Volume Swing (Zig Zag 3 ticks) on (10,9) (12,11) (13,12) (11,9) (10,8) (12,11), volumes 1–6: swings low 9 @0 (known 1), high 13 @2 (3), low 8 @4 (5).
  const vs = lib('volswing', hl([[10, 9, 9, 1], [12, 11, 11, 2], [13, 12, 12, 3], [11, 9, 9, 4], [10, 8, 8, 5], [12, 11, 11, 6]]), { mode: 'ticks', reversal: 3 });
  assert.deepEqual([vs.leg, vs.lastLeg], [[_, 2, 5, 4, 9, 6], [_, _, _, 5, 5, 9]]);
  // Divergence (momentum 1, swings 1/1): lows 10 8 9 7 9, closes 11 8 10 9 10: swing lows 8 (bar 1) and 7 (bar 3, known at 4);
  // momentum −3 then −1: a lower low with a higher oscillator → regular bullish +1 at bar 4, never before.
  const db = [[12, 10, 11], [9, 8, 8], [11, 9, 10], [10, 7, 9], [11, 9, 10]].map(([h, l, c], i) => ({ start: i, open: c, high: h, low: l, close: c, volume: 1, trades: 1 }));
  const dv = lib('divergence', db, { osc: 'momentum', length: 1, left: 1, right: 1 });
  assert.deepEqual(dv.signal, [_, _, 0, 0, 1]); assert.deepEqual(dv._marks.map(m => [m.index, m.label, m.known]), [[3, 'bull div', 4]]);
  assert.deepEqual(lib('divergence', db.slice(0, 4), { osc: 'momentum', length: 1, left: 1, right: 1 }).signal, [_, _, 0, 0], 'no signal before the swing is confirmed');
});

test('Speed of Tape: prints and contracts per second over the window; unknown until the tape covers it; cancelled prints excluded', () => {
  const tape = new Tape(8);
  for (const [s, size, flags] of [[0, 1], [1, 2], [2, 3], [3, 4], [10, 5], [11, 6], [11, 100, FLAG.CANCELLED]]) tape.push(T0 + s * 1e6, 100, size, 1, flags ?? 0);
  // Window 5 s at 00:03 reaches before the first print (00:00) → unknown; at 00:11: prints at 10 and 11 → 2 / 5 = 0.4 per second, 11 / 5 = 2.2 contracts.
  const r = computeStudy('tapespeed', [{ start: T0, first: 0, last: 3 }, { start: T0 + 5e6, first: 4, last: 6 }], { p: { window: 5 }, tape });
  assert.deepEqual([r.prints, r.volume], [[_, 0.4], [_, 2.2]]);
  assert.deepEqual(computeStudy('tapespeedi', [{ start: T0, first: -1, last: -1, history: true }], { tape }).prints, [_], 'history bars: unknown');
  assert.ok(sd.STUDY_DEFS.tapespeed && !sd.STUDY_DEFS['lib:tapespeed'], 'drawn as its own chart type');
});

test('Session Marker on the chart: ETH open, RTH open / close by the exchange calendar; context studies are rule inputs', async () => {
  // 08:00 CDT (before the RTH open) · 09:00 (regular hours) · 15:00 (after the 15:00 close) · 16:00 · 18:00 CDT (the session trading for Oct 8).
  const { c } = await chartOf([[-3600, 100, 1, 1], [0, 101, 1, 1], [6 * 3600, 102, 1, 1], [7 * 3600, 103, 1, 1], [9 * 3600, 104, 1, 1]], {
    studies: [{ id: 'm', type: 'sessmark', enabled: true, settings: { ...sd.STUDY_DEFS.sessmark.defaults } }, { id: 'm2', type: 'sessmark', enabled: true, settings: { ...sd.STUDY_DEFS.sessmark.defaults, rthClose: true, label: 'weekday' } }] });
  try {
    c.view.rightIndex = c.bars.length - 1; redraw(c);
    assert.deepEqual(c.studyValues().m.map(x => [x.index, x.kind, x.label]), [[1, 'rthOpen', 'RTH'], [4, 'eth', '2026-10-08']]);
    assert.deepEqual(c.studyValues().m2.map(x => [x.index, x.kind, x.label]), [[1, 'rthOpen', 'RTH'], [2, 'rthClose', 'RTH close'], [4, 'eth', 'Thu']]);
  } finally { c.dispose(); }
  const { validateRule, PATTERN_VERSION } = await import('../src/core/pattern.mjs');
  for (const [s, out] of [['fvg', 'count'], ['swing', 'high'], ['gaps', 'gap'], ['divergence', 'signal'], ['volswing', 'lastLeg']])
    assert.deepEqual(validateRule({ version: PATTERN_VERSION, name: 'x', trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'study', s, p: {}, out, off: 0 }, b: { k: 'num', v: 0 } } }).errors, [], s);
});
