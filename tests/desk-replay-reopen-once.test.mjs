// GPT FIX11 checkpoint (Oct 13): after a restart, sessions replay-2, replay-3 and replay-4 were all opened from ONE saved
// replay (replay-1), and the two original Replay controls ended on different ones (4 and 2). The operator's Reopen click
// count is unknown, so the cause of that run is not established. Reproduced here independently over the desk's public
// protocol: two Reopen requests for the same saved replay before the first one finishes opened TWO sessions, each
// claiming to replace replay-1; a Reopen of a replay that was itself open opened a third. Now the desk answers every
// Reopen of one saved replay with the ONE replay that replaced it (joined / alreadyReopened), refuses to "reopen" a
// replay that is open, and leaves other saved replays (even with the same instruments) independent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { H13, A, B, temp, trade, recordLines, deskFor, shutdown, client } from './helpers/replay-fixtures.mjs';

const MIN = 60e6, range = { source: 'sim', fromUs: H13, toUs: H13 + 3600e6 - 1 };
async function recording(root) {
  const lines = [];
  for (let m = 1; m < 50; m++) for (const [i, k] of [A, B].entries()) lines.push([H13 + m * MIN + i, trade(k, H13 + m * MIN + i, 6000 + m, 1 + i, 'B')]);
  await recordLines(join(root, 'live-store'), lines);
}
/** Desk 1 leaves two saved sessions with the SAME instruments at different positions; desk 2 is the restart. */
async function restarted(runtime) {
  await recording(runtime);
  const d1 = deskFor(runtime);
  const x = await d1.openReplay({ ...range, keys: [A, B], speed: 5 }), y = await d1.openReplay({ ...range, keys: [A, B], speed: 2 });
  await d1.controlReplay({ id: x.id, action: 'seek', value: H13 + 20 * MIN }); await d1.controlReplay({ id: y.id, action: 'seek', value: H13 + 30 * MIN });
  await d1.persistReplays(); await shutdown(d1);
  return deskFor(runtime);
}
const groups = d => d.status().replays.map(r => r.group).sort();

test('two concurrent Reopen requests for one saved replay open ONE session; both callers get it', async () => {
  const runtime = await temp(); let d2;
  try {
    d2 = await restarted(runtime);
    const c1 = client(d2), c2 = client(d2);
    const [r1, r2] = await Promise.all([c1.call('replay-reopen', { group: 'replay-1' }), c2.call('replay-reopen', { group: 'replay-1' })]);
    assert.equal(r1.ok, true, JSON.stringify(r1)); assert.equal(r2.ok, true, JSON.stringify(r2));
    assert.equal(r1.group, r2.group, 'both requests answered with the same replay');
    assert.deepEqual(groups(d2), [r1.group], 'exactly one session was opened');
    assert.deepEqual(r1.replaced, ['replay-1']);
    assert.equal([r1.joined, r2.joined].filter(Boolean).length, 1, 'the second request joined the first');
    assert.equal(r1.clockUs, H13 + 20 * MIN); assert.equal(d2.status().replays[0].speed, 5);
    // A third request after it finished (a late click, another control, a retry): the same replay, nothing opened.
    const r3 = await c1.call('replay-reopen', { group: 'replay-1' });
    assert.equal(r3.ok, true); assert.equal(r3.group, r1.group); assert.equal(r3.alreadyReopened, true); assert.deepEqual(r3.ids, r1.ids);
    assert.deepEqual(groups(d2), [r1.group]);
    // "Reopening" the replay that is open is refused (it would be a second session claiming to replace an open one).
    const r4 = await c2.call('replay-reopen', { group: r1.group });
    assert.equal(r4.ok, false); assert.match(r4.error, /is open/);
    assert.deepEqual(groups(d2), [r1.group]);
    // The other saved replay with the SAME instruments reopens on its own, at its own position and speed.
    const ry = await c2.call('replay-reopen', { group: 'replay-2' });
    assert.equal(ry.ok, true); assert.notEqual(ry.group, r1.group); assert.deepEqual(ry.replaced, ['replay-2']);
    assert.equal(ry.clockUs, H13 + 30 * MIN);
    assert.equal(d2.status().replays.find(r => r.group === ry.group).speed, 2);
    assert.equal(groups(d2).length, 2);
    const saved = await d2.savedReplays();
    assert.deepEqual(saved.map(s => [s.group, s.replaced]).sort(), [[r1.group, ['replay-1']], [ry.group, ['replay-2']]].sort(), 'one saved entry per session, no stray copies');
  } finally { if (d2) await shutdown(d2); await rm(runtime, { recursive: true, force: true }); }
});

test('a Reopen that fails is not remembered: a later request tries again', async () => {
  const runtime = await temp(); let d2;
  try {
    d2 = await restarted(runtime);
    const c = client(d2);
    const bad = await c.call('replay-reopen', { group: 'replay-9' });
    assert.equal(bad.ok, false); assert.match(bad.error, /Unknown saved replay/);
    const ok = await c.call('replay-reopen', { group: 'replay-1' });
    assert.equal(ok.ok, true); assert.equal(ok.joined, undefined); assert.deepEqual(ok.replaced, ['replay-1']);
  } finally { if (d2) await shutdown(d2); await rm(runtime, { recursive: true, force: true }); }
});

// GPT FIX12 review (Oct 14): the shortcuts above answered ok after shutdown had begun — reproduced over the public handler:
// replay-1 reopened as replay-2, stop() started (held at its checkpoint write), then a Reopen of replay-1 replied
// ok/alreadyReopened/replay-2. Now every Reopen is refused at once while the desk is stopping, before every shortcut.
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Error(what + ': no reply within ' + ms + ' ms')), ms))]);

test('while the desk is stopping, a Reopen of an already reopened replay is refused at once (not answered ok/alreadyReopened)', async () => {
  const runtime = await temp(); let d2;
  try {
    d2 = await restarted(runtime);
    const c = client(d2);
    const first = await c.call('replay-reopen', { group: 'replay-1' });
    assert.equal(first.ok, true);
    // Hold the shutdown inside its checkpoint write: stopping is set, the replay is still registered.
    let release, entered; const gate = new Promise(r => { release = r; }), inside = new Promise(r => { entered = r; });
    const write = d2.writeCheckpointFile.bind(d2);
    d2.writeCheckpointFile = async (...a) => { entered(); await gate; return write(...a); };
    const stopping = d2.stop(); await inside;
    assert.equal(d2.stopping, true);
    try {
      const again = await withTimeout(c.call('replay-reopen', { group: 'replay-1' }), 1000, 'already-reopened during stop');
      assert.equal(again.ok, false, JSON.stringify(again)); assert.equal(again.error, 'The desk is stopping');
      assert.equal(again.alreadyReopened, undefined); assert.equal(again.group, undefined);
      const other = await withTimeout(c.call('replay-reopen', { group: 'replay-2' }), 1000, 'other saved replay during stop');
      assert.equal(other.ok, false); assert.equal(other.error, 'The desk is stopping', 'a fresh saved replay is refused as before');
    } finally { release(); }
    const report = await stopping;
    assert.deepEqual(report.replays, { open: 1, checkpointsWritten: 1 }, 'the shutdown still saves the reopened replay and its checkpoint');
    d2 = null;
  } finally { if (d2) await shutdown(d2); await rm(runtime, { recursive: true, force: true }); }
});

test('while the desk is stopping, a repeated Reopen does not join one still running: refused at once', async () => {
  const runtime = await temp(); let d2;
  try {
    d2 = await restarted(runtime);
    const c1 = client(d2), c2 = client(d2);
    // Hold the first Reopen inside its run (reading its durable checkpoint), before it opens anything.
    let release, entered; const gate = new Promise(r => { release = r; }), inside = new Promise(r => { entered = r; });
    const read = d2.readDurableCheckpoint.bind(d2);
    d2.readDurableCheckpoint = async (...a) => { entered(); await gate; return read(...a); };
    const firstReply = c1.call('replay-reopen', { group: 'replay-1' });
    await inside;
    // Before shutdown a repeat would join it (deduplication, test 1); now shutdown begins.
    const stopping = d2.stop();
    assert.equal(d2.stopping, true);
    let repeat;
    try { repeat = await withTimeout(c2.call('replay-reopen', { group: 'replay-1' }), 1000, 'in-flight join during stop'); }
    finally { release(); }
    assert.equal(repeat.ok, false, JSON.stringify(repeat)); assert.equal(repeat.error, 'The desk is stopping'); assert.equal(repeat.joined, undefined);
    const first = await firstReply;
    assert.equal(first.ok, false, 'the running Reopen itself stops at the boundary: ' + JSON.stringify(first)); assert.match(first.error, /The desk is stopping/);
    await stopping;
    assert.deepEqual(d2.status().replays, [], 'nothing was opened after shutdown began');
    d2 = null;
  } finally { if (d2) await shutdown(d2); await rm(runtime, { recursive: true, force: true }); }
});
