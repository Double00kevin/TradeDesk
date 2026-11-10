// Final acceptance — 6.5 h endurance sampler (one RTH session, 08:30–15:00 CT) on the 12 / 6 / 3 workload with live data
// (docs/ACCEPTANCE.md END-RUN, END-LOSS; DEFINITIONS "Resource budgets"). Every --every seconds (default 60) one line goes to
// runtime/acceptance/<date>/endurance-<time>/endurance.ndjson: hub heap / RSS / post-GC heap / event-loop stalls, browser
// frame-time, long-task and input histograms per window, live data latency, JS heap per window, recorder failures,
// heartbeat-lost bridge exits and new server.log stall lines. The browser keeps scripted input going (one action / 10 s).
//
//   node scripts/acceptance/endurance.mjs --channel chrome [--hours 6.5] [--every 60] [--ids a,b,…] [--url …] [--server-log …]
//   node scripts/acceptance/endurance.mjs summary <endurance.ndjson> [--store <live-store>]   judges the budgets, growth hour 1 → end
//        (live data latency from the hub's receive times in the recording; --store defaults to the run's own)
// Guards (2026-10-26 failure: the machine's commit limit was exhausted by another program, the renderers died, and the run
// went on sampling the hub alone): the machine's memory is checked before the start (lib/environment.mjs; a denied
// program running or an unhealthy machine refuses the start) and with every sample; a crashed or closed window, a lost
// browser or a sample without its windows ends the run at once with an "abort" line. An aborted run is never acceptance,
// and samples after the failure are left out of its summary.
import { writeFile, readFile, appendFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, launch, openDesk, Changes, runFolder, sleep } from './lib/browser.mjs';
import { buildWorkload, waitDrawn } from './lib/workload.mjs';
import { Sampler, judgeSamples, lossOf, hubReceiveTimes } from './lib/measure.mjs';
import { BUDGETS } from './lib/budgets.mjs';
import { systemMemory, judgeEnvironment, browserDeath } from './lib/environment.mjs';
import { rthCoverage, rthWindowFor, enduranceEndMs } from './lib/rth-coverage.mjs';
export { browserDeath };

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function summarize(lines, { hubRecv = null } = {}) {
  const start = lines.find(l => l.kind === 'start'), abort = lines.find(l => l.kind === 'abort');
  // Samples after the failure (its first event) measure a dead workload: left out.
  const samples = lines.filter(l => l.kind === 'sample' && !(abort && l.atMs > abort.validUntilMs));
  const coverage = rthCoverage(start, samples);
  const errors = lines.filter(l => l.kind === 'error').map(l => l.error || 'sample error');
  if (lines.filter(l => l.kind === 'start').length !== 1) errors.push('expected exactly one run start');
  if (samples.some(s => browserDeath({ sample: s, expectedWindows: start?.windows ?? 4 }))) errors.push('a sample has incomplete browser measurements');
  // Do not dilute RTH budgets with quiet pre-open / post-close minutes. Boundary intervals remain whole: their
  // histograms cannot truthfully be divided, so at most the crossing sample on each edge is included.
  const measured = coverage.window ? samples.filter(s => s.atMs > coverage.window.openMs && s.sinceMs < coverage.window.closeMs) : [];
  const judged = judgeSamples(measured, { startMs: coverage.window?.openMs ?? start?.atMs, hubRecv });
  judged.loss = lossOf(samples); // retain the cumulative pre-open baseline; an opening-minute failure must not disappear
  const verdicts = [];
  for (const w of judged['BUD-FRAME']) verdicts.push(['BUD-FRAME', w.window, w]);
  verdicts.push(['BUD-INPUT', 'all windows', judged['BUD-INPUT']], ['BUD-DATALAT', 'live markets', judged['BUD-DATALAT']]);
  for (const w of judged['BUD-BHEAP']) verdicts.push(['BUD-BHEAP', w.window, w]);
  verdicts.push(['BUD-HUB', 'post-GC heap / RSS', judged['BUD-HUB']], ['BUD-HUB', 'event-loop stalls', judged['BUD-HUB'].stalls]);
  verdicts.push(['END-RUN', 'hub growth hour 1 → end', judged.growth.hub]);
  for (const w of judged.growth.browser) verdicts.push(['END-RUN', 'browser growth ' + w.window, w]);
  verdicts.push(['END-LOSS', 'recorder failures / heartbeat exits', judged.loss]);
  verdicts.push(['END-RUN', 'full 08:30–15:00 CT sample coverage', { status: coverage.complete ? 'PASS' : 'FAIL', ...coverage }]);
  const hours = samples.reduce((n, s) => n + (Number.isFinite(s.elapsedMs) ? s.elapsedMs : 0), 0) / 3600e3;
  const aborted = abort ? { reason: abort.reason, detail: abort.detail, atMs: abort.atMs, validUntilMs: abort.validUntilMs } : null;
  const complete = !aborted && !errors.length && coverage.complete;
  return { label: start?.label ?? null, acceptance: start?.label === 'desk' && complete, aborted, errors, coverage,
    hours: Math.round(hours * 100) / 100, judgedRthHours: judged.minutes / 60, complete, judged,
    verdicts: verdicts.map(([id, what, v]) => ({ id, what, status: !complete && v?.status === 'PASS' ? 'SKIP' : v?.status ?? 'SKIP', v })) };
}

export const enduranceExitCode = s => !s.complete || s.aborted || s.errors?.length || s.verdicts.some(v => v.status === 'FAIL') ? 1 : 0;

async function summaryCommand(file, storeArg = null) {
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
  // Live data latency from the hub's receive time: the slow samples' prints are looked up in the recording (lib/measure.mjs).
  const store = storeArg || lines.find(l => l.kind === 'start')?.store || join(repo, 'runtime', 'live-store');
  const hubRecv = await hubReceiveTimes(store, lines.filter(l => l.kind === 'sample')).catch(() => null);
  const s = summarize(lines, { hubRecv });
  await writeFile(join(dirname(file), 'summary.json'), JSON.stringify(s, null, 2));
  const head = s.aborted ? `**RUN ABORTED (${s.aborted.reason}: ${s.aborted.detail}) — NOT ACCEPTANCE.** Samples after ${new Date(s.aborted.validUntilMs).toISOString()} are left out.`
    : !s.complete ? '**INCOMPLETE / INVALID RTH COVERAGE — NOT ACCEPTANCE.**'
      : s.acceptance ? 'Run on Kevin\'s desk.' : '**OFFLINE HARNESS CHECK — NOT ACCEPTANCE.**';
  const md = ['# Endurance summary — ' + (s.label || '?'), '', head, '',
    '- Duration: ' + s.hours + ' h; full RTH coverage: **' + (s.coverage.complete ? 'PASS' : 'FAIL') + '**',
    '- Coverage: ' + JSON.stringify(s.coverage), ...s.errors.map(e => '- Error: ' + e), '',
    '| Check | Part | Status | Measured |', '|---|---|---|---|', ...s.verdicts.map(v => '| ' + v.id + ' | ' + v.what + ' | **' + v.status + '** | ' + JSON.stringify(v.v).replace(/\|/g, '/').slice(0, 300) + ' |')];
  await writeFile(join(dirname(file), 'summary.md'), md.join('\n') + '\n');
  const counts = s.verdicts.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[endurance] ' + (s.aborted ? 'ABORTED ' + s.aborted.reason + ' · ' : '') + JSON.stringify(counts) + (s.complete ? '' : ' (short run)') + ' → ' + join(dirname(file), 'summary.md'));
  process.exitCode = enduranceExitCode(s);
}

async function main() {
  const a = args();
  if (a._[0] === 'summary') return summaryCommand(resolve(a._[1]), a.store ? resolve(a.store) : null);
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  const url = a.url || 'http://127.0.0.1:8740', hours = Number(a.hours || 6.5), every = Number(a.every || 60);
  if (!Number.isFinite(hours) || hours <= 0 || !Number.isFinite(every) || every <= 0) throw Error('hours and every must be finite and greater than zero');
  const { dir } = await runFolder(repo, 'endurance', a.out ? resolve(a.out) : null);
  const file = join(dir, 'endurance.ndjson');
  const mem0 = await systemMemory(), env0 = judgeEnvironment(mem0, { phase: 'start', ownPids: [process.pid] });
  if (!env0.ok) {
    await appendFile(file, JSON.stringify({ kind: 'abort', atMs: Date.now(), validUntilMs: 0, reason: 'INVALID-ENVIRONMENT', detail: env0.reasons.join('; '), env: mem0 }) + '\n');
    console.error('[endurance] not started — INVALID-ENVIRONMENT: ' + env0.reasons.join('; ')); process.exitCode = 2; return;
  }
  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  let changes, closing = false, aborted = null;
  const deaths = [];
  try {
    const page = await openDesk(context, url);
    changes = new Changes(page); const before = await changes.snapshot();
    const ids = a.ids ? String(a.ids).split(',') : before.instruments.slice(0, 12);
    if (ids.length < 12) throw Error('The workload needs 12 instruments (watch list has ' + ids.length + '); pass --ids');
    await buildWorkload(context, page, ids); await waitDrawn(page, ids, { timeoutMs: 180_000 });
    const sampler = new Sampler({ context, page, url, serverLog: a.serverLog ? resolve(a.serverLog) : join(repo, 'runtime', 'desk', 'server.log') });
    // From here every window is part of the measured workload: a crash, a close or a lost browser ends the run.
    const expectedWindows = context.pages().length;
    const watch = p => { p.on('crash', () => deaths.push({ atMs: Date.now(), what: 'renderer crashed (' + p.url().slice(0, 80) + ')' })); p.on('close', () => { if (!closing) deaths.push({ atMs: Date.now(), what: 'window closed' }); }); };
    context.pages().forEach(watch); context.on('page', watch);
    context.on('close', () => { if (!closing) deaths.push({ atMs: Date.now(), what: 'browser closed or lost' }); });
    await sampler.begin();
    const startMs = Date.now();
    const window = rthWindowFor(startMs), endMs = enduranceEndMs(startMs, hours);
    if (hours >= 6.5 && (!window.weekday || startMs > window.openMs)) throw Error('A full endurance run must start sampling before 08:30 CT on a weekday');
    await appendFile(file, JSON.stringify({ kind: 'start', atMs: startMs, endMs, rth: window, label, url, ids, hours, everyS: every, windows: expectedWindows, env: mem0, store: a.store ? resolve(a.store) : join(repo, 'runtime', 'live-store'), budgets: BUDGETS }) + '\n');
    console.log('[endurance] ' + label + ' · ' + hours + ' h · ' + file);
    const abort = async (reason, detail, validUntilMs) => {
      aborted = { kind: 'abort', atMs: Date.now(), validUntilMs, reason, detail };
      await appendFile(file, JSON.stringify(aborted) + '\n');
      console.error('[endurance] ABORTED — ' + reason + ': ' + detail);
    };
    let k = 0, next = startMs + every * 1e3, lastGood = startMs;
    while (Date.now() < endMs) {
      if (deaths.length) { await abort('BROWSER-FAILED', browserDeath({ events: deaths }), Math.min(lastGood, deaths[0].atMs)); break; }
      if (Date.now() >= next) {
        const s = await sampler.sample().catch(e => ({ kind: 'error', atMs: Date.now(), error: e.message }));
        s.env = await systemMemory();
        await appendFile(file, JSON.stringify(s) + '\n'); next += every * 1e3;
        const dead = browserDeath({ events: deaths, sample: s.kind === 'sample' ? s : { browserError: s.error }, expectedWindows });
        if (dead) { await abort('BROWSER-FAILED', dead, Math.min(lastGood, deaths[0]?.atMs ?? lastGood)); break; }
        const env = judgeEnvironment(s.env, { phase: 'run', ownPids: [process.pid] });
        if (!env.ok) { await abort('INVALID-ENVIRONMENT', env.reasons.join('; '), lastGood); break; }
        lastGood = s.atMs;
      }
      if (k % 5 === 0) await poke(context, page, k / 5);
      k++; await sleep(2000);
    }
    // The final sample goes through the same checks: a failure in the last interval is still a failed run.
    if (!aborted) {
      if (deaths.length) await abort('BROWSER-FAILED', browserDeath({ events: deaths }), Math.min(lastGood, deaths[0].atMs));
      else {
        const s = await sampler.sample().catch(e => ({ kind: 'error', atMs: Date.now(), error: e.message }));
        s.env = await systemMemory();
        await appendFile(file, JSON.stringify(s) + '\n');
        const dead = browserDeath({ events: deaths, sample: s.kind === 'sample' ? s : { browserError: s.error }, expectedWindows });
        const env = judgeEnvironment(s.env, { phase: 'run', ownPids: [process.pid] });
        if (dead) await abort('BROWSER-FAILED', dead, Math.min(lastGood, deaths[0]?.atMs ?? lastGood));
        else if (!env.ok) await abort('INVALID-ENVIRONMENT', env.reasons.join('; '), lastGood);
      }
    }
    for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(dir, 'screens', 'end-window-' + i + '.png') }).catch(() => {});
    if (aborted) process.exitCode = 1;
  } catch (e) { await appendFile(file, JSON.stringify({ kind: 'error', atMs: Date.now(), error: String(e.stack || e) }) + '\n'); console.error(e); process.exitCode = 1; }
  finally {
    closing = true; // restoring and closing the windows below is not a failure
    if (changes) await appendFile(file, JSON.stringify({ kind: 'restore', atMs: Date.now(), ...(await changes.restore().catch(e => ({ problems: [e.message] }))) }) + '\n');
    await context.close().catch(() => {});
    const { rm } = await import('node:fs/promises'); await rm(join(dir, 'profile'), { recursive: true, force: true }).catch(() => {});
  }
  await sleep(10_000); // the recorder writes behind: the last minute's prints reach the recording files
  await summaryCommand(file, a.store ? resolve(a.store) : null);
}

/** One scripted input every 10 s, rotating through the windows (keeps input-latency samples coming). */
async function poke(context, page, k) {
  const pages = context.pages(), p = pages[k % pages.length];
  try {
    const box = await p.evaluate(() => { const c = [...document.querySelectorAll('[data-panel-kind="chart"] canvas')].find(x => x.offsetWidth > 100); if (!c) return null; const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    if (!box) return;
    await p.mouse.move(box.x + ((k * 41) % 100) - 50, box.y);
    if (k % 2) await p.mouse.wheel(0, k % 4 === 1 ? 120 : -120); else await p.keyboard.press('End');
  } catch { /* closing */ }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
