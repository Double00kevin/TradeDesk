// Measures the desk hub's event loop while twelve live instruments back-fill their trade history at a desk start
// (October 21: `[desk] event loop stalled 5,920 ms (running: rithmic history merge CME:MNQZ6) heap 2,642 MB`).
//
//   node --expose-gc scripts/bench/backfill-stall.mjs [scale=1] [mode=start|gap] [watchers=1]
//
// The lines go through DeskService.handle exactly as the bridge's would (live trades, HTO, history rows newest first,
// HTE), 2,000 lines per event-loop turn, the twelve instruments interleaved; one desk window watches every market (its
// snapshots are built and serialized like a real one's) and the hub's 50 ms flush timer runs. Reports the longest
// event-loop stall by phase, the hub's own stall log (StallWatch, threshold 250 ms here), each merge's pieces and the heap.
// Offline only: synthetic data, no provider, no desk process.
import { PerformanceObserver } from 'node:perf_hooks';
import { DeskService } from '../../server/desk/service.mjs';
import { StallWatch } from '../../server/desk/stall-watch.mjs';
import { stallProbe } from '../../tests/helpers/synthetic-day.mjs';
import { twelveInstruments, downloadLines } from '../../tests/helpers/backfill-day.mjs';

const scale = Number(process.argv[2] || 1), mode = process.argv[3] || 'start', watchers = Number(process.argv[4] ?? 1);
const fromUs = Date.parse('2026-10-20T22:00:00Z') * 1000; // 17:00 CT, the session start
const MB = b => Math.round(b / 1048576);
const heap = () => { globalThis.gc?.(); return process.memoryUsage().heapUsed; };
const turn = () => new Promise(r => setImmediate(r));

const t0 = performance.now();
const scenarios = twelveInstruments({ fromUs, scale, mode });
const totals = { live: 0, history: 0 };
for (const s of scenarios) { totals.live += s.live.length + s.during.length; totals.history += s.history.length; }
console.log(`generated ${scenarios.length} instruments (${mode}, scale ${scale}): ${totals.live.toLocaleString()} live trades, ${totals.history.toLocaleString()} history rows in ${Math.round(performance.now() - t0)} ms`);
const heapBase = heap();

const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
const log = [];
desk.stallWatch = new StallWatch({ thresholdMs: 250, everyMs: 50, log: line => { log.push(line); } }).start();
let sent = 0, biggest = 0, snapshots = 0;
const clients = Array.from({ length: watchers }, () => ({ watching: new Set(), stale: new Set(), ws: { bufferedAmount: 0, send: t => { sent += t.length; if (t.startsWith('{"t":"snapshot"')) { snapshots++; biggest = Math.max(biggest, t.length); } } }, send: m => { const t = JSON.stringify(m); sent += t.length; biggest = Math.max(biggest, t.length); snapshots++; } }));
const markets = scenarios.map(s => { const m = desk.marketFor('rithmic|' + s.key); m.sessionStart = fromUs; for (const c of clients) { c.watching.add(m.id); let set = desk.watchers.get(m.id); if (!set) desk.watchers.set(m.id, set = new Set()); set.add(c); } return m; });
let heapPeak = 0;
const flushTimer = setInterval(() => { desk.flush(); heapPeak = Math.max(heapPeak, process.memoryUsage().heapUsed); }, 50);
let gcMax = 0; const gcObs = new PerformanceObserver(list => { for (const e of list.getEntries()) gcMax = Math.max(gcMax, e.duration); }); gcObs.observe({ entryTypes: ['gc'] });
const probe = stallProbe({ reportMs: 250 });

// Every merge's pieces (Market.mergeProfile, when the implementation reports them).
const pieces = [];
for (const m of markets) m.mergeProfile = p => pieces.push({ key: m.key, ...p });

const feed = async (label, lists) => { // round-robin 2,000-line chunks over the instruments' line lists
  probe.phase(label); const pos = lists.map(() => 0); let left = true;
  while (left) {
    left = false;
    for (let j = 0; j < lists.length; j++) {
      const list = lists[j]; if (pos[j] >= list.length) continue;
      const end = Math.min(list.length, pos[j] + 2000);
      for (let k = pos[j]; k < end; k++) desk.handle('rithmic', list.at(k));
      pos[j] = end; left = true; await turn();
    }
  }
};
const timed = async (label, fn) => { const t = performance.now(); await fn(); console.log(label.padEnd(44), String(Math.round(performance.now() - t)).padStart(7), 'ms'); };

await timed('live tape before the window', () => feed('live tape', scenarios.map(s => s.live)));
const heapTape = heap();
for (const [j, s] of scenarios.entries()) desk.openHistoryWindow('rithmic', markets[j], 'subscribe', Math.floor(fromUs / 1e6), 100 + j);
// History rows and the live trades arriving meanwhile; each instrument's HTE right after its last history row.
await timed('history download (+ live during)', () => feed('history rows', scenarios.map(downloadLines)));
const heapRows = heap();
probe.phase('HTE + merges');
await timed('HTE → merged (all twelve)', async () => {
  for (const s of scenarios) { desk.handle('rithmic', s.hte); await turn(); }
  while (markets.some(m => m.historyState !== 'merged' || m.merging)) await new Promise(r => setTimeout(r, 20));
});
probe.phase('snapshots');
await timed('snapshots sent', async () => { while (clients.some(c => c.stale.size) || desk.snapshotsPending?.()) await new Promise(r => setTimeout(r, 20)); await new Promise(r => setTimeout(r, 200)); });
const heapAfter = heap();
probe.stop(); clearInterval(flushTimer); gcObs.disconnect(); desk.stallWatch.stop();

console.log('\nlongest event-loop stall by phase (ms):');
for (const [phase, ms] of Object.entries(probe.byPhase).sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log('  ' + String(Math.round(ms)).padStart(6) + '  ' + phase);
console.log('longest stall', Math.round(probe.max), 'ms in', probe.maxPhase, '· GC longest pause', Math.round(gcMax), 'ms');
console.log('hub stall log (> 250 ms):'); for (const l of log) console.log('  ' + l);
if (pieces.length) {
  const byStep = {}; for (const p of pieces) for (const [k, v] of Object.entries(p.steps || {})) byStep[k] = Math.max(byStep[k] || 0, v);
  console.log('merge pieces: longest single piece per step (ms):', JSON.stringify(Object.fromEntries(Object.entries(byStep).map(([k, v]) => [k, Math.round(v)]))));
  for (const p of pieces) console.log('  ' + p.key.padEnd(14), 'rows', String(p.rows).padStart(9), 'inserted', String(p.inserted).padStart(9), 'total', String(Math.round(p.totalMs)).padStart(6), 'ms', 'longest piece', String(Math.round(p.longestMs)).padStart(5), 'ms', p.steps ? JSON.stringify(Object.fromEntries(Object.entries(p.steps).map(([k, v]) => [k, Math.round(v)]))) : '');
}
const rows = markets.reduce((a, m) => a + m.tape.length, 0);
console.log(`\ntape rows ${rows.toLocaleString()} · snapshots ${snapshots} (largest ${MB(biggest)} MB, sent ${MB(sent)} MB)`);
console.log(`heap (after GC): base ${MB(heapBase)} MB (the bench's generated days) · live tapes ${MB(heapTape)} · history rows held ${MB(heapRows)} · after merges ${MB(heapAfter)} · peak seen ${MB(heapPeak)} MB`);
for (const m of markets) if (m.historyLast) console.log('  ' + m.key.padEnd(14), JSON.stringify(m.historyLast), 'tape', m.tape.length);
process.exit(0);
