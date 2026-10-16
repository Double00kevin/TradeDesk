// Durable replay checkpoints describe one consistent position (GPT FIX5 review, Oct 12): the saved clock, the market
// state and the recording identity are captured together, from the bytes the state was actually built from.
//  1. Recording rewritten AFTER the replay applied it but BEFORE the checkpoint was written (5 vs 21 contracts).
//  2. A scheduled save whose write is held while Play / Step / Seek / Close / shutdown run: no later trade may enter
//     a checkpoint labelled with the earlier position.
//  3. Kept in-memory checkpoints are not reused for a seek after the recording changed under them.
// Expected values are written out by hand from the recorded fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { hourFile } from '../server/desk/recorder.mjs';
import { H13, A, temp, trade, recordLines, deskFor, shutdown, nextMessage } from './helpers/replay-fixtures.mjs';

const t = H13 + 600e6, range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 1200e6 };
const rows = list => list.map(([time, size, price]) => [time, trade(A, time, price, size, 'B')]);
const stored = list => gzipSync(rows(list).map(([time, m]) => JSON.stringify([time, ...m]) + '\n').join(''), { level: 0 });
const vol = (d, id) => d.markets.get(id).tape.volume;
const lastTime = (d, id) => { const tp = d.markets.get(id).tape; return tp.length ? tp.time[tp.length - 1] : null; };
async function reopenAndFresh(runtime, group, rng = range) {
  const re = deskFor(runtime), saved = (await re.savedReplays()).find(x => x.group === group), reply = await re.reopenReplay(saved);
  const fresh = deskFor(runtime), fo = await fresh.openReplay({ ...rng, position: saved });
  const out = { saved, checkpoint: reply.checkpoint, volume: vol(re, reply.id), freshVolume: vol(fresh, fo.id), lastTime: lastTime(re, reply.id), next: nextMessage(re.replayFor(reply.id)), freshNext: nextMessage(fresh.replayFor(fo.id)) };
  await shutdown(re, fresh); return out;
}
/**
 * Hold the durable save as early as it can be held once it has started: in the old (FIX5) writer, its segment
 * hashing (after it took the position, before it copied the state); otherwise the whole write, which receives the
 * capture made in the control queue — anything not captured by then is read after the hold, with Play applied.
 */
function holdWriter(d) {
  let release = null, entered; const inside = new Promise(r => { entered = r; });
  const name = typeof d.segmentHash === 'function' ? 'segmentHash' : 'writeDurableCheckpoint', real = d[name].bind(d);
  let first = true;
  d[name] = async (...a) => { if (first) { first = false; entered(); await new Promise(r => { release = r; }); } return real(...a); }; // only the first call is held
  return { inside, release: () => release?.() };
}

test('recording rewritten before the checkpoint is written: refused, rebuilt from the recording as it is (21 = fresh 21)', async () => {
  const runtime = await temp();
  try {
    const store = join(runtime, 'live-store'), file = hourFile(store, '2026-10-06', 'sim', A, 13);
    await recordLines(store, rows([[t, 2, 6000], [t + 1e6, 3, 6000.25]]));
    const d = deskFor(runtime), o = await d.openReplay(range);
    await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 });
    assert.equal(vol(d, o.id), 5);
    await writeFile(file, stored([[t, 8, 6000], [t + 1e6, 13, 6000.25]])); // after the replay applied it, before any checkpoint
    await d.persistReplays(); await shutdown(d);
    const r = await reopenAndFresh(runtime, o.group);
    assert.deepEqual([r.checkpoint, r.volume, r.freshVolume], ['not used: recording changed since the checkpoint', 21, 21]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('scheduled save held while Play applies a later trade: the checkpoint keeps the paused position and its state (5 contracts, nothing after 13:10:02)', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), rows([[t, 2, 6000], [t + 1e6, 3, 6000.25], [t + 10e6, 7, 6000.5]]));
    const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
    await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 }); await d.controlReplay({ id: o.id, action: 'speed', value: 300 });
    const hold = holdWriter(d);
    d.scheduleDurableCheckpoint(r, 0); await hold.inside;
    await d.controlReplay({ id: o.id, action: 'play' });
    for (let i = 0; i < 400 && vol(d, o.id) !== 12; i++) await new Promise(f => setTimeout(f, 5));
    assert.equal(vol(d, o.id), 12, 'Play applied the 7-lot while the write was held');
    r.session.pause(); // the fixture stops without saving a newer position (as a crash would)
    hold.release(); await r.durableWrite; await shutdown(d);
    const x = await reopenAndFresh(runtime, o.group);
    assert.equal(x.saved.clockUs, t + 2e6); assert.equal(x.saved.lines, 2);
    assert.deepEqual([x.checkpoint, x.volume, x.freshVolume, x.lastTime], ['used', 5, 5, t + 1e6]);
    assert.equal(x.next, x.freshNext);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('scheduled save held while Step, Seek, Close or shutdown run: never a later state under an earlier position; Close leaves no checkpoint', async () => {
  for (const [label, act] of [
    ['step', (d, o) => d.controlReplay({ id: o.id, action: 'step', value: { seconds: 10 } })],
    ['seek', (d, o) => d.controlReplay({ id: o.id, action: 'seek', value: t + 15e6 })],
    ['shutdown', d => d.persistReplays()],
    ['close', (d, o) => d.controlReplay({ id: o.id, action: 'close' })],
  ]) {
    const runtime = await temp();
    try {
      await recordLines(join(runtime, 'live-store'), rows([[t, 2, 6000], [t + 1e6, 3, 6000.25], [t + 10e6, 7, 6000.5]]));
      const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
      await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 });
      const hold = holdWriter(d);
      d.scheduleDurableCheckpoint(r, 0); await hold.inside;
      const acting = act(d, o); await new Promise(f => setTimeout(f, 20));
      hold.release(); await acting; await r.durableWrite;
      if (label === 'close') {
        await assert.rejects(stat(join(runtime, 'desk', 'replay-checkpoints', o.group + '.ckpt')), { code: 'ENOENT' }, label);
        assert.equal((await d.savedReplays()).some(x => x.group === o.group), false, label);
        await shutdown(d); continue;
      }
      if (label !== 'shutdown') await d.persistReplays(); // the desk stops after the action
      await shutdown(d);
      const x = await reopenAndFresh(runtime, o.group);
      assert.equal(x.volume, x.freshVolume, label + ': reopened state equals a fresh replay at the saved position');
      assert.ok(x.lastTime <= x.saved.clockUs, label + ': no trade after the saved clock');
      assert.equal(x.next, x.freshNext, label);
      assert.equal(x.volume, label === 'shutdown' ? 5 : 12, label);
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});

test('kept checkpoints are not reused for a seek after the recording changed under them; the rebuilt state is the recording as it is', async () => {
  const runtime = await temp();
  try {
    const store = join(runtime, 'live-store'), file = hourFile(store, '2026-10-06', 'sim', A, 13);
    const list = [[H13 + 60e6, 2, 6000], [H13 + 420e6, 3, 6000.25], [H13 + 720e6, 7, 6000.5]]; // 13:01, 13:07, 13:12
    await recordLines(store, rows(list));
    const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 900e6 }); // keeps checkpoints 13:05, 13:10, 13:15
    assert.deepEqual(r.checkpoints.map(c => (c.position.atUs - H13) / 60e6), [5, 10, 15]);
    // Unchanged recording: the 13:10 checkpoint is used for a seek back to 13:11.
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 660e6 });
    assert.deepEqual([r.lastRebuild.fromCheckpointUs, r.lastRebuild.refused, vol(d, o.id)], [H13 + 600e6, undefined, 5]);
    // The recording is replaced (same times, sizes 8 / 13 / 1); the next seek back must not restore the old state.
    await writeFile(file, stored([[H13 + 60e6, 8, 6000], [H13 + 420e6, 13, 6000.25], [H13 + 720e6, 1, 6000.5]]));
    // Forward to 13:15 would resume from the kept 13:15 checkpoint: refused, all kept checkpoints dropped, rebuilt from the start.
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 900e6 });
    assert.deepEqual([r.lastRebuild.fromCheckpointUs, r.lastRebuild.refused, r.lastRebuild.direction, vol(d, o.id)], [null, 'recording changed since the checkpoint', 'forward', 22]);
    assert.deepEqual(r.checkpoints.map(c => (c.position.atUs - H13) / 60e6), [5, 10, 15], 'kept again from the new bytes');
    await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 660e6 });
    assert.deepEqual([r.lastRebuild.fromCheckpointUs, r.lastRebuild.refused, vol(d, o.id)], [H13 + 600e6, undefined, 21]);
    const fresh = deskFor(runtime), fo = await fresh.openReplay(range); await fresh.controlReplay({ id: fo.id, action: 'seek', value: H13 + 660e6 });
    assert.equal(vol(d, o.id), vol(fresh, fo.id));
    await shutdown(d, fresh);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('around reuse: a replay reopened from a checkpoint carries that checkpoint\'s identity; a rewrite before its next save is refused at the next reopen', async () => {
  const runtime = await temp();
  try {
    const store = join(runtime, 'live-store'), file = hourFile(store, '2026-10-06', 'sim', A, 13);
    await recordLines(store, rows([[t, 2, 6000], [t + 1e6, 3, 6000.25]]));
    const hour = { ...range, toUs: H13 + 3600e6 - 1 }; // a whole hour: a resumed reader skips the segment by its index (reads none of it)
    const d = deskFor(runtime), o = await d.openReplay(hour);
    await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 }); await d.persistReplays(); await shutdown(d);
    const d2 = deskFor(runtime), saved = (await d2.savedReplays()).find(x => x.group === o.group), re = await d2.reopenReplay(saved);
    assert.deepEqual([re.checkpoint, vol(d2, re.id)], ['used', 5]); // its readers skipped the hour: the identity is inherited
    assert.equal(d2.replayFor(re.id).session.trace.reads.filter(e => e.bytes > 0).length, 0, 'nothing of the segment was read again');
    await writeFile(file, stored([[t, 8, 6000], [t + 1e6, 13, 6000.25]]));
    await d2.persistReplays(); await shutdown(d2);
    const x = await reopenAndFresh(runtime, re.group, hour); // the reopened replay is saved under its own group
    assert.deepEqual([x.checkpoint, x.volume, x.freshVolume], ['not used: recording changed since the checkpoint', 21, 21]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
