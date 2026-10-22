// Bar construction and order-flow study calculations, checked against hand-computed values.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { Tape } from '../src/core/tape.mjs';
const { BarBuilder, parseSpec, specLabel, historyBars } = await import('../src/desk/bars.ts');
const { vwap, profile, imbalances, bigTrades, cvd, barStats, unfinished, higherTimeframe, ema, sma } = await import('../src/desk/studies.ts');

const S = 1e6; // µs per second
function tape(rows) { const t = new Tape(4); for (const r of rows) t.push(...r); return t; }

test('time bars: half-open buckets, footprint conserves volume by side', () => {
  const t = tape([[0, 100, 2, 1], [59 * S, 101, 3, -1], [60 * S, 101, 1, 1], [61 * S, 99, 4, 0], [179 * S, 100, 5, 1]]);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(t);
  assert.deepEqual(b.bars.map(x => [x.start / S, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.trades]), [[0, 100, 101, 100, 101, 5, 2, 3, 2], [60, 101, 101, 99, 99, 5, 1, 0, 2], [120, 100, 100, 100, 100, 5, 5, 0, 1]]);
  for (const bar of b.bars) { let v = 0; for (const r of bar.fp.values()) v += r[0] + r[1] + r[2]; assert.equal(v, bar.volume); }
  assert.deepEqual(b.bars[1].fp.get(99), [0, 0, 4]); // no-aggressor volume kept separate
  // Incremental append equals a rebuild.
  t.push(180 * S, 102, 1, 1); b.update(t);
  const fresh = new BarBuilder({ kind: 'time', seconds: 60 }); fresh.update(t);
  assert.deepEqual(b.bars.map(x => [x.start, x.volume, x.close]), fresh.bars.map(x => [x.start, x.volume, x.close]));
});

test('tick, volume and delta bars close on their thresholds without splitting trades', () => {
  const rows = [[1, 10, 5, 1], [2, 11, 5, 1], [3, 12, 7, -1], [4, 12, 1, 1], [5, 13, 10, 1], [6, 13, 2, -1]];
  const tick = new BarBuilder({ kind: 'tick', count: 2 }); tick.update(tape(rows));
  assert.deepEqual(tick.bars.map(b => b.trades), [2, 2, 2]);
  const vol = new BarBuilder({ kind: 'volume', size: 10 }); vol.update(tape(rows));
  assert.deepEqual(vol.bars.map(b => b.volume), [10, 18, 2]); // overshoot kept, never split
  const delta = new BarBuilder({ kind: 'delta', size: 8 }); delta.update(tape(rows));
  assert.deepEqual(delta.bars.map(b => b.delta), [10, 2]); // 5+5 reaches 8 → close; -7+1+10-2 never reaches ±8
});

test('range bars cap high-low at the range; Renko bricks need 2N to reverse', () => {
  const range = new BarBuilder({ kind: 'range', ticks: 3 });
  range.update(tape([[1, 100, 1, 1], [2, 102, 1, 1], [3, 103, 1, 1], [4, 104, 1, 1], [5, 101, 1, -1]]));
  for (const b of range.bars) assert.ok(b.high - b.low <= 3);
  assert.deepEqual(range.bars.map(b => [b.open, b.high, b.low]), [[100, 103, 100], [104, 104, 101]]);
  const renko = new BarBuilder({ kind: 'renko', ticks: 2 });
  renko.update(tape([[1, 100, 1, 1], [2, 102, 1, 1], [3, 104, 1, 1], [4, 103, 1, -1], [5, 101, 1, -1], [6, 100, 1, -1]]));
  const done = renko.bars.slice(0, -1).map(b => [b.open, b.close]);
  assert.deepEqual(done, [[100, 102], [102, 104], [102, 100]]); // reversal from 104 needs 100 (2 bricks)
  // The forming brick shows its brick level (the last brick's close) until it completes; its wicks are the traded extremes.
  const forming = new BarBuilder({ kind: 'renko', ticks: 4 });
  forming.update(tape([[1, 100, 1, 1], [2, 104, 1, 1], [3, 106, 1, 1], [4, 103, 1, -1], [5, 105, 1, 1]]));
  const f = forming.bars.at(-1);
  assert.deepEqual([f.open, f.close, f.high, f.low], [104, 104, 106, 103]);
  assert.deepEqual(forming.bars.slice(0, -1).map(b => [b.open, b.close]), [[100, 104]]);
});

test('bar spec labels round-trip', () => {
  for (const s of ['15s', '5m', '1h', '1D', '500T', '2500V', '8R', '4Rk', '750Δ']) assert.equal(specLabel(parseSpec(s)), s);
  assert.equal(parseSpec('banana'), null);
});

test('session VWAP and bands from footprint equal the trade-weighted values', () => {
  const t = tape([[0, 100, 1, 1], [1, 102, 3, -1], [2, 104, 1, 1], [70 * S, 100, 2, 1]]);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(t);
  const v = vwap(b.bars, () => 0, [1]);
  assert.equal(v.mid[0], (100 + 306 + 104) / 5); // 102
  const all = [[100, 1], [102, 3], [104, 1], [100, 2]], mean = (100 + 306 + 104 + 200) / 7;
  const sd = Math.sqrt(all.reduce((a, [p, q]) => a + q * (p - mean) ** 2, 0) / 7);
  assert.ok(Math.abs(v.mid[1] - mean) < 1e-9 && Math.abs(v.upper[0][1] - (mean + sd)) < 1e-9);
  const reset = vwap(b.bars, start => start >= 60 * S ? 1 : 0, [1]); assert.equal(reset.mid[1], 100); // new session resets
});

test('volume profile POC and 70% value area; imbalances and stacked runs', () => {
  const t = tape([[0, 10, 10, 1], [1, 11, 40, 1], [2, 12, 25, -1], [3, 13, 5, 1], [4, 9, 20, -1]]);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(t);
  const p = profile(b.bars);
  assert.equal(p.poc, 11); assert.equal(p.total, 100);
  let inside = 0; for (let k = p.val; k <= p.vah; k++) inside += (p.rows.get(k) || [0, 0, 0]).reduce((a, x) => a + x, 0);
  assert.ok(inside >= 70);
  const fp = new Map([[100, [2, 1, 0]], [101, [1, 9, 0]], [102, [1, 12, 0]], [103, [2, 15, 0]], [104, [30, 0, 0]], [105, [0, 4, 0]]]);
  const imb = imbalances(fp, 3, 5, 1, 3);
  assert.ok(imb.buy.has(101) && imb.buy.has(102) && imb.buy.has(103)); // 9≥3×2, 12≥3×1, 15≥3×1
  assert.ok(imb.sell.has(104)); // 30 ≥ 3×4 (ask one tick above)
  assert.deepEqual(imb.stackedBuy, [[101, 103]]);
});

test('big trades aggregate same-timestamp, same-side prints into one aggressive order', () => {
  const t = tape([[1, 100, 30, 1], [1, 101, 25, 1], [1, 102, 10, 1], [2, 99, 3, -1], [3, 98, 80, -1]]);
  const list = bigTrades(t, 0, t.length, 50);
  assert.deepEqual(list.map(o => [o.time, o.size, o.side, o.prints, o.low, o.high]), [[1, 65, 1, 3, 100, 102], [3, 80, -1, 1, 98, 98]]);
});

test('cumulative delta, per-bar stats, unfinished auctions, higher-timeframe grouping, averages', () => {
  const t = tape([[0, 100, 5, 1], [1, 101, 2, -1], [2, 101, 3, 1], [3, 99, 4, -1], [60 * S, 99, 1, 1]]);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(t);
  assert.deepEqual(cvd(b.bars).map(c => c.close), [2, 3]);
  const st = barStats(b.bars[0], t);
  assert.equal(st.delta, 2); assert.equal(st.volume, 14); assert.equal(st.cotHigh, -2 + 3 - 4); assert.equal(st.cotLow, -4);
  assert.deepEqual(unfinished(b.bars[0]), { high: true, low: false });
  assert.deepEqual(higherTimeframe(b.bars, 3600).map(x => [x.first, x.last]), [[0, 1]]);
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
  assert.equal(ema([1, 1, 1], 2)[2], 1);
});

test('history minute bars with aggressor profile aggregate into chart periods', async () => {
  const row = (m, o, h, l, c, buy, sell, profile) => ['BAR', 1, 'CME:ESZ6', 'minute', m * 60 * S, (m + 1) * 60 * S, o, h, l, c, buy + sell, 2, buy, sell, null, null, '', profile];
  const bars = historyBars([row(0, 100, 100.5, 99.75, 100.25, 3, 1, [[100, 0, 3, 1, 0, 1, 1]]), row(1, 100.25, 101, 100, 101, 2, 2, [[101, 1, 2, 1, 1, 1, 1]])], 0.25, 300, 0);
  assert.equal(bars.length, 1);
  assert.deepEqual([bars[0].open, bars[0].high, bars[0].low, bars[0].close, bars[0].buy, bars[0].sell], [400, 404, 399, 404, 5, 3]);
  assert.deepEqual(bars[0].fp.get(400), [1, 3, 0]); assert.deepEqual(bars[0].fp.get(404), [1, 2, 1]);
  // History rows carry no print grouping: the aggressive-order count is unknown (null), not 0, and a rule reading it gets unknown.
  assert.equal(bars[0].orders, null);
  const live = new BarBuilder({ kind: 'time', seconds: 60 }); live.update(tape([[0, 100, 1, 1], [0, 100, 2, 1], [S, 100, 1, -1]])); assert.equal(live.bars[0].orders, 2);
  const { evaluateRule, PATTERN_VERSION } = await import('../src/core/pattern.mjs');
  const r = evaluateRule({ version: PATTERN_VERSION, name: 'o', trigger: 'every', expr: { k: 'cmp', op: '>=', a: { k: 'field', f: 'orders', off: 0 }, b: { k: 'num', v: 0 } } }, [bars[0], live.bars[0]], {});
  assert.deepEqual(r.values, [null, true]);
});

test('imbalance zones and unfinished auctions extend until revisited', async () => {
  const { imbalanceZones, unfinishedLevels } = await import('../src/desk/studies.ts');
  // Bar 0: stacked buying imbalance 101-103; bar 1 trades above it; bar 2 comes back into it.
  const rows = [[0, 100, 2, -1], [1, 101, 9, 1], [1, 100, 1, -1], [2, 102, 12, 1], [2, 101, 1, -1], [3, 103, 15, 1], [3, 102, 1, -1], [3, 103, 1, -1],
    [60 * S, 106, 5, 1], [61 * S, 105, 5, -1], [120 * S, 103, 1, -1]];
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(tape(rows));
  const zones = imbalanceZones(b.bars, 3, 5, 3);
  assert.deepEqual(zones.map(z => [z.from, z.to, z.lo, z.hi, z.side]), [[0, 2, 101, 103, 1]]);
  // Bar 0 high 103 traded both sides (unfinished); bar 1 trades above → repaired at bar 1.
  const levels = unfinishedLevels(b.bars);
  assert.deepEqual(levels.filter(l => l.side > 0).map(l => [l.from, l.to, l.tick]), [[0, 1, 103]]);
});

test('pattern scan: conditions, forward returns in direction, MFE/MAE, spacing, forming bar excluded', async () => {
  const { scan } = await import('../src/desk/backtest.ts');
  // Five one-minute bars: bar0 strong buying, bar1 up, bar2 strong buying, bar3 down, bar4 forming.
  const rows = [[0, 100, 10, 1], [1, 101, 2, -1], [60 * S, 102, 3, 1], [61 * S, 104, 1, 1], [120 * S, 104, 12, 1], [121 * S, 105, 1, -1], [180 * S, 103, 2, -1], [181 * S, 101, 2, -1], [240 * S, 101, 1, 1]];
  const b = new BarBuilder({ kind: 'time', seconds: 60 }); b.update(tape(rows));
  const r = scan(b.bars, { conditions: [{ type: 'delta', op: '>=', value: 5 }], direction: 1, horizon: 1, minGap: 1 }, () => 0);
  assert.deepEqual(r.hits.map(h => [h.index, h.entry, h.exit, h.ret, h.mfe, h.mae]), [[0, 101, 104, 3, 3, 0], [2, 105, 101, -4, 0, 4]]);
  assert.equal(r.winRate, 0.5); assert.equal(r.total, -1); assert.equal(r.profitFactor, 0.75); assert.deepEqual(r.equity, [3, -1]);
  const short = scan(b.bars, { conditions: [{ type: 'delta', op: '>=', value: 5 }], direction: -1, horizon: 2, minGap: 1 }, () => 0);
  assert.deepEqual(short.hits.map(h => [h.index, h.ret]), [[0, -4]]); // bar2+2 = bar4 is forming → excluded
  const none = scan(b.bars, { conditions: [{ type: 'delta', op: '>=', value: 5 }, { type: 'breakout', where: 'low' }], direction: 1, horizon: 1, minGap: 1 }, () => 0);
  assert.equal(none.count, 0);
});

test('journal: CSV parsing, column detection, flat-to-flat round trips with reversal and statistics', async () => {
  const { parseCsv, toExecutions, roundTrips, journalStats, normaliseSymbol, parseTime } = await import('../src/desk/journal.ts');
  const csv = 'Account,Status,Symbol,B/S,Filled Qty,Avg Fill Price,Fill Time,Commission\n' +
    'A1,Filled,ESZ26,B,2,6500.25,2026-10-08 09:30:00,4.20\n' +
    'A1,Cancelled,ESZ26,B,1,6499,2026-10-08 09:30:30,0\n' +
    'A1,Filled,ESZ26,S,1,6502.25,2026-10-08 09:31:00,2.10\n' +
    'A1,Filled,ESZ26,S,3,6503.00,2026-10-08 09:32:00,6.30\n' + // closes 1, opens short 2 (reversal)
    'A1,Filled,ESZ26,Buy,2,"6,501.00",2026-10-08 09:40:00,4.20\n' +
    'A1,Filled,NQZ6,Sell,1,24310,10/08/2026 10:05:00 AM,2.10\n' +
    'A1,Filled,NQZ6,Buy,1,24320.5,10/08/2026 10:06:00 AM,2.10\n';
  const rows = parseCsv(csv);
  assert.equal(rows[5][5], '6,501.00');
  const { executions, skipped } = toExecutions(rows, 'UTC');
  assert.equal(skipped, 1); assert.equal(executions.length, 6); assert.equal(executions[0].symbol, 'ESZ6');
  const trips = roundTrips(executions);
  assert.equal(trips.length, 3);
  const [long, short, nq] = trips;
  // Long 2 @6500.25 → out 1 @6502.25 and 1 @6503.00: +2.0 +2.75 points = 4.75 × $50.
  assert.deepEqual([long.direction, long.qty, long.points.toFixed(4), long.pnl], [1, 2, (2.375).toFixed(4), 237.5]);
  assert.ok(Math.abs(long.commission - (4.2 + 2.1 + 2.1)) < 1e-9); // 1/3 of the reversing fill's commission
  assert.deepEqual([short.direction, short.qty, short.entry, short.exit, short.pnl], [-1, 2, 6503, 6501, 200]);
  assert.deepEqual([nq.direction, nq.pnl], [-1, -10.5 * 20]);
  const st = journalStats(trips, ms => new Date(ms).getUTCHours());
  assert.equal(st.trades, 3); assert.equal(st.wins, 2); assert.ok(Math.abs(st.gross - (237.5 + 200 - 210)) < 1e-9);
  assert.ok(Math.abs(st.maxDrawdown - (210 + 4.2)) < 1e-9); assert.equal(st.byHour[9] !== 0, true);
  assert.equal(normaliseSymbol('ES 12-26'), 'ESZ6'); assert.equal(normaliseSymbol('/NQZ26'), 'NQZ6'); assert.equal(normaliseSymbol('MNQZ6'), 'MNQZ6');
  assert.equal(parseTime('10/08/2026 12:05:00 AM', 'UTC'), Date.UTC(2026, 9, 8, 0, 5));
  assert.equal(parseTime('2026-10-08T14:00:00Z'), Date.UTC(2026, 9, 8, 14));
});
