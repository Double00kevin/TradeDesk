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
    assert.deepEqual(at.map(s => s.label), ['Fast', 'Moving average (hidden)', 'Bollinger Bands', 'VWAP (session)']);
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
