// Persisted replay keyframes (item 4 step 3): a later replay of the same range resumes from the keyframes an earlier
// one wrote, and reaches exactly the state a cold replay reaches. Every comparison is against a replay that used no
// keyframe (full state digest plus the signal engine's state).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile, readdir, cp as copyDir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import v8 from 'node:v8';
import { Recorder } from '../server/desk/recorder.mjs';
import { keyframeTimes, readKeyframe, enforceDerivedBudget, keyframeContext, contextHash, REPLAY_ENGINE_VERSION } from '../server/desk/keyframes.mjs';
import { seekIndexPath } from '../server/desk/seek-index.mjs';
import { H13, A, B, temp, deskFor, deskWithoutKeyframes, shutdown, digests, sameState } from './helpers/replay-fixtures.mjs';

const HOUR = 3600e6, MIN = 60e6, DAY = '2026-10-06';
const at = (m, s = 0) => H13 + m * MIN + s * 1e6;
const T = (key, us, n, bump = 0) => ['T', key, 'U', us, (key === A ? 6000 : 21000) + (n % 5) * 0.25, 1 + (n % 4) + bump, n % 3 ? 'B' : 'S', key[4] + Math.floor(n / 3), '', '', us, 0, 0, 0];

/** A and B, one print each per second 13:00:01–13:19:59, gzip flushed every 30 lines (restart points for the seek index). */
async function record(store, bump = 0, only = null) {
  const rec = new Recorder(store);
  for (let k = 1; k < 1200; k++) {
    for (const key of only ? [only] : [A, B]) rec.write('sim', T(key, at(0, k), k, bump), at(0, k));
    if (k % 30 === 0) await rec.flush();
  }
  await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
}
const RANGE = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR - 1 };
const signalsOf = (d, r) => r.ids.map(id => JSON.stringify(d.markets.get(id).signals.snapshot()));
async function seekTo(d, targetUs, range = RANGE) {
  const o = await d.openReplay(range), r = d.replays.get(o.group);
  await d.controlReplay({ id: o.id, action: 'seek', value: targetUs });
  await r.keyframeWrite; // write-behind started by the seek
  return { o, r };
}
const ctxs = (d, r) => r.opts.keys.map(k => d.keyframeContextFor(r, k));

async function withRecording(fn) {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try { await record(store); await fn(runtime, store); } finally { await rm(runtime, { recursive: true, force: true }); }
}
/** The cold reference at 13:17 with keyframes switched off. */
async function coldAt(runtime, targetUs, range = RANGE) {
  const d = deskFor(runtime); d.settings.replayKeyframes = false;
  const { r } = await seekTo(d, targetUs, range);
  const out = { digests: digests(d, r), signals: signalsOf(d, r), lines: r.session.lines };
  await shutdown(d); return out;
}

test('test 1: keyframes written after a seek are used by a later replay of the range, which reaches the cold state', async () => {
  await withRecording(async (runtime, store) => {
    const cold = await coldAt(runtime, at(17));
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17));
    try {
      assert.deepEqual(a.r.keyframeResult && [a.r.keyframeResult.written > 0, a.r.keyframeError ?? null], [true, null]);
      for (const c of ctxs(d1, a.r)) assert.deepEqual(await keyframeTimes(store, c), [at(5), at(10), at(15)]);
      assert.ok((await stat(seekIndexPath(store, DAY, 'sim', A, '13.ndjson.gz'))).size > 0, 'the segment the keyframes point into is seek-indexed');
      sameState(digests(d1, a.r), cold.digests); // the replay that wrote them is unaffected
    } finally { await shutdown(d1); }
    // A new desk (as after a restart), a new replay of the same range: resumed from the 13:15 keyframe.
    const d2 = deskFor(runtime), b = await seekTo(d2, at(17));
    try {
      assert.equal(b.r.lastRebuild?.from, 'keyframe');
      assert.equal(b.r.lastRebuild.fromCheckpointUs, at(15));
      assert.equal(b.r.session.lines, cold.lines);
      sameState(digests(d2, b.r), cold.digests);
      assert.deepEqual(signalsOf(d2, b.r), cold.signals);
      // Back to 13:07 (the 13:05 keyframe or the in-memory checkpoint) and forward again: still the cold states.
      await d2.controlReplay({ id: b.o.id, action: 'seek', value: at(7) });
      sameState(digests(d2, b.r), (await coldAt(runtime, at(7))).digests);
      await d2.controlReplay({ id: b.o.id, action: 'seek', value: at(17) });
      sameState(digests(d2, b.r), cold.digests);
    } finally { await shutdown(d2); }
  });
});

test('test 2: a keyframe whose recording bytes changed is refused, deleted, and the replay is rebuilt correctly', async () => {
  await withRecording(async (runtime, store) => {
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17)); const c = ctxs(d1, a.r); await shutdown(d1);
    const shaOf = async () => (await readKeyframe(store, c[0], at(15)))?.identity.segments.map(x => x.sha256).join();
    const oldSha = await shaOf();
    // A's 13:00 segment is replaced by a different recording (sizes changed): every keyframe's A bytes now differ.
    const dir = join(store, DAY, 'sim', 'CME_ESZ6');
    for (const n of await readdir(dir)) await rm(join(dir, n));
    await record(store, 1, A);
    const cold = await coldAt(runtime, at(17));
    const d2 = deskFor(runtime), b = await seekTo(d2, at(17));
    try {
      assert.notEqual(b.r.lastRebuild?.from, 'keyframe');
      sameState(digests(d2, b.r), cold.digests);
      // The refused 13:15 keyframe was deleted (an existing keyframe is never overwritten), and this replay wrote a new one
      // from the new bytes.
      assert.ok(oldSha && (await shaOf()) && (await shaOf()) !== oldSha);
    } finally { await shutdown(d2); }
  });
});

test('test 3: a keyframe of another context is not used (settings, range start, engine version)', async () => {
  await withRecording(async (runtime, store) => {
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17)); const c = ctxs(d1, a.r); await shutdown(d1);
    // Other market settings: not used.
    const d2 = deskFor(runtime); d2.settings.heatHalfWindow = 200;
    const b = await seekTo(d2, at(17));
    try { assert.notEqual(b.r.lastRebuild?.from, 'keyframe'); } finally { await shutdown(d2); }
    // Another range start: not used.
    const d3 = deskFor(runtime), c3 = await seekTo(d3, at(17), { ...RANGE, fromUs: H13 + 1e6 });
    try { assert.notEqual(c3.r.lastRebuild?.from, 'keyframe'); } finally { await shutdown(d3); }
    // The engine version is part of the context, and a file whose stored context differs is never read as a keyframe.
    assert.equal(c[0].engine, REPLAY_ENGINE_VERSION);
    assert.notDeepEqual(keyframeContext({ ...c[0], engine: undefined }), { ...c[0], engine: REPLAY_ENGINE_VERSION + 1 });
    const file = join(store, '..', 'live-store-derived', DAY, 'sim', 'CME_ESZ6', 'keyframes');
    const path = join(file, contextHash(c[0]), at(15) + '.kf'), kf = v8.deserialize(gunzipSync(await readFile(path)));
    kf.context.engine = REPLAY_ENGINE_VERSION + 1; await writeFile(path, gzipSync(v8.serialize(kf)));
    assert.equal(await readKeyframe(store, c[0], at(15)), null);
  });
});

test('test 4: a time at which one instrument has no keyframe is skipped for an older complete time', async () => {
  await withRecording(async (runtime, store) => {
    const cold = await coldAt(runtime, at(17));
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17)); await shutdown(d1);
    const dir = join(store, '..', 'live-store-derived', DAY, 'sim', 'CME_NQZ6', 'keyframes');
    await rm(join(dir, contextHash(ctxs(d1, a.r)[1]), at(15) + '.kf'));
    const d2 = deskFor(runtime), b = await seekTo(d2, at(17));
    try {
      assert.equal(b.r.lastRebuild?.from, 'keyframe');
      assert.equal(b.r.lastRebuild.fromCheckpointUs, at(10));
      sameState(digests(d2, b.r), cold.digests);
    } finally { await shutdown(d2); }
    void a;
  });
});

test('test 6: the derived budget removes older days, then thins keyframes; prune removes derived days with their recordings; raw files untouched', async () => {
  await withRecording(async (runtime, store) => {
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17)); const c = ctxs(d1, a.r); await shutdown(d1);
    const derived = join(runtime, 'live-store-derived');
    const rawHash = async () => { const h = createHash('sha256'); for (const k of ['CME_ESZ6', 'CME_NQZ6']) for (const n of (await readdir(join(store, DAY, 'sim', k))).sort()) h.update(n).update(await readFile(join(store, DAY, 'sim', k, n))); return h.digest('hex'); };
    const before = await rawHash();
    await copyDir(join(derived, DAY), join(derived, '2026-10-05'), { recursive: true }); // an older derived day
    const size = async d => { let t = 0; const walk = async p => { for (const e of await readdir(p, { withFileTypes: true })) { if (e.isDirectory()) await walk(join(p, e.name)); else t += (await stat(join(p, e.name))).size; } }; await walk(d); return t; };
    const oneDay = await size(join(derived, DAY));
    let res = await enforceDerivedBudget(store, oneDay + 10);
    assert.deepEqual(res.removedDays, ['2026-10-05']);
    assert.deepEqual(await keyframeTimes(store, c[0]), [at(5), at(10), at(15)]);
    res = await enforceDerivedBudget(store, oneDay - 10); // the newest day alone is over: keyframes thinned to 10-minute spacing
    assert.equal(res.spacingUs, 600e6);
    assert.deepEqual(await keyframeTimes(store, c[0]), [at(10)]);
    assert.equal(await rawHash(), before, 'recordings are never touched by the budget');
    // Retention: a pruned recording day takes its derived files with it.
    const rec = new Recorder(store, { retentionDays: 1 });
    const pruned = await rec.prune(Date.UTC(2026, 9, 20));
    assert.deepEqual(pruned.removed, [DAY]);
    assert.deepEqual(await readdir(derived), []);
  });
});

test('a reopen that rebuilt cold writes its keyframes, so the next reopen of that position resumes from one', async () => {
  await withRecording(async (runtime, store) => {
    const cold = await coldAt(runtime, at(17, 30));
    // Saved at 13:17:30 by a desk with keyframes off: no durable checkpoint (never paused), no keyframes.
    const d0 = deskWithoutKeyframes(runtime), a = await seekTo(d0, at(17, 30)); await shutdown(d0);
    const c = ctxs(deskFor(runtime), a.r);
    for (const x of c) assert.deepEqual(await keyframeTimes(store, x), []);
    // First reopen: rebuilt cold; its advance took checkpoints, which are now written behind.
    const d1 = deskFor(runtime), re1 = await d1.reopenSaved(a.r.group), r1 = d1.replays.get(re1.group);
    try {
      assert.equal(r1.restoredFrom, 'replay');
      await r1.keyframeWrite;
      assert.equal(r1.keyframeError ?? null, null);
      for (const x of c) assert.deepEqual(await keyframeTimes(store, x), [at(5), at(10), at(15)]);
    } finally { await shutdown(d1); }
    // Second reopen (the group the first one became): from the 13:15 keyframe, exactly the saved position.
    const d2 = deskFor(runtime), re2 = await d2.reopenSaved(re1.group), r2 = d2.replays.get(re2.group);
    try {
      assert.equal(r2.restoredFrom, 'keyframe');
      assert.equal(r2.session.lines, cold.lines);
      assert.equal(r2.session.clockUs, at(17, 30));
      sameState(digests(d2, r2), cold.digests);
    } finally { await shutdown(d2); }
  });
});

test('test 7: a saved replay without its own checkpoint reopens at its exact position from a keyframe', async () => {
  await withRecording(async (runtime) => {
    const cold = await coldAt(runtime, at(17, 30));
    const d1 = deskFor(runtime), a = await seekTo(d1, at(17, 30)); // saved at 13:17:30 (no pause: no durable checkpoint)
    await shutdown(d1);
    const d2 = deskFor(runtime);
    try {
      const re = await d2.reopenSaved(a.r.group);
      const r = d2.replays.get(re.group);
      assert.match(re.checkpoint, /^not used/);
      assert.equal(r.restoredFrom, 'keyframe');
      assert.equal(r.session.lines, cold.lines);
      assert.equal(r.session.clockUs, at(17, 30));
      sameState(digests(d2, r), cold.digests);
    } finally { await shutdown(d2); }
  });
});
