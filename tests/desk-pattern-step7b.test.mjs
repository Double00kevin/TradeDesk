// Step 7b (docs/PATTERN.md): Pattern Builder inputs — confirmed vs provisional outputs, TradeDesk's own studies, footprint
// and bar-statistics inputs (step 3), order-flow signal / MBO inputs (step 6c), liquidity added / removed, option panes,
// session / calendar windows (step 10b) — the held-out split, count-bar and intrabar alerts, study alerts on own studies and
// option panes. Expected values are worked by hand from the doc's rules (or from the shared calculations the doc names as
// the definition), through the real evaluation path (evaluateRule / runRule / the AlertEngine); edge cases: forming bars,
// provisional values, midnight-crossing windows, holidays and early closes, missing MBO / heat / options / calendar,
// partial history and no future data (the value at bar k never reads bar k + 1).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import './helpers/ts.mjs';
import { PATTERN_VERSION, validateRule, evaluateRule, inputSeries, describeNode, unitOf } from '../src/core/pattern.mjs';
import { computeStudy } from '../src/core/studylib.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { TimeBarBuilder } from '../src/core/timebars.mjs';
import { CountBarBuilder } from '../src/core/countbars.mjs';
import { Calendar } from '../src/core/calendar.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { optionPaneValues, SUMMARY_REGIME_BAND, MBO_REASON, LIQ_REASON, OPT_NONE_REASON, OPT_REPLAY_REASON, CAL_REASON, provisionalOf } from '../src/core/rule-inputs.mjs';
import { SERIES_FIELDS } from '../src/core/gex.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine, normaliseRule, studyAlertPattern, OPTION_HOOK_REASON } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { runRule, ruleReport, freezeRun, snapshotReport } = await import('../src/desk/backtest.ts');
const studyDefs = await import('../src/desk/chart/study-defs.ts');

const M = 60e6, S = 1e6;
const R = (expr, over = {}) => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr, ...over });
const calendar = new Calendar(createRequire(import.meta.url)('../data/calendar/exchange-calendar.v1.json'));
const CT = (y, mo, d, h, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) * 1000; // build UTC µs; callers pass UTC hours (CT + 5 in CDT, + 6 in CST)
/** The values of one number-valued part through the real evaluation path. */
const series = (node, bars, ctx = {}) => inputSeries(node, bars, ctx);
/** Bars from a tape through the desk's BarBuilder (the chart's) — `prints` per bar: [second, tick, size, side, flags?]. */
function tapeOf(t0, perBar, barUs = M) {
  const tape = new Tape();
  perBar.forEach((prints, b) => prints.forEach(([sec, tick, size, side, flags]) => tape.push(t0 + b * barUs + sec * S, tick, size, side, flags || 0)));
  return tape;
}
function barsOf(tape, spec = { kind: 'time', seconds: 60 }, sessionStart = 0) { const b = new BarBuilder(spec, sessionStart, 'CME'); b.update(tape); return b.bars; }

// ---- footprint (docs/PATTERN.md#footprint) -------------------------------------------------------------------------------

// The doc's bar: rows (sell / buy / no side) 100: 10/2/0, 101: 4/40/1, 102: 1/15/0, 103: 0/20/0, 104: 6/6/0. At 101 the buy
// volume is two prints (30 and 10) at the same time and side: one aggressive order of 40.
const FP_BAR = [[1, 100, 10, -1], [2, 100, 2, 1], [3, 101, 4, -1], [4, 101, 30, 1], [4, 101, 10, 1], [5, 101, 1, 0], [6, 102, 1, -1], [7, 102, 15, 1], [8, 103, 20, 1], [9, 104, 6, -1], [10, 104, 6, 1]];
const T_FP = Date.UTC(2026, 9, 13, 14, 0) * 1000;

test('footprint inputs: the doc\'s hand-worked bar — imbalances by comparison and zero policy, rows, dominance, POC, size filter', () => {
  const tape = tapeOf(T_FP, [FP_BAR, [[1, 104, 1, 1]]]), bars = barsOf(tape), complete = bars.slice(0, 1), ctx = { tape, periodUs: M };
  const v = (f, p = {}) => series({ k: 'fp', f, p }, complete, ctx)[0];
  assert.deepEqual([v('buyImb'), v('stackedBuy'), v('sellImb')], [3, 1, 0]);
  assert.deepEqual([v('buyImb', { zero: 'any' }), v('sellImb', { zero: 'any' })], [4, 1]);
  assert.deepEqual([v('buyImb', { compare: 'horizontal' }), v('sellImb', { compare: 'horizontal' })], [3, 1]);
  assert.deepEqual([v('domBuy'), v('domSell'), v('poc'), v('volume'), v('delta')], [3, 1, 101, 105, 62]);
  assert.deepEqual([v('buyImb', { rows: 2 }), v('stackedBuy', { rows: 2, stack: 2 })], [2, 0]);
  // Size filter: prints ≥ 20 are 30 @101 and 20 @103 → 50; orders ≥ 20 are 40 @101 and 20 @103 → 60.
  assert.deepEqual([v('volume', { minSize: 20 }), v('delta', { minSize: 20 }), v('volume', { minSize: 20, unit: 'order' }), v('delta', { minSize: 20, unit: 'order' })], [50, 50, 60, 60]);
  // The server's time bars give the same values (one implementation, core/barcalc.mjs).
  const tb = new TimeBarBuilder(60, 0); tb.update(tape);
  for (const [f, p] of [['buyImb', {}], ['sellImb', { zero: 'any' }], ['poc', {}], ['volume', { minSize: 20, unit: 'order' }], ['domBuy', {}]]) assert.equal(series({ k: 'fp', f, p }, tb.bars.slice(0, 1), ctx)[0], v(f, p), f);
  // Unknown, never 0: a history bar without sides (imbalances, dominance, delta), an incomplete footprint, a size filter without trade sizes or without the tape.
  const hist = { ...complete[0], history: true, noAggressor: true, first: -1, last: -1 };
  assert.deepEqual([series({ k: 'fp', f: 'buyImb' }, [hist], ctx)[0], series({ k: 'fp', f: 'delta' }, [hist], ctx)[0], series({ k: 'fp', f: 'volume' }, [hist], ctx)[0]], [null, null, 105]);
  assert.equal(series({ k: 'fp', f: 'volume' }, [{ ...complete[0], fpMissing: true }], ctx)[0], null);
  assert.equal(series({ k: 'fp', f: 'volume', p: { minSize: 5 } }, [hist], ctx)[0], null);
  assert.equal(series({ k: 'fp', f: 'volume', p: { minSize: 5 } }, complete, { periodUs: M })[0], null);
  // The order-flow condition takes the same options (defaults unchanged).
  const stacked = p => evaluateRule(R({ k: 'flow', f: 'stackedBuy', p }), complete, ctx).values[0];
  assert.deepEqual([stacked({ rows: 3, ratio: 3, minVolume: 5 }), stacked({ rows: 4, ratio: 3, minVolume: 5 }), stacked({ rows: 4, ratio: 3, minVolume: 5, zero: 'any' })], [true, false, true]);
  // Settings are checked; the description names every non-default choice.
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'fp', f: 'buyImb', p: { zero: 'never' } }, b: { k: 'num', v: 1 } })).errors[0].message, /zero must be one of minimum, skip, any/);
  assert.match(validateRule(R({ k: 'flow', f: 'stackedBuy', p: { compare: 'up' } })).errors[0].message, /compare must be one of diagonal, horizontal/);
  assert.equal(describeNode({ k: 'fp', f: 'buyImb', p: { compare: 'horizontal', zero: 'any', minSize: 20, unit: 'order' } }), 'footprint buy imbalance rows (size ≥ 20 per order; 3:1, min 5, same price, zero opposite any)');
  assert.deepEqual([unitOf({ k: 'fp', f: 'poc' }), unitOf({ k: 'fp', f: 'buyImb' }), unitOf({ k: 'fp', f: 'delta' })], ['level', 'count', 'volume']);
});

// ---- bar statistics (docs/PATTERN.md#statistics) -------------------------------------------------------------------------

test('bar-statistics inputs: COT from the first and last print at the extremes, rates, averages; session rows and the first-session rule', () => {
  const open = Date.UTC(2026, 9, 12, 22, 0) * 1000; // CME session open Monday 17:00 CDT (trade date 10-13)
  const tape = tapeOf(open, [FP_BAR, [[1, 104, 3, -1]], [[1, 104, 1, 1]]]), bars = barsOf(tape), complete = bars.slice(0, 2);
  const sessionOf = us => segmentStart('CME', us / 1000), ctx = { tape, periodUs: M, sessionOf };
  const s = (f, p = {}) => series({ k: 'stat', f, p }, complete, ctx);
  // High 104 first made by the sell 6 at 9 s: COT = −6 + 6 = 0 (0 %); low 100 first at 1 s: every print, +62 of 105 (59.05 %).
  assert.deepEqual([s('cotHigh')[0], s('cotHighPct')[0], s('cotLow')[0]], [0, 0, 62]);
  assert.ok(Math.abs(s('cotLowPct')[0] - 6200 / 105) < 1e-9);
  // From the last print at the extreme: the buy 6 at 104 (+6, 100 %); the buy 2 at 100 at 2 s (+72 of 95).
  assert.deepEqual([s('cotHigh', { cotFrom: 'last' })[0], s('cotHighPct', { cotFrom: 'last' })[0], s('cotLow', { cotFrom: 'last' })[0]], [6, 100, 72]);
  // Duration: 10 s from the bar start to its last print; 105 contracts, 11 prints, 10 aggressive orders.
  assert.deepEqual([s('duration')[0], s('volRate')[0], s('tradeRate')[0], s('avgOrder')[0], s('unknown')[0]], [10, 10.5, 1.1, 10.5, 1]);
  assert.ok(Math.abs(s('buySell')[0] - 83 / 21) < 1e-12 && Math.abs(s('avgTrade')[0] - 105 / 11) < 1e-12);
  // Session rows: the run starts at the session open, so the first session is complete: 105, then 108; delta 62, then 59.
  assert.deepEqual([s('sessionVolume'), s('sessionDelta')], [[105, 108], [62, 59]]);
  // A run that starts inside a session: its first session is unknown (the data may begin after its open).
  assert.deepEqual(series({ k: 'stat', f: 'sessionVolume' }, complete.slice(1), ctx), [null]);
  // History bar without sides: no-side volume, ratios and session delta unknown; COT unknown without prints.
  const hist = { ...complete[0], history: true, noAggressor: true, first: -1, last: -1, orders: null };
  assert.deepEqual([series({ k: 'stat', f: 'unknown' }, [hist], ctx)[0], series({ k: 'stat', f: 'buySell' }, [hist], ctx)[0], series({ k: 'stat', f: 'cotHigh' }, [hist], ctx)[0], series({ k: 'stat', f: 'avgOrder' }, [hist], ctx)[0]], [null, null, null, null]);
  assert.deepEqual(series({ k: 'stat', f: 'sessionDelta' }, [complete[0], { ...complete[1], noAggressor: true }], ctx), [62, null]);
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'stat', f: 'cotHigh', p: { cotFrom: 'middle' } }, b: { k: 'num', v: 0 } })).errors[0].message, /COT anchor must be first or last/);
});

// ---- order-flow signals / MBO (docs/PATTERN.md#mbo) ----------------------------------------------------------------------

const T_MBO = Date.UTC(2026, 9, 12, 22, 0) * 1000; // session open
const SIGNALS = () => [
  { id: 'A', kind: 'iceberg', side: 1, time: T_MBO + 30 * S, at: T_MBO + 30 * S, size: 10, hist: [[T_MBO + 30 * S, 3], [T_MBO + 50 * S, 7], [T_MBO + 80 * S, 10]], detail: { basis: 'native' } },
  { id: 'S', kind: 'sweep', side: -1, time: T_MBO + 70 * S, size: 20, detail: { stopRun: true, grouping: 'order-id' } },
  { id: 'B', kind: 'iceberg', side: -1, time: T_MBO + 150 * S, at: T_MBO + 150 * S, size: 5, hist: [[T_MBO + 150 * S, 5]], detail: { basis: 'unclassified' } },
];
test('MBO / signal inputs: the doc\'s example — booked when known, per bar and per session; never before known or after the last complete bar', () => {
  const tape = tapeOf(T_MBO, [[[1, 100, 1, 1]], [[1, 100, 1, 1]], [[1, 100, 1, 1]]]), bars = barsOf(tape).slice(0, 2); // bar 2 forming
  const sessionOf = us => segmentStart('CME', us / 1000), base = { periodUs: M, sessionOf, signals: SIGNALS(), mbo: true };
  const s = (f, p = {}, ctx = base) => series({ k: 'mbo', f, p }, bars, ctx);
  assert.deepEqual([s('iceberg'), s('icebergCum'), s('stop'), s('stopCum')], [[7, 3], [7, 10], [0, -20], [0, -20]]);
  // Counts: native icebergs that happened in the bar (size as known at its end: 7 in bar 0); minimum size 8 excludes it.
  assert.deepEqual([s('count', { kind: 'iceberg', basis: 'native' }), s('count', { kind: 'iceberg', basis: 'native', minSize: 8 }), s('count', { kind: 'stopRun' }), s('count', { basis: 'unclassified' })], [[1, 0], [0, 0], [0, 1], [0, 0]]);
  // Without a market-by-order book: iceberg values unknown with the reason; stop runs unchanged.
  const none = { ...base, mbo: false };
  const r = evaluateRule(R({ k: 'cmp', op: '>', a: { k: 'mbo', f: 'iceberg' }, b: { k: 'num', v: 0 } }), bars, none);
  assert.deepEqual([r.values, r.notes], [[null, null], [MBO_REASON]]);
  assert.deepEqual(s('stop', {}, none), [0, -20]);
  assert.deepEqual(s('count', { kind: 'iceberg' }, none), [null, null]);
  // A size history with a gap: the booking inside it makes that bar and its session total unknown.
  const gap = SIGNALS(); gap[0].histGap = [T_MBO + 40 * S, T_MBO + 55 * S];
  assert.deepEqual([s('iceberg', {}, { ...base, signals: gap }), s('icebergCum', {}, { ...base, signals: gap })], [[null, 3], [null, null]]);
  // A run starting inside the session: session totals unknown for that session.
  assert.deepEqual(series({ k: 'mbo', f: 'stopCum' }, bars.slice(1), base), [null]);
  // No future data: signal B (known at 2:30, after the last complete bar) and A's growth at 1:20 do not change bar 0.
  assert.deepEqual(series({ k: 'mbo', f: 'iceberg' }, bars.slice(0, 1), base), [7]);
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'mbo', f: 'count', p: { basis: 'guess' } }, b: { k: 'num', v: 0 } })).errors[0].message, /evidence must be one of/);
  assert.ok(validateRule(R({ k: 'cmp', op: '>', a: { k: 'mbo', f: 'iceberg' }, b: { k: 'num', v: 0 } })).needs.has('mbo'));
  assert.ok(!validateRule(R({ k: 'cmp', op: '>', a: { k: 'mbo', f: 'stop' }, b: { k: 'num', v: 0 } })).needs.has('mbo'));
  // A study of an MBO-derived series (F08.02): SMA(2) of the iceberg contracts per bar = (7 + 3) / 2 at bar 1.
  assert.deepEqual(series({ k: 'study', s: 'ma', p: { length: 2 }, in: { k: 'mbo', f: 'iceberg' } }, bars, base), [null, 5]);
});

// ---- liquidity added / removed (docs/PATTERN.md#liquidity) ---------------------------------------------------------------

test('liquidity inputs: flow steps per bar by their end time; a heat gap or no step is unknown; no heat columns → unavailable', () => {
  // The heatmap test's columns (depth 2): at 1 s added 25, removed 30, executed 12, unknown 18; at 8 s a gap (7 s without a column).
  const cols = [{ t: 0, k: 1, r: [99, 40, 0, 100, 50, 0, 101, 0, 30, 102, 0, 20], e: 5 }, { t: 1000, k: 0, r: [100, 20, 0, 99, 60, 0, 102, 0, 25], e: 5 }, { t: 8000, k: 0, r: [100, 10, 0], e: 5 }];
  const tape = new Tape(16); tape.push(500e3, 100, 12, -1); tape.push(600e3, 100, 5, 0); tape.push(700e3, 101, 4, 1); tape.push(800e3, 100, 9, -1, FLAG.CANCELLED);
  const bar = start => ({ start, end: start + 1, open: 100, high: 100, low: 100, close: 100, volume: 1, buy: 1, sell: 0, trades: 1, fp: new Map([[100, [0, 1, 0]]]), first: -1, last: -1 });
  const bars = [bar(0), bar(2e6), bar(8e6)], ctx = { tape, periodUs: 2e6, heat: { columns: cols, base: 0 } };
  const l = f => series({ k: 'liq', f, p: { depth: 2 } }, bars, ctx);
  assert.deepEqual([l('added'), l('removed'), l('net'), l('executed'), l('unknown')], [[25, null, null], [30, null, null], [-5, null, null], [12, null, null], [18, null, null]]);
  const r = evaluateRule(R({ k: 'cmp', op: '<', a: { k: 'liq', f: 'net', p: { depth: 2 } }, b: { k: 'num', v: 0 } }), bars, ctx);
  assert.deepEqual(r.values, [true, null, null]); assert.match(r.notes[0], /approximate/);
  const none = evaluateRule(R({ k: 'cmp', op: '<', a: { k: 'liq', f: 'net' }, b: { k: 'num', v: 0 } }), bars, { tape, periodUs: 2e6 });
  assert.deepEqual([none.values, none.notes], [[null, null, null], [LIQ_REASON]]);
  assert.match(validateRule(R({ k: 'cmp', op: '<', a: { k: 'liq', f: 'net', p: { depth: 0 } }, b: { k: 'num', v: 0 } })).errors[0].message, /depth must be a whole number 1–50/);
});

// ---- option panes (docs/PATTERN.md#options) ------------------------------------------------------------------------------

test('option-pane inputs: the chart pane\'s rule per bar, a sample never in an earlier bar, the forming bar\'s samples never read', () => {
  const T0 = Date.UTC(2026, 9, 13, 14, 0) * 1000, row = (sec, o) => SERIES_FIELDS.map(f => f === 't' ? (T0 + sec * S) / 1000 : o[f] ?? null);
  const s = { date: '2026-10-13', fields: SERIES_FIELDS, rows: [row(30, { cv: 5, pv: 3, coi: 100, poi: 200, net: 10, gross: 40 }), row(50, { cv: 1, pv: 2, coi: 101, poi: 199, net: 20, gross: 40 }),
    row(70, { cv: 4, pv: 0, coi: 105, poi: 210, net: -30, gross: 50 }), row(130, { cv: 9, pv: 9, coi: 120, poi: 220, net: -50, gross: 50 })] };
  const bar = start => ({ start, end: start + 1, open: 1, high: 1, low: 1, close: 1, volume: 1, buy: 0, sell: 0, trades: 1, fp: new Map([[1, [0, 0, 1]]]), first: -1, last: -1 });
  const bars = [bar(T0), bar(T0 + M)], ctx = { periodUs: M, optionSeries: s };
  const o = f => series({ k: 'opt', f }, bars, ctx);
  assert.deepEqual([o('callVolume'), o('putVolume'), o('callOi'), o('putOi'), o('summary'), o('gex')], [[6, 4], [5, 0], [101, 105], [199, 210], [0.5, -0.6], [20, -30]]);
  // The chart pane (one implementation, delegated): with the forming bar given, the 2:10 sample is that bar's — never bar 1's.
  const chart = studyDefs.optionPaneValues(s, [...bars, bar(T0 + 2 * M)], 'opt:volume');
  assert.deepEqual([chart.a, studyDefs.SUMMARY_REGIME_BAND], [[6, 4, 9], SUMMARY_REGIME_BAND]);
  assert.deepEqual(optionPaneValues(s, bars, 'opt:summary').regime, ['positive', 'negative']);
  // Without an option series: unknown with the reason (a replay says why).
  for (const [c, reason] of [[{ periodUs: M }, OPT_NONE_REASON], [{ periodUs: M, optionReason: OPT_REPLAY_REASON }, OPT_REPLAY_REASON]]) {
    const r = evaluateRule(R({ k: 'cmp', op: '>', a: { k: 'opt', f: 'summary' }, b: { k: 'num', v: 0 } }), bars, c);
    assert.deepEqual([r.values, r.notes], [[null, null], [reason]]);
  }
});

// ---- session and calendar windows (docs/PATTERN.md#windows) --------------------------------------------------------------

test('session windows: early close, closed and merged holiday dates, a midnight-crossing window, weekdays; minutes to the close; no calendar → unknown', () => {
  const bar = start => ({ start, end: start + 1, open: 1, high: 1, low: 1, close: 1, volume: 1, buy: 1, sell: 0, trades: 1, fp: new Map([[1, [0, 1, 0]]]), first: -1, last: -1 });
  const ctx = { exchange: 'CME', root: 'ES', calendar, periodUs: M };
  const at = (node, us) => { const b = [bar(us)]; return node.k === 'when' ? evaluateRule(R(node), b, ctx).values[0] : series(node, b, ctx)[0]; };
  // 2026-11-27 (after Thanksgiving; CST = UTC−6): early close 12:15 CT.
  const nov27 = (h, mi = 0) => CT(2026, 11, 27, h + 6, mi);
  assert.deepEqual([at({ k: 'when', w: 'rth' }, nov27(12)), at({ k: 'time', f: 'toClose' }, nov27(12)), at({ k: 'time', f: 'sinceRthOpen' }, nov27(12)), at({ k: 'time', f: 'toRthClose' }, nov27(12))], [true, 15, 210, 15]);
  const win = { k: 'when', w: 'window', p: { from: '11:00', to: '13:00' } };
  assert.deepEqual([at(win, nov27(11)), at(win, nov27(12, 14)), at(win, nov27(12, 15)), at(win, nov27(12, 30)), at(win, nov27(10, 59))], [true, true, false, false, false]);
  assert.deepEqual([at({ k: 'when', w: 'earlyClose', p: {} }, nov27(10)), at({ k: 'when', w: 'weekday', p: { days: [5] } }, nov27(10)), at({ k: 'when', w: 'weekday', p: { days: [1, 2, 3, 4] } }, nov27(10))], [true, true, false]);
  // The session that opened Wednesday 11-25 17:00 CT counts for 11-27 and holds Thursday's halt (12:00–17:00 CT).
  assert.deepEqual([at({ k: 'when', w: 'holidayHalt', p: {} }, CT(2026, 11, 25, 18 + 6)), at({ k: 'when', w: 'overnight', p: {} }, CT(2026, 11, 26, 10 + 6)), at({ k: 'when', w: 'overnight', p: {} }, CT(2026, 11, 26, 13 + 6)), at({ k: 'time', f: 'sinceOpen' }, CT(2026, 11, 25, 18 + 6))], [true, true, false, 60]);
  // 2026-12-25 (closed): no window, not in regular hours.
  const xmas = CT(2026, 12, 25, 10 + 6);
  assert.deepEqual([at({ k: 'when', w: 'rth' }, xmas), at({ k: 'when', w: 'window', p: { from: '08:30', to: '15:00' } }, xmas)], [false, false]);
  // A window crossing midnight (23:00–01:00 CT; CDT = UTC−5) for trade date 2026-10-14: 23:30 on 10-13 and 00:30 hold; 01:00 and 22:30 do not.
  const night = { k: 'when', w: 'window', p: { from: '23:00', to: '01:00' } };
  assert.deepEqual([CT(2026, 10, 14, 4, 30), CT(2026, 10, 14, 5, 30), CT(2026, 10, 14, 6, 0), CT(2026, 10, 14, 3, 30)].map(us => at(night, us)), [true, true, false, false]);
  // A preset segment (London 02:00–08:30 CT) and a window in another zone (London 08:00–12:00 London = 02:00–06:00 CDT on 10-13).
  assert.deepEqual([at({ k: 'when', w: 'segment', p: { preset: 'cme-globex', name: 'London' } }, CT(2026, 10, 13, 7 + 5)), at({ k: 'when', w: 'window', p: { from: '08:00', to: '12:00', zone: 'Europe/London' } }, CT(2026, 10, 13, 5 + 5)), at({ k: 'when', w: 'window', p: { from: '08:00', to: '12:00', zone: 'Europe/London' } }, CT(2026, 10, 13, 6 + 5))], [true, true, false]);
  // Bar number in the session (calendar session): the third bar after the open is 3.
  const open = CT(2026, 10, 12, 22), bars = [bar(open), bar(open + M), bar(open + 2 * M)];
  assert.deepEqual(series({ k: 'time', f: 'barOfSession' }, bars, ctx), [1, 2, 3]);
  // No calendar: unknown with the reason, never guessed.
  const r = evaluateRule(R({ k: 'when', w: 'rth' }), [bar(nov27(12))], { ...ctx, calendar: null });
  assert.deepEqual([r.values, r.notes], [[null], [CAL_REASON]]);
  for (const [node, re] of [[{ k: 'when', w: 'window', p: { from: '9:00', to: '10:00' } }, /from and to must be HH:MM/], [{ k: 'when', w: 'segment', p: { preset: 'cme-globex', name: 'Tokyo' } }, /segment must be one of Asia, London/], [{ k: 'when', w: 'weekday', p: { days: [6] } }, /weekdays 1/], [{ k: 'when', w: 'lunch' }, /window kind must be one of/]])
    assert.match(validateRule(R(node)).errors[0].message, re);
});

// ---- confirmed and provisional (docs/PATTERN.md#confirmation) ------------------------------------------------------------

test('confirmed vs provisional: always-provisional outputs need the explicit choice; conditional ones are unknown where provisional', () => {
  const ref = (s, out, prov) => R({ k: 'cmp', op: '>', a: { k: 'study', s, out, ...(prov ? { prov: true } : {}) }, b: { k: 'num', v: 0 } });
  for (const [s, out] of [['swing', 'provHigh'], ['tdswing', 'provLow'], ['zigzag', 'extreme'], ['volswing', 'leg'], ['tdvolswing', 'legVolume'], ['tdsessimb', 'ratio']]) {
    assert.match(validateRule(ref(s, out)).errors[0].message, /is a provisional value .* tick "use provisional values"/, s);
    assert.equal(validateRule(ref(s, out, true)).ok, true, s);
  }
  assert.match(validateRule(ref('tdswing', 'high', true)).errors[0].message, /has no provisional values/);
  assert.match(validateRule(ref('ema', undefined, true)).errors[0].message, /built-in studies have no provisional values/);
  assert.equal(describeNode(ref('tdswing', 'provHigh', true).expr.a), 'Swing Point — fractal 2/2 (TradeDesk definition) left 2 right 2 lines 0 Provisional swing high (provisional values)');
  // TD Confluence: price is confirmed only where its `confirmed` output is 1 (no developing member). Bars over two sessions with
  // price rows give clusters of prior-session levels (confirmed) and, with VWAP / developing POC in them, provisional ones.
  const t0 = Date.UTC(2026, 9, 12, 22) * 1000, tape = new Tape();
  for (let m = 0; m < 2400; m++) { const t = t0 + m * M + S, k = 400 + Math.round(8 * Math.sin(m / 37)) + (m % 7); tape.push(t, k, 2 + (m % 3), m % 2 ? 1 : -1); tape.push(t + S, k + (m % 3) - 1, 1, 1); }
  const bars = barsOf(tape, { kind: 'time', seconds: 60 }, t0).slice(0, -1), sessionOf = us => segmentStart('CME', us / 1000), ctx = { sessionOf, periodUs: M, exchange: 'CME' };
  const p = { tolerance: 3, minTypes: 2 }, raw = computeStudy('tdconfluence', bars, { p, sessionOf, exchange: 'CME' });
  const kept = series({ k: 'study', s: 'tdconfluence', p, out: 'price' }, bars, ctx), all = series({ k: 'study', s: 'tdconfluence', p, out: 'price', prov: true }, bars, ctx);
  assert.deepEqual(all, raw.price);
  assert.deepEqual(kept, raw.price.map((x, i) => raw.confirmed[i] === 1 ? x : null));
  assert.ok(raw.confirmed.some((c, i) => c === 0 && raw.price[i] != null) && raw.confirmed.some(c => c === 1), 'both confirmed and provisional clusters occur');
  assert.equal(provisionalOf('tdconfluence', 'confirmed'), null);
});

// ---- own studies as inputs ------------------------------------------------------------------------------------------------

test('TradeDesk\'s own studies as rule inputs: the Shift Candle definition\'s example through a rule; units as declared; no input series', () => {
  // DEFINITIONS: three down bars with delta −200, −150, −250 (mean 200); previous high 5004; an up bar with delta +320 and close 5005 → bullish; +290 → not.
  const b = (o, c, h, l, buy, sell, i) => ({ start: i * M, end: i * M + 1, open: o, close: c, high: h, low: l, buy, sell, volume: buy + sell, trades: 10, fp: new Map([[c, [sell, buy, 0]]]), first: -1, last: -1 });
  const run = [b(5010, 5008, 5011, 5007, 100, 300, 0), b(5008, 5006, 5009, 5005, 100, 250, 1), b(5006, 5003, 5004, 5002, 50, 300, 2)];
  const shift = d => [...run, b(5003, 5005, 5006, 5002, 80 + d, 80, 3)]; // delta d
  const rule = R({ k: 'cmp', op: '==', a: { k: 'study', s: 'tdshift', out: 'signal' }, b: { k: 'num', v: 1 } });
  assert.deepEqual(evaluateRule(rule, shift(320), { periodUs: M }).values, [null, null, null, true]);
  assert.deepEqual(evaluateRule(rule, shift(290), { periodUs: M }).values, [null, null, null, false]);
  assert.deepEqual([unitOf({ k: 'study', s: 'tdorp', out: 'up1' }), unitOf({ k: 'study', s: 'tdvolswing', out: 'lastVolume' }), unitOf({ k: 'study', s: 'tdconfluence', out: 'score' })], ['level', 'volume', 'count']);
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'study', s: 'tdshift', in: { k: 'field', f: 'close' } }, b: { k: 'num', v: 0 } })).errors[0].message, /uses the bars, not an input series/);
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'study', s: 'tdorp', p: { minutes: '45' } }, b: { k: 'num', v: 0 } })).errors[0].message, /minutes must be one of 15, 30, 60/);
});

// ---- held-out split (docs/PATTERN.md#heldout) -----------------------------------------------------------------------------

test('held-out split: first ⌊0.7 N⌋ sessions in-sample, the rest held out; hits by their signal bar\'s session; exported; one session → none', () => {
  // 21 one-minute bars (the last forming), two bars per session → 10 sessions; the rule is true on every bar; exit after 1 bar.
  const bars = Array.from({ length: 21 }, (_, i) => ({ start: i * M, end: i * M + 1, open: 10, high: 11, low: 9, close: 10 + (i % 3), volume: 1, buy: 1, sell: 0, trades: 1, fp: new Map([[10, [0, 1, 0]]]), first: -1, last: -1, corrected: 0, late: 0 }));
  const sessionOf = us => Math.floor(us / (2 * M)), rule = R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 0 } });
  const run = runRule(rule, bars, { sessionOf, periodUs: M }, { direction: 1, horizon: 1, minGap: 1 });
  // Hits at bars 0–18 (bar 19's exit is the forming bar): sessions 0–6 hold bars 0–13 (14 hits), sessions 7–9 bars 14–18 (5 hits).
  assert.deepEqual([run.heldOut.sessions, run.heldOut.inSessions, run.heldOut.fromUs, run.heldOut.inSample.count, run.heldOut.outSample.count], [10, 7, 14 * M, 14, 5]);
  // Returns (ticks): close i+1 − close i, by hand: in-sample total = close 14 − close 0 = 12 − 10 = 2; held out = close 19 − close 14 = 11 − 12 = −1.
  assert.deepEqual([run.heldOut.inSample.total, run.heldOut.outSample.total], [2, -1]);
  assert.ok(run.flags.some(f => /Held-out sessions \(last 3 of 10\) have 5 hit\(s\): fewer than 30/.test(f)));
  const { json } = ruleReport(rule, run, { direction: 1, horizon: 1, minGap: 1 }, { symbol: 'X', market: 'sim|CME:X', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 't', ruleId: null, revision: null, generatedAt: 0 });
  assert.deepEqual([json.results.heldOut.sessions, json.results.heldOut.inSessions, json.results.heldOut.heldOutFrom, json.results.heldOut.heldOut.hits, json.results.heldOut.heldOut.totalValue], [10, 7, new Date(14 * 60000).toISOString(), 5, -12.5]);
  // One session: no held-out split, stated.
  const one = runRule(rule, bars, { sessionOf: () => 0, periodUs: M }, { direction: 1, horizon: 1, minGap: 1 });
  assert.equal(one.heldOut, null); assert.ok(one.flags.some(f => /Held-out split: the run covers one session/.test(f)));
});

// ---- count bars (server alerts) -------------------------------------------------------------------------------------------

test('count bars on the server equal the chart\'s BarBuilder (tick, volume, range, delta) on a seeded tape with cancels and corrections', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tape = new Tape(); let tick = 1000, t = Date.UTC(2026, 9, 13, 14) * 1000;
  for (let i = 0; i < 3000; i++) { t += Math.floor(rnd() * 3) * 1e5; tick += Math.round((rnd() - 0.5) * 3); const r = rnd(); tape.push(t, tick, 1 + Math.floor(rnd() * 9), r < 0.45 ? 1 : r < 0.9 ? -1 : 0, rnd() < 0.02 ? FLAG.CANCELLED : rnd() < 0.02 ? FLAG.CORRECTED : 0); }
  const pick = b => [b.start, b.end, b.open, b.high, b.low, b.close, b.volume, b.buy, b.sell, b.trades, b.first, b.last, b.orders, b.corrected, b.deltaMax, b.deltaMin, [...b.fp].sort((x, y) => x[0] - y[0])];
  for (const [spec, mine] of [[{ kind: 'tick', count: 50 }, { kind: 'tick', n: 50 }], [{ kind: 'volume', size: 400 }, { kind: 'volume', n: 400 }], [{ kind: 'range', ticks: 6 }, { kind: 'range', n: 6 }], [{ kind: 'delta', size: 60 }, { kind: 'delta', n: 60 }]]) {
    const chart = barsOf(tape, spec), server = new CountBarBuilder(mine);
    // Fed in pieces (as the market's tape grows) and in one go: the same bars.
    for (let k = 500; k <= tape.length; k += 500) server.update({ ...tape, length: k, time: tape.time, tick: tape.tick, size: tape.size, side: tape.side, flags: tape.flags });
    server.update(tape);
    assert.deepEqual(server.bars.map(pick), chart.map(pick), spec.kind);
    assert.equal(server.completed(), chart.length - 1);
    assert.deepEqual(server.ends(), chart.slice(1).map(b => b.start));
  }
  assert.throws(() => new CountBarBuilder({ kind: 'renko', n: 4 }), /renko, vol and point-and-figure bars are built from synthetic prices/);
});

// ---- server alerts (docs/PATTERN.md#alerts) -------------------------------------------------------------------------------

const MIN = 60e6, T = Date.UTC(2026, 9, 6, 15) * 1000; // 15:00 UTC
const temp = () => mkdtemp(join(tmpdir(), 'td-7b-'));
function feed(m, time, price, size = 1, side = 'B') { m.apply(['T', 'CME:ESZ6', 'U', time, price, size, side, '', '', '', time, 0, 0, 0]); }
const green = R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'field', f: 'open' } });

test('pattern alert on tick bars: a bar fires once the next bar has started; never the past; the message names the bars', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const rule = await store.save({ name: 'Green bar', rule: green });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    feed(m, T + 1e6, 6000); feed(m, T + 2e6, 6001); feed(m, T + 3e6, 6002); feed(m, T + 4e6, 6002); // bar 0 (3 trades, green) completed by bar 1's first trade, before the alert
    await engine.upsert({ id: 't1', market: m.id, kind: 'pattern', params: { ruleId: rule.id, bars: { kind: 'tick', n: 3 } }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1);
    feed(m, T + 5e6, 6003); feed(m, T + 6e6, 6004); // bar 1: green and full, but complete only when bar 2 starts
    engine.evaluate(markets, 2); assert.equal(fired.length, 0, 'bar 0 is past; bar 1 is not complete until the next trade');
    feed(m, T + 7e6, 6003); engine.evaluate(markets, 3);
    assert.deepEqual(fired.map(e => [e.time, e.message]), [[T + 4e6, 'ESZ6 pattern "Green bar" (rev 1) on the 3T bar 15:00:04 UTC, close 6004.00']]);
    assert.throws(() => normaliseRule({ market: m.id, kind: 'pattern', params: { ruleId: rule.id, bars: { kind: 'tick', n: 0 } } }), /tick bars need a whole number/);
    assert.throws(() => normaliseRule({ market: m.id, kind: 'pattern', params: { ruleId: rule.id, bars: { kind: 'pnf', n: 3 } } }), /synthetic prices/);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('intrabar first true (opt-in): fires once on the forming bar, labelled provisional; that bar never fires again; off by default', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const rule = await store.save({ name: 'Green bar', rule: green });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    feed(m, T - 30e6, 5999);
    await engine.upsert({ id: 'i1', market: m.id, kind: 'pattern', params: { ruleId: rule.id, seconds: 60, intrabar: true }, repeat: 'cooldown', cooldownSec: 0 });
    await engine.upsert({ id: 'c1', market: m.id, kind: 'pattern', params: { ruleId: rule.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 0);
    feed(m, T + 1e6, 6000); engine.evaluate(markets, 2000);              // the 15:00 bar is forming, not green yet (one trade)
    feed(m, T + 10e6, 6002); engine.evaluate(markets, 4000);             // green so far: intrabar fires (provisional)
    feed(m, T + 20e6, 6003); engine.evaluate(markets, 6000);             // still green: no second intrabar alert in that bar
    assert.deepEqual(fired.map(e => [e.rule, e.provisional ?? false, e.time]), [['i1', true, T]]);
    assert.match(fired[0].message, /^PROVISIONAL intrabar: ESZ6 pattern "Green bar" \(rev 1\) on the forming 60s bar 15:00:00 UTC, last 6002\.00 \(the bar is not complete\)$/);
    assert.deepEqual(fired[0].detail, { provisional: true, intrabar: true, bar: T, last: 6002 * 4 });
    feed(m, T + MIN + 1e6, 6003); engine.evaluate(markets, 8000);       // the 15:00 bar completes green: the completed-bar alert fires; the intrabar one does not again
    assert.deepEqual(fired.map(e => [e.rule, e.provisional ?? false, e.time]), [['i1', true, T], ['c1', false, T]]);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('study alerts: own studies with the provisional choice, option panes (refused on replays and without the gamma hook; fire with it)', async () => {
  const runtime = await temp();
  try {
    // Own study, provisional output: refused without the choice; the rule built carries `prov`.
    const base = { market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'tdswing', out: 'provHigh', subject: 'value', condition: 'above', value: 0, seconds: 60 } };
    assert.throws(() => normaliseRule(base), /is a provisional value/);
    const ok = normaliseRule({ ...base, params: { ...base.params, prov: true } });
    assert.equal(studyAlertPattern(ok.params).expr.a.prov, true);
    assert.equal(normaliseRule({ ...base, params: { ...base.params, out: 'high' } }).params.prov, undefined);
    // Option panes: value comparisons only; refused on a replay and while the gamma service is not connected.
    const opt = { market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'opt:summary', out: 'summary', subject: 'value', condition: 'below', value: -0.1, seconds: 60 } };
    assert.throws(() => normaliseRule({ ...opt, params: { ...opt.params, subject: 'price' } }), /is not a price/);
    assert.equal(normaliseRule({ ...opt, market: 'replay-1|CME:ESZ6', replay: true }).replay, true); // accepted on replays since feat/residuals-final (DEFINITIONS H3)
    const store = new PatternStore(runtime); await store.load();
    await assert.rejects(new AlertEngine(runtime, { patterns: store }).upsert(opt), new RegExp(OPTION_HOOK_REASON.replace(/[()']/g, '.')));
    // With the hook: the Option Summary falls below −0.1 on the 15:01 bar (net −30 ÷ gross 50) → fires when that bar completes.
    const fired = [], rows = [[(T + 30e6) / 1000, 0.2], [(T + MIN + 30e6) / 1000, -0.6]].map(([t, r]) => SERIES_FIELDS.map(f => f === 't' ? t : f === 'net' ? r * 50 : f === 'gross' ? 50 : null));
    const engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e), optionSeries: id => id === 'sim|CME:ESZ6' ? { date: '2026-10-06', fields: SERIES_FIELDS, rows } : null });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    feed(m, T - 10e6, 6000);
    await engine.upsert({ id: 'o1', ...opt, repeat: 'cooldown', cooldownSec: 0 }); engine.evaluate(markets, 0);
    feed(m, T + 5e6, 6000); feed(m, T + MIN + 5e6, 6001); feed(m, T + 2 * MIN + 5e6, 6002); engine.evaluate(markets, 1);
    assert.deepEqual(fired.map(e => e.time), [T + MIN]);
    assert.match(fired[0].message, /Option Summary \(classic\): value is below -0.1 on the 60s bar 15:01:00 UTC/);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('server alerts and backtests agree: a calendar window and MBO availability on the server; an MBO input on a market without MBO never fires', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    // 15:00–15:02 UTC on 2026-10-06 is 10:00–10:02 CDT: a window 10:01–10:30 CT holds the 15:01 bar only (of the first two).
    const windowed = await store.save({ name: 'Green in window', rule: R({ k: 'and', args: [green.expr, { k: 'when', w: 'window', p: { from: '10:01', to: '10:30' } }] }) });
    const ice = await store.save({ name: 'Bid iceberg', rule: R({ k: 'cmp', op: '>', a: { k: 'mbo', f: 'iceberg' }, b: { k: 'num', v: 0 } }) });
    const fired = [], warn = console.warn, warned = []; console.warn = (...a) => warned.push(a.join(' '));
    try {
      const engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
      const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
      const markets = new Map([[m.id, m]]);
      feed(m, T - 10e6, 5999);
      await engine.upsert({ id: 'w', market: m.id, kind: 'pattern', params: { ruleId: windowed.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
      await engine.upsert({ id: 'b', market: m.id, kind: 'pattern', params: { ruleId: ice.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
      engine.evaluate(markets, 0);
      for (let k = 0; k < 3; k++) { feed(m, T + k * MIN + 1e6, 6000 + k); feed(m, T + k * MIN + 30e6, 6001 + k); }
      m.signals.list.push({ id: 'x', kind: 'iceberg', side: 1, time: T + 10e6, at: T + 10e6, size: 5, u: 1, hist: [[T + 10e6, 5]], detail: { basis: 'native' } });
      engine.evaluate(markets, 1);
      assert.deepEqual(fired.map(e => [e.rule, e.time]), [['w', T + MIN]]);
      assert.ok(warned.some(w => w.includes('[alerts] b (sim|CME:ESZ6): ' + MBO_REASON)), 'the unavailable MBO input is reported once');
      // The browser backtest on the same bars (installed calendar → here passed explicitly) gives the same window bars.
      const tb = new TimeBarBuilder(60, m.sessionStart); tb.update(m.tape);
      const values = evaluateRule(windowed.rule, tb.bars.slice(1, 3), { periodUs: M, exchange: 'CME', calendar, sessionOf: us => segmentStart('CME', us / 1000) }).values;
      assert.deepEqual(values, [false, true]);
      await engine.idle();
    } finally { console.warn = warn; }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- no future data ------------------------------------------------------------------------------------------------------

test('no future data: every step-7b input at bar k equals a run on bars ≤ k with inputs cut at bar k\'s end (prefix equality)', () => {
  const open = Date.UTC(2026, 9, 12, 22) * 1000, tape = new Tape();
  for (let m = 0; m < 90; m++) for (let j = 0; j < 4; j++) tape.push(open + m * M + (j * 13 + 1) * S, 500 + ((m * 7 + j * 3) % 11), 1 + ((m + j) % 6), j % 3 === 0 ? 1 : j % 3 === 1 ? -1 : 0, m === 40 && j === 2 ? FLAG.CANCELLED : 0);
  const all = barsOf(tape), bars = all.slice(0, -1), sessionOf = us => segmentStart('CME', us / 1000);
  const sigs = [{ id: 'a', kind: 'iceberg', side: 1, time: open + 10 * M + 5 * S, at: open + 10 * M + 5 * S, size: 9, hist: [[open + 10 * M + 5 * S, 2], [open + 11 * M + 50 * S, 6], [open + 30 * M, 9]], detail: { basis: 'native' } },
    { id: 'b', kind: 'sweep', side: 1, time: open + 20 * M + 30 * S, size: 30, detail: { stopRun: true } }, { id: 'c', kind: 'absorption', side: -1, time: open + 50 * M + 59 * S, at: open + 51 * M + 1 * S, size: 40 }];
  const cols = []; for (let i = 0; i < 90 * 30; i++) cols.push({ t: open / 1000 + i * 2000, k: i % 50 === 0 ? 1 : 0, r: [499, 10 + (i % 7), 0, 500, 5 + (i % 5), 0, 501, 0, 8 + (i % 3), 502, 0, 6 + (i % 4)], e: 3 });
  const rows = []; for (let i = 0; i < 90; i += 3) rows.push(SERIES_FIELDS.map(f => f === 't' ? (open + i * M + 20 * S) / 1000 : f === 'net' ? (i % 9) - 4 : f === 'gross' ? 10 : f === 'cv' ? i : f === 'pv' ? 1 : f === 'coi' ? 100 + i : f === 'poi' ? 90 : null));
  const optionSeries = { date: '2026-10-13', fields: SERIES_FIELDS, rows };
  const nodes = [{ k: 'fp', f: 'buyImb', p: { compare: 'horizontal', zero: 'any', minVolume: 1 } }, { k: 'fp', f: 'delta', p: { minSize: 3 } }, { k: 'stat', f: 'cotHigh', p: { cotFrom: 'last' } }, { k: 'stat', f: 'sessionDelta' },
    { k: 'mbo', f: 'icebergCum' }, { k: 'mbo', f: 'stop' }, { k: 'mbo', f: 'count', p: { kind: 'any' } }, { k: 'liq', f: 'net', p: { depth: 2 } }, { k: 'opt', f: 'callVolume' }, { k: 'opt', f: 'summary' },
    { k: 'time', f: 'barOfSession' }, { k: 'study', s: 'tdswing', out: 'provHigh', prov: true }, { k: 'study', s: 'tdvolswing', p: { reversal: 3 }, out: 'lastVolume' }];
  const ctxAt = end => ({ tape: cutTape(tape, end), periodUs: M, sessionOf, exchange: 'CME', calendar, mbo: true, signals: sigs.filter(s => (s.at ?? s.time) < end).map(s => ({ ...s, hist: s.hist?.filter(([t]) => t < end) })),
    heat: { columns: cols.filter(c => c.t * 1000 < end), base: 0 }, optionSeries: { ...optionSeries, rows: rows.filter(r => r[0] * 1000 < end) } });
  const full = nodes.map(n => series(n, bars, ctxAt(Infinity)));
  for (const k of [5, 11, 29, 40, 51, 70, bars.length - 1]) {
    const end = bars[k].start + M, cut = barsOf(cutTape(tape, end)).slice(0, k + 1);
    nodes.forEach((n, j) => assert.deepEqual(series(n, cut, ctxAt(end))[k], full[j][k], JSON.stringify(n) + ' at bar ' + k));
  }
  assert.ok(full[4].some(v => v === 6) && full[7].some(v => v != null) && full[8].some(v => v != null), 'the inputs carry values');
});
/** The tape's rows with source time before `end` (what was known when a bar ending at `end` completed). */
function cutTape(tape, end) { const t = new Tape(); for (let i = 0; i < tape.length && tape.time[i] < end; i++) t.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]); return t; }

test('a Run freezes the step-7b inputs it reads (heat columns, option series, MBO state); later changes never reach its results', () => {
  const t0 = Date.UTC(2026, 9, 13, 14) * 1000, tape = tapeOf(t0, [[[1, 100, 1, 1]], [[1, 101, 1, 1]], [[1, 102, 1, 1]]]);
  const row = (sec, r) => SERIES_FIELDS.map(f => f === 't' ? (t0 + sec * S) / 1000 : f === 'net' ? r * 10 : f === 'gross' ? 10 : null);
  const opt = { date: '2026-10-13', fields: SERIES_FIELDS, rows: [row(30, 0.5), row(90, -0.5)] };
  const rule = R({ k: 'cmp', op: '>', a: { k: 'opt', f: 'summary' }, b: { k: 'num', v: 0 } });
  const snap = freezeRun({ rule, resolveRule: () => null, ruleName: 't', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, root: 'ES' }, spec: '1m',
    opts: { direction: 1, horizon: 1, minGap: 1 }, ctx: { sessionOf: us => segmentStart('CME', us / 1000), periodUs: M, tape, optionSeries: opt, mbo: false }, bars: barsOf(tape), now: 0 });
  opt.rows.length = 0; opt.rows.push(row(30, -1)); // the live series changes afterwards
  assert.deepEqual(snap.run.all.hits.map(h => h.time), [t0]);
  assert.equal(snap.ctx.optionSeries.rows.length, 2); assert.equal(snap.ctx.root, 'ES'); assert.equal(snap.ctx.heat, null);
  assert.equal(snapshotReport(snap).json.results.all.hits, 1);
});

test('Pattern Builder editor (real code, fake DOM): new input kinds, provisional choice, time windows; unavailable inputs disabled with the reason', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { doc } = installFakeDom();
  const { patternEditor } = await import('../src/desk/panels/pattern-editor.ts');
  const rule = R({ k: 'and', args: [
    { k: 'cmp', op: '>', a: { k: 'mbo', f: 'iceberg', p: {}, off: 0 }, b: { k: 'num', v: 0 } },
    { k: 'cmp', op: '>', a: { k: 'study', s: 'tdswing', p: {}, out: 'provHigh', off: 0 }, b: { k: 'field', f: 'close', off: 0 } },
    { k: 'when', w: 'window', p: { from: '08:30', to: '10:00' } }] });
  let changes = 0;
  const ed = patternEditor(doc, rule, () => changes++, () => [], () => ({ mbo: MBO_REASON, options: OPT_REPLAY_REASON }));
  const q = sel => ed.element.querySelectorAll(sel);
  // The MBO part says why it cannot be read here; iceberg outputs are disabled in its list, stop runs are not; option inputs are disabled as a kind.
  assert.match(q('.pe-unavailable')[0].textContent, /⚠ unavailable: needs market-by-order data/);
  const mboSel = q('.pe-mbo')[0], optKind = q('.pe-kind')[0].options.find(o => o.value === 'opt');
  assert.deepEqual(mboSel.options.map(o => [o.value, o.getAttribute('disabled') != null]), [['iceberg', true], ['icebergCum', true], ['stop', false], ['stopCum', false], ['count', false]]);
  assert.equal(optKind.getAttribute('disabled') != null, true);
  // The provisional output is refused until "use provisional values" is ticked.
  assert.match(q('.pe-problems')[0].textContent, /is a provisional value/);
  const prov = q('.pe-prov')[0]; prov.checked = true; prov.dispatchEvent({ type: 'change' });
  assert.equal(rule.expr.args[1].a.prov, true); assert.equal(ed.valid().ok, true);
  // A footprint part from the kind list, with its settings.
  const kind = q('.pe-kind')[3]; kind.value = 'fp'; kind.dispatchEvent({ type: 'change' });
  assert.deepEqual(rule.expr.args[1].b, { k: 'fp', f: 'buyImb', p: {}, off: 0 });
  const zero = ed.element.querySelectorAll('.pe-choice').find(e => e.options.some(o => o.value === 'skip')); zero.value = 'any'; zero.dispatchEvent({ type: 'change' });
  assert.equal(rule.expr.args[1].b.p.zero, 'any');
  // A time window's fields; an invalid time is reported in words.
  const from = ed.element.querySelectorAll('.pe-text').find(e => e.dataset.param === 'from'); from.value = '8:30'; from.dispatchEvent({ type: 'change' });
  assert.match(q('.pe-problems')[0].textContent, /from and to must be HH:MM/);
  assert.ok(changes >= 3);
});

test('chart study alerts: TradeDesk\'s own studies and option panes become alert studies; provisional outputs are marked', async () => {
  const { studyAlertStudy, optionPaneAlertStudy, alertOutputProvisional } = await import('../src/desk/alert-rules.ts');
  const own = studyAlertStudy({ id: 's', type: 'lib:tdswing', enabled: true, settings: { left: 2, right: 3, lines: 0, place: 'overlay', color: '', lastSessions: 0 } });
  assert.deepEqual([own.study, own.p, own.outputs.map(o => o[0])], ['tdswing', { left: 2, right: 3, lines: 0 }, ['high', 'low', 'provHigh', 'provLow']]);
  assert.deepEqual([alertOutputProvisional('tdswing', 'provHigh'), alertOutputProvisional('tdswing', 'high'), alertOutputProvisional('rsi', 'rsi')], [true, false, false]);
  assert.deepEqual(optionPaneAlertStudy('opt:summary'), { study: 'opt:summary', p: {}, outputs: [['summary', 'Net ÷ gross classic GEX']], title: 'Option Summary (classic)' });
  assert.equal(optionPaneAlertStudy('opt:delta'), null); // licensed-appendix pane: no alert
  // What the chart sends is accepted by the server as it stands (own study with the provisional choice; an option pane).
  assert.equal(normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: own.study, p: own.p, out: 'provHigh', subject: 'price', condition: 'crossAbove', prov: true, bars: { kind: 'range', n: 8 } } }).params.bars.n, 8);
});
