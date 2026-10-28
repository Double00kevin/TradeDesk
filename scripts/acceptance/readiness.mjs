// Final acceptance — readiness check before a browser or live run (operating policy; Kevin, 2026-10-28: the automatic
// guard covers budgets / endurance, and the same prerequisites are checked independently before looks and every other
// browser run). One read-only command that gathers the facts and judges GO / HOLD, writing readiness.json + readiness.md:
//   - the run-environment guard (lib/environment.mjs: denied programs such as Codex computer-use, commit charge, free memory);
//   - the running desk through its read-only observability endpoint (sources, recorder failures, stalls, markets, clients);
//   - competing jobs: other harness or bench processes, and enabled `tradedesk-*` one-time tasks in the Task Scheduler;
//   - the installed desk's commit and this harness's commit, so every report names both.
// Nothing is started, stopped, installed or copied; the desk is only read.
//
//   node scripts/acceptance/readiness.mjs [--url http://127.0.0.1:8740] [--needs browser,rithmic] [--desk <live checkout>]
//        [--out <folder> | --write] [--label desk|container]   (--out: the report folder's parent; --write: runtime/acceptance/<date>/)
// --needs: what the next run requires — "browser" (the environment guard's start judgement must pass) and / or "rithmic"
// (the Rithmic source must be connected); default browser; any other value is refused. Exit code 0 GO, 1 HOLD, 2 the facts
// could not be gathered or the options were wrong.
import { writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args } from './lib/browser.mjs';
import { systemMemory, judgeEnvironment, deniedRunning } from './lib/environment.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Other harness / bench processes and enabled `tradedesk-*` scheduled tasks (Windows). Never throws: { processes, tasks, error? }. */
export async function probeJobs({ ownPid = process.pid, timeoutMs = 20_000 } = {}) {
  if (process.platform !== 'win32') return { processes: [], tasks: [], note: 'process and task probe is Windows-only' };
  const ps = `$p=@(Get-CimInstance Win32_Process -Filter "Name='node.exe'"|Where-Object{$_.CommandLine -match 'scripts[\\\\/](acceptance|bench)[\\\\/]'}|ForEach-Object{[pscustomobject]@{pid=$_.ProcessId;cmd=[string]$_.CommandLine;started=[string]$_.CreationDate}});`
    + `$t=@(Get-ScheduledTask|Where-Object{$_.TaskName -like 'tradedesk-*'}|ForEach-Object{[pscustomobject]@{name=$_.TaskName;state=[string]$_.State}});`
    + `[pscustomobject]@{processes=$p;tasks=$t}|ConvertTo-Json -Compress -Depth 3`;
  try {
    const out = await new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, so) => e ? rej(e) : res(so)));
    return parseJobsProbe(out, ownPid);
  } catch (e) { return { processes: [], tasks: [], error: String(e.message || e).slice(0, 300) }; }
}

/** Parse the jobs probe's JSON (a single object comes back unwrapped). Exported for tests. */
export function parseJobsProbe(json, ownPid = -1) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  const list = v => Array.isArray(v) ? v : v ? [v] : [];
  const processes = list(o.processes).map(p => ({ pid: Number(p.pid), cmd: String(p.cmd || '').slice(0, 200), started: p.started || null })).filter(p => p.pid !== Number(ownPid));
  const tasks = list(o.tasks).map(t => ({ name: String(t.name || ''), state: String(t.state || '') }));
  return { processes, tasks };
}

/** The desk's read-only observability snapshot, or { error }. */
export async function probeDesk(url, { timeoutMs = 10_000 } = {}) {
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/api/desk/observability', { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return { error: 'HTTP ' + r.status };
    const o = await r.json();
    return { at: o.at, pid: o.process?.pid ?? null, uptimeS: o.process?.uptimeS ?? null, sources: o.sources || {}, recorder: o.recorder || null, stalls: Array.isArray(o.stalls?.last) ? o.stalls.last.length : null, markets: o.markets ?? null, clients: o.clients ?? null, pressure: Boolean(o.memory?.pressure) };
  } catch (e) { return { error: String(e.message || e).slice(0, 300) }; }
}

/** `git rev-parse HEAD` of a checkout, or null. */
export async function gitHead(dir) {
  try { return (await new Promise((res, rej) => execFile('git', ['-C', dir, 'rev-parse', 'HEAD'], { timeout: 10_000, windowsHide: true }, (e, so) => e ? rej(e) : res(so)))).trim(); }
  catch { return null; }
}

export const NEEDS = Object.freeze(['browser', 'rithmic']);

/** `--needs` → { needs } or { error }: only browser / rithmic, at least one; anything else (a typo, an empty or bare flag) is refused, never ignored. */
export function parseNeeds(value) {
  if (value === undefined) return { needs: ['browser'] };
  const needs = String(value).split(',').map(s => s.trim()).filter(Boolean);
  const bad = needs.filter(n => !NEEDS.includes(n));
  if (!needs.length || bad.length) return { error: '--needs takes ' + NEEDS.join(', ') + ' (comma-separated); got "' + String(value) + '"' };
  return { needs: NEEDS.filter(n => needs.includes(n)) };
}

/**
 * Judge readiness from the gathered facts. `needs`: 'browser' (environment start judgement), 'rithmic' (source connected).
 * Returns { ok, reasons[], notes[] }: a reason holds the run, a note is reported only. Facts that could not be gathered hold the run.
 */
export function judgeReadiness({ mem, env, desk, jobs }, { needs = ['browser'] } = {}) {
  const reasons = [], notes = [];
  const need = n => needs.includes(n);
  // A failed or incomplete memory probe is an ungathered fact: it holds every run. A measured limit violation holds a
  // browser run and is a note for one that needs no browser (Codex review of 1b26ec1).
  const probeFailed = !mem || mem.error || (env && env.reasons.some(r => /^memory probe/.test(r)));
  if (!env) reasons.push('environment not judged');
  else if (probeFailed) for (const r of env.reasons) reasons.push('environment: ' + r);
  else if (need('browser') && !env.ok) for (const r of env.reasons) reasons.push('environment: ' + r);
  else if (!env.ok) for (const r of env.reasons) notes.push('environment (no browser needed): ' + r);
  if (mem && !mem.error) { const d = deniedRunning(mem); if (!need('browser') && d.length) notes.push('denied programs running: ' + d.map(p => p.name + ' ' + p.pid).join(', ')); }
  if (!desk || desk.error) reasons.push('desk not readable: ' + (desk?.error || 'no snapshot'));
  else {
    const rithmic = desk.sources.rithmic || {};
    if (need('rithmic') && rithmic.state !== 'connected') reasons.push('rithmic ' + (rithmic.state || 'unknown') + (rithmic.reason ? ' — ' + rithmic.reason : ''));
    else if (rithmic.state !== 'connected') notes.push('rithmic ' + (rithmic.state || 'unknown') + (rithmic.reason ? ' — ' + rithmic.reason : '') + ' (not needed by this run)');
    if (!desk.recorder) reasons.push('recorder state unknown (no recorder figures in the snapshot)');
    else {
      if (desk.recorder.failures > 0) reasons.push('recorder failures ' + desk.recorder.failures);
      if (desk.recorder.enabled === false) reasons.push('recorder disabled');
    }
    if (desk.stalls) notes.push('hub stalls in the last window: ' + desk.stalls);
    if (desk.pressure) reasons.push('hub memory pressure');
    if (desk.clients) notes.push('desk windows open: ' + desk.clients + ' (a Kevin window; the run adds its own)');
  }
  if (!jobs || jobs.error) reasons.push('competing jobs unknown: ' + (jobs?.error || 'no probe'));
  else {
    for (const p of jobs.processes) reasons.push('another harness job is running: pid ' + p.pid + ' ' + p.cmd.slice(0, 80));
    for (const t of jobs.tasks) if (/^(ready|running|queued)$/i.test(t.state)) reasons.push('scheduled task ' + t.name + ' is ' + t.state.toLowerCase());
    if (jobs.note) notes.push(jobs.note);
  }
  return { ok: reasons.length === 0, reasons, notes };
}

export function readinessMarkdown(r) {
  const gb = b => Number.isFinite(b) ? Math.round(b / 2 ** 30 * 10) / 10 : '?';
  const d = r.desk || {}, s = d.sources || {};
  return ['# Readiness — ' + r.label + ' — ' + r.at, '', '**' + (r.ok ? 'GO' : 'HOLD') + '** for a run needing ' + r.needs.join(' + ') + '.', '',
    '- Installed desk: ' + (r.installedSha || 'unknown') + ' (hub pid ' + (d.pid ?? '?') + ', uptime ' + (d.uptimeS ?? '?') + ' s) · harness: ' + (r.harnessSha || 'unknown'),
    '- Environment: commit ' + (r.mem?.commitPct ?? '?') + ' % (' + gb(r.mem?.committedBytes) + ' of ' + gb(r.mem?.commitLimitBytes) + ' GB), free physical ' + gb(r.mem?.freePhysBytes) + ' GB; denied running: ' + ((r.mem && !r.mem.error ? deniedRunning(r.mem) : []).map(p => p.name + ' ' + p.pid).join(', ') || 'none'),
    '- Desk: rithmic ' + (s.rithmic?.state || '?') + (s.rithmic?.reason ? ' (' + s.rithmic.reason + ')' : '') + ', schwab ' + (s.schwab?.state || '?') + '; recorder ' + (d.recorder ? d.recorder.lines + ' lines, ' + d.recorder.failures + ' failures' : '?') + '; markets ' + (d.markets ?? '?') + ', clients ' + (d.clients ?? '?') + ', stalls ' + (d.stalls ?? '?'),
    '- Competing jobs: ' + (r.jobs?.processes || []).length + ' harness processes; ' + ((r.jobs?.tasks || []).length ? r.jobs.tasks.map(t => t.name + ' ' + t.state).join(', ') : 'no tradedesk-* task'),
    '', '## Reasons to hold', '', r.reasons.length ? r.reasons.map(x => '- ' + x).join('\n') : '- none', '', '## Notes', '', r.notes.length ? r.notes.map(x => '- ' + x).join('\n') : '- none', ''].join('\n');
}

async function main() {
  const a = args();
  const label = a.label || (process.platform === 'win32' ? 'desk' : 'container');
  const url = a.url || 'http://127.0.0.1:8740';
  const parsed = parseNeeds(a.needs);
  if (parsed.error) { console.error('[readiness] ' + parsed.error); process.exitCode = 2; return; }
  const needs = parsed.needs;
  const [mem, desk, jobs, harnessSha, installedSha] = await Promise.all([systemMemory(), probeDesk(url), probeJobs(), gitHead(repo), a.desk ? gitHead(resolve(a.desk)) : Promise.resolve(null)]);
  const env = judgeEnvironment(mem, { phase: 'start', ownPids: [process.pid] });
  const judged = judgeReadiness({ mem, env, desk, jobs }, { needs });
  const report = { kind: 'acceptance-readiness', label, at: new Date().toISOString(), url, needs, ok: judged.ok, reasons: judged.reasons, notes: judged.notes, installedSha, harnessSha, mem, env, desk, jobs };
  const gathered = !(mem?.error) && !(desk?.error) && !(jobs?.error);
  if (typeof a.out === 'string' || a.write) {
    // runtime/acceptance/<YYYY-MM-DD>/readiness-<HHMMSS>/ (local date; the same scheme as the run folders, without their screens/)
    const d = new Date(), pad = n => String(n).padStart(2, '0'), day = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    const dir = join(typeof a.out === 'string' ? resolve(a.out) : join(repo, 'runtime', 'acceptance', day), 'readiness-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'readiness.json'), JSON.stringify(report, null, 2));
    await writeFile(join(dir, 'readiness.md'), readinessMarkdown(report));
    report.dir = dir;
  }
  console.log(readinessMarkdown(report) + (report.dir ? '\n→ ' + report.dir + '\n' : ''));
  process.exitCode = !gathered ? 2 : judged.ok ? 0 : 1; // ungathered facts: exit 2 whatever the judgement says
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
