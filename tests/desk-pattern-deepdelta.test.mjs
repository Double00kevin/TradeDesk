// Deep Delta as a Pattern Builder input, in historical runs, saved rules and server-side pattern alerts
// (PROJECT F15.03 / F15.04 / E01 / E12; node {k: 'dd'} in src/core/pattern.mjs). The rule input reuses
// the chart/DOM calculation (src/core/deepdelta.mjs) — no second formula. Expected values are worked by
// hand in the comments; one check compares every configuration with the shared calculation itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { TimeBarBuilder } from '../src/core/timebars.mjs';
import { deepDelta } from '../src/core/deepdelta.mjs';
import { evaluateRule, validateRule, describeNode, unitOf, paramTargets, withParam, tapeInputs, ddDefaultRanges, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine, normaliseRule } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { captureRun, finishRun, replayRewound, runRule } = await import('../src/desk/backtest.ts');
const S = 1e6, B0 = 600 * S, _ = null;
const R = (expr, trigger = 'every') => ({ version: PATTERN_VERSION, name: 'dd', trigger, expr });
const num = v => ({ k: 'num', v });
const close = { k: 'field', f: 'close', off: 0 };
const vwapStudy = { k: 'study', s: 'vwap', p: {}, off: 0 };
/** A Deep Delta input: settings p (default: the chart's 1–5, 5–20, 20+ volume ranges), range read, output. */
const dd = (range, out = 'delta', p = {}, off = 0) => ({ k: 'dd', p: { mode: 'ranges', input: 'volume', ranges: ddDefaultRanges(), ...p }, ...(range ? { range } : {}), out, off });
const classic = (input, out = 'delta') => ({ k: 'dd', p: { mode: 'classic', input }, out, off: 0 });
function tapeOf(rows) { const t = new Tape(4); for (const [time, tick, size, side, flags = 0] of rows) t.push(time, tick, size, side, flags); return t; }
const clientBars = tape => { const b = new BarBuilder({ kind: 'time', seconds: 60 }, 0); b.update(tape); return b.bars; };
const serverBars = tape => { const b = new TimeBarBuilder(60, 0); b.update(tape, 'r0'); return b.bars; };
/** The rule input's value at every bar, read through the rule engine: `node == expected` must be exactly true (unavailable: null). */
function expectValues(node, bars, ctx, expected, what) {
  const got = expected.map((v, i) => evaluateRule(R({ k: 'cmp', op: '==', a: node, b: num(v ?? 0) }), bars, ctx).values[i]);
  assert.deepEqual(got, expected.map(v => v === null ? null : true), what + ': ' + JSON.stringify(expected));
}

// Hand fixture (ticks; 60 s time bars from B0 = 600 s; a bar start of 0 would mean "not set" to the bar builder). Default ranges R1 [1, 5), R2 [5, 20), R3 [20, ∞).
//   Bar 0 (0–60 s): a 3 B @100 · b 30 B @101 · c 10 S @101 and d 15 S @100 at the same time (one sell order of 25)
//                   · e 22 with no aggressor side @102 · f 40 B @102 · g 50 S @101 (close 101)
//   Bar 1 (60–120 s): h 25 B @103 · i 120 B @103 · j 1 S @104 (close 104)
//   Bar 2 (120–180 s): k 100 B @100 · l 2 S @100 (close 100)
//   Bar 3 (180–240 s): m 200 B @104 (close 104)
const ROWS = [[B0 + 1 * S, 100, 3, 1], [B0 + 2 * S, 101, 30, 1], [B0 + 3 * S, 101, 10, -1], [B0 + 3 * S, 100, 15, -1], [B0 + 4 * S, 102, 22, 0], [B0 + 5 * S, 102, 40, 1], [B0 + 6 * S, 101, 50, -1],
  [B0 + 61 * S, 103, 25, 1], [B0 + 62 * S, 103, 120, 1], [B0 + 63 * S, 104, 1, -1],
  [B0 + 121 * S, 100, 100, 1], [B0 + 122 * S, 100, 2, -1],
  [B0 + 181 * S, 104, 200, 1]];
const ctxOf = tape => ({ tape, sessionOf: () => 0, exchange: 'CME', periodUs: 60 * S });

test('Deep Delta rule input, hand-worked: ranges and classic × volume / aggregated orders / trades, every output, on browser and server bars', () => {
  const tape = tapeOf(ROWS);
  for (const [bars, where] of [[clientBars(tape), 'browser bars'], [serverBars(tape), 'server bars']]) {
    const ctx = ctxOf(tape);
    // Volume, R3 [20, ∞): bar 0 b +30, e unknown 22, f +40, g −50 → delta 20, buy 70, sell 50, unknown 22; running 30, 70, 20 → high 70, low 0.
    // bar 1 h +25, i +120 → 145; bar 2 k +100 → 100; bar 3 m +200 → 200.
    expectValues(dd(3), bars, ctx, [20, 145, 100, 200], where + ' R3 delta');
    expectValues(dd(3, 'buy'), bars, ctx, [70, 145, 100, 200], where + ' R3 buy');
    expectValues(dd(3, 'sell'), bars, ctx, [50, 0, 0, 0], where + ' R3 sell');
    expectValues(dd(3, 'unknown'), bars, ctx, [22, 0, 0, 0], where + ' R3 unknown');
    expectValues(dd(3, 'max'), bars, ctx, [70, 145, 100, 200], where + ' R3 high');
    expectValues(dd(3, 'min'), bars, ctx, [0, 0, 0, 0], where + ' R3 low');
    // Volume, R2 [5, 20): bar 0 c −10, d −15 → −25 (low −25); nothing in bars 1–3 → 0. R1 [1, 5): bar 0 a +3; bar 1 j −1; bar 2 l −2.
    expectValues(dd(2), bars, ctx, [-25, 0, 0, 0], where + ' R2 delta');
    expectValues(dd(2, 'min'), bars, ctx, [-25, 0, 0, 0], where + ' R2 low');
    expectValues(dd(1), bars, ctx, [3, -1, -2, 0], where + ' R1 delta');
    // Aggregated orders: c + d are one sell order of 25, so it leaves R2 and joins R3. R3 bar 0: +30 −25 +40 −50 = −5;
    // running 30, 5, 45, −5 → high 45, low −5. R2 bar 0: nothing → 0 (volume gave −25).
    expectValues(dd(3, 'delta', { input: 'aggregate' }), bars, ctx, [-5, 145, 100, 200], where + ' R3 aggregate');
    expectValues(dd(3, 'max', { input: 'aggregate' }), bars, ctx, [45, 145, 100, 200], where + ' R3 aggregate high');
    expectValues(dd(3, 'min', { input: 'aggregate' }), bars, ctx, [-5, 0, 0, 0], where + ' R3 aggregate low');
    expectValues(dd(2, 'delta', { input: 'aggregate' }), bars, ctx, [0, 0, 0, 0], where + ' R2 aggregate');
    // Trades (a count, ±1 per print, the print's size decides): R3 bar 0 b +1, e unknown 1, f +1, g −1 → 1; buy 2, sell 1, unknown 1.
    expectValues(dd(3, 'delta', { input: 'trades' }), bars, ctx, [1, 2, 1, 1], where + ' R3 trades');
    expectValues(dd(3, 'buy', { input: 'trades' }), bars, ctx, [2, 2, 1, 1], where + ' R3 trades buy');
    expectValues(dd(3, 'unknown', { input: 'trades' }), bars, ctx, [1, 0, 0, 0], where + ' R3 trades unknown');
    // Classic volume: +3 +30 −10 −15 (22 unknown) +40 −50 = −2; running 3, 33, 23, 8, 48, −2 → high 48, low −2.
    // Bars 1–3: 25 + 120 − 1 = 144; 100 − 2 = 98; 200.
    expectValues(classic('volume'), bars, ctx, [-2, 144, 98, 200], where + ' classic');
    expectValues(classic('volume', 'max'), bars, ctx, [48, 145, 100, 200], where + ' classic high');
    expectValues(classic('volume', 'min'), bars, ctx, [-2, 0, 0, 0], where + ' classic low');
    expectValues(classic('volume', 'buy'), bars, ctx, [73, 145, 100, 200], where + ' classic buy');
    expectValues(classic('volume', 'sell'), bars, ctx, [75, 1, 2, 0], where + ' classic sell');
    // Classic trades: three buys, three sells, one unknown in bar 0 → 0; bar 1 2 − 1 = 1; bar 2 0; bar 3 1.
    expectValues(classic('trades'), bars, ctx, [0, 1, 0, 1], where + ' classic trades');
    // Bars ago: R3 delta one bar earlier.
    expectValues(dd(3, 'delta', {}, 1), bars, ctx, [null, 20, 145, 100], where + ' R3 one bar ago');
  }
});

test('the rule input is the chart/DOM calculation itself: every mode, unit, range and output equals deepDelta() on the same bars', () => {
  const tape = tapeOf(ROWS), bars = clientBars(tape), ctx = ctxOf(tape);
  const ranges = [{ enabled: true, min: 0, max: 12 }, { enabled: true, min: 10, max: 30 }, { enabled: false, min: 0, max: 0 }, { enabled: true, min: 25, max: 0 }];
  for (const mode of ['classic', 'ranges']) for (const input of ['volume', 'aggregate', 'trades']) {
    const ref = deepDelta(bars, tape, { mode, input, ranges });
    const picks = mode === 'classic' ? [[undefined, 0]] : ref.ranges.map((r, k) => [r.index + 1, k]);
    for (const [range, k] of picks) for (const out of ['delta', 'buy', 'sell', 'unknown', 'max', 'min']) {
      const node = { k: 'dd', p: mode === 'classic' ? { mode, input } : { mode, input, ranges }, ...(range ? { range } : {}), out, off: 0 };
      expectValues(node, bars, ctx, ref.series[k].map(x => x ? x[out] : null), [mode, input, range, out].join(' '));
    }
  }
});

test('thresholds and composition: "R3 delta > +100 AND close above session VWAP" on completed one-minute bars, worked by hand', () => {
  const tape = tapeOf(ROWS), bars = clientBars(tape), ctx = ctxOf(tape);
  // Session VWAP from the footprints (Σ tick × size / Σ size, all sides):
  //   bar 0 17214 / 170 = 101.26 (close 101: below) · bar 1 32253 / 316 = 102.07 (close 104: above)
  //   bar 2 42453 / 418 = 101.56 (close 100: below) · bar 3 63253 / 618 = 102.35 (close 104: above)
  const above = { k: 'cmp', op: '>', a: close, b: vwapStudy };
  assert.deepEqual(evaluateRule(R(above), bars, ctx).values, [false, true, false, true]);
  // R3 delta 20, 145, 100, 200: > 100 at bars 1 and 3 — exactly 100 (bar 2) is not above; ≥ 100 is.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: dd(3), b: num(100) }), bars, ctx).values, [false, true, false, true]);
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>=', a: dd(3), b: num(100) }), bars, ctx).values, [false, true, true, true]);
  const example = R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3), b: num(100) }, above] });
  assert.deepEqual(evaluateRule(example, bars, ctx).values, [false, true, false, true]);
  // A completed-bar run (bar 3 still forming, never evaluated), exit after one bar: a hit at bar 1 only (bar 2's exit, bar 3, is forming).
  const run = runRule(example, bars, ctx, { direction: 1, horizon: 1, minGap: 1 });
  assert.deepEqual([run.bars, run.all.hits.map(h => [h.index, h.entry, h.exit])], [3, [[1, 104, 100]]]);
  // A larger threshold on a negative value: R2 delta < −20 only at bar 0 (−25); edge trigger fires when it becomes true.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '<', a: dd(2), b: num(-20) }), bars, ctx).values, [true, false, false, false]);
});

test('overlapping size ranges are independent filters: an execution counts in each, never summed as disjoint categories', () => {
  const tape = tapeOf(ROWS), bars = clientBars(tape), ctx = ctxOf(tape);
  // R1 [10, 30) and R2 [20, ∞) overlap on 20–29. Bar 0: R1 c −10, d −15, e 22 unknown → −25 (unknown 22); R2 b +30, e 22 unknown, f +40, g −50 → 20 (unknown 22).
  // Bar 1: h (25) is in both: R1 +25, R2 25 + 120 = +145. The bar's buy volume is 145, not 170.
  const over = { mode: 'ranges', input: 'volume', ranges: [{ enabled: true, min: 10, max: 30 }, { enabled: true, min: 20, max: 0 }] };
  expectValues(dd(1, 'delta', over), bars, ctx, [-25, 25, 0, 0], 'overlap R1');
  expectValues(dd(2, 'delta', over), bars, ctx, [20, 145, 100, 200], 'overlap R2');
  expectValues(dd(1, 'unknown', over), bars, ctx, [22, 0, 0, 0], 'overlap R1 unknown');
  expectValues(dd(2, 'unknown', over), bars, ctx, [22, 0, 0, 0], 'overlap R2 unknown');
  expectValues(classic('volume', 'buy'), bars, ctx, [73, 145, 100, 200], 'classic buy (each execution once)');
  // Adding overlapping ranges would count h twice: refused with the overlap named. Classic overlaps every range.
  const sum = (a, b) => R({ k: 'cmp', op: '>', a: { k: 'math', op: '+', a, b }, b: num(0) });
  assert.match(validateRule(sum(dd(1, 'delta', over), dd(2, 'delta', over))).errors.map(e => e.path + ' ' + e.message).join(), /\$\.expr\.a these Deep Delta size ranges overlap \(sizes 20–30 are in both\)/);
  assert.match(validateRule(sum(classic('volume'), dd(3))).errors.map(e => e.message).join(), /overlap \(sizes 20\+ are in both\)/);
  // Disjoint ranges may be added: R2 [5, 20) + R3 [20, ∞) at bar 0 = −25 + 20 = −5 = classic −2 minus R1 +3.
  assert.equal(validateRule(sum(dd(2), dd(3))).ok, true);
  expectValues({ k: 'math', op: '+', a: dd(2), b: dd(3) }, bars, ctx, [-5, 145, 100, 200], 'R2 + R3');
  // Different execution units are different quantities: not checked as an overlap (a count is not contracts).
  assert.equal(validateRule(sum(dd(3), dd(3, 'delta', { input: 'trades' }))).ok, true);
});

test('GPT review regressions: the direct-sum guard allows disjoint sides and different bars, refuses only sums counting the same executions', () => {
  // GPT's four-print fixture (runtime/gpt-review-deepdelta-20261014/probes.mjs): bar 0 30 B, 20 S; bar 1 40 B, 10 S (all @100/101).
  const tape = tapeOf([[601 * S, 100, 30, 1], [602 * S, 100, 20, -1], [661 * S, 101, 40, 1], [662 * S, 101, 10, -1]]), bars = serverBars(tape), ctx = ctxOf(tape);
  const c = (out, off = 0) => ({ k: 'dd', p: { mode: 'classic', input: 'volume' }, out, off });
  const plus = (a, b) => ({ k: 'math', op: '+', a, b });
  const eq = (x, v) => R({ k: 'cmp', op: '==', a: x, b: num(v) });
  // Classic delta: bar 0 30 − 20 = 10, bar 1 40 − 10 = 30.
  assert.deepEqual(evaluateRule(eq(c('delta'), 10), bars, ctx).values, [true, false]);
  // buy + sell: disjoint sides, each execution once → 30 + 20 = 50 and 40 + 10 = 50 (the bars' volume).
  const bs = eq(plus(c('buy'), c('sell')), 50);
  assert.deepEqual([validateRule(JSON.parse(JSON.stringify(bs))).ok, evaluateRule(bs, bars, ctx).values], [true, [true, true]]);
  // Delta now + delta one bar ago: different bars → bar 1 30 + 10 = 40; bar 0 has no bar before it (unavailable).
  const two = eq(plus(c('delta', 0), c('delta', 1)), 40);
  assert.deepEqual([validateRule(JSON.parse(JSON.stringify(two))).ok, evaluateRule(two, bars, ctx).values], [true, [null, true]]);
  // Unknown side is apart from buy/sell/delta: delta + unknown is allowed (bar 0: 10 + 0).
  assert.equal(validateRule(eq(plus(c('delta'), c('unknown')), 10)).ok, true);
  // Still refused — the same executions twice on the same bar: delta + buy, buy + buy, sell + delta, unknown + unknown.
  for (const [a, b] of [[c('delta'), c('buy')], [c('buy'), c('buy')], [c('sell'), c('delta')], [c('unknown'), c('unknown')], [c('delta', 2), c('buy', 2)]])
    assert.match(validateRule(eq(plus(a, b), 0)).errors.map(e => e.message).join(), /overlap \(sizes 0\+ are in both\): adding them would count those executions twice/, a.out + ' + ' + b.out);
  // Overlapping ranges on different sides or different bars are allowed; on the same side and bar refused.
  const over = { mode: 'ranges', input: 'volume', ranges: [{ enabled: true, min: 10, max: 30 }, { enabled: true, min: 20, max: 0 }] };
  assert.equal(validateRule(eq(plus(dd(1, 'buy', over), dd(2, 'sell', over)), 0)).ok, true);
  assert.equal(validateRule(eq(plus(dd(1, 'delta', over, 1), dd(2, 'delta', over, 0)), 0)).ok, true);
  assert.equal(validateRule(eq(plus(dd(1, 'buy', over), dd(2, 'delta', over)), 0)).ok, false);
  // Running high/low are not counts: not checked (an ordinary sum of two extremes).
  assert.equal(validateRule(eq(plus(c('max'), c('max')), 0)).ok, true);
  // The guard's documented limit: only a direct sum is checked; a nested one is not analysed (no general algebra).
  assert.equal(validateRule(eq(plus(plus(c('delta'), num(0)), c('buy')), 0)).ok, true);
});

test('GPT review regressions: unsupported Deep Delta mode/output names — inherited names included — are refused by the validator and the saved-rule store', async () => {
  const bad = (p, out) => JSON.parse(JSON.stringify(R({ k: 'cmp', op: '!=', a: { k: 'dd', p: { mode: 'classic', input: 'volume', ...p }, out, off: 0 }, b: num(0) })));
  const cases = [[{}, 'constructor', '$.expr.a.out output must be one of delta, buy, sell, unknown, max, min'], [{}, '__proto__', '$.expr.a.out output must be one of delta, buy, sell, unknown, max, min'],
    [{}, 'toString', '$.expr.a.out output must be one of delta, buy, sell, unknown, max, min'], [{}, 'hasOwnProperty', '$.expr.a.out output must be one of delta, buy, sell, unknown, max, min'],
    [{ mode: '__proto__' }, 'delta', '$.expr.a.p.mode mode must be classic or ranges'], [{ mode: 'constructor' }, 'delta', '$.expr.a.p.mode mode must be classic or ranges'],
    [{ input: 'constructor' }, 'delta', '$.expr.a.p.input execution unit must be one of volume, aggregate, trades'], [{}, 7, '$.expr.a.out output must be one of delta, buy, sell, unknown, max, min']];
  for (const [p, out, message] of cases) {
    const v = validateRule(bad(p, out));
    assert.deepEqual(v.errors.map(e => e.path + ' ' + e.message), [message], JSON.stringify([p, out]));
    assert.throws(() => evaluateRule(bad(p, out), [], {}), /Invalid rule/); // never evaluated (no false matches)
  }
  // The saved-rule boundary: refused, nothing written; a stored file holding such a rule loads marked invalid (alerts skip invalid rules).
  const runtime = await mkdtemp(join(tmpdir(), 'td-dd-enum-'));
  try {
    const store = new PatternStore(runtime); await store.load();
    const good = await store.save({ name: 'Classic delta', rule: R({ k: 'cmp', op: '>', a: classic('volume'), b: num(0) }) });
    for (const [p, out] of cases) await assert.rejects(store.save({ name: 'Bad', rule: bad(p, out) }), /Rule not saved: \$\.expr\.a\.(out|p\.mode|p\.input) /);
    const path = join(runtime, 'desk', 'patterns.json'), doc = JSON.parse(await readFile(path, 'utf8'));
    assert.equal(doc.rules.length, 1);
    doc.rules[0].rule.expr.a.out = '__proto__';
    const { writeFile } = await import('node:fs/promises'); await writeFile(path, JSON.stringify(doc));
    const again = new PatternStore(runtime); await again.load();
    assert.match(again.get(good.id).invalid, /\$\.expr\.a\.out output must be one of/);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('unknown side and missing data: unknown stays apart; no trade detail is unavailable (never zero, never a false match)', () => {
  // History minute bars (no trade-by-trade rows): H0 volume 10, buy 6, sell 3 (1 unknown); H1 without aggressor sides.
  const row = (m, p, buy, sell) => ['BAR', 1, 'CME:ESZ6', 'minute', B0 + m * 60 * S, B0 + (m + 1) * 60 * S, p, p, p, p, 10, 4, buy, sell, null, null, '', [[p, 1, Math.max(buy, 0), Math.max(sell, 0)]]];
  const hist = historyBars([row(-2, 25, 6, 3), row(-1, 25.25, -1, -1)], 0.25, 60, 0);
  const tape = tapeOf(ROWS), live = clientBars(tape), bars = [...hist, ...live], ctx = ctxOf(tape);
  // Ranges need each execution's size: unavailable on both history bars. Classic volume uses the source's buy/sell: H0 6 − 3 = 3, unknown 1,
  // no running high/low; H1 has no sides: unavailable.
  expectValues(dd(3), bars, ctx, [null, null, 20, 145, 100, 200], 'R3 with history');
  expectValues(classic('volume'), bars, ctx, [3, null, -2, 144, 98, 200], 'classic volume with history');
  expectValues(classic('volume', 'unknown'), bars, ctx, [1, null, 22, 0, 0, 0], 'classic unknown with history');
  expectValues(classic('volume', 'max'), bars, ctx, [null, null, 48, 145, 100, 200], 'classic high with history');
  expectValues(classic('trades'), bars, ctx, [null, null, 0, 1, 0, 1], 'classic trades with history');
  // An unavailable value never matches — not "> x", not "< x", not NOT(...): no invented zero.
  for (const expr of [{ k: 'cmp', op: '>', a: dd(3), b: num(-1e9) }, { k: 'cmp', op: '<', a: dd(3), b: num(1e9) }, { k: 'not', a: { k: 'cmp', op: '>', a: dd(3), b: num(0) } }])
    assert.deepEqual(evaluateRule(R(expr), bars, ctx).values.slice(0, 2), [null, null]);
  // Three-valued AND/OR: false AND unknown = false; true OR unknown = true.
  assert.deepEqual(evaluateRule(R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3), b: num(0) }, { k: 'cmp', op: '<', a: close, b: num(0) }] }), bars, ctx).values.slice(0, 2), [false, false]);
  // No tape given: unavailable everywhere, never zero.
  expectValues(dd(3), live, { sessionOf: () => 0 }, [null, null, null, null], 'no tape');
  // A bar whose tape rows are not in the tape given (a shorter copy) is unavailable.
  const short = tapeOf(ROWS.slice(0, 10)); // rows a–j: bar 2 and 3 rows missing
  expectValues(dd(3), live, ctxOf(short), [20, 145, null, null], 'shorter tape');
  // Unknown side: in "unknown" only (bar 0: 22 contracts), never in delta, buy or sell (R3 delta 20 = 70 − 50).
  // In a run, history bars without detail and bars with unknown-side executions are flagged.
  const run = runRule(R({ k: 'cmp', op: '>', a: dd(3), b: num(100) }), bars, ctx, { direction: 1, horizon: 1, minGap: 1 });
  assert.ok(run.flags.some(f => /^2 bar\(s\) have no trade-by-trade detail for a Deep Delta input .* unavailable there, not zero\./.test(f)), run.flags.join(' | '));
  assert.ok(run.flags.some(f => /^1 bar\(s\) hold executions of unknown aggressor side in a Deep Delta input: they are counted in its "unknown side" output, never in its delta, buy or sell\./.test(f)), run.flags.join(' | '));
  assert.ok(!run.flags.some(f => /VWAP/.test(f)), 'no VWAP wording for a rule without VWAP');
  assert.equal(run.unavailable, 2);
  const noTape = runRule(R({ k: 'cmp', op: '>', a: dd(3), b: num(100) }), live, { sessionOf: () => 0 }, { direction: 1, horizon: 1, minGap: 1 });
  assert.ok(noTape.flags.some(f => /^This run has no trade tape: Deep Delta inputs are unavailable on every bar \(not zero\)\./.test(f)) && noTape.all.count === 0, noTape.flags.join(' | '));
  assert.deepEqual(tapeInputs(R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3), b: num(1) }, { k: 'cmp', op: '>', a: close, b: vwapStudy }] })), { tapeStudy: false, deepDelta: true });
});

test('corrections, and immutable runs: values use the corrections known; a frozen run never changes with later trades, corrections, edits or another instrument', () => {
  const tape = tapeOf(ROWS), bars = clientBars(tape);
  // A cancelled print counts for nothing; a corrected print counts at its corrected values.
  const fixed = tapeOf(ROWS); fixed.amend(1, 101, 0, 1, FLAG.CANCELLED); fixed.amend(8, 103, 60, 1, FLAG.CORRECTED); // b cancelled; i 120 → 60
  const fb = clientBars(fixed);
  // R3 bar 0 without b: e unknown, f +40, g −50 → −10; bar 1 h +25, i +60 → 85.
  expectValues(dd(3), fb, ctxOf(fixed), [-10, 85, 100, 200], 'after cancel and correction');
  // A run frozen before those corrections.
  const inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
  const rule = R({ k: 'cmp', op: '>', a: dd(3), b: num(100) });
  const req = captureRun({ rule, resolveRule: () => null, ruleName: 'dd', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst, spec: '1m',
    opts: { direction: 1, horizon: 1, minGap: 1, splitUs: null }, ctx: { sessionOf: () => 0, periodUs: 60 * S, tape, exchange: 'CME' }, historyDays: 0, replayAt: { lines: 13, clockUs: B0 + 182 * S } });
  assert.notEqual(req.ctx.tape, tape, 'the run reads its own copy of the tape (Deep Delta reads the tape)');
  const snap = finishRun(req, bars, 0);
  assert.deepEqual(snap.run.all.hits.map(h => h.index), [1]); // bar 1 (145 > 100); bar 2 = 100; bar 3 forming
  // Afterwards: the live tape is corrected in place and grows; the rule object and its ranges are edited; another instrument is run.
  tape.amend(8, 103, 60, 1, FLAG.CORRECTED); tape.push(B0 + 241 * S, 90, 500, -1, 0);
  rule.expr.a.p.ranges[2].min = 200; rule.expr.b.v = 0;
  captureRun({ ...req, rule: R({ k: 'cmp', op: '>', a: dd(1), b: num(0) }), market: 'sim|CME:NQZ6', inst: { ...inst, symbol: 'NQZ6' }, ctx: { sessionOf: () => 0, periodUs: 60 * S, tape: tapeOf([]), exchange: 'CME' } });
  assert.deepEqual([snap.market, snap.inst.symbol, snap.rule.expr.a.p.ranges[2].min, snap.rule.expr.b.v, snap.ctx.tape.length, snap.ctx.tape.size[8]], ['sim|CME:ESZ6', 'ESZ6', 20, 100, 13, 120]);
  assert.deepEqual(finishRun(req, bars.map(b => b), 0).run.all.hits.map(h => h.index), [1], 're-running the captured request gives the same result');
  // A new run now sees the corrected tape (bar 1: 25 + 60 = 85, no longer > 100).
  const now = captureRun({ ...req, rule: R({ k: 'cmp', op: '>', a: dd(3), b: num(100) }), ctx: { sessionOf: () => 0, periodUs: 60 * S, tape, exchange: 'CME' } });
  assert.deepEqual(finishRun(now, clientBars(tape), 0).run.all.hits.map(h => h.index), []);
  // Replay availability: moving the replay back before the run's position invalidates it; forward does not.
  assert.deepEqual([replayRewound(snap, { lines: 12, clockUs: B0 + 181 * S }), replayRewound(snap, { lines: 14, clockUs: B0 + 190 * S })], [true, false]);
});

test('no future data: a bar\'s value uses its own rows only — prefixes give the same values, later rows and the forming bar change nothing', () => {
  const tape = tapeOf(ROWS), bars = serverBars(tape), ctx = ctxOf(tape);
  const rule = R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3, 'delta', { input: 'aggregate' }), b: num(-10) }, { k: 'cmp', op: '<', a: dd(2, 'min'), b: num(1) }] });
  const full = evaluateRule(rule, bars, ctx).values;
  for (let n = 1; n <= bars.length; n++) {
    const rows = ROWS.filter(r => r[0] < B0 + n * 60 * S), t = tapeOf(rows);
    assert.deepEqual(evaluateRule(rule, serverBars(t), ctxOf(t)).values, full.slice(0, n), 'prefix of ' + n + ' bars');
    assert.deepEqual(evaluateRule(rule, bars.slice(0, n), ctx).values, full.slice(0, n), 'first ' + n + ' bars with the whole tape');
  }
});

test('units, wording, comparison targets and validation (the "Order" unit is blocked; off ranges and bad bounds refused with paths)', () => {
  assert.deepEqual([unitOf(dd(3)), unitOf(dd(3, 'delta', { input: 'aggregate' })), unitOf(dd(3, 'unknown', { input: 'trades' })), unitOf(classic('trades', 'max'))], ['volume', 'volume', 'count', 'count']);
  // A study of Deep Delta keeps its unit (an SMA of counts is a count); a price-input study refuses it.
  assert.equal(unitOf({ k: 'study', s: 'sma', p: { length: 3, src: 'close' }, off: 0 }), 'level');
  assert.equal(describeNode(dd(3)), 'Deep Delta range 3 (sizes 20+) net delta (volume, contracts)');
  assert.equal(describeNode(dd(2, 'unknown', { input: 'trades' }, 2)), 'Deep Delta range 2 (sizes 5–20) unknown side (not in delta) (trades, counted) 2 bars ago');
  assert.equal(describeNode(classic('aggregate', 'min')), 'Deep Delta classic lowest running delta in bar (aggregated orders, contracts)');
  assert.equal(describeNode(R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3), b: num(100) }, { k: 'cmp', op: '>', a: close, b: vwapStudy }] }).expr), 'Deep Delta range 3 (sizes 20+) net delta (volume, contracts) > 100 AND close > Session VWAP (± σ band)');
  // Comparison targets: the threshold and the read range's bounds.
  const rule = R({ k: 'cmp', op: '>', a: dd(3), b: num(100) });
  assert.deepEqual(paramTargets(rule).map(t => [t.path.join('.'), t.value]), [['expr.a.p.ranges.2.min', 20], ['expr.a.p.ranges.2.max', 0], ['expr.b.v', 100]]);
  assert.equal(withParam(rule, ['expr', 'a', 'p', 'ranges', 2, 'min'], 50).expr.a.p.ranges[2].min, 50);
  assert.equal(rule.expr.a.p.ranges[2].min, 20, 'withParam leaves the rule unchanged');
  const v = validateRule(rule); assert.deepEqual([v.ok, [...v.needs], v.warmup], [true, ['tape'], 0]);
  const errs = node => validateRule(R({ k: 'cmp', op: '>', a: node, b: num(0) })).errors.map(e => e.path + ' ' + e.message);
  assert.deepEqual(errs(dd(3, 'delta', { input: 'order' })), ['$.expr.a.p.input the "Order" execution unit has no specification and is not available (blocked)']);
  assert.deepEqual(errs(dd(4)), ['$.expr.a.range size range 4 is off: turn it on or choose another']);
  assert.deepEqual(errs(dd(undefined)), ['$.expr.a.range choose a size range 1–4']);
  assert.deepEqual(errs(dd(3, 'total')), ['$.expr.a.out output must be one of delta, buy, sell, unknown, max, min']);
  assert.deepEqual(errs(dd(2, 'delta', { ranges: [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 20, max: 10 }] })), ['$.expr.a.p.ranges[1].max maximum size must be above the minimum (0 = no maximum)']);
  assert.deepEqual(errs(dd(1, 'delta', { ranges: [{ enabled: true, min: -1, max: 5, color: 'red' }] })), ['$.expr.a.p.ranges[0].color unknown setting color', '$.expr.a.p.ranges[0].min min size must be a number 0–10000000']);
  assert.deepEqual(errs(dd(1, 'delta', { ranges: [1, 2, 3, 4, 5] })), ['$.expr.a.p.ranges needs 1 to 4 size ranges']);
  assert.deepEqual(errs({ ...classic('volume'), range: 2 }), ['$.expr.a.range classic mode has one series (no size range)']);
  assert.deepEqual(errs({ ...dd(3), p: { ...dd(3).p, threshold: 5 } }), ['$.expr.a.p.threshold unknown setting threshold']);
  assert.deepEqual(errs({ ...dd(3), mode: 'x' }), ['$.expr.a.mode unknown part mode']);
  // Deep Delta is a number, not a condition.
  assert.deepEqual(validateRule(R(dd(3))).errors.map(e => e.message), ['a rule must be a condition (true/false)']);
});

test('saved rules: Deep Delta settings round-trip through the saved-rule file exactly; invalid settings are refused and nothing is written', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-dd-rules-'));
  try {
    const over = { mode: 'ranges', input: 'aggregate', ranges: [{ enabled: true, min: 10, max: 30 }, { enabled: true, min: 20, max: 0 }, { enabled: false, min: 0, max: 0 }, { enabled: true, min: 0, max: 3 }] };
    const rule = R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(2, 'max', over, 1), b: num(100) }, { k: 'cmp', op: '>', a: close, b: vwapStudy }, { k: 'cmp', op: '<=', a: classic('trades', 'unknown'), b: num(0) }] }, 'edge');
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Large buyers above VWAP', rule }, 1000);
    const again = new PatternStore(runtime); await again.load();
    const back = again.get(saved.id);
    assert.deepEqual(back.rule, { version: PATTERN_VERSION, name: 'Large buyers above VWAP', trigger: 'edge', expr: rule.expr });
    assert.equal(back.invalid, undefined);
    assert.deepEqual(JSON.parse(await readFile(join(runtime, 'desk', 'patterns.json'), 'utf8')).rules[0].rule.expr.args[0].a, dd(2, 'max', over, 1));
    // A change of one range bound is a new revision with the earlier one kept.
    const edited = structuredClone(rule); edited.expr.args[0].a.p.ranges[1].min = 25;
    const r2 = await again.save({ id: saved.id, name: 'Large buyers above VWAP', rule: edited }, 2000);
    assert.deepEqual([r2.revision, r2.history[0].expr.args[0].a.p.ranges[1].min, r2.rule.expr.args[0].a.p.ranges[1].min], [2, 20, 25]);
    const before = await readFile(join(runtime, 'desk', 'patterns.json'), 'utf8');
    await assert.rejects(again.save({ name: 'Order unit', rule: R({ k: 'cmp', op: '>', a: dd(3, 'delta', { input: 'order' }), b: num(1) }) }), /Rule not saved: \$\.expr\.a\.p\.input the "Order" execution unit has no specification/);
    await assert.rejects(again.save({ name: 'Off range', rule: R({ k: 'cmp', op: '>', a: dd(4), b: num(1) }) }), /size range 4 is off/);
    assert.equal(await readFile(join(runtime, 'desk', 'patterns.json'), 'utf8'), before);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('server pattern alert on "R3 delta > +100 AND close above session VWAP": completed bars after arming only, each once; cooldown; a later correction never fires; replays refused', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-dd-alert-'));
  try {
    const MIN = 60e6, T = Date.UTC(2026, 9, 6, 15) * 1000; // 15:00 UTC, one CME session
    let id = 0;
    const feed = (m, k, s, price, size, side) => m.apply(['T', 'CME:ESZ6', 'U', T + k * MIN + s * S, price, size, side, '', '', '', T + k * MIN + s * S, 0, 0, 0, 't' + ++id]);
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Large buyers above VWAP', rule: R({ k: 'and', args: [{ k: 'cmp', op: '>', a: dd(3), b: num(100) }, { k: 'cmp', op: '>', a: close, b: vwapStudy }] }) });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    // In ticks (0.25): minute 0 150 B @6000 (24000) — before the alert exists: never alerted.
    feed(m, 0, 1, 6000, 150, 'B');
    feed(m, 1, 1, 6000, 30, 'S'); feed(m, 1, 30, 6001, 5, 'B'); // minute 1: R3 −30; close 24004
    await engine.upsert({ id: 'd1', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    await engine.upsert({ id: 'd2', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 3600 });
    engine.evaluate(markets, 1); // armed at 15:01:30: minute 0 is in the past, minute 1 is forming
    // Minute 2: 120 B @6002 (24008), 1 S @6002.50 (24010). R3 +120 > 100; VWAP (3,600,000 + 720,000 + 120,020 + 2,880,960 + 24,010) / 306 = 24003.24 < close 24010 → match.
    feed(m, 2, 1, 6002, 120, 'B'); feed(m, 2, 2, 6002.5, 1, 'S'); engine.evaluate(markets, 2);
    assert.equal(fired.length, 0, 'minute 2 is still forming');
    // Minute 3: 101 B @5999 (23996): R3 +101 > 100, but VWAP 9,768,586 / 407 = 24001.44 > close 23996 → no match.
    feed(m, 3, 1, 5999, 101, 'B'); engine.evaluate(markets, 3);
    assert.deepEqual(fired.map(e => [e.rule, (e.time - T) / MIN]), [['d1', 2], ['d2', 2]]);
    // Minute 4: 100 B @6005 (24020): R3 exactly 100, not above → no match. Minute 5: 200 B and 30 with no side @6005: R3 delta +200 (unknown 30 apart) → match.
    feed(m, 4, 1, 6005, 100, 'B'); engine.evaluate(markets, 4);
    const before = fired.length;
    // A correction raising minute 4's print to 150 after minute 4 was judged never fires it afterwards.
    feed(m, 5, 1, 6005, 200, 'B'); engine.evaluate(markets, 5);
    m.apply(['TR', 'CME:ESZ6', 'U', T + 5 * MIN + 2 * S, 't7', 6005, 150, 'B', 'correction', T + 5 * MIN + 2 * S]);
    assert.equal(m.tape.size[6], 150); // t7, minute 4's print, now 150: R3 150 > 100 and close 24020 above VWAP — a match in hindsight
    feed(m, 5, 3, 6005, 30, ''); engine.evaluate(markets, 6);
    assert.equal(fired.length, before, 'minute 4 judged without a match: the later correction does not fire it; minute 5 forming');
    feed(m, 6, 1, 6005, 1, 'B'); engine.evaluate(markets, 7); // minute 5 completes; minute 6 forming
    // d1 (no cooldown): minutes 2 and 5. d2 (cooldown 3600 s from its first alert): minute 5 completed during the cooldown — seen, not alerted.
    assert.deepEqual(fired.map(e => [e.rule, (e.time - T) / MIN]), [['d1', 2], ['d2', 2], ['d1', 5]]);
    assert.match(fired[0].message, /^ESZ6 pattern "Large buyers above VWAP" \(rev 1\) on the 60s bar 15:02:00 UTC, close 6002\.50$/);
    // An independent scan of the server tape for the fired bars: Σ ±size of prints ≥ 20 (known side) per minute.
    const t = m.tape, scan = k => { let d = 0; for (let i = 0; i < t.length; i++) if (t.time[i] >= T + k * MIN && t.time[i] < T + (k + 1) * MIN && t.size[i] >= 20 && !(t.flags[i] & FLAG.CANCELLED)) d += t.side[i] * t.size[i]; return d; };
    assert.deepEqual([2, 3, 4, 5].map(scan), [120, 101, 150, 200]); // minute 4 now reads 150 (corrected) — but it was judged at 100
    // Replays never carry alerts.
    assert.throws(() => normaliseRule({ market: 'replay-1|CME:ESZ6', kind: 'pattern', params: { ruleId: saved.id, seconds: 60 } }), /live or simulated instrument/);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
