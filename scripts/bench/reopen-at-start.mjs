// Reopen right after a desk start (perf/reopen-desk). Kevin's desk, 45 s after a start: exact reopen 95 s (budget 10 s),
// cold reopen 107 s (60 s), while the same work an hour later took 2.4 s / 47.7 s. This bench reproduces the start-up
// situation headlessly on a runtime prepared by the acceptance phases (budgets.mjs --phase seeks, desk stop, --phase
// set-aside), whose desk/ and live-store-derived/ folders were then copied to <snapshot> (restored before every run, so
// every run reopens the same two saved replays from the same files):
//
//   node scripts/bench/reopen-at-start.mjs <runtime> <snapshot> [--unindexed-days N] [--backfill SCALE] [--delay MS] [--only exact|cold|none] [--kf] [--hog MS]
//
// --unindexed-days N: N recent recording days (inside the start-up recovery scan's 7 days) holding the busy day's segments
//   with no hour index — what a desk stopped without closing its recorder leaves — so the scan has a full day's reading to
//   do per day (hard links to the 2026-10-12 files under <today − k>; their index sidecars are removed before every run).
// --backfill SCALE: the twelve live instruments' trade-history back-fills of a desk start (tests/helpers/backfill-day.mjs)
//   arrive through DeskService.handle as the bridge's lines would, while the reopens run.
// The desk is started as the hub starts it (desk.start(): recorder, recovery scan, timers; no provider: AUTOCONNECT=0).
// Reported: budgets.lastOpen (ms, phases) of each reopen, the recovery scan's progress, threadpool wait (a trivial fs job
// every 50 ms) and event-loop delay. Offline only.
import { rm, cp, readdir, link, mkdir, access, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DeskService } from '../../server/desk/service.mjs';
import { twelveInstruments, downloadLines } from '../../tests/helpers/backfill-day.mjs';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const runtime = resolve(argv[0]), snapshot = resolve(argv[1]);
const unindexed = Number(opt('unindexed-days', 0)), backfill = Number(opt('backfill', 0)), delay = Number(opt('delay', 0)), only = opt('only', null);
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const store = join(runtime, 'live-store');
const log = console.log, deskLog = [];
console.log = (...a) => { const t = a.join(' '); deskLog.push(t); if (/over budget|stalled|recovered|scan|open-debug/.test(t)) log('   desk: ' + t.slice(0, 200)); };

// 1. The saved state after set-aside.
for (const d of ['desk', 'live-store-derived']) { await rm(join(runtime, d), { recursive: true, force: true }); await cp(join(snapshot, d), join(runtime, d), { recursive: true }); }
// 2. Recent days for the recovery scan (also removes the ones of an earlier run with more days).
const recent = k => new Date(Date.now() - k * 86400e3).toISOString().slice(0, 10);
for (let k = 0; k <= 6; k++) await rm(join(store, recent(k)), { recursive: true, force: true });
for (let k = 1; k <= unindexed; k++) {
  const src = join(store, '2026-10-12'), dst = join(store, recent(k));
  for (const source of await readdir(src)) for (const inst of await readdir(join(src, source))) {
    await mkdir(join(dst, source, inst), { recursive: true });
    for (const name of await readdir(join(src, source, inst))) if (name.endsWith('.ndjson.gz')) await link(join(src, source, inst, name), join(dst, source, inst, name));
  }
}
const pool = [], loop = monitorEventLoopDelay({ resolution: 10 });
const poolTimer = setInterval(() => { const t = performance.now(); void access(runtime).then(() => pool.push(performance.now() - t)); }, 50);
/** The readers' open record (open-watch.mjs) in brief: slowest reader, slowest coverage walk, the loop, GC, turns. */
const brief = w => w && { ms: w.ms, readerMax: Math.max(0, ...Object.values(w.readers || {}).map(x => x.firstMs)), coverageMax: Math.max(0, ...Object.values(w.coverage || {}).map(x => x.ms)),
  loop: w.loop, pool: w.pool, gc: w.gc, turns: w.turns, lines: w.lines, busy: w.busy };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(p * s.length))]) : null; };

const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
// The recordings are on fixed dates (2026-10-12): a started desk prunes recording days beyond its retention (30 days by
// default), which would delete them from this runtime. start() takes its settings from the snapshot's desk/settings.json
// when there is one, so the retention is set there (the recorder's other settings kept, the defaults filling gaps).
{
  const file = join(runtime, 'desk', 'settings.json');
  let saved = null; try { saved = JSON.parse(await readFile(file, 'utf8')); } catch { /* none: the desk's own settings */ }
  if (saved) { saved.recorder = { ...desk.settings.recorder, ...(saved.recorder || {}), retentionDays: 3650 }; await writeFile(file, JSON.stringify(saved, null, 2)); }
  else desk.settings.recorder.retentionDays = 3650;
}
const t0 = performance.now(); await desk.start(); loop.enable();
log('desk started in', Math.round(performance.now() - t0), 'ms; unindexed days', unindexed, '; backfill', backfill || 'none');
let scanDone = null; void desk.recoveryScan.then(() => { scanDone = Math.round(performance.now() - t0); log('   recovery scan finished at', scanDone, 'ms'); });

let feeding = null;
if (backfill) {
  const fromUs = Date.parse(recent(0) + 'T00:00:00Z') * 1000 - 2 * 3600e6;
  const scenarios = twelveInstruments({ fromUs, scale: backfill, mode: 'start' });
  const markets = scenarios.map(s => { const m = desk.marketFor('rithmic|' + s.key); m.sessionStart = fromUs; return m; });
  feeding = (async () => {
    const tf = performance.now();
    for (const [j] of scenarios.entries()) desk.openHistoryWindow('rithmic', markets[j], 'subscribe', Math.floor(fromUs / 1e6), 100 + j);
    const lists = scenarios.map(downloadLines), pos = lists.map(() => 0); let left = true;
    while (left) { left = false; for (let j = 0; j < lists.length; j++) { const l = lists[j]; if (pos[j] >= l.length) continue; const end = Math.min(l.length, pos[j] + 2000); for (let k = pos[j]; k < end; k++) desk.handle('rithmic', l.at(k)); pos[j] = end; left = true; await new Promise(r => setImmediate(r)); } }
    for (const s of scenarios) { desk.handle('rithmic', s.hte); await new Promise(r => setImmediate(r)); }
    while (markets.some(m => m.historyState !== 'merged' || m.merging)) await new Promise(r => setTimeout(r, 20));
    log('   back-fills merged at', Math.round(performance.now() - t0), 'ms (', Math.round(performance.now() - tf), 'ms )');
  })();
}
// --hog MS: every event-loop iteration also carries MS ms of other main-thread work (what the desk's first minutes after a
// start look like to a chain of dependent file steps: each step waits for the next iteration).
const hogMs = Number(opt('hog', 0)); let hogStop = false;
const hog = hogMs ? (async () => { while (!hogStop) { const t = performance.now(); while (performance.now() - t < hogMs); await new Promise(r => setImmediate(r)); } })() : null;
if (delay) await new Promise(r => setTimeout(r, delay));

const st = JSON.parse(await readFile(join(snapshot, 'reopen-state.json'), 'utf8')), saved = await desk.savedReplays(), find = g => saved.find(x => x.group === g);
const rows = {};
// --kf: first a keyframe seek right after the start (a new replay of the exact reopen's range, whose keyframes the seeks
// phase wrote; the desk's first acceptance seeks after a start: 24.3 s, later 0.9 s), then the reopens.
if (argv.includes('--kf')) {
  pool.length = 0; loop.reset();
  const t = performance.now(), at = Math.round(t - t0);
  const o = await desk.openReplay({ source: st.source, keys: st.keys, fromUs: st.exact.fromUs, toUs: Date.parse(st.day + 'T00:00:00Z') * 1000 + 86400e6 - 1, speed: 1 });
  const t1 = performance.now(); await desk.controlReplay({ id: o.id, action: 'seek', value: st.atUs });
  const rep = desk.replays.get(o.group), b = rep?.lastSeek || null;
  rows.kf = { startedAtMs: at, openMs: Math.round(t1 - t), ms: Math.round(performance.now() - t1), server: b?.ms ?? null, kind: b?.kind ?? null, phases: rep?.lastRebuild?.ms ? { ...rep.lastRebuild.ms, readers: undefined } : null, readers: brief(rep?.lastRebuild?.ms?.readers), scanRunning: scanDone == null,
    pool: { p50: pct(pool, 0.5), p95: pct(pool, 0.95), max: pct(pool, 1) }, loopP99: Math.round(loop.percentile(99) / 1e6) };
  log('kf    ', JSON.stringify(rows.kf));
  await desk.forgetReplay(o.group);
}
for (const [label, entry] of [['exact', find(st.exact.group)], ['cold', find(st.cold.group)]]) {
  if (!entry || (only && only !== label)) continue;
  pool.length = 0; loop.reset();
  const t = performance.now(), at = Math.round(t - t0);
  const r = await desk.reopenSaved(entry.group);
  const ms = Math.round(performance.now() - t), rep = desk.replays.get(r.group), b = rep?.lastOpen || null;
  rows[label] = { group: entry.group, startedAtMs: at, ms, server: b?.ms ?? null, kind: b?.kind ?? null, phases: b?.phases ? { ...b.phases, readers: undefined } : null, readers: brief(b?.phases?.readers ?? rep?.lastRebuild?.parallel?.phases?.readers), checkpoint: r.checkpoint, scanRunning: scanDone == null,
    pool: { p50: pct(pool, 0.5), p95: pct(pool, 0.95), max: pct(pool, 1) }, loopP99: Math.round(loop.percentile(99) / 1e6), loopMax: Math.round(loop.max / 1e6), rebuild: rep?.lastRebuild?.parallel ? { ms: rep.lastRebuild.parallel.ms, phases: rep.lastRebuild.parallel.phases } : null };
  log(label.padEnd(6), JSON.stringify(rows[label]));
}
if (feeding) await feeding;
hogStop = true; await hog;
clearInterval(poolTimer);
for (const r of [...desk.replays.values()]) await desk.forgetReplay(r.group).catch(() => {});
await desk.stop().catch(e => log('desk stop: ' + e.message));
log(JSON.stringify({ unindexed, backfill, delay, scanDoneMs: scanDone, rows }));
process.exit(0);
