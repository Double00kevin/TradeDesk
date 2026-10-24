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
