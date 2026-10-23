// Event-loop stall watch for the desk hub (October 21 Rithmic feed drop): the bridge stops itself after 20 s without
// the hub's 1 s heartbeat, which only a blocked event loop can cause. A timer checks every `everyMs`; when it runs
// more than `thresholdMs` late, one line is logged with the stall's length, what was running during it (named
// activities that were open at any moment of the stall, e.g. "replay-3 seek") and the heap in use.
// docs/LIVE_PROTOCOL.md#bridge-supervision.
//
// perf/start-and-live-budgets (F19.08: two ~1.25 s hub stalls right after a desk restart, cause unknown): the desk logs
// every stall over 1 s (the budget) instead of 2 s; short synchronous jobs that ran long are named with their own time
// (measure(): the 50 ms flush, heat sampling and alerts, the status broadcast, source lines handled in one burst), and
// garbage-collection time during the stall is added when it is a real part of it ("GC n ms": ≥ 100 ms or ≥ a quarter of
// the stall), so a stall that is mostly GC says so.
import { PerformanceObserver } from 'node:perf_hooks';

export class StallWatch {
  /**
   * @param {{ thresholdMs?: number, everyMs?: number, log?: (line: string) => void, now?: () => number, heap?: () => number }} [o]
   */
  constructor({ thresholdMs = 2000, everyMs = 250, log = line => console.log(line), now = () => performance.now(), heap = () => process.memoryUsage().heapUsed } = {}) {
    Object.assign(this, { thresholdMs, everyMs, log, now, heap });
    this.open = new Map(); this.nextId = 1; this.recent = []; // ended activities: { label, start, end }
    this.last = this.now(); this.timer = null; this.stalls = []; // the last 20 stalls logged: { ms, running }
    this.gcs = []; // recent garbage collections: { start, end } (performance.now time)
  }
  start() {
    if (!this.timer) {
      this.last = this.now(); this.timer = setInterval(() => this.check(), this.everyMs); this.timer.unref?.();
      try { this.gcObserver = new PerformanceObserver(list => { for (const e of list.getEntries()) this.noteGc(e.startTime, e.duration); }); this.gcObserver.observe({ entryTypes: ['gc'] }); } catch { this.gcObserver = null; }
    }
    return this;
  }
  stop() { clearInterval(this.timer); this.timer = null; this.gcObserver?.disconnect(); this.gcObserver = null; }
  /** A garbage collection from `start` lasting `ms` (the observer's entries; tests call it directly). */
  noteGc(start, ms) { this.gcs.push({ start, end: start + ms }); if (this.gcs.length > 500) this.gcs.splice(0, 250); }
  /**
   * Run `fn` synchronously; when it took at least `minMs`, it is remembered as an activity with its own time
   * ("flush 1,180 ms"), so a stall it caused is named. Cheap enough for every timer turn.
   */
  measure(label, fn, minMs = 100) {
    const start = this.now();
    try { return fn(); } finally { const end = this.now(); if (end - start >= minMs) this.ended(label + ' ' + Math.round(end - start).toLocaleString('en-US') + ' ms', start, end); }
  }
  /** Remember an activity that ran from `start` to `end` (now() time). */
  ended(label, start, end) { this.recent.push({ label, start, end }); if (this.recent.length > 200) this.recent.shift(); }
  /** Labels of the activities running at any moment in (since, at], and the garbage-collection time within it (ms). */
  runningBetween(since, at = this.now()) {
    const running = [...new Set([...this.recent.filter(a => a.end > since && a.start <= at).map(a => a.label), ...[...this.open.values()].map(a => a.label)])];
    let gcMs = 0; for (const g of this.gcs) gcMs += Math.max(0, Math.min(g.end, at) - Math.max(g.start, since));
    return { running, gcMs: Math.round(gcMs) };
  }
  /** Mark an activity as running; returns the function that ends it. */
  begin(label) {
    const id = this.nextId++; this.open.set(id, { label, start: this.now() });
    return () => { const a = this.open.get(id); if (!a) return; this.open.delete(id); this.ended(a.label, a.start, this.now()); };
  }
  /** Run `fn` as a named activity (sync or async). */
  async track(label, fn) { const end = this.begin(label); try { return await fn(); } finally { end(); } }
  /** One timer turn: a turn more than thresholdMs late is a stall (logged, returned). */
  check(at = this.now()) {
    const since = this.last, ms = at - since - this.everyMs; this.last = at;
    this.recent = this.recent.filter(a => a.end >= at - 60e3);
    if (this.gcs.length && this.gcs[0].end < at - 60e3) this.gcs = this.gcs.filter(g => g.end >= at - 60e3);
    if (!(ms > this.thresholdMs)) return null;
    const { running, gcMs: gcAll } = this.runningBetween(since, at);
    const gcMs = gcAll >= 100 || gcAll >= ms / 4 ? gcAll : 0; // named when it is a real part of the stall (≥ 100 ms or ≥ a quarter of it)
    const stall = { ms: Math.round(ms), running, ...(gcMs ? { gcMs } : {}) };
    this.stalls.push(stall); if (this.stalls.length > 20) this.stalls.shift();
    let heap = null; try { heap = Math.round(this.heap() / 1048576); } catch { /* not available */ }
    this.log('[desk] event loop stalled ' + stall.ms.toLocaleString('en-US') + ' ms (running: ' + (running.length ? running.join(', ') : 'not known') + (gcMs ? '; GC ' + gcMs.toLocaleString('en-US') + ' ms' : '') + ')' + (heap != null ? ' heap ' + heap.toLocaleString('en-US') + ' MB' : ''));
    return stall;
  }
}
