// Pattern Builder (G1-S4): rule validation, evaluation with hand-worked values, three-valued
// logic for unavailable inputs, causality (no repainting), server/browser bar parity, and the
// earlier fixed condition list migrating to rules with identical results.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { validateRule, evaluateRule, ruleHits, migrateConditions, describeNode, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { TimeBarBuilder } from '../src/core/timebars.mjs';
import { sessionStart } from '../src/core/session.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { Market } from '../server/desk/market.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { scan, runRule } = await import('../src/desk/backtest.ts');

const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
const num = v => ({ k: 'num', v }), F = (f, off = 0) => ({ k: 'field', f, off }), S = (s, p = {}, off = 0) => ({ k: 'study', s, p, off });
const cmp = (op, a, b) => ({ k: 'cmp', op, a, b });
/** A hand-built bar (prices in ticks); one footprint row per side at the close unless given. */
function bar(start, o, h, l, c, buy = 1, sell = 1, extra = {}) {
  return { start, end: start + 59e6, open: o, high: h, low: l, close: c, volume: buy + sell, buy, sell, trades: 2, deltaMax: Math.max(buy - sell, 0), deltaMin: Math.min(buy - sell, 0), fp: new Map([[c, [sell, buy, 0]]]), history: false, noAggressor: false, ...extra };
}
const M = 60e6, T0 = Date.UTC(2026, 9, 6, 14) * 1000;
const closes = [10, 11, 12, 11, 13, 14];
const bars6 = closes.map((c, i) => bar(T0 + i * M, c - 1, c + 1, c - 1, c));

test('validation: types, unknown inputs, limits, versions and rule cycles are refused with the path', () => {
  const ok = validateRule(R({ k: 'and', args: [cmp('>', F('close'), S('ema', { length: 20 })), { k: 'flow', f: 'stackedBuy', p: { rows: 3 }, off: 0 }] }));
  assert.equal(ok.ok, true); assert.equal(ok.type, 'bool'); assert.equal(ok.warmup, 19); assert.deepEqual([...ok.needs], ['footprint']);
  const bad = (rule, re, resolve) => { const v = validateRule(rule, resolve); assert.equal(v.ok, false, JSON.stringify(rule)); assert.match(v.errors.map(e => e.path + ' ' + e.message).join(' | '), re); };
  bad(R(cmp('>', F('closee'), num(1))), /\$\.expr\.a\.f unknown bar value closee/);
  bad(R(cmp('>', { k: 'flow', f: 'unfinishedHigh' }, num(1))), /\$\.expr\.a needs a number/);
  bad(R({ k: 'and', args: [num(1)] }), /args\[0\] needs a condition/);
  bad(R(F('close')), /a rule must be a condition/);
  for (const off of [-1, 501, 1.5]) bad(R(cmp('>', F('close', off), num(1))), /bars ago must be a whole number 0–500/);
  bad(R(cmp('>', S('ema', { length: 0 }), num(1))), /length must be a number 1–1000/);
  bad(R(cmp('>', S('ema', { length: 2.5 }), num(1))), /length must be a whole number/);
  bad(R(cmp('>', S('ema', { lenght: 3 }), num(1))), /unknown setting lenght/);
  bad(R(cmp('>', S('ema', { src: 'nope' }), num(1))), /unknown source nope/);
  bad({ ...R(cmp('>', F('close'), num(1))), version: 2 }, /unsupported rule version 2/);
  bad({ ...R(cmp('>', F('close'), num(1))), trigger: 'sometimes' }, /trigger must be every or edge/);
  bad(R({ k: 'flow', f: 'signal', p: { kind: 'whale' } }), /signal kind must be one of any, iceberg, sweep, absorption/);
  bad(R({ k: 'and', args: [] }), /needs at least one condition/);
  bad(R(cmp('>', { k: 'math', op: 'abs', a: F('delta'), b: num(1) }, num(1))), /abs takes one value/);
  bad(R({ k: 'xor', args: [] }), /unknown rule part xor/);
  // Cycles through saved rules, self-reference, unknown rule.
  const rules = { a: { id: 'a', ...R({ k: 'rule', id: 'b' }) }, b: { id: 'b', ...R({ k: 'rule', id: 'a' }) } };
  bad(rules.a, /cycle through a/, id => rules[id]);
  bad({ id: 's', ...R({ k: 'rule', id: 's' }) }, /refers to itself/, () => null);
  bad(R({ k: 'rule', id: 'zz' }), /unknown rule zz/);
  // Size and depth limits.
  bad(R({ k: 'and', args: Array.from({ length: 200 }, () => cmp('>', F('close'), num(1))) }), /rule too large/);
  let deep = cmp('>', F('close'), num(1)); for (let i = 0; i < 30; i++) deep = { k: 'not', a: deep };
  bad(R(deep), /nested too deeply/);
});

test('evaluation, hand-worked: SMA warm-up, comparison, cross, offsets, edge trigger and gap', () => {
  // closes 10 11 12 11 13 14 → SMA(3): –, –, 11, 11.333, 12, 12.667
  const above = R(cmp('>', F('close'), S('sma', { length: 3 })));
  assert.deepEqual(evaluateRule(above, bars6).values, [null, null, true, false, true, true]);
  assert.equal(evaluateRule(above, bars6).warmup, 2);
  const cross = R({ k: 'cross', dir: 'above', a: F('close'), b: S('sma', { length: 3 }) });
  assert.deepEqual(evaluateRule(cross, bars6).values, [null, null, null, false, true, false]); // warm-up 3 (SMA 2 + 1 for the previous bar)
  const prevHigher = R(cmp('>', F('close'), F('high', 1))); // close above the previous bar's high (highs = close + 1: 11 12 13 12 14 15)
  assert.deepEqual(evaluateRule(prevHigher, bars6).values, [null, false, false, false, true, false]); // only 13 > 12 at bar 4
  const rising = R(cmp('>', F('close'), F('close', 1)));
  assert.deepEqual(evaluateRule(rising, bars6).values, [null, true, true, false, true, true]);
  const vals = [true, true, false, true, true, true];
  assert.deepEqual(ruleHits({ trigger: 'every' }, vals, 1), [0, 1, 3, 4, 5]);
  assert.deepEqual(ruleHits({ trigger: 'every' }, vals, 2), [0, 3, 5]);
  assert.deepEqual(ruleHits({ trigger: 'edge' }, vals, 1), [0, 3]);
  assert.deepEqual(ruleHits({ trigger: 'edge' }, vals, 4), [0]);
  // EMA(3), k = 0.5: 10, 10.5, 11.25, 11.125, 12.0625, 13.03125 (reported from the 3rd value)
  const ema = R(cmp('>', S('ema', { length: 3 }), num(11.2)));
  assert.deepEqual(evaluateRule(ema, bars6).values, [null, null, true, false, true, true]);
  // highest(close, 3) one bar ago: – – – 12 12 13 → close > it: false at 3 (11), true at 4 (13), true at 5 (14).
  assert.deepEqual(evaluateRule(R(cmp('>', F('close'), S('highest', { length: 3 }, 1))), bars6).values, [null, null, null, false, true, true]);
});

test('unavailable is null, never 0: zero division, no aggressor sides, no footprint, three-valued AND/OR/NOT', () => {
  const zero = { k: 'math', op: '/', a: F('close'), b: { k: 'math', op: '-', a: F('close'), b: F('close') } };
  assert.deepEqual(evaluateRule(R(cmp('>', zero, num(0))), bars6).values, Array(6).fill(null));
  assert.deepEqual(evaluateRule(R({ k: 'or', args: [cmp('>', zero, num(0)), cmp('>', F('close'), num(0))] }), bars6).values, Array(6).fill(true));  // null OR true = true
  assert.deepEqual(evaluateRule(R({ k: 'and', args: [cmp('>', zero, num(0)), cmp('<', F('close'), num(0))] }), bars6).values, Array(6).fill(false)); // null AND false = false
  assert.deepEqual(evaluateRule(R({ k: 'and', args: [cmp('>', zero, num(0)), cmp('>', F('close'), num(0))] }), bars6).values, Array(6).fill(null));  // null AND true = null
  assert.deepEqual(evaluateRule(R({ k: 'not', a: cmp('>', zero, num(0)) }), bars6).values, Array(6).fill(null));
  // A history bar without aggressor sides: delta unknown (null), and session CVD unknown from there on.
  const mixed = bars6.map((b, i) => i === 2 ? { ...b, buy: 0, sell: 0, noAggressor: true, history: true } : b);
  assert.deepEqual(evaluateRule(R(cmp('>=', F('delta'), num(0))), mixed).values, [true, true, null, true, true, true]);
  assert.deepEqual(evaluateRule(R(cmp('>=', S('cvd'), num(0))), mixed).values, [true, true, null, null, null, null]);
  // No footprint: POC and imbalances unavailable; zero volume: delta % unavailable.
  const noFp = bars6.map((b, i) => i === 1 ? { ...b, fp: new Map(), history: true } : i === 4 ? { ...b, volume: 0, buy: 0, sell: 0 } : b);
  assert.deepEqual(evaluateRule(R(cmp('>', F('poc'), num(0))), noFp).values, [true, null, true, true, true, true]);
  assert.deepEqual(evaluateRule(R(cmp('>=', F('deltaPct'), num(0))), noFp).values, [true, true, true, true, null, true]);
  assert.deepEqual(evaluateRule(R({ k: 'flow', f: 'unfinishedHigh' }), noFp).values, [false, null, false, false, false, false]);
});

test('sessions, prices and saved-rule references (hand-worked)', () => {
  // Two sessions: bars 0–2 in session 1, 3–5 in session 2. Highs = close + 1: 11 12 13 | 12 14 15.
  const sessionOf = start => start < T0 + 3 * M ? 1 : 2;
  const eq = (s, n) => evaluateRule(R(cmp('==', S(s), num(n))), bars6, { sessionOf }).values;
  assert.deepEqual(eq('sessionHigh', 13), [false, false, true, false, false, false]);
  assert.deepEqual(eq('sessionOpen', 10), [false, false, false, true, true, true]); // session 2 opens at bar 3 (open 11 − 1 = 10); session 1 opened at 9
  assert.deepEqual(eq('priorHigh', 13), [null, null, null, true, true, true]);       // nothing before session 1
  assert.deepEqual(eq('priorClose', 12), [null, null, null, true, true, true]);
  // A price is converted with the instrument's tick size (0.25 → 12.5 → tick 50).
  assert.deepEqual(evaluateRule(R(cmp('>', { k: 'math', op: '*', a: F('close'), b: num(4) }, { k: 'price', v: 12.25 })), bars6, { toTick: p => Math.round(p / 0.25) }).values, [false, false, false, false, true, true]);
  // A saved rule used inside another.
  const saved = { up: { id: 'up', ...R(cmp('>', F('close'), F('close', 1))) } };
  const both = R({ k: 'and', args: [{ k: 'rule', id: 'up' }, cmp('>=', F('close'), num(13))] });
  assert.deepEqual(evaluateRule(both, bars6, { resolveRule: id => saved[id] }).values, [null, false, false, false, true, true]);
  assert.equal(describeNode(both.expr, id => ({ name: 'Rising' })), '[Rising] AND close ≥ 13');
});

/** A simulated ES tape across the 22:00 UTC session open, with signals, through the server Market. */
function simulatedMarket() {
  let now = Date.UTC(2026, 9, 6, 19) * 1000;
  const sim = new Simulator({ seed: 11, rate: 3, historyHours: 0, clock: () => now }), m = new Market('CME:ESZ6');
  sim.onLine(l => { if (l[1] === 'CME:ESZ6') m.apply(l); });
  sim.send({ op: 'sub', id: 1, ex: 'CME', sym: 'ESZ6' });
  for (let t = now + 1e6; t <= Date.UTC(2026, 9, 7, 1) * 1000; t += 2e6) { now = t; sim.pump(t); }
  return m;
}

test('server time bars equal the browser bar builder; rule values are identical on both', () => {
  const m = simulatedMarket(), tape = m.tape, sess = sessionStart('CME', Date.UTC(2026, 9, 6, 19) / 1) * 1000;
  assert.ok(tape.length > 5000, 'tape ' + tape.length);
  const strip = b => [b.start, b.open, b.high, b.low, b.close, b.volume, b.buy, b.sell, b.trades, b.deltaMax, b.deltaMin, [...b.fp].sort((x, y) => x[0] - y[0])];
  const sessionOf = start => sessionStart('CME', start / 1000);
  const rule = R({ k: 'and', args: [
    { k: 'cross', dir: 'above', a: F('close'), b: S('ema', { length: 9 }) },
    cmp('>', S('cvd'), S('cvd', {}, 1)), { k: 'or', args: [{ k: 'flow', f: 'stackedBuy', p: { rows: 2, ratio: 2.5, minVolume: 2 } }, cmp('>', F('close'), S('vwap'))] },
  ] });
  for (const seconds of [60, 300, 90, 420]) { // 420 s does not divide an hour: anchored to the session open
    const browser = new BarBuilder({ kind: 'time', seconds }, sess); browser.update(tape);
    const server = new TimeBarBuilder(seconds, sess); server.update(tape);
    assert.equal(server.bars.length, browser.bars.length);
    assert.deepEqual(server.bars.map(strip), browser.bars.map(strip), seconds + ' s bars');
    assert.deepEqual(evaluateRule(rule, server.bars, { sessionOf }).values, evaluateRule(rule, browser.bars, { sessionOf }).values);
  }
  // Incremental building equals building at once; a revision change (history insert) rebuilds.
  const inc = new TimeBarBuilder(60, sess), half = { ...tape, length: Math.floor(tape.length / 2) };
  inc.update(half, 0); inc.update(tape, 0);
  const once = new TimeBarBuilder(60, sess); once.update(tape, 0);
  assert.deepEqual(inc.bars.map(strip), once.bars.map(strip));
  assert.equal(inc.update(tape, 1), true); assert.deepEqual(inc.bars.map(strip), once.bars.map(strip));
  // Completed bars: all but the forming one, until the clock passes its end.
  const last = once.bars.at(-1);
  assert.equal(once.completed(last.start + 60e6 - 1), once.bars.length - 1); assert.equal(once.completed(last.start + 60e6), once.bars.length);
});

test('no repainting: a bar\'s value never changes when later bars arrive (every input is causal)', () => {
  const m = simulatedMarket(), sess = sessionStart('CME', Date.UTC(2026, 9, 6, 19) / 1) * 1000, sessionOf = start => sessionStart('CME', start / 1000);
  const b = new TimeBarBuilder(300, sess); b.update(m.tape);
  const signals = m.signals.list.map(s => ({ ...s })).sort((x, y) => x.time - y.time);
  const rule = R({ k: 'or', args: [
    { k: 'and', args: [{ k: 'cross', dir: 'below', a: F('close'), b: S('vwap', { band: -1 }) }, cmp('<', S('cvd'), num(0))] },
    { k: 'and', args: [cmp('>', F('high'), S('priorHigh')), cmp('>=', F('close'), S('sessionHigh', {}, 1))] },
    { k: 'and', args: [{ k: 'flow', f: 'signal', p: { kind: 'any', minSize: 0 } }, cmp('>', S('sma', { length: 4, src: 'volume' }), S('sma', { length: 12, src: 'volume' }))] },
  ] });
  const periodUs = 300e6, full = evaluateRule(rule, b.bars, { sessionOf, signals, periodUs }).values;
  assert.ok(full.filter(v => v === true).length >= 3 && full.filter(v => v === false).length >= 3, 'rule takes both values');
  // Only what was known when bar k−1 closed (start + period): signals published before it, with
  // their size history up to then. The next bar's start is NOT used (that would be future data).
  for (let k = 1; k <= b.bars.length; k++) {
    const close = b.bars[k - 1].start + periodUs, prefix = b.bars.slice(0, k);
    const sigs = m.signals.list.filter(s => s.at < close).map(s => ({ ...s, hist: s.hist.filter(([t]) => t < close) }));
    assert.deepEqual(evaluateRule(rule, prefix, { sessionOf, signals: sigs, periodUs }).values, full.slice(0, k), 'prefix of ' + k + ' bars');
  }
  // Without a known bar end, the last bar's signal test is unknown (null), never guessed from its last print.
  const noEnd = evaluateRule({ ...rule, expr: { k: 'flow', f: 'signal', p: { kind: 'any', minSize: 0 } } }, b.bars, { sessionOf, signals }).values;
  assert.equal(noEnd.at(-1), null); assert.notEqual(noEnd.at(-2), null);
});

test('the earlier condition list migrates to a rule with identical hits and statistics', () => {
  const m = simulatedMarket(), sess = sessionStart('CME', Date.UTC(2026, 9, 6, 19) / 1) * 1000, sessionOf = start => sessionStart('CME', start / 1000);
  const builder = new BarBuilder({ kind: 'time', seconds: 60 }, sess); builder.update(m.tape);
  const signals = m.signals.list.map(s => ({ time: s.time, kind: s.kind, size: s.size }));
  const sets = [
    [{ type: 'delta', op: '>=', value: 5 }, { type: 'vwap', where: 'above' }],
    [{ type: 'deltaPct', op: '<=', value: -10 }, { type: 'closePos', op: '<=', value: 0.3 }],
    [{ type: 'volume', op: '>=', value: 40 }, { type: 'breakout', where: 'high' }],
    [{ type: 'stacked', side: 'sell', rows: 2, ratio: 2, minVolume: 2 }],
    [{ type: 'unfinished', where: 'low' }, { type: 'delta', op: '<=', value: 0 }],
    [{ type: 'signal', kind: 'any', minSize: 0 }, { type: 'vwap', where: 'below' }],
  ];
  let total = 0;
  for (const conditions of sets) for (const [direction, horizon, minGap] of [[1, 3, 1], [-1, 5, 2]]) {
    const old = scan(builder.bars, { conditions, direction, horizon, minGap }, sessionOf, signals);
    const migrated = migrateConditions(conditions);
    assert.equal(validateRule(migrated).ok, true);
    const now = runRule(migrated, builder.bars, { sessionOf, signals }, { direction, horizon, minGap });
    assert.deepEqual(now.all.hits, old.hits, JSON.stringify(conditions));
    assert.deepEqual({ ...now.all, hits: null }, { ...old, hits: null });
    total += old.count;
  }
  assert.ok(total > 50, 'the condition sets produce hits: ' + total);
  // Hand-worked edge: on the first bar the session VWAP equals the close (all volume at the close),
  // so "close above VWAP" is false — strictly above, as before.
  const vw = [{ type: 'vwap', where: 'above' }], sessionOne = () => 1;
  const before = scan(bars6, { conditions: vw, direction: 1, horizon: 1, minGap: 1 }, sessionOne, []);
  const after = runRule(migrateConditions(vw), bars6, { sessionOf: sessionOne }, { direction: 1, horizon: 1, minGap: 1 });
  assert.deepEqual(after.all.hits.map(h => h.index), before.hits.map(h => h.index));
  assert.ok(!after.all.hits.some(h => h.index === 0), 'close equal to VWAP is not above it');
});

test('rule run: forward returns with an in-sample / out-of-sample split, and flags that say what limits the result', () => {
  // Rule: close > open (bars 1, 3, 4 below). Horizon 1, long. Returns: next close − this close.
  const bs = [[10, 9], [11, 12], [12, 11], [11, 12], [13, 14], [14, 13], [15, 15]].map(([o, c], i) => bar(T0 + i * M, o, Math.max(o, c) + 1, Math.min(o, c) - 1, c));
  const rule = R(cmp('>', F('close'), F('open')));
  const r = runRule(rule, bs, { sessionOf: () => 1 }, { direction: 1, horizon: 1, minGap: 1, splitUs: T0 + 3 * M });
  // complete bars 0–5 (bar 6 forming). Hits at 1 (exit 11 → −1), 3 (exit 14 → +2), 4 (exit 13 → −1).
  assert.deepEqual(r.all.hits.map(h => [h.index, h.entry, h.exit, h.ret]), [[1, 12, 11, -1], [3, 12, 14, 2], [4, 14, 13, -1]]);
  assert.deepEqual([r.inSample.count, r.inSample.total, r.outSample.count, r.outSample.total], [1, -1, 2, 1]);
  assert.equal(r.all.winRate, 1 / 3);
  assert.ok(r.flags.some(f => /Out-of-sample has 2 hit\(s\): fewer than 30/.test(f)));
  const edited = runRule(rule, bs, { sessionOf: () => 1 }, { direction: 1, horizon: 1, minGap: 1, splitUs: T0 + 3 * M, oosSeenAt: 100, editedAt: 200 });
  assert.ok(edited.flags.some(f => /edited after its out-of-sample results were shown/.test(f)));
  const hist = bs.map((b, i) => i === 2 ? { ...b, history: true, noAggressor: true, fp: new Map() } : b);
  const flagged = runRule(R(cmp('>', F('delta'), num(-5))), hist, { sessionOf: () => 1 }, { direction: 1, horizon: 1, minGap: 1 });
  assert.ok(flagged.flags.some(f => /1 history bar\(s\) have no aggressor sides/.test(f)), flagged.flags.join(' | '));
  assert.equal(flagged.unavailable, 1);
});

test('rule run: matching bars whose exit bar is not complete are left out of the statistics and counted in the results', () => {
  // Same bars: complete 0–5 (closes 9, 12, 11, 12, 14, 13), bar 6 forming. close > open matches bars 1, 3 and 4.
  const bs = [[10, 9], [11, 12], [12, 11], [11, 12], [13, 14], [14, 13], [15, 15]].map(([o, c], i) => bar(T0 + i * M, o, Math.max(o, c) + 1, Math.min(o, c) - 1, c));
  const rule = R(cmp('>', F('close'), F('open'))), run = horizon => runRule(rule, bs, { sessionOf: () => 1 }, { direction: 1, horizon, minGap: 1 });
  const pending = r => r.flags.filter(f => /left out: the exit bar/.test(f));
  // Exit after 1 bar: every exit (bars 2, 4, 5) is complete — nothing left out, no note.
  const h1 = run(1);
  assert.deepEqual([h1.all.count, h1.exitPending, pending(h1).length], [3, 0, 0]);
  // Exit after 2 bars: 1 → bar 3 (12 − 12 = 0), 3 → bar 5 (13 − 12 = +1); 4 → bar 6 is still forming: left out.
  const h2 = run(2);
  assert.deepEqual(h2.all.hits.map(h => [h.index, h.exit, h.ret]), [[1, 12, 0], [3, 13, 1]]);
  assert.equal(h2.exitPending, 1);
  assert.deepEqual(pending(h2), ['1 matching bar(s) left out: the exit bar (2 bar(s) later) is not complete yet. Statistics count only hits with a completed exit bar.']);
  // Exit after 3 bars (the acceptance case: the latest hit vanished): only 1 → bar 4 (14 − 12 = +2) remains; 3 and 4 are left out.
  const h3 = run(3);
  assert.deepEqual([h3.all.count, h3.all.total, h3.exitPending], [1, 2, 2]);
  assert.match(pending(h3)[0], /^2 matching bar\(s\) left out: the exit bar \(3 bar\(s\) later\)/);
  // The statistics rule is unchanged: the counted hits are exactly those with a complete exit bar.
  assert.equal(h3.all.count + h3.exitPending, h1.all.count);
});
