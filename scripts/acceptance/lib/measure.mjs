// Sampling for the budget and endurance runs: hub metrics (GET /api/desk/metrics), the hook's per-window browser metrics
// (frames, long tasks, input latency, live data latency; reset after each sample so each covers its own interval), the JS
// heap of every browser window (CDP), and new server.log lines (event-loop stall lines, heartbeat-lost exits).
import { open, stat } from 'node:fs/promises';
import { hook, pageHeap } from './browser.mjs';
import { histogram, mergeHist, histPercentile, histCount, percentile, judgeFrame, judgeInput, judgeDataLatency, judgeStalls, judgeHub, judgeBrowserHeap, judgeGrowth, BUDGETS, FRAME_QUANTUM_MS } from './budgets.mjs';

export async function hubMetrics(url) {
  const r = await fetch(url.replace(/\/$/, '') + '/api/desk/metrics'); if (!r.ok) throw Error('metrics ' + r.status);
  return r.json();
}

export class Sampler {
  constructor({ context, page, url, serverLog = null }) { Object.assign(this, { context, page, url, serverLog }); this.lastAt = 0; this.logOffset = null; }
  /** Start of a measured interval: forget browser samples, remember where server.log ends. */
  async begin() {
    await hook(this.page, 'metrics.reset'); this.lastAt = Date.now();
    if (this.serverLog) { try { this.logOffset = (await stat(this.serverLog)).size; } catch { this.logOffset = 0; } }
  }
  async readLog() {
    if (!this.serverLog) return null;
    const out = { stallMs: [], heartbeatLost: 0, sourceStops: [] };
    try {
      const st = await stat(this.serverLog); if (this.logOffset == null || st.size < this.logOffset) this.logOffset = 0;
      if (st.size === this.logOffset) return out;
      const fh = await open(this.serverLog, 'r'); const buf = Buffer.alloc(Math.min(8 << 20, st.size - this.logOffset));
      await fh.read(buf, 0, buf.length, this.logOffset); await fh.close(); this.logOffset += buf.length;
      for (const line of buf.toString('utf8').split('\n')) {
        const m = /event loop stalled ([\d,]+) ms/.exec(line); if (m) out.stallMs.push(Number(m[1].replace(/,/g, '')));
        if (/hub heartbeat lost/.test(line)) out.heartbeatLost++;
        if (/\[desk\] rithmic (stopped|reconnecting|error)/.test(line)) out.sourceStops.push(line.trim().slice(0, 240));
      }
    } catch (e) { out.error = e.message; }
    return out;
  }
  /** One sample of the interval since the previous one (or begin()). */
  async sample() {
    const atMs = Date.now(), since = this.lastAt; this.lastAt = atMs;
    const [hub, snap] = await Promise.all([hubMetrics(this.url).catch(e => ({ error: e.message })), hook(this.page, 'metrics.snapshot', [true]).catch(e => ({ error: e.message }))]);
    await hook(this.page, 'metrics.reset').catch(() => {});
    const pages = this.context.pages(), heaps = [];
    for (const [i, p] of pages.entries()) heaps.push({ page: i, main: p === this.page, ...(await pageHeap(this.context, p)) });
    const windows = (snap.windows || []).map(w => ({ index: w.index, main: w.main, closed: w.closed, frames: w.frames, frameHist: histogram(w.frameSamples || []), longTasks: (w.longSamples || []).map(x => Math.round(x.duration)),
      inputs: w.inputs, inputHist: histogram(fillInputs(w.eventSamples || [], w.inputs)), frameP95: w.frameP95, frameP99: w.frameP99 }));
    return { kind: 'sample', atMs, sinceMs: since, elapsedMs: atMs - since,
      hub: hub.error ? { error: hub.error } : { heapUsed: hub.memory.heapUsed, rss: hub.memory.rss, peak: hub.peak, postGc: (hub.gc?.postGc || []).filter(x => x.atMs > since).map(x => [x.atMs, x.heapUsed]), lastPostGc: hub.gc?.lastPostGc || null,
        stalls: (hub.eventLoop?.stalls || []).filter(x => x.atMs > since), maxLagMs: hub.eventLoop?.maxLagMs, deskStalls: hub.eventLoop?.deskStallWatch?.length || 0,
        heartbeatLost: hub.rithmic?.heartbeatLost?.length || 0, rithmic: hub.rithmic?.status ? { state: hub.rithmic.status.state, reason: hub.rithmic.status.reason } : null,
        recorder: hub.recorder ? { lines: hub.recorder.lines, failures: hub.recorder.failures } : null, gaps: (hub.markets || []).reduce((a, m) => a + (m.gaps || 0), 0) },
      windows, dataLatencyHist: histogram(snap.dataLatency?.samples || []), dataLatencyN: snap.dataLatency?.n || 0, dataLatencyDropped: snap.dataLatency?.dropped || 0,
      heaps, log: await this.readLog(), browserError: snap.error || null };
  }
}

/** Event Timing reports interactions ≥ 16 ms only; the remaining counted inputs are filled in at 16 ms (an upper bound). */
export function fillInputs(events, inputs) {
  const byId = new Map(); for (const e of events) byId.set(e.id, Math.max(byId.get(e.id) || 0, e.duration));
  const out = [...byId.values()]; while (out.length < (inputs || 0)) out.push(16); return out;
}

/** Judge a list of samples against every budget (budgets.mjs). `startMs`: when the run started (growth baseline). */
export function judgeSamples(samples, { startMs = samples[0]?.sinceMs ?? 0 } = {}) {
  const byWin = new Map();
  for (const s of samples) for (const w of s.windows || []) {
    const k = (w.main ? 'main' : 'child-' + w.index); const x = byWin.get(k) || { hist: {}, long200: 0, minutes: 0, frames: 0 };
    x.hist = mergeHist(x.hist, w.frameHist); x.long200 += (w.longTasks || []).filter(d => d > 200).length; if (w.frames) x.minutes += s.elapsedMs / 60e3; x.frames += w.frames || 0; byWin.set(k, x);
  }
  const frame = [...byWin.entries()].map(([k, x]) => ({ window: k, frames: x.frames, ...judgeFrame({ p95: histPercentile(x.hist, 95), p99: histPercentile(x.hist, 99), longOver200: x.long200, minutes: x.minutes }) }));
  const inputHist = mergeHist(...samples.flatMap(s => (s.windows || []).map(w => w.inputHist)));
  const latHist = mergeHist(...samples.map(s => s.dataLatencyHist));
  const postGc = samples.flatMap(s => s.hub?.postGc || []).map(([atMs, bytes]) => ({ atMs, bytes }));
  const maxPostGc = Math.max(0, ...postGc.map(x => x.bytes), ...samples.map(s => s.hub?.peak?.postGcHeap || 0));
  const maxRss = Math.max(0, ...samples.map(s => Math.max(s.hub?.rss || 0, s.hub?.peak?.rss || 0)));
  const stallMs = [...samples.flatMap(s => (s.hub?.stalls || []).map(x => x.ms)), ...samples.flatMap(s => s.log?.stallMs || [])];
  const heapByPage = new Map(); for (const s of samples) for (const h of s.heaps || []) { const k = h.main ? 'main' : 'child-' + h.page; const x = heapByPage.get(k) || { main: h.main, max: null, pts: [] }; if (h.used != null) { x.max = Math.max(x.max ?? 0, h.used); x.pts.push({ atMs: s.atMs, bytes: h.used }); } heapByPage.set(k, x); }
  const first = samples.find(s => s.hub?.recorder), last = [...samples].reverse().find(s => s.hub?.recorder);
  const recorderFailures = first && last ? last.hub.recorder.failures - first.hub.recorder.failures : null;
  const hbFirst = samples.find(s => s.hub && !s.hub.error)?.hub.heartbeatLost ?? 0, hbLast = [...samples].reverse().find(s => s.hub && !s.hub.error)?.hub.heartbeatLost ?? 0;
  const heartbeatExits = (hbLast - hbFirst) + samples.reduce((a, s) => a + (s.log?.heartbeatLost || 0), 0);
  return {
    frameQuantumMs: FRAME_QUANTUM_MS,
    'BUD-FRAME': frame,
    'BUD-INPUT': judgeInput({ p95: histPercentile(inputHist, 95), p99: histPercentile(inputHist, 99), n: histCount(inputHist) }),
    'BUD-DATALAT': judgeDataLatency({ p95: histPercentile(latHist, 95), p99: histPercentile(latHist, 99), n: histCount(latHist) }),
    'BUD-BHEAP': [...heapByPage.entries()].map(([k, x]) => ({ window: k, ...judgeBrowserHeap({ bytes: x.max, main: x.main }) })),
    'BUD-HUB': { ...judgeHub({ maxPostGcHeap: maxPostGc || null, maxRss: maxRss || null }), stalls: judgeStalls(stallMs) },
    growth: { hub: judgeGrowth(postGc, { startMs, pct: BUDGETS.growth.hubPct, absBytes: BUDGETS.growth.hubAbsBytes }), browser: [...heapByPage.entries()].map(([k, x]) => ({ window: k, ...judgeGrowth(x.pts, { startMs, pct: BUDGETS.growth.browserPct }) })) },
    loss: { status: recorderFailures == null ? 'SKIP' : recorderFailures === 0 && heartbeatExits === 0 ? 'PASS' : 'FAIL', recorderFailures, heartbeatExits, feedGaps: last?.hub?.gaps ?? null },
    samples: samples.length, minutes: Math.round(samples.reduce((a, s) => a + s.elapsedMs, 0) / 6e3) / 10,
  };
}
export { percentile };
