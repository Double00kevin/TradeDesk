// A backtest run's provenance (GPT G1-R3 review, Oct 11): the inputs of a Run are captured when
// Run is pressed — before any waiting for history — and a frozen run owns copies of everything it
// calculates with: captured instrument values (tick conversion included), its own bars and
// footprint maps. A Run made stale by a newer Run, a market change or closing the panel is
// dropped when it completes. Expected values are worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { PATTERN_VERSION } from '../src/core/pattern.mjs';

const { captureRun, finishRun, freezeRun, RunGate, cloneBar, snapshotReport, snapshotCompare, snapshotRecord } = await import('../src/desk/backtest.ts');
const { Bar } = await import('../src/desk/bars.ts');

const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
const MIN = 60e6, T0 = Date.UTC(2026, 9, 6, 14) * 1000;
/** A Bar (the browser class) at minute i with the given close (ticks) and one footprint row at the close. */
function bar(i, c) {
  const b = new Bar(); Object.assign(b, { start: T0 + i * MIN, end: T0 + i * MIN + 59e6, open: c, high: c + 1, low: c - 1, close: c, volume: 2, buy: 1, sell: 1, trades: 2, deltaMax: 0, deltaMin: 0 });
  b.fp.set(c, [1, 1, 0]); return b;
}
const opts = () => ({ direction: 1, horizon: 1, minGap: 1, splitUs: null });
const hitsOf = r => r.all.hits.map(h => h.index);

test('frozen tick conversion: replacing or changing the caller\'s instrument never changes a comparison', () => {
  // Closes 10 20 30 40 ticks (bar 3 is forming). Rule: close > price 4. Tick size 0.25 → 4.00 = 16 ticks.
  // Complete bars 0–2: 10 > 16 no, 20 yes, 30 yes; horizon 1 needs a complete exit bar → hit at bar 1 only.
  const holder = { inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 } };
  const rule = R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'price', v: 4 } });
  const bars = [10, 20, 30, 40].map((c, i) => bar(i, c));
  // The caller's context converts with the LIVE instrument (as the panel's earlier closure did); the snapshot must not use it.
  const ctx = { sessionOf: () => 1, toTick: p => Math.round(p / holder.inst.tickSize), periodUs: MIN };
  const snap = freezeRun({ rule, resolveRule: () => null, ruleName: 'Above 4', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst: holder.inst, spec: '1m', opts: opts(), bars, ctx, now: 0 });
  const path = ['expr', 'b', 'v'];
  assert.deepEqual(hitsOf(snap.run), [1]);
  assert.deepEqual(hitsOf(snapshotCompare(snap, path, [4]).variants[0].run), [1]);
  // Change the instrument object in place, then replace it (as MarketStore.snapshot does): tick size 1 would make 4.00 = 4 ticks → hits [0, 1].
  holder.inst.tickSize = 1; holder.inst.symbol = 'XXX';
  holder.inst = { symbol: 'NQZ6', exchange: 'CME', tickSize: 1, pointValue: 20, currency: 'USD', priceDecimals: 0 };
  assert.deepEqual(hitsOf(snapshotCompare(snap, path, [4]).variants[0].run), [1]);
  // Price 2.00 = 8 ticks on the captured 0.25: 10 > 8 and 20 > 8 → hits [0, 1] (the conversion is the captured one, not frozen per value).
  assert.deepEqual(hitsOf(snapshotCompare(snap, path, [2]).variants[0].run), [0, 1]);
  // Report and journal record describe the same captured instrument.
  const j = snapshotReport(snap, 0).json;
  assert.deepEqual([j.symbol, j.instrument.tickSize, j.hits.map(h => [h.entry, h.exit])], ['ESZ6', 0.25, [['5.00', '7.50']]]);
  assert.deepEqual([snapshotRecord(snap).symbol, snapshotRecord(snap).tickSize], ['ESZ6', 0.25]);
});

test('frozen bars: changing the caller\'s bar objects and footprint maps after the run never changes comparisons or reports', () => {
  // Same bars. Rule A: close > price 4 (16 ticks) → hit [1]. Rule B: point of control > price 4 → POC = close tick → hit [1].
  const inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
  const bars = [10, 20, 30, 40].map((c, i) => bar(i, c));
  const ruleA = R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'price', v: 4 } });
  const ruleB = R({ k: 'cmp', op: '>', a: { k: 'field', f: 'poc' }, b: { k: 'price', v: 4 } });
  const make = rule => freezeRun({ rule, resolveRule: () => null, ruleName: 'r', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst, spec: '1m', opts: opts(), bars, ctx: { sessionOf: () => 1, periodUs: MIN }, now: 0 });
  const a = make(ruleA), b = make(ruleB), path = ['expr', 'b', 'v'];
  const reportA = JSON.stringify(snapshotReport(a, 0).json);
  // Mutate the caller's bars: bar 0 close 10 → 999 (would make close > 16 true at 0 → [0, 1]);
  // its footprint gets 100 contracts at tick 999 (POC 999 → B would also become [0, 1]).
  bars[0].close = 999; bars[0].fp.set(999, [50, 50, 0]); bars[0].fp.get(10)[1] = 0;
  assert.deepEqual(hitsOf(snapshotCompare(a, path, [4]).variants[0].run), [1]);
  assert.deepEqual(hitsOf(snapshotCompare(b, path, [4]).variants[0].run), [1]);
  assert.equal(JSON.stringify(snapshotReport(a, 0).json), reportA);
  // The snapshot's bars are its own: same class (the delta getter still works), separate footprint rows.
  assert.ok(a.bars[0] instanceof Bar); assert.equal(a.bars[0].delta, 0);
  assert.notEqual(a.bars[0], bars[0]); assert.notEqual(a.bars[0].fp, bars[0].fp);
  assert.deepEqual([a.bars[0].close, [...a.bars[0].fp]], [10, [[10, [1, 1, 0]]]]);
  // cloneBar alone: a row changed on the copy does not reach the original.
  const c = cloneBar(bars[1]); c.fp.get(20)[0] = 7; assert.deepEqual(bars[1].fp.get(20), [1, 1, 0]);
});

test('delayed history: inputs are those captured when Run was pressed, whatever changes while waiting', async () => {
  // Bars: closes 10 11 12 11 13 14 (bar 5 forming). Rule: close > SMA(2) AND [Up: close > 10].
  // SMA2: –, 10.5, 11.5, 11.5, 12 → true at 1, 2, 4; Up true at 1–4 → true at 1, 2, 4.
  // Horizon 1: hits 1 (+1) and 2 (−1); bar 4's exit bar is forming → none. Total 0.
  const saved = { up: { ...R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 10 } }), name: 'Up' } };
  const rule = R({ k: 'and', args: [{ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'sma', p: { length: 2 }, off: 0 } }, { k: 'rule', id: 'up' }] });
  const holder = { inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 } };
  const o = { direction: 1, horizon: 1, minGap: 1, splitUs: null }, signals = [{ time: T0, at: T0, kind: 'absorption', size: 5, hist: [[T0, 5]] }];
  const req = captureRun({ rule, resolveRule: id => saved[id] || null, ruleName: 'Above SMA', ruleId: 'r1', revision: 3, market: 'sim|CME:ESZ6', inst: holder.inst, spec: '1m', opts: o, ctx: { sessionOf: () => 1, periodUs: MIN, signals }, historyDays: 5 });
  let deliver; const history = new Promise(r => { deliver = r; });
  // While the history request is pending: the rule, the saved rule it uses, the instrument, the settings and the signals all change.
  rule.expr.args[0].b.p.length = 4; saved.up.expr.b.v = 100; holder.inst = { symbol: 'NQZ6', exchange: 'CME', tickSize: 1, pointValue: 20, currency: 'USD', priceDecimals: 0 };
  o.horizon = 5; o.direction = -1; signals.push({ time: T0 + MIN, kind: 'iceberg', size: 9 });
  deliver([10, 11, 12, 11, 13, 14].map((c, i) => bar(i, c)));
  const snap = finishRun(req, await history, 0);
  assert.deepEqual(snap.run.all.hits.map(h => [h.index, h.ret]), [[1, 1], [2, -1]]);
  assert.deepEqual([snap.market, snap.spec, snap.ctx.periodUs, snap.inst.symbol, snap.inst.tickSize, snap.opts.horizon, snap.opts.direction, snap.ctx.signals.length, snap.refs.up.expr.b.v, snap.historyDays],
    ['sim|CME:ESZ6', '1m', MIN, 'ESZ6', 0.25, 1, 1, 1, 10, 5]);
  assert.equal(snapshotReport(snap, 0).json.rule.reads, 'close > SMA 2 AND [Up]');
});

test('run gate: a market change, closing the panel or a newer Run makes a pending Run stale; reversed completions keep the newest', () => {
  const g = new RunGate();
  const a = g.begin(); assert.equal(g.current(a), true);
  g.invalidate(); assert.equal(g.current(a), false, 'market change or panel closed: dropped');
  const r1 = g.begin(), r2 = g.begin();
  // Run 2 completes first and is shown; Run 1 completes later and is dropped (it is not the newest).
  assert.deepEqual([g.current(r2), g.current(r1)], [true, false]);
  const r3 = g.begin(); g.invalidate(); const r4 = g.begin();
  assert.deepEqual([g.current(r3), g.current(r4)], [false, true]);
});
