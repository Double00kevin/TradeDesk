// Event-loop stall watch for the desk hub (October 21 Rithmic feed drop): the bridge stops itself after 20 s without
// the hub's 1 s heartbeat, which only a blocked event loop can cause. A timer checks every `everyMs`; when it runs
// more than `thresholdMs` late, one line is logged with the stall's length, what was running during it (named
// activities that were open at any moment of the stall, e.g. "replay-3 seek") and the heap in use.
// docs/LIVE_PROTOCOL.md#bridge-supervision.

export class StallWatch {
  /**
   * @param {{ thresholdMs?: number, everyMs?: number, log?: (line: string) => void, now?: () => number, heap?: () => number }} [o]
   */
  constructor({ thresholdMs = 2000, everyMs = 250, log = line => console.log(line), now = () => performance.now(), heap = () => process.memoryUsage().heapUsed } = {}) {
    Object.assign(this, { thresholdMs, everyMs, log, now, heap });
    this.open = new Map(); this.nextId = 1; this.recent = []; // ended activities: { label, start, end }
    this.last = this.now(); this.timer = null; this.stalls = []; // the last 20 stalls logged: { ms, running }
  }
  start() { if (!this.timer) { this.last = this.now(); this.timer = setInterval(() => this.check(), this.everyMs); this.timer.unref?.(); } return this; }
  stop() { clearInterval(this.timer); this.timer = null; }
  /** Mark an activity as running; returns the function that ends it. */
  begin(label) {
    const id = this.nextId++; this.open.set(id, { label, start: this.now() });
    return () => { const a = this.open.get(id); if (!a) return; this.open.delete(id); this.recent.push({ ...a, end: this.now() }); if (this.recent.length > 200) this.recent.shift(); };
  }
  /** Run `fn` as a named activity (sync or async). */
  async track(label, fn) { const end = this.begin(label); try { return await fn(); } finally { end(); } }
  /** One timer turn: a turn more than thresholdMs late is a stall (logged, returned). */
  check(at = this.now()) {
    const since = this.last, ms = at - since - this.everyMs; this.last = at;
    this.recent = this.recent.filter(a => a.end >= at - 60e3);
    if (!(ms > this.thresholdMs)) return null;
    const running = [...new Set([...this.recent.filter(a => a.end > since).map(a => a.label), ...[...this.open.values()].map(a => a.label)])];
    const stall = { ms: Math.round(ms), running };
    this.stalls.push(stall); if (this.stalls.length > 20) this.stalls.shift();
    let heap = null; try { heap = Math.round(this.heap() / 1048576); } catch { /* not available */ }
    this.log('[desk] event loop stalled ' + stall.ms.toLocaleString('en-US') + ' ms (running: ' + (running.length ? running.join(', ') : 'not known') + ')' + (heap != null ? ' heap ' + heap.toLocaleString('en-US') + ' MB' : ''));
    return stall;
  }
}
