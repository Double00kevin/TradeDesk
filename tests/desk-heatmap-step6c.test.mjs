// Heatmap and MBO step 6c (F12.01–F12.05, F13.01, F13.02, F13.06, E14 labels): hand-worked expected values through the
// real calculation paths (docs/HEATMAP.md). Synthetic: offline evidence only, never acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { HeatSeries } from '../src/core/heatmap.mjs';
import { RegimeTracker, classifyMinute, nearDepth, smoothSeries, heatGaps, median } from '../src/core/regime.mjs';
import { readHeatSettings, projectColumn, heatScale, aggregate, heatCoverage, levelValue, chooseResolution } from '../src/core/heat-view.mjs';
import * as heatView from '../src/core/heat-view.mjs';
import { FlowTracker, flowBars } from '../src/core/heat-flow.mjs';
import { signalEvidence, cumulativeSignalSeries, SIGNAL_RULES_VERSION as MODEL_RULES } from '../src/core/signal-models.mjs';
import { SignalEngine, SIGNAL_RULES_VERSION } from '../server/desk/signals.mjs';
import { Market } from '../server/desk/market.mjs';

const MIN = 60000;
/** One keyframe heat column per second: bid at 100 and ask at 101 holding `depth` between them, `e` updates/s. */
function minuteColumns(minute, depth, e, { skipFrom = null, skipTo = null } = {}) {
  const out = [];
  for (let s = 0; s < 60; s++) {
    const t = minute * MIN + s * 1000;
    if (skipFrom != null && t >= skipFrom && t < skipTo) continue;
    out.push({ t, k: 1, r: [100, depth / 2, 0, 101, 0, depth / 2], e });
  }
  return out;
}
/** Two prints per minute spanning `range` ticks (sell at 1000, buy at 1000 + range). */
function minutePrints(tape, minute, range) { tape.push((minute * MIN + 10000) * 1000, 1000, 1, -1); tape.push((minute * MIN + 20000) * 1000, 1000 + range, 1, 1); }

function regimeFixture({ gapInMinute31 = false } = {}) {
  const cols = [], tape = new Tape(256);
  for (let m = 0; m < 30; m++) { cols.push(...minuteColumns(m, 2000, 400)); minutePrints(tape, m, 6); }
  cols.push(...minuteColumns(30, 900, 1000)); minutePrints(tape, 30, 8);
  cols.push(...minuteColumns(31, 900, 1000, gapInMinute31 ? { skipFrom: 31 * MIN + 20000, skipTo: 31 * MIN + 26500 } : {})); minutePrints(tape, 31, 8);
  cols.push(...minuteColumns(32, 2000, 400)); minutePrints(tape, 32, 6);
  cols.push({ t: 33 * MIN, k: 1, r: [100, 1000, 0, 101, 0, 1000], e: 400 }); // data clock passes minute 32's end
  return { cols, tape };
}

test('regime (E20 / F12.04): the DEFINITIONS validation sequence — Stressed candidate, confirmed at minute 2, kept through a Normal minute', () => {
  const { cols, tape } = regimeFixture();
  const r = new RegimeTracker(); r.addColumns(cols, 0);
  const out = r.evaluate(tape), byStart = new Map(out.minutes.map(m => [m.start / MIN, m]));
  // Hand values: medians depth 2,000, updates 400/s, range 6. Minute 30: d 900/2000 = 0.45, u 1000/400 = 2.5, v 8/6.
  const m30 = byStart.get(30), m31 = byStart.get(31), m32 = byStart.get(32);
  assert.equal(m30.d, 0.45); assert.equal(m30.uRatio, 2.5); assert.equal(m30.v, 8 / 6);
  assert.deepEqual([m30.cls, m30.regime], ['Stressed', 'Normal']); // candidate only
  assert.deepEqual([m31.cls, m31.regime, m31.confirmedAt], ['Stressed', 'Stressed', 32 * MIN]); // confirmed at the end of the second minute
  assert.deepEqual([m32.cls, m32.regime], ['Normal', 'Stressed']); // one Normal minute does not change it
  // Warm-up: the first 10 minutes have no trailing medians (C8); Normal is confirmed at the end of minute 11.
  assert.deepEqual(out.minutes.slice(0, 10).map(m => m.status), Array(10).fill('warming'));
  assert.deepEqual([byStart.get(10).cls, byStart.get(10).regime, byStart.get(11).regime, byStart.get(11).confirmedAt], ['Normal', null, 'Normal', 12 * MIN]);
  assert.equal(out.minutes.length, 33); // minute 33 is forming: not judged
});

test('regime: an 8 s column gap makes its minute "no data" and restarts the medians (C7)', () => {
  const { cols, tape } = regimeFixture({ gapInMinute31: true });
  const r = new RegimeTracker(); r.addColumns(cols, 0);
  const out = r.evaluate(tape), byStart = new Map(out.minutes.map(m => [m.start / MIN, m]));
  assert.equal(byStart.get(31).status, 'no data');
  assert.equal(byStart.get(32).status, 'warming'); // medians restarted at the gap
  // td-regime v2 (feat/regime-current): the gap clears the current regime (was: Normal carried); the last confirmed stays as history.
  // The Stressed candidate of minute 30 was never confirmed.
  assert.deepEqual([byStart.get(31).regime, byStart.get(32).regime, byStart.get(32).lastConfirmed, byStart.get(32).lastConfirmedAt], [null, null, 'Normal', 12 * MIN]);
  assert.deepEqual(out.gaps, [[31 * MIN + 19000, 31 * MIN + 27000]]);
});

test('regime: after a feed gap the trailing medians hold only the minutes wholly after it (the gap minutes never enter; ≥ 10, else warming)', () => {
  // ESZ6 2026-10-12 shape (fix/regime-median): no columns 32:30–34:20. Minute 34 (partial, range 6) is "no data" and is not in the
  // baseline: at minute 48 it is minutes 35–47 (13 ranges, median 3) → v 5/3, Active; minute 44 is still warming (9 minutes).
  const cols = [], tape = new Tape(256), ranges = new Map([...Array.from({ length: 33 }, (_, m) => [m, 4]), [34, 6], ...[2, 4, 3, 2, 5, 3, 4, 2, 3, 4, 5, 3, 4].map((r, i) => [35 + i, r]), ...Array.from({ length: 10 }, (_, i) => [48 + i, 5])]);
  for (let t = 0; t <= 58 * MIN; t += 1000) if (t <= 32 * MIN + 30000 || t >= 34 * MIN + 20000) cols.push({ t, k: 1, r: [100, 1000, 0, 101, 0, 1000], e: 400 });
  for (const [m, r] of ranges) { const a = m === 34 ? 30000 : 10000; tape.push((m * MIN + a) * 1000, 1000, 1, -1); tape.push((m * MIN + a + 10000) * 1000, 1000 + r, 1, 1); }
  const r = new RegimeTracker(); r.addColumns(cols, 0);
  const by = new Map(r.evaluate(tape).minutes.map(m => [m.start / MIN, m]));
  assert.deepEqual([by.get(31).cls, by.get(32).status, by.has(33), by.get(34).status], ['Normal', 'no data', false, 'no data']);
  for (let m = 35; m <= 44; m++) assert.equal(by.get(m).status, 'warming');
  assert.deepEqual([by.get(45).cls, by.get(45).v], ['Active', 5 / 3]);
  assert.deepEqual([by.get(48).cls, by.get(48).v, by.get(48).d, by.get(48).uRatio], ['Active', 5 / 3, 1, 1]);
  assert.equal(by.get(49).v, 5 / 3.5); // 14 ranges: the mean of the two middle values (3, 4)
});

test('regime: stale book (no updates for ≥ 5 s) is a gap; session change restarts the medians', () => {
  const cols = [];
  for (let m = 0; m < 12; m++) cols.push(...minuteColumns(m, 2000, 400));
  for (const c of cols) if (c.t >= 5 * MIN + 10000 && c.t < 5 * MIN + 17000) c.e = 0;
  cols.push({ t: 12 * MIN, k: 1, r: [100, 1000, 0, 101, 0, 1000], e: 400 });
  const r = new RegimeTracker(); r.addColumns(cols, 0);
  const out = r.evaluate(new Tape(4));
  assert.equal(out.minutes[5].status, 'no data');
  assert.deepEqual(heatGaps(cols), [{ from: 5 * MIN + 9000, to: 5 * MIN + 16000, kind: 'stale' }]);
  // Sessions split at minute 6: minutes 6… restart their medians (warming for 10 minutes again).
  const s = new RegimeTracker({}, t => (t >= 6 * MIN ? 1 : 0)); s.addColumns(cols, 0);
  assert.ok(s.evaluate(new Tape(4)).minutes.slice(6).every(m => m.status === 'warming'));
});

test('regime: incremental equals fresh; a prefix at C equals the full run up to C (no future data, C5)', () => {
  const { cols, tape } = regimeFixture();
  const full = new RegimeTracker(); full.addColumns(cols, 0); const ref = full.evaluate(tape);
  const inc = new RegimeTracker();
  for (let i = 0; i < cols.length; i += 37) { inc.addColumns(cols.slice(0, i + 37), 0); inc.evaluate(tape); }
  assert.deepEqual(inc.evaluate(tape), ref);
  const budgeted = new RegimeTracker(); let calls = 0; do { budgeted.addColumns(cols, 0, 100); calls++; } while (budgeted.pending);
  assert.equal(calls, Math.ceil(cols.length / 100)); assert.deepEqual(budgeted.evaluate(tape), ref); // spread over frames: same result
  for (const C of [12 * MIN + 30000, 30 * MIN + 45000, 31 * MIN + 30000]) { // the last one is inside the provisional Stressed minute
    const pc = cols.filter(c => c.t <= C), pt = new Tape(256);
    for (let i = 0; i < tape.length; i++) if (tape.time[i] <= C * 1000) pt.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i]);
    const p = new RegimeTracker(); p.addColumns(pc, 0); const got = p.evaluate(pt);
    assert.deepEqual(got.minutes, ref.minutes.filter(m => m.start + MIN <= C));
    if (C === 31 * MIN + 30000) assert.equal(got.provisional, 'Stressed');
  }
});

test('regime: class rules, range-only mode (no book), depth near the mid', () => {
  assert.equal(classifyMinute(0.45, 2.5, 1), 'Stressed'); assert.equal(classifyMinute(0.6, 1, 1), 'Thin'); assert.equal(classifyMinute(1, 1.6, 1), 'Active');
  assert.equal(classifyMinute(1.6, 1, 0.5), 'Thick'); assert.equal(classifyMinute(1, 1, 1), 'Normal'); assert.equal(classifyMinute(null, null, null), 'Normal');
  assert.equal(classifyMinute(null, null, 1.6, false), 'Active'); assert.equal(classifyMinute(null, null, 0.4, false), 'Quiet');
  // Level 1 (no heat columns): minutes from the tape, range-only.
  const tape = new Tape(64);
  for (let m = 0; m < 10; m++) minutePrints(tape, m, 6);
  minutePrints(tape, 10, 10); minutePrints(tape, 11, 2); tape.push(12 * MIN * 1000 + 1, 1000, 1, 1);
  const out = new RegimeTracker().evaluate(tape);
  assert.equal(out.mode, 'range');
  assert.deepEqual(out.minutes.slice(10).map(m => [m.cls, +m.v.toFixed(4)]), [['Active', 1.6667], ['Quiet', 0.3333]]);
  // Depth within ±10 ticks of the mid (100.5): ticks 91…110.
  const lv = new Map([[90, [500, 0]], [91, [7, 0]], [100, [3, 0]], [101, [0, 4]], [110, [0, 5]], [111, [0, 900]]]);
  assert.equal(nearDepth(lv, 10), 19);
  assert.equal(nearDepth(new Map([[100, [3, 0]]]), 10), null); // one side missing
  assert.equal(median([3, 1, 2, 10]), 2.5);
});

test('smoothing with gaps (F12.04): EMA/SMA restart after a gap bar; empty bars stay empty', () => {
  assert.deepEqual(smoothSeries([10, 20, null, 40], null, { kind: 'ema', n: 3 }), [10, 15, null, 27.5]);
  assert.deepEqual(smoothSeries([10, 20, 30, 40], [false, false, true, false], { kind: 'ema', n: 3 }), [10, 15, null, 40]);
  assert.deepEqual(smoothSeries([10, 20, 30, 40], [false, false, true, false], { kind: 'sma', n: 2 }), [null, 15, null, null]);
  assert.deepEqual(smoothSeries([1, null, 3], null, { kind: 'none' }), [1, null, 3]);
});

test('heat display rules (F12.02): depth limit, price rows, side rule, hide vs remove filter, scale; no legend', () => {
  const lv = new Map([[98, [5, 0]], [99, [10, 0]], [100, [20, 0]], [101, [0, 7]], [102, [0, 3]], [103, [0, 50]]]);
  const base = readHeatSettings({}).settings;
  // Depth 2 ticks from the best bid (100) / ask (101): bids 99, 100; asks 101, 102. Rows of 2 ticks: 98 (99), 100 (100 + 101), 102.
  const s = { ...base, depthTicks: 2, priceRows: 2 };
  assert.deepEqual(projectColumn(lv, s).rows, [[98, 10, false, 1], [100, 20, false, 1], [102, 3, false, -1]]);
  assert.deepEqual(projectColumn(lv, { ...s, sides: 'sum' }).rows.find(r => r[0] === 100), [100, 27, false, 1]);
  assert.deepEqual(projectColumn(lv, { ...s, minSize: 5 }).rows.find(r => r[0] === 102), [102, 3, true, -1]); // hidden: kept for the scale
  const removed = projectColumn(lv, { ...s, minSize: 5, filterMode: 'remove' });
  assert.equal(removed.removed, 1); assert.equal(removed.rows.some(r => r[0] === 102), false);
  assert.deepEqual([levelValue(4, 6, 'bidFirst'), levelValue(0, 6, 'bidFirst'), levelValue(4, 6, 'max'), levelValue(4, 6, 'ask')], [4, 6, 6, 6]);
  // Scale: 98.5th percentile of 1…100 = the value at index 98 (99); log level of 9 = 255 × ln 10 ÷ ln 100 = 127.5 → 128.
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  const sc = heatScale(values, base);
  assert.equal(sc.sat, 99); assert.equal(sc.level(9), 128); assert.equal(sc.level(1e6), 255); assert.equal(sc.level(0), 1);
  assert.equal(heatScale(values, { ...base, scale: 'linear' }).level(49.5), 128);
  assert.equal(heatScale([], { ...base, saturation: 'fixed', satFixed: 400, contrast: 2 }).sat, 200);
  // The legend box is gone (Kevin, 2026-11-16): no legend builder, no legend setting; a saved layout that still carries one loads without it.
  assert.equal(heatView.heatLegend, undefined);
  assert.equal('legend' in base, false);
  for (const saved of [true, false]) { const old = readHeatSettings({ enabled: true, legend: saved }); assert.equal('legend' in old.settings, false); assert.deepEqual(old.problems, []); assert.equal(old.settings.enabled, true); }
  // Reader: out-of-range values are replaced and named.
  const bad = readHeatSettings({ contrast: 50, palette: 'nope', depthTicks: -3, flow: { decaySec: 'x' } });
  assert.equal(bad.settings.contrast, 1); assert.equal(bad.settings.palette, 'theme'); assert.equal(bad.settings.depthTicks, 0);
  assert.equal(bad.problems.length, 3);
});

test('heat time resolution (F12.02): 1 s buckets of 250 ms samples by max / mean / last; aggregation uses the real encoder', () => {
  const hs = new HeatSeries(250, Infinity, 50);
  const sizes = [10, 30, 0, 20];
  sizes.forEach((v, i) => hs.sampleWindow(i * 250, new Map(v ? [[100, v]] : []), new Map()));
  const s = readHeatSettings({}).settings;
  const at = how => aggregate(hs.columns, 0, 999, 1000, 250, { ...s, timeAgg: how })[0].rows.get(100)?.[0];
  assert.deepEqual([at('max'), at('mean'), at('last')], [30, 15, 20]);
  const one = aggregate(hs.columns, 0, 999, 250, 250, s); // native resolution: one entry per column, empty column has no rows
  assert.deepEqual(one.map(c => [c.t, c.t1, c.rows.get(100)?.[0] ?? null]), [[0, 250, 10], [250, 500, 30], [500, 750, null], [750, 1000, 20]]);
  const store = { fine: hs.columns, coarse: [], fineRes: 250, coarseRes: 2000, fineBase: 0, coarseBase: 0 };
  assert.deepEqual([chooseResolution({ ...s, timeRes: '15s' }, 60e6, store).bucketMs, chooseResolution(s, 60e6, store).which], [15000, 'fine']);
});

test('coverage of the recorded depth (F12.01): before the first sample, column gaps and stale books are shown, never filled', () => {
  const coarse = [];
  for (let t = 10000; t <= 40000; t += 2000) coarse.push({ t, k: 1, r: [100, 5, 0], e: t >= 20000 && t <= 30000 ? 0 : 9 });
  coarse.push({ t: 60000, k: 1, r: [100, 5, 0], e: 9 });
  const cov = heatCoverage({ coarse, fine: [], coarseRes: 2000, fineRes: 250 }, 0, 70000);
  assert.deepEqual(cov.intervals, [{ from: 0, to: 10000, kind: 'no depth recorded' }, { from: 18000, to: 30000, kind: 'stale' }, { from: 40000, to: 60000, kind: 'no samples' }]);
  assert.deepEqual(heatCoverage({ coarse: [], fine: [] }, 0, 5).intervals, [{ from: 0, to: 5, kind: 'no depth recorded' }]);
});

test('liquidity added / removed (F12.03): removals linked to prints by side, the rest unknown cause; gaps; reset and decay', () => {
  const cols = [{ t: 0, k: 1, r: [99, 40, 0, 100, 50, 0, 101, 0, 30, 102, 0, 20], e: 5 },
    { t: 1000, k: 0, r: [100, 20, 0, 99, 60, 0, 102, 0, 25], e: 5 },
    { t: 8000, k: 0, r: [100, 10, 0], e: 5 }]; // 7 s later: a gap
  const tape = new Tape(16);
  tape.push(500e3, 100, 12, -1);  // sell aggressor hits the 100 bid
  tape.push(600e3, 100, 5, 0);    // no side: never assigned (C2)
  tape.push(700e3, 101, 4, 1);    // buy at 101: the ask there did not shrink
  tape.push(800e3, 100, 9, -1, FLAG.CANCELLED); // cancelled print: counts for nothing
  const f = new FlowTracker({ depthTicks: 2 }); f.addColumns(cols, 0);
  // Hand values: bid 100 −30, bid 99 +20, ask 102 +5 → added 25, removed 30, executed min(30, 12) = 12, unknown 18.
  assert.deepEqual(f.evaluate(tape), [{ t: 1000, gap: false, added: 25, removed: 30, executed: 12, unknown: 18 }, { t: 8000, gap: true, added: 0, removed: 0, executed: 0, unknown: 0 }]);
  assert.deepEqual(f.evaluate(tape, 'bid')[0], { t: 1000, gap: false, added: 20, removed: 30, executed: 12, unknown: 18 });
  assert.deepEqual(f.evaluate(tape, 'ask')[0], { t: 1000, gap: false, added: 5, removed: 0, executed: 0, unknown: 0 });
  // Incremental equals fresh.
  const g = new FlowTracker({ depthTicks: 2 }); g.addColumns(cols.slice(0, 2), 0); g.addColumns(cols, 0);
  assert.deepEqual(g.evaluate(tape), f.evaluate(tape));
  const h = new FlowTracker({ depthTicks: 2 }); h.addColumns(cols, 0, 1); assert.equal(h.pending, true); h.addColumns(cols, 0, 1); h.addColumns(cols, 0, 1); assert.equal(h.pending, false); assert.deepEqual(h.evaluate(tape), f.evaluate(tape));
  // Bars: decay half-life 10 s — 10 at t 0 s, then 10 × 0.5 + 10 = 15 at t 10 s; a session change restarts the sum.
  const steps = [{ t: 0, gap: false, added: 10, removed: 0, executed: 0, unknown: 0 }, { t: 10000, gap: false, added: 10, removed: 0, executed: 0, unknown: 0 }];
  assert.deepEqual(flowBars(steps, [0, 5e6], { series: 'added', decaySec: 10 }).cumulative, [10, 15]);
  assert.deepEqual(flowBars(steps, [0, 5e6], { series: 'added', segmentOf: t => (t >= 5e6 ? 1 : 0) }).cumulative, [10, 10]);
  assert.deepEqual(flowBars(steps, [0, 5e6], { series: 'added', reset: 'anchor', anchorMs: 5000 }).cumulative, [null, 10]);
  const gapBars = flowBars(f.evaluate(tape), [0, 5e6], {});
  assert.deepEqual([gapBars.bars[0].net, gapBars.bars[1].gap], [-5, true]);
});

const K = 'CME:ESZ6', px = tick => tick * 0.25;
const T = (time, tick, size, side, agg = '', passive = '') => ['T', K, 'U', time, px(tick), size, side, agg, passive, '', time, 0, 0, 0];
const D = (op, side, tick, size, id, prio, time) => ['D', K, op, side, px(tick), size, id, String(prio), null, time, 'U'];
function market() { const m = new Market(K); m.apply(['QI', K, 0, 0, [[px(100), 10, 1]], [[px(101), 20, 1]]]); m.apply(['DE', K, 0]); return m; }

test('E14 / F13.01 labels through the real market path: native refill, native over-fill, unclassified re-add; passive ids only from the feed', () => {
  const m = market();
  // Refilled in place after a fill (size up, priority reset at the same price): native.
  m.apply(D('N', 'B', 100, 10, 'X1', 1, 1)); m.apply(T(2, 100, 10, 'S', 'A1', 'X1')); m.apply(D('C', 'B', 100, 0, 'X1', 1, 2)); m.apply(D('C', 'B', 100, 10, 'X1', 9, 3));
  // Filled beyond its displayed peak: native.
  m.apply(D('N', 'A', 105, 4, 'Y1', 1, 4)); m.apply(T(5, 105, 3, 'B', 'A2', 'Y1')); m.apply(T(6, 105, 3, 'B', 'A3', 'Y1'));
  // Same id re-added after a delete, never over-filled: unclassified.
  m.apply(D('N', 'B', 98, 10, 'Z1', 1, 7)); m.apply(T(8, 98, 5, 'S', 'A4', 'Z1')); m.apply(D('X', 'B', 98, 0, 'Z1', 1, 9)); m.apply(D('N', 'B', 98, 10, 'Z1', 5, 10));
  // No passive id on the trade: no iceberg evidence at all (never inferred from price levels).
  m.apply(D('N', 'A', 110, 2, 'W1', 1, 11)); m.apply(T(12, 110, 6, 'B', 'A5', ''));
  const ice = new Map(m.signals.list.filter(s => s.kind === 'iceberg').map(s => [s.detail.order, s]));
  assert.deepEqual([...ice.keys()].sort(), ['X1', 'Y1', 'Z1']);
  assert.deepEqual(['X1', 'Y1', 'Z1'].map(id => { const d = ice.get(id).detail; return [d.basis, d.refills, d.readds, d.overfill]; }), [['native', 1, 0, false], ['native', 0, 0, true], ['unclassified', 0, 1, false]]);
  const ev = signalEvidence(ice.get('Z1'));
  assert.equal(ev.model.id, 'td-iceberg'); assert.equal(ev.model.version, SIGNAL_RULES_VERSION); assert.match(ev.label, /unclassified reload/);
  assert.ok(ev.limitations.some(l => /Hidden total is never known/.test(l)));
  assert.equal(MODEL_RULES, SIGNAL_RULES_VERSION);
});

test('sweep grouping and stop runs are labelled (F13.02: stop origin never claimed); older signals say they are unlabelled', () => {
  const e = new SignalEngine({ absorption: 1e9 });
  const book = { peak: () => 0, shown: () => 0 };
  e.trade(1, 102, 1, 1, 'P0', '', book, { high: null, low: null });
  e.trade(10, 101, 4, 1, 'A9', '', book, { high: 102, low: 100 }); e.trade(10, 102, 3, 1, 'A9', '', book, { high: 102, low: 100 }); e.trade(10, 103, 5, 1, 'A9', '', book, { high: 102, low: 100 });
  e.trade(20, 99, 1, -1, '', '', book, { high: 103, low: 99 }); e.trade(20, 98, 1, -1, '', '', book, { high: 103, low: 99 }); e.trade(20, 97, 1, -1, '', '', book, { high: 103, low: 99 });
  e.trade(30, 97, 1, 1, 'Q', '', book, { high: 103, low: 97 });
  const sweeps = e.list.filter(s => s.kind === 'sweep');
  assert.deepEqual(sweeps.map(s => [s.detail.grouping, s.detail.stopRun]), [['order-id', true], ['time-side', true]]);
  const ev = signalEvidence(sweeps[1]);
  assert.equal(ev.model.id, 'td-stop-run'); assert.equal(ev.basis, 'inferred');
  assert.ok(ev.evidence.includes('stop origin: not supplied by the feed'));
  assert.ok(ev.evidence.some(x => /inferred grouping/.test(x)));
  assert.equal(signalEvidence({ kind: 'iceberg', size: 5, detail: { order: 'Q', shown: 2 } }).basis, 'unlabelled');
  assert.equal(signalEvidence({ kind: 'absorption', size: 50, detail: { broken: true, prints: 3, shown: 10, threshold: 25 } }).invalidation, 'broken: price later traded through the level');
});

test('cumulative iceberg / stop series (F13.02, E19 validation example): each signal counted once at the time it became known', () => {
  const us = (h, m, s) => ((h * 60 + m) * 60 + s) * 1e6;
  const sigs = [
    { id: 'iA', kind: 'iceberg', side: 1, size: 70, time: us(10, 0, 5), at: us(10, 0, 5), hist: [[us(10, 0, 5), 40], [us(10, 1, 10), 70]], detail: {} },
    { id: 'iB', kind: 'iceberg', side: -1, size: 50, time: us(10, 1, 30), at: us(10, 1, 30), hist: [[us(10, 1, 30), 50]], detail: {} },
    { id: 's1', kind: 'sweep', side: -1, size: 120, time: us(10, 0, 40), at: us(10, 0, 40), hist: [[us(10, 0, 40), 120]], detail: { stopRun: true } },
    { id: 's2', kind: 'sweep', side: 1, size: 99, time: us(10, 0, 50), hist: [[us(10, 0, 50), 99]], detail: { stopRun: false } },
  ];
  const bucketOf = t => Math.floor(t / 60e6) * 60e6;
  const out = cumulativeSignalSeries(sigs, { bucketOf });
  assert.deepEqual(out.rows.map(r => [r.bucket === us(10, 0, 0) ? '10:00' : '10:01', r.iceberg, r.icebergCum, r.stop, r.stopCum]), [['10:00', 40, 40, -120, -120], ['10:01', -20, 20, 0, -120]]);
  // As of 10:01:00 only what was known then: A's growth to 70 is not yet booked.
  assert.deepEqual(cumulativeSignalSeries(sigs, { bucketOf, asOfUs: us(10, 1, 0) }).rows.map(r => r.icebergCum), [40]);
  // No order-level data: the iceberg series is unavailable (null), the stop series still works.
  const none = cumulativeSignalSeries(sigs, { bucketOf, mboAvailable: false });
  assert.deepEqual([none.iceberg.available, none.rows[0].icebergCum, none.rows[0].stopCum], [false, null, -120]);
});

test('real market path: Market heat columns (delta-encoded) feed the flow tracker; a prefix of the same market at C gives the same steps (C5)', () => {
  const Q = (side, tick, size, time) => ['Q', K, side, px(tick), size, 1, 0, 'S', 'U', time];
  const build = untilMs => {
    const m = new Market(K);
    m.apply(['QI', K, 0, 0, [[px(100), 50, 1], [px(99), 40, 1]], [[px(101), 30, 1], [px(102), 20, 1]]]);
    const events = [[250, () => m.apply(T(300e3, 100, 12, 'S', 'A1'))], [400, () => m.apply(Q('B', 100, 38, 400e3))], [600, () => m.apply(Q('B', 99, 60, 600e3))],
      [800, () => m.apply(Q('A', 102, 25, 800e3))], [1200, () => m.apply(Q('B', 100, 20, 1200e3))]];
    let k = 0;
    for (let t = 250; t <= untilMs; t += 250) { while (k < events.length && events[k][0] <= t) events[k++][1](); m.replayTime?.(t * 1000); m.sampleHeat(t); }
    return m;
  };
  const full = build(2000);
  const f = new FlowTracker({ depthTicks: 2 }); f.addColumns(full.fine.columns, full.fine.base);
  const steps = f.evaluate(full.tape).filter(s => s.added || s.removed);
  // Hand values: 100 bid 50 → 38 (12 sold at 100 between the samples at 250 and 500 ms: all executed), 99 bid 40 → 60 (+20),
  // 102 ask 20 → 25 (+5), 100 bid 38 → 20 (−18, no print: unknown cause).
  assert.deepEqual(steps.map(s => [s.t, s.added, s.removed, s.executed, s.unknown]), [[500, 0, 12, 12, 0], [750, 20, 0, 0, 0], [1000, 5, 0, 0, 0], [1250, 0, 18, 0, 18]]);
  const part = build(1000), g = new FlowTracker({ depthTicks: 2 }); g.addColumns(part.fine.columns, part.fine.base);
  assert.deepEqual(g.evaluate(part.tape), f.evaluate(full.tape).filter(s => s.t <= 1000));
});
