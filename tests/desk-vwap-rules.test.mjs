// Rolling / anchored VWAP as a Pattern Builder input, in backtests and in server pattern alerts
// (G2-S2; study-library entry 'vwapx', the same calculation as the chart study: src/core/vwap.mjs).
// Expected values are worked by hand (see desk-vwap.test.mjs for the same prints) or come from an
// independent scan of the tape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { evaluateRule, validateRule, describeNode, unitOf, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { captureRun, finishRun, snapshotCompare } = await import('../src/desk/backtest.ts');
const S = 1e6, _ = null;
const R = expr => ({ version: PATTERN_VERSION, name: 'v', trigger: 'every', expr });
const vw = (p, out, off = 0) => ({ k: 'study', s: 'vwapx', p, ...(out ? { out } : {}), off });
const close = { k: 'field', f: 'close', off: 0 };
function tapeOf(rows) { const t = new Tape(4); for (const [time, tick, size, side, flags = 0] of rows) t.push(time, tick, size, side, flags); return t; }
// Prints (time, tick, size, side): 0 100×1 B; 30 s 102×1 B and 104×2 B (one order); 70 s 101×1 S; 100 s 103×2 S; 130 s 100×1 B.
const HAND = [[0, 100, 1, 1], [30 * S, 102, 1, 1], [30 * S, 104, 2, 1], [70 * S, 101, 1, -1], [100 * S, 103, 2, -1], [130 * S, 100, 1, 1]];

test('rules: close against rolling and anchored VWAP and its envelopes, worked by hand; validation, wording and units', () => {
  const tape = tapeOf(HAND), b = new BarBuilder({ kind: 'time', seconds: 60 }, 0); b.update(tape);
  const ctx = { tape, exchange: 'CME', sessionOf: () => 0 };
  // Rolling 2 orders: VWAP 102.5, 307/3, 102; closes 104, 103, 100 → true, true, false.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'orders', value: 2 }) }), b.bars, ctx).values, [true, true, false]);
  // Rolling 60 s: unknown at bar 0 (window before the first print), 307/3 and 102 → [null, true, false].
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'seconds', value: 60 }) }), b.bars, ctx).values, [_, true, false]);
  // Upper 1σ of rolling 60 s at bar 1: 307/3 + √(8/9) = 103.28 > close 103 → close below the upper envelope.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '<', a: close, b: vw({ mode: 'seconds', value: 60, band: 1 }, 'upper') }), b.bars, ctx).values, [_, true, true]); // bar 2: 102 + √2 = 103.41 > 100
  // Anchored at 1969-12-31 18:00:30 Chicago (CST) = 30 s: 310/3, 617/6, 717/7 → closes 104, 103, 100: true, true, false.
  const anchored = vw({ mode: 'anchored', anchor: '1969-12-31 18:00:30' });
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: anchored }), b.bars, ctx).values, [true, true, false]);
  // The anchor is read in the market's exchange time: Chicago 18:00:30 = 30 s, so the VWAP is 103.33 (> 103) at bar 0 only.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: anchored, b: { k: 'num', v: 103 } }), b.bars, ctx).values, [true, false, false]);
  // Envelope width is the rule's: 0.5 % above rolling 60 s at bar 1 = 102.333 × 1.005 = 102.845 < close 103; at bar 2 102.51 > 100.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'seconds', value: 60, envelope: 'percent', band: 0.5 }, 'upper') }), b.bars, ctx).values, [_, true, false]);
  // Without the tape (e.g. a caller that has none) the values are unknown, never a guess.
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: anchored }), b.bars, {}).values, [_, _, _]);
  // Validation: reads the tape; an impossible anchor date is refused with its path; wording and units.
  const v = validateRule(R({ k: 'cmp', op: '>', a: close, b: anchored }));
  assert.deepEqual([v.ok, [...v.needs]], [true, ['tape']]);
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'anchored', anchor: '2026-02-31 12:00' }) })).errors.map(e => e.path + ' ' + e.message).join(), /\$\.expr\.b\.p anchor: 2026-02-31 12:00: 2026-02 has 28 days/);
  assert.equal(describeNode(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'minutes', value: 30, band: 2 }, 'upper') }).expr), 'close > VWAP rolling 30m Upper envelope (±2σ)');
  assert.equal(describeNode(anchored), 'VWAP from 1969-12-31 18:00:30');
  assert.equal(describeNode(vw({ mode: 'orders', value: 500 }, 'sd')), 'VWAP rolling 500 orders Deviation (σ) (ticks)');
  assert.deepEqual([unitOf(anchored), unitOf(vw({}, 'sd')), unitOf({ k: 'math', op: '-', a: close, b: anchored })], ['level', 'distance', 'distance']);
});

test('backtests: a run reading VWAP freezes its own copy of the tape with the bars; history bars and missing tape are flagged, never zero', () => {
  const tape = tapeOf(HAND), b = new BarBuilder({ kind: 'time', seconds: 60 }, 0); b.update(tape);
  const inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
  const rule = R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'orders', value: 2 }) });
  const cap = r => captureRun({ rule: r, resolveRule: () => null, ruleName: 'v', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst, spec: '1m',
    opts: { direction: 1, horizon: 1, minGap: 1, splitUs: null }, ctx: { sessionOf: () => 0, periodUs: 60 * S, tape, exchange: 'CME' }, historyDays: 0 });
  const req = cap(rule);
  assert.notEqual(req.ctx.tape, tape); assert.equal(req.ctx.tape.length, 6); assert.deepEqual([...req.ctx.tape.tick], [...tape.tick.slice(0, 6)]);
  const snap = finishRun(req, b.bars, 0);
  // Complete bars 0–1 (bar 2 forming): true at 0 and 1; horizon 1 → a hit at bar 0 only (bar 1's exit bar is forming).
  assert.deepEqual(snap.run.all.hits.map(h => h.index), [0]);
  // The live tape grows and a print is cancelled in place after the run: the frozen run and its comparisons do not change.
  tape.push(140 * S, 90, 50, -1, 0); tape.flags[1] = FLAG.CANCELLED; tape.size[1] = 0;
  assert.deepEqual(snapshotCompare(snap, ['expr', 'b', 'p', 'value'], [2]).variants[0].run.all.hits.map(h => h.index), [0]);
  // A rule that does not read the tape keeps no copy.
  assert.equal(cap(R({ k: 'cmp', op: '>', a: close, b: { k: 'num', v: 0 } })).ctx.tape, null);
  // History bars (no trade times): VWAP unknown there, flagged; a run without any tape is flagged too.
  const row = (m, p) => ['BAR', 1, 'CME:ESZ6', 'minute', m * 60 * S - 600 * S, (m + 1) * 60 * S - 600 * S, p, p, p, p, 2, 2, 1, 1, null, null, '', [[p, 0, 1, 1]]];
  const hist = historyBars([row(0, 25), row(1, 25.25)], 0.25, 60, 0), all = [...hist, ...b.bars];
  const withHist = finishRun(cap(rule), all, 0);
  assert.ok(withHist.run.flags.some(f => /^2 history bar\(s\) have no trade tape: rolling\/anchored VWAP inputs are unavailable there \(not zero\)/.test(f)), withHist.run.flags.join(' | '));
  const noTape = finishRun({ ...cap(rule), ctx: { ...cap(rule).ctx, tape: null } }, b.bars, 0);
  assert.ok(noTape.run.flags.some(f => /^This run has no trade tape/.test(f)) && noTape.run.all.hits.length === 0);
});

test('server pattern alert on "close above VWAP rolling 2 orders": fires on the completed bars an independent tape scan says, after arming only', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-vwap-alert-'));
  try {
    const MIN = 60e6, T = Date.UTC(2026, 9, 6, 15) * 1000;
    const feed = (m, time, price, size = 1, side = 'B') => m.apply(['T', 'CME:ESZ6', 'U', time, price, size, side, '', '', '', time, 0, 0, 0]);
    const minute = (m, k, open, close, side = 'B') => { feed(m, T + k * MIN + 1e6, open, 1, side); feed(m, T + k * MIN + 30e6, close, 3, side); };
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Above rolling VWAP', rule: R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'orders', value: 2 }) }) });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T - 3600e6;
    const markets = new Map([[m.id, m]]);
    minute(m, 0, 6000, 6001); minute(m, 1, 6001, 6003);
    await engine.upsert({ id: 'v1', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1);
    const prices = [[6003, 6002], [6002, 6006, 'S'], [6006, 6004], [6004, 6008]];
    prices.forEach(([o, c, side], k) => { minute(m, k + 2, o, c, side); engine.evaluate(markets, k + 2); });
    // Independent: each minute's two prints are the last two orders when it completes; VWAP = (open·1 + close·3)/4,
    // so close > VWAP exactly when close > open. Completed after arming: minutes 1–4 → 1 (6003 > 6001) yes,
    // 2 (6002 < 6003) no, 3 (6006 > 6002) yes, 4 (6004 < 6006) no.
    assert.deepEqual(fired.map(e => (e.time - T) / MIN), [1, 3]);
    // Cross-check against a scan of the server tape for the two completed bars that fired.
    const t = m.tape, vwapAt = last => { let pv = 0, q = 0, n = 0, pt = NaN, ps = NaN; const idx = []; for (let i = last; i >= 0 && n <= 2; i--) { if (t.time[i] !== pt || t.side[i] !== ps) { n++; pt = t.time[i]; ps = t.side[i]; } if (n <= 2) idx.push(i); } for (const i of idx) { pv += t.tick[i] * t.size[i]; q += t.size[i]; } return pv / q; };
    for (const k of [1, 3]) { const last = 2 * k + 1; assert.ok(t.tick[last] > vwapAt(last), 'bar ' + k); }
    await engine.idle(); // the alert log append runs in the background: finish it before the folder is removed
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('server time bars of back-filled tape trades (history flag) still read the tape: VWAP has values there; only bars without tape rows are unknown', async () => {
  const { TimeBarBuilder } = await import('../src/core/timebars.mjs');
  const { vwapConfig } = await import('../src/core/vwap.mjs');
  const tape = tapeOf(HAND.map(([t, k, q, s]) => [t, k, q, s, FLAG.HISTORY])), b = new TimeBarBuilder(60, 0); b.update(tape);
  assert.ok(b.bars.every(x => x.history && x.last >= 0));
  assert.deepEqual(vwapConfig(b.bars, tape, { mode: 'orders', value: 2 }).mid, [102.5, 307 / 3, 102]); // as for live prints
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: close, b: vw({ mode: 'orders', value: 2 }) }), b.bars, { tape }).values, [true, true, false]);
});
