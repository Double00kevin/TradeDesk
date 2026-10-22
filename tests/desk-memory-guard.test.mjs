// Hub memory guard (batch fix/launcher-supervision; docs/DEFINITIONS.md "Resource budgets": post-GC heap <= 2 GB).
//  * A replay that is paused (or ended) with no window viewing it for 10 minutes releases its in-memory state: it leaves the
//    open list, keeps its saved entry at its exact position and an on-disk checkpoint, and Reopen restores it exactly as
//    after a desk restart (same volume as a fresh replay to that position).
//  * New replays (open and reopen) are refused above 1.9 GB post-GC heap with a clear message; HubMetrics warns in
//    server.log above 1.6 GB post-GC (once, then at most every 10 minutes while it stays above).
// All requests go through the public message handler; no process, bridge or provider is started. Expected values are
// written out by hand from the recorded fixture (2 + 3 contracts by 13:10:02).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { H13, A, temp, trade, recordLines, deskFor, shutdown, client } from './helpers/replay-fixtures.mjs';
import { REPLAY_IDLE_RELEASE_MS } from '../server/desk/service.mjs';
import { HubMetrics, HEAP_WARN_BYTES, HEAP_REFUSE_BYTES, HEAP_WARN_EVERY_MS } from '../server/desk/hub-metrics.mjs';

const GB = 1024 ** 3, MIN = 60e3;
const t = H13 + 600e6, range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 1200e6 };
const lines = () => [[t, trade(A, t, 6000, 2, 'B')], [t + 1e6, trade(A, t + 1e6, 6000.25, 3, 'S')], [t + 10e6, trade(A, t + 10e6, 6000.5, 7, 'B')]];
const vol = (d, id) => d.markets.get(id).tape.volume;
/** A second public-protocol window that can watch markets. */
function watcher(d) { return client(d); }
async function openPaused(d, ops) {
  const o = await ops.call('replay-open', range); assert.equal(o.ok, true, o.error);
  const s = await ops.call('replay', { id: o.id, action: 'seek', value: t + 2e6 }); assert.equal(s.ok, true, s.error);
  const p = await ops.call('replay', { id: o.id, action: 'pause' }); assert.equal(p.ok, true, p.error);
  return o;
}
/** Run the idle check at `now`, then wait for any release it started. */
async function idleCheck(d, now) { d.releaseIdleReplays(now); for (const r of [...d.replays.values()]) await r.lock; await d.replayWrites; }

test('a paused replay nobody views is released after 10 minutes: saved at its position with a checkpoint; Reopen restores 5 contracts at 13:10:02', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openPaused(d, ops);
    assert.equal(vol(d, o.id), 5);
    const t0 = 1_000_000;
    await idleCheck(d, t0);
    await idleCheck(d, t0 + REPLAY_IDLE_RELEASE_MS - 1);
    assert.equal(d.replays.has(o.group), true, 'not released before 10 minutes');
    await idleCheck(d, t0 + REPLAY_IDLE_RELEASE_MS);
    assert.equal(d.replays.has(o.group), false, 'released at 10 minutes');
    assert.equal(d.markets.has(o.id), false, 'its markets are gone from memory');
    assert.equal(d.replaysReleased, 1);
    const saved = (await d.savedReplays()).find(x => x.group === o.group);
    assert.deepEqual([saved.clockUs, saved.lines], [t + 2e6, 2]);
    assert.ok((await stat(join(runtime, 'desk', 'replay-checkpoints', o.group + '.ckpt'))).size > 0, 'checkpoint written');
    const re = await ops.call('replay-reopen', { group: o.group });
    assert.equal(re.ok, true, re.error);
    assert.equal(re.checkpoint, 'used');
    assert.deepEqual([re.clockUs, vol(d, re.id)], [t + 2e6, 5]);
    const fresh = deskFor(runtime), fo = await fresh.openReplay({ ...range, position: saved });
    assert.equal(vol(fresh, fo.id), 5, 'same as a fresh replay to that position');
    await shutdown(d, fresh);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a viewed or playing replay is never released; the idle clock restarts when it is viewed again', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openPaused(d, ops);
    const view = watcher(d), w = await view.call('watch', { id: o.id }); assert.equal(w.ok, true, w.error);
    const t0 = 5_000_000;
    await idleCheck(d, t0); await idleCheck(d, t0 + 3 * REPLAY_IDLE_RELEASE_MS);
    assert.equal(d.replays.has(o.group), true, 'watched: kept');
    await view.call('unwatch', { id: o.id });
    await idleCheck(d, t0 + 3 * REPLAY_IDLE_RELEASE_MS + MIN); // idle from here
    await idleCheck(d, t0 + 3 * REPLAY_IDLE_RELEASE_MS + MIN + REPLAY_IDLE_RELEASE_MS - 1);
    assert.equal(d.replays.has(o.group), true, 'the idle period counts from when the last viewer left');
    const play = await ops.call('replay', { id: o.id, action: 'play' }); assert.equal(play.ok, true, play.error);
    await idleCheck(d, t0 + 10 * REPLAY_IDLE_RELEASE_MS);
    assert.equal(d.replays.has(o.group), true, 'playing: kept');
    await ops.call('replay', { id: o.id, action: 'pause' });
    await idleCheck(d, t0 + 11 * REPLAY_IDLE_RELEASE_MS);
    assert.equal(d.replays.has(o.group), true, 'paused again: a new 10-minute period');
    await idleCheck(d, t0 + 12 * REPLAY_IDLE_RELEASE_MS);
    assert.equal(d.replays.has(o.group), false);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a release whose checkpoint cannot be written keeps the replay open (nothing lost) and says why', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openPaused(d, ops);
    await d.replays.get(o.group).durableWrite;
    d.writeCheckpointFile = async () => { throw Object.assign(Error('disk full'), { code: 'ENOSPC' }); };
    const errors = [], real = console.error; console.error = m => errors.push(String(m));
    try { await idleCheck(d, 0); await idleCheck(d, REPLAY_IDLE_RELEASE_MS); } finally { console.error = real; }
    assert.equal(d.replays.has(o.group), true);
    assert.equal(vol(d, o.id), 5);
    assert.ok(errors.some(e => e.includes(o.group + ' idle release failed (kept open)') && e.includes('ENOSPC')), errors.join('\n'));
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('new replays are refused above 1.9 GB post-GC heap, with a clear message; admitted at or below it', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d);
    let after = 1.95 * GB, now = 2.1 * GB;
    d.heapAfterGc = () => after; d.memorySource = () => ({ heapUsed: now, rss: 2.6 * GB });
    const warns = [], real = console.warn; console.warn = m => warns.push(String(m));
    let o;
    try { o = await ops.call('replay-open', range); } finally { console.warn = real; }
    assert.equal(o.ok, false);
    assert.equal(o.error, 'Not opening a replay: the desk server is using 1,997 MB of memory after garbage collection, above the 1,946 MB limit for new replays (budget 2,048 MB). Close a replay you are not using (paused replays nobody views are released after 10 minutes) and try again.');
    assert.ok(warns.some(w => w.startsWith('[desk] Not opening a replay')));
    const re = await ops.call('replay-reopen', { group: 'replay-9' });
    assert.equal(re.ok, false); assert.match(re.error, /^Not opening a replay/);
    // The heap in use now is never below the live heap: under the limit it admits even if the last post-GC figure was higher.
    now = HEAP_REFUSE_BYTES - 1;
    o = await ops.call('replay-open', range); assert.equal(o.ok, true, o.error);
    after = HEAP_REFUSE_BYTES; now = 2.5 * GB;
    const o2 = await ops.call('replay-open', range); assert.equal(o2.ok, true, 'exactly at the limit: admitted');
    assert.equal(d.replaysRefused, 2);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('HubMetrics warns above 1.6 GB post-GC heap once, again after 10 minutes while above, and anew after it fell below', () => {
  let at = 0; const warned = [];
  const m = new HubMetrics({ now: () => at, warn: x => warned.push(x), memory: () => ({ heapUsed: 0, rss: 0 }) });
  m.afterGc({ heapUsed: HEAP_WARN_BYTES, rss: 2 * GB }); assert.equal(warned.length, 0, 'at the level: no warning');
  m.afterGc({ heapUsed: 1.7 * GB, rss: 2.6 * GB });
  assert.deepEqual(warned, ['[hub] heap after garbage collection is 1,741 MB (RSS 2,662 MB): above the 1,638 MB warning level of the 2,048 MB budget; new replays are refused above 1,946 MB (close replays you are not using; paused replays nobody views are released after 10 minutes)']);
  at += HEAP_WARN_EVERY_MS - 1; m.afterGc({ heapUsed: 1.8 * GB, rss: 2.7 * GB }); assert.equal(warned.length, 1);
  at += 1; m.afterGc({ heapUsed: 1.8 * GB, rss: 2.7 * GB }); assert.equal(warned.length, 2);
  at += 1000; m.afterGc({ heapUsed: 1.0 * GB, rss: 2.0 * GB }); m.afterGc({ heapUsed: 1.65 * GB, rss: 2.0 * GB }); assert.equal(warned.length, 3);
  assert.equal(m.postGcHeap(), 1.65 * GB);
  assert.equal(m.heapWarnings, 3);
  assert.deepEqual(Object.keys(m.brief()), ['atMs', 'heapUsed', 'rss', 'postGcHeap', 'postGcAtMs', 'peakRss', 'peakPostGcHeap']);
});
