// Shared queues of event-loop turns for work done in pieces. Each piece of work awaits a turn; exactly one waiting piece
// resumes per event-loop iteration, so timers (the bridge heartbeat, the flush) and I/O (the bridge's lines) run between any
// two pieces however many jobs are running. (With a plain setImmediate per job, every waiting job's piece ran in the same
// check phase: twelve back-fills at a desk start lined up into one 0.5 s stall.)
//
// Two classes (perf/seek-under-load):
// - fairTurn(): replay work — checkpoint copies, state encode/decode steps of seeks, opens and reopens, keyframe writes.
// - backgroundTurn(): live history merges in pieces and snapshot builds in pieces (live and replay windows).
// When both have pieces waiting they alternate, so neither class can hold the other off.
//
// A foreground operation (a replay seek, step, open or reopen someone is waiting for: inForeground) also gets event-loop
// iterations free of background pieces: after a background piece of d ms, the next background piece waits until about d ms
// more have passed (at most MAX_REST_MS). Without it, while any merge or snapshot build was running, EVERY iteration carried
// a 30–40 ms piece, and anything that advances one step per iteration — a chain of file reads, stats, digests, zlib chunks:
// verifying a full day's recording, opening the replay's readers, listing segment indexes — advanced about 25 steps a second.
// (12 merge-like jobs: an exact reopen took 228 s instead of 4.4 s in the container; on the desk a seek back went from 2.0 s
// pre-market to 55.8 s after the open, and an exact reopen at a desk start took 53.8 s.) Background work keeps at least half
// of the event loop during a foreground operation (more when the loop has nothing else to do between its pieces), and all of
// it otherwise; live lines (I/O) are applied in every iteration either way, with less delay than before.

/** Longest rest given to the event loop after one background piece while a foreground operation runs (ms). */
export const MAX_REST_MS = 50;
const fg = [], bg = [];
let immediate = false, timer = null, restUntil = 0, foreground = 0, lastBg = false;
// Diagnostics (watchTurns): what the pieces of each class did while a window was being watched.
const watchers = new Set();
const now = () => performance.now();
const resting = () => foreground > 0 && now() < restUntil;
function arm() {
  if (fg.length || (bg.length && !resting())) { if (!immediate) { immediate = true; setImmediate(pump); } return; }
  if (bg.length && !timer && !immediate) timer = setTimeout(pump, Math.max(1, Math.ceil(restUntil - now())));
}
function pump() {
  immediate = false;
  if (timer) { clearTimeout(timer); timer = null; }
  const rest = resting();
  const takeBg = bg.length && !rest && (!fg.length || !lastBg);
  const resume = takeBg ? bg.shift() : fg.shift();
  if (resume) { lastBg = Boolean(takeBg); for (const w of watchers) { if (takeBg) w.bgPieces++; else w.fgPieces++; } }
  arm();
  if (!resume) return;
  resume();
  if (takeBg) { // the piece runs in the microtask resume() queued, before this one: its length sets the rest
    const t0 = now();
    queueMicrotask(() => { const t = now(), d = t - t0; restUntil = t + Math.min(MAX_REST_MS, d); for (const w of watchers) { w.bgMs += d; if (d > w.bgLongestMs) w.bgLongestMs = d; } });
  }
}
/** Resolves on a later event-loop iteration, after the pieces of its class that asked before it (replay work). */
export function fairTurn() {
  return new Promise(resolve => { fg.push(resolve); arm(); });
}
/** fairTurn for background pieces (live history merges, snapshot builds): rests between pieces during a foreground operation. */
export function backgroundTurn() {
  return new Promise(resolve => { bg.push(resolve); arm(); });
}
/** Run `fn` (async) as a foreground operation: background pieces leave the event loop free iterations until it settles. */
export async function inForeground(fn) {
  foreground++;
  try { return await fn(); } finally { foreground--; if (!foreground) { arm(); for (const w of idleWaiters.splice(0)) w(); } }
}
// Work that can wait for every foreground operation (perf/reopen-desk: the start-up recording recovery scan — reading and
// decoding whole unindexed segments — shared the event loop, the zlib/file threadpool and the disk with the first reopen of
// a desk start). Its pieces take backgroundTurn and, before each, wait here while a foreground operation runs.
const idleWaiters = [];
/** Resolves at once when no foreground operation runs, else when the last one running settles. */
export function foregroundIdle() {
  return foreground > 0 ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve();
}
/** A turn for deferrable background work: waits while a foreground operation runs, then takes a backgroundTurn. */
export async function idleTurn() {
  do await foregroundIdle(); while (foreground > 0);
  await backgroundTurn();
}
/** Pieces waiting for their turn now (diagnostics and benches). */
export const fairTurnWaiting = () => fg.length + bg.length;
/**
 * Watch the turns from now (diagnostics: what ran beside a replay open). stop() → { fgPieces, bgPieces, bgMs, bgLongestMs }:
 * pieces resumed per class meanwhile and the background pieces' measured time (ms, rounded).
 */
export function watchTurns() {
  const w = { fgPieces: 0, bgPieces: 0, bgMs: 0, bgLongestMs: 0 }; watchers.add(w);
  return { stop() { watchers.delete(w); return { fgPieces: w.fgPieces, bgPieces: w.bgPieces, bgMs: Math.round(w.bgMs), bgLongestMs: Math.round(w.bgLongestMs) }; } };
}
/** A foreground operation is running (diagnostics and tests). */
export const foregroundActive = () => foreground > 0;
