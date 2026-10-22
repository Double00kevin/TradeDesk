// Desk live engine: tape, books, heatmap encoding, market state, simulator consistency,
// recorder/replay round trip and the WebSocket fan-out (no trade loss).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Tape, selectGap } from '../src/core/tape.mjs';
import { PriceBook, OrderBook, priorityCompare } from '../src/core/book.mjs';
import { HeatSeries, HeatCursor, KEY_EVERY } from '../src/core/heatmap.mjs';
import { makeInstrument, toTick, formatTick, parseFutureSymbol, decimalsFor } from '../src/core/instrument.mjs';
import { sessionStart, tradingDate } from '../src/core/session.mjs';
import { Market } from '../server/desk/market.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { Recorder, readRecorded, messageKey } from '../server/desk/recorder.mjs';

test('instrument grid: exact ticks, decimals, treasury display, symbol parsing', () => {
  const es = makeInstrument('CME', 'ESZ6'), zn = makeInstrument('CBOT', 'ZNZ6'), e6 = makeInstrument('CME', '6EZ6');
  assert.equal(es.tickSize, 0.25); assert.equal(es.pointValue, 50); assert.equal(toTick(es, 6486.25), 25945);
  assert.equal(formatTick(es, 25945), '6486.25');
  assert.equal(toTick(e6, 1.08765), 21753); assert.equal(formatTick(e6, 21753), '1.08765');
  assert.equal(formatTick(zn, toTick(zn, 112 + 16.5 / 32)), "112'16.5");
  assert.equal(decimalsFor(0.0000005), 7);
  assert.deepEqual(parseFutureSymbol('MNQZ6'), { root: 'MNQ', month: 'Z', year: '6' });
  assert.deepEqual(parseFutureSymbol('6EH27'), { root: '6E', month: 'H', year: '27' });
  assert.equal(makeInstrument('CME', 'CLZ6', { tick: 0.01, pointValue: 1000, source: 'rithmic' }).source, 'rithmic');
  // Negative treasury values (changes, spreads) keep the sign on the whole value: −16/32 is -0'16, −1/64 is -0'00.5
  // (reference step 10a; before: -1'16 and -1'31.5, i.e. −1.5 and about −1.98). ZT/ZF fractions of a 32nd.
  assert.equal(formatTick(zn, -32), "-0'16"); assert.equal(formatTick(zn, -1), "-0'00.5"); assert.equal(formatTick(zn, -7201), "-112'16.5");
  const zt = makeInstrument('CBOT', 'ZTZ6'), zf = makeInstrument('CBOT', 'ZFZ6');
  assert.equal(formatTick(zt, toTick(zt, 108 + 8.375 / 32)), "108'08.375"); assert.equal(formatTick(zf, toTick(zf, 108 + 8.75 / 32)), "108'08.75");
});

test('sessions: CME evening open, weekend fallback and DST', () => {
  assert.equal(new Date(sessionStart('CME', Date.parse('2026-10-12T15:00:00Z'))).toISOString(), '2026-10-11T22:00:00.000Z');
  assert.equal(new Date(sessionStart('CME', Date.parse('2026-10-10T22:00:00Z'))).toISOString(), '2026-10-08T22:00:00.000Z'); // Saturday → Thursday open
  assert.equal(new Date(sessionStart('CME', Date.parse('2026-11-02T15:00:00Z'))).toISOString(), '2026-11-01T23:00:00.000Z'); // after DST ends
  assert.equal(tradingDate('CME', Date.parse('2026-10-11T23:30:00Z')), '2026-10-12');
});

test('tape: append, encode/decode with continuation base, gap fill with boundary de-duplication', () => {
  const t = new Tape(2);
  for (const [time, tick, size, side] of [[10, 100, 1, 1], [20, 101, 2, -1], [20, 101, 2, -1], [30, 99, 5, 0]]) t.push(time, tick, size, side);
  assert.equal(t.length, 4); assert.equal(t.volume, 10); assert.equal(t.buyVolume, 1); assert.equal(t.sellVolume, 4);
  const copy = new Tape(); copy.decode(t.encode(0, 2)); copy.decode(t.encode(2, 4), t.time[1], t.tick[1]);
  assert.deepEqual([...copy.time.subarray(0, 4)], [10, 20, 20, 30]); assert.deepEqual([...copy.tick.subarray(0, 4)], [100, 101, 101, 99]);
  assert.equal(t.lowerBound(20), 1); assert.equal(t.lowerBound(25), 3);
  // Live tape starts at 20 (two identical prints); history repeats one of them plus earlier rows.
  const live = new Tape(); live.push(20, 101, 2, -1); live.push(20, 101, 2, -1); live.push(30, 99, 5, 0);
  const history = [[5, 98, 1, 1], [10, 100, 1, 1], [20, 101, 2, -1], [20, 101, 2, -1], [20, 101, 2, -1], [25, 100, 3, 1]];
  const fill = selectGap(history, live, 0);
  assert.deepEqual(fill.map(r => r[0]), [5, 10, 20]); // exactly one extra boundary print survives
  live.insert(0, fill); assert.equal(live.length, 6); assert.deepEqual([...live.time.subarray(0, 6)], [5, 10, 20, 20, 20, 30]);
  // Reconnect gap: trades between index 2 and 3 of a tape.
  const g = new Tape(); for (const r of [[1, 1, 1, 1], [2, 1, 1, 1], [9, 1, 1, 1]]) g.push(...r);
  assert.deepEqual(selectGap([[1, 1, 1, 1], [2, 1, 1, 1], [3, 1, 1, 1], [8, 1, 1, 1], [9, 1, 1, 1], [10, 1, 1, 1]], g, 2).map(r => r[0]), [3, 8]);
});

test('price book: image, level updates, removals, drain and best prices', () => {
  const b = new PriceBook();
  b.image([[100, 5, 2], [99, 7, 3]], [[101, 4, 1], [102, 9, 2]]);
  assert.equal(b.bestBid(), 100); assert.equal(b.bestAsk(), 101);
  b.drain();
  b.set(0, 100, 0); b.set(1, 101, 6, 2); b.set(0, -3, 1); // negative ticks (negative prices) are valid
  assert.equal(b.bestBid(), 99); assert.deepEqual(b.drain().sort(), [[0, -3, 1, 0], [0, 100, 0, 0], [1, 101, 6, 2]].sort()); // [side, tick, size, orders]
  assert.deepEqual(b.snapshot().asks, [[101, 6, 2], [102, 9, 2]]);
});

test('order book: rebuild race prefers live updates, incremental level totals, priority order', () => {
  const o = new OrderBook();
  o.beginRebuild();
  o.apply('C', 'a', 0, 100, 3, '5', 1); // live update arrives during rebuild
  o.apply('I', 'a', 0, 100, 9, '5', 0); // stale image row for the same order is ignored
  o.apply('I', 'b', 0, 100, 4, '18446744073709551610', 0);
  o.apply('I', 'c', 1, 102, 6, '7', 0);
  o.endRebuild();
  assert.equal(o.bidSize.get(100), 7); assert.equal(o.bidCount.get(100), 2); assert.equal(o.askSize.get(102), 6);
  o.apply('C', 'b', 0, 101, 4, '20', 2); // price change moves the order
  assert.equal(o.bidSize.get(100), 3); assert.equal(o.bidSize.get(101), 4);
  o.apply('X', 'a', 0, 0, -1, '', 3); assert.equal(o.bidSize.has(100), false);
  o.apply('C', 'c', 1, 102, -1, '7', 4); assert.equal(o.askSize.get(102), 6, 'absent size keeps previous');
  assert.ok(priorityCompare('9', '10') < 0 && priorityCompare('18446744073709551610', '18446744073709551609') > 0);
  assert.deepEqual(o.level(1, 102).map(r => r.id), ['c']);
});

test('heatmap: keyframes + deltas decode to the sampled state; trimming restarts at a keyframe', () => {
  const s = new HeatSeries(100, 50, 10);
  const states = [];
  for (let i = 0; i < 130; i++) {
    const levels = [[100, i % 7, 0], [101, 0, 3 + (i % 3)], [100 + (i % 15), 0, 9]];
    const want = new Map(); for (const [t, b, a] of levels) if (t >= 90 && t <= 110) { const prev = want.get(t) || [0, 0]; want.set(t, [b || prev[0], a || prev[1]]); }
    s.sample(i * 100, levels, 100); states.push(want);
  }
  assert.ok(s.columns.length <= 50 && s.columns[0].k === 1 && s.base > 0);
  const cursor = new HeatCursor();
  s.columns.forEach((col, j) => {
    const got = cursor.apply(col), want = states[s.base + j];
    const norm = m => [...m].filter(([, v]) => v[0] || v[1]).map(([t, v]) => t + ':' + v[0] + ':' + v[1]).sort().join(',');
    assert.equal(norm(got), norm(want), 'column ' + (s.base + j));
  });
  assert.ok(s.since(s.end - 3)[0].k === 1 && s.since(s.end - 3).length <= KEY_EVERY + 3);
});

test('simulator → market: MBO and MBP agree, BBO matches the book, every print has its aggressor', () => {
  let now = Date.UTC(2026, 9, 12, 15, 0) * 1000;
  const sim = new Simulator({ clock: () => now, historyHours: 0.2, seed: 3 });
  const market = new Market('CME:ESZ6');
  sim.onLine(l => { if (l[0] === 'HTE') market.mergeHistory(); else if (l[1] === 'CME:ESZ6') market.apply(l); });
  market.openHistoryWindow();
  sim.send({ op: 'sub', id: 1, ex: 'CME', sym: 'ESZ6', depth: true, mbo: true });
  sim.send({ op: 'trades', id: 2, ex: 'CME', sym: 'ESZ6' });
  const historyTrades = market.tape.length; assert.ok(historyTrades > 1000);
  for (let i = 0; i < 300; i++) { now += 100000; sim.pump(now); }
  assert.ok(market.tape.length > historyTrades);
  for (const [t, size] of market.book.bids) assert.equal(market.mbo.bidSize.get(t), size);
  for (const [t, size] of market.book.asks) assert.equal(market.mbo.askSize.get(t), size);
  assert.equal(market.bbo.bid, market.book.bestBid()); assert.equal(market.bbo.ask, market.book.bestAsk());
  let unknown = 0; for (let i = 0; i < market.tape.length; i++) if (!market.tape.side[i]) unknown++;
  assert.equal(unknown, 0);
  for (let i = 1; i < market.tape.length; i++) assert.ok(market.tape.time[i] >= market.tape.time[i - 1]);
});

test('recorder round trip and replay reproduce the live market exactly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-rec-'));
  try {
    let now = Date.UTC(2026, 9, 12, 15, 0) * 1000;
    const sim = new Simulator({ clock: () => now, historyHours: 0.05, seed: 9 });
    const recorder = new Recorder(root), live = new Market('CME:NQZ6');
    let receive = now;
    sim.onLine(l => { if (messageKey(l) === 'CME:NQZ6' || l[0] === 'HTE') recorder.write('sim', l, receive++); if (l[0] === 'HTE') live.mergeHistory(); else if (l[1] === 'CME:NQZ6') live.apply(l); });
    live.openHistoryWindow();
    sim.send({ op: 'sub', id: 1, ex: 'CME', sym: 'NQZ6', depth: true, mbo: true });
    sim.send({ op: 'trades', id: 2, ex: 'CME', sym: 'NQZ6' });
    for (let i = 0; i < 100; i++) { now += 100000; receive = now; sim.pump(now); }
    await recorder.close();
    const replay = new Market('CME:NQZ6');
    const day = new Date(Date.UTC(2026, 9, 12)).toISOString().slice(0, 10);
    for await (const line of readRecorded(root, day, 'sim', 'CME:NQZ6')) { const m = line.slice(1); if (m[0] === 'HTE') replay.mergeHistory(); else replay.apply(m); }
    assert.equal(replay.tape.length, live.tape.length);
    assert.equal(replay.tape.volume, live.tape.volume);
    assert.deepEqual([...replay.book.bids].sort(), [...live.book.bids].sort());
    assert.deepEqual([...replay.mbo.askSize].sort(), [...live.mbo.askSize].sort());
    const catalog = await recorder.catalog();
    assert.equal(catalog[0].source, 'sim'); assert.ok(catalog[0].bytes > 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('recorder retention prunes whole days beyond the horizon and over the size cap, never today', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-ret-'));
  try {
    const rec = new Recorder(root, { retentionDays: 30, maxBytes: 1 });
    const day = d => Date.UTC(2026, 9, d, 12) * 1000;
    for (const d of [1, 5, 12]) rec.write('sim', ['T', 'CME:ESZ6', 'U', day(d), 1, 1, 'B', '', '', '', day(d), 0, 0, 0], day(d));
    await rec.close();
    const result = await rec.prune(Date.UTC(2026, 9, 12, 13));
    assert.deepEqual(result.removed.sort(), ['2026-10-01', '2026-10-05']);
    assert.deepEqual((await rec.catalog()).map(c => c.day), ['2026-10-12']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
