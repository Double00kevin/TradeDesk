// Measures the desk hub's longest event-loop stall while a fresh full-day replay of one instrument opens, seeks across
// the day and saves its checkpoint (October 21 Rithmic feed drop: the bridge stops itself after 20 s without a hub
// heartbeat, and the hub's 1 s heartbeat timer cannot run while the event loop is blocked).
//
//   node scripts/bench/replay-stall.mjs [lines=3053262] [dir] [outageHours=0]
//
// outageHours > 0: the desk was down that long before the 14:00Z restart (a recording gap the seek crosses).
//
// Offline only: a synthetic recording in a temp folder (or `dir`, kept for re-runs); no provider, no desk process.
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { DeskService } from '../../server/desk/service.mjs';
import { recordSyntheticDay, stallProbe } from '../../tests/helpers/synthetic-day.mjs';

const lines = Number(process.argv[2] || 3_053_262), keep = process.argv[3], outageHours = Number(process.argv[4] || 0);
const DAY = '2026-10-12', from = Date.parse(DAY + 'T00:00:00Z') * 1000, KEY = 'CME:ESZ6';
const runtime = keep || await mkdtemp(join(tmpdir(), 'td-stall-'));
const store = join(runtime, 'live-store');
const ms = t => Math.round(performance.now() - t);
const exists = await stat(join(store, DAY)).then(() => true, () => false);
// Every run starts like the October 21 replay: no keyframes, seek indexes, saved replays or checkpoints from earlier runs.
await rm(join(runtime, 'live-store-derived'), { recursive: true, force: true }); await rm(join(runtime, 'desk'), { recursive: true, force: true });
if (!exists) { const t = performance.now(); // Two desk restarts (06:00Z, 14:00Z), each followed by the session's trade back-fill, as a real day's recording holds;
  // live lines are scaled so the recording holds about `lines` lines in all.
  const r = await recordSyntheticDay(store, { key: KEY, fromUs: from, lines: Math.round(lines / 1.167), restarts: [from + 6 * 3600e6, { atUs: from + 14 * 3600e6 - (outageHours ? outageHours * 3600e6 : 90e6), gapUs: outageHours ? outageHours * 3600e6 : 90e6 }] }); console.log('recorded', r.lines, 'lines', JSON.stringify(r.counts), ms(t), 'ms'); }

const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
desk.durableDelayMs = 2000;
const probe = stallProbe({ reportMs: 250 });
// One desk window watching the replay market (its snapshot after every seek is built and serialized like a real one),
// and the hub's 50 ms flush timer.
let gcMax = 0, gcTotal = 0;
const gc = new PerformanceObserver(list => { for (const e of list.getEntries()) { gcMax = Math.max(gcMax, e.duration); gcTotal += e.duration; } }); gc.observe({ entryTypes: ['gc'] });
let sent = 0, biggest = 0, heapPeak = 0;
const client = { watching: new Set(), stale: new Set(), ws: { bufferedAmount: 0, send: t => { sent += t.length; if (t.startsWith('{"t":"snapshot"')) biggest = Math.max(biggest, t.length); } }, send: m => { const t = JSON.stringify(m); sent += t.length; biggest = Math.max(biggest, t.length); } };
const flushTimer = setInterval(() => { desk.flush(); heapPeak = Math.max(heapPeak, process.memoryUsage().heapUsed); }, 50);
const watch = id => { client.watching.add(id); let set = desk.watchers.get(id); if (!set) desk.watchers.set(id, set = new Set()); set.add(client); client.send(desk.snapshotMessage(desk.markets.get(id), id)); };
const timed = async (label, fn) => { probe.phase(label); const t = performance.now(); const v = await fn(); console.log(label.padEnd(34), String(ms(t)).padStart(7), 'ms'); probe.phase('idle'); return v; };
const at = (h, m, s = 0) => from + ((h * 60 + m) * 60 + s) * 1e6;
try {
  const o = await timed('open (fresh, full day)', () => desk.openReplay({ day: DAY, source: 'rithmic', key: KEY }));
  const r = desk.replays.get(o.group);
  watch(o.id);
  await timed('seek → 16:48:11Z (11:48:11 CT)', () => desk.controlReplay({ id: o.id, action: 'seek', value: at(16, 48, 11) }));
  await timed('keyframe write-behind', () => r.keyframeWrite);
  await timed('pause + durable checkpoint', async () => { await desk.controlReplay({ id: o.id, action: 'pause' }); await new Promise(res => setTimeout(res, 2100)); await r.durableWrite; });
  await timed('seek back → 08:00Z', () => desk.controlReplay({ id: o.id, action: 'seek', value: at(8, 0) }));
  await timed('seek forward → 23:30Z', () => desk.controlReplay({ id: o.id, action: 'seek', value: at(23, 30) }));
  await timed('keyframe write-behind', () => r.keyframeWrite);
  await timed('shutdown checkpoint (persistReplays)', () => desk.persistReplays());
  const saved = (await desk.savedReplays())[0];
  for (const x of [...desk.replays.values()]) { x.session.close(); desk.replays.delete(x.group); }
  await timed('reopen from checkpoint', () => desk.reopenSaved ? desk.reopenSaved(saved.group) : desk.reopenReplay(saved));
  console.log('replay lines applied at 23:30Z:', r.session.lines, '· checkpoints kept:', r.checkpoints.length, Math.round(r.checkpointBytes / 1048576) + ' MB');
} finally {
  probe.stop(); clearInterval(flushTimer); gc.disconnect();
  console.log('GC: longest pause', Math.round(gcMax), 'ms, total', Math.round(gcTotal), 'ms');
  console.log('heap peak', Math.round(heapPeak / 1048576), 'MB · largest snapshot', Math.round(biggest / 1048576), 'MB · sent', Math.round(sent / 1048576), 'MB');
  console.log('longest stall:', Math.round(probe.max), 'ms during', probe.maxPhase);
  console.log('longest per phase:', JSON.stringify(Object.fromEntries(Object.entries(probe.byPhase).map(([k, v]) => [k, Math.round(v)]))));
  console.log('stalls > 250 ms:', JSON.stringify(probe.stalls));
  for (const r of desk.replays.values()) r.session.close();
  for (const t of desk.timers || []) clearInterval(t);
  if (!keep) await rm(runtime, { recursive: true, force: true });
}
