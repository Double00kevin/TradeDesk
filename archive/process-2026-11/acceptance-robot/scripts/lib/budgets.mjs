// Budget math for final acceptance: the DEFINITIONS "Resource budgets for final acceptance" table as numbers, percentiles,
// mergeable histograms (endurance samples) and the PASS / FAIL judgements. Pure functions; unit-tested
// (tests/acceptance-harness.test.mjs).

import { maxOf } from './arrays.mjs';

export const MB = 1024 ** 2, GB = 1024 ** 3;
/** docs/DEFINITIONS.md#budgets. A miss is a defect, never a reason to change these numbers. */
export const BUDGETS = {
  frame: { p95Ms: 16.7, p99Ms: 33, longOver200Per10Min: 1 },
  input: { p95Ms: 50, p99Ms: 100 },
  dataLatency: { p95Ms: 250, p99Ms: 500 },
  stall: { maxMs: 1000 },
  hub: { postGcHeapBytes: 2.0 * GB, rssBytes: 3 * GB },
  browserHeap: { mainBytes: 1 * GB, childBytes: 512 * MB },
  growth: { hubPct: 10, hubAbsBytes: 200 * MB, browserPct: 15 },
  loss: { droppedTrades: 0, heartbeatExits: 0 },
  seek: { keyframeMs: 2000, checkpointMs: 15000, reopenExactMs: 10000, coldStateMs: 60000, coldDeliveredMs: 90000, forwardDeliveredMs: 20000 },
};
/**
 * Frame-time measurement allowance: rAF timestamps are quantised to the display's vsync; on a 60 Hz display every frame is
 * 16.67 ms ± timer quantisation, so a frame is within the 16.7 ms budget when it is ≤ 16.7 ms + this allowance (stated in
 * every report; the raw p95 / p99 are always reported unchanged).
 */
export const FRAME_QUANTUM_MS = 0.3;

/** Nearest-rank percentile (p in 0–100) of numbers; null for none. */
export function percentile(xs, p) {
  const v = xs.filter(x => Number.isFinite(x)); if (!v.length) return null;
  v.sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(p / 100 * v.length) - 1))];
}

// Histogram bins (ms): 0.25 ms to 50, 5 ms to 1,000, 250 ms to 60,000, then one overflow bin. A bin's value is its upper edge
// (a percentile from a histogram is therefore an upper bound within one bin width).
const EDGES = (() => { const e = []; for (let x = 0.25; x <= 50; x += 0.25) e.push(Math.round(x * 100) / 100); for (let x = 55; x <= 1000; x += 5) e.push(x); for (let x = 1250; x <= 60000; x += 250) e.push(x); e.push(Infinity); return e; })();
export function binOf(ms) { let lo = 0, hi = EDGES.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (ms <= EDGES[mid]) hi = mid; else lo = mid + 1; } return lo; }
export function histogram(values = []) { const h = {}; for (const v of values) if (Number.isFinite(v)) { const b = binOf(v); h[b] = (h[b] || 0) + 1; } return h; }
export function mergeHist(...hs) { return mergeHistList(hs); }
/** mergeHist over an array of histograms (no spread into a call: the list grows with the run's samples). */
export function mergeHistList(hs) { const out = {}; for (const h of hs) for (const [b, n] of Object.entries(h || {})) out[b] = (out[b] || 0) + n; return out; }
export function histCount(h) { let n = 0; for (const c of Object.values(h || {})) n += c; return n; }
export function histPercentile(h, p) {
  const n = histCount(h); if (!n) return null;
  const rank = Math.max(1, Math.ceil(p / 100 * n)); let seen = 0;
  for (const b of Object.keys(h).map(Number).sort((a, c) => a - c)) { seen += h[b]; if (seen >= rank) return EDGES[b]; }
  return EDGES[EDGES.length - 1];
}

const verdict = (ok, measured) => ({ status: ok == null ? 'SKIP' : ok ? 'PASS' : 'FAIL', ...measured });

/** One window's frame budget: { p95, p99, longOver200, minutes }. */
export function judgeFrame({ p95, p99, longOver200 = 0, minutes }) {
  if (p95 == null || p99 == null || !(minutes > 0)) return verdict(null, { p95, p99, longOver200, minutes, note: 'no frames (window hidden or not drawn)' });
  const per10 = longOver200 / minutes * 10;
  return verdict(p95 <= BUDGETS.frame.p95Ms + FRAME_QUANTUM_MS && p99 <= BUDGETS.frame.p99Ms && per10 <= BUDGETS.frame.longOver200Per10Min, { p95, p99, longOver200, longPer10Min: Math.round(per10 * 100) / 100, minutes });
}
export const judgeInput = ({ p95, p99, n }) => verdict(n ? p95 <= BUDGETS.input.p95Ms && p99 <= BUDGETS.input.p99Ms : null, { p95, p99, n });
export const judgeDataLatency = ({ p95, p99, n }) => verdict(n ? p95 <= BUDGETS.dataLatency.p95Ms && p99 <= BUDGETS.dataLatency.p99Ms : null, { p95, p99, n });
export const judgeStalls = (stallsMs = []) => { const max = stallsMs.length ? maxOf(stallsMs) : 0; return verdict(max <= BUDGETS.stall.maxMs, { stallsOver1s: stallsMs.filter(x => x > BUDGETS.stall.maxMs).length, maxMs: max }); };
export const judgeHub = ({ maxPostGcHeap, maxRss }) => verdict(maxPostGcHeap == null && maxRss == null ? null : (maxPostGcHeap ?? 0) <= BUDGETS.hub.postGcHeapBytes && (maxRss ?? 0) <= BUDGETS.hub.rssBytes, { maxPostGcHeapMB: maxPostGcHeap == null ? null : Math.round(maxPostGcHeap / MB), maxRssMB: maxRss == null ? null : Math.round(maxRss / MB) });
export const judgeBrowserHeap = ({ bytes, main }) => verdict(bytes == null ? null : bytes <= (main ? BUDGETS.browserHeap.mainBytes : BUDGETS.browserHeap.childBytes), { MB: bytes == null ? null : Math.round(bytes / MB), main });
/** A seek / reopen against its budget (ms). */
export const judgeMs = (ms, budgetMs) => verdict(ms == null ? null : ms <= budgetMs, { ms: ms == null ? null : Math.round(ms), budgetMs });

/**
 * Memory growth from hour 1 to the end. `samples`: [{ atMs, bytes }] in time order; `startMs` = run start. The first hour
 * is warm-up: the hour-1 value is the median of the samples 60–70 min after the start, the end value the median of the last
 * 10 minutes. Hub: pass when growth ≤ pct % OR ≤ absBytes; browser windows: ≤ pct %.
 */
export function judgeGrowth(samples, { startMs, pct, absBytes = null }) {
  const pts = samples.filter(s => Number.isFinite(s.bytes));
  if (!pts.length) return verdict(null, { note: 'no samples' });
  const endMs = pts[pts.length - 1].atMs;
  const med = xs => percentile(xs, 50);
  const hour1 = med(pts.filter(s => s.atMs >= startMs + 60 * 60e3 && s.atMs < startMs + 70 * 60e3).map(s => s.bytes));
  const end = med(pts.filter(s => s.atMs >= endMs - 10 * 60e3).map(s => s.bytes));
  if (hour1 == null || end == null || endMs - startMs < 70 * 60e3) return verdict(null, { note: 'run shorter than 70 min: no hour-1 baseline', hour1, end });
  const growth = end - hour1, growthPct = hour1 > 0 ? growth / hour1 * 100 : null;
  const ok = (growthPct != null && growthPct <= pct) || (absBytes != null && growth <= absBytes);
  return verdict(ok, { hour1MB: Math.round(hour1 / MB), endMB: Math.round(end / MB), growthMB: Math.round(growth / MB), growthPct: growthPct == null ? null : Math.round(growthPct * 10) / 10, pct, absMB: absBytes == null ? null : Math.round(absBytes / MB) });
}
