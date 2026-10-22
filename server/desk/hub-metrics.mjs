// Read-only hub metrics for final acceptance (docs/ACCEPTANCE.md; DEFINITIONS "Resource budgets"): served by
// GET /api/desk/metrics (server/hub.mjs). Observes only: process memory, heap after each garbage collection, event-loop
// delay and stalls of 1 s or more (the budget's threshold; the desk's own StallWatch logs stalls over 2 s with what was
// running), Rithmic bridge exits after a lost hub heartbeat, recorder write failures, feed gaps and replay budget timings.
// It changes nothing in the desk and holds bounded rings only.
import { monitorEventLoopDelay, PerformanceObserver } from 'node:perf_hooks';

const RING = 2000;
const ring = (a, v) => { a.push(v); if (a.length > RING) a.shift(); };

export class HubMetrics {
  /** @param {{ desk?: any, stallMs?: number, everyMs?: number, now?: () => number, memory?: () => NodeJS.MemoryUsage }} [o] */
  constructor({ desk = null, stallMs = 1000, everyMs = 100, now = () => Date.now(), memory = () => process.memoryUsage() } = {}) {
    Object.assign(this, { desk, stallMs, everyMs, now, memory });
    this.startedAt = now();
    this.stalls = []; this.maxLagMs = 0; this.postGc = []; this.gcCount = 0; this.minutes = [];
    this.heartbeatLost = []; this.lastReason = null; this.rithmicExits = [];
    this.peak = { heapUsed: 0, rss: 0, postGcHeap: 0 };
  }
  start() {
    if (this.timer) return this;
    this.eld = monitorEventLoopDelay({ resolution: 20 }); this.eld.enable();
    this.eldMinute = monitorEventLoopDelay({ resolution: 20 }); this.eldMinute.enable();
    let last = performance.now();
    this.timer = setInterval(() => {
      const t = performance.now(), lag = t - last - this.everyMs; last = t;
      if (lag > this.maxLagMs) this.maxLagMs = lag;
      if (lag >= this.stallMs) ring(this.stalls, { atMs: this.now(), ms: Math.round(lag) });
      const m = this.memory(); if (m.heapUsed > this.peak.heapUsed) this.peak.heapUsed = m.heapUsed; if (m.rss > this.peak.rss) this.peak.rss = m.rss;
    }, this.everyMs); this.timer.unref?.();
    this.sourceTimer = setInterval(() => this.watchSources(), 1000); this.sourceTimer.unref?.();
    this.minuteTimer = setInterval(() => {
      const h = this.eldMinute; ring(this.minutes, { atMs: this.now(), maxMs: h.max / 1e6, p99Ms: h.percentile(99) / 1e6, meanMs: h.mean / 1e6 }); h.reset();
    }, 60e3); this.minuteTimer.unref?.();
    try {
      this.gcObserver = new PerformanceObserver(list => {
        for (const e of list.getEntries()) {
          this.gcCount++;
          const m = this.memory(); ring(this.postGc, { atMs: this.now(), heapUsed: m.heapUsed, rss: m.rss, gcMs: Math.round(e.duration * 10) / 10 });
          if (m.heapUsed > this.peak.postGcHeap) this.peak.postGcHeap = m.heapUsed;
        }
      });
      this.gcObserver.observe({ entryTypes: ['gc'] });
    } catch { this.gcObserver = null; }
    return this;
  }
  /**
   * Event-loop delay figures for other readers (the Diagnostics route, server/desk/observability.mjs; residuals-final item 8):
   * the same per-minute histogram this class rings every minute — the current minute so far — and the last completed minute,
   * so the hub has one event-loop measurement. ms, 2 decimals; null before start().
   */
  loopFigures() {
    const h = this.eldMinute; if (!h) return { p50: null, p99: null, max: null, samples: 0, window: 'hub metrics not started', lastMinute: null, maxLagMs: null };
    const ms = n => Math.round(n / 1e4) / 100, n = h.count;
    return { p50: n ? ms(h.percentile(50)) : null, p99: n ? ms(h.percentile(99)) : null, max: n ? ms(h.max) : null, samples: n, window: 'this minute so far',
      lastMinute: this.minutes.at(-1) || null, maxLagMs: Math.round(this.maxLagMs) };
  }
  stop() { clearInterval(this.timer); clearInterval(this.sourceTimer); clearInterval(this.minuteTimer); this.timer = null; this.eld?.disable(); this.eldMinute?.disable(); this.gcObserver?.disconnect(); }
  /** Count Rithmic bridge stops caused by a lost hub heartbeat (status reason server-heartbeat-lost), once per occurrence. */
  watchSources() {
    const r = this.desk?.sourceStatus?.rithmic; if (!r) return;
    const reason = r.reason ?? null;
    if (reason === 'server-heartbeat-lost' && this.lastReason !== reason) ring(this.heartbeatLost, { atMs: this.now(), state: r.state, exit: r.exit ?? null });
    if (r.exit !== undefined && (this.lastExit !== r.exit || this.lastReason !== reason) && ['stopped', 'reconnecting', 'error'].includes(r.state)) ring(this.rithmicExits, { atMs: this.now(), state: r.state, reason, exit: r.exit });
    this.lastReason = reason; this.lastExit = r.exit;
  }
  snapshot() {
    const m = this.memory(), d = this.desk;
    const markets = d ? [...d.markets.values()].filter(x => !String(x.id).startsWith('replay-')).map(x => ({ id: x.id, trades: x.counters?.trades ?? 0, gaps: x.counters?.gaps ?? 0, droppedBeforeImage: x.counters?.droppedBeforeImage ?? 0, historyDropped: x.historyDropped ?? 0 })) : [];
    const replays = d ? [...d.replays.values()].map(r => ({ group: r.group, keys: r.session?.keys, state: r.session?.state, clockUs: r.session?.clockUs, lastOpen: r.lastOpen || null, lastSeek: r.lastSeek || null, misses: r.budgetMisses || 0, checkpoints: r.checkpoints?.length ?? 0 })) : [];
    return {
      v: 1, pid: process.pid, atMs: this.now(), startedAt: this.startedAt, uptimeS: Math.round(process.uptime()),
      memory: { heapUsed: m.heapUsed, heapTotal: m.heapTotal, rss: m.rss, external: m.external, arrayBuffers: m.arrayBuffers },
      peak: { ...this.peak },
      gc: { count: this.gcCount, lastPostGc: this.postGc.at(-1) || null, postGc: this.postGc.slice(-200) },
      eventLoop: { stallThresholdMs: this.stallMs, stalls: [...this.stalls], maxLagMs: Math.round(this.maxLagMs), delayMaxMs: this.eld ? this.eld.max / 1e6 : null, delayP99Ms: this.eld ? this.eld.percentile(99) / 1e6 : null, minutes: this.minutes.slice(-400),
        deskStallWatch: d?.stallWatch?.stalls ? [...d.stallWatch.stalls] : [] },
      rithmic: { status: d?.sourceStatus?.rithmic ?? null, heartbeatLost: [...this.heartbeatLost], exits: [...this.rithmicExits] },
      sources: d ? Object.fromEntries(Object.entries(d.sourceStatus).map(([k, v]) => [k, { state: v.state, reason: v.reason }])) : {},
      recorder: d?.recorder ? { enabled: d.recorder.enabled, lines: d.recorder.lines, failures: d.recorder.failures, lastError: (d.recorder.errors || []).at(-1) ? { op: d.recorder.errors.at(-1).op, file: d.recorder.errors.at(-1).file, code: d.recorder.errors.at(-1).code } : null } : null,
      markets, replays,
    };
  }
}
