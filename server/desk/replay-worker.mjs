// Long replay seeks in worker threads, one instrument at a time per worker (perf/replay-seek-budgets).
//
// A replay market's state depends only on its own instrument's recorded lines and on the replay's heat-grid times: the
// merged order of a multi-instrument replay (ReplaySession) decides when other instruments' lines are applied, never what
// a market holds. Grid time g is applied to a market after exactly its lines with receive time ≤ g (also with a wall-clock
// step back inside a stream: the grids applied before a line are those before the latest receive time read so far for that
// instrument, in the merged order as here), its checkpoints are taken at the same grid times, and a seek ends with every
// line at or before the target and every grid time up to it. So each instrument can be replayed on its own, in parallel,
// to the same state the merged replay reaches (tests/desk-replay-workers.test.mjs compares them digest for digest).
//
// The main thread chooses where each instrument starts (range start, a persisted keyframe, or a state it sends), the
// workers replay to the target — writing the replay's keyframes on the way — and send back each market's state at the
// target, encoded (checkpoint.mjs encodeState; packed heat columns, print fields and orders). The desk's event loop stays
// free meanwhile: it only decodes the results, one market per turn.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Market, cacheHeatChunks } from './market.mjs';
import { readRangeBatches, ReadTrace, verifyReadIdentity } from './recorder.mjs';
import { decodeState } from './checkpoint.mjs';
import { applyReplayLine, seedInstrument } from './replay-apply.mjs';
import { writeKeyframe, readKeyframe } from './keyframes.mjs';
import { warmUpBooks } from './book-warmup.mjs';

/**
 * The grid times a parallel seek writes keyframes at: every `everyUs` (an hour) of replay time, and every `nearUs`
 * (5 minutes) in the `nearSpanUs` (an hour) before the target — where seeks around the position the replay is going to
 * land (a little back, then forward again) find one close by.
 */
export function keyframeDue(g, targetUs, { everyUs, nearUs = 0, nearSpanUs = 0 }) {
  return g % everyUs === 0 || (nearUs > 0 && targetUs - g < nearSpanUs && g % nearUs === 0);
}
/** Lines between flushes of a worker market's client-delivery state (book change sets, signal dirty list, new prints): the desk flushes every 50 ms. */
export const WORKER_FLUSH_EVERY = 20000;
const noop = () => {};

/**
 * Replay one instrument to `job.targetUs`. job:
 *   { root, source, key, id, fromUs, toUs, gridUs, firstUs, targetUs, checkpointUs,
 *     options: { includeConditionTrades, heatHalfWindow, signals }, correctionSupport,
 *     start: { kind: 'fresh', nextGridUs } | { kind: 'state', raw, consumed, lastUs, nextGridUs, identity }
 *          | { kind: 'keyframe', store, ctx, atUs },
 *     keyframes: { store, ctx, everyUs, existing: number[] } | null, chain: { verified? } | null (book warm-up chain, book-warmup.mjs) }
 * Returns { key, raw, consumed, lastUs, nextGridUs, identity, applied, keyframes: { written, bytes }, warmup, ms }: the market's
 * encoded state with every line at or before the target and every grid time up to it applied; `consumed` lines of the
 * range applied in all; `lastUs` its last applied receive time (or the start's); `identity` what its state was built from;
 * `warmup` what a fresh start's book warm-up found (book-warmup.mjs warmUpBooks), else null.
 */
export async function replayInstrument(job, { cancelled = () => false } = {}) {
  const started = performance.now();
  const { root, source, key, fromUs, toUs, gridUs, firstUs, targetUs, checkpointUs = 0 } = job, start = job.start;
  let market, consumed = 0, lastUs = null, nextGridUs, inherited = null;
  if (start.kind === 'state') {
    market = Market.adopt(decodeState(start.raw)); consumed = start.consumed; lastUs = start.lastUs; nextGridUs = start.nextGridUs; inherited = start.identity;
  } else if (start.kind === 'keyframe') {
    const kf = await readKeyframe(start.store, start.ctx, start.atUs);
    if (!kf) throw Error(key + ': keyframe ' + start.atUs + ' could not be read');
    market = Market.adopt(kf.state); consumed = kf.position.consumed; lastUs = kf.position.lastUs; nextGridUs = kf.position.nextGridUs; inherited = kf.identity;
  } else {
    market = new Market(key, { depth: true, mbo: true, includeConditionTrades: job.options.includeConditionTrades, heatHalfWindow: job.options.heatHalfWindow, signals: job.options.signals });
    market.source = source; seedInstrument(market, job.reference); // as DeskService.buildReplay does
    market.sessionStart = firstUs; nextGridUs = start.nextGridUs;
  }
  Object.assign(market, { id: job.id, source, correctionSupport: job.correctionSupport }); // as DeskService.buildReplay sets them
  market.useReplayTime();
  const trace = new ReadTrace(inherited), progress = { skipped: 0 };
  // A market starting at the range start warms its books up from the latest images before it (book-warmup.mjs), as DeskService.buildReplay does.
  // job.chain ({ verified: the desk's verified-read cache entries, or none }): a book without an image may be carried over from a day keyframe (the chain).
  const chain = job.chain ? { settings: { includeConditionTrades: job.options.includeConditionTrades, heatHalfWindow: job.options.heatHalfWindow }, signals: job.options.signals,
    verify: (cache => id => verifyReadIdentity(root, source, id, cache))(new Map(job.chain.verified || [])) } : null;
  const warmup = start.kind === 'fresh' ? await warmUpBooks(market, { root, source, key, fromUs, trace, check: cancelled, chain }) : null;
  const kfo = job.keyframes, existing = new Set(kfo?.existing || []);
  let written = 0, bytes = 0, pending = null;
  const keyframe = async g => { // the state at grid time g, written while the replay goes on (one write at a time)
    if (!kfo || existing.has(g) || !keyframeDue(g, targetUs, kfo)) return;
    const raw = market.encode(), position = { atUs: g, firstUs, consumed, lastUs, nextGridUs: g + gridUs, identity: trace.snapshot() }; // now, before the next line
    await pending;
    pending = writeKeyframe(kfo.store, kfo.ctx, { ...position, raw }).then(n => { if (n) { written++; bytes += n; } }, noop);
  };
  const grid = async g => {
    market.replayTime(g); if (consumed > 0) market.sampleHeat(g / 1000); // heat from the market's first line of the range on (DeskService.installReplay)
    if (checkpointUs && g % checkpointUs === 0) await keyframe(g);
  };
  let applied = 0;
  const it = readRangeBatches(root, source, key, fromUs, toUs, 4096, consumed, progress, trace);
  try {
    let first = true;
    outer: for await (const batch of it) {
      if (first) { first = false; if (progress.skipped !== consumed) throw Error(key + ': the recording now has fewer messages than the start position'); }
      for (let n = 0; n < batch.length; n++) {
        const rec = batch[n], t = rec[0];
        if (t > targetUs) break outer;
        while (nextGridUs < t) { await grid(nextGridUs); nextGridUs += gridUs; }
        market.replayTime(t);
        const done = applyReplayLine(market, rec.slice(1), noop); if (done) await done;
        consumed++; lastUs = t;
        if (++applied % WORKER_FLUSH_EVERY === 0) { market.flush(); if (cancelled()) throw Error('cancelled'); }
      }
    }
    if (first && consumed && progress.skipped !== consumed) throw Error(key + ': the recording now has fewer messages than the start position');
  } finally { await it.return?.(); }
  while (nextGridUs <= targetUs) { await grid(nextGridUs); nextGridUs += gridUs; }
  await pending;
  market.flush();
  const raw = market.encode();
  return { key, raw, consumed, lastUs, nextGridUs, identity: trace.snapshot(), applied, keyframes: { written, bytes }, warmup, ms: Math.round(performance.now() - started) };
}

// ---- worker thread entry ----------------------------------------------------------------------------------------------
if (!isMainThread && workerData?.replayWorker) {
  cacheHeatChunks(true); // keyframes of the same market share their packed heat-column chunks
  let cancel = false;
  parentPort.on('message', async m => {
    if (m.cancel) { cancel = true; return; }
    try {
      const r = await replayInstrument(m.job, { cancelled: () => cancel });
      const ab = r.raw.byteOffset === 0 && r.raw.byteLength === r.raw.buffer.byteLength ? r.raw.buffer : r.raw.buffer.slice(r.raw.byteOffset, r.raw.byteOffset + r.raw.byteLength);
      parentPort.postMessage({ id: m.id, result: { ...r, raw: ab } }, [ab]);
    } catch (e) { parentPort.postMessage({ id: m.id, error: String(e?.stack || e?.message || e) }); }
  });
}

/**
 * Worker threads for a parallel seek: at least two, at most six (each is a V8 isolate with its own heap: memory, while the
 * seek's time is set by its busiest instrument once that one has a worker of its own — six cover the twelve busiest
 * instruments of a day), at most one per instrument, and two cores left for the desk's own event loop and the
 * decompression threads.
 */
export function workerCount(instruments, cores = availableParallelism()) { return Math.max(1, Math.min(instruments, 6, Math.max(2, cores - 2))); }

/**
 * Run instrument jobs on at most `workers` worker threads at a time, longest first (by `job.cost`); each instrument gets a
 * fresh worker that ends when it is done, so its memory is given back at once (an isolate's heap does not shrink on its
 * own). onResult(result) is called as each instrument finishes (its `raw` as a Buffer). Resolves when all are done;
 * rejects on the first failure. cancelled() is polled every 100 ms: when true the workers are stopped and the run rejects
 * with 'cancelled'.
 */
export function parallelReplay(jobs, { workers = workerCount(jobs.length), onResult = noop, cancelled = () => false } = {}) {
  const queue = [...jobs].sort((a, b) => (b.cost || 0) - (a.cost || 0)), running = new Set();
  return new Promise((resolve, reject) => {
    let left = jobs.length, failed = false;
    const stop = () => { clearInterval(poll); for (const w of running) w.terminate().catch(noop); running.clear(); };
    const fail = e => { if (failed) return; failed = true; stop(); reject(e instanceof Error ? e : Error(String(e))); };
    const poll = setInterval(() => { if (cancelled()) fail(Error('cancelled')); }, 100);
    const start = () => {
      const job = queue.shift(); if (!job) return;
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { replayWorker: true } });
      running.add(w); let done = false;
      w.on('message', m => {
        if (failed) return;
        if (m.error) return fail(Error(m.error));
        done = true; running.delete(w); w.terminate().catch(noop); // its memory goes now
        try { onResult({ ...m.result, raw: Buffer.from(m.result.raw) }); } catch (e) { return fail(e); }
        if (--left === 0) { stop(); resolve(); } else start();
      });
      w.on('error', fail);
      w.on('exit', code => { if (!failed && !done) fail(Error('replay worker stopped (exit ' + code + ')')); });
      // A start state (encoded bytes) moves to the worker instead of being copied: the desk keeps no second copy of it.
      const raw = job.start?.raw, own = raw && raw.byteOffset === 0 && raw.byteLength === raw.buffer.byteLength;
      w.postMessage({ id: 1, job }, own ? [raw.buffer] : []);
      if (job.start?.raw) job.start = { ...job.start, raw: null };
    };
    if (!jobs.length) { clearInterval(poll); resolve(); return; }
    for (let i = 0; i < Math.min(workers, jobs.length); i++) start();
  });
}
