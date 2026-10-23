// Final acceptance — 6.5 h endurance sampler (one RTH session, 08:30–15:00 CT) on the 12 / 6 / 3 workload with live data
// (docs/ACCEPTANCE.md END-RUN, END-LOSS; DEFINITIONS "Resource budgets"). Every --every seconds (default 60) one line goes to
// runtime/acceptance/<date>/endurance-<time>/endurance.ndjson: hub heap / RSS / post-GC heap / event-loop stalls, browser
// frame-time, long-task and input histograms per window, live data latency, JS heap per window, recorder failures,
// heartbeat-lost bridge exits and new server.log stall lines. The browser keeps scripted input going (one action / 10 s).
//
//   node scripts/acceptance/endurance.mjs --channel chrome [--hours 6.5] [--every 60] [--ids a,b,…] [--url …] [--server-log …]
//   node scripts/acceptance/endurance.mjs summary <endurance.ndjson> [--store <live-store>]   judges the budgets, growth hour 1 → end
//        (live data latency from the hub's receive times in the recording; --store defaults to the run's own)
import { writeFile, readFile, appendFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args, launch, openDesk, Changes, runFolder, sleep } from './lib/browser.mjs';
import { buildWorkload, waitDrawn } from './lib/workload.mjs';
import { Sampler, judgeSamples, hubReceiveTimes } from './lib/measure.mjs';
import { BUDGETS } from './lib/budgets.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function summarize(lines, { hubRecv = null } = {}) {
  const start = lines.find(l => l.kind === 'start'), samples = lines.filter(l => l.kind === 'sample');
  const judged = judgeSamples(samples, { startMs: start?.atMs ?? samples[0]?.sinceMs, hubRecv });
  const verdicts = [];
  for (const w of judged['BUD-FRAME']) verdicts.push(['BUD-FRAME', w.window, w]);
  verdicts.push(['BUD-INPUT', 'all windows', judged['BUD-INPUT']], ['BUD-DATALAT', 'live markets', judged['BUD-DATALAT']]);
  for (const w of judged['BUD-BHEAP']) verdicts.push(['BUD-BHEAP', w.window, w]);
  verdicts.push(['BUD-HUB', 'post-GC heap / RSS', judged['BUD-HUB']], ['BUD-HUB', 'event-loop stalls', judged['BUD-HUB'].stalls]);
  verdicts.push(['END-RUN', 'hub growth hour 1 → end', judged.growth.hub]);
  for (const w of judged.growth.browser) verdicts.push(['END-RUN', 'browser growth ' + w.window, w]);
  verdicts.push(['END-LOSS', 'recorder failures / heartbeat exits', judged.loss]);
  const hours = judged.minutes / 60;
  return { label: start?.label ?? null, acceptance: start?.label === 'desk', hours: Math.round(hours * 100) / 100, complete: hours >= 6.5 - 0.05, judged, verdicts: verdicts.map(([id, what, v]) => ({ id, what, status: v?.status ?? 'SKIP', v })) };
}

async function summaryCommand(file, storeArg = null) {
  const lines = (await readFile(file, 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l));
  // Live data latency from the hub's receive time: the slow samples' prints are looked up in the recording (lib/measure.mjs).
  const store = storeArg || lines.find(l => l.kind === 'start')?.store || join(repo, 'runtime', 'live-store');
  const hubRecv = await hubReceiveTimes(store, lines.filter(l => l.kind === 'sample')).catch(() => null);
  const s = summarize(lines, { hubRecv });
  await writeFile(join(dirname(file), 'summary.json'), JSON.stringify(s, null, 2));
  const md = ['# Endurance summary — ' + (s.label || '?'), '', s.acceptance ? 'Run on Kevin\'s desk.' : '**OFFLINE HARNESS CHECK — NOT ACCEPTANCE.**', '',
    '- Duration: ' + s.hours + ' h' + (s.complete ? '' : ' — **shorter than the 6.5 h RTH run: not an endurance result**'), '',
    '| Check | Part | Status | Measured |', '|---|---|---|---|', ...s.verdicts.map(v => '| ' + v.id + ' | ' + v.what + ' | **' + v.status + '** | ' + JSON.stringify(v.v).replace(/\|/g, '/').slice(0, 300) + ' |')];
  await writeFile(join(dirname(file), 'summary.md'), md.join('\n') + '\n');
  const counts = s.verdicts.reduce((c, x) => (c[x.status] = (c[x.status] || 0) + 1, c), {});
  console.log('[endurance] ' + JSON.stringify(counts) + (s.complete ? '' : ' (short run)') + ' → ' + join(dirname(file), 'summary.md'));
  process.exitCode = counts.FAIL ? 1 : 0;
}

async function main() {
  const a = args();
  if (a._[0] === 'summary') return summaryCommand(resolve(a._[1]), a.store ? resolve(a.store) : null);
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  const url = a.url || 'http://127.0.0.1:8740', hours = Number(a.hours || 6.5), every = Number(a.every || 60);
  const { dir } = await runFolder(repo, 'endurance', a.out ? resolve(a.out) : null);
  const file = join(dir, 'endurance.ndjson');
  const context = await launch({ channel: a.channel || null, executable: a.executable || null, headless: Boolean(a.headless), profileDir: join(dir, 'profile') });
  let changes;
  try {
    const page = await openDesk(context, url);
    changes = new Changes(page); const before = await changes.snapshot();
    const ids = a.ids ? String(a.ids).split(',') : before.instruments.slice(0, 12);
    if (ids.length < 12) throw Error('The workload needs 12 instruments (watch list has ' + ids.length + '); pass --ids');
    await buildWorkload(context, page, ids); await waitDrawn(page, ids, { timeoutMs: 180_000 });
    const sampler = new Sampler({ context, page, url, serverLog: a.serverLog ? resolve(a.serverLog) : join(repo, 'runtime', 'desk', 'server.log') });
    await sampler.begin();
    const startMs = Date.now();
    await appendFile(file, JSON.stringify({ kind: 'start', atMs: startMs, label, url, ids, hours, everyS: every, store: a.store ? resolve(a.store) : join(repo, 'runtime', 'live-store'), budgets: BUDGETS }) + '\n');
    console.log('[endurance] ' + label + ' · ' + hours + ' h · ' + file);
    let k = 0, next = startMs + every * 1e3;
    while (Date.now() < startMs + hours * 3600e3) {
      if (Date.now() >= next) { const s = await sampler.sample().catch(e => ({ kind: 'error', atMs: Date.now(), error: e.message })); await appendFile(file, JSON.stringify(s) + '\n'); next += every * 1e3; }
      if (k % 5 === 0) await poke(context, page, k / 5);
      k++; await sleep(2000);
    }
    await appendFile(file, JSON.stringify(await sampler.sample()) + '\n');
    for (const [i, p] of context.pages().entries()) await p.screenshot({ path: join(dir, 'screens', 'end-window-' + i + '.png') }).catch(() => {});
  } catch (e) { await appendFile(file, JSON.stringify({ kind: 'error', atMs: Date.now(), error: String(e.stack || e) }) + '\n'); console.error(e); process.exitCode = 1; }
  finally {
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
