// perf/replay-seek-budgets: the faster replay paths must give exactly the states the earlier paths gave.
// - Parallel seeks (instruments replayed in worker threads) against the merged single-thread replay: state digests, print
//   source fields, signals, the replay position, and what happens after (a step).
// - The packed state encoding (keyframes, durable checkpoints, worker transfers) against the in-memory checkpoint copy.
// - The heat sampler restored from a state the earlier sampler saved; the print-field trim against tape.setMeta's.
// - A resume inside a segment without a seek index (lines counted, not parsed) against a full read.
// - Exact-position keyframes: a second replay seeking where the first one paused resumes there, at the cold state.
// - Durable checkpoints: format 3 written and used; format 2 (before this batch) still read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import v8 from 'node:v8';
import { Market, canonical, packHeatColumns, unpackHeatColumns } from '../server/desk/market.mjs';
import { Tape, TAPE_META_KEEP } from '../src/core/tape.mjs';
import { decodeState, encodeSteps, toPortable } from '../server/desk/checkpoint.mjs';
import { readRangeBatches, ReadTrace, Recorder } from '../server/desk/recorder.mjs';
import { keyframeTimes } from '../server/desk/keyframes.mjs';
import { keyframeDue } from '../server/desk/replay-worker.mjs';
import { recordSyntheticDay } from './helpers/synthetic-day.mjs';
import { H13, A, B, HOUR, temp, deskFor, deskWithoutKeyframes, shutdown, digests, sameState, recordSimulated } from './helpers/replay-fixtures.mjs';

const MIN = 60e6;
/** Everything the replay holds that a later step depends on: state digests, print fields, signals, position. */
const snapshot = (d, r) => ({ digests: digests(d, r), meta: r.ids.map(id => d.markets.get(id).metaDigest()), signals: r.ids.map(id => JSON.stringify(d.markets.get(id).signals.snapshot())), position: r.session.describe() });
function same(a, b, label) {
  sameState(a.digests, b.digests);
  assert.deepEqual(a.meta, b.meta, label + ': print source fields');
  assert.deepEqual(a.signals, b.signals, label + ': signals');
  assert.deepEqual(a.position, b.position, label + ': replay position');
}
/** Run the same seeks on two desks (single thread; parallel forced) and compare after each; returns the parallel desk's rebuild notes. */
async function compareSeeks(runtime, range, targets, { step = 0, keyframes = false } = {}) {
  const one = keyframes ? deskFor(runtime) : deskWithoutKeyframes(runtime), par = keyframes ? deskFor(runtime) : deskWithoutKeyframes(runtime);
  one.settings.replayWorkers = false; par.parallelMinLinesOverride = 0; par.replayWorkers = 2;
  const notes = [];
  try {
    const o1 = await one.openReplay(range), o2 = await par.openReplay(range), r1 = one.replays.get(o1.group), r2 = par.replays.get(o2.group);
    for (const t of targets) {
      await one.controlReplay({ id: o1.id, action: 'seek', value: t });
      await par.controlReplay({ id: o2.id, action: 'seek', value: t });
      notes.push(r2.lastRebuild?.parallel ?? null);
      same(snapshot(one, r1), snapshot(par, r2), 'seek to ' + new Date(t / 1000).toISOString());
    }
    if (step) {
      await one.controlReplay({ id: o1.id, action: 'step', value: { events: step } });
      await par.controlReplay({ id: o2.id, action: 'step', value: { events: step } });
      same(snapshot(one, r1), snapshot(par, r2), 'after a step of ' + step + ' messages');
    }
  } finally { await shutdown(one, par); }
  return notes;
}

test('parallel seek: instruments replayed in worker threads reach the merged replay exactly (forward, backward, across a recorder outage and restart)', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
    const notes = await compareSeeks(runtime, range, [H13 + 40 * MIN, H13 + 10 * MIN, endUs - 5 * MIN, endUs + 30e6], { step: 500 });
    // Every seek ran in workers (the forward ones from the current position, the backward one from the range start).
    assert.ok(notes.every(n => n && n.workers === 2 && n.lines > 0), JSON.stringify(notes));
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('parallel seek: history back-fills merged in pieces, request ids reused by restarts, a receive-time step back; keyframes written by the workers serve a later replay', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const fromUs = H13;
    // Two instruments, each with two desk restarts whose back-fill holds every trade since the range start (window rows +
    // tape rows above 50,000: merged in pieces); the second restart's window reuses the first's request id.
    for (const [i, key] of [A, B].entries()) await recordSyntheticDay(store, { key, source: 'sim', fromUs, spanUs: 2 * HOUR, lines: 200_000, seed: 30 + i, restarts: [fromUs + 40 * MIN, fromUs + 80 * MIN] });
    // A receive-time step back inside A's stream (a wall-clock correction): three lines recorded with earlier receive times.
    const rec = new Recorder(store), t = fromUs + 2 * HOUR + 10e6;
    for (const [k, us] of [[0, t], [1, t - 3e6], [2, t - 2e6], [3, t + 1e6]]) rec.write('sim', ['T', A, 'U', us, 6100 + k * 0.25, 2, 'B', 'x' + k, '', '', us, 0, 0, 0], us);
    await rec.close(); assert.equal(rec.failures, 0);
    const range = { source: 'sim', keys: [A, B], fromUs, toUs: fromUs + 3 * HOUR };
    const notes = await compareSeeks(runtime, range, [fromUs + 90 * MIN, fromUs + 2 * HOUR + 10e6 - 1, fromUs + 2 * HOUR + 30e6], { step: 50 });
    assert.ok(notes.every(n => n && n.lines >= 0), JSON.stringify(notes));
    // With keyframes on, the workers write keyframes on the way (every hour, every 5 minutes in the hour before the target);
    // a second replay of the range resumes from the newest one and still reaches the single-thread state.
    const d = deskFor(runtime); d.parallelMinLinesOverride = 0; d.replayWorkers = 2;
    try {
      const o = await d.openReplay(range); await d.controlReplay({ id: o.id, action: 'seek', value: fromUs + 100 * MIN });
      const target = fromUs + 100 * MIN, r = d.replays.get(o.group), times = await keyframeTimes(store, d.keyframeContextFor(r, A));
      const want = []; for (let g = fromUs + 5 * MIN; g <= target; g += 5 * MIN) if (keyframeDue(g, target, { everyUs: 3600e6, nearUs: 300e6, nearSpanUs: 3600e6 })) want.push(g);
      assert.deepEqual(times, want, 'every hour, and every 5 minutes in the hour before the target'); assert.equal(want.length, 12);
      const o2 = await d.openReplay(range), r2 = d.replays.get(o2.group);
      await d.controlReplay({ id: o2.id, action: 'seek', value: target });
      assert.deepEqual([r2.lastRebuild?.from, r2.lastRebuild?.fromCheckpointUs], ['keyframe', target]);
      sameState(digests(d, r2), digests(d, r));
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('packed state encoding: a full replay market decodes to exactly its checkpoint copy (heat columns, print fields, orders, signal orders)', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d.replays.get(o.group);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs });
    try {
      for (const id of r.ids) {
        const m = d.markets.get(id), copy = m.checkpoint().value, raw = m.encode();
        assert.equal(raw.subarray(0, 4).toString(), 'TDP1', 'encoded in parts');
        const back = decodeState(raw);
        assert.ok(back instanceof Market && back.tape instanceof Tape);
        assert.ok(m.coarse.columns.length > 1000 && m.tape.meta.size > 64 && m.mbo.orders.size > 64, 'the packed fields are exercised');
        assert.equal(canonical(back), canonical(copy), id + ': decoded state equals the checkpoint copy');
        assert.equal(Market.adopt(back).stateDigest(), m.stateDigest());
        // A copy encodes the same way (keyframes from kept checkpoints) and decodes to the same state.
        assert.equal(canonical(decodeState(copy.encode())), canonical(copy));
      }
      // Parts never share objects: a state whose part fields share one falls back to one part, losing nothing.
      const shared = { x: 1 }, state = { a: { s: shared }, b: { s: shared } }, steps = encodeSteps(state, {}, ['a', 'b']);
      let s; do s = steps.next(); while (!s.done);
      const back = decodeState(s.value);
      assert.notEqual(s.value.subarray(0, 4).toString(), 'TDP1'); assert.equal(back.a.s, back.b.s);
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('heat sampler: a market restored from a state the earlier sampler saved (previous column in the series maps) continues exactly', () => {
  let seed = 99; const rnd = n => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
  // One fixed sequence of book changes, applied the same way to every market that takes it.
  const steps = Array.from({ length: 600 }, () => ({ last: 1000 + rnd(9), ops: Array.from({ length: 10 }, () => [rnd(4), 1000 + (rnd(2) ? 1 : -1) * (1 + rnd(60)), rnd(4) === 0 ? null : rnd(40)]) }));
  const apply = (m, { last, ops }) => { for (const [w, tick, v] of ops) { const map = [m.book.bids, m.book.asks, m.mbo.bidSize, m.mbo.askSize][w]; if (v === null) map.delete(tick); else map.set(tick, v); } m.lastTick = last; };
  const a = new Market('CME:ESZ6', { heatHalfWindow: 30 }); a.book.state = 'ready'; a.mbo.state = 'ready';
  let t = 1791820800000;
  for (const st of steps.slice(0, 300)) { apply(a, st); a.sampleHeat(t += 250); }
  // The same market as the earlier sampler left it: previous columns in fine/coarse.prevBid/prevAsk, no heatPrev.
  const b = Market.restore(a.checkpoint().value);
  for (const name of ['fine', 'coarse']) { const p = b.heatPrev[name]; b[name].prevBid = new Map(p.bt.map((x, i) => [x, p.bv[i]])); b[name].prevAsk = new Map(p.at.map((x, i) => [x, p.av[i]])); }
  delete b.heatPrev;
  for (const st of steps.slice(300)) { apply(a, st); apply(b, st); t += 250; a.sampleHeat(t); b.sampleHeat(t); }
  assert.deepEqual(b.fine.columns.slice(-300), a.fine.columns.slice(-300));
  assert.deepEqual(b.coarse.columns.slice(-30), a.coarse.columns.slice(-30));
  assert.equal(b.fine.prevBid.size, 0, 'the earlier maps are emptied once converted');
});

test('print source fields: the trim through a kept iterator drops exactly what tape.setMeta drops (appends, re-sets, a replaced map)', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
  const m = new Market('CME:ESZ6'), ref = new Tape(16);
  let i = 0;
  for (let k = 0; k < 3 * TAPE_META_KEEP; k++) {
    const idx = rnd(50) === 0 && i > 10 ? i - 1 - rnd(10) : i++; // mostly new prints, some re-set an earlier index
    const fields = ['a' + k, rnd(3) ? 'p' + k : '', rnd(5) ? 1000 + k : null, rnd(40) ? '' : 'X'];
    assert.equal(m.setPrintMeta(idx, ...fields), ref.setMeta(idx, ...fields));
    if (k === TAPE_META_KEEP + 123) { const moved = new Map([...m.tape.meta].map(([x, v]) => [x + 5, v])); m.tape.meta = moved; ref.meta = new Map([...ref.meta].map(([x, v]) => [x + 5, v])); i += 5; } // a history insert moves the indices
  }
  assert.deepEqual([...m.tape.meta], [...ref.meta]);
  assert.equal(m.checkpoint().value.metaTrim, undefined, 'the iterator is not state');
});

test('a resume inside a segment without a seek index counts the skipped lines instead of parsing them: same records and read identity as a full read', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await recordSyntheticDay(store, { key: A, source: 'sim', fromUs: H13, spanUs: HOUR, lines: 20_000, seed: 5 });
    const read = async skip => {
      const progress = { skipped: 0 }, trace = new ReadTrace(), out = [];
      for await (const b of readRangeBatches(store, 'sim', A, H13, H13 + HOUR - 1, 512, skip, progress, trace)) out.push(...b);
      return { out, progress, identity: trace.snapshot() };
    };
    const full = await read(0), part = await read(12_345);
    assert.equal(part.progress.skipped, 12_345); assert.equal(part.progress.counted, 1, 'counted, not parsed (no seek index)');
    assert.deepEqual(part.out, full.out.slice(12_345));
    assert.deepEqual(part.identity, full.identity, 'every byte read and hashed, as a full read');
    const past = await read(full.out.length + 10); assert.equal(past.progress.skipped, full.out.length); assert.equal(past.out.length, 0);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('exact-position keyframes: a pause writes the position as keyframes; a later replay seeking there resumes with nothing to apply, at the cold state', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }, target = H13 + 37 * MIN + 12_345_678;
    const cold = deskWithoutKeyframes(runtime); let want;
    try { const o = await cold.openReplay(range); await cold.controlReplay({ id: o.id, action: 'seek', value: target }); want = snapshot(cold, cold.replays.get(o.group)); } finally { await shutdown(cold); }
    const d = deskFor(runtime); d.durableDelayMs = 10;
    try {
      const o = await d.openReplay(range), r = d.replays.get(o.group);
      await d.controlReplay({ id: o.id, action: 'seek', value: target });
      await d.controlReplay({ id: o.id, action: 'pause' }); await new Promise(res => setTimeout(res, 50)); await r.durableWrite;
      for (const k of range.keys) assert.ok((await keyframeTimes(store, d.keyframeContextFor(r, k))).includes(target), 'keyframe at the paused position');
      await d.controlReplay({ id: o.id, action: 'close' });
      const o2 = await d.openReplay(range), r2 = d.replays.get(o2.group), before = r2.session.lines;
      await d.controlReplay({ id: o2.id, action: 'seek', value: target });
      assert.deepEqual([r2.lastRebuild?.from, r2.lastRebuild?.fromCheckpointUs, r2.lastSeek.kind], ['keyframe', target, 'keyframe']);
      assert.ok(r2.session.lines > before);
      same(snapshot(d, r2), want, 'resumed at the exact keyframe');
      // A close right after a pause (before its checkpoint capture ran) still writes the position.
      const t2 = target + 3 * MIN; d.durableDelayMs = 60_000;
      await d.controlReplay({ id: o2.id, action: 'seek', value: t2 }); await d.controlReplay({ id: o2.id, action: 'pause' }); await d.controlReplay({ id: o2.id, action: 'close' });
      assert.ok((await keyframeTimes(store, d.keyframeContextFor(r2, A))).includes(t2), 'written by the close');
      await r.keyframeWrite; await r2.keyframeWrite; // write-behind of the closed replays
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('durable checkpoints: format 3 (states encoded on their own) is written and used; a format 2 file from before is still read', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d.replays.get(o.group);
    try {
      await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 50 * MIN });
      await d.writeDurableCheckpoint(r);
      const saved = { group: r.group, ...r.session.describe() }, path = d.checkpointPath(r.group);
      const file = v8.deserialize((await import('node:zlib')).gunzipSync(await readFile(path)));
      assert.equal(file.version, 3); assert.ok(file.states.every(x => Buffer.isBuffer(x) || x instanceof Uint8Array));
      const back = await d.readDurableCheckpoint(saved);
      assert.equal(back.fresh, true);
      back.states.forEach((s, i) => assert.equal(Market.adopt(s).stateDigest(), d.markets.get(r.ids[i]).stateDigest()));
      // The same position as the desk wrote it before this batch: portable states inside one gzip.
      const old = { ...file, version: 2, states: r.ids.map(id => toPortable(d.markets.get(id).checkpoint().value, { pack: false })) };
      delete old.codecs;
      await writeFile(path, gzipSync(v8.serialize(old)));
      const back2 = await d.readDurableCheckpoint(saved);
      back2.states.forEach((s, i) => assert.equal(Market.adopt(s).stateDigest(), d.markets.get(r.ids[i]).stateDigest()));
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a parallel seek superseded by a newer one changes nothing of its own: the newer seek decides the state', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
    const ref = deskWithoutKeyframes(runtime); let want;
    try { const o = await ref.openReplay(range); ref.settings.replayWorkers = false; await ref.controlReplay({ id: o.id, action: 'seek', value: H13 + 20 * MIN }); want = snapshot(ref, ref.replays.get(o.group)); } finally { await shutdown(ref); }
    const d = deskWithoutKeyframes(runtime); d.parallelMinLinesOverride = 0; d.replayWorkers = 2;
    try {
      const o = await d.openReplay(range), r = d.replays.get(o.group);
      const first = d.controlReplay({ id: o.id, action: 'seek', value: endUs }); // superseded while its workers run
      await new Promise(res => setTimeout(res, 30));
      const second = d.controlReplay({ id: o.id, action: 'seek', value: H13 + 20 * MIN });
      const [a] = await Promise.all([first, second]);
      assert.ok(a.superseded || a.cancelled || a.clockUs === endUs, JSON.stringify(a));
      same(snapshot(d, r), want, 'the newer seek');
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('cold reopen: a saved time position is rebuilt in worker threads (checked against its line count); a position inside a step is restored message by message', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
    for (const stepAfter of [0, 777]) {
      const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
      const o = await d.openReplay(range), r = d.replays.get(o.group);
      await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 45 * MIN });
      if (stepAfter) await d.controlReplay({ id: o.id, action: 'step', value: { events: stepAfter } }); // a position that is not a time boundary
      await d.controlReplay({ id: o.id, action: 'pause' });
      const want = snapshot(d, r);
      clearTimeout(r.durableTimer); await d.saveReplays(); // saved without a checkpoint on disk: a cold reopen
      const group = r.group; await shutdown(d);
      const d2 = deskWithoutKeyframes(runtime); d2.parallelMinLinesOverride = 0; d2.replayWorkers = 2;
      try {
        const re = await d2.reopenSaved(group), r2 = d2.replays.get(re.group);
        assert.match(re.checkpoint, /not used/);
        if (stepAfter) assert.notEqual(r2.lastRebuild?.direction, 'reopen', 'inside a step: restored message by message');
        else assert.ok(r2.lastRebuild?.direction === 'reopen' && r2.lastRebuild.parallel?.workers === 2, JSON.stringify(r2.lastRebuild));
        same(snapshot(d2, r2), want, 'reopened ' + (stepAfter ? 'inside a step' : 'at a time'));
      } finally { await shutdown(d2); }
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('in-memory checkpoints copied one market per turn hold the checkpoint position even when a line follows within the same sample (dense lines)', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    // Lines every ~12 ms around the 13:05 and 13:10 checkpoints: the next line always arrives before the next heat sample.
    for (const [i, key] of [A, B].entries()) await recordSyntheticDay(store, { key, source: 'sim', fromUs: H13 + 4 * MIN, spanUs: 8 * MIN, lines: 40_000, seed: 50 + i });
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR - 1 };
    const at = async (d, o, t) => { await d.controlReplay({ id: o.id, action: 'seek', value: t }); return snapshot(d, d.replays.get(o.group)); };
    const cold = deskWithoutKeyframes(runtime); cold.settings.replayWorkers = false;
    const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
    try {
      const oc = await cold.openReplay(range), want7 = await at(cold, oc, H13 + 7 * MIN);
      const oc2 = await cold.openReplay(range), want10 = await at(cold, oc2, H13 + 10 * MIN + 500e3);
      const o = await d.openReplay(range), r = d.replays.get(o.group);
      await at(d, o, H13 + 11 * MIN);
      assert.deepEqual(r.checkpoints.map(c => c.position.atUs).filter(x => x === H13 + 5 * MIN || x === H13 + 10 * MIN), [H13 + 5 * MIN, H13 + 10 * MIN]);
      same(await at(d, o, H13 + 7 * MIN), want7, 'back to 13:07 from the 13:05 checkpoint');
      assert.equal(r.lastRebuild.fromCheckpointUs, H13 + 5 * MIN);
      same(await at(d, o, H13 + 10 * MIN + 500e3), want10, 'on to 13:10:00.5 from the 13:10 checkpoint');
      assert.equal(r.lastRebuild.fromCheckpointUs, H13 + 10 * MIN);
    } finally { await shutdown(cold, d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('packed heat columns keep book image marks (i, hub2) after e/s and m, exactly', () => {
  const cols = [
    { t: 1, k: 1, r: [10, 2, 0] },
    { t: 2, k: 0, r: [10, 3, 0], e: 4, s: 1, m: [9, 12], i: 1 },
    { t: 3, k: 0, r: [], e: 0, s: null, i: 3 },
    { t: 4, k: 0, r: [11, 0, 5], m: [null, 12], i: 2 },
    { t: 5, k: 0, r: [11, 0, 6], e: 2, s: 1, m: [9, 12] },
  ];
  const packed = packHeatColumns(cols);
  assert.ok(packed, 'every shape packs');
  assert.equal(JSON.stringify(unpackHeatColumns(packed)), JSON.stringify(cols));
  assert.equal(packHeatColumns([{ t: 1, k: 0, r: [], i: 1, m: [1, 2] }]), undefined, 'i only last');
  assert.equal(packHeatColumns([{ t: 1, k: 0, r: [], i: 0.5 }]), undefined, 'i an integer mark');
});
