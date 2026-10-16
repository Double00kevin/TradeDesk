// Desk shutdown and replay persistence share one boundary (GPT FIX6 review, Oct 12). Once stop() begins, no replay
// request may start, restart or create a replay: requests arriving while shutdown waits for an earlier checkpoint
// write are refused, and controls queued before stop() that have not started yet are refused at their turn. Work
// already running finishes first and is captured. A persistence failure never skips the replay close, GEX close,
// source stops, recorder close or client close: every step runs, and stop() then rejects with every failure named.
// All requests go through the public message handler. Sources, recorder and GEX are harmless counters; no process,
// bridge or provider is started or stopped. Expected values are written out by hand from the recorded fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { H13, A, temp, trade, recordLines, deskFor, shutdown, client } from './helpers/replay-fixtures.mjs';

const t = H13 + 600e6, range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 1200e6 };
const lines = () => [[t, trade(A, t, 6000, 2, 'B')], [t + 1e6, trade(A, t + 1e6, 6000.25, 3, 'S')], [t + 10e6, trade(A, t + 10e6, 6000.5, 7, 'B')]];
const vol = (d, id) => d.markets.get(id).tape.volume;
const lastTime = (d, id) => { const tp = d.markets.get(id).tape; return tp.length ? tp.time[tp.length - 1] : null; };
const tick = () => new Promise(f => setImmediate(f));
const ckpt = (runtime, group) => join(runtime, 'desk', 'replay-checkpoints', group + '.ckpt');
const STOPPING = /desk is stopping/;
/** Fail promptly instead of hanging the run: a promise that has not settled within `ms` rejects. */
const within = (p, ms = 5000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Error('not settled within ' + ms + ' ms')), ms).unref())]);

/** Replace the desk's sources, recorder and GEX with counters (and optional failures). */
function stubLifecycle(d, fail = {}) {
  const n = { sourceStops: 0, recorderCloses: 0, gexCloses: 0, clientCloses: 0 };
  d.sources.clear();
  d.sources.set('stub-a', { stop: async () => { n.sourceStops++; if (fail.source) throw Error('stub source stop failed'); } });
  d.sources.set('stub-b', { stop: async () => { n.sourceStops++; } });
  d.recorder = { close: async () => { n.recorderCloses++; } };
  d.gex.close = () => { n.gexCloses++; };
  for (const c of d.clients) c.ws.close = () => { n.clientCloses++; };
  return n;
}
/** Hold the first durable checkpoint FILE write (after its capture), until released. */
function holdFileWrite(d) {
  let release = null, entered; const inside = new Promise(r => { entered = r; }), real = d.writeCheckpointFile.bind(d);
  let first = true;
  d.writeCheckpointFile = async (...a) => { if (first) { first = false; entered(); await new Promise(r => { release = r; }); } return real(...a); };
  return { inside, release: () => release?.() };
}
/** Open a replay at 13:10:02 (5 contracts) through the public handler. */
async function openAt(d, ops, at = t + 2e6) {
  const o = await ops.call('replay-open', range); assert.equal(o.ok, true, o.error);
  const s = await ops.call('replay', { id: o.id, action: 'seek', value: at }); assert.equal(s.ok, true, s.error);
  return o;
}
async function reopen(runtime, group) {
  const re = deskFor(runtime), saved = (await re.savedReplays()).find(x => x.group === group);
  const reply = await re.reopenReplay(saved);
  const fresh = deskFor(runtime), fo = await fresh.openReplay({ ...range, position: saved });
  const out = { saved, checkpoint: reply.checkpoint, volume: vol(re, reply.id), freshVolume: vol(fresh, fo.id), lastTime: lastTime(re, reply.id) };
  await shutdown(re, fresh); return out;
}

test('GPT FIX6 case: Play while shutdown waits for a held scheduled write is refused; cleanup runs; the checkpoint keeps 13:10:02 / 5', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openAt(d, ops), r = d.replayFor(o.id);
    const hold = holdFileWrite(d);
    d.scheduleDurableCheckpoint(r, 0); await hold.inside; // the scheduled save captured 13:10:02 and is writing
    const n = stubLifecycle(d);
    const stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message);
    await tick(); await tick();
    assert.equal(d.stopping, true);
    const play = await ops.call('replay', { id: o.id, action: 'play' });
    assert.equal(play.ok, false); assert.match(play.error, STOPPING);
    assert.notEqual(r.session.state, 'playing');
    hold.release();
    assert.equal(await stopping, 'stopped');
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    assert.equal(vol(d, o.id), 5, 'Play never ran');
    const x = await reopen(runtime, o.group);
    assert.deepEqual([x.saved.clockUs, x.saved.lines, x.checkpoint, x.volume, x.freshVolume, x.lastTime], [t + 2e6, 2, 'used', 5, 5, t + 1e6]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('every replay request is refused once stopping begins: Play, Pause, Speed, Step, Seek, Close, open and reopen; the saved entry and its checkpoint stay as they were', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    // An earlier desk run left replay X saved with its checkpoint.
    const d0 = deskFor(runtime), ops0 = client(d0), x0 = await openAt(d0, ops0); await d0.persistReplays(); await shutdown(d0);
    const xBytes = await readFile(ckpt(runtime, x0.group)), listBefore = await readFile(join(runtime, 'desk', 'replays.json'), 'utf8');
    const d = deskFor(runtime), ops = client(d), y = await openAt(d, ops), ry = d.replayFor(y.id);
    const hold = holdFileWrite(d);
    d.scheduleDurableCheckpoint(ry, 0); await hold.inside;
    const n = stubLifecycle(d), stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message);
    await tick(); await tick();
    const replies = {};
    for (const [action, value] of [['play'], ['pause'], ['speed', 4], ['step', { seconds: 10 }], ['seek', t + 15e6], ['close']]) replies[action] = await ops.call('replay', { id: y.id, action, value });
    replies.open = await ops.call('replay-open', range);
    replies.reopen = await ops.call('replay-reopen', { group: x0.group });
    for (const [k, v] of Object.entries(replies)) { assert.equal(v.ok, false, k); assert.match(v.error, STOPPING, k); }
    assert.deepEqual([d.replays.size, [...d.markets.keys()].filter(id => id.startsWith('replay-')).length], [1, 1], 'nothing opened');
    hold.release();
    assert.equal(await stopping, 'stopped');
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    assert.deepEqual([ry.session.speed, ry.session.clockUs, vol(d, y.id)], [1, t + 2e6, 5], 'no control ran');
    assert.deepEqual(await readFile(ckpt(runtime, x0.group)), xBytes, 'X checkpoint untouched (a reopen would have removed it)');
    const saved = JSON.parse(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8')).sessions;
    assert.deepEqual(saved.map(s => s.group).sort(), [x0.group, y.group].sort(), 'Y kept (Close refused), X kept, nothing new');
    assert.equal(JSON.parse(listBefore).sessions.find(s => s.group === x0.group).lines, saved.find(s => s.group === x0.group).lines);
    const yx = await reopen(runtime, y.group);
    assert.deepEqual([yx.saved.clockUs, yx.checkpoint, yx.volume, yx.freshVolume], [t + 2e6, 'used', 5, 5]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('controls queued before stop(): the running one finishes and is captured; the queued ones are refused at their turn', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openAt(d, ops), r = d.replayFor(o.id);
    // Hold the Step inside the session (it has started: it is the running control).
    let release, entered; const inside = new Promise(f => { entered = f; }), realStep = r.session.step.bind(r.session);
    r.session.step = async v => { entered(); await new Promise(f => { release = f; }); return realStep(v); };
    const step = ops.call('replay', { id: o.id, action: 'step', value: { seconds: 10 } }); await inside;
    const queued = ['play', 'speed', 'seek', 'close'].map(action => ops.call('replay', { id: o.id, action, value: action === 'speed' ? 4 : action === 'seek' ? t + 15e6 : undefined }));
    await tick();
    const n = stubLifecycle(d), stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message);
    await tick(); await tick();
    const late = await ops.call('replay', { id: o.id, action: 'play' });
    assert.match(late.error, STOPPING);
    release();
    const st = await step; assert.equal(st.ok, true, st.error); assert.equal(st.clockUs, t + 12e6);
    for (const [i, q] of (await Promise.all(queued)).entries()) { assert.equal(q.ok, false, String(i)); assert.match(q.error, STOPPING); }
    assert.equal(await stopping, 'stopped');
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    assert.deepEqual([r.session.speed, r.session.state === 'playing', vol(d, o.id)], [1, false, 12]);
    const x = await reopen(runtime, o.group);
    assert.deepEqual([x.saved.clockUs, x.checkpoint, x.volume, x.freshVolume, x.lastTime], [t + 12e6, 'used', 12, 12, t + 10e6]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a Close already running when stop() begins: stop() waits for it (held write), then no saved entry, no checkpoint and no late write remain', async () => {
  const runtime = await temp(); let hold = null; const pending = [];
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), o = await openAt(d, ops), r = d.replayFor(o.id);
    await d.persistReplays(); // saved, with its checkpoint (13:10:02 / 5)
    assert.ok((await stat(ckpt(runtime, o.group))).size > 0);
    assert.equal((await deskFor(runtime).savedReplays()).some(x => x.group === o.group), true);
    hold = holdFileWrite(d);
    d.scheduleDurableCheckpoint(r, 0); await hold.inside; // another checkpoint write, held
    const close = ops.call('replay', { id: o.id, action: 'close' }); pending.push(close); await tick(); await tick(); // running: it waits for the held write
    const n = stubLifecycle(d); let settled = false;
    const stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message).finally(() => { settled = true; }); pending.push(stopping);
    await new Promise(f => setTimeout(f, 100));
    assert.equal(settled, false, 'stop() has not completed while the Close is still running');
    assert.deepEqual(n, { sourceStops: 0, recorderCloses: 0, gexCloses: 0, clientCloses: 0 }, 'no cleanup step ran before the Close finished');
    hold.release();
    const c = await within(close); assert.equal(c.ok, true, c.error);
    assert.equal(await within(stopping), 'stopped');
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    const left = async () => [await stat(ckpt(runtime, o.group)).then(() => 'checkpoint', () => null), (await deskFor(runtime).savedReplays()).some(x => x.group === o.group) ? 'saved entry' : null,
      ...(await readdir(join(runtime, 'desk', 'replay-checkpoints')).catch(() => [])).filter(f => f.endsWith('.tmp'))].filter(Boolean);
    assert.deepEqual(await left(), [], 'nothing of the closed replay remains when stop() resolves');
    await new Promise(f => setTimeout(f, 100));
    assert.deepEqual(await left(), [], 'and no late write brings it back');
  } finally { // release held work and let it finish (bounded) before removing the folder, so a failure is reported as itself
    hold?.release(); await Promise.allSettled(pending.map(p => within(p))); await rm(runtime, { recursive: true, force: true });
  }
});

test('an open still being built when stop() begins is discarded: refused, no replay or market left, nothing saved', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d);
    let release, entered; const inside = new Promise(f => { entered = f; }), realBuild = d.buildReplay.bind(d);
    d.buildReplay = async (...a) => { entered(); await new Promise(f => { release = f; }); return realBuild(...a); };
    const opening = ops.call('replay-open', range); await inside;
    const n = stubLifecycle(d), stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message);
    assert.equal(await stopping, 'stopped');
    release();
    const o = await opening; assert.equal(o.ok, false); assert.match(o.error, STOPPING);
    assert.deepEqual([d.replays.size, [...d.markets.keys()].filter(id => id.startsWith('replay-')).length], [0, 0]);
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    assert.deepEqual(await deskFor(runtime).savedReplays(), []);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('two replays: Play on either is refused while one write is held; both checkpoints keep their paused positions', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), lines());
    const d = deskFor(runtime), ops = client(d), x = await openAt(d, ops), y = await openAt(d, ops, t + 500e3), rx = d.replayFor(x.id);
    const hold = holdFileWrite(d);
    d.scheduleDurableCheckpoint(rx, 0); await hold.inside;
    const n = stubLifecycle(d), stopping = d.stop().then(() => 'stopped', e => 'rejected: ' + e.message);
    await tick(); await tick();
    for (const id of [x.id, y.id]) assert.match((await ops.call('replay', { id, action: 'play' })).error, STOPPING);
    hold.release();
    assert.equal(await stopping, 'stopped');
    assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 });
    const a = await reopen(runtime, x.group), b = await reopen(runtime, y.group);
    assert.deepEqual([a.saved.clockUs, a.checkpoint, a.volume, a.freshVolume], [t + 2e6, 'used', 5, 5]);
    assert.deepEqual([b.saved.clockUs, b.checkpoint, b.volume, b.freshVolume], [t + 500e3, 'used', 2, 2]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('persistence failures never skip cleanup and stay visible: failed write, failed capture, failed list save, failed source stop', async () => {
  for (const kind of ['write', 'capture', 'list', 'source']) {
    const runtime = await temp();
    try {
      await recordLines(join(runtime, 'live-store'), lines());
      const d = deskFor(runtime), ops = client(d), x = await openAt(d, ops), y = await openAt(d, ops, t + 500e3), ry = d.replayFor(y.id);
      if (kind === 'list') await d.saveReplays(); // a saved list exists before the failing disk
      const listBefore = kind === 'list' ? await readFile(join(runtime, 'desk', 'replays.json'), 'utf8') : null;
      if (kind === 'write') { const real = d.writeCheckpointFile.bind(d); d.writeCheckpointFile = async (p, b) => { if (p.includes(y.group + '.ckpt')) throw Object.assign(Error('no space'), { code: 'ENOSPC' }); return real(p, b); }; }
      if (kind === 'capture') { const real = d.captureCheckpoint.bind(d); d.captureCheckpoint = r => { if (r === ry) throw Error('stub capture failure'); return real(r); }; }
      if (kind === 'list') d.writeReplaysFile = async () => { throw Object.assign(Error('no space'), { code: 'ENOSPC' }); };
      const n = stubLifecycle(d, { source: kind === 'source' });
      const err = await d.stop().then(() => null, e => e.message);
      const expected = { write: new RegExp(y.group + '.*could not be written \\(ENOSPC\\)'), capture: new RegExp(y.group + '.*stub capture failure'), list: /replay sessions not saved.*could not be saved \(ENOSPC\)/, source: /source stub-a.*stub source stop failed/ }[kind];
      assert.match(String(err), expected, kind + ': the failure is reported by stop()');
      assert.deepEqual(n, { sourceStops: 2, recorderCloses: 1, gexCloses: 1, clientCloses: 1 }, kind + ': every cleanup step ran');
      assert.equal(ry.session.state === 'playing', false);
      // The other replay is persisted regardless; the failed one is never reported as saved.
      assert.ok((await stat(ckpt(runtime, x.group))).size > 0, kind + ': X checkpoint written');
      if (kind === 'write' || kind === 'capture') {
        await assert.rejects(stat(ckpt(runtime, y.group)), { code: 'ENOENT' }, kind);
        assert.ok(ry.durableError, kind + ': the replay keeps its error');
        const b = await reopen(runtime, y.group); // saved at its position; rebuilt by replay (no checkpoint)
        assert.deepEqual([b.saved.clockUs, b.checkpoint, b.volume, b.freshVolume], [t + 500e3, 'not used: no checkpoint on disk', 2, 2]);
      }
      if (kind === 'list') assert.equal(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8'), listBefore, 'list file left as it was');
      if (kind === 'source') assert.equal((await reopen(runtime, y.group)).checkpoint, 'used');
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});
