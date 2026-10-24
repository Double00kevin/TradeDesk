// Precomputed day keyframes (perf/day-keyframes-precompute, server/desk/day-keyframes.mjs; docs/DEFINITIONS.md#day-keyframes).
//
// Expected values come from replays without any keyframe (desk thread, from the range start): every precomputed keyframe's
// state equals the state such a replay reaches at its time — for a replay seeded by another instrument's earlier first message
// too (the proven seeds) — and a cold seek served from them reaches the same digests and position. The job's own behaviour:
// it never runs beside replay work (ends its worker, resumes from its last keyframe to byte-identical files), pauses, keeps the
// desk's event loop free, and its retention rules; the memory-sized worker pool of a parallel seek.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { rm, cp, readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { serialize, deserialize } from 'node:v8';
import { temp, deskFor, deskWithoutKeyframes, digests, sameState, shutdown, H13, HOUR, A, B } from './helpers/replay-fixtures.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { Recorder } from '../server/desk/recorder.mjs';
import { Market } from '../server/desk/market.mjs';
import { DayKeyframes, dayRange, dayContext, dayTimes, firstRecordUs, seedServes, stateHash, DAY_KEYFRAME_EVERY_US } from '../server/desk/day-keyframes.mjs';
import { readKeyframe, readDayManifest, keyframeDir, keyframeContext, writeKeyframe, enforceDerivedBudget, REPLAY_ENGINE_VERSION, DAY_MANIFEST } from '../server/desk/keyframes.mjs';
import { seekWorkersFor, WORKER_BASE_BYTES, WORKER_BYTES_PER_LINE, RSS_BUDGET_BYTES } from '../server/desk/replay-budgets.mjs';
import { heapRespawnArgs, harnessHeapMb } from '../scripts/acceptance/run.mjs';

const DAY = '2026-10-06', MIN = 60e6;
/**
 * A simulated two-instrument day: ES and NQ subscribed at 13:00:05, NQ's lines recorded only from 13:07 (so its first message,
 * the session seed of a replay of NQ alone, is later than a replay of both has). `startUs` moves it to another day.
 */
async function recordDay(store, { startUs = H13, minutes = 50, seed = 11 } = {}) {
  let now = startUs + 5e6;
  const sim = new Simulator({ seed, rate: 1.2, historyHours: 0.2, clock: () => now });
  const rec = new Recorder(store);
  sim.onLine(l => { if (l.includes(B) && now < startUs + 7 * MIN) return; rec.write('sim', l, now); });
  for (const [i, k] of [A, B].entries()) sim.send({ op: 'sub', id: 10 + i, ex: 'CME', sym: k.split(':')[1] });
  for (let t = startUs + 6e6; t <= startUs + minutes * MIN; t += 1e6) { now = t; sim.pump(t); }
  await rec.close(); assert.equal(rec.failures, 0);
}
const storeOf = runtime => join(runtime, 'live-store');
/** A desk whose day-keyframe job runs at once (no start delay / quiet period). */
function jobDesk(runtime, options = {}) { const d = deskFor(runtime); d.dayKeyframes = new DayKeyframes(d, { startDelayMs: 0, quietMs: 0, ...options }); return d; }
/** The state a replay of `keys` (whole-day range, no keyframes, desk thread) has at `atUs`: digests per key and position. */
async function coldState(runtime, keys, atUs, day = DAY) {
  const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
  const { fromUs, toUs } = dayRange(day);
  const o = await d.openReplay({ source: 'sim', keys, fromUs, toUs });
  try {
    await d.controlReplay({ id: o.id, action: 'seek', value: atUs });
    const r = d.replays.get(o.group);
    return { digests: digests(d, r), lines: r.session.lines, consumed: [...r.session.consumed], nextGridUs: r.session.nextGridUs, firstUs: r.session.firstUs };
  } finally { await d.controlReplay({ id: o.id, action: 'close' }); await shutdown(d); }
}

test('precomputed day keyframes equal the state a replay from the range start has at their times, for the proven seeds too', async () => {
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    const d = jobDesk(runtime); await d.dayKeyframes.idle();
    const { fromUs, toUs } = dayRange(DAY), signals = d.replaySignalOptions();
    const sA = await firstRecordUs(store, 'sim', A, fromUs, toUs), sB = await firstRecordUs(store, 'sim', B, fromUs, toUs);
    assert.ok(sB > sA + 6 * MIN, 'NQ starts later (another seed)');
    const mA = await readDayManifest(store, dayContext({ source: 'sim', key: A, fromUs, toUs, settings: d.settings, signals }));
    const mB = await readDayManifest(store, dayContext({ source: 'sim', key: B, fromUs, toUs, settings: d.settings, signals }));
    assert.equal(mA.seedUs, sA); assert.equal(mB.seedUs, sB);
    assert.ok(mA.complete && mB.complete);
    assert.deepEqual(mA.times, dayTimes(H13 + 1, H13 + HOUR)); // 13:30 and 14:00 (one spacing after the last message, 13:50)
    assert.deepEqual(mB.seeds, { [sA]: true }, 'a replay of both instruments is seeded by ES: proven for NQ');
    assert.equal(seedServes(mB, sB, sA), true); assert.equal(seedServes(mB, sB, sA - 1), false); assert.equal(seedServes(null, sB, sA), false);
    for (const g of mA.times.slice(0, 3)) {
      const both = await coldState(runtime, [A, B], g), alone = await coldState(runtime, [B], g);
      const kfA = await readKeyframe(store, mA.context, g), kfB = await readKeyframe(store, mB.context, g);
      // Each keyframe's market equals the market of a replay of both (seeded by ES) and, for NQ, of a replay of NQ alone.
      sameState([Market.adopt(kfA.state).stateDigest(), Market.adopt(kfB.state).stateDigest()], both.digests);
      sameState([Market.adopt((await readKeyframe(store, mB.context, g)).state).stateDigest()], alone.digests);
      assert.deepEqual([kfA.position.consumed, kfB.position.consumed], both.consumed);
      assert.equal(kfA.position.nextGridUs, both.nextGridUs);
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a day keyframe time a replay already wrote from another proven seed counts for the day set (complete; it serves both seeds)', async () => {
  // Desk, October 23: a platform-suite seek wrote 6AZ6 keyframes at two of the day set's times from the replay's own (earlier)
  // seed; writeKeyframe never replaces a file, so the day set counted those times missing and rebuilt itself every 20 s.
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    let d = jobDesk(runtime); await d.dayKeyframes.idle();
    const { fromUs, toUs } = dayRange(DAY), signals = d.replaySignalOptions(), ctxB = dayContext({ source: 'sim', key: B, fromUs, toUs, settings: d.settings, signals });
    const m0 = await readDayManifest(store, ctxB), sA = Object.keys(m0.seeds).map(Number)[0], g = m0.times[0];
    assert.ok(m0.complete && m0.seeds[sA] === true);
    await shutdown(d);
    // The same state at g, written as a replay seeded by ES would have written it (proven seed sA), in place of the day set's own.
    const kf = await readKeyframe(store, ctxB, g); assert.ok(kf);
    await rm(join(keyframeDir(store, ctxB), g + '.kf')); await rm(join(keyframeDir(store, ctxB), g + '.kfh')); await rm(join(keyframeDir(store, ctxB), DAY_MANIFEST));
    await writeKeyframe(store, ctxB, { ...kf.position, firstUs: sA, identity: kf.identity, state: kf.state });
    d = jobDesk(runtime); await d.dayKeyframes.idle();
    const m1 = await readDayManifest(store, ctxB);
    assert.ok(m1.complete, 'complete with the replay-written keyframe'); assert.deepEqual(m1.times, m0.times);
    assert.equal(seedServes(m1, sA, m1.seedUs), true, 'the proven-seed keyframe serves a replay of NQ alone');
    assert.equal(seedServes(m1, sA, sA), true); assert.equal(seedServes(m1, sA, sA - 1), false, 'an unproven seed is still refused');
    const runs = d.dayKeyframes.done.length; await d.dayKeyframes.idle(); assert.equal(d.dayKeyframes.done.length, runs, 'not rebuilt again');
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('watched instruments are built first; with many instruments only the watched seeds are proven', async () => {
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    const d = jobDesk(runtime); d.settings.instruments = [{ id: 'sim|' + B }];
    await d.dayKeyframes.idle();
    assert.deepEqual(d.dayKeyframes.done.slice(0, 2).map(x => x.key), [B, A], 'the watched NQ before ES');
    const insts = [{ key: A, firstUs: 1 }, { key: B, firstUs: 2 }];
    assert.deepEqual(d.dayKeyframes.seedsFor(insts, 'sim'), [1, 2], 'few instruments: every seed');
    const many = Array.from({ length: 60 }, (_, i) => ({ key: 'CME:OPT' + i, firstUs: 100 + i })).concat(insts);
    assert.deepEqual(d.dayKeyframes.seedsFor(many, 'sim'), [2], 'many instruments: the watched ones only');
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a cold seek of the day starts from the nearest day keyframe (desk thread and workers): same digests and position; budget = cold seek', async () => {
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    const target = H13 + 41 * MIN + 123456, want = await coldState(runtime, [A, B], target);
    await jobDesk(runtime).dayKeyframes.idle();
    for (const mode of ['desk', 'workers']) {
      const copy = await temp(); await cp(store, storeOf(copy), { recursive: true }); await cp(join(runtime, 'live-store-derived'), join(copy, 'live-store-derived'), { recursive: true });
      const d = deskFor(copy); d.dayKeyframes.quietUntil = Infinity;
      if (mode === 'workers') { d.parallelMinLinesOverride = 0; d.replayWorkers = 2; } else d.settings.replayWorkers = false;
      const { fromUs, toUs } = dayRange(DAY);
      const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs });
      try {
        await d.controlReplay({ id: o.id, action: 'seek', value: target });
        const r = d.replays.get(o.group);
        assert.equal(r.lastRebuild.from, 'keyframe', mode); assert.equal(r.lastRebuild.fromCheckpointUs, H13 + 30 * MIN, mode + ': the day keyframe at or before 13:41');
        assert.equal(r.lastSeek.kind, 'day-keyframe'); assert.equal(r.lastSeek.budgetMs, 60000);
        if (mode === 'workers') assert.ok(r.lastRebuild.parallel?.workers >= 1);
        sameState(digests(d, r), want.digests);
        assert.equal(r.session.lines, want.lines); assert.deepEqual(r.session.consumed, want.consumed); assert.equal(r.session.firstUs, want.firstUs); assert.equal(r.session.nextGridUs, want.nextGridUs);
      } finally { await shutdown(d); await rm(copy, { recursive: true, force: true }); }
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a day keyframe is not used for a seed its manifest does not prove (the replay falls back; same state)', async () => {
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    const d0 = jobDesk(runtime); await d0.dayKeyframes.idle();
    const { fromUs, toUs } = dayRange(DAY), target = H13 + 41 * MIN;
    const ctxB = dayContext({ source: 'sim', key: B, fromUs, toUs, settings: d0.settings, signals: d0.replaySignalOptions() });
    const path = join(keyframeDir(store, ctxB), DAY_MANIFEST), m = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...m, seeds: Object.fromEntries(Object.keys(m.seeds).map(s => [s, false])) }));
    const want = await coldState(runtime, [A, B], target);
    const d = deskFor(runtime); d.settings.replayWorkers = false; d.dayKeyframes.quietUntil = Infinity; d.settings.replayCheckpointMB = 0;
    const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs });
    try {
      await d.controlReplay({ id: o.id, action: 'seek', value: target });
      const r = d.replays.get(o.group);
      assert.notEqual(r.lastRebuild?.from, 'keyframe', 'NQ\'s day set is not proven for ES\'s seed: not used');
      sameState(digests(d, r), want.digests);
    } finally { await shutdown(d); }
    // NQ alone has its own seed: its day set serves it directly.
    const alone = await coldState(runtime, [B], target);
    const e = deskFor(runtime); e.settings.replayWorkers = false; e.dayKeyframes.quietUntil = Infinity;
    const p = await e.openReplay({ source: 'sim', keys: [B], fromUs, toUs });
    try {
      await e.controlReplay({ id: p.id, action: 'seek', value: target });
      const r = e.replays.get(p.group);
      assert.equal(r.lastRebuild.from, 'keyframe'); assert.equal(r.lastSeek.kind, 'day-keyframe');
      sameState(digests(e, r), alone.digests);
    } finally { await shutdown(e); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('the job gives way to replay work: its worker ends at a seek, it resumes from its last keyframe to the same files; pause holds; the event loop stays free', { timeout: 300e3 }, async () => {
  const runtime = await temp(), store = storeOf(runtime), ref = await temp();
  let job = null;
  // Waits on a condition with a deadline (no fixed sleeps: the worker's own answers say where it is).
  const until = async (what, cond, ms = 60e3) => { const end = Date.now() + ms; while (!(await cond())) { if (Date.now() > end) throw Error('timed out waiting for ' + what); await new Promise(r => setTimeout(r, 5)); } };
  try {
    await recordDay(store);
    await cp(store, storeOf(ref), { recursive: true });
    const every = 300e6; // 5 minutes: more keyframes to interrupt between
    await jobDesk(ref, { everyUs: every }).dayKeyframes.idle();
    const d = jobDesk(runtime, { everyUs: every }); job = d.dayKeyframes;
    const { fromUs, toUs } = dayRange(DAY), ctxA = dayContext({ source: 'sim', key: A, fromUs, toUs, settings: d.settings, signals: d.replaySignalOptions() });
    let last = performance.now(), maxGap = 0;
    const probe = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - last - 5); last = now; }, 5);
    try {
      const item = await job.plan(); assert.equal(item.key, A);
      job.run(item); const ctl = job.current.control; Atomics.store(ctl, 1, 25); // a quarter of a core: slow enough to interrupt
      const kfs = async () => (await readdir(keyframeDir(store, ctxA)).catch(() => [])).filter(n => n.endsWith('.kf')).length;
      await until('3 keyframes', async () => { if (!job.current) throw Error('the build ended before 3 keyframes'); return (await kfs()) >= 3; });
      // Pause: once the worker says it is held (control word 2), nothing more of it runs — no keyframe is written.
      Atomics.store(ctl, 0, 1);
      await until('the worker to hold', () => Atomics.load(ctl, 2) === 1 || !job.current);
      assert.ok(job.current, 'still building when paused');
      const paused = await kfs(); await new Promise(r => setTimeout(r, 500));
      assert.equal(Atomics.load(ctl, 2), 1, 'still held'); assert.equal(await kfs(), paused, 'paused: no keyframe written');
      Atomics.store(ctl, 0, 0); Atomics.notify(ctl, 0);
      await until('the worker to run again', () => Atomics.load(ctl, 2) === 0);
      // A replay seek begins: the build ends at once.
      job.foreground('replay seek');
      await until('the build to end', async () => { if (job.current) await job.current.settled; return !job.current; });
      assert.equal(job.stops, 1); assert.equal(job.lastStop.reason, 'replay seek'); assert.equal(job.lastStop.key, A);
      assert.equal(await readDayManifest(store, ctxA), null, 'not finished');
      job.quietUntil = 0; await job.idle();
    } finally { clearInterval(probe); }
    assert.ok(maxGap < 100, 'the desk\'s event loop never waited 100 ms on the job (' + Math.round(maxGap) + ' ms)');
    const mA = await readDayManifest(store, ctxA), mRef = await readDayManifest(storeOf(ref), ctxA);
    assert.ok(mA.complete); assert.deepEqual(mA.times, mRef.times); assert.ok(mA.build.lines < mRef.build.lines, 'resumed after its last keyframe, not from the start'); assert.ok(mA.build.maxSliceMs < 100, 'worker slices ' + mA.build.maxSliceMs + ' ms');
    // The same keyframes as an uninterrupted build: states and positions (the read identities may list the bytes in other
    // pieces — a resume reads its segment from a seek point — and are checked against the recording when used).
    for (const g of mRef.times) {
      const x = await readKeyframe(store, ctxA, g), y = await readKeyframe(storeOf(ref), ctxA, g);
      assert.equal(Market.adopt(x.state).stateDigest(), Market.adopt(y.state).stateDigest(), 'state at ' + g);
      assert.equal(Market.adopt(x.state).metaDigest(), Market.adopt(y.state).metaDigest());
      assert.deepEqual(x.position, y.position);
      assert.equal(await d.verifyIdentity('sim', x.identity), null, 'its read identity matches the recording');
    }
  } finally {
    // Whatever failed: the worker is let go and ended, so the test process never hangs on a paused worker thread.
    const c = job?.current;
    if (c) { Atomics.store(c.control, 0, 0); Atomics.notify(c.control, 0); await job.halt('test end').catch(() => {}); await c.worker.terminate().catch(() => {}); }
    await rm(runtime, { recursive: true, force: true }); await rm(ref, { recursive: true, force: true });
  }
});

test('retention: the newest complete days only; sets of older days keep their last keyframe; keyframes of other engine versions go; budget thinning keeps day keyframes', async () => {
  const runtime = await temp(), store = storeOf(runtime);
  try {
    const days = [0, 1, 2, 3].map(n => H13 + n * 86400e6);
    for (const [i, start] of days.entries()) await recordDay(store, { startUs: start, minutes: 20, seed: 20 + i });
    const names = days.map(us => new Date(us / 1000).toISOString().slice(0, 10)); // 2026-10-06 … 09
    // "Now" is 2026-10-09 23:00 UTC: the 9th is not complete yet; the window is the 6th–8th (3 days).
    const d = jobDesk(runtime, { now: () => Date.parse(names[3] + 'T23:00:00Z') });
    const { fromUs, toUs } = dayRange(names[0]);
    // A day set left on the 6th from before (outside the window once the 9th is complete), and a v(engine−1) keyframe folder.
    const old = keyframeContext({ ...dayContext({ source: 'sim', key: A, fromUs, toUs, settings: d.settings, signals: d.replaySignalOptions() }), engine: undefined });
    const stale = { ...old, engine: REPLAY_ENGINE_VERSION - 1 };
    await writeKeyframe(store, stale, { atUs: H13 + 15 * MIN, firstUs: H13, consumed: 1, lastUs: H13, nextGridUs: H13 + 15 * MIN + 250e3, identity: { version: 1, listings: [], segments: [] }, raw: Buffer.from([1, 2, 3]) });
    await d.dayKeyframes.idle();
    const ctxOf = day => { const r = dayRange(day); return dayContext({ source: 'sim', key: A, ...r, settings: d.settings, signals: d.replaySignalOptions() }); };
    const built = async day => Boolean((await readDayManifest(store, ctxOf(day)))?.complete);
    assert.deepEqual(await Promise.all(names.map(built)), [true, true, true, false]);
    assert.deepEqual(await readdir(keyframeDir(store, stale)).catch(() => 'gone'), 'gone', 'another engine version\'s keyframes removed');
    // The 9th completes: it is built and the 6th leaves the window — its sets keep only their last keyframe (the book warm-up
    // chain of the next day may carry its books over from it: fix/book-warmup-chain).
    const full6 = await readDayManifest(store, ctxOf(names[0]));
    d.dayKeyframes.now = () => Date.parse(names[3] + 'T23:00:00Z') + 2 * 3600e3;
    await d.dayKeyframes.idle();
    assert.deepEqual(await Promise.all(names.map(built)), [false, true, true, true]);
    const trimmed = await readDayManifest(store, ctxOf(names[0]));
    assert.equal(trimmed.trimmed, true); assert.deepEqual(trimmed.times, [full6.times.at(-1)]);
    assert.deepEqual((await readdir(keyframeDir(store, ctxOf(names[0])))).filter(n => /\.kfh?$/.test(n)).sort(), [full6.times.at(-1) + '.kf', full6.times.at(-1) + '.kfh']);
    // Over the derived budget on one day: other keyframes are thinned first, day keyframes stay; then the day goes whole.
    const one = await temp();
    try {
      await recordDay(storeOf(one));
      const e = jobDesk(one, { everyUs: 900e6 }); await e.dayKeyframes.idle(); // 13:15 and 13:45 are off the thinning grid
      const r = dayRange(DAY), ctxA = dayContext({ source: 'sim', key: A, ...r, settings: e.settings, signals: e.replaySignalOptions() });
      const other = keyframeContext({ ...ctxA, signals: { ...ctxA.signals, sweepLevels: 9 } });
      for (let g = H13 + 5 * MIN; g <= H13 + 50 * MIN; g += 5 * MIN) await writeKeyframe(storeOf(one), other, { atUs: g, firstUs: H13, consumed: 1, lastUs: H13, nextGridUs: g + 250e3, identity: { version: 1, listings: [], segments: [] }, raw: randomBytes(200000) });
      const m = await readDayManifest(storeOf(one), ctxA), before = (await readdir(keyframeDir(storeOf(one), other))).filter(n => n.endsWith('.kf')).length;
      const kept = await enforceDerivedBudget(storeOf(one), 1); // impossible budget: thins, then removes the day
      assert.ok(kept.spacingUs > 0); assert.deepEqual(kept.removedDays, [DAY]);
      assert.equal(before, 10); assert.equal(m.times.length, 4);
      const e2 = jobDesk(one, { everyUs: 900e6 }); await e2.dayKeyframes.idle();
      for (let g = H13 + 5 * MIN; g <= H13 + 50 * MIN; g += 5 * MIN) await writeKeyframe(storeOf(one), other, { atUs: g, firstUs: H13, consumed: 1, lastUs: H13, nextGridUs: g + 250e3, identity: { version: 1, listings: [], segments: [] }, raw: randomBytes(200000) });
      const sizes = await enforceDerivedBudget(storeOf(one), 2 ** 40); assert.deepEqual(sizes.removedDays, []);
      const total = sizes.totalBytes, thin = await enforceDerivedBudget(storeOf(one), total - 300000);
      assert.deepEqual(thin.removedDays, []);
      const left = (await readdir(keyframeDir(storeOf(one), other))).filter(n => n.endsWith('.kf')).length;
      assert.ok(left < 10, 'other keyframes thinned');
      const dayLeft = (await readdir(keyframeDir(storeOf(one), ctxA))).filter(n => n.endsWith('.kf')).map(n => Number(n.slice(0, -3)));
      for (const g of m.times) assert.ok(dayLeft.includes(g), 'day keyframe ' + g + ' kept');
    } finally { await rm(one, { recursive: true, force: true }); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a parallel seek sizes its worker pool by memory (RSS budget): fewer workers when the hub is large, same results', async () => {
  const mnq = 151.7e6, day = [mnq, 70e6, 41e6, 41e6, 12e6, 10e6, 7e6, 5e6, 4e6, 4e6, 3e6, 3e6]; // a full 2026-10-23 to 11:58 CT (lines)
  const w = rss => seekWorkersFor({ linesByKey: day, rssNow: rss, max: 6 });
  assert.equal(w(0.3 * 2 ** 30), 6);
  assert.ok(w(1.2 * 2 ** 30) < 6, 'a hub holding a full-day replay: fewer than six');
  assert.equal(w(2.9 * 2 ** 30), 1, 'no room: one at a time');
  for (const rss of [0.3, 0.8, 1.2, 1.6, 2.0].map(g => g * 2 ** 30)) { // the chosen pool fits the budget with the largest jobs together
    const n = w(rss), est = day.map(x => WORKER_BASE_BYTES + WORKER_BYTES_PER_LINE * x).sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0);
    if (n > 1) assert.ok(rss + est + 0.8 * day.reduce((a, b) => a + b, 0) <= 0.9 * RSS_BUDGET_BYTES);
  }
  const runtime = await temp(), store = storeOf(runtime);
  try {
    await recordDay(store);
    const target = H13 + 41 * MIN, want = await coldState(runtime, [A, B], target);
    const d = deskWithoutKeyframes(runtime); d.parallelMinLinesOverride = 0; d.memorySource = () => ({ heapUsed: 100e6, rss: 2.9 * 2 ** 30 });
    const { fromUs, toUs } = dayRange(DAY);
    const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs });
    try {
      await d.controlReplay({ id: o.id, action: 'seek', value: target });
      const r = d.replays.get(o.group);
      assert.equal(r.seekWorkers.chosen, 1); assert.equal(r.lastRebuild.parallel.workers, 1);
      sameState(digests(d, r), want.digests);
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('the acceptance harness re-runs itself with a large heap unless it has one', () => {
  const big = 32 * 2 ** 30;
  assert.deepEqual(heapRespawnArgs({ execArgv: [], argv: ['node', 'run.mjs', '--suite', 'platform'], env: {}, limitBytes: 4 * 2 ** 30, totalBytes: big }), ['--max-old-space-size=12288', 'run.mjs', '--suite', 'platform']);
  assert.equal(heapRespawnArgs({ execArgv: ['--max-old-space-size=8000'], argv: ['n', 'r'], env: {}, limitBytes: 1, totalBytes: big }), null);
  assert.equal(heapRespawnArgs({ execArgv: [], argv: ['n', 'r'], env: { NODE_OPTIONS: '--max-old-space-size=8000' }, limitBytes: 1, totalBytes: big }), null);
  assert.equal(heapRespawnArgs({ execArgv: [], argv: ['n', 'r'], env: { TRADEDESK_HARNESS_RESPAWNED: '1' }, limitBytes: 1, totalBytes: big }), null);
  assert.equal(heapRespawnArgs({ execArgv: [], argv: ['n', 'r'], env: {}, limitBytes: 12288 * 2 ** 20, totalBytes: big }), null);
  assert.equal(harnessHeapMb({ env: {}, totalBytes: 8 * 2 ** 30 }), Math.floor(0.6 * 8 * 1024));
  assert.equal(harnessHeapMb({ env: { TRADEDESK_HARNESS_HEAP_MB: '6000' }, totalBytes: big }), 6000);
});

test('day keyframe spacing: a multiple of the replay checkpoint grid that divides a day', () => {
  assert.equal(DAY_KEYFRAME_EVERY_US % 300e6, 0); assert.equal(86400e6 % DAY_KEYFRAME_EVERY_US, 0);
  assert.deepEqual(dayTimes(H13 + 1, H13 + HOUR, 900e6), [15, 30, 45, 60].map(m => H13 + m * MIN));
  assert.deepEqual(dayTimes(H13, H13 + 20 * MIN, 900e6), [H13, H13 + 15 * MIN]);
});

test('anchor state hash: the same values in the same order and structure, however V8 stored the numbers', () => {
  const o = { a: 1, b: [1.5, -0, NaN, 'x'], m: new Map([[1, { z: 2 }], [2, null]]), s: new Set([3, 4]), t: new Float64Array([1, 2]), u: undefined };
  const shared = { k: 1 }, withShared = { p: shared, q: shared }, apart = { p: { k: 1 }, q: { k: 1 } };
  const doubled = deserialize(serialize({ ...o, a: 1.0 })); // the same values through another representation
  assert.equal(stateHash(o), stateHash(doubled));
  assert.equal(stateHash(o), stateHash(structuredClone(o)));
  for (const other of [{ ...o, a: 2 }, { b: o.b, a: 1, m: o.m, s: o.s, t: o.t, u: undefined }, { ...o, b: [1.5, 0, NaN, 'x'] }, { ...o, m: new Map([[2, null], [1, { z: 2 }]]) },
    { ...o, s: new Set([4, 3]) }, { ...o, t: new Float32Array([1, 2]) }, { ...o, u: null }, { ...o, extra: 1 }])
    assert.notEqual(stateHash(o), stateHash(other));
  assert.notEqual(stateHash(withShared), stateHash(apart), 'shared structure counts');
});
