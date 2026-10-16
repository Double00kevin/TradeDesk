// Group 1 review fixes (GPT, Oct 11): order-flow signals belong to a bar by explicit interval
// bounds and are counted only as known at the bar's end (no repaint); session VWAP/CVD stay
// unknown after a bar whose footprint/aggressor data is missing; a backtest run is frozen so its
// report, comparison, markers and journal record never mix a later edit with older results.
// Every expected value is worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { evaluateRule, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { vwap, cvd } from '../src/core/indicators.mjs';
import { SignalEngine } from '../server/desk/signals.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const { historyBars } = await import('../src/desk/bars.ts');
const studies = await import('../src/desk/studies.ts');
const { freezeRun, snapshotReport, snapshotRecord, snapshotCompare, runRule } = await import('../src/desk/backtest.ts');

const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
const sig = (kind = 'any', minSize = 0) => R({ k: 'flow', f: 'signal', p: { kind, minSize } });
const S = 1e6, MIN = 60e6, T = Date.UTC(2026, 9, 6, 13, 10) * 1000; // 13:10:00 UTC, µs
const at = (m, s = 0) => T + m * MIN + s * S; // m minutes and s seconds after 13:10:00
/** A populated 1-minute bar starting `m` minutes after 13:10 whose last print is at `lastS` seconds into it. */
const bar = (m, lastS = 10, extra = {}) => ({ start: at(m), end: at(m, lastS), open: 10, high: 11, low: 9, close: 10, volume: 2, buy: 1, sell: 1, trades: 2, deltaMax: 0, deltaMin: 0, fp: new Map([[10, [1, 1, 0]]]), history: false, noAggressor: false, ...extra });
const absorption = (time, size = 50, extra = {}) => ({ time, at: time, kind: 'absorption', size, hist: [[time, size]], ...extra });
const ev = (rule, bars, ctx) => evaluateRule(rule, bars, { sessionOf: () => 1, ...ctx }).values;

test('signal bounds (time bars): a signal after the last print but before the bar closes counts, alone and with the next bar', () => {
  // Bar 0 = [13:10:00, 13:11:00), last print 13:10:10. Absorption at 13:10:30 (known at once).
  // Its interval ends at start + period = 13:11:00, so it is inside bar 0 whether or not bar 1 exists.
  // (The old code ended the last bar at its last print + 1 µs: false alone, true once bar 1 arrived.)
  const signals = [absorption(at(0, 30))], periodUs = MIN;
  assert.deepEqual(ev(sig(), [bar(0)], { signals, periodUs }), [true]);
  assert.deepEqual(ev(sig(), [bar(0), bar(1)], { signals, periodUs }), [true, false]);
  // Without a known bar end the last bar's signal test is unknown — never guessed from its last print.
  assert.deepEqual(ev(sig(), [bar(0)], { signals }), [null]);
});

test('signal bounds: an empty period between populated bars belongs to no bar; exact boundaries go to the later bar', () => {
  const periodUs = MIN;
  // Bars at 13:10 and 13:13 (13:11 and 13:12 had no trades). A signal at 13:11:30 is in neither
  // [13:10, 13:11) nor [13:13, 13:14). (Ending bar 0 at the next bar's start would have counted it.)
  assert.deepEqual(ev(sig(), [bar(0), bar(3)], { signals: [absorption(at(1, 30))], periodUs }), [false, false]);
  // Exactly 13:11:00.000000 = bar 0's end (exclusive) = bar 1's start: bar 1 only.
  assert.deepEqual(ev(sig(), [bar(0), bar(1)], { signals: [absorption(at(1))], periodUs }), [false, true]);
  // One microsecond earlier: bar 0 only.
  assert.deepEqual(ev(sig(), [bar(0), bar(1)], { signals: [absorption(at(1) - 1)], periodUs }), [true, false]);
  // Non-time bars: explicit ends (the next bar's start, i.e. when the bar was known complete).
  // Bar 0 ends at 13:10:40 (bar 1's first trade); a signal at 13:10:30 is bar 0's; bar 1 has no end yet → unknown.
  const tick = [bar(0), { ...bar(0, 50), start: at(0, 40) }];
  assert.deepEqual(ev(sig(), tick, { signals: [absorption(at(0, 30))], barEnds: [at(0, 40)] }), [true, null]);
  assert.deepEqual(ev(sig(), tick, { signals: [absorption(at(0, 45))], barEnds: [at(0, 40)] }), [false, null]);
});

test('signal availability: only what was known before the bar ended — publication time and size at that moment', () => {
  const periodUs = MIN, bars = [bar(0), bar(1)];
  // Happened at 13:10:50 but published at 13:11:00 (= bar 0's end): not known while bar 0 was open.
  assert.deepEqual(ev(sig(), bars, { signals: [absorption(at(0, 50), 50, { at: at(1), hist: [[at(1), 50]] })], periodUs }), [false, false]);
  // Published 1 µs before the end: counts for bar 0.
  assert.deepEqual(ev(sig(), bars, { signals: [absorption(at(0, 50), 50, { at: at(1) - 1, hist: [[at(1) - 1, 50]] })], periodUs }), [true, false]);
  // Size grew after the close: 20 at 13:10:30, 60 at 13:11:05. "≥ 50" is false for bar 0 (20 at its close);
  // "≥ 10" is true. (The old code used the final size, 60, and reported true.)
  const grew = [absorption(at(0, 30), 60, { hist: [[at(0, 30), 20], [at(1, 5), 60]] })];
  assert.deepEqual(ev(sig('absorption', 50), bars, { signals: grew, periodUs }), [false, false]);
  assert.deepEqual(ev(sig('absorption', 10), bars, { signals: grew, periodUs }), [true, false]);
  // A gap in the recorded size history (histGap) around the bar's end: the size there is unknown → null,
  // unless another signal in the bar meets the minimum → true.
  const gap = absorption(at(0, 5), 40, { hist: [[at(0, 5), 10], [at(1, 30), 40]], histGap: [at(0, 20), at(1, 30)] });
  assert.deepEqual(ev(sig('absorption', 30), [bar(0)], { signals: [gap], periodUs }), [null]);
  assert.deepEqual(ev(sig('absorption', 30), [bar(0)], { signals: [gap, absorption(at(0, 40), 35)], periodUs }), [true]);
});

test('signal engine: publication time and size history, same-time changes collapsed, bounded with a marked gap', () => {
  const e = new SignalEngine();
  e.now = 1000; const s = e.emit('absorption', 900, 10, 1, 1, {});
  assert.deepEqual([s.time, s.at, s.hist], [900, 1000, [[1000, 1]]]); // happened at 900, known at 1000
  e.now = 1000; e.resize(s, 5); e.resize(s, 7);
  assert.deepEqual(s.hist, [[1000, 1], [1000, 7]]); // two changes at 1000 → one entry with the later size
  e.resize(s, 7); assert.equal(s.hist.length, 2); // no change, no entry
  const t = e.emit('iceberg', 1000, 10, 1, 1, {});
  for (let k = 1; k <= 130; k++) { e.now = 1000 + k; e.resize(t, 1 + k); }
  // 131 entries made, 128 kept: the changes at 1001, 1002, 1003 were dropped → gap [1001, 1004].
  assert.equal(t.hist.length, 128); assert.deepEqual([t.hist[0], t.hist[1], t.hist.at(-1)], [[1000, 1], [1004, 5], [1130, 131]]);
  assert.deepEqual(t.histGap, [1001, 1004]);
  const size = end => evaluateRule(sig('iceberg', 3), [{ ...bar(0), start: 900 }], { signals: [t], barEnds: [end] }).values[0];
  // End 1001: the size before 1001 was 1 (exact) → "≥ 3" false. End 1003: inside the gap → unknown.
  // End 1005: last change before it is 1004 → 5 → true.
  assert.deepEqual([size(1001), size(1003), size(1005)], [false, null, true]);
});

test('pattern alert: a signal after the last print fires the bar at its close and the bar is never re-alerted later', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-causal-'));
  try {
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Absorption', rule: sig('absorption', 0) });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    const feed = (time, price) => m.apply(['T', 'CME:ESZ6', 'U', time, price, 1, 'B', '', '', '', time, 0, 0, 0]);
    feed(at(-1, 5), 6000); // a bar before arming
    await engine.upsert({ id: 'a1', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1);
    feed(at(0, 1), 6000); feed(at(0, 10), 6000.25);          // bar 13:10, last print 13:10:10
    m.signals.emit('absorption', at(0, 30), 24001, 1, 40, {}); // 13:10:30, after the last print
    m.apply(['BB', 'CME:ESZ6', 'B', 6000, 3, 1, 0, at(1, 1), 'U']); // a quote at 13:11:01: bar 13:10 is complete by the clock
    engine.evaluate(markets, 2);
    assert.deepEqual(fired.map(f => f.time), [at(0)]);
    feed(at(1, 5), 6000); feed(at(2, 5), 6000); engine.evaluate(markets, 3); engine.evaluate(markets, 4);
    assert.deepEqual(fired.map(f => f.time), [at(0)], 'bar 13:11 has no signal; bar 13:10 is not alerted again');
    await engine.idle(); // the alert log append runs in the background: finish it before the folder is removed
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('session VWAP: unknown after a traded bar without footprint until the session resets (pattern, chart and studies)', () => {
  const sessionOf = start => start < at(10) ? 1 : 2;
  const fp = rows => new Map(rows);
  // GPT's case: history bar with volume 10 and no footprint, then volume 1 at tick 20.
  // VWAP of that session is unknown from the first bar on (the 10 contracts have no price) → [null, null].
  const gptCase = [bar(0, 10, { volume: 10, fp: fp([]), history: true }), bar(1, 10, { volume: 1, fp: fp([[20, [0, 1, 0]]]) })];
  const w = vwap(gptCase, sessionOf, [1]);
  assert.deepEqual([w.mid, w.upper[0], w.lower[0]], [[null, null], [null, null], [null, null]]);
  // Known before the gap, unknown from it, known again in the next session.
  // Bar 0: 1 @ 10 and 1 @ 12 → VWAP 11, variance (100 + 144)/2 − 121 = 1, sd 1 → bands 12 / 10.
  // Bar 2 (session 2): 2 @ 30 → VWAP 30, sd 0.
  const seq = [bar(0, 10, { fp: fp([[10, [1, 0, 0]], [12, [0, 1, 0]]]) }), bar(1, 10, { volume: 3, fp: fp([]), history: true }), bar(2, 10, { fp: fp([[12, [0, 2, 0]]]) }), bar(10, 10, { fp: fp([[30, [1, 1, 0]]]) })];
  const v = vwap(seq, sessionOf, [1]);
  assert.deepEqual([v.mid, v.upper[0], v.lower[0]], [[11, null, null, 30], [12, null, null, 30], [10, null, null, 30]]);
  // An empty bar (no volume) is not a gap.
  assert.deepEqual(vwap([bar(0, 10, { fp: fp([[10, [1, 1, 0]]]) }), bar(1, 10, { volume: 0, fp: fp([]) })], sessionOf, []).mid, [10, 10]);
  // A partly profiled bar (some of its minutes had no profile) is a gap too.
  assert.deepEqual(vwap([bar(0, 10, { fpMissing: true, fp: fp([[10, [1, 0, 0]]]) })], sessionOf, []).mid, [null]);
  // The pattern study uses the same series: close (10) > VWAP is unknown on GPT's case, and false/true afterwards hold.
  assert.deepEqual(ev(R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'vwap', p: {}, off: 0 } }), gptCase, { sessionOf }), [null, null]);
  // The chart and the legacy scanner call the same function (no second VWAP implementation).
  assert.equal(studies.vwap, vwap); assert.equal(studies.cvd, cvd);
});

test('history bars: a period whose minutes are partly without a volume profile is marked, and VWAP is unknown there', () => {
  // Rows: ['BAR', id, key, type, startUs, endUs, o, h, l, c, volume, trades, buy, sell, vwap, settle, date, profile]
  const row = (m, vol, prof) => ['BAR', 1, 'CME:ESZ6', 'minute', at(m), at(m) + MIN - 1, 1, 1.25, 1, 1, vol, 1, vol, 0, 1, null, null, prof];
  const bars = historyBars([row(0, 2, [[1, 0, 2, 0]]), row(1, 3, null), row(2, 1, [[1.25, 0, 1, 0]]), row(3, 1, [[1, 0, 1, 0]])], 0.25, 120, 0);
  // 2-minute bars: [13:10–13:12) = minute 0 (profiled) + minute 1 (3 contracts, no profile); [13:12–13:14) fully profiled.
  assert.deepEqual(bars.map(b => [b.start, b.volume, b.fpMissing, [...b.fp.keys()]]), [[at(0), 5, true, [4]], [at(2), 2, false, [5, 4]]]);
  // VWAP: unknown from the partly profiled bar for the rest of the session.
  assert.deepEqual(vwap(bars, () => 1, []).mid, [null, null]);
  // Other footprint inputs are unknown on the partly profiled bar too (its point of control may be wrong): POC ≥ 0 → [null, true].
  assert.deepEqual(ev(R({ k: 'cmp', op: '>=', a: { k: 'field', f: 'poc' }, b: { k: 'num', v: 0 } }), bars, {}), [null, true]);
});

test('session CVD: unknown after a bar without aggressor sides until the session resets', () => {
  const sessionOf = start => start < at(10) ? 1 : 2;
  // Bar 0: +3 −1 → close 2. Bar 1 has no aggressor sides → unknown, and bar 2 too (same session).
  // Bar 3 (session 2): −2 → open 0, close −2.
  const bars = [bar(0, 10, { buy: 3, sell: 1, deltaMax: 2, deltaMin: 0 }), bar(1, 10, { buy: 0, sell: 0, noAggressor: true, history: true }), bar(2, 10, { buy: 1, sell: 0 }), bar(10, 10, { buy: 0, sell: 2, deltaMax: 0, deltaMin: -2 })];
  assert.deepEqual(cvd(bars, sessionOf).map(c => c && c.close), [2, null, null, -2]);
  assert.deepEqual(ev(R({ k: 'cmp', op: '<', a: { k: 'study', s: 'cvd', p: {}, off: 0 }, b: { k: 'num', v: 0 } }), bars, { sessionOf }), [false, null, null, true]);
});

test('frozen run: later edits to the rule, its references or the bar list never change the report, record or comparison', () => {
  // Bars (closes 10 11 12 11 13 14, bar 5 forming); rule: close > SMA(2) AND [saved rule "Up": close > 10].
  // SMA2 on complete bars: –, 10.5, 11.5, 11.5, 12 → close > SMA at 1, 2, 4; "up" true at 1–4 → true at 1, 2, 4.
  // Horizon 1: hits 1 (11 → 12, +1) and 2 (12 → 11, −1); bar 4's exit bar is not complete → 2 hits, total 0.
  const closes = [10, 11, 12, 11, 13, 14], bars = closes.map((c, i) => bar(i, 10, { open: c - 1, high: c + 1, low: c - 1, close: c, fp: new Map([[c, [1, 1, 0]]]) }));
  const saved = { up: { ...R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 10 } }), name: 'Up' } };
  const rule = R({ k: 'and', args: [{ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'sma', p: { length: 2 }, off: 0 } }, { k: 'rule', id: 'up' }] });
  const inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
  const list = bars.slice();
  const snap = freezeRun({ rule, resolveRule: id => saved[id] || null, ruleName: 'Above SMA', ruleId: 'r1', revision: 3, market: 'sim|CME:ESZ6', inst, spec: '1m', opts: { direction: 1, horizon: 1, minGap: 1, splitUs: null }, bars: list, ctx: { sessionOf: () => 1, periodUs: MIN }, historyDays: 5, now: Date.UTC(2026, 9, 11) });
  const before = snapshotReport(snap, 0).json;
  assert.deepEqual(before.hits.map(h => [h.time, h.ticks]), [[new Date(at(1) / 1000).toISOString(), 1], [new Date(at(2) / 1000).toISOString(), -1]]);
  assert.equal(before.rule.reads, 'close > SMA 2 AND [Up]');
  assert.deepEqual([before.coverage.firstBar, before.coverage.lastCompleteBar, before.coverage.historyDays], [new Date(at(0) / 1000).toISOString(), new Date(at(4) / 1000).toISOString(), 5]);
  // Edit everything the panel could change after Run: the rule, the referenced saved rule, the caller's bar list, the instrument.
  rule.expr.args[0].b.p.length = 4; saved.up.expr.b.v = 100; list.push(bar(6, 10, { close: 99 })); inst.tickSize = 1; inst.symbol = 'NQZ6';
  const after = snapshotReport(snap, 0).json;
  assert.deepEqual(after, before);
  // The record handed to the journal is the run as made; re-running its frozen definition reproduces its hits.
  const rec = snapshotRecord(snap);
  assert.deepEqual([rec.rule, rec.symbol, rec.hits.map(h => h.ticks)], [{ id: 'r1', name: 'Above SMA', revision: 3, reads: 'close > SMA 2 AND [Up]' }, 'ESZ6', [1, -1]]);
  const again = runRule(before.rule.definition, bars, { sessionOf: () => 1, periodUs: MIN, resolveRule: id => before.rule.references[id] }, { direction: 1, horizon: 1, minGap: 1 });
  assert.deepEqual(again.all.hits.map(h => h.ret), [1, -1]);
  // A comparison varies the frozen rule (SMA length 2 → 3: true at 2 and 4 → one hit, −1), not the edited one.
  const cmp = snapshotCompare(snap, ['expr', 'args', 0, 'b', 'p', 'length'], [2, 3]);
  assert.deepEqual(cmp.variants.map(x => x.run.all.hits.map(h => h.ret)), [[1, -1], [-1]]);
});
