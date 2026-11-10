// Sampling for the budget and endurance runs: hub metrics (GET /api/desk/metrics), the hook's per-window browser metrics
// (frames, long tasks, input latency, live data latency; reset after each sample so each covers its own interval), the JS
// heap of every browser window (CDP), and new server.log lines (event-loop stall lines, heartbeat-lost exits).
import { open, stat } from 'node:fs/promises';
import { hook, pageHeap } from './browser.mjs';
import { forEachRecord } from './recording.mjs';
import { maxOf } from './arrays.mjs';
import { histogram, mergeHist, mergeHistList, histPercentile, histCount, binOf, percentile, judgeFrame, judgeInput, judgeDataLatency, judgeStalls, judgeHub, judgeBrowserHeap, judgeGrowth, BUDGETS, FRAME_QUANTUM_MS } from './budgets.mjs';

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
    const windows = (snap.windows || []).map(w => ({ index: w.index, main: w.main, closed: w.closed, hiddenMs: w.hiddenMs ?? null, frames: w.frames, frameHist: histogram(w.frameSamples || []), longTasks: (w.longSamples || []).map(x => Math.round(x.duration)),
      inputs: w.inputs, inputHist: histogram(fillInputs(w.eventSamples || [], w.inputs)), frameP95: w.frameP95, frameP99: w.frameP99 }));
    return { kind: 'sample', atMs, sinceMs: since, elapsedMs: atMs - since,
      hub: hub.error ? { error: hub.error } : { heapUsed: hub.memory.heapUsed, rss: hub.memory.rss, peak: hub.peak, postGc: (hub.gc?.postGc || []).filter(x => x.atMs > since).map(x => [x.atMs, x.heapUsed]), lastPostGc: hub.gc?.lastPostGc || null,
        stalls: (hub.eventLoop?.stalls || []).filter(x => x.atMs > since), maxLagMs: hub.eventLoop?.maxLagMs, deskStalls: hub.eventLoop?.deskStallWatch?.length || 0,
        heartbeatLost: hub.rithmic?.heartbeatLost?.length || 0, rithmic: hub.rithmic?.status ? { state: hub.rithmic.status.state, reason: hub.rithmic.status.reason } : null,
        recorder: hub.recorder ? { lines: hub.recorder.lines, failures: hub.recorder.failures } : null, gaps: (hub.markets || []).reduce((a, m) => a + (m.gaps || 0), 0) },
      windows, dataLatencyHist: histogram(snap.dataLatency?.samples || []), dataLatencyN: snap.dataLatency?.n || 0, dataLatencyDropped: snap.dataLatency?.dropped || 0,
      dataLatencyPending: snap.dataLatency?.pending || 0, pageLatencyHist: histogram(snap.dataLatency?.page?.samples || []), dataLatencySlowMs: snap.dataLatency?.slowMs ?? null,
      dataLatencySlow: (snap.dataLatency?.slow || []).slice(-SLOW_ROWS_KEPT), dataLatencySlowCut: Math.max(0, (snap.dataLatency?.slow || []).length - SLOW_ROWS_KEPT),
      heaps, log: await this.readLog(), browserError: snap.error || null };
  }
}

const SLOW_ROWS_KEPT = 50_000; // per sample (one minute); more are counted (dataLatencySlowCut) and judged at their source → draw value

/**
 * Hub receive time of each slow live-latency sample's print, from the recording (the recorder's receiveUs prefix is the hub's
 * clock when it applied the line — docs/LIVE_PROTOCOL.md "Five different times"), read by the harness's own reader. A sample
 * names its print by market id and the source line's receive time (T field 10): the first live T / TC line of that market
 * with that field-10 value. Returns Map 'id|receiveUs' → hub receive µs (absent: not in the recording).
 */
export async function hubReceiveTimes(store, samples, { marginUs = 120e6 } = {}) {
  const byId = new Map();
  for (const s of samples) for (const [id, receiveUs, drawMs] of s.dataLatencySlow || []) {
    const x = byId.get(id) || { want: new Set(), from: Infinity, to: -Infinity }; x.want.add(receiveUs);
    x.from = Math.min(x.from, receiveUs - marginUs); x.to = Math.max(x.to, drawMs * 1000 + marginUs); byId.set(id, x);
  }
  const out = new Map();
  for (const [id, x] of byId) {
    const bar = id.indexOf('|'); if (bar < 0) continue;
    const source = id.slice(0, bar), key = id.slice(bar + 1);
    await forEachRecord(store, { source, key, fromUs: x.from, toUs: x.to, types: ['T', 'TC'] }, r => {
      const f10 = r[11]; if (r[3] === 'H' || r[3] === 'I' || !x.want.has(f10)) return;
      const k = id + '|' + f10; if (!out.has(k)) out.set(k, r[0]);
    }).catch(() => {});
  }
  return out;
}

/**
 * Live data latency (DEFINITIONS: hub receive → painted). The hook measures from the source line's receive time (T field 10);
 * the Rithmic bridge fills that field from the Rithmic system's own time stamp (Ssboe / Usecs), so the hook's figure also holds
 * everything before the hub received the line (Rithmic, R|Trader Pro, the bridge). With `hubRecv` (hubReceiveTimes), every
 * slow sample (> the hook's slowMs) is measured again from the hub's own receive time; a sample at or under slowMs keeps its
 * source → draw value, an upper bound of its hub → draw value. Returns the histograms and the split.
 */
export function dataLatencyOf(samples, hubRecv = null) {
  const source = mergeHistList(samples.map(s => s.dataLatencyHist)), page = mergeHistList(samples.map(s => s.pageLatencyHist));
  const rows = samples.flatMap(s => s.dataLatencySlow || []), slowMs = samples.find(s => s.dataLatencySlowMs != null)?.dataLatencySlowMs ?? null;
  const dropped = samples.reduce((a, s) => a + (s.dataLatencyDropped || 0), 0), cut = samples.reduce((a, s) => a + (s.dataLatencySlowCut || 0), 0);
  const base = { dropped, pendingAtEnd: samples.at(-1)?.dataLatencyPending ?? null, slowMs, slowSamples: rows.length + cut,
    source: { p95: histPercentile(source, 95), p99: histPercentile(source, 99), n: histCount(source) }, page: { p95: histPercentile(page, 95), p99: histPercentile(page, 99), n: histCount(page) } };
  if (!hubRecv || slowMs == null) return { hist: source, from: 'source line receive time (T field 10)', ...base };
  // Hub → draw: the slow samples' source → draw values are replaced by their hub → draw values.
  const hist = { ...source }, upstream = [], unmatched = [];
  for (const [id, receiveUs, drawMs] of rows) {
    const srcMs = drawMs - receiveUs / 1000, b = binOf(srcMs), rx = hubRecv.get(id + '|' + receiveUs);
    if (rx == null || !(hist[b] > 0)) { unmatched.push(srcMs); continue; } // kept at its source → draw value
    hist[b] -= 1; if (!hist[b]) delete hist[b];
    const deskMs = drawMs - rx / 1000, h = binOf(deskMs); hist[h] = (hist[h] || 0) + 1; upstream.push((rx - receiveUs) / 1000);
  }
  return { hist, from: 'hub receive time (recording) for samples over ' + slowMs + ' ms; source → draw (an upper bound) at or under it', ...base,
    matched: rows.length - unmatched.length, unmatched: unmatched.length,
    upstream: { n: upstream.length, p50: percentile(upstream, 50), p95: percentile(upstream, 95), max: upstream.length ? maxOf(upstream) : null, note: 'hub receive − source time stamp of the slow samples' } };
}

/** Event Timing reports interactions ≥ 16 ms only; the remaining counted inputs are filled in at 16 ms (an upper bound). */
export function fillInputs(events, inputs) {
  const byId = new Map(); for (const e of events) byId.set(e.id, Math.max(byId.get(e.id) || 0, e.duration));
  const out = [...byId.values()]; while (out.length < (inputs || 0)) out.push(16); return out;
}

/** Judge a list of samples against every budget (budgets.mjs). `startMs`: when the run started (growth baseline). */
/**
 * A window's sample is throttled when the window was hidden for over 10 % of it (minimised, or occluded: Chrome reports a fully
 * covered window as hidden) or drew under 60 % of that window's median frames per sample (Chrome throttles covered, background
 * or display-off windows without always reporting them hidden). DEFINITIONS measure frame time per visible window, so throttled
 * samples are left out of BUD-FRAME and BUD-INPUT (an input's Event Timing duration runs to the next paint, which a throttled
 * window delays by up to seconds) and reported as throttled minutes; a sample in which every window was throttled is left out of
 * BUD-DATALAT too (a draw that waits for a throttled frame is not desk latency).
 */
export function throttledWindows(samples) {
  const frames = new Map();
  for (const s of samples) for (const w of s.windows || []) { const k = winKey(w); if (!frames.has(k)) frames.set(k, []); if (w.frames) frames.get(k).push(w.frames); }
  const median = new Map([...frames].map(([k, xs]) => [k, percentile(xs, 50) ?? 0]));
  return (s, w) => (w.hiddenMs != null && s.elapsedMs > 0 && w.hiddenMs > 0.1 * s.elapsedMs) || (median.get(winKey(w)) > 0 && (w.frames || 0) < 0.6 * median.get(winKey(w)));
}
const winKey = w => (w.main ? 'main' : 'child-' + w.index);
/** Cumulative loss counters need their original baseline, even when percentile budgets use an RTH-only slice. */
export function lossOf(samples) {
  const first = samples.find(s => s.hub?.recorder), last = [...samples].reverse().find(s => s.hub?.recorder);
  const recorderFailures = first && last ? last.hub.recorder.failures - first.hub.recorder.failures : null;
  const hbFirst = samples.find(s => s.hub && !s.hub.error)?.hub.heartbeatLost ?? 0, hbLast = [...samples].reverse().find(s => s.hub && !s.hub.error)?.hub.heartbeatLost ?? 0;
  const heartbeatExits = (hbLast - hbFirst) + samples.reduce((a, s) => a + (s.log?.heartbeatLost || 0), 0);
  return { status: recorderFailures == null ? 'SKIP' : recorderFailures === 0 && heartbeatExits === 0 ? 'PASS' : 'FAIL', recorderFailures, heartbeatExits, feedGaps: last?.hub?.gaps ?? null };
}

export function judgeSamples(samples, { startMs = samples[0]?.sinceMs ?? 0, hubRecv = null } = {}) {
  const byWin = new Map(), throttled = throttledWindows(samples);
  for (const s of samples) for (const w of s.windows || []) {
    const k = winKey(w); const x = byWin.get(k) || { hist: {}, long200: 0, minutes: 0, frames: 0, throttledMinutes: 0 };
    if (throttled(s, w)) { x.throttledMinutes += s.elapsedMs / 60e3; byWin.set(k, x); continue; }
    x.hist = mergeHist(x.hist, w.frameHist); x.long200 += (w.longTasks || []).filter(d => d > 200).length; if (w.frames) x.minutes += s.elapsedMs / 60e3; x.frames += w.frames || 0; byWin.set(k, x);
  }
  // Under half the window's minutes visible and unthrottled: no verdict (too little of the run measured).
  const frame = [...byWin.entries()].map(([k, x]) => {
    const j = judgeFrame({ p95: histPercentile(x.hist, 95), p99: histPercentile(x.hist, 99), longOver200: x.long200, minutes: x.minutes });
    const few = x.minutes < 0.5 * (x.minutes + x.throttledMinutes);
    return { window: k, frames: x.frames, throttledMinutes: Math.round(x.throttledMinutes * 10) / 10, ...j, ...(few ? { status: 'SKIP', note: 'visible and unthrottled for under half the run (' + Math.round(x.minutes) + ' of ' + Math.round(x.minutes + x.throttledMinutes) + ' min): no verdict' } : {}) };
  });
  const inputHist = mergeHistList(samples.flatMap(s => (s.windows || []).filter(w => !throttled(s, w)).map(w => w.inputHist)));
  const allThrottled = s => (s.windows || []).length > 0 && s.windows.every(w => throttled(s, w));
  const latSamples = samples.filter(s => !allThrottled(s));
  const lat = dataLatencyOf(latSamples, hubRecv), { hist: latHist, ...latSplit } = lat;
  latSplit.throttledSamplesLeftOut = samples.length - latSamples.length;
  const postGc = samples.flatMap(s => s.hub?.postGc || []).map(([atMs, bytes]) => ({ atMs, bytes }));
  const maxPostGc = Math.max(0, maxOf(postGc, x => x.bytes), maxOf(samples, s => s.hub?.peak?.postGcHeap || 0));
  const maxRss = Math.max(0, maxOf(samples, s => Math.max(s.hub?.rss || 0, s.hub?.peak?.rss || 0)));
  const stallMs = [...samples.flatMap(s => (s.hub?.stalls || []).map(x => x.ms)), ...samples.flatMap(s => s.log?.stallMs || [])];
  const heapByPage = new Map(); for (const s of samples) for (const h of s.heaps || []) { const k = h.main ? 'main' : 'child-' + h.page; const x = heapByPage.get(k) || { main: h.main, max: null, pts: [] }; if (h.used != null) { x.max = Math.max(x.max ?? 0, h.used); x.pts.push({ atMs: s.atMs, bytes: h.used }); } heapByPage.set(k, x); }
  return {
    frameQuantumMs: FRAME_QUANTUM_MS,
    'BUD-FRAME': frame,
    'BUD-INPUT': judgeInput({ p95: histPercentile(inputHist, 95), p99: histPercentile(inputHist, 99), n: histCount(inputHist) }),
    'BUD-DATALAT': { ...judgeDataLatency({ p95: histPercentile(latHist, 95), p99: histPercentile(latHist, 99), n: histCount(latHist) }), ...latSplit },
    'BUD-BHEAP': [...heapByPage.entries()].map(([k, x]) => ({ window: k, ...judgeBrowserHeap({ bytes: x.max, main: x.main }) })),
    'BUD-HUB': { ...judgeHub({ maxPostGcHeap: maxPostGc || null, maxRss: maxRss || null }), stalls: judgeStalls(stallMs) },
    growth: { hub: judgeGrowth(postGc, { startMs, pct: BUDGETS.growth.hubPct, absBytes: BUDGETS.growth.hubAbsBytes }), browser: [...heapByPage.entries()].map(([k, x]) => ({ window: k, ...judgeGrowth(x.pts, { startMs, pct: BUDGETS.growth.browserPct }) })) },
    loss: lossOf(samples),
    samples: samples.length, minutes: Math.round(samples.reduce((a, s) => a + s.elapsedMs, 0) / 6e3) / 10,
  };
}
export { percentile };
