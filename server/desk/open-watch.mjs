// Where a replay session's open waits (perf/reopen-desk2). On Kevin's desk, in the first minutes after a start, opening a
// replay's readers took 8–9 s instead of ~0.25 s (exact reopen build 7.7 s, keyframe seek readersOpen 8.5 s, parallel
// seeks' open 7–9 s). The open is chains of dependent file steps (listings, index reads, the resume's reads and inflates,
// the coverage walks), each waiting for an event-loop iteration; this records what the event loop and the threadpool were
// doing meanwhile, for status replays[].budgets.lastOpen.phases.readers and lastRebuild(.parallel).phases.readers:
//
//   ms            the open, start to end
//   readers       per instrument: time to its first batch, and how it resumed (skipped / indexed / counted / partial)
//   coverage      per instrument: the coverage walk's time (prefetched: started with the readers)
//   loop          event-loop delay meanwhile (p50 / p99 / max ms; monitorEventLoopDelay, 10 ms resolution) and utilisation
//   pool          threadpool wait: a trivial file stat queued every 20 ms (p50 / p95 / max ms)
//   gc            garbage collection meanwhile (ms in all, of it mark-compact, longest pause)
//   turns         pieces resumed meanwhile: replay work (fg) and background (bg: back-fill merges, snapshot builds, the
//                 recovery scan; bgMs their time, bgLongestMs the longest)
//   lines         recorded messages written meanwhile (live and back-fill lines the hub handled)
//   busy          what was running when it started: recovery scan, seek-index builds, history merges, snapshot builds
import { monitorEventLoopDelay, performance, PerformanceObserver } from 'node:perf_hooks';
import { stat } from 'node:fs/promises';
import { watchTurns } from './turns.mjs';
import { watchReads } from './recorder.mjs';

const gcWatchers = new Set();
let gcObserver = null;
function watchGc() {
  const w = { ms: 0, majorMs: 0, longestMs: 0, count: 0 }; gcWatchers.add(w);
  if (!gcObserver) {
    gcObserver = new PerformanceObserver(list => {
      for (const e of list.getEntries()) for (const x of gcWatchers) { x.ms += e.duration; x.count++; if (e.detail?.kind === 4) x.majorMs += e.duration; if (e.duration > x.longestMs) x.longestMs = e.duration; }
    });
    gcObserver.observe({ entryTypes: ['gc'] });
  }
  return { stop() { gcWatchers.delete(w); if (!gcWatchers.size) { gcObserver.disconnect(); gcObserver = null; } return { ms: Math.round(w.ms), majorMs: Math.round(w.majorMs), longestMs: Math.round(w.longestMs), count: w.count }; } };
}
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]); };

/** Start watching a session open for `desk` (DeskService). Returns { stop() → the record above }. */
export function watchOpen(desk, { poolDir = desk?.runtime } = {}) {
  const t0 = performance.now(), elu0 = performance.eventLoopUtilization();
  const h = monitorEventLoopDelay({ resolution: 10 }); h.enable();
  const turns = watchTurns(), reads = watchReads(), gc = watchGc();
  const lines0 = Number(desk?.recorder?.lines) || 0, pool = [];
  const probe = poolDir ? setInterval(() => { const t = performance.now(); void stat(poolDir).then(() => pool.push(performance.now() - t), () => {}); }, 20) : null;
  probe?.unref?.();
  const busy = {
    recoveryScan: Boolean(desk?.recoveryScanRunning), segmentIndexing: Boolean(desk?.segmentIndexBusy),
    merges: [...(desk?.markets?.values?.() ?? [])].filter(m => m.merging).length, snapshots: desk?.snapshotJobs?.size ?? 0,
  };
  let done = null;
  return {
    stop() {
      if (done) return done;
      clearInterval(probe); h.disable();
      const r = reads.stop(), elu = performance.eventLoopUtilization(elu0);
      done = { ms: Math.round(performance.now() - t0), readers: r.readers, coverage: r.coverage,
        loop: { p50: Math.round(h.percentile(50) / 1e6), p99: Math.round(h.percentile(99) / 1e6), max: Math.round(h.max / 1e6), utilization: Math.round(elu.utilization * 100) / 100 },
        pool: { p50: pct(pool, 0.5), p95: pct(pool, 0.95), max: pct(pool, 1), samples: pool.length },
        gc: gc.stop(), turns: turns.stop(), lines: (Number(desk?.recorder?.lines) || 0) - lines0, busy };
      return done;
    },
  };
}
