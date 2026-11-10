// Final acceptance — the DEFINITIONS resource-budget measurements (docs/ACCEPTANCE.md; RUNBOOK "Final acceptance").
// Every phase drives the running desk in the harness's own browser profile and writes
// runtime/acceptance/<date>/budgets-<phase>-<time>/report.json + report.md (+ screens/).
//
//   --phase live      12 instruments / 6 charts / 3 child windows on LIVE markets for --minutes (default 10), with scripted
//                     input (wheel, keys, hover) every 2 s: frame time and long tasks per window, input latency, live data
//                     latency, browser heap per window, hub post-GC heap / RSS and event-loop stalls.
//                     Instruments: --ids a,b,… or the desk's watch list (first 12); only instruments already watched are used
//                     unless --ids names others (they are removed again at the end).
//   --phase seeks     on the recording (--day, --source, --at): cold first seek (a replay range of its own, so no keyframe or
//                     checkpoint exists), seek back into the replayed range (checkpoint), forward seek with delivery to the
//                     12/6/3 workload (warmed), keyframe seek (a second replay of the same range after the first wrote its
//                     keyframes). Leaves two replays paused at the target for the reopen phase (reopen-state.json).
//   --phase set-aside (desk STOPPED) moves the durable checkpoint and keyframes of the cold-reopen replay — both made by the
//                     seeks phase — into the run folder, so its reopen has neither.
//   --phase reopen    (desk started again) exact reopen with checkpoint, then cold reopen; closes both afterwards.
// Common: --url, --channel chrome|msedge | --executable, --headless, --label desk|container, --runtime <runtime folder>.
import { writeFile, readFile, mkdir, readdir, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, launch, openDesk, request, hook, waitFor, Changes, runFolder, sleep } from './lib/browser.mjs';
import { recordedKeys, folderOf } from './lib/recording.mjs';
import { buildWorkload, waitDrawn } from './lib/workload.mjs';
import { Sampler, judgeSamples, hubMetrics, hubReceiveTimes } from './lib/measure.mjs';
import { BUDGETS, judgeMs } from './lib/budgets.mjs';
import { chicagoUs } from './run.mjs';
import { systemMemory, judgeEnvironment, browserDeath } from './lib/environment.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

async function main() {
  const a = args(), phase = a.phase || 'live';
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  const url = a.url || 'http://127.0.0.1:8740', runtime = resolve(a.runtime || join(repo, 'runtime'));
  const day = a.day || '2026-10-12', source = a.source || 'rithmic', store = join(runtime, 'live-store');
  const stateFile = resolve(a.state || join(repo, 'runtime', 'acceptance', 'reopen-state.json'));
  const { dir } = await runFolder(repo, 'budgets-' + phase, a.out ? resolve(a.out) : null);
  const report = { kind: 'acceptance-budgets', phase, label, acceptance: label === 'desk', note: label === 'desk' ? 'Run on Kevin\'s desk' : 'OFFLINE HARNESS CHECK — NOT ACCEPTANCE (container / synthetic data)',
    url, startedAt: new Date().toISOString(), budgets: BUDGETS, results: {}, errors: [] };
  console.log('[budgets] ' + phase + ' · ' + label + ' · ' + dir);

  if (phase === 'set-aside') {
    // The desk must be stopped: nothing may be listening.
    if (await hubMetrics(url).then(() => true, () => false)) throw Error('The desk is running: run TradeDesk.cmd stop first');
    const st = JSON.parse(await readFile(stateFile, 'utf8')), moved = [];
    const aside = join(dir, 'set-aside'); await mkdir(aside, { recursive: true });
    const ck = join(runtime, 'desk', 'replay-checkpoints', st.cold.group + '.ckpt');
    if (existsSync(ck)) { await rename(ck, join(aside, st.cold.group + '.ckpt')); moved.push(ck); }
    const derived = join(runtime, 'live-store-derived', day, source);
    for (const key of st.keys) {
      const base = join(derived, folderOf(key), 'keyframes'); let ctxs = []; try { ctxs = await readdir(base); } catch { continue; }
      for (const c of ctxs) {
        let ctx = null; try { ctx = JSON.parse(await readFile(join(base, c, 'context.json'), 'utf8')); } catch { continue; }
        if (ctx?.fromUs === st.cold.fromUs) { const to = join(aside, folderOf(key) + '-' + c); await rename(join(base, c), to); moved.push(join(base, c)); }
      }
    }
    report.results.setAside = { moved, note: 'only the cold-reopen replay\'s own checkpoint and the keyframes of its own range (fromUs ' + st.cold.fromUs + ', made by the seeks phase)' };
    return finish(dir, report);
  }

  // Live phase: the machine must be healthy before the browser workload starts (lib/environment.mjs; 2026-10-26 failure).
  if (phase === 'live') {
    report.env = await systemMemory(); const env0 = judgeEnvironment(report.env, { phase: 'start', ownPids: [process.pid] });
    if (!env0.ok) {
      report.acceptance = false; report.aborted = { reason: 'INVALID-ENVIRONMENT', detail: env0.reasons.join('; '), notStarted: true };
      report.note = 'NOT STARTED — INVALID-ENVIRONMENT: ' + report.aborted.detail + ' — NOT ACCEPTANCE';
      console.error('[budgets] ' + report.note); return finish(dir, report);
    }
  }
  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  let page, changes, closing = false;
  try {
    page = await openDesk(context, url);
    changes = new Changes(page); report.before = await changes.snapshot();

    if (phase === 'live') {
      const ids = a.ids ? String(a.ids).split(',') : report.before.instruments.slice(0, 12);
      if (ids.length < 12) throw Error('The live workload needs 12 instruments (watch list has ' + ids.length + '); pass --ids');
      report.ids = ids;
      await buildWorkload(context, page, ids);
      await waitDrawn(page, ids, { timeoutMs: 180_000 });
      await sleep(5000);
      const minutes = Number(a.minutes || 10), sampler = new Sampler({ context, page, url, serverLog: a.serverLog ? resolve(a.serverLog) : join(runtime, 'desk', 'server.log') });
      await sampler.begin();
      // --profile <seconds>: a CPU profile of the main window's renderer (pop-outs share its JS thread) over the first seconds
      // of the run, with the busiest functions by self time (profile.json, profile-top.json) — diagnosis, not a budget.
      const profiling = Number(a.profile) > 0 ? await startProfile(context, page) : null;
      const profileUntil = profiling ? Date.now() + Number(a.profile) * 1000 : 0;
      // A crashed / closed window, a lost browser, missing windows or an unhealthy machine end the run (never acceptance).
      const deaths = [], expectedWindows = context.pages().length;
      const watch = p => { p.on('crash', () => deaths.push({ atMs: Date.now(), what: 'renderer crashed (' + p.url().slice(0, 80) + ')' })); p.on('close', () => { if (!closing) deaths.push({ atMs: Date.now(), what: 'window closed' }); }); };
      context.pages().forEach(watch); context.on('page', watch); context.on('close', () => { if (!closing) deaths.push({ atMs: Date.now(), what: 'browser closed or lost' }); });
      const abort = (reason, detail) => {
        report.aborted = { reason, detail, atMs: Date.now() }; report.acceptance = false;
        report.note = 'RUN ABORTED (' + reason + ': ' + detail + ') — NOT ACCEPTANCE'; console.error('[budgets] ' + report.note);
      };
      const samples = [], until = Date.now() + minutes * 60e3; let next = Date.now() + Math.min(60e3, minutes * 60e3), k = 0;
      while (Date.now() < until) {
        if (deaths.length) { abort('BROWSER-FAILED', browserDeath({ events: deaths })); break; }
        await scriptedInput(context, page, k++);
        if (profiling && Date.now() >= profileUntil && !profiling.done) { profiling.done = true; report.profile = await stopProfile(profiling, dir); }
        if (Date.now() >= next) {
          const s = await sampler.sample(); s.env = await systemMemory(); next += 60e3;
          const dead = browserDeath({ events: deaths, sample: s, expectedWindows }), env = judgeEnvironment(s.env, { phase: 'run', ownPids: [process.pid] });
          if (dead) { abort('BROWSER-FAILED', dead); break; }
          samples.push(s);
          if (!env.ok) { abort('INVALID-ENVIRONMENT', env.reasons.join('; ')); break; }
        }
        await sleep(2000);
      }
      if (!report.aborted) { // the final sample goes through the same checks as the periodic ones
        if (deaths.length) abort('BROWSER-FAILED', browserDeath({ events: deaths }));
        else {
          const s = await sampler.sample(); s.env = await systemMemory();
          const dead = browserDeath({ events: deaths, sample: s, expectedWindows }), env = judgeEnvironment(s.env, { phase: 'run', ownPids: [process.pid] });
          if (dead) abort('BROWSER-FAILED', dead); else { samples.push(s); if (!env.ok) abort('INVALID-ENVIRONMENT', env.reasons.join('; ')); }
        }
      }

      // Live data latency is judged from the hub's own receive time: the slow samples' prints are looked up in the recording
      // (the recorder writes behind — up to 5 s — so it is read after a pause). See lib/measure.mjs dataLatencyOf.
      await sleep(10_000);
      const hubRecv = await hubReceiveTimes(store, samples).catch(e => { report.errors.push('hub receive times: ' + e.message); return null; });
      report.results = judgeSamples(samples, { hubRecv });
      await writeFile(join(dir, 'samples.ndjson'), samples.map(s => JSON.stringify(s)).join('\n') + '\n');
      for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(dir, 'screens', 'window-' + i + '.png') }).catch(() => {});
    }

    if (phase === 'seeks') {
      const keys = a.keys ? String(a.keys).split(',') : (await recordedKeys(store, day, source, { busiestFirst: true })).slice(0, 12);
      const atUs = a.at ? chicagoUs(a.at) : chicagoUs(day + ' 11:58:00'), backUs = atUs - Number(a.backMinutes || 30) * 60e6;
      const dayUs = Date.parse(day + 'T00:00:00Z') * 1000, toUs = dayUs + 86400e6 - 1;
      // A range start of its own (a few µs after midnight, before any recorded message): replay contexts — and so keyframes —
      // are per range, so nothing from earlier runs serves this replay: its first seek is cold.
      const fromA = dayUs + 1 + (Date.now() % 997), fromC = fromA + 1;
      Object.assign(report, { keys, atUs, backUs, fromA, fromC });
      const open = async fromUs => { const r = await request(page, 'replay-open', { source, keys, fromUs, toUs, speed: 1 }); changes.openedReplay(r.group); return r; };
      const seek = async (r, value) => {
        const since = await page.evaluate(() => performance.now()), t0 = Date.now();
        await request(page, 'replay', { id: r.ids[0], action: 'seek', value });
        const stateMs = Date.now() - t0;
        await waitDrawn(page, r.ids, { clockUs: value, since, timeoutMs: 600_000 });
        const deliveredMs = Date.now() - t0;
        const st = (await hook(page, 'status')).replays?.find(x => x.group === r.group);
        // where the server's time went (find / load / states / readersOpen / build / forward; parallel: workers per instrument)
        return { stateMs, deliveredMs, served: st?.budgets?.lastSeek?.kind ?? null, serverMs: st?.budgets?.lastSeek?.ms ?? null, rebuild: st?.lastRebuild ?? null };
      };
      // 1. Cold first seek (replay A, its own range), with the 12/6/3 workload on A.
      const A = await open(fromA); report.replayA = A.group;
      await buildWorkload(context, page, A.ids); await waitDrawn(page, A.ids, { timeoutMs: 300_000 });
      const cold = await seek(A, atUs);
      report.results['BUD-SEEK-COLD'] = { ...cold, state: judgeMs(cold.stateMs, BUDGETS.seek.coldStateMs), delivered: judgeMs(cold.deliveredMs, BUDGETS.seek.coldDeliveredMs), expectKind: ['forward', 'cold'] };
      // 2. Seek back into the replayed range: resumed from a kept checkpoint.
      const back = await seek(A, backUs);
      report.results['BUD-SEEK-CKPT'] = { ...back, delivered: judgeMs(back.deliveredMs, BUDGETS.seek.checkpointMs), expectKind: ['checkpoint'] };
      // 3. Forward again to the target, warmed, delivered to 12 instruments / 6 charts / 3 child windows.
      const fwd = await seek(A, atUs);
      report.results['BUD-SEEK-FWD'] = { ...fwd, delivered: judgeMs(fwd.deliveredMs, BUDGETS.seek.forwardDeliveredMs), expectKind: ['checkpoint', 'keyframe'] };
      await request(page, 'replay', { id: A.ids[0], action: 'pause' });
      // Keyframes of A are written behind after each seek / pause (status replays[].keyframes: the last write's result).
      await waitFor(async () => { const st = (await hook(page, 'status')).replays?.find(x => x.group === A.group); return st?.keyframes ? st.keyframes : null; }, { timeoutMs: 300_000, what: 'a keyframe write of the first replay' }).then(k => { report.keyframesA = k; }, e => report.errors.push(e.message));
      await sleep(3000); // the write that follows the pause
      await request(page, 'replay', { id: A.ids[0], action: 'close' });
      // 4. Keyframe seek: a second replay of the same range (same context) seeks to the target.
      const B = await open(fromA); report.replayB = B.group;
      await buildWorkload(context, page, B.ids); await waitDrawn(page, B.ids, { timeoutMs: 300_000 });
      const kf = await seek(B, atUs);
      report.results['BUD-SEEK-KF'] = { ...kf, state: judgeMs(kf.stateMs, BUDGETS.seek.keyframeMs), expectKind: ['keyframe'] };
      await request(page, 'replay', { id: B.ids[0], action: 'pause' });
      // 5. For the reopen phase: B stays open (exact reopen from its durable checkpoint); C, a third range, is replayed to the
      //    target and left open (its checkpoint and keyframes are set aside while the desk is stopped: cold reopen).
      const C = await open(fromC); report.replayC = C.group;
      await request(page, 'replay', { id: C.ids[0], action: 'seek', value: atUs }); await request(page, 'replay', { id: C.ids[0], action: 'pause' });
      await sleep(5000); // the durable checkpoints are written 2 s after a pause (and again at shutdown)
      await mkdir(dirname(stateFile), { recursive: true });
      await writeFile(stateFile, JSON.stringify({ day, source, keys, atUs, exact: { group: B.group, fromUs: fromA }, cold: { group: C.group, fromUs: fromC }, writtenAt: new Date().toISOString(), run: dir }, null, 2));
      changes.keep(B.group); changes.keep(C.group); // left open on purpose; the reopen phase closes them
      report.next = ['TradeDesk.cmd stop', 'node scripts/acceptance/budgets.mjs --phase set-aside', 'TradeDesk.cmd', 'node scripts/acceptance/budgets.mjs --phase reopen --channel chrome'];
      for (const k of Object.keys(report.results)) { const r = report.results[k]; r.servedAsExpected = r.expectKind.includes(r.served); }
    }

    if (phase === 'reopen') {
      const st = JSON.parse(await readFile(stateFile, 'utf8')); report.state = st;
      const reopen = async (saved, rowId, budgetState, budgetDelivered) => {
        // The workload names the saved group's ids; the desk rebinds them to the reopened replay (replay-rebind.ts).
        const oldIds = st.keys.map(k => saved.group + '|' + k);
        await buildWorkload(context, page, oldIds);
        const t0 = Date.now(); const r = await request(page, 'replay-reopen', { group: saved.group }); changes.openedReplay(r.group);
        const stateMs = Date.now() - t0;
        await waitFor(async () => (await hook(page, 'panels', [false])).every(p => !p.marketId || r.ids.includes(p.marketId) || !oldIds.includes(p.marketId)), { timeoutMs: 120_000, what: 'panels rebound to the reopened replay' }).catch(e => report.errors.push(e.message));
        await waitDrawn(page, r.ids, { clockUs: st.atUs, timeoutMs: 600_000 });
        const deliveredMs = Date.now() - t0;
        const s = (await hook(page, 'status')).replays?.find(x => x.group === r.group);
        report.results[rowId] = { group: r.group, replaces: saved.group, checkpoint: r.checkpoint ?? null, stateMs, deliveredMs, served: s?.budgets?.lastOpen?.kind ?? null, serverMs: s?.budgets?.lastOpen?.ms ?? null,
          phases: s?.budgets?.lastOpen?.phases ?? null, rebuild: s?.lastRebuild ?? null, // read / unpack / verify / decode / prepare / workers / load / build / restore
          state: judgeMs(stateMs, budgetState), ...(budgetDelivered ? { delivered: judgeMs(deliveredMs, budgetDelivered) } : {}) };
      };
      await reopen(st.exact, 'BUD-REOPEN-EXACT', BUDGETS.seek.reopenExactMs, null);
      report.results['BUD-REOPEN-EXACT'].expectKind = ['reopen-checkpoint'];
      await reopen(st.cold, 'BUD-REOPEN-COLD', BUDGETS.seek.coldStateMs, BUDGETS.seek.coldDeliveredMs);
      report.results['BUD-REOPEN-COLD'].expectKind = ['reopen-replay'];
      for (const k of ['BUD-REOPEN-EXACT', 'BUD-REOPEN-COLD']) { const r = report.results[k]; r.servedAsExpected = r.expectKind.includes(r.served); }
    }
    for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(dir, 'screens', 'window-' + i + '.png') }).catch(() => {});
    report.deskErrors = page.deskErrors.slice(0, 50);
  } catch (e) { report.errors.push(String(e.stack || e)); console.error(e); }
  finally {
    closing = true; // restoring and closing windows below is not a failure
    if (changes) report.restore = await changes.restore().catch(e => ({ problems: [String(e.message || e)] }));
    await context.close().catch(() => {});
    const { rm } = await import('node:fs/promises'); await rm(join(dir, 'profile'), { recursive: true, force: true }).catch(() => {});
  }
  return finish(dir, report);
}

/** Scripted input: wheel / arrow keys / hover over a chart, rotating through the windows (input latency samples). */
async function scriptedInput(context, page, k) {
  const pages = context.pages(), p = pages[k % pages.length];
  try {
    const box = await p.evaluate(() => { const c = [...document.querySelectorAll('[data-panel-kind="chart"] canvas')].find(x => x.offsetWidth > 100); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    if (!box) return;
    await p.mouse.move(box.x + ((k * 37) % 120) - 60, box.y + ((k * 23) % 80) - 40);
    if (k % 3 === 0) await p.mouse.wheel(0, k % 2 ? 120 : -120);
    else if (k % 3 === 1) await p.mouse.click(box.x, box.y);
    else await p.keyboard.press(k % 2 ? 'ArrowLeft' : 'ArrowRight');
  } catch { /* a window closing */ }
}

/** Verdict lines for the report. */
function verdicts(results) {
  const out = [];
  const add = (id, what, v) => out.push({ id, what, status: v?.status ?? 'SKIP', v });
  for (const [k, r] of Object.entries(results)) {
    if (k === 'BUD-FRAME' || k === 'BUD-BHEAP') for (const w of r) add(k, w.window, w);
    else if (k === 'BUD-HUB') { add(k, 'post-GC heap / RSS', r); add(k, 'event-loop stalls', r.stalls); }
    else if (k.startsWith('BUD-SEEK') || k.startsWith('BUD-REOPEN')) {
      const parts = [r.state, r.delivered].filter(Boolean);
      const v = { status: parts.some(x => x.status === 'FAIL') ? 'FAIL' : parts.every(x => x.status === 'PASS') ? 'PASS' : 'SKIP', stateMs: r.stateMs, deliveredMs: r.deliveredMs, serverMs: r.serverMs, budgets: parts.map(x => x.budgetMs) };
      // A seek the desk served another way than the row measures is not evidence for that row.
      add(k, 'served as ' + r.served, r.servedAsExpected === false ? { status: 'SKIP', note: 'served as ' + r.served + ', not ' + r.expectKind.join(' / ') } : v);
    }
    else if (k === 'growth') { add('growth', 'hub', r.hub); for (const w of r.browser) add('growth', w.window, w); }
    else if (k === 'loss') add('END-LOSS', 'recorder failures / heartbeat exits', r);
    else if (r && typeof r === 'object' && 'status' in r) add(k, '', r);
  }
  return out;
}

async function finish(dir, report) {
  report.finishedAt = new Date().toISOString();
  report.verdicts = verdicts(report.results || {});
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2));
  const md = ['# Budgets — ' + report.phase + ' — ' + report.label, '', '**' + report.note + '**', '', '- Desk ' + report.url + ' · ' + report.startedAt + ' → ' + report.finishedAt, '',
    '| Check | Part | Status | Measured |', '|---|---|---|---|',
    ...report.verdicts.map(v => '| ' + v.id + ' | ' + v.what + ' | **' + v.status + '** | ' + JSON.stringify(v.v || {}).replace(/\|/g, '/').slice(0, 300) + ' |'),
    '', 'Frame time: rAF intervals per visible window; a frame is within 16.7 ms when ≤ 16.7 + ' + 0.3 + ' ms (vsync timestamp quantisation; raw percentiles shown). Input latency: Event Timing API (interactions under 16 ms are not reported and count as 16 ms). Live data latency (BUD-DATALAT): the hub\'s receive time of the print (the recording\'s receiveUs) → the first completed draw of a panel holding it; the hook measures from the source line\'s field 10, which for Rithmic is the Rithmic system\'s own time stamp, so `source` (field 10 → draw) also holds Rithmic / R|Trader Pro / bridge delay, `upstream` is hub receive − field 10 of the slow samples, `page` the tick\'s arrival in the page → draw, `dropped` the ticks no panel drew within 10 s (not in any percentile). Percentiles are histogram bin upper edges (250 ms bins above 1 s: 2000 means 1750–2000 ms). Browser heap: CDP JSHeapUsedSize per window; same-origin pop-outs share the main window\'s JS heap, so their figures are the shared heap.',
    ...(report.next ? ['', 'Next:', ...report.next.map(x => '- `' + x + '`')] : []),
    ...(report.restore ? ['', '## Restore', '', '```json', JSON.stringify(report.restore, null, 2), '```'] : []),
    ...(report.errors.length ? ['', '## Errors', '', '```', ...report.errors, '```'] : [])];
  await writeFile(join(dir, 'report.md'), md.join('\n') + '\n');
  const counts = report.verdicts.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[budgets] ' + JSON.stringify(counts) + ' → ' + join(dir, 'report.md'));
  process.exitCode = budgetsExitCode(report, counts);
}

/** Exit status of a budgets run: 2 = refused to start (unhealthy machine), 1 = aborted, errors or a FAIL, 0 = ran clean. */
export function budgetsExitCode(report, counts = {}) {
  if (report.aborted?.notStarted) return 2;
  return report.aborted || report.errors?.length || counts.FAIL ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();

/** CDP CPU profile of a page (Profiler domain, 1 ms sampling). */
async function startProfile(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 }); await cdp.send('Profiler.start');
  return { cdp, startedAt: Date.now(), done: false };
}
/** Stop the profile, write it, and summarise self time by function (url:line) and by script. */
async function stopProfile(p, dir) {
  const { profile } = await p.cdp.send('Profiler.stop');
  await writeFile(join(dir, 'profile.cpuprofile'), JSON.stringify(profile));
  const dt = new Map(); // node id → self time (µs)
  const deltas = profile.timeDeltas || [], samples = profile.samples || [];
  for (let i = 0; i < samples.length; i++) dt.set(samples[i], (dt.get(samples[i]) || 0) + (deltas[i + 1] ?? deltas[i] ?? 0));
  const byFn = new Map(), byUrl = new Map(); let total = 0;
  for (const n of profile.nodes) {
    const t = dt.get(n.id) || 0; if (!t) continue; total += t;
    const cf = n.callFrame, url = (cf.url || '').replace(/^.*\/(assets|src)\//, '$1/') || '(' + (cf.functionName || 'native') + ')';
    const key = (cf.functionName || '(anonymous)') + ' ' + url + ':' + (cf.lineNumber + 1) + ':' + (cf.columnNumber + 1);
    byFn.set(key, (byFn.get(key) || 0) + t); byUrl.set(url, (byUrl.get(url) || 0) + t);
  }
  const top = m => [...m].sort((x, y) => y[1] - x[1]).slice(0, 40).map(([k, v]) => ({ k, ms: Math.round(v / 1000), pct: total ? Math.round(1000 * v / total) / 10 : 0 }));
  const summary = { seconds: Math.round((Date.now() - p.startedAt) / 1000), sampledMs: Math.round(total / 1000), byFunction: top(byFn), byScript: top(byUrl) };
  await writeFile(join(dir, 'profile-top.json'), JSON.stringify(summary, null, 1));
  return { file: 'profile.cpuprofile', top: 'profile-top.json', sampledMs: summary.sampledMs, seconds: summary.seconds };
}
