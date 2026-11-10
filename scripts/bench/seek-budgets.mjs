// Replay seek budgets at the real day's scale, headless (perf/replay-seek-budgets). Reproduces the final-acceptance seek
// phase (archive/process-2026-11/acceptance-robot/scripts/budgets.mjs --phase seeks / reopen) inside one process on a recording made by busy-day.mjs:
//
//   node scripts/bench/busy-day.mjs <runtime>                 # once: the synthetic day (≈ 36 M lines, ≈ 0.9 GB)
//   node scripts/bench/seek-budgets.mjs <runtime> [--keys K1,K2,…] [--at <µs>] [--back-minutes 30] [--json out.json]
//
// Steps (each judged against docs/DEFINITIONS.md "Resource budgets for final acceptance", and against the kind the desk
// says it served — status replays[].budgets.lastSeek.kind):
//   1. replay A of the 12 instruments over the whole day (range start a few µs after midnight) → cold first seek to 11:58 CT
//   2. seek back 30 min (a range already replayed)       3. forward again to the target (warmed)
//   4. pause; keyframe write-behind; close A             5. replay B of the same range → seek to the target (keyframe)
//   6. pause B → durable checkpoint     7. replay C of its own range (fromA + 1 µs) → cold seek to the target, pause
//   8. desk stop (persistReplays); C's checkpoint and its range's keyframes set aside (as budgets.mjs --phase set-aside)
//   9. a new desk on the same runtime reopens B (exact reopen, its checkpoint) and C (cold reopen)
// "Delivered": one main-window client watching all 12 markets and three child-window clients watching one market each
// (the 12/6/3 workload's server side): the time until every client has been sent a snapshot of every market it watches
// at the new position, by the hub's own 50 ms flush. Browser parsing / drawing is not part of it (measured on the desk).
// The event loop is probed every 5 ms (stalls ≥ 100 ms listed, the budget is none > 1 s); heap after each GC and RSS peaks.
//
// Every run starts with no keyframes, seek indexes, saved replays or checkpoints (removed first). Offline only.
// --state FILE: also writes the reopen-at-start bench's reopen-state.json (after step 7; copy <runtime>/desk and
// live-store-derived to a snapshot folder with it, then reopen-at-start.mjs --kf --only none runs the keyframe seek after a start).
import { rm, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PerformanceObserver } from 'node:perf_hooks';
import { DeskService } from '../../server/desk/service.mjs';
import { stallProbe } from '../../tests/helpers/synthetic-day.mjs';
import { KEYS, TARGET_US, DAY_US } from './busy-day.mjs';
import { contextHash } from '../../server/desk/keyframes.mjs';
import { startLiveLoad } from './live-load.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const runtime = resolve(argv[0] || 'busy-day');
const keys = opt('keys', null)?.split(',') ?? KEYS, atUs = Number(opt('at', TARGET_US)), backUs = atUs - Number(opt('back-minutes', 30)) * 60e6;
const fromA = DAY_US + 1 + 7, toUs = DAY_US + 86400e6 - 1;
const BUDGET = { cold: 60000, checkpoint: 15000, forwardDelivered: 20000, keyframe: 2000, reopenExact: 10000, stall: 1000, heap: 2 * 1024 ** 3, rss: 3 * 1024 ** 3 };
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
// --live <rate> [--live-n 12]: a heavy live feed in the same desk during every step (live-load.mjs: the simulator source at
// <rate> messages/s per unit activity on n instruments with depth and MBO, recorded, one live window). The desk is started
// (desk.start(): its own flush / heat / status timers and recorder) as the hub starts it. --only seeks: stop after step 3.
// --live-options N: N recorded option streams; --live-resnapshot MS: the live window re-asks every live market's snapshot every MS.
const liveRate = Number(opt('live', 0)), liveN = Number(opt('live-n', 12)), only = opt('only', null), liveOptions = Number(opt('live-options', 0)), liveResnapshot = Number(opt('live-resnapshot', 0));
let live = null;

await rm(join(runtime, 'live-store-derived'), { recursive: true, force: true }); await rm(join(runtime, 'desk'), { recursive: true, force: true });
const log = console.log; const deskLog = []; console.log = (...a) => { const t = a.join(' '); deskLog.push(t); if (/over budget|stalled|parallel seek/.test(t)) log('   desk: ' + t); };
const probe = stallProbe({ reportMs: 100 });
// Memory: heap read just after every collection (as the acceptance harness's hub metrics read it: server/desk/hub-metrics.mjs),
// and after full (mark-compact) collections only — the live heap; RSS sampled every 100 ms. Peaks per probe phase too.
let heapPeak = 0, rssPeak = 0, postGcPeak = 0, postMajorPeak = 0; const byPhase = {};
const phaseMem = () => (byPhase[probe.label] ??= { postGc: 0, postMajor: 0, rss: 0, gcMs: 0, majorGcMs: 0 });
const gc = new PerformanceObserver(list => { for (const e of list.getEntries()) { const h = process.memoryUsage().heapUsed, p = phaseMem(); p.gcMs += e.duration; if (e.detail?.kind === 4) p.majorGcMs += e.duration; postGcPeak = Math.max(postGcPeak, h); p.postGc = Math.max(p.postGc, h); if (e.detail?.kind === 4) { postMajorPeak = Math.max(postMajorPeak, h); p.postMajor = Math.max(p.postMajor, h); } } }); gc.observe({ entryTypes: ['gc'] });
const mem = setInterval(() => { const m = process.memoryUsage(); heapPeak = Math.max(heapPeak, m.heapUsed); rssPeak = Math.max(rssPeak, m.rss); const p = phaseMem(); p.rss = Math.max(p.rss, m.rss); }, 100);
const rows = [];
const ms = t => Math.round(performance.now() - t);

async function deskWith(desk) {
  desk.durableDelayMs = 2000;
  // The busy day is on a fixed date: a started desk prunes recording days beyond its retention (30 days by default), which
  // would delete it from the bench runtime. The desk folder is removed above, so start() finds no settings.json to replace
  // this with, or only one the first desk saved with this same value.
  desk.settings.recorder.retentionDays = 3650;
  if (liveRate) { await desk.start(); live = await startLiveLoad(desk, { rate: liveRate, n: liveN, options: liveOptions, resnapshotMs: liveResnapshot }); log('live load:', live.ids.length, 'instruments, rate', liveRate); await new Promise(r => setTimeout(r, 5000)); }
  desk.stallWatch.thresholdMs = 400; desk.stallWatch.start(); // the desk's own stall log names what was running (logged below)
  const clients = [];
  const flush = liveRate ? null : setInterval(() => desk.flush(), 50); // a started desk flushes itself
  const watch = (client, id) => { client.watching.add(id); let set = desk.watchers.get(id); if (!set) desk.watchers.set(id, set = new Set()); set.add(client); };
  const workload = ids => {
    for (const c of clients) for (const id of c.watching) desk.watchers.get(id)?.delete(c);
    clients.length = 0;
    const make = name => { const c = { name, watching: new Set(), stale: new Set(), got: new Map(), bytes: 0 };
      const take = t => { c.bytes += t.length; const m = /^\{"t":"snapshot","id":"([^"]+)"/.exec(t); if (m) c.got.set(m[1], performance.now()); };
      c.ws = { bufferedAmount: 0, send: t => take(String(t)), sendParts: parts => take(Buffer.concat(parts).toString('utf8')) }; c.send = v => take(JSON.stringify(v)); clients.push(c); return c; };
    const main = make('main'); for (const id of ids) watch(main, id);
    for (let i = 0; i < 3; i++) watch(make('child-' + (i + 1)), ids[i % ids.length]);
    for (const c of clients) for (const id of c.watching) c.stale.add(id); // first snapshots
  };
  /** Time from t0 until every client has a snapshot of every watched market sent after `since`. */
  const delivered = async (since, t0) => { while (!clients.every(c => [...c.watching].every(id => (c.got.get(id) || 0) > since)) || (!liveResnapshot && desk.snapshotsPending())) await new Promise(r => setTimeout(r, 10)); return ms(t0); };
  return { workload, delivered, stop: () => clearInterval(flush), clients };
}
async function stopDesk(desk) {
  if (live) { log('live latency by phase (ms):', JSON.stringify(live.report())); await live.stop(); live = null; }
  if (liveRate) await desk.stop().catch(e => log('desk stop: ' + e.message));
}
async function seek(desk, d, r, value, label) {
  probe.phase(label); live?.phase(label); const t0 = performance.now();
  await desk.controlReplay({ id: r.ids[0], action: 'seek', value });
  const stateMs = ms(t0), deliveredMs = await d.delivered(t0, t0);
  probe.phase('idle'); live?.phase('idle');
  const x = desk.replays.get(r.group);
  return { stateMs, deliveredMs, served: x.lastSeek?.kind ?? null, serverMs: x.lastSeek?.ms ?? null, lines: x.session.lines, rebuild: x.lastRebuild ?? null };
}
const row = (name, budgetMs, measured, expect, extra = {}) => { const pass = measured.ms <= budgetMs && (!expect || expect.includes(measured.served)); rows.push({ name, budgetMs, ...measured, expect, pass, ...extra }); log(name.padEnd(28), String(measured.ms).padStart(8), 'ms', '(budget', budgetMs + ')', measured.served ? 'served ' + measured.served : '', pass ? 'PASS' : 'FAIL', JSON.stringify(extra)); };

const startAll = performance.now();
let desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }), d = await deskWith(desk);
try {
  probe.phase('open A'); let t = performance.now();
  const A = await desk.openReplay({ source: 'rithmic', keys, fromUs: fromA, toUs }); log('open A', ms(t), 'ms'); probe.phase('idle');
  d.workload(A.ids); await d.delivered(0, performance.now());
  const cold = await seek(desk, d, A, atUs, 'A cold seek');
  row('cold first seek (state)', BUDGET.cold, { ms: cold.stateMs, served: cold.served }, ['forward', 'cold'], { lines: cold.lines, parallel: cold.rebuild?.parallel ?? null });
  row('cold first seek (delivered)', 90000, { ms: cold.deliveredMs, served: cold.served }, ['forward', 'cold']);
  let rA = desk.replays.get(A.group); // (released after A closes: a replay object holds its markets)
  log('  checkpoints kept:', rA.checkpoints.length, 'every', rA.checkpointEvery / 60e6, 'min', Math.round(rA.checkpointBytes / 1048576), 'MB');
  const back = await seek(desk, d, A, backUs, 'A seek back');
  row('seek back (already replayed)', BUDGET.checkpoint, { ms: back.deliveredMs, served: back.served }, ['checkpoint'], { stateMs: back.stateMs, rebuild: back.rebuild });
  const fwd = await seek(desk, d, A, atUs, 'A forward warmed');
  row('forward seek, delivered 12/6/3', BUDGET.forwardDelivered, { ms: fwd.deliveredMs, served: fwd.served }, ['checkpoint', 'keyframe'], { stateMs: fwd.stateMs, rebuild: fwd.rebuild });
  if (only === 'seeks') throw 'only seeks';
  probe.phase('A pause + keyframe write'); t = performance.now();
  await desk.controlReplay({ id: A.ids[0], action: 'pause' });
  while (rA.keyframeBusy) await rA.keyframeWrite;
  log('keyframe write-behind', ms(t), 'ms', JSON.stringify(rA.keyframeResult)); probe.phase('idle');
  await desk.controlReplay({ id: A.ids[0], action: 'close' }); rA = null;
  probe.phase('open B'); t = performance.now();
  const B = await desk.openReplay({ source: 'rithmic', keys, fromUs: fromA, toUs }); log('open B', ms(t), 'ms'); probe.phase('idle');
  d.workload(B.ids); await d.delivered(0, performance.now());
  const kf = await seek(desk, d, B, atUs, 'B keyframe seek');
  row('keyframe seek (state)', BUDGET.keyframe, { ms: kf.stateMs, served: kf.served }, ['keyframe'], { deliveredMs: kf.deliveredMs, rebuild: kf.rebuild });
  probe.phase('B pause + durable checkpoint'); t = performance.now();
  await desk.controlReplay({ id: B.ids[0], action: 'pause' });
  let rB = desk.replays.get(B.group);
  await new Promise(r => setTimeout(r, 2100)); await rB.durableWrite; while (rB.keyframeBusy) await rB.keyframeWrite; rB = null;
  log('durable checkpoint + keyframes', ms(t), 'ms'); probe.phase('idle');
  // C: a range of its own (fromA + 1 µs) replayed to the target and paused (its checkpoint and keyframes are then set aside,
  // as the harness's set-aside phase does: its reopen is cold). --no-cold-reopen skips it (one cold seek less).
  let C = null;
  if (!argv.includes('--no-cold-reopen')) {
    C = await desk.openReplay({ source: 'rithmic', keys, fromUs: fromA + 1, toUs }); d.workload(C.ids);
    const c = await seek(desk, d, C, atUs, 'C cold seek');
    log('C cold seek (a second cold seek, other range)', c.stateMs, 'ms state,', c.deliveredMs, 'ms delivered');
    await desk.controlReplay({ id: C.ids[0], action: 'pause' }); let rC = desk.replays.get(C.group);
    await new Promise(r => setTimeout(r, 2100)); await rC.durableWrite; while (rC.keyframeBusy) await rC.keyframeWrite; rC = null;
  }
  // --state FILE: the reopen-at-start bench's reopen-state.json (as budgets.mjs --phase seeks writes it for the desk).
  if (opt('state', null)) await writeFile(resolve(opt('state')), JSON.stringify({ day: new Date(DAY_US / 1000).toISOString().slice(0, 10), source: 'rithmic', keys, atUs, exact: { group: B.group, fromUs: fromA }, cold: C ? { group: C.group, fromUs: fromA + 1 } : null }, null, 2));
  probe.phase('desk stop');
  t = performance.now(); await desk.persistReplays(); for (const x of desk.replays.values()) x.session.close(); d.stop(); desk.stallWatch.stop(); for (const tm of desk.timers || []) clearInterval(tm);
  log('persistReplays', ms(t), 'ms');
  desk.markets.clear(); desk.replays.clear(); // the stopped desk's state goes, as with a real restart (a new process)
  if (C) { // set aside C's checkpoint and the keyframes of its range (budgets.mjs --phase set-aside)
    await rm(desk.checkpointPath(C.group), { force: true });
    for (const key of keys) await rm(join(runtime, 'live-store-derived', new Date(fromA / 1000).toISOString().slice(0, 10), 'rithmic', key.replace(/[^A-Za-z0-9._-]/g, '_'), 'keyframes', contextHash(desk.keyframeContextFor({ opts: { source: 'rithmic', fromUs: fromA + 1, toUs } }, key))), { recursive: true, force: true });
  }
  // A new desk on the same runtime (a restart): exact reopen with its own checkpoint.
  await stopDesk(desk);
  desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); d = await deskWith(desk);
  probe.phase('reopen exact'); t = performance.now();
  const re = await desk.reopenSaved(B.group);
  const reMs = ms(t), rr = desk.replays.get(re.group), reKind = rr.lastOpen?.kind;
  d.workload(re.ids); const reDelivered = await d.delivered(0, t); probe.phase('idle');
  row('exact reopen with checkpoint', BUDGET.reopenExact, { ms: reMs, served: reKind ?? (re.checkpoint === 'used' ? 'reopen-checkpoint' : re.checkpoint) }, ['reopen-checkpoint'], { deliveredMs: reDelivered, checkpoint: re.checkpoint });
  if (C) {
    probe.phase('reopen cold'); t = performance.now();
    const rc = await desk.reopenSaved(C.group), cMs = ms(t), rrc = desk.replays.get(rc.group);
    d.workload(rc.ids); const cDelivered = await d.delivered(0, t); probe.phase('idle');
    row('cold reopen (state)', BUDGET.cold, { ms: cMs, served: rrc.lastOpen?.kind ?? null }, ['reopen-replay'], { checkpoint: rc.checkpoint, rebuild: rrc.lastRebuild ?? null });
    row('cold reopen (delivered)', 90000, { ms: cDelivered, served: rrc.lastOpen?.kind ?? null }, ['reopen-replay']);
  }
} catch (e) { if (e !== 'only seeks') throw e; } finally {
  await stopDesk(desk).catch(() => {});
  probe.stop(); clearInterval(mem); gc.disconnect(); d.stop();
  for (const r of desk.replays.values()) r.session.close();
  for (const tm of desk.timers || []) clearInterval(tm);
  const stalls = probe.stalls.filter(s => s.ms > BUDGET.stall);
  rows.push({ name: 'hub event loop: no stall > 1 s', budgetMs: BUDGET.stall, ms: Math.round(probe.max), phase: probe.maxPhase, pass: !stalls.length, over: stalls });
  rows.push({ name: 'post-GC heap ≤ 2 GB', budget: BUDGET.heap, bytes: postGcPeak, afterFullGc: postMajorPeak, pass: postGcPeak <= BUDGET.heap }, { name: 'RSS ≤ 3 GB', budget: BUDGET.rss, bytes: rssPeak, pass: rssPeak <= BUDGET.rss });
  log('memory by phase (MB: heap after any GC / after full GC / RSS):', Object.entries(byPhase).map(([k, v]) => k + ' ' + [v.postGc, v.postMajor, v.rss].map(x => Math.round(x / 1048576)).join('/')).join(' · '));
  log('GC pause by phase (ms, all / mark-compact):', Object.entries(byPhase).map(([k, v]) => k + ' ' + Math.round(v.gcMs) + '/' + Math.round(v.majorGcMs)).join(' · '));
  log('longest stall', Math.round(probe.max), 'ms during', probe.maxPhase, '· stalls > 1 s:', stalls.length);
  log('stalls ≥ 100 ms by phase:', JSON.stringify(Object.fromEntries(Object.entries(probe.byPhase).map(([k, v]) => [k, Math.round(v)]))));
  log('heap peak', Math.round(heapPeak / 1048576), 'MB · post-GC heap peak', Math.round(postGcPeak / 1048576), 'MB (after full GCs', Math.round(postMajorPeak / 1048576), 'MB) · RSS peak', Math.round(rssPeak / 1048576), 'MB · total', Math.round((performance.now() - startAll) / 1000), 's');
  const out = opt('json', null); if (out) await writeFile(out, JSON.stringify({ runtime, keys, atUs, rows, stalls: probe.stalls, memoryByPhase: byPhase, deskLog: deskLog.filter(l => /over budget|stalled|parallel seek/.test(l)) }, null, 1));
  process.exit(0);
}
