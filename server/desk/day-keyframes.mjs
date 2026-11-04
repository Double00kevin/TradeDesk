// Precomputed replay keyframes for recorded days (perf/day-keyframes-precompute; TradeDesk's own rule, docs/DEFINITIONS.md#day-keyframes).
//
// A cold seek of a full, busy recorded day replayed from the range start cannot meet its 60 s budget: on 2026-10-23 MNQZ6
// alone is 151.7 M recorded lines to 11:58 CT at ~1.1 µs a line in one worker (fix/full-day-replay). So the desk builds the
// keyframes ahead of time: after a UTC day's recording is complete, a background worker thread replays every recorded
// instrument of the day over the Replay panel's whole-day range (00:00:00 → 23:59:59.999999 UTC) and writes a keyframe every
// DAY_KEYFRAME_EVERY_US of replay time, the day's seek indexes too. A cold open or seek of that range then starts from the
// nearest precomputed keyframe at or before the target (DeskService.findKeyframe) instead of the range start.
//
// The keyframes are the replay workers' own (replay-worker.mjs replayInstrument writes them, keyframes.mjs stores them in the
// replay's keyframe context: engine version, source, instrument, range start, heat grid, market settings, signal options,
// exchange calendar), so a v16 keyframe is never used by v17 and a settings change starts another set. Only the session seed
// is per replay: a replay's markets start from the first recorded message of ALL its instruments (ReplaySession.open), which
// depends on which instruments are opened together. A day set is built with its instrument's own first message as the seed;
// for every earlier first message of the day's other instruments (the seeds a replay of a set containing this instrument can
// have) the job replays the instrument's first minutes again with that seed up to an anchor time (the 5-minute grid time after
// its first live print) and compares the encoded market state, line count and next grid time with the day set's own run. When
// they are equal byte for byte, the state at every later time is the same with either seed (the same state and the same lines
// give the same state: what every keyframe relies on), so the day's keyframes are valid for that seed too; the manifest lists
// each seed with its verdict. Anything not proven is not used (the replay falls back to its earlier paths: same results).
//
// The job never runs beside a replay seek, open or reopen (its worker is ended: its memory is given back for the seek's
// workers; it resumes later from its last written keyframe), pauses under memory pressure or while live back-fill merges or
// large snapshots run, takes at most half of one core while a live source is connected, and its main-thread steps are small
// (the replay, the encodes and the seek-index builds all run in the worker).

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { readdir, readFile, writeFile, rename, unlink, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { keyframeContext, keyframeTimes, readKeyframeHeader, keyframeDir, readDayManifest, DAY_MANIFEST, REPLAY_ENGINE_VERSION,
  removeOtherEngineKeyframes, dayKeyframeSets, removeKeyframeDir, enforceDerivedBudget } from './keyframes.mjs';
import { readRangeBatches, orderSegments, hourIndex, recordingKey } from './recorder.mjs';
import { derivedRoot, readSeekIndex, writeSeekIndex, readPieceIndex, writePieceIndex } from './seek-index.mjs';
import { RECOVERY_VERSION } from './recovery.mjs';
import { calendarIdentity, calendarGroupsFor } from './exchange-calendar.mjs';
import { RSS_BUDGET_BYTES, HEAP_BUDGET_BYTES, HEAP_PRESSURE, WORKER_BASE_BYTES, WORKER_BYTES_PER_LINE } from './replay-budgets.mjs';

/**
 * Spacing of a day's precomputed keyframes (replay time): 30 minutes. The busiest stretch on the desk's recordings is MNQZ6's
 * 09:00–10:00 CT hour of 2026-10-23, 28.3 M lines — ~14 M lines in its busiest 30 minutes, ~16 s in one worker at the desk's
 * 1.1 µs a line, so a cold seek anywhere in the day replays at most that far (budget 60 s to state; desk figures in the
 * handoff). 15 minutes halved that but doubled the disk (2.8 GB for the 12-instrument day against 1.24 GB).
 */
export const DAY_KEYFRAME_EVERY_US = 1800e6;
/** Above this many recorded instruments in a day (one source), a day set proves only the watched instruments' seeds. */
export const MANY_INSTRUMENTS = 40;
/** Day sets are kept for the newest this many complete recorded days (retention; older days keep only their last keyframe: DAY_ANCHOR). */
export const DAY_KEYFRAME_DAYS = 3;
/**
 * Book warm-up chain (fix/book-warmup-chain; book-warmup.mjs): a day whose books need the previous recorded day's set (no image in
 * the 24 h before it) has that day built first — also a day before the window, at most this many calendar days before the
 * window's oldest day (a desk that had run for days when the job first ran, or after an engine change).
 */
export const DAY_CHAIN_BACK_DAYS = 3;
/** A UTC day counts as complete (its whole-day range recorded) this long after its end. */
export const DAY_CLOSED_AFTER_US = 15 * 60e6;
/** Manifest format. */
export const DAY_MANIFEST_VERSION = 1;
/** The grid times that may be keyframes in a replay (DeskService CHECKPOINT_BASE_US). */
const CHECKPOINT_US = 300e6;
/** Replay worker (replay-worker.mjs) knobs the job uses. */
const GRID_US = 250e3;
/** Throttle slice: while a live source is connected the worker sleeps after each SLICE_MS of work in proportion to it. */
export const SLICE_MS = 50;
/** Worker heap cap: a job that would need more fails (reported) instead of growing the hub's RSS without bound. */
export const WORKER_HEAP_MB = 2048;
/** Wait after the last replay seek / open / reopen (or a desk start) before the job runs again. */
export const QUIET_MS = 30e3;
const START_DELAY_MS = 60e3, TICK_MS = 5e3;
/** With nothing left to build, the recordings are looked at again after this long (a day completes once a day). */
export const IDLE_RECHECK_MS = 5 * 60e3;
/** Control word states (SharedArrayBuffer, worker side Atomics.wait; word 2 is set to 1 by the worker while it is held paused). */
const RUN = 0, PAUSE = 1, STOP = 2;

const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');
/** The Replay panel's whole-day UTC range of `day` (src/desk/panels/replay-panel.ts: from 00:00:00, to 23:59:59 + 999,999 µs). */
export function dayRange(day) { const fromUs = Date.parse(day + 'T00:00:00Z') * 1000; return { fromUs, toUs: fromUs + 86400e6 - 1 }; }
/** Day keyframe times (µs) of a range: the multiples of everyUs inside it. */
export const dayTimes = (fromUs, toUs, everyUs = DAY_KEYFRAME_EVERY_US) => { const out = []; for (let g = Math.ceil(fromUs / everyUs) * everyUs; g <= toUs; g += everyUs) out.push(g); return out; };
/**
 * The keyframe context of one instrument's day set, as DeskService.keyframeContextFor builds it for a replay of the day's
 * whole-day range (the calendar identity of this instrument's groups: the same as a replay's while no live market hours
 * answer for its instruments — a replay that depends on them runs on the desk thread and never uses keyframes of workers).
 */
export function dayContext({ source, key, fromUs, toUs, settings, signals }) {
  return keyframeContext({ source, key, fromUs, gridUs: GRID_US, includeConditionTrades: settings.includeConditionTrades !== false, heatHalfWindow: settings.heatHalfWindow || 400, signals,
    calendar: calendarIdentity(fromUs / 1000, toUs / 1000, calendarGroupsFor([key])) });
}
/**
 * Whether a keyframe header part (position.firstUs = the seed its state was built with) may serve a replay seeded with
 * `seedUs`: the same seed, or a day set's own seed with `seedUs` proven equivalent in its manifest.
 */
export function seedServes(manifest, partFirstUs, seedUs) {
  if (partFirstUs === seedUs || seedUs == null) return true;
  // Both seeds proven to give the day set's own state (its own seed, or one of its proven seeds): the states are the same. A
  // keyframe a replay wrote from another proven seed serves too (the day set counts such times as its own).
  return provenSeed(manifest, partFirstUs) && provenSeed(manifest, seedUs);
}
const provenSeed = (manifest, us) => Boolean(manifest) && (manifest.seedUs === us || manifest.seeds?.[String(us)] === true);
/** Is `atUs` one of the manifest's day keyframes (built with its own seed)? */
export const isDayKeyframe = (manifest, atUs, partFirstUs) => Boolean(manifest && provenSeed(manifest, partFirstUs) && manifest.times?.includes(atUs));
/** The first recorded message (receive µs) of an instrument in a range, or null. */
export async function firstRecordUs(root, source, key, fromUs, toUs) {
  const it = readRangeBatches(root, source, key, fromUs, toUs, 64);
  try { for await (const batch of it) if (batch.length) return batch[0][0]; return null; } finally { await it.return?.(); }
}

/**
 * SHA-256 of a decoded market state's value tree (anchor comparisons): every value in order — numbers by value (−0 apart),
 * strings, booleans, null/undefined, BigInts; objects with their class and own keys in order; arrays, Maps and Sets in
 * order; typed arrays and Buffers by their bytes; an object met again as a reference to its first visit (shared structure
 * counts). Not the encoded bytes: V8's serializer writes the same number as an integer or a double depending on how the
 * field was stored, which differs between a worker's first run and later ones while the state is the same.
 */
export function stateHash(state) {
  const h = createHash('sha256'), seen = new Map();
  const put = t => h.update(t);
  const walk = v => {
    if (v === null) return put('n;');
    switch (typeof v) {
      case 'undefined': return put('u;');
      case 'number': return put(Object.is(v, -0) ? 'd-0;' : 'd' + v + ';');
      case 'string': return put('s' + v.length + ':' + v);
      case 'boolean': return put(v ? 't;' : 'f;');
      case 'bigint': return put('b' + v + ';');
      case 'object': break;
      default: throw Error('state holds a ' + typeof v);
    }
    if (seen.has(v)) return put('r' + seen.get(v) + ';');
    seen.set(v, seen.size);
    if (ArrayBuffer.isView(v)) { put('x' + v.constructor.name + ':' + v.byteLength + ':'); return put(Buffer.from(v.buffer, v.byteOffset, v.byteLength)); }
    if (v instanceof ArrayBuffer) { put('ab' + v.byteLength + ':'); return put(Buffer.from(v)); }
    if (Array.isArray(v)) { put('a' + v.length + '['); for (let i = 0; i < v.length; i++) walk(v[i]); return put(']'); }
    if (v instanceof Map) { put('m' + v.size + '{'); for (const [k, x] of v) { walk(k); walk(x); } return put('}'); }
    if (v instanceof Set) { put('S' + v.size + '{'); for (const x of v) walk(x); return put('}'); }
    const keys = Object.keys(v); put('o' + (v.constructor?.name || '') + keys.length + '{');
    for (const k of keys) { put(k + '='); walk(v[k]); }
    return put('}');
  };
  walk(state);
  return h.digest('hex');
}

async function writeJson(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify(value)); await rename(temp, path); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
}

// ---- worker side ---------------------------------------------------------------------------------------------------------

/**
 * Build one instrument's day set (worker thread). job: { root, source, key, day, fromUs, toUs, everyUs, options,
 * correctionSupport, ctx, seeds: other instruments' first-message times }. control(): the worker's look at its control word
 * (true = stop); post(m): progress to the desk. Returns the manifest written.
 */
export async function buildDayInstrument(job, { control = () => false, post = () => {}, slices = { on: false, maxMs: 0 } } = {}) {
  const { replayInstrument } = await import('./replay-worker.mjs');
  const { decodeState } = await import('./checkpoint.mjs');
  const t0 = performance.now(), { root, source, key, fromUs, toUs, ctx } = job, everyUs = job.everyUs || DAY_KEYFRAME_EVERY_US;
  const stopIf = () => { if (control()) throw Error('cancelled'); };
  const old = await readDayManifest(root, ctx);
  // The instrument's own first message (its seed) and its first live print (the anchor follows it), read once.
  let seedUs = null, printUs = null, lastUs = null, scanned = 0;
  const it = readRangeBatches(root, source, key, fromUs, toUs, 4096);
  try {
    for await (const batch of it) {
      if (seedUs == null && batch.length) seedUs = batch[0][0];
      for (const rec of batch) if ((rec[1] === 'T' || rec[1] === 'TC') ? rec[3] !== 'H' : rec[1] === 'LP') { printUs = rec[0]; break; }
      scanned += batch.length;
      if (printUs != null || scanned > 5e6) break;
      if (scanned % 200000 < 4096) stopIf();
    }
  } finally { await it.return?.(); }
  if (seedUs == null) return null; // nothing recorded in the range
  // The last recorded message: keyframes stop one spacing after it (a closed session's empty end needs none).
  const dir = join(root, job.day, source, safe(key));
  const segs = orderSegments(await readdir(dir).catch(() => []));
  for (const s of segs.slice().reverse()) { const idx = await hourIndex(join(dir, s.name), { write: false }).catch(() => null); if (idx?.lastUs != null) { lastUs = Math.min(idx.lastUs, toUs); break; } }
  const targetUs = Math.min(toUs, Math.floor((lastUs ?? toUs) / everyUs) * everyUs + everyUs);
  const wanted = dayTimes(Math.ceil(seedUs / GRID_US) * GRID_US, targetUs, everyUs);
  // chain: a book without an image in the 24 h before the day may be carried over from the previous recorded day's set (book-warmup.mjs).
  const options = job.options, base = { root, source, key, id: 'day|' + key, fromUs, toUs, gridUs: GRID_US, options, reference: job.reference, correctionSupport: job.correctionSupport, chain: { verified: job.verified || [] } };
  // Day keyframes on disk with this seed, oldest first: the build resumes after the last one of an unbroken run from the first.
  const headers = new Map();
  for (const g of await keyframeTimes(root, ctx)) { const h = await readKeyframeHeader(root, ctx, g); if (h) headers.set(g, h); }
  let resume = null;
  for (const g of wanted) { const h = headers.get(g); if (!h || h.position.firstUs !== seedUs) break; resume = g; }
  let lines = 0, keyframes = { written: 0, bytes: 0 }, warmup = null;
  // A build from the range start whose books would need the chain while the previous recorded day has no set yet: that day is
  // built first (the desk's job plans it; DayKeyframes.needs), then this one — never a set started cold for want of an order.
  if (resume == null && job.chainWait) {
    const { chainWanted } = await import('./book-warmup.mjs');
    const prev = await chainWanted(root, source, key, fromUs, { settings: options, signals: options.signals });
    if (prev) return { needs: prev, day: job.day, source, key };
  }
  if (resume !== wanted.at(-1)) {
    post({ phase: 'keyframes', key, fromUs: resume });
    slices.on = true; slices.last = null;
    const r = await replayInstrument({ ...base, firstUs: seedUs, targetUs, checkpointUs: CHECKPOINT_US,
      start: resume == null ? { kind: 'fresh', nextGridUs: Math.ceil(seedUs / GRID_US) * GRID_US } : { kind: 'keyframe', store: root, ctx, atUs: resume },
      keyframes: { store: root, ctx, everyUs, nearUs: 0, nearSpanUs: 0, existing: [...headers.keys()] } }, { cancelled: control });
    r.raw = null; lines = r.applied; keyframes = r.keyframes; warmup = r.warmup; slices.on = false; // warmup: the book warm-up of a build from the range start (book-warmup.mjs)
  }
  // Where the set's books came from at the range start (its warm-up's entry: from this build, else from the keyframe it resumed from).
  let books = warmup?.entry ?? null;
  if (!books) { const { warmupEntry } = await import('./book-warmup.mjs'); const g = resume ?? wanted.find(t => headers.has(t)); books = g != null ? warmupEntry(headers.get(g)?.identity ?? (await readKeyframeHeader(root, ctx, g))?.identity, key, fromUs) : null; }
  if (warmup?.entry) warmup = { ...warmup, entry: undefined };
  stopIf();
  // Seeds: every other instrument's first message before this one's, proven or refused once (kept from an earlier manifest).
  const seeds = old && old.seedUs === seedUs ? { ...(old.seeds || {}) } : {};
  let anchor = old && old.seedUs === seedUs ? old.anchor ?? null : null;
  const todo = [...new Set(job.seeds || [])].filter(s => s < seedUs && !(String(s) in seeds)).sort((a, b) => a - b);
  if (todo.length && printUs != null) {
    const atUs = Math.ceil((printUs + 1) / CHECKPOINT_US) * CHECKPOINT_US;
    const run = async s => {
      const r = await replayInstrument({ ...base, firstUs: s, targetUs: atUs, checkpointUs: 0, start: { kind: 'fresh', nextGridUs: Math.ceil(s / GRID_US) * GRID_US }, keyframes: null }, { cancelled: control });
      return { atUs, consumed: r.consumed, lastUs: r.lastUs, nextGridUs: r.nextGridUs, sha256: stateHash(decodeState(r.raw)) };
    };
    if (!anchor || anchor.atUs !== atUs) { post({ phase: 'anchor', key }); anchor = await run(seedUs); }
    for (const s of todo) {
      post({ phase: 'seed', key, seedUs: s });
      const a = await run(s);
      seeds[String(s)] = a.sha256 === anchor.sha256 && a.consumed === anchor.consumed && a.lastUs === anchor.lastUs && a.nextGridUs === anchor.nextGridUs;
      stopIf();
    }
  } else for (const s of todo) seeds[String(s)] = false; // no live print in the day: no anchor, only its own seed
  // The day's keyframes: this seed's, or a keyframe a replay wrote at the same time from a seed proven equal above (a replay's
  // own keyframes share the whole-day context; writeKeyframe never replaces one, so without this such a time stayed missing and
  // the set was rebuilt as incomplete forever — desk, October 23: 6AZ6 16:00Z / 16:30Z written by a platform-suite seek).
  const times = [];
  for (const g of wanted) { const h = await readKeyframeHeader(root, ctx, g); if (h && (h.position.firstUs === seedUs || seeds[String(h.position.firstUs)] === true)) times.push(g); }
  // Seek indexes of every closed segment of the day (a resume from any keyframe skips into its segment without decoding it).
  post({ phase: 'indexes', key });
  let indexed = 0;
  for (const [k, s] of segs.entries()) {
    stopIf();
    const file = join(dir, s.name), idx = await hourIndex(file, { write: false }).catch(() => null);
    if (!idx?.lines) continue;
    const hourEndUs = Date.parse(job.day + 'T00:00:00Z') * 1000 + (s.hour + 1) * 3600e6;
    const closed = Date.now() * 1000 > hourEndUs + 300e6 || k < segs.length - 1;
    const pieces = Boolean(idx.damaged);
    if (!closed || (!pieces && idx.unparsable) || (pieces && idx.recovery !== RECOVERY_VERSION)) continue;
    if (await (pieces ? readPieceIndex : readSeekIndex)(root, job.day, source, key, s.name, file, idx.lines)) continue;
    const w = pieces ? await writePieceIndex(root, job.day, source, key, s.name, file, idx.lines) : await writeSeekIndex(root, job.day, source, key, s.name, file);
    if (w.written) indexed++;
  }
  const manifest = { kind: 'day-keyframes', version: DAY_MANIFEST_VERSION, engine: REPLAY_ENGINE_VERSION, context: ctx, day: job.day, source, key, fromUs, toUs, everyUs,
    seedUs, firstPrintUs: printUs, lastUs, times, complete: times.length === wanted.length, anchor, seeds, books, builtAt: new Date().toISOString(),
    build: { lines, keyframesWritten: keyframes.written, keyframeBytes: keyframes.bytes, warmup, indexed, ms: Math.round(performance.now() - t0), maxSliceMs: Math.round(slices.maxMs) } };
  const kdir = keyframeDir(root, ctx); await mkdir(kdir, { recursive: true });
  await writeFile(join(kdir, 'context.json'), JSON.stringify(ctx)).catch(() => {});
  await writeJson(join(kdir, DAY_MANIFEST), manifest);
  return manifest;
}

if (!isMainThread && workerData?.dayKeyframes) {
  const { cacheHeatChunks } = await import('./market.mjs');
  cacheHeatChunks(true); // successive keyframes of one market share their packed heat-column chunks (as in replay-worker.mjs)
  const ctl = new Int32Array(workerData.control);
  let sliceStart = performance.now(), lastPost = 0;
  // The longest stretch of the replay phase between two looks at the control word (how long a pause can take to land).
  const slices = { on: false, maxMs: 0, last: null };
  // Called every 20,000 replayed lines (replay-worker.mjs WORKER_FLUSH_EVERY) and between the job's other steps.
  const control = () => {
    const at = performance.now();
    if (slices.on) { if (slices.last != null) slices.maxMs = Math.max(slices.maxMs, at - slices.last); }
    for (;;) {
      const s = Atomics.load(ctl, 0);
      if (s === STOP) { Atomics.store(ctl, 2, 0); return true; }
      if (s !== PAUSE) break;
      Atomics.store(ctl, 2, 1); Atomics.notify(ctl, 2); // word 2: 1 while the worker is held in a pause (nothing of its runs meanwhile)
      Atomics.wait(ctl, 0, PAUSE, 1000); sliceStart = performance.now();
    }
    Atomics.store(ctl, 2, 0);
    const share = Atomics.load(ctl, 1), worked = performance.now() - sliceStart; // share: % of one core the job may use (0 = no limit)
    if (share > 0 && share < 100 && worked >= SLICE_MS) { Atomics.wait(ctl, 0, RUN, worked * (100 - share) / share); sliceStart = performance.now(); }
    else if (worked >= SLICE_MS) sliceStart = performance.now();
    const now = performance.now(); if (now - lastPost > 1000) { lastPost = now; parentPort.postMessage({ alive: true, heap: process.memoryUsage().heapUsed }); }
    slices.last = performance.now(); // (waiting is not work)
    return Atomics.load(ctl, 0) === STOP;
  };
  parentPort.on('message', async m => {
    try { parentPort.postMessage({ done: await buildDayInstrument(m.job, { control, slices, post: p => parentPort.postMessage({ progress: p }) }) }); }
    catch (e) { parentPort.postMessage({ error: String(e?.message || e) }); }
  });
}

// ---- desk side ------------------------------------------------------------------------------------------------------------

/** Run one instrument's build in a worker thread. Returns { promise, control: Int32Array, worker }. */
export function startDayWorker(job, { onProgress = () => {}, heapMb = WORKER_HEAP_MB } = {}) {
  const control = new Int32Array(new SharedArrayBuffer(12)); // [0] RUN / PAUSE / STOP, [1] % of a core, [2] 1 while held in a pause (the worker's answer)
  const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { dayKeyframes: true, control: control.buffer }, resourceLimits: { maxOldGenerationSizeMb: heapMb } });
  const promise = new Promise((resolve, reject) => {
    let settled = false;
    worker.on('message', m => {
      if (m.progress || m.alive) return onProgress(m);
      settled = true; worker.terminate().catch(() => {});
      if (m.error) reject(Error(m.error)); else resolve(m.done);
    });
    worker.on('error', e => { if (!settled) { settled = true; reject(e); } });
    worker.on('exit', code => { if (!settled) { settled = true; reject(Error(Atomics.load(control, 0) === STOP ? 'cancelled' : 'day keyframe worker stopped (exit ' + code + ')')); } });
  });
  promise.catch(() => {});
  worker.postMessage({ job });
  return { promise, control, worker };
}

/**
 * A day set leaving the window keeps only its last keyframe — the one the next day's book warm-up carries its books over from
 * (book-warmup.mjs) — with its manifest (times: that one; trimmed: true). Every other keyframe of its folder goes.
 */
export async function trimToAnchor({ dir, manifest }) {
  const last = (manifest.times || []).slice().sort((a, b) => a - b).at(-1);
  if (manifest.trimmed && (manifest.times || []).length <= 1) return;
  for (const n of await readdir(dir).catch(() => [])) {
    const m = /^(\d+)\.kfh?$/.exec(n); if (!m || Number(m[1]) === last) continue;
    await unlink(join(dir, n)).catch(() => {});
  }
  await writeJson(join(dir, DAY_MANIFEST), { ...manifest, times: last != null ? [last] : [], complete: false, trimmed: true });
}

/**
 * The desk's background job (one per DeskService): finds complete recorded days without a full day set (newest first, the
 * newest DAY_KEYFRAME_DAYS), builds them one instrument at a time in a worker thread, removes sets of days leaving the window
 * and keyframes of other engine versions, and keeps the derived files within their budget.
 */
export class DayKeyframes {
  constructor(desk, { everyUs = DAY_KEYFRAME_EVERY_US, days = DAY_KEYFRAME_DAYS, chainBackDays = DAY_CHAIN_BACK_DAYS, quietMs = QUIET_MS, startDelayMs = START_DELAY_MS, tickMs = TICK_MS, now = () => Date.now() } = {}) {
    Object.assign(this, { desk, everyUs, days, chainBackDays, quietMs, tickMs, now });
    // Book warm-up chain: builds waiting for an earlier day's set (id → { day, source, key, prev }), and builds that no longer wait (ids).
    this.needs = new Map(); this.gaveUp = new Set();
    this.quietUntil = now() + startDelayMs; // a desk start's own work first
    this.state = 'idle'; this.current = null; this.done = []; this.failed = new Map(); this.lastError = null; this.stops = 0; this.pauses = 0;
    this.planning = null; this.timer = null; this.nextPlanAt = 0;
  }
  get store() { return join(this.desk.runtime, 'live-store'); }
  start() { if (!this.timer) { this.timer = setInterval(() => { void this.tick(); }, this.tickMs); this.timer.unref?.(); } }
  async stop() { clearInterval(this.timer); this.timer = null; await this.halt('desk stop'); }
  /** A replay seek, open or reopen begins: end the running build (its memory goes back at once) and wait QUIET_MS after it. */
  foreground(reason = 'replay') {
    this.quietUntil = Math.max(this.quietUntil, this.now() + this.quietMs);
    if (this.current) void this.halt(reason);
  }
  async halt(reason) {
    const c = this.current; if (!c) return;
    Atomics.store(c.control, 0, STOP); Atomics.notify(c.control, 0);
    this.stops++; this.lastStop = { reason, at: new Date(this.now()).toISOString(), key: c.key, day: c.day };
    await c.worker.terminate().catch(() => {});
    await c.settled;
  }
  /** Why the job may not run now (null = it may). */
  blocked() {
    const d = this.desk;
    if (d.stopping) return 'desk stopping';
    if (!d.keyframesOn()) return 'keyframes off';
    if (this.now() < this.quietUntil) return 'quiet period';
    if (d.foregroundBusy?.()) return 'replay work';
    if (d.replayPlaying?.()) return 'replay playing';
    const m = d.memoryNow();
    if (m.heapUsed > HEAP_PRESSURE * HEAP_BUDGET_BYTES) return 'heap pressure';
    if ((d.mergesWaiting?.() || 0) > 0 || (d.snapshotJobs?.size || 0) > 2) return 'live work';
    return null;
  }
  /** % of one core the worker may use: half while a live source is connected, else no limit. */
  share() { return Object.values(this.desk.sourceStatus || {}).some(s => s?.state === 'connected') ? 50 : 0; }
  async tick() {
    if (this.planning) return;
    const why = this.blocked(), c = this.current;
    if (c) {
      // Replay work, a desk stop, or the hub's RSS (the worker counted) over 90 % of its budget: the build ends, its memory goes
      // back at once, and it resumes from its last keyframe later. Other reasons pause it (memory kept, no CPU).
      const rssOver = this.desk.memoryNow().rss > 0.9 * RSS_BUDGET_BYTES;
      if (rssOver) this.quietUntil = Math.max(this.quietUntil, this.now() + 10 * this.quietMs);
      if (why === 'replay work' || why === 'desk stopping' || why === 'keyframes off' || rssOver) { await this.halt(rssOver ? 'hub RSS over 90 % of its budget' : why); return; }
      const pause = Boolean(why && why !== 'quiet period');
      Atomics.store(c.control, 1, this.share());
      const was = Atomics.load(c.control, 0);
      if (pause && was === RUN) { Atomics.store(c.control, 0, PAUSE); this.pauses++; this.state = 'paused: ' + (why || 'memory'); }
      else if (!pause && was === PAUSE) { Atomics.store(c.control, 0, RUN); Atomics.notify(c.control, 0); this.state = 'building'; }
      return;
    }
    if (why) { this.state = 'waiting: ' + why; return; }
    if (this.now() < this.nextPlanAt) return;
    this.planning = this.plan().catch(e => { this.lastError = e.message; return null; });
    const item = await this.planning; this.planning = null;
    if (!item) { this.state = 'idle'; this.nextPlanAt = this.now() + IDLE_RECHECK_MS; return; }
    if (this.blocked()) return;
    // Room for its worker: the hub's RSS now plus the worker's estimate (replay-budgets.mjs worker model) within 90 % of the budget.
    if (this.desk.memoryNow().rss + item.estimateBytes > 0.9 * RSS_BUDGET_BYTES) { this.state = 'waiting: memory for ' + item.key; return; }
    this.run(item);
  }
  /**
   * Complete recorded days within the window (the newest this.days), oldest first: a day's books may be carried over from the
   * day before it (the book warm-up chain), so that day's set is built first.
   */
  async windowDays() {
    const cut = this.now() * 1000 - DAY_CLOSED_AFTER_US;
    const days = (await readdir(this.store).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && dayRange(d).toUs < cut).sort().reverse();
    return days.slice(0, this.days).reverse();
  }
  /** The next instrument that needs work, with its job; also cleans up days outside the window. Null when all are done. */
  async plan() {
    const store = this.store, days = await this.windowDays();
    await this.cleanup(days);
    const signals = this.desk.replaySignalOptions(), window = new Set(days);
    const ctxOf = (day, source, key) => { const { fromUs, toUs } = dayRange(day); return dayContext({ source, key, fromUs, toUs, settings: this.desk.settings, signals }); };
    const idOf = (day, source, key) => day + '|' + source + '|' + key + '|' + REPLAY_ENGINE_VERSION;
    // Builds waiting for an earlier day's set (the book warm-up chain): that day first (its own wait first), within the bound.
    const floor = days.length ? new Date(Date.parse(days[0] + 'T00:00:00Z') - this.chainBackDays * 86400e3).toISOString().slice(0, 10) : null;
    for (const [id, n] of this.needs) {
      if (!window.has(n.day) && !(floor && n.day >= floor)) { this.needs.delete(id); continue; }
      if (await readDayManifest(store, ctxOf(n.prev, n.source, n.key))) { this.needs.delete(id); continue; } // built: the day is planned below, with its chain
      const prevId = idOf(n.prev, n.source, n.key);
      if (this.needs.has(prevId)) continue; // that day waits for its own day before
      if (!(floor && n.prev >= floor) || this.failed.get(prevId) >= 2) { this.needs.delete(id); this.gaveUp.add(id); continue; } // beyond the bound: built without the chain
      const item = await this.jobFor(n.prev, n.source, n.key, { seeds: window.has(n.prev) ? null : [] });
      if (item) return item;
      this.needs.delete(id); this.gaveUp.add(id);
    }
    // Watched instruments (the desk's watch list) first, over every day of the window, then the rest: a day of hundreds of
    // recorded option strikes must not hold back the futures a replay is opened on (desk, October 24: ~20 s per strike).
    for (const pass of ['watched', 'rest']) for (const day of days) {
      const { fromUs, toUs } = dayRange(day);
      for (const source of (await readdir(join(store, day)).catch(() => [])).sort()) {
        if (!this.desk.isReplaySource(source)) continue;
        const insts = await this.instruments(day, source);
        for (const x of insts) {
          if (x.firstUs == null || this.watched(source, x.key) !== (pass === 'watched')) continue;
          const id = idOf(day, source, x.key);
          if (this.failed.get(id) >= 2 || this.needs.has(id)) continue; // failed twice in this desk run: left alone (reported); or waiting for an earlier day's set
          const firsts = this.seedsFor(insts, source), m = x.manifest, seedsLeft = firsts.some(f => f < x.firstUs && !(m && String(f) in (m.seeds || {})));
          if (m && m.complete && m.seedUs === x.firstUs && !seedsLeft) {
            // A set whose books started cold for want of a day set to carry them over, where one is now: built again (with the chain).
            const stale = m.books?.looked ? await import('./book-warmup.mjs').then(b => b.verifyWarmups(store, source, { derived: [m.books] })).catch(() => null) : null;
            if (!stale) continue;
            console.log('[desk] day keyframes ' + day + ' ' + source + ' ' + x.key + ': rebuilt (' + stale + ')');
            await removeKeyframeDir(keyframeDir(store, x.ctx)).catch(() => {});
            x.manifest = null;
          }
          return this.item(day, source, x, firsts, fromUs, toUs);
        }
      }
    }
    return null;
  }
  /** Is source|key on the desk's watch list? */
  watched(source, key) { return (this.desk.settings?.instruments || []).some(e => e.id === source + '|' + key); }
  /**
   * The seeds a day set proves: every recorded instrument's first message when the day has few instruments; with many (option
   * strikes recorded beside the futures) only the watched instruments' first messages — a replay mixing an unwatched strike
   * with them falls back to replaying from the range start (same result, slower). Proving hundreds of seeds per strike
   * cost ~20 s each on the desk (October 24).
   */
  seedsFor(insts, source) {
    const all = insts.filter(y => y.firstUs != null);
    const use = all.length <= MANY_INSTRUMENTS ? all : all.filter(y => this.watched(source, y.key));
    return use.map(y => y.firstUs);
  }
  /** One day's recorded instruments of a source: { key, ctx, lines, manifest, firstUs } (not those whose session rules depend on live market hours). */
  async instruments(day, source) {
    const store = this.store, { fromUs, toUs } = dayRange(day), signals = this.desk.replaySignalOptions(), insts = [];
    for (const name of await readdir(join(store, day, source)).catch(() => [])) {
      const key = recordingKey(name);
      if (!/^[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.test(key)) continue;
      const ctx = dayContext({ source, key, fromUs, toUs, settings: this.desk.settings, signals });
      if (ctx.calendar?.live != null) continue; // depends on live market hours: replayed on the desk thread, never from workers' keyframes
      let lines = 0; // the day's recorded lines (hour indexes): the worker's memory estimate
      for (const seg of orderSegments(await readdir(join(store, day, source, name)).catch(() => []))) lines += (await hourIndex(join(store, day, source, name, seg.name), { write: false, scan: false }).catch(() => null))?.lines || 0;
      insts.push({ key, ctx, lines, manifest: await readDayManifest(store, ctx) });
    }
    // The seeds a replay of these instruments can have: their first messages (the manifests' own, else read now).
    for (const x of insts) x.firstUs = x.manifest?.seedUs ?? await firstRecordUs(store, source, x.key, fromUs, toUs).catch(() => null);
    return insts;
  }
  /** The job of one instrument's day set (seeds: the other instruments' first messages to prove; [] for a day before the window: its last keyframe only carries a chain). */
  async jobFor(day, source, key, { seeds = null } = {}) {
    if (!this.desk.isReplaySource(source)) return null;
    const insts = await this.instruments(day, source), x = insts.find(y => y.key === key);
    if (!x || x.firstUs == null) return null;
    const { fromUs, toUs } = dayRange(day);
    return this.item(day, source, x, seeds ?? this.seedsFor(insts, source), fromUs, toUs);
  }
  item(day, source, x, firsts, fromUs, toUs) {
    const signals = this.desk.replaySignalOptions(), id = day + '|' + source + '|' + x.key + '|' + x.ctx.engine;
    return { id, day, source, key: x.key, estimateBytes: WORKER_BASE_BYTES + WORKER_BYTES_PER_LINE * x.lines, job: { root: this.store, source, key: x.key, day, fromUs, toUs, everyUs: this.everyUs, ctx: x.ctx, seeds: firsts,
      options: { includeConditionTrades: this.desk.settings.includeConditionTrades, heatHalfWindow: this.desk.settings.heatHalfWindow, signals }, reference: this.desk.recordedReference?.(source, x.key) ?? null, correctionSupport: this.desk.replayCorrectionSupport(source),
      chainWait: !this.gaveUp.has(id), verified: this.desk.verifiedFor?.(source, x.key) || [] } };
  }
  /**
   * Retention: day sets of days outside the window keep only their last keyframe (DAY_ANCHOR: the next day's book warm-up may
   * carry its books over from it) and keyframes of other engine versions go; the derived budget holds.
   */
  async cleanup(days) {
    const root = derivedRoot(this.store); if (!root) return;
    const keep = new Set(days);
    for (const day of (await readdir(root).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
      await removeOtherEngineKeyframes(this.store, day).catch(() => 0);
      if (keep.has(day) || [...this.needs.values()].some(n => n.prev === day && keep.has(n.day))) continue;
      for (const set of await dayKeyframeSets(this.store, day).catch(() => [])) await trimToAnchor(set).catch(() => {});
    }
  }
  run(item) {
    const t0 = performance.now();
    const c = { ...item, started: this.now(), progress: null };
    const w = startDayWorker(item.job, { onProgress: m => { if (m.progress) c.progress = m.progress; if (m.heap) c.workerHeap = m.heap; } });
    Object.assign(c, w); this.current = c; this.state = 'building';
    Atomics.store(c.control, 1, this.share());
    c.settled = c.promise.then(async manifest => {
      if (manifest?.needs) { // its books need the set of an earlier day, which is built first (plan)
        this.needs.set(item.id, { day: item.day, source: item.source, key: item.key, prev: manifest.needs });
        console.log('[desk] day keyframes ' + item.day + ' ' + item.source + ' ' + item.key + ': waits for ' + manifest.needs + ' (book warm-up chain)');
        return;
      }
      if (manifest) {
        this.done.push({ day: item.day, source: item.source, key: item.key, times: manifest.times.length, complete: manifest.complete, seeds: manifest.seeds, bytes: manifest.build.keyframeBytes, lines: manifest.build.lines, indexed: manifest.build.indexed, ms: Math.round(performance.now() - t0) });
        if (this.done.length > 50) this.done.shift();
        console.log('[desk] day keyframes ' + item.day + ' ' + item.source + ' ' + item.key + ': ' + manifest.times.length + ' keyframes' + (manifest.complete ? '' : ' (incomplete)') + ', '
          + Math.round(manifest.build.keyframeBytes / 2 ** 20) + ' MB written, ' + manifest.build.indexed + ' segments indexed, seeds ' + Object.values(manifest.seeds).filter(Boolean).length + '/' + Object.keys(manifest.seeds).length + ' proven, ' + (manifest.build.ms / 1000).toFixed(1) + ' s');
      }
      const budget = await enforceDerivedBudget(this.store, this.desk.derivedBudgetBytes()).catch(() => null);
      if (budget?.removedDays?.length) console.log('[desk] derived files over budget: removed ' + budget.removedDays.join(', '));
    }, e => {
      const msg = String(e?.message || e);
      if (msg !== 'cancelled') { this.failed.set(item.id, (this.failed.get(item.id) || 0) + 1); this.lastError = item.key + ' ' + item.day + ': ' + msg; console.error('[desk] day keyframes ' + item.day + ' ' + item.key + ' failed: ' + msg); }
    }).finally(() => { if (this.current === c) { this.current = null; this.state = 'idle'; } });
  }
  /** Status (DeskService.status → dayKeyframes). */
  status() {
    const c = this.current;
    return { state: this.state, everyUs: this.everyUs, days: this.days, current: c ? { day: c.day, source: c.source, key: c.key, progress: c.progress, workerHeap: c.workerHeap ?? null, sinceMs: this.now() - c.started } : null,
      done: this.done.slice(-12), stops: this.stops, pauses: this.pauses, lastStop: this.lastStop ?? null, lastError: this.lastError,
      waiting: [...this.needs.values()].map(n => ({ day: n.day, source: n.source, key: n.key, for: n.prev })), withoutChain: [...this.gaveUp] };
  }
  /** Resolves when no build runs or is planned and nothing is left to build (tests, benches). */
  async idle({ timeoutMs = 3600e3 } = {}) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      if (this.current) await this.current.settled;
      else if (this.planning) await this.planning;
      else { const next = this.blocked() ? null : await this.plan(); if (!next) return; this.run(next); }
      if (Date.now() > end) throw Error('day keyframes not done within ' + timeoutMs + ' ms');
    }
  }
}
