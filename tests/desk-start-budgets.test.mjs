// perf/start-and-live-budgets (plan batch 4): budgets right after a desk start.
// F15.06 — keyframe seek in the first minutes after a start (desk: 4.1–4.9 s to state vs 2 s; 0.78 s once up). Every part of
// it that waits for the event loop paid one busy iteration per dependent step:
//   - a keyframe file read in 512 KiB pieces and decompressed in 4 MiB output chunks (30+ dependent callbacks per instrument):
//     now one read and one output chunk each (keyframes.mjs readWholeFile, decompressKeyframeBody; same bytes);
//   - the states were decoded in key order, the largest file (MNQ) first: now in the order the reads finish (same states);
//   - the seek's reply waited for the saved-replay list's ~9 asynchronous file steps: now a few KB written synchronously.
// F19.08 — live budgets right after a restart: twelve back-fill merges took turns piece by piece, so every market's live
// lines (held from its HTE to its merge's end) waited about as long as all twelve; now one merge at a time, smallest
// waiting first (DeskService.mergeLane), each with the result it had alone. Stall evidence: stalls over 1 s are logged
// with long timer jobs, source line bursts and GC time (StallWatch.measure / runningBetween), also in /api/desk/metrics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import * as kf from '../server/desk/keyframes.mjs';
import { decompressBody, compressBody } from '../server/desk/checkpoint.mjs';
import { StallWatch } from '../server/desk/stall-watch.mjs';
import { HubMetrics } from '../server/desk/hub-metrics.mjs';
import { A, B, H13, temp, deskFor, shutdown, digests, sameState, recordSimulated } from './helpers/replay-fixtures.mjs';

process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const MIN = 60e6;
const busy = ms => { const t = performance.now(); while (performance.now() - t < ms); };
/** Event-loop iterations `fn` (async) takes while every iteration also carries `hogMs` of other main-thread work. */
async function iterations(fn, hogMs = 5) {
  let n = 0, stop = false;
  const hog = (async () => { while (!stop) { busy(hogMs); n++; await new Promise(r => setImmediate(r)); } })();
  await new Promise(r => setImmediate(r));
  const n0 = n, value = await fn(); const used = n - n0;
  stop = true; await hog;
  return { value, used };
}

test('F15.06: a keyframe file is read in one read and decompressed in one chunk: a few event-loop iterations, same bytes', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    // 20 MB of state bytes that do not compress (the file is as large as the state: many 512 KiB reads before).
    const raw = randomBytes(20 << 20);
    const ctx = kf.keyframeContext({ source: 'sim', key: A, fromUs: H13, gridUs: 250e3, includeConditionTrades: true, heatHalfWindow: 400, signals: null });
    const identity = { version: 1, listings: [], segments: [] };
    assert.ok(await kf.writeKeyframe(store, ctx, { atUs: H13 + MIN, firstUs: H13, consumed: 5, lastUs: H13 + MIN, nextGridUs: H13 + MIN, identity, raw }) > 20e6);
    const { value: got, used } = await iterations(() => kf.readKeyframeRaw(store, ctx, H13 + MIN), 30);
    assert.ok(Buffer.from(got.raw).equals(raw), 'the same state bytes');
    assert.equal(got.position.consumed, 5);
    // Before: fs.readFile's 40 reads of 512 KiB and 4 MiB output chunks of the framing and the state: 50+ iterations.
    assert.ok(used <= 12, 'event-loop iterations to read one keyframe: ' + used);
    // The whole-file read: the same bytes as fs.readFile.
    const p = join(runtime, 'x.bin'); await writeFile(p, raw.subarray(0, 3_000_001));
    assert.ok((await kf.readWholeFile(p)).equals(await readFile(p)));
    // A keyframe body with no recorded size (written before this batch, or from a compressed body) decompresses the same.
    const packed = await compressBody(Buffer.alloc(9_000_000, 7));
    assert.ok((await kf.decompressKeyframeBody(packed.codec, packed.body, null)).equals(await decompressBody(packed.codec, packed.body)));
    assert.ok((await kf.decompressKeyframeBody(packed.codec, packed.body, 9_000_000)).equals(Buffer.alloc(9_000_000, 7)));
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('F15.06: a keyframe seek gives the same state as before; its states load in read-completion order, in key order', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    const d = deskFor(runtime), range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
    const o = await d.openReplay(range), r = d.replays.get(o.group);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs - 2 * MIN });
    await d.controlReplay({ id: o.id, action: 'pause' }); while (r.keyframeBusy) await r.keyframeWrite;
    const want = digests(d, r), at = r.session.clockUs;
    await d.controlReplay({ id: o.id, action: 'close' });
    const o2 = await d.openReplay(range), r2 = d.replays.get(o2.group);
    const t0 = performance.now(); await d.controlReplay({ id: o2.id, action: 'seek', value: at });
    const replyMs = performance.now() - t0;
    assert.equal(r2.lastSeek.kind, 'keyframe');
    sameState(digests(d, r2), want);
    // The reply follows the seek's own time closely (it waited for the saved-replay list's file steps before).
    assert.ok(replyMs - r2.lastSeek.ms < 250, 'reply ' + Math.round(replyMs) + ' ms, seek ' + r2.lastSeek.ms + ' ms');
    // loadKeyframeStates directly: the states of each instrument, in key order, equal to reading each keyframe on its own.
    const ctxs = range.keys.map(k => d.keyframeContextFor(r2, k)), states = await d.loadKeyframeStates(store, ctxs, at);
    for (const [i, c] of ctxs.entries()) {
      const one = await kf.readKeyframe(store, c, at);
      assert.equal(states[i].key, range.keys[i]);
      assert.deepEqual(Object.keys(states[i]).sort(), Object.keys(one.state).sort());
      assert.equal(states[i].tape.length, one.state.tape.length);
    }
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('F15.06: saving the replay list takes no event-loop iterations of its own (it ran ~9 dependent file steps); same file; failures still reported', async () => {
  const runtime = await temp();
  try {
    const d = deskFor(runtime);
    await d.saveReplays();
    const { used } = await iterations(() => d.saveReplays(), 20);
    assert.ok(used <= 1, 'iterations for one save: ' + used);
    assert.deepEqual(JSON.parse(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8')), { version: 2, sessions: [] });
    await writeFile(join(runtime, 'desk', 'replays.json'), '{"version":2,"sessions":"x"}');
    await assert.rejects(d.saveReplays(), /damaged/);
    assert.equal(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8'), '{"version":2,"sessions":"x"}', 'a damaged list is left as it is');
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

/** A live market with a history window of `rows` back-fill rows after 2,000 live prints. */
function backfilled(d, i, rows) {
  const base = Date.parse('2026-10-22T13:30:00Z') * 1000, key = 'CME:L' + i + 'Z6', m = d.marketFor('sim|' + key, {});
  for (let k = 0; k < 2000; k++) m.apply(['T', key, 'U', base + 3600e6 + k * 1000, 6000, 1, 'B', '', '', '', base + 3600e6 + k * 1000 + 5, 0, 0, 0]);
  m.openHistoryWindow(m.tape.length, 77);
  for (let k = rows - 1; k >= 0; k--) m.apply(['T', key, 'H', base + k * 10000, 6000 + (k % 40) * 0.25, 1 + (k % 5), k % 2 ? 'B' : 'S', 'a' + k, 'p' + k, '', base + 3600e6, 0, 0, 77]);
  return m;
}

test('F19.08: large live merges run one at a time, the smallest waiting one next; each result is what it is alone; lines wait in order', async () => {
  const d = deskFor('/nonexistent-unused'), ref = deskFor('/nonexistent-unused');
  // Alone (the reference): each market merged at once.
  const sizes = [400_000, 300_000, 60_000, 150_000];
  const want = sizes.map((n, i) => { const m = backfilled(ref, i, n); m.mergeHistory(77, 0); return m.stateDigest(); });
  const markets = sizes.map((n, i) => backfilled(d, i, n));
  const pieces = []; // which market each merge piece belonged to, in order
  for (const [i, m] of markets.entries()) { const steps = m.mergeSteps.bind(m); m.mergeSteps = function* (...a) { const g = steps(...a); let r; while (!(r = g.next()).done) { pieces.push(i); yield r.value; } return r.value; }; }
  const done = [];
  markets.forEach((m, i) => { d.handle('sim', ['HTE', 77, m.key, 0]); m.merging.then(() => done.push(i)); });
  // A live print for market 3 while it waits: queued, applied after its merge, in order.
  const key3 = markets[3].key, late = ['T', key3, 'U', Date.parse('2026-10-22T15:00:00Z') * 1000, 6001, 3, 'S', '', '', '', Date.parse('2026-10-22T15:00:00Z') * 1000 + 5, 0, 0, 0];
  d.handle('sim', late);
  assert.equal(markets[3].tape.length, 2000, 'a waiting market is unchanged (its lines wait in its queue)');
  while (markets.some(m => m.merging || m.mergeQueue)) await new Promise(r => setTimeout(r, 5));
  // The first HTE's merge starts at once; then smallest first: 60,000, 150,000, 300,000.
  assert.deepEqual(done, [0, 2, 3, 1]);
  // Never interleaved: each merge's pieces are contiguous.
  const runs = pieces.filter((x, k) => k === 0 || pieces[k - 1] !== x);
  assert.deepEqual(runs, [0, 2, 3, 1], 'merge pieces ran one merge at a time: ' + runs.join(','));
  for (const [i, m] of markets.entries()) {
    if (i === 3) { assert.equal(m.tape.length, 2000 + sizes[3] + 1); continue; }
    assert.equal(m.stateDigest(), want[i], 'market ' + i + ' merged as alone');
  }
  assert.equal(d.mergesWaiting(), 0);
});

test('F19.08: stall evidence — long timer jobs, source line bursts and GC time are named; the desk logs every stall over 1 s', async () => {
  let now = 1000; const lines = [];
  const w = new StallWatch({ thresholdMs: 1000, now: () => now, log: l => lines.push(l), heap: () => 300 * 1048576 });
  now = 1250; assert.equal(w.check(), null);
  w.measure('flush', () => { now += 1100; });       // a 1,100 ms flush
  w.measure('status broadcast', () => { now += 20; }); // short: not named
  w.noteGc(now - 400, 300);                           // 300 ms of GC inside the stall
  now += 250;
  const s = w.check();
  assert.equal(s.ms, 1120); assert.deepEqual(s.running, ['flush 1,100 ms']); assert.equal(s.gcMs, 300);
  assert.equal(lines.at(-1), '[desk] event loop stalled 1,120 ms (running: flush 1,100 ms; GC 300 ms) heap 300 MB');
  // The desk's own watch: stalls over 1 s (the budget), not 2 s.
  const d = deskFor('/nonexistent-unused'); assert.equal(d.stallWatch.thresholdMs, 1000);
  // A burst of source lines that held the loop ≥ 100 ms is named with its line count.
  d.stallWatch.now = () => performance.now();
  const t0 = performance.now(); d.handle = () => busy(1); for (let i = 0; i < 120; i++) d.handleTimed('rithmic', ['X']);
  await Promise.resolve();
  const named = d.stallWatch.runningBetween(t0 - 1, performance.now()).running;
  assert.ok(named.some(x => /^rithmic lines 120 \(\d{3}(,\d{3})? ms\)$/.test(x)), named.join(' | '));
  // /api/desk/metrics stall entries carry what ran (HubMetrics reads the desk's StallWatch).
  const m = new HubMetrics({ desk: { markets: new Map(), replays: new Map(), sourceStatus: {}, stallWatch: { runningBetween: () => ({ running: ['rithmic history merge CME:NQZ6'], gcMs: 120 }) } }, stallMs: 50, everyMs: 10 }).start();
  try { busy(120); await new Promise(r => setTimeout(r, 40)); } finally { m.stop(); }
  const st = m.snapshot().eventLoop.stalls.at(-1);
  assert.ok(st && st.ms >= 50, JSON.stringify(st)); assert.deepEqual(st.running, ['rithmic history merge CME:NQZ6']); assert.equal(st.gcMs, 120);
});
