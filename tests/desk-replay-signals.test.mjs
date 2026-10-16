// Replay order-flow signals follow recorded receive time (Oct 16, item 2). Live, the desk's 50 ms wall-clock flush
// closes an aggressive order idle for more than 25 ms; replay used the same wall clock, so replayed sweeps depended on
// scheduling (P0: two cold Oct 12 replays published different NQ sweeps). Replay now runs those flushes on the recorded
// receive-time axis (SignalEngine.replayTime); live is unchanged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import v8 from 'node:v8';
import { Market } from '../server/desk/market.mjs';
import { idleCloseUs } from '../server/desk/signals.mjs';
import { H13, A, temp, recordLines, deskWithoutKeyframes as deskFor, shutdown } from './helpers/replay-fixtures.mjs'; // in-memory / per-replay checkpoints only (persisted keyframes: desk-replay-keyframes.test.mjs)

const MS = 1e3, S = 1e6;
const T0 = H13 + 600 * S; // 13:10:00.000 UTC, a multiple of 50 ms
const px = tick => tick * 0.25;
/** A print with an aggressor order id; exchange time = receive time. */
const P = (us, tick, side, agg, size = 1) => [us, ['T', A, 'U', us, px(tick), size, side, agg, '', '', us, 0, 0, 0]];

/** Lines whose sweeps depend on exactly where the emulated 50 ms flushes fall. */
function sensitiveLines(t = T0) {
  return [
    P(t, 100, 'B', 'A1'), P(t + 5 * MS, 101, 'B', 'A1'), P(t + 10 * MS, 102, 'B', 'A1'),
    P(t + 49 * MS, 103, 'B', 'A1'),   // 39 ms later, but no flush closed the group (first one after +10+25 ms is at +50 ms): joins it
    P(t + 100 * MS, 104, 'B', 'A1'),  // the flush at +100 ms (first after +49+25 ms) closed it first: a new group
    P(t + 130 * MS, 99, 'S', 'B1'),   // a different aggressor closes the 1-level group
    P(t + 300 * MS, 98, 'S', 'C1'), P(t + 300 * MS, 97, 'S', 'C1'), P(t + 310 * MS, 96, 'S', 'C1'), // closed by time alone (no later print)
  ];
}
const sweeps = m => m.signals.list.filter(s => s.kind === 'sweep').map(s => [s.time, s.side, s.size, s.detail.levels, s.detail.from, s.detail.to]);
/** Everything the engine holds that is not a wall-clock artefact: published signals and the internal grouping state. */
const signalState = m => JSON.stringify({ list: m.signals.snapshot(), group: m.signals.group && { ...m.signals.group, ticks: [...m.signals.group.ticks] }, hist: [...m.signals.hist].reduce((a, n, i) => (n ? [...a, [i, n]] : a), []),
  histN: m.signals.histN, orders: [...m.signals.orders], flows: [...m.signals.flows], counts: m.signals.counts, replay: m.signals.replay });

/** Run fn with performance.now() under test control (returns wall ms). */
async function withWallClock(now, fn) {
  const real = performance.now; performance.now = now;
  try { return await fn(); } finally { performance.now = real; }
}
/** Open a replay of A over [fromUs, toUs] and seek to `targetUs`; `stress` adds desk flushes after every line and every millisecond. */
async function replayTo(runtime, fromUs, toUs, targetUs, { stress = false } = {}) {
  const desk = deskFor(runtime);
  const o = await desk.openReplay({ source: 'sim', keys: [A], fromUs, toUs });
  const r = desk.replays.get(o.group);
  let timer = null;
  if (stress) { r.session.onLine(() => desk.flush()); timer = setInterval(() => desk.flush(), 1); }
  try { await desk.controlReplay({ id: o.id, action: 'seek', value: targetUs }); } finally { clearInterval(timer); }
  return { desk, r, o, market: desk.markets.get(o.id) };
}

test('the emulated flush: an idle group closes at the first 50 ms boundary strictly more than 25 ms after its last print', () => {
  assert.equal(idleCloseUs(T0 + 10 * MS), T0 + 50 * MS);
  assert.equal(idleCloseUs(T0 + 25 * MS), T0 + 100 * MS); // exactly 25 ms at +50 ms is not "more than 25 ms"
  assert.equal(idleCloseUs(T0 + 49 * MS), T0 + 100 * MS);
});

test('two cold replays with desk timers on publish identical signals (and the expected sweeps)', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await recordLines(store, sensitiveLines());
    const range = [T0 - S, T0 + 2 * S, T0 + 2 * S];
    // Replay 1: the wall clock jumps 1 s at every reading and the desk flushes after every line and every millisecond —
    // before this change every flush closed the open group, so no multi-level sweep survived.
    let wall = 0;
    const a = await withWallClock(() => (wall += 1000), () => replayTo(runtime, ...range, { stress: true }));
    // Replay 2: ordinary timing, with the desk's 50 ms flush running.
    const b = await replayTo(runtime, ...range, { stress: false });
    try {
      assert.deepEqual(sweeps(a.market), sweeps(b.market));
      assert.equal(signalState(a.market), signalState(b.market));
      // The rule as stated: A1 joined at +49 ms (4 levels), split at +100 ms; C1 closed by the replay clock alone.
      assert.deepEqual(sweeps(b.market), [[T0, 1, 4, 4, 100, 103], [T0 + 300 * MS, -1, 3, 3, 98, 96]]);
      assert.equal(b.market.signals.group, null);
      assert.equal(a.market.signals.histN, 4); // groups A1 (4 prints), A1 (1), B1 (1), C1 (3)
    } finally { await shutdown(a.desk, b.desk); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a replay resumed from a checkpoint (in memory or on disk) publishes the same signals as a cold one', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  const t15 = H13 + 900 * S; // 13:15:00, an in-memory checkpoint time (every 5 minutes of replay time)
  try {
    const lines = [];
    for (let k = 0; k < 60; k++) lines.push(...sensitiveLines(T0 + k * 10 * S + (k % 7) * 3 * MS)); // 13:10:00 – 13:19:50
    // A group still open at the 13:15:00 checkpoint (its close would be the 13:15:00.050 flush); the next aggressor, at
    // 13:15:00.006, closes it after the checkpoint.
    lines.push(P(t15 - 40 * MS, 120, 'B', 'X9'), P(t15 - 20 * MS, 121, 'B', 'X9'), P(t15 - 5 * MS, 122, 'B', 'X9'));
    lines.sort((x, y) => x[0] - y[0]);
    await recordLines(store, lines);
    const from = T0 - S, to = H13 + 1260 * S, mid = H13 + 1020 * S; // range to 13:21:00; mid 13:17:00
    // Cold, to 13:17 and to the end.
    const coldMid = await replayTo(runtime, from, to, mid);
    const coldMidState = signalState(coldMid.market);
    await shutdown(coldMid.desk);
    let wall = 0;
    const d = await withWallClock(() => (wall += 1000), () => replayTo(runtime, from, to, to, { stress: true }));
    try {
      const coldEnd = signalState(d.market);
      assert.ok(sweeps(d.market).some(s => s[4] === 120 && s[5] === 122), 'the group open across the checkpoint is one sweep');
      // Back to 13:17: rebuilt from the 13:15 checkpoint (in memory), then forward to the end again.
      await withWallClock(() => (wall += 1000), () => d.desk.controlReplay({ id: d.o.id, action: 'seek', value: mid }));
      assert.equal(d.r.lastRebuild.fromCheckpointUs, t15);
      assert.equal(signalState(d.desk.markets.get(d.o.id)), coldMidState);
      await withWallClock(() => (wall += 1000), () => d.desk.controlReplay({ id: d.o.id, action: 'seek', value: to }));
      assert.equal(signalState(d.desk.markets.get(d.o.id)), coldEnd);
      // On disk: the 13:15 checkpoint written and read back as a durable checkpoint, resumed in a fresh desk, then to 13:17.
      const cp = d.r.checkpoints.find(c => c.position.atUs === t15);
      const group = 'replay-sig';
      await d.desk.writeDurableCheckpoint({ ...d.r, group }, { position: cp.position, speed: 1, states: cp.states, identity: cp.identity });
      const saved = { group, source: 'sim', keys: [A], fromUs: from, toUs: to, lines: cp.position.lines, clockUs: cp.position.clockUs, lastUs: cp.position.lastUs, nextGridUs: cp.position.nextGridUs };
      const d2 = deskFor(runtime), r2 = { group: 'replay-sig2', n: 99, ids: ['replay-sig2|' + A], opts: { source: 'sim', keys: [A], fromUs: from, toUs: to }, tickets: 0, latestSeek: 0, lock: Promise.resolve(), replaced: [] };
      await d2.buildReplay(r2, 1, await d2.readDurableCheckpoint(saved));
      try {
        await r2.session.seekForward(mid);
        assert.equal(signalState(d2.markets.get(r2.ids[0])), coldMidState);
      } finally { r2.session.close(); }
      // A version-1 checkpoint (signal groups stamped with the wall clock) is refused and rebuilt by replay.
      const path = join(runtime, 'desk', 'replay-checkpoints', group + '.ckpt'), old = v8.deserialize(gunzipSync(await readFile(path)));
      old.version = 1; await writeFile(path, gzipSync(v8.serialize(old), { level: 1 }));
      await assert.rejects(d2.readDurableCheckpoint(saved), /before replay signals followed recorded time/);
    } finally { await shutdown(d.desk); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('live (no replay time): signals still follow the wall clock and the desk flush, exactly as before', async () => {
  // Golden values computed with the code as it was before this change (same inputs, same wall-clock readings).
  const K = A, T = (time, tick, size, side, agg) => ['T', K, 'U', time, px(tick), size, side, agg, '', '', time, 0, 0, 0];
  let wall = 0;
  await withWallClock(() => wall, () => {
    const m = new Market(K, { signals: { absorption: 1e9 } });
    m.apply(['QI', K, 0, 0, [[px(100), 10, 1]], [[px(110), 20, 1]]]);
    const steps = [
      [0, T(1e6, 100, 1, 'B', 'A1')], [5, T(1e6, 101, 2, 'B', 'A1')], [10, T(1e6, 102, 3, 'B', 'A1')], [20, 'flush'],
      [30, T(1.03e6, 103, 1, 'B', 'A1')], [60, 'flush'],
      [100, T(2e6, 105, 1, 'B', 'B1')], [105, T(2e6, 106, 1, 'B', 'B1')], [140, 'flush'], // 35 ms idle at a flush: B1 is split
      [150, T(2.05e6, 107, 1, 'B', 'B1')], [155, T(2.05e6, 108, 1, 'B', 'B1')], [170, 'flush'],
      [200, T(3e6, 104, 2, 'S', 'C1')], [201, T(3e6, 103, 2, 'S', 'C1')], [202, T(3e6, 102, 2, 'S', 'C1')], [210, T(3.1e6, 102, 1, 'B', 'D1')], [300, 'flush'],
    ];
    for (const [w, s] of steps) { wall = w; if (s === 'flush') m.flush(); else m.apply(s); }
    assert.equal(m.signals.replay, null);
    assert.deepEqual(m.signals.list.filter(s => s.kind === 'sweep').map(s => [s.time, s.tick, s.side, s.size, s.detail.levels, s.detail.from, s.detail.to]),
      [[1000000, 103, 1, 7, 4, 100, 103], [3000000, 102, -1, 6, 3, 104, 102]]);
    assert.equal(m.signals.histN, 5);
    assert.equal(m.signals.group, null);
  });
});
