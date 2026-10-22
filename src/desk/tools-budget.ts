// Per-tool resource budget (docs/TOOLS.md#budget): CPU time per frame, one-callback limit, throttles, delivery and message
// rates. Pure (clock injected) so the policy is tested with hand-worked times.

export const BUDGET = {
  frameMs: 1000 / 60,          // a frame window
  cpuPerFrameMs: 4,            // tool callback time allowed per frame window
  overFramesToThrottle: 3,     // over-budget frames within throttleWindowMs → throttled
  throttleWindowMs: 1000,
  throttleHoldMs: 1000,        // deliveries held while throttled
  longCallbackMs: 250,         // one callback this long → stopped
  throttlesToStop: 3,          // throttles within stopWindowMs → stopped
  stopWindowMs: 30_000,
  deliveriesPerSecond: 20,     // host → tool, all channels
  messagesPerSecond: 50,       // tool → host (sandbox); the excess is dropped
  messagesStopPerSecond: 200,  // more in one second → stopped
  pingEveryMs: 1000,           // sandbox responsiveness
  noPongStopMs: 3000,
};
export type BudgetReport = { cpuMsPerSecond: number; longestMs: number; overFrames: number; throttles: number; throttled: boolean; deliveriesPerSecond: number; coalesced: number;
  messagesPerSecond: number; droppedMessages: number; refused: number; stopped: string | null; cpuReported: boolean };

export class ToolBudget {
  private frames = new Map<number, number>();       // frame index → ms used
  private overFrameTimes: number[] = [];
  private throttleTimes: number[] = [];
  private heldUntil = 0;
  private cpu: [number, number][] = [];              // [time, ms] in the last second
  private deliveries: number[] = [];
  private messages: number[] = [];
  longestMs = 0; overFrames = 0; throttles = 0; coalesced = 0; droppedMessages = 0; refused = 0; stopped: string | null = null;
  constructor(private o: { now: () => number; onStop: (reason: string) => void; onThrottle?: (until: number) => void; cpuReported?: boolean }) {}
  private stop(reason: string) { if (this.stopped) return; this.stopped = reason; this.o.onStop(reason); }
  /** Account `ms` of tool time that ended at `at` (default now). */
  record(ms: number, at = this.o.now()) {
    if (this.stopped || !(ms >= 0)) return;
    if (ms > this.longestMs) this.longestMs = ms;
    this.cpu.push([at, ms]);
    if (ms >= BUDGET.longCallbackMs) { this.stop('over budget: one callback took ' + Math.round(ms) + ' ms (limit ' + BUDGET.longCallbackMs + ' ms)'); return; }
    const f = Math.floor(at / BUDGET.frameMs), before = this.frames.get(f) || 0, used = before + ms;
    this.frames.set(f, used);
    if (this.frames.size > 120) for (const k of this.frames.keys()) { if (k < f - 60) this.frames.delete(k); else break; }
    if (before <= BUDGET.cpuPerFrameMs && used > BUDGET.cpuPerFrameMs) {
      this.overFrames++; this.overFrameTimes.push(at);
      this.overFrameTimes = this.overFrameTimes.filter(t => at - t < BUDGET.throttleWindowMs);
      if (this.overFrameTimes.length >= BUDGET.overFramesToThrottle && at >= this.heldUntil) {
        this.overFrameTimes = [];
        this.throttles++; this.throttleTimes.push(at); this.heldUntil = at + BUDGET.throttleHoldMs; this.o.onThrottle?.(this.heldUntil);
        this.throttleTimes = this.throttleTimes.filter(t => at - t < BUDGET.stopWindowMs);
        if (this.throttleTimes.length >= BUDGET.throttlesToStop) this.stop('over budget: throttled ' + BUDGET.throttlesToStop + ' times in ' + BUDGET.stopWindowMs / 1000 + ' s');
      }
    }
  }
  /** Run a tool callback, timing it. Exceptions propagate (the host stops the tool for them). */
  run<T>(fn: () => T): T {
    const t0 = this.o.now();
    try { return fn(); } finally { const t1 = this.o.now(); this.record(t1 - t0, t1); }
  }
  /** Whether a delivery may go now (not throttled, ≤ deliveriesPerSecond); a refusal is counted as coalesced. */
  allowDelivery(now = this.o.now()) {
    if (this.stopped) return false;
    if (now < this.heldUntil) { this.coalesced++; return false; }
    this.deliveries = this.deliveries.filter(t => now - t < 1000);
    if (this.deliveries.length >= BUDGET.deliveriesPerSecond) { this.coalesced++; return false; }
    this.deliveries.push(now); return true;
  }
  /** Milliseconds until a held delivery may be tried again. */
  retryIn(now = this.o.now()) {
    if (now < this.heldUntil) return Math.ceil(this.heldUntil - now);
    const oldest = this.deliveries[0]; return oldest == null ? 0 : Math.max(1, Math.ceil(oldest + 1000 - now));
  }
  /** A message from a sandboxed tool: false = drop it (over rate); more than messagesStopPerSecond in one second stops the tool. */
  noteMessage(now = this.o.now()) {
    if (this.stopped) return false;
    this.messages = this.messages.filter(t => now - t < 1000); this.messages.push(now);
    if (this.messages.length > BUDGET.messagesStopPerSecond) { this.stop('over budget: more than ' + BUDGET.messagesStopPerSecond + ' messages in one second'); return false; }
    if (this.messages.length > BUDGET.messagesPerSecond) { this.droppedMessages++; return false; }
    return true;
  }
  noteRefused() { this.refused++; }
  /** A sandbox that has not answered a ping for noPongStopMs is stopped. */
  checkResponsive(lastPongAt: number, now = this.o.now()) { if (now - lastPongAt >= BUDGET.noPongStopMs) this.stop('not responding for ' + Math.round((now - lastPongAt) / 1000) + ' s (stopped)'); }
  report(now = this.o.now()): BudgetReport {
    this.cpu = this.cpu.filter(([t]) => now - t < 1000);
    return { cpuMsPerSecond: Math.round(this.cpu.reduce((s, [, ms]) => s + ms, 0) * 10) / 10, longestMs: Math.round(this.longestMs * 10) / 10, overFrames: this.overFrames, throttles: this.throttles,
      throttled: now < this.heldUntil, deliveriesPerSecond: this.deliveries.filter(t => now - t < 1000).length, coalesced: this.coalesced,
      messagesPerSecond: this.messages.filter(t => now - t < 1000).length, droppedMessages: this.droppedMessages, refused: this.refused, stopped: this.stopped, cpuReported: !!this.o.cpuReported };
  }
}
/** One status line for a budget report. */
export function budgetText(r: BudgetReport) {
  return 'CPU ' + r.cpuMsPerSecond + ' ms/s' + (r.cpuReported ? ' (reported by the frame)' : '') + ', longest ' + r.longestMs + ' ms, over-budget frames ' + r.overFrames + ', throttles ' + r.throttles
    + (r.throttled ? ' (throttled now)' : '') + ', deliveries ' + r.deliveriesPerSecond + '/s' + (r.coalesced ? ' (' + r.coalesced + ' coalesced)' : '')
    + (r.messagesPerSecond || r.droppedMessages ? ', messages ' + r.messagesPerSecond + '/s' + (r.droppedMessages ? ' (' + r.droppedMessages + ' dropped)' : '') : '') + (r.refused ? ', refused ' + r.refused : '');
}
