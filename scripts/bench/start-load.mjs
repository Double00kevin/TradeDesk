// The hub's first minutes after a desk start, headless (perf/start-and-live-budgets; F19.08: right after a restart the desk
// measured 2 hub stalls of ~1.25 s, main-window long tasks and a data-latency p95 of 855 ms while the browser was 88 % idle).
//
//   node --expose-gc scripts/bench/start-load.mjs <runtime> [--rate 6000] [--n 12] [--scale 1] [--seconds 60] [--json out.json]
//
// A started desk (desk.start(): recorder, timers, stall watch; no provider) with the live load of live-load.mjs — the
// simulator on n instruments with depth and MBO, recorded, one live window watching them — and, on those same markets,
// the trade-history back-fill of a desk start (tests/helpers/backfill-day.mjs, `scale` × Kevin's day sizes: MNQ 1.4 M rows),
// fed through DeskService.handle 2,000 lines per event-loop turn per instrument, interleaved with the live lines, then each
// HTE (the merges). Three child windows (one market each) also watch. Reported per phase (back-fill download, merges,
// after): live data latency (source time → the flush that sends the tick: p50/p95/p99/max), event-loop stalls ≥ 100 ms
// and the desk's own stall log (StallWatch at 300 ms, naming what ran), GC pauses (longest, and any > 100 ms), snapshot
// bytes sent and the largest snapshot. Offline only.
import { mkdir } from 'node:fs/promises';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { DeskService } from '../../server/desk/service.mjs';
import { startLiveLoad } from './live-load.mjs';
import { backfillScenario, downloadLines } from '../../tests/helpers/backfill-day.mjs';
import { stallProbe } from '../../tests/helpers/synthetic-day.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const runtime = resolve(argv[0] || 'start-load-runtime');
const rate = Number(opt('rate', 6000)), n = Number(opt('n', 12)), scale = Number(opt('scale', 1)), seconds = Number(opt('seconds', 60));
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
await mkdir(runtime, { recursive: true });
const log = console.log, deskLog = [];
console.log = (...a) => { const t = a.join(' '); deskLog.push(t); if (/stalled|over budget/.test(t)) log('   desk: ' + t.slice(0, 300)); };

const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
await desk.start();
desk.stallWatch.thresholdMs = 300;
const probe = stallProbe({ reportMs: 100 });
const gcs = []; const gcObs = new PerformanceObserver(list => { for (const e of list.getEntries()) gcs.push({ phase: probe.label, ms: e.duration, kind: e.detail?.kind }); }); gcObs.observe({ entryTypes: ['gc'] });
desk.sources.get('sim').historyHours = 0.02; // (the in-process simulator pre-runs its history synchronously: not hub work; the back-fill below is the start's history)
await desk.connect('sim');
const live = await startLiveLoad(desk, { rate, n });
// Three child windows, one market each (the 12/6/3 workload's server side), counting what they are sent.
let snapBytes = 0, snapBiggest = 0, snapCount = 0;
const take = t => { const s = String(t); if (s.startsWith('{"t":"snapshot"')) { snapCount++; snapBytes += s.length; snapBiggest = Math.max(snapBiggest, s.length); } };
for (let i = 0; i < 3; i++) {
  const c = { name: 'child-' + i, watching: new Set(), stale: new Set(), ws: { bufferedAmount: 0, send: take, sendParts: parts => take(Buffer.concat(parts).toString('utf8')) }, send: v => take(JSON.stringify(v)) };
  const id = live.ids[i % live.ids.length]; c.watching.add(id); desk.watchers.get(id).add(c); c.stale.add(id);
}
log('live load:', live.ids.length, 'instruments at rate', rate, '; back-fill scale', scale);
// The back-fills of a desk start on the live markets (generated here, in the bench's own 'setup' phase: not hub work).
live.phase('setup'); probe.phase('setup');
const nowUs = Date.now() * 1000, fromUs = nowUs - 86400e6 - 60e6;
const sizes = [1_400_000, 900_000, 900_000, 1_000_000, 250_000, 200_000, 180_000, 300_000, 600_000, 350_000, 200_000, 150_000];
const markets = live.ids.map(id => desk.markets.get(id));
const scenarios = markets.map((m, j) => backfillScenario({ key: m.key, fromUs, n: Math.max(2000, Math.round(sizes[j % sizes.length] * scale)), tape: 0, id: 900 + j, seed: 7 + j, liveDuring: 0, overlap: 0 }));
const lists = scenarios.map(downloadLines), pos = lists.map(() => 0);
live.phase('warm'); probe.phase('warm');
await new Promise(r => setTimeout(r, 5000));
const t0 = performance.now(), at = () => Math.round(performance.now() - t0);
live.phase('download'); probe.phase('download');
for (const [j, s] of scenarios.entries()) desk.openHistoryWindow('sim', markets[j], 'subscribe', Math.floor(fromUs / 1e6), s.hte[1]);
for (let left = true; left;) {
  left = false;
  for (let j = 0; j < lists.length; j++) {
    const l = lists[j]; if (pos[j] >= l.length) continue;
    const end = Math.min(l.length, pos[j] + 2000); for (let k = pos[j]; k < end; k++) desk.handle('sim', l.at(k)); pos[j] = end; left = true;
    await new Promise(r => setImmediate(r));
  }
}
log('download done at', at(), 'ms');
live.phase('merges'); probe.phase('merges');
for (const s of scenarios) { desk.handle('sim', s.hte); await new Promise(r => setImmediate(r)); }
while (markets.some(m => m.merging || m.mergeQueue)) await new Promise(r => setTimeout(r, 20));
log('merges done at', at(), 'ms');
live.phase('snapshots'); probe.phase('snapshots');
if (process.argv.includes('--one-phase')) { live.phase('merges'); probe.phase('merges'); } // --one-phase: merges and the snapshots after them in one phase ('merges')
while (desk.snapshotsPending()) await new Promise(r => setTimeout(r, 20));
log('snapshots done at', at(), 'ms');
live.phase('after'); probe.phase('after');
// --profile S: a CPU profile of S seconds of the 'after' phase (the top functions by self time are printed; --profile-out FILE keeps it).
const profS = Number(opt('profile', 0));
if (profS) {
  const { Session } = await import('node:inspector/promises'); const sess = new Session(); sess.connect();
  await sess.post('Profiler.enable'); await sess.post('Profiler.setSamplingInterval', { interval: 500 }); await sess.post('Profiler.start');
  await new Promise(r => setTimeout(r, profS * 1000));
  const { profile } = await sess.post('Profiler.stop');
  if (opt('profile-out', null)) await writeFile(opt('profile-out'), JSON.stringify(profile));
  const self = new Map(), dt = new Map(); profile.samples.forEach((id, i) => dt.set(id, (dt.get(id) || 0) + (profile.timeDeltas[i] || 0)));
  for (const nd of profile.nodes) { const f = nd.callFrame, k = (f.functionName || '(anon)') + ' ' + f.url.split('/').slice(-2).join('/') + ':' + f.lineNumber; self.set(k, (self.get(k) || 0) + (dt.get(nd.id) || 0)); }
  const total = [...self.values()].reduce((a, b) => a + b, 0);
  log('CPU profile (' + profS + ' s of the after phase), top self time:'); for (const [k, v] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 25)) log('  ' + (v / 1000).toFixed(0).padStart(7) + ' ms ' + (100 * v / total).toFixed(1).padStart(5) + ' %  ' + k);
}
await new Promise(r => setTimeout(r, Math.max(5000, seconds * 1000 - (performance.now() - t0))));
probe.stop(); gcObs.disconnect();
const report = live.report();
await live.stop(); await desk.stop().catch(e => log('desk stop: ' + e.message));

const byPhase = {};
for (const g of gcs) { const p = (byPhase[g.phase] ??= { count: 0, ms: 0, longest: 0, over100: 0 }); p.count++; p.ms += g.ms; p.longest = Math.max(p.longest, g.ms); if (g.ms > 100) p.over100++; }
log('\nlive data latency by phase (ms, source time → flush):'); for (const [k, v] of Object.entries(report)) log('  ' + k.padEnd(10), JSON.stringify(v));
log('event-loop stalls ≥ 100 ms:', probe.stalls.length, '· longest', Math.round(probe.max), 'ms in', probe.maxPhase, '· > 1 s:', probe.stalls.filter(s => s.ms > 1000).length);
log('  by phase:', JSON.stringify(Object.fromEntries(Object.entries(probe.byPhase).map(([k, v]) => [k, Math.round(v)]))));
log('GC by phase:', JSON.stringify(Object.fromEntries(Object.entries(byPhase).map(([k, v]) => [k, { count: v.count, ms: Math.round(v.ms), longest: Math.round(v.longest), over100: v.over100 }]))));
log('child-window snapshots:', snapCount, 'sent', Math.round(snapBytes / 1048576), 'MB, largest', Math.round(snapBiggest / 1048576), 'MB');
log('desk stall log:'); for (const l of deskLog.filter(l => /stalled/.test(l))) log('  ' + l.slice(0, 400));
const out = opt('json', null); if (out) await writeFile(out, JSON.stringify({ rate, n, scale, latency: report, stalls: probe.stalls, gc: byPhase, deskStalls: deskLog.filter(l => /stalled/.test(l)) }, null, 1));
process.exit(0);
