// Full-day replay seek bench (fix/full-day-replay): the platform acceptance suite's replay of a whole recorded day, headless,
// on a copy of a real day (or any runtime), against this checkout or another one (--root, to measure main the same way).
//
//   node scripts/bench/full-day-seek.mjs <runtime> --day 2026-10-23 [--keys K1,K2,…] [--at <ISO>] [--root <checkout>]
//        [--schwab-hours] [--step-timeout-min 15] [--only cold] [--json out.json] [--day-keyframes [--day-every-min 30]] [--keep-derived] [--digests]
//
// The range is the Replay panel's "whole recorded day (UTC)" button (00:00:00 → 23:59:59), as archive/process-2026-11/acceptance-robot/scripts/checks/
// platform.mjs opens it; the target defaults to 11:58 CT. Steps: open A → cold seek to the target → seek 5 min back (the
// suite's next Go to) → forward to the target → pause (keyframe write-behind) → close → open B → seek to the target (the
// keyframe seek). --schwab-hours installs a live-hours provider that answers the US equities group, as Schwab's market hours
// do while Schwab is connected (the desk the suite ran on). One main-window client watches every market and three
// child-window clients one market each; "delivered" = until each has been sent a snapshot after the seek (server side).
// Event loop probed every 5 ms; heap read after every GC (the post-mark-compact peak is the budget's "post-GC heap").
// Every run starts with the runtime's derived files (keyframes, seek indexes), saved replays and checkpoints removed
// (--keep-derived: the derived files are kept). --day-keyframes first runs the desk's day-keyframe job (day-keyframes.mjs) for
// the day, as the desk does after the day closes (timed: build, bytes on disk, event-loop stalls and RSS while it runs), so the
// cold seek starts from a precomputed keyframe (perf/day-keyframes-precompute).
// Offline: nothing is connected, nothing outside <runtime> is written.
import { rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PerformanceObserver } from 'node:perf_hooks';

const argv = process.argv.slice(2), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const runtime = resolve(argv[0] || '.');
const ROOT = resolve(opt('root', join(dirname(fileURLToPath(import.meta.url)), '..', '..')));
const load = p => import(pathToFileURL(join(ROOT, p)).href);
const day = opt('day', '2026-10-23');
const fromUs = Date.parse(day + 'T00:00:00Z') * 1000, toUs = fromUs + 86400e6 - 1e6;
const atUs = opt('at', null) ? Date.parse(opt('at')) * 1000 : Date.parse(day + 'T16:58:00Z') * 1000; // 11:58 CDT
const keys = (opt('keys', 'CME:ESZ6,CME:MNQZ6,CME:NQZ6,CME:MESZ6,CME:M2KZ6,CME:RTYZ6,CME:6JZ6,CME:6EZ6,CME:6AZ6,CME:6BZ6,CME:6SZ6,CME:6CZ6')).split(',');
const stepTimeoutMs = Number(opt('step-timeout-min', 15)) * 60e3, only = opt('only', null), jsonOut = opt('json', null);
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';

const { DeskService } = await load('server/desk/service.mjs');
const { serverCalendar } = await load('server/desk/exchange-calendar.mjs');
if (!argv.includes('--keep-derived')) await rm(join(runtime, 'live-store-derived'), { recursive: true, force: true });
await rm(join(runtime, 'desk'), { recursive: true, force: true });
if (argv.includes('--schwab-hours')) serverCalendar().calendar?.setLiveHours({ covers: g => g === 'us-equities', hoursFor: g => (g === 'us-equities' ? null : undefined) });

const log = console.log, deskLog = [];
console.log = (...a) => { const t = a.join(' '); deskLog.push(t); if (/over budget|stalled|parallel seek/.test(t)) log('   desk: ' + t); };
console.error = (...a) => { const t = a.join(' '); deskLog.push(t); log('   desk(err): ' + t); };
// Event loop: a 5 ms timer; every gap over 100 ms is listed with the step it fell in.
let label = 'idle', last = performance.now(), maxStall = 0; const stalls = [];
const probe = setInterval(() => { const now = performance.now(), gap = now - last - 5; last = now; if (label === 'digests') return; if (gap > maxStall) maxStall = gap; const p = at(); p.longestGapMs = Math.max(p.longestGapMs || 0, Math.round(gap)); if (gap > 100) stalls.push({ step: label, ms: Math.round(gap) }); }, 5);
// Memory: heap after every GC and after mark-compacts only, RSS every 100 ms; peaks per step.
const mem = {}; const at = () => (mem[label] ??= { postGcMB: 0, postMajorMB: 0, rssMB: 0, gcMs: 0, longestGcMs: 0 });
const MB = b => Math.round(b / 2 ** 20);
new PerformanceObserver(list => { for (const e of list.getEntries()) { const h = MB(process.memoryUsage().heapUsed), p = at(); p.gcMs += Math.round(e.duration); p.longestGcMs = Math.max(p.longestGcMs, Math.round(e.duration)); p.postGcMB = Math.max(p.postGcMB, h); if (e.detail?.kind === 4) p.postMajorMB = Math.max(p.postMajorMB, h); } }).observe({ entryTypes: ['gc'] });
const rss = setInterval(() => { const p = at(); p.rssMB = Math.max(p.rssMB, MB(process.memoryUsage().rss)); }, 100);
const ms = t => Math.round(performance.now() - t);
const timed = (what, p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Error(what + ' did not finish within ' + stepTimeoutMs / 60e3 + ' min')), stepTimeoutMs).unref())]);

const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
desk.durableDelayMs = 2000; desk.stallWatch.thresholdMs = 1000; desk.stallWatch.start();
const clients = [], flush = setInterval(() => desk.flush(), 50);
const watch = (c, id) => { c.watching.add(id); let set = desk.watchers.get(id); if (!set) desk.watchers.set(id, set = new Set()); set.add(c); };
function workload(ids) {
  for (const c of clients) for (const id of c.watching) desk.watchers.get(id)?.delete(c);
  clients.length = 0;
  const make = name => { const c = { name, watching: new Set(), stale: new Set(), got: new Map(), bytes: 0 };
    const take = t => { c.bytes += t.length; const m = /^\{"t":"snapshot","id":"([^"]+)"/.exec(t); if (m) c.got.set(m[1], performance.now()); };
    c.ws = { bufferedAmount: 0, send: t => take(String(t)), sendParts: parts => take(Buffer.concat(parts).toString('utf8')) }; c.send = v => take(JSON.stringify(v)); clients.push(c); return c; };
  const main = make('main'); for (const id of ids) watch(main, id);
  for (let i = 0; i < 3; i++) watch(make('child-' + (i + 1)), ids[i % ids.length]);
  for (const c of clients) for (const id of c.watching) c.stale.add(id);
}
const delivered = async since => { while (!clients.every(c => [...c.watching].every(id => (c.got.get(id) || 0) > since)) || desk.snapshotsPending?.()) await new Promise(r => setTimeout(r, 10)); };
const rows = [];
async function seek(r, value, name) {
  label = name; const t0 = performance.now();
  await timed(name, desk.controlReplay({ id: r.ids[0], action: 'seek', value }));
  const stateMs = ms(t0); await timed(name + ' delivery', delivered(t0)); const deliveredMs = ms(t0);
  const x = desk.replays.get(r.group);
  // The books at the target (fix/replay-mbo-warmup: ESZ6's order book was still "rebuilding" at 11:58 CT): order book / price book state.
  const bookStates = Object.fromEntries(x.ids.map((id, i) => { const m = desk.markets.get(id); return [keys[i], (m?.mbo.state ?? '?') + '/' + (m?.book.state ?? '?')]; }));
  const row = { step: name, stateMs, deliveredMs, books: bookStates, served: x.lastSeek?.kind ?? null, lines: x.session.lines, fromUs: x.lastRebuild?.fromCheckpointUs ?? null, seekWorkers: x.seekWorkers ?? null, parallel: x.lastRebuild?.parallel ? { workers: x.lastRebuild.parallel.workers, ms: x.lastRebuild.parallel.ms, phases: x.lastRebuild.parallel.phases, instruments: x.lastRebuild.parallel.instruments } : null, rebuildMs: x.lastRebuild?.ms ?? null };
  if (argv.includes('--digests')) { // SHA-256 of each market's stateDigest() + metaDigest() at this position (compare runs of two checkouts)
    const { createHash } = await import('node:crypto'); row.digests = {}; label = 'digests'; // (not counted as stalls: the bench's own work)
    for (const [i, id] of x.ids.entries()) { const m = desk.markets.get(id); row.digests[keys[i]] = createHash('sha256').update(m.stateDigest()).update('\n').update(m.metaDigest()).digest('hex'); }
    last = performance.now(); // the probe restarts after the digests
    row.position = { lines: x.session.lines, consumed: [...x.session.consumed], clockUs: x.session.clockUs, nextGridUs: x.session.nextGridUs, firstUs: x.session.firstUs };
  }
  rows.push(row); log(name.padEnd(26), String(stateMs).padStart(8), 'ms state', String(deliveredMs).padStart(8), 'ms delivered', row.served || '', row.parallel ? 'workers ' + row.parallel.workers : 'desk thread');
  log('   books (order/price):', Object.entries(bookStates).map(([k, v]) => k.split(':')[1] + ' ' + v).join(', '));
  label = 'idle'; return row;
}
const summary = { root: ROOT, runtime, day, keys, atUs, at: new Date(atUs / 1000).toISOString(), schwabHours: argv.includes('--schwab-hours'), node: process.version };
let error = null;
try {
  if (argv.includes('--day-keyframes')) {
    label = 'day keyframes'; const t = performance.now(), job = desk.dayKeyframes;
    job.quietUntil = 0; job.now = () => Math.max(Date.now(), toUs / 1000 + 86400e3); // the day counts as complete
    if (opt('day-every-min', null)) job.everyUs = Number(opt('day-every-min')) * 60e6;
    await job.idle({ timeoutMs: stepTimeoutMs * 4 });
    const { dayKeyframeSets } = await load('server/desk/keyframes.mjs');
    const sets = await dayKeyframeSets(join(runtime, 'live-store'), day);
    summary.dayKeyframes = { ms: ms(t), bytes: sets.reduce((a, x) => a + x.bytes, 0), sets: sets.map(x => ({ key: x.manifest.key, times: x.manifest.times.length, complete: x.manifest.complete, seedUs: x.manifest.seedUs,
      seeds: x.manifest.seeds, bytes: x.bytes, build: x.manifest.build })), status: job.status() };
    log('day keyframes', summary.dayKeyframes.ms, 'ms;', Math.round(summary.dayKeyframes.bytes / 2 ** 20), 'MB on disk;', sets.map(x => x.manifest.key.split(':')[1] + ' ' + x.manifest.times.length + ' kf ' + Math.round(x.bytes / 2 ** 20) + ' MB ' + Math.round(x.manifest.build.ms / 1000) + ' s seeds ' + Object.values(x.manifest.seeds).filter(Boolean).length + '/' + Object.keys(x.manifest.seeds).length).join(', '));
    label = 'idle';
  }
  label = 'open A'; let t = performance.now();
  const A = await timed('open A', desk.openReplay({ source: 'rithmic', keys, fromUs, toUs })); summary.openAms = ms(t); log('open A', summary.openAms, 'ms'); label = 'idle';
  { const w = desk.replays.get(A.group)?.warmup; summary.warmupA = w ?? null; // the book warm-up at the range start (book-warmup.mjs; absent before fix/replay-mbo-warmup)
    if (w) log('   warm-up', w.ms, 'ms:', Object.entries(w.keys).map(([k, v]) => k.split(':')[1] + ' ' + (v.mbo ? new Date(v.mbo.us / 1000).toISOString().slice(11, 19) : '—') + ' ' + v.lines + ' lines ' + v.ms + ' ms').join(', ')); }
  workload(A.ids); await delivered(0);
  await seek(A, atUs, 'A cold seek');
  if (globalThis.gc) { globalThis.gc(); summary.heapAfterColdMB = MB(process.memoryUsage().heapUsed); log('heap after cold seek + gc', summary.heapAfterColdMB, 'MB'); }
  if (only !== 'cold') {
    await seek(A, atUs - 300e6, 'A seek 5 min back');
    await seek(A, atUs, 'A forward to target');
    label = 'A pause + keyframes'; t = performance.now(); let rA = desk.replays.get(A.group);
    await desk.controlReplay({ id: A.ids[0], action: 'pause' }); while (rA.keyframeBusy) await rA.keyframeWrite;
    summary.keyframeWriteMs = ms(t); summary.keyframeResult = rA.keyframeResult ?? null; log('pause + keyframe write-behind', summary.keyframeWriteMs, 'ms'); label = 'idle';
    const gone = new FinalizationRegistry(() => { summary.aMarketsCollected = (summary.aMarketsCollected || 0) + 1; });
    for (const id of A.ids) gone.register(desk.markets.get(id), id);
    await desk.controlReplay({ id: A.ids[0], action: 'close' }); rA = null; // (a replay object holds its markets)
    if (globalThis.gc) { for (let i = 0; i < 3; i++) { globalThis.gc(); await new Promise(res => setTimeout(res, 100)); } summary.heapAfterCloseMB = MB(process.memoryUsage().heapUsed); log('heap after close + gc', summary.heapAfterCloseMB, 'MB; A markets collected', summary.aMarketsCollected || 0); }
    label = 'open B'; t = performance.now();
    const B = await timed('open B', desk.openReplay({ source: 'rithmic', keys, fromUs, toUs })); summary.openBms = ms(t); label = 'idle';
    workload(B.ids); await delivered(0);
    await seek(B, atUs, 'B keyframe seek');
    if (globalThis.gc) { globalThis.gc(); summary.heapAfterBMB = MB(process.memoryUsage().heapUsed); log('heap after B seek + gc', summary.heapAfterBMB, 'MB'); }
  }
} catch (e) { error = String(e?.stack || e); log('ERROR', error.split('\n')[0]); }
clearInterval(probe); clearInterval(rss); clearInterval(flush); desk.stallWatch.stop();
Object.assign(summary, { error, rows, longestStallMs: Math.round(maxStall), stallsOver1s: stalls.filter(s => s.ms > 1000), stallsOver100ms: stalls.length, stalls: stalls.slice(0, 100), memory: mem, deskStallLines: deskLog.filter(l => /stalled|over budget|parallel seek/.test(l)) });
log(JSON.stringify({ longestStallMs: summary.longestStallMs, stallsOver1s: summary.stallsOver1s, memory: mem }, null, 1));
if (jsonOut) await writeFile(resolve(jsonOut), JSON.stringify(summary, null, 1));
process.exit(0); // replays, workers and timers of an unfinished step are not waited for
