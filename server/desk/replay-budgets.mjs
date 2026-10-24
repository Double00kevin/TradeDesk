// Replay seek and resource budgets (docs/DEFINITIONS.md#budgets, final acceptance): every seek, open and reopen is timed
// and compared with its budget; misses are reported (status, server.log), never hidden. Memory: the hub heap budget
// tightens the in-memory replay checkpoint cap (DeskService.checkpointCapNow).

/** Budgets in ms, by what the replay had to do (DEFINITIONS.md "Resource budgets"). */
export const SEEK_BUDGET_MS = {
  keyframe: 2000, // keyframe seek
  checkpoint: 15000, // seek in a range already replayed (resumed from a kept checkpoint)
  cold: 60000, // cold first seek / rebuild from the range start (to state; browser delivery is measured on the desk)
  forward: 60000, // forward seek with no checkpoint or keyframe ahead: the messages in between are applied (cold budget)
  'reopen-checkpoint': 10000, // exact reopen with its own checkpoint
  'reopen-keyframe': 15000, // reopen resumed from a keyframe, then replayed to the saved position
  'reopen-replay': 60000, // cold reopen
  open: 60000, // a new replay opened at its range start
  'day-keyframe': 60000, // cold first seek served from a precomputed day keyframe (day-keyframes.mjs): the cold-seek budget
  'reopen-day-keyframe': 60000, // cold reopen served from a precomputed day keyframe: the cold-reopen budget
};
/** Hub memory budget (bytes): post-GC heap ≤ 2.0 GB, RSS ≤ 3 GB. */
export const HEAP_BUDGET_BYTES = 2 * 1024 ** 3, RSS_BUDGET_BYTES = 3 * 1024 ** 3;
/** Above this share of the heap budget, the replay checkpoint cap shrinks to what the checkpoints hold now minus half. */
export const HEAP_PRESSURE = 0.8;
/**
 * Kept in-memory replay checkpoints may use only the heap left below this share of the budget by everything else
 * (fix/full-day-replay: one checkpoint of twelve full-MBO-day markets is ~0.5 GB beside the markets' own ~0.6 GB, which with
 * a seek's snapshots reached 1.92 GB post-GC on an isolated hub; seeks then resume from keyframes on disk instead).
 */
export const CHECKPOINT_ROOM = 0.5;

/** The budget kind of a seek, from how it was served. */
export function seekKind({ fromKeyframe, fromCheckpoint, backward }) {
  if (fromKeyframe) return 'keyframe';
  if (fromCheckpoint) return 'checkpoint';
  return backward ? 'cold' : 'forward';
}
/** One timed operation against its budget: { kind, ms, budgetMs, over, atMs }. */
export function judge(kind, ms, atMs = Date.now()) {
  const budgetMs = SEEK_BUDGET_MS[kind] ?? null;
  return { kind, ms: Math.round(ms), budgetMs, over: budgetMs != null && ms > budgetMs, atMs };
}
/** Plain server.log line for a budget miss. */
export function missLine(group, action, j) {
  return '[desk] ' + group + ' ' + action + ' over budget: ' + j.kind + ' ' + (j.ms / 1000).toFixed(2) + ' s > ' + (j.budgetMs / 1000) + ' s (docs/DEFINITIONS.md#budgets)';
}
/** Memory figures against the budgets, from process.memoryUsage()-like numbers. */
export function memoryReport({ heapUsed, rss }) {
  return { heapUsed, heapBudget: HEAP_BUDGET_BYTES, heapOver: heapUsed > HEAP_BUDGET_BYTES, rss, rssBudget: RSS_BUDGET_BYTES, rssOver: rss > RSS_BUDGET_BYTES, pressure: heapUsed > HEAP_PRESSURE * HEAP_BUDGET_BYTES };
}

/**
 * Worker memory model for a parallel seek (perf/day-keyframes-precompute; TradeDesk's own rule): an instrument's worker holds
 * its market's state at the target, which grows with the instrument's recorded lines from the range start (tape, heat
 * columns, book), plus the isolate's own base. Measured on the desk PC on 2026-10-23 (handoff): see WORKER_BYTES_PER_LINE.
 * The main thread holds each result's encoded bytes until all are in (MAIN_BYTES_PER_LINE).
 */
export const WORKER_BASE_BYTES = 64 * 2 ** 20, WORKER_BYTES_PER_LINE = 3.5, MAIN_BYTES_PER_LINE = 0.8;
/** RSS share a parallel seek may plan up to (the rest is margin for the event loop's own garbage and the decode). */
export const SEEK_RSS_SHARE = 0.9;
/**
 * How many worker threads a parallel seek may run at once so the hub's RSS stays within its budget: the most `max` such that
 * the RSS now, the results the main thread will hold and the `w` largest instruments' workers (the seek runs the longest
 * first, so the largest run together) fit SEEK_RSS_SHARE of the RSS budget. At least one. linesByKey: each instrument's
 * recorded lines from the range start to the target.
 */
export function seekWorkersFor({ linesByKey, rssNow, max, budget = RSS_BUDGET_BYTES }) {
  const est = linesByKey.map(n => WORKER_BASE_BYTES + WORKER_BYTES_PER_LINE * n).sort((a, b) => b - a);
  const room = SEEK_RSS_SHARE * budget - rssNow - MAIN_BYTES_PER_LINE * linesByKey.reduce((a, b) => a + b, 0);
  let w = 0, used = 0;
  while (w < Math.min(max, est.length) && used + est[w] <= room) used += est[w++];
  return Math.max(1, w);
}
