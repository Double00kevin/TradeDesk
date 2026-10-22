// Residuals batch `feat/residuals-pattern2` (docs/DEFINITIONS.md#residuals-pattern2): the 11a flow studies and TD Regime as
// rule / alert inputs (R1, R2), Initial Balance levels (R3), study alerts on another chart study (R4), Renko / vol / point-
// and-figure alerts and bars typed in "+ New alert" (R5), MBO availability by time (R6), signal inputs on a forming bar (R7),
// backtest fills from recorded prints with a delay in seconds and the exit on the triggering print (R8), and the hits CSV as
// a journal book (R9). Expected values are worked by hand from the definitions, through the real paths (evaluateRule /
// inputSeries, runRule / freezeRun, the AlertEngine on a real Market, the journal reader); edge cases: empty periods between
// time bars, known-later sweeps, provisional values, missing data, history bars, and no future data (a value at bar k from a
// run cut at bar k's end equals the full run's).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { PATTERN_VERSION, validateRule, evaluateRule, inputSeries, checkCosts, DEFAULT_COSTS } from '../src/core/pattern.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { lastInBars, FLOW_REFUSED, flowUnavailable } from '../src/core/flow-inputs.mjs';
import { perBar } from '../src/core/ownflow.mjs';
import { ibStates } from '../src/core/ib-rule.mjs';
import { SynthBarBuilder, alertBarsOfSpec, specOfAlertBars, alertBarSpecText, readAlertBarSpec } from '../src/core/synthbars.mjs';
import { MBO_REASON } from '../src/core/rule-inputs.mjs';
import { readBacktestExport } from '../src/core/hypothetical.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine, normaliseRule, studyAlertPattern } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const { BarBuilder, parseSpec, specLabel } = await import('../src/desk/bars.ts');
const { runRule, ruleReport, freezeRun, snapshotReport, tickValueOf } = await import('../src/desk/backtest.ts');
const { computeIb } = await import('../src/desk/ib.ts');
const { chartStudyAlert, studyAlertStudy, alertValueIsPrice } = await import('../src/desk/alert-rules.ts');

const M = 60e6, S = 1e6;
const R = (expr, over = {}) => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr, ...over });
const T0 = Date.UTC(2026, 9, 13, 14, 0) * 1000; // Tue 2026-10-13 09:00 CDT
function barsOf(tape, spec = { kind: 'time', seconds: 60 }) { const b = new BarBuilder(spec, 0, 'CME'); b.update(tape); return b.bars; }
const cmp0 = node => ({ k: 'cmp', op: '>', a: node, b: { k: 'num', v: -1e18 } });
const temp = () => mkdtemp(join(tmpdir(), 'td-res2-'));
const keyframe = (tMs, bid, ask, e = 10, extra = {}) => ({ t: tMs, k: 1, r: [...bid.flatMap(([k, q]) => [k, q, 0]), ...ask.flatMap(([k, q]) => [k, 0, q])], e, ...extra });

// ---- R1: flow studies as rule inputs ---------------------------------------------------------------------------------------

test('R1 mapping by bar ends: a sample in an empty period between time bars belongs to no bar (the chart maps it to the earlier bar)', () => {
  const bars = [{ start: 0 }, { start: 120 * S }], ends = [60 * S, 180 * S], times = [59 * S, 90 * S, 130 * S], values = [1, 2, 3];
  assert.deepEqual(lastInBars(bars, ends, times, values), [1, 3]);
  assert.deepEqual(perBar(bars, times, values), [2, 3]); // the chart's mapping (next bar's start)
  assert.deepEqual(lastInBars(bars, ends, times, values, 'max'), [1, 3]);
  assert.deepEqual(lastInBars(bars, [60 * S, null], times, values), [1, null]); // unknown end → unknown
});

test('R1 Speed of Tape and Stop Spotter through a rule: units ÷ bar seconds; a run counts in the first bar ending after it was known; percentile from sweeps known then', () => {
  // Bar 0 (0–60 s): 6 prints of 1, 2 … 6 contracts → 6 / 60 = 0.1 prints/s, 21 / 60 contracts/s. No trade 60–120 s. Bar at 120 s: 3 prints.
  const tape = new Tape(), at = s => T0 + s * S;
  [[1, 99], [2, 100], [3, 100], [40, 100], [50, 101], [55, 102]].forEach(([s, k], i) => tape.push(at(s), k, i + 1, 1, 0));
  [[121, 101], [122, 101], [150, 100]].forEach(([s, k]) => tape.push(at(s), k, 1, -1, 0));
  const all = barsOf(tape), bars = all.slice(0, 2), market = { tape, fine: [], coarse: [], inst: { exchange: 'CME', source: 'sim' }, resets: 0 };
  // Sweeps: one at 10 s (size 10, no pool: it only sets the session percentile), one at 50 s through the session high 100 (size 20), known at 65 s.
  const signals = [{ id: 'a', kind: 'sweep', side: 1, time: at(10), at: at(10), size: 10, detail: { from: 98, to: 101, levels: 3 } },
    { id: 'b', kind: 'sweep', side: 1, time: at(50), at: at(65), size: 20, detail: { from: 99, to: 102, levels: 3 } }];
  const ctx = { tape, periodUs: M, market, signals, sessionOf: () => 0, exchange: 'CME' };
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdspeed', out: 'speed' }, bars, ctx), [0.1, 0.05]);
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdspeed', p: { unit: 'contracts' }, out: 'speed' }, bars, ctx), [21 / 60, 3 / 60]);
  const runs = { k: 'study', s: 'tdstops', p: { minSweeps: 1 }, out: 'runs' };
  assert.deepEqual(inputSeries(runs, bars, ctx), [0, 20], 'known at 01:05: not in bar 0 (ends 01:00); in the 120 s bar');
  // With a print at 70 s there is a bar at 60 s: the run counts there.
  const t2 = new Tape(); for (let i = 0; i < tape.length; i++) { if (tape.time[i] === at(121)) t2.push(at(70), 100, 1, 1, 0); t2.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]); }
  const b2 = barsOf(t2).slice(0, 3);
  assert.deepEqual(inputSeries(runs, b2, { ...ctx, tape: t2, market: { ...market, tape: t2 } }), [0, 20, 0]);
  // The percentile uses sweeps known by the booking bar's end: sweep a known only at 02:05 does not count → too few sweeps → not qualified.
  const late = [{ ...signals[0], at: at(125) }, signals[1]];
  assert.deepEqual(inputSeries(runs, b2, { ...ctx, tape: t2, market: { ...market, tape: t2 }, signals: late }), [0, 0, 0]);
  assert.deepEqual(inputSeries({ ...runs, out: 'p95' }, b2, { ...ctx, tape: t2, market: { ...market, tape: t2 } }), [null, 10, null]);
  // A history bar (no recorded prints) is unknown, not 0.
  const hist = { ...bars[0], history: true, first: -1, last: -1 };
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdspeed', out: 'speed' }, [hist, bars[1]], ctx), [null, 0.05]);
});

test('R1 TD Wall active walls per bar (confirmed at 00:30, pulled at 01:10): 1, 1, 0; the "newest only" thresholds are refused', () => {
  // A bid wall of 300 at 99 from 00:20 (other bid levels 10: threshold max(50, 5 × median 10) = 50) — candidate at 00:20,
  // confirmed after 10 s at 00:30, pulled at 01:10 (size 10 < 25 % of 300, nothing traded there). Prints at 100 every second.
  const tape = new Tape(), cols = [];
  for (let s = 0; s < 185; s++) tape.push(T0 + s * S + 500e3, 100, 1, s % 2 ? 1 : -1, 0);
  for (let i = 0; i < 185 * 4; i++) { const t = T0 / 1000 + i * 250, s = i / 4; cols.push(keyframe(t, [[99, s >= 20 && s < 70 ? 300 : 10], [98, 10], [97, 10], [96, 10]], [[101, 10], [102, 10], [103, 10]])); }
  const bars = barsOf(tape).slice(0, 3), market = { tape, fine: cols, fineBase: 0, coarse: [], inst: { exchange: 'CME', source: 'sim' }, resets: 0 };
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdwall', out: 'active' }, bars, { tape, periodUs: M, market }), [1, 1, 0]);
  for (const [s, outs] of Object.entries(FLOW_REFUSED)) for (const out of Object.keys(outs)) {
    const v = validateRule(R(cmp0({ k: 'study', s, out })));
    assert.equal(v.ok, false); assert.match(v.errors[0].message, /newest value only/);
  }
  // Before the first column held: unknown (not 0).
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdwall', out: 'active' }, bars, { tape, periodUs: M, market: { ...market, fine: cols.slice(60 * 4) } }).slice(0, 1), [null]);
});

test('R1 missing data: no aggressor sides / no depth / no market → unknown with the chart\'s reason in the run\'s notes; a server alert on a flow study fires', async () => {
  const tape = new Tape(); for (let s = 0; s < 130; s++) tape.push(T0 + s * S, 100, 1, 0, 0);
  const bars = barsOf(tape).slice(0, 2), schwab = { tape, fine: [], coarse: [], inst: { exchange: 'US', source: 'schwab' }, resets: 0 };
  const r = evaluateRule(R(cmp0({ k: 'study', s: 'tdpace', out: 'r' })), bars, { tape, periodUs: M, market: schwab });
  assert.deepEqual(r.values, [null, null]); assert.match(r.notes.join(' | '), /unavailable: needs tape with aggressor sides/);
  const nb = evaluateRule(R(cmp0({ k: 'study', s: 'tdscan', out: 'B' })), bars, { tape, periodUs: M, market: { ...schwab, inst: { exchange: 'CME', source: 'sim' } } });
  assert.match(nb.notes.join(' | '), /needs market depth/);
  assert.match(evaluateRule(R(cmp0({ k: 'study', s: 'tdspeed', out: 'speed' })), bars, { tape, periodUs: M }).notes[0], /^unavailable: no market data/);
  assert.equal(flowUnavailable(schwab, 'tdicestop'), null); // signals only
  // Server: a study alert on Speed of Tape (prints per second above 0.5) on 60 s bars fires when the busy bar completes.
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6;
    const feed = (time, price) => m.apply(['T', 'CME:ESZ6', 'U', time, price, 1, 'B', '', '', '', time, 0, 0, 0]);
    feed(T0 - 10e6, 6000);
    await engine.upsert({ id: 'sp', market: m.id, kind: 'study', params: { study: 'tdspeed', out: 'speed', subject: 'value', condition: 'above', value: 0.5, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(new Map([[m.id, m]]), 0);
    for (let s = 0; s < 40; s++) feed(T0 + s * S, 6000); // 40 prints in the 09:00 bar → 0.667/s
    feed(T0 + M + 5e6, 6000); feed(T0 + 2 * M + 5e6, 6000); // one print in the 09:01 bar; the 09:02 bar completes it
    engine.evaluate(new Map([[m.id, m]]), 1);
    assert.deepEqual(fired.map(e => e.time), [T0]);
    assert.throws(() => normaliseRule({ market: m.id, kind: 'study', params: { study: 'tdwall', out: 'bidThr', subject: 'value', condition: 'above', value: 0, seconds: 60 } }), /newest value only/);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- R2: TD Regime -----------------------------------------------------------------------------------------------------------

/** 2 s columns for minutes 0–15 (DEFINITIONS R2 example) and prints spanning each minute's range. */
function regimeDay() {
  const cols = [], tape = new Tape();
  for (let m = 0; m < 16; m++) {
    const stressed = m === 12 || m === 13, half = stressed ? 450 : 1000, e = stressed ? 1000 : 400, range = stressed ? 8 : 6;
    for (let s = 0; s < 60; s += 2) cols.push(keyframe(T0 / 1000 + (m * 60 + s) * 1000, [[99, half]], [[101, half]], e));
    tape.push(T0 + m * M + 5 * S, 100, 1, 1, 0); tape.push(T0 + m * M + 20 * S, 100 + range, 1, 1, 0); tape.push(T0 + m * M + 40 * S, 100, 1, -1, 0);
  }
  return { cols, tape };
}
test('R2 TD Regime per-bar causal replay: Normal read from bar 12, Stressed from bar 14 (the minute completes with the next column); d of minute 12 = 0.45', () => {
  const { cols, tape } = regimeDay(), bars = barsOf(tape).slice(0, 15), ctx = { tape, periodUs: M, heat: { columns: cols, base: 0 }, sessionOf: () => 0 };
  const v = f => inputSeries({ k: 'regime', f }, bars, ctx);
  assert.deepEqual(v('normal'), [null, null, null, null, null, null, null, null, null, null, null, null, 1, 1, 0]);
  assert.deepEqual(v('stressed').slice(11), [null, 0, 0, 1]);
  const d = v('d'); assert.equal(d[11], 1); assert.equal(d[13], 0.45); assert.equal(d[9], null); // warming → unknown
  // Provisional (the forming minute): bar 13 ends at 14:00 with minute 13 forming → the 13:xx minute's provisional class at its last column.
  assert.equal(inputSeries({ k: 'regime', f: 'stressed', prov: true }, bars, ctx)[13], 1);
  assert.equal(validateRule(R(cmp0({ k: 'regime', f: 'd', prov: true }))).ok, false);
  // No future data: bars ≤ k with columns before bar k's end and the tape cut there give the same value at k.
  for (const k of [10, 12, 13, 14]) {
    const end = bars[k].start + M, cut = new Tape(); for (let i = 0; i < tape.length && tape.time[i] < end; i++) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]);
    const c = { ...ctx, tape: cut, heat: { columns: cols.filter(x => x.t * 1000 < end), base: 0 } };
    for (const f of ['normal', 'stressed', 'd', 'u']) assert.equal(inputSeries({ k: 'regime', f }, bars.slice(0, k + 1), c)[k], v(f)[k], f + ' at ' + k);
  }
  // No heat columns: range-only (Active / Normal / Quiet); `d` unknown.
  const ro = { tape, periodUs: M, sessionOf: () => 0 };
  assert.ok(inputSeries({ k: 'regime', f: 'normal' }, bars, ro).some(x => x === 1)); assert.ok(inputSeries({ k: 'regime', f: 'd' }, bars, ro).every(x => x === null));
});

// ---- R3: Initial Balance -------------------------------------------------------------------------------------------------------

test('R3 IB levels per bar: developing (provisional) inside the window, confirmed at its end; extensions rounded away from the IB; equal to the IB study', () => {
  const ct = (h, mi) => Date.UTC(2026, 9, 13, h + 5, mi) * 1000, tape = new Tape();
  for (const [h, mi, k] of [[8, 20, 101], [8, 31, 100], [8, 40, 104], [8, 52, 102], [8, 55, 98], [9, 5, 110], [9, 11, 105]]) tape.push(ct(h, mi), k, 1, 1, 0);
  const all = barsOf(tape, { kind: 'time', seconds: 300 }), bars = all.slice(0, -1), ctx = { tape, periodUs: 300 * S, exchange: 'CME' };
  const p = { session: 'rth', minutes: 30 }, v = (f, extra = {}) => inputSeries({ k: 'ib', f, p: { ...p, ...extra } }, bars, ctx);
  // Bars: 08:20 (yesterday's window: data starts after it → incomplete), 08:30, 08:40, 08:50, 08:55, 09:05.
  assert.deepEqual(bars.map(b => (b.start - ct(8, 0)) / 60e6), [20, 30, 40, 50, 55, 65]);
  assert.deepEqual(v('high'), [null, null, null, null, 104, 104]);
  assert.deepEqual(inputSeries({ k: 'ib', f: 'high', p, prov: true }, bars, ctx), [null, 100, 104, 104, 104, 104]);
  assert.deepEqual(inputSeries({ k: 'ib', f: 'low', p, prov: true }, bars, ctx).slice(3), [100, 98, 98]);
  assert.deepEqual([v('low')[4], v('range')[4], v('mid')[4], v('extUp')[4], v('extDown')[4]], [98, 6, 101, 110, 92]);
  // Multiple 0.5 on a range of 7 (low 97): 104 + 3.5 → 108 (an exact half goes away from the IB); below 97 − 3.5 → 93.
  const t7 = new Tape(); for (let i = 0; i < tape.length; i++) t7.push(tape.time[i], tape.tick[i] === 98 ? 97 : tape.tick[i], 1, 1, 0);
  const b7 = barsOf(t7, { kind: 'time', seconds: 300 }).slice(0, -1);
  assert.deepEqual([inputSeries({ k: 'ib', f: 'extUp', p: { ...p, multiple: 0.5 } }, b7, { ...ctx, tape: t7 })[4], inputSeries({ k: 'ib', f: 'extDown', p: { ...p, multiple: 0.5 } }, b7, { ...ctx, tape: t7 })[4]], [108, 93]);
  // The IB study (src/desk/ib.ts) on the data known at each bar's end gives the same high / low (its status says developing until a print after the window end).
  const states = ibStates(bars, bars.map(b => b.start + 300 * S), { exchange: 'CME', session: 'rth', minutes: 30, tape });
  for (let k = 1; k < bars.length; k++) {
    const end = bars[k].start + 300 * S, cut = new Tape(); for (let i = 0; i < tape.length && tape.time[i] < end; i++) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]);
    const ib = computeIb(barsOf(cut, { kind: 'time', seconds: 300 }), { exchange: 'CME', anchor: 'rth', minutes: 30, tape: cut });
    assert.deepEqual([states[k].high, states[k].low, states[k].startUs, states[k].endUs], [ib.high, ib.low, ib.startUs, ib.endUs], 'bar ' + k);
  }
  assert.equal(states[0].status, 'incomplete'); assert.equal(states[4].status, 'completed');
  // A rule and an IB study alert: close crosses above IB high (09:05 bar closes at 110 > 104).
  assert.deepEqual(evaluateRule(R({ k: 'cross', dir: 'above', a: { k: 'field', f: 'close' }, b: { k: 'ib', f: 'high', p } }), bars, ctx).values, [null, null, null, null, null, true]); // bar 4's previous IB is unknown (developing)
  const st = normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'ib:levels', p, out: 'high', subject: 'price', condition: 'crossAbove', seconds: 300 } });
  assert.deepEqual(studyAlertPattern(st.params).expr.b, { k: 'ib', f: 'high', p, off: 0 });
  assert.throws(() => normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'ib:levels', p: { minutes: 500 }, out: 'high', subject: 'price', condition: 'crossAbove', seconds: 300 } }), /minutes must be/);
  // The chart: the IB study carries an alert through the dialog's entry (studyAlertStudy alone still refuses it, as before).
  const ibSt = { id: 'ib1', type: 'ib', enabled: true, settings: { session: 'eth', minutes: 45, extensions: true, multiples: '1.5, 2' } };
  assert.deepEqual(chartStudyAlert(ibSt), { study: 'ib:levels', p: { session: 'eth', minutes: 45, multiple: 1.5 }, outputs: Object.entries({ high: 'IB high', low: 'IB low', range: 'IB range (ticks)', mid: 'IB midpoint', extUp: 'IB extension above (high + multiple × range)', extDown: 'IB extension below (low − multiple × range)' }), title: chartStudyAlert(ibSt).title });
  assert.match(studyAlertStudy(ibSt).error, /cannot carry an alert/);
  assert.equal(alertValueIsPrice(chartStudyAlert(ibSt), 'range'), true);
});

// ---- R4: study alert on another chart study ------------------------------------------------------------------------------------

test('R4 study of a study: SMA(2) of SMA(2) of close = –, –, 12, 14.5; crosses above 13 on the fourth bar; the chart resolves the input', async () => {
  const p = normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'ma', p: { length: 2, type: 'sma' }, out: 'ma', subject: 'value', condition: 'crossAbove', value: 13, seconds: 60, input: { study: 'ma', p: { length: 2, type: 'sma', src: 'close' }, out: 'ma' } } }).params;
  const rule = studyAlertPattern(p), bars = [10, 12, 14, 18].map((c, i) => ({ start: T0 + i * M, open: c, high: c, low: c, close: c, volume: 1, trades: 1, buy: 1, sell: 0, fp: new Map([[c, [0, 1, 0]]]) }));
  assert.deepEqual(inputSeries(rule.expr.a, bars, { periodUs: M }), [null, null, 12, 14.5]);
  assert.deepEqual(evaluateRule(rule, bars, { periodUs: M }).values, [null, null, null, true]);
  assert.throws(() => normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'rsi', out: 'rsi', subject: 'value', condition: 'above', value: 1, seconds: 60, p: { src: 'close' }, input: { study: 'ma', out: 'ma' } } }), /not both/);
  assert.throws(() => normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'atr', out: 'atr', subject: 'value', condition: 'above', value: 1, seconds: 60, input: { study: 'ma', out: 'ma' } } }), /uses the bars/);
  const deep = { study: 'ma', out: 'ma', input: { study: 'ma', out: 'ma', input: { study: 'ma', out: 'ma', input: { study: 'ma', out: 'ma' } } } };
  assert.throws(() => normaliseRule({ market: 'sim|CME:ESZ6', kind: 'study', params: { study: 'ma', out: 'ma', subject: 'value', condition: 'above', value: 1, seconds: 60, input: deep } }), /at most 3/);
  // Chart side: the input study on the same chart becomes `input`; one not on the chart is refused with the reason (as before: "bar value").
  const studies = [{ id: 'a', type: 'lib:rsi', enabled: true, settings: { length: 9, src: 'close' } }, { id: 'b', type: 'lib:ma', enabled: true, settings: { length: 3, src: 'study:a#rsi' } }];
  const b = chartStudyAlert(studies[1], studies);
  assert.deepEqual([b.study, b.input], ['ma', { study: 'rsi', p: { length: 9 }, out: 'rsi' }]);
  assert.equal(alertValueIsPrice(b, 'ma'), false); // an average of RSI is not a price
  assert.match(chartStudyAlert(studies[1], []).error, /bar value/);
  // End to end on the server: closes (ticks) 10, 12, 14, 18 → fires on the 4th bar.
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6;
    const feed = (time, ticks) => m.apply(['T', 'CME:ESZ6', 'U', time, ticks * 0.25, 1, 'B', '', '', '', time, 0, 0, 0]);
    feed(T0 - 30e6, 10);
    await engine.upsert({ id: 's', market: m.id, kind: 'study', params: { ...p, value: 13 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(new Map([[m.id, m]]), 0);
    [10, 12, 14, 18, 18].forEach((c, i) => feed(T0 + i * M + 1e6, c)); engine.evaluate(new Map([[m.id, m]]), 1);
    assert.deepEqual(fired.map(e => e.time), [T0 + 3 * M]);
    assert.match(fired[0].message, /of /);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- R5: Renko, vol and point-and-figure alerts ---------------------------------------------------------------------------------

test('R5 server Renko / vol / point-and-figure bars equal the chart\'s BarBuilder; the doc\'s Renko example; bar specs as the chart writes them', () => {
  const t = new Tape(); [100, 103, 104, 109, 112].forEach((x, i) => t.push(T0 + i * S, x, 1, 1, 0));
  const r = new SynthBarBuilder({ kind: 'renko', n: 4 }); r.update(t);
  assert.deepEqual(r.bars.map(b => [b.open, b.close, b.high, b.trades]), [[100, 104, 104, 3], [104, 108, 109, 1], [108, 112, 112, 1], [112, 112, -Infinity, 0]]);
  assert.equal(r.completed(), 3);
  let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tape = new Tape(); let tick = 1000, time = T0;
  for (let i = 0; i < 4000; i++) { time += Math.floor(rnd() * 4) * 2.5e5; tick += Math.round((rnd() - 0.5) * 4); const x = rnd(); tape.push(time, tick, 1 + Math.floor(rnd() * 9), x < 0.45 ? 1 : x < 0.9 ? -1 : 0, rnd() < 0.02 ? FLAG.CANCELLED : rnd() < 0.02 ? FLAG.CORRECTED : 0); }
  const pick = b => [b.start, b.end, b.open, b.high, b.low, b.close, b.volume, b.buy, b.sell, b.trades, b.first, b.last, b.orders, b.corrected, b.deltaMax, b.deltaMin, [...b.fp].sort((x, y) => x[0] - y[0])];
  for (const [chartSpec, text] of [[{ kind: 'renko', ticks: 4 }, '4Rk'], [{ kind: 'vol', target: 10, reversal: 3 }, '10/3VB'], [{ kind: 'pnf', box: 4, reversal: 3 }, '4x3PF'], [{ kind: 'pnf', box: 3, reversal: 2, method: 'close', base: 60 }, '3x2PFc1m']]) {
    const ab = alertBarsOfSpec(chartSpec), server = new SynthBarBuilder(ab.bars, 0), chart = new BarBuilder(chartSpec, 0, 'CME'); chart.update(tape);
    for (let k = 700; k <= tape.length; k += 700) server.update({ ...tape, length: k, time: tape.time, tick: tape.tick, size: tape.size, side: tape.side, flags: tape.flags });
    server.update(tape);
    assert.deepEqual(server.bars.map(pick), chart.bars.map(pick), text);
    assert.deepEqual(server.ends(), chart.bars.slice(1).map(b => b.start));
    // Text round trip as the "+ New alert" dialog uses it.
    assert.equal(alertBarSpecText(ab.bars), text); assert.deepEqual(alertBarsOfSpec(parseSpec(text)), ab); assert.equal(specLabel(specOfAlertBars(ab)), text);
  }
  assert.deepEqual([alertBarsOfSpec(parseSpec('5m')), alertBarsOfSpec(parseSpec('500T')), alertBarsOfSpec(parseSpec('1D'))], [{ seconds: 300 }, { bars: { kind: 'tick', n: 500 } }, null]);
  assert.throws(() => readAlertBarSpec({ kind: 'pnf', n: 3 }), /synthetic prices/);
});

test('R5 a pattern alert on Renko bricks fires when the next brick starts (green brick), labelled with the bars', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const green = await store.save({ name: 'Up brick', rule: R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'field', f: 'open' } }) });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6;
    const feed = (time, ticks) => m.apply(['T', 'CME:ESZ6', 'U', time, ticks * 0.25, 1, 'B', '', '', '', time, 0, 0, 0]);
    feed(T0, 100);
    await engine.upsert({ id: 'rk', market: m.id, kind: 'pattern', params: { ruleId: green.id, bars: { kind: 'renko', n: 4 } }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(new Map([[m.id, m]]), 0);
    feed(T0 + 1e6, 103); engine.evaluate(new Map([[m.id, m]]), 1); assert.equal(fired.length, 0);
    feed(T0 + 2e6, 104); engine.evaluate(new Map([[m.id, m]]), 2); // 100→104 complete (the next brick started with this trade)
    assert.equal(fired.length, 1); assert.match(fired[0].message, /on the 4Rk bar/);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- R6: MBO availability by time -----------------------------------------------------------------------------------------------

test('R6 MBO availability split by time from the heat columns: iceberg unknown, unknown, 3; the session total unknown; no recorded source → the market state', () => {
  const tape = new Tape(); for (let b = 0; b < 4; b++) tape.push(T0 + b * M + 10 * S, 100, 1, 1, 0);
  const bars = barsOf(tape).slice(0, 3), cols = [];
  for (let s = 0; s < 240; s += 2) cols.push(keyframe(T0 / 1000 + s * 1000, [[99, 5]], [[101, 5]], 10, s >= 90 ? { m: [99, 101] } : {}));
  const signals = [0, 1, 2].map(b => ({ id: 'i' + b, kind: 'iceberg', side: 1, time: T0 + b * M + 20 * S, at: T0 + b * M + 20 * S, size: 3, hist: [[T0 + b * M + 20 * S, 3]], detail: { basis: 'native' } }));
  const ctx = { tape, periodUs: M, signals, heat: { columns: cols, base: 0 }, mbo: false, mboByTime: true, sessionOf: () => T0 / 1000 - 3600e3 };
  assert.deepEqual(inputSeries({ k: 'mbo', f: 'iceberg' }, bars, ctx), [null, null, 3]);
  assert.deepEqual(inputSeries({ k: 'mbo', f: 'icebergCum' }, bars, ctx), [null, null, null]);
  assert.deepEqual(inputSeries({ k: 'mbo', f: 'count', p: { kind: 'iceberg' } }, bars, ctx), [null, null, 1]);
  assert.deepEqual(inputSeries({ k: 'mbo', f: 'stop' }, bars, ctx), [0, 0, 0]); // stop runs never needed MBO
  // E19 through the flow study: the same coverage.
  assert.deepEqual(inputSeries({ k: 'study', s: 'tdicestop', out: 'iceInc' }, bars, { ...ctx, market: { tape, fine: [], coarse: cols, inst: { exchange: 'CME', source: 'sim' }, resets: 0 } }), [null, null, 3]);
  // Columns not from the desk engine (no `mboByTime`): the market's state decides for the whole run (as before).
  const old = { ...ctx, mboByTime: false };
  assert.deepEqual(inputSeries({ k: 'mbo', f: 'iceberg' }, bars, { ...old, mbo: true }), [3, 3, 3]);
  const none = evaluateRule(R(cmp0({ k: 'mbo', f: 'iceberg' })), bars, old); assert.deepEqual([none.values, none.notes], [[null, null, null], [MBO_REASON]]);
});

// ---- R7: signal inputs on a forming count bar ------------------------------------------------------------------------------------

test('R7 intrabar on a forming 5T bar: a signal known before the data time counts (it was unknown before); the alert fires provisional', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const ice = await store.save({ name: 'Iceberg in bar', rule: R({ k: 'cmp', op: '>=', a: { k: 'mbo', f: 'count', p: { kind: 'iceberg' } }, b: { k: 'num', v: 1 } }) });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6; m.mbo.state = 'ready';
    const feed = (time, ticks) => m.apply(['T', 'CME:ESZ6', 'U', time, ticks * 0.25, 1, 'B', '', '', '', time, 0, 0, 0]);
    for (let i = 0; i < 5; i++) feed(T0 - 30e6 + i * 1e6, 100);
    await engine.upsert({ id: 'f', market: m.id, kind: 'pattern', params: { ruleId: ice.id, bars: { kind: 'tick', n: 5 }, intrabar: true }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(new Map([[m.id, m]]), 0);
    feed(T0, 100); // the forming bar starts at 10:00:00 (09:00 CDT here)
    m.signals.list.push({ id: 'x', kind: 'iceberg', side: 1, time: T0 + 5e6, at: T0 + 6e6, size: 4, u: 1, hist: [[T0 + 6e6, 4]], detail: { basis: 'native' } });
    feed(T0 + 20e6, 100); engine.evaluate(new Map([[m.id, m]]), 5000);
    assert.deepEqual(fired.map(e => [e.provisional, e.time]), [[true, T0]]);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- R8: fills from recorded prints --------------------------------------------------------------------------------------------

// The BACKTEST doc's tape (prints at +1 s, +2 s … in each minute): signal bar 0 closes at 100.
const DOC = [[[99, 1, -1], [100, 1, 1]], [[101, 1, 1], [103, 1, 1], [102, 1, -1]], [[102, 1, 1], [100, 1, -1], [100, 5, -1, FLAG.CANCELLED], [100, 1, 0], [101, 1, 1]], [[100, 4, -1], [99, 1, -1], [104, 2, 1]], [[105, 1, 1]]];
const T9 = Date.UTC(2026, 9, 12, 14, 30) * 1000;
function docTape(spec = DOC) { const tape = new Tape(); spec.forEach((trades, b) => trades.forEach(([tick, size, side, flags], k) => tape.push(T9 + b * M + (k + 1) * S, tick, size, side, flags || 0))); return tape; }
const closeIs100 = R({ k: 'cmp', op: '==', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 100 } });
const costs = over => ({ ...DEFAULT_COSTS, quantity: 5, slippageTicks: 1, feePerUnit: 2, ...over });
const ES = tickValueOf(0.25, 50);

test('R8 prints fills: the doc example — 1 at 02:02, 1 at 02:04, 3 at 03:01; exit on the first print at or after 04:00 (105) → 167.50 USD, 2.68 net ticks', () => {
  const tape = docTape(), bars = barsOf(tape), ctx = { sessionOf: () => 1, periodUs: M, tape };
  const run = c => runRule(closeIs100, bars, ctx, { direction: 1, horizon: 3, minGap: 1, costs: costs(c), tickValue: ES }).costed;
  const p = run({ fills: 'prints' }), h = p.hits[0];
  assert.deepEqual([h.status, h.fills, h.fillTimes.map(t => (t - T9) / S), h.entryFill, h.exitFill, h.grossTicks, h.value, h.ret, h.basis, h.exitBasis], ['filled', [[2, 1], [2, 1], [3, 3]], [122, 124, 181], 101, 104, 3, 167.5, 2.68, 'prints', 'triggering print']);
  assert.deepEqual([h.mfe, h.mae], [4, 2]); // after the last fill (03:01): 99, 104, 105 → MFE 105 − 101, MAE 101 − 99
  assert.equal(run({}).hits[0].value, 105); // bars (the default): unchanged
  // Trade-through: only the print at 99 (03:02) fills, all 5.
  const th = run({ fills: 'prints', fill: 'through' }).hits[0]; assert.deepEqual([th.fills, th.fillTimes.map(t => (t - T9) / S)], [[[3, 5]], [182]]);
  // A 2 s delay: no print at or after 04:02 in the data → exit at the exit bar's close (104 − 1), labelled.
  const dl = run({ fills: 'prints', delaySeconds: 2 }).hits[0]; assert.deepEqual([dl.exitFill, dl.value, dl.basis], [103, 105, 'prints (exit at bar close)']);
  assert.match(run({ fills: 'prints', delaySeconds: 2 }).flags.join(' '), /bar close \(no print after the exit trigger/);
  // Bars with a delay in seconds: the first bar starting at or after the signal end + 90 s is bar 3 → all 5 through there.
  const bs = run({ delaySeconds: 90 }).hits[0]; assert.deepEqual([bs.fills, bs.value], [[[3, 5]], 105]);
  // No recorded prints for a working bar (history): bar fills, labelled per hit.
  const hb = bars.map((b, i) => i === 2 ? Object.assign(Object.create(Object.getPrototypeOf(b)), b, { history: true, first: -1, last: -1 }) : b);
  const hr = runRule(closeIs100, hb, ctx, { direction: 1, horizon: 3, minGap: 1, costs: costs({ fills: 'prints' }), tickValue: ES }).costed;
  assert.deepEqual([hr.hits[0].basis, hr.hits[0].value], ['bars', 105]); assert.match(hr.flags.join(' '), /a working bar has no recorded prints/);
  // Causal: the result reads prints only up to the exit print — a tape cut just after it gives the same hit.
  const cut = new Tape(); for (let i = 0; i < tape.length && tape.time[i] <= T9 + 241 * S; i++) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]);
  assert.deepEqual(runRule(closeIs100, bars, { ...ctx, tape: cut }, { direction: 1, horizon: 3, minGap: 1, costs: costs({ fills: 'prints' }), tickValue: ES }).costed.hits[0], h);
  // Settings: checked, exported only when used; the run freezes the tape for prints fills.
  assert.deepEqual(checkCosts({ version: 1, fills: 'ticks' }).map(e => e.message), ['fills must be bars or prints']);
  assert.deepEqual(checkCosts({ version: 1, delaySeconds: 4000 }).map(e => e.message), ['delaySeconds must be a number 0–3600']);
  const opts = { direction: 1, horizon: 3, minGap: 1, costs: costs({ fills: 'prints', delaySeconds: 0.5 }), tickValue: ES };
  const snap = freezeRun({ rule: closeIs100, resolveRule: () => null, ruleName: 'At 100', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 }, spec: '1m', opts, ctx: { sessionOf: () => 1, periodUs: M, tape }, bars, now: 0 });
  assert.ok(snap.ctx.tape && snap.ctx.tape.length === tape.length);
  const rep = snapshotReport(snap).json;
  assert.deepEqual([rep.settings.costs.fills, rep.settings.costs.delaySeconds, rep.hits[0].costed.basis, rep.hits[0].costed.fills[0][0]], ['prints', 0.5, 'prints', '2026-10-12T14:32:02.000Z']);
});

// ---- R9: hits CSV into the journal ---------------------------------------------------------------------------------------------

test('R9 the hits CSV imports as the same hypothetical book as the JSON report; an older CSV is refused with the reason', () => {
  const tape = docTape([...DOC.slice(0, 4), [[100, 1, 1]], [[101, 1, 1]], [[102, 1, 1]], [[103, 1, 1]], [[104, 1, 1]]]), bars = barsOf(tape);
  const opts = { direction: 1, horizon: 3, minGap: 1, costs: costs({}), tickValue: ES };
  const snap = freezeRun({ rule: closeIs100, resolveRule: () => null, ruleName: 'At 100, "quoted"', ruleId: 'r1', revision: 3, market: 'sim|CME:ESZ6', inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 }, spec: '1m', opts, ctx: { sessionOf: () => 1, periodUs: M }, bars, now: 0 });
  const { json, csv } = snapshotReport(snap, Date.UTC(2026, 9, 22));
  assert.equal(json.hits.length, 2);
  assert.match(csv.split('\r\n')[0], /,hypothetical,format,symbol,market,bars,rule_name,rule_id,rule_revision,direction,exit_after_bars,tick_size,point_value,currency,costed_quantity$/);
  const a = readBacktestExport(JSON.stringify(json)), b = readBacktestExport(csv);
  assert.ok(!a.error && !b.error, b.error);
  assert.deepEqual(b.book.trades, a.book.trades);
  assert.deepEqual([b.book.symbol, b.book.rule, b.book.instrument.currency, b.book.direction, b.book.horizon, b.book.costedInFile, b.book.hypothetical], [a.book.symbol, a.book.rule, 'USD', 1, 3, true, true]);
  assert.deepEqual(b.problems, []);
  // The CSV written by ruleReport without the journal columns (an older export) is refused with the reason.
  const older = ruleReport(closeIs100, snap.run, opts, { symbol: 'ESZ6', market: 'sim|CME:ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 'x', ruleId: null, revision: null, generatedAt: 0 }).csv;
  assert.match(readBacktestExport(older).error, /hits CSV has no journal columns.*export the hits again/);
  // A no-cost run's CSV (no costed columns) imports with no costed part; rows of two runs mixed are refused.
  const nc = freezeRun({ ...{ rule: closeIs100, resolveRule: () => null, ruleName: 'n', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 }, spec: '1m', opts: { direction: 1, horizon: 3, minGap: 1 }, ctx: { sessionOf: () => 1, periodUs: M }, bars, now: 0 } });
  const ncsv = snapshotReport(nc).csv, nb = readBacktestExport(ncsv);
  assert.deepEqual([nb.book.costedInFile, nb.book.trades.length, nb.book.trades[0].costed], [false, 2, null]);
  const lines = ncsv.trim().split('\r\n'); lines[2] = lines[2].replace(',ESZ6,', ',NQZ6,');
  assert.match(readBacktestExport(lines.join('\r\n')).error, /differs between rows/);
});

// ---- no future data across the new inputs ------------------------------------------------------------------------------------------

test('no future data: every new input at bar k equals a run on bars ≤ k with the market cut at bar k\'s end (plus the print that completes it)', () => {
  const open = Date.UTC(2026, 9, 13, 13, 30) * 1000, tape = new Tape(), fine = [], coarse = [], signals = [];
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let s = 0; s < 70 * 60; s += 1 + Math.floor(rnd() * 3)) for (let j = 0, n = 1 + Math.floor(rnd() * 3); j < n; j++) tape.push(open + s * S + j * 1e5, 500 + Math.round(Math.sin(s / 300) * 12 + (rnd() - 0.5) * 4), 1 + Math.floor(rnd() * 8), rnd() < 0.5 ? 1 : -1, rnd() < 0.01 ? FLAG.CANCELLED : 0);
  for (let i = 0; i < 70 * 60 * 4; i++) { const t = open / 1000 + i * 250, mid = 500 + Math.round(Math.sin(i / 1200) * 12); const c = keyframe(t, [[mid - 1, 20 + (i % 13) * 10], [mid - 2, 15], [mid - 3, 30 + (i % 7)]], [[mid + 1, 25 + (i % 11) * 10], [mid + 2, 18], [mid + 3, 22]], i % 400 < 3 ? 0 : 12, i > 4000 ? { m: [mid - 3, mid + 3] } : {}); fine.push(c); if (i % 8 === 0) coarse.push(c); }
  for (let k = 0; k < 40; k++) { const t = open + (60 + k * 95) * S, side = k % 2 ? 1 : -1; signals.push({ id: 's' + k, kind: 'sweep', side, time: t, at: t + (k % 3) * 20 * S, size: 10 + (k * 7) % 30, detail: { from: 500, to: 500 + side * 4, levels: 3, stopRun: k % 4 === 0 } }); }
  for (let k = 0; k < 10; k++) { const t = open + (300 + k * 380) * S; signals.push({ id: 'i' + k, kind: 'iceberg', side: 1, time: t, at: t, size: 9, hist: [[t, 3], [t + 50 * S, 9]], detail: { basis: 'native' } }); }
  signals.sort((a, b) => a.time - b.time);
  const all = barsOf(tape), bars = all.slice(0, -1), sessionOf = us => segmentStart('CME', us / 1000);
  const marketOf = (tp, end) => ({ tape: tp, fine: fine.filter(c => c.t * 1000 < end), fineBase: 0, coarse: coarse.filter(c => c.t * 1000 < end), coarseBase: 0, inst: { exchange: 'CME', source: 'sim' }, resets: 0, mboState: 'ready' });
  const ctxAt = (tp, end) => ({ tape: tp, periodUs: M, sessionOf, exchange: 'CME', mbo: true, mboByTime: true, market: marketOf(tp, end), heat: { columns: coarse.filter(c => c.t * 1000 < end), base: 0 },
    signals: signals.filter(s => (s.at ?? s.time) < end).map(s => ({ ...s, hist: s.hist?.filter(([t]) => t < end) })) });
  const nodes = [['tdpace', 'r', { baselineMin: 2 }], ['tdpace', 'I', { baselineMin: 2 }], ['tdsprint', 'V', { baselineMin: 2 }], ['tdspeedi', 'peak', {}], ['tdspeed', 'speed', {}], ['tdstops', 'runs', { minSweeps: 2 }], ['tdstops', 'p95', { minSweeps: 2 }],
    ['tdicestop', 'stopCum', {}], ['tdicestop', 'iceInc', {}], ['tdwall', 'active', { k: 2, floor: 20, persist: 3 }], ['tdreload', 'pulled', { threshold: 15 }], ['tdscan', 'B', {}], ['tdtracker', 'd', { minMinutes: 1, trailing: 5 }]]
    .map(([s, out, p]) => ({ k: 'study', s, out, p })).concat([{ k: 'regime', f: 'normal' }, { k: 'regime', f: 'd' }, { k: 'regime', f: 'active', prov: true }, { k: 'ib', f: 'high', p: { minutes: 30 }, prov: true }, { k: 'ib', f: 'extDown', p: { minutes: 30 } }, { k: 'mbo', f: 'iceberg' }]);
  const full = nodes.map(n => inputSeries(n, bars, ctxAt(tape, Infinity)));
  nodes.forEach((n, j) => assert.ok(full[j].some(v => v != null), 'has values: ' + JSON.stringify(n)));
  for (const k of [3, 17, 31, 32, 48, bars.length - 1]) {
    const end = bars[k].start + M, cut = new Tape();
    let i = 0; for (; i < tape.length && tape.time[i] < end; i++) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]);
    if (i < tape.length) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]); // the print that completes bar k (advances the data clock only)
    const cb = barsOf(cut).slice(0, k + 1), c = ctxAt(cut, end);
    nodes.forEach((n, j) => assert.deepEqual(inputSeries(n, cb, c)[k], full[j][k], JSON.stringify(n) + ' at bar ' + k));
  }
});
