// Final acceptance — readiness check before a browser or live run (operating policy; Kevin, 2026-10-28: the automatic
// guard covers budgets / endurance, and the same prerequisites are checked independently before looks and every other
// browser run). One read-only command that gathers the facts and judges GO / HOLD, writing readiness.json + readiness.md:
//   - the run-environment guard (lib/environment.mjs: denied programs such as Codex computer-use, commit charge, free memory);
//   - the running desk through its read-only observability endpoint (sources, recorder failures, stalls, markets, clients);
//   - competing jobs: other harness or bench processes, and enabled `tradedesk-*` one-time tasks in the Task Scheduler;
//   - the installed desk's commit and this harness's commit, so every report names both.
// Nothing is started, stopped, installed or copied; the desk is only read. A fact that could not be established (a failed
// probe, a failed query, incomplete figures) is UNKNOWN: it holds the run and gives exit 2 — the check never fails open.
//
//   node scripts/acceptance/readiness.mjs [--url http://127.0.0.1:8740] [--needs browser,rithmic] [--desk <live checkout>]
//        [--out <folder> | --write] [--label desk|container]   (--out: the report folder's parent; --write: runtime/acceptance/<date>/)
// --needs: what the next run requires — "browser" (the environment guard's start judgement must pass) and / or "rithmic"
// (the Rithmic source must be connected); default browser; any other value is refused. Exit code 0 GO, 1 HOLD on measured
// facts, 2 a fact is unknown or the options were wrong.
import { writeFile, mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { args } from './lib/browser.mjs';
import { systemMemory, judgeEnvironment, deniedRunning } from './lib/environment.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * The PowerShell jobs probe. Both queries are terminating (-ErrorAction Stop) inside try / catch, and a failure is reported
 * in its own field — never as an empty list (Codex review of 321ee18: a non-terminating error would have serialised empty
 * arrays and read as "no competing jobs"). The cmdlet names are parameters so a test can make either query fail for real.
 */
export function jobsProbeScript({ processCmdlet = 'Get-CimInstance', taskCmdlet = 'Get-ScheduledTask' } = {}) {
  return `$pe='';$te='';$p=@();$t=@();`
    + `try{$p=@(${processCmdlet} Win32_Process -Filter "Name='node.exe'" -ErrorAction Stop|Where-Object{$_.CommandLine -match 'scripts[\\\\/](acceptance|bench)[\\\\/]'}|ForEach-Object{[pscustomobject]@{pid=$_.ProcessId;cmd=[string]$_.CommandLine;started=[string]$_.CreationDate}})}catch{$pe=[string]$_}`
    + `try{$t=@(${taskCmdlet} -ErrorAction Stop|Where-Object{$_.TaskName -like 'tradedesk-*'}|ForEach-Object{[pscustomobject]@{name=$_.TaskName;state=[string]$_.State}})}catch{$te=[string]$_}`
    + `[pscustomobject]@{processes=$p;tasks=$t;processesError=$pe;tasksError=$te}|ConvertTo-Json -Compress -Depth 3`;
}

/** Runs a PowerShell script and resolves its stdout (rejects on a non-zero exit, a timeout or a missing powershell.exe). */
export const runPowerShell = (script, timeoutMs = 20_000) => new Promise((res, rej) =>
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, so) => e ? rej(e) : res(so)));

/**
 * Other harness / bench processes and `tradedesk-*` scheduled tasks (Windows). Never throws: { processes, tasks } on
 * success, { processes, tasks, error } when the probe or either of its queries failed (an unknown fact), { note } elsewhere.
 */
export async function probeJobs({ ownPid = process.pid, timeoutMs = 20_000, platform = process.platform, run = runPowerShell, script = jobsProbeScript() } = {}) {
  if (platform !== 'win32') return { processes: [], tasks: [], note: 'process and task probe is Windows-only' };
  try { return parseJobsProbe(await run(script, timeoutMs), ownPid); }
  catch (e) { return { processes: [], tasks: [], error: 'jobs probe failed: ' + String(e.message || e).slice(0, 300) }; }
}

/**
 * Parse the jobs probe's JSON (a single object comes back unwrapped). A query error, or a missing / null list, is an
 * `error` (unknown fact); a present empty list is a successful "none". Exported for tests. Throws on malformed JSON.
 */
export function parseJobsProbe(json, ownPid = -1) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  if (!o || typeof o !== 'object') throw Error('jobs probe returned no object');
  const errors = [];
  if (o.processesError) errors.push('process query failed: ' + String(o.processesError).slice(0, 200));
  if (o.tasksError) errors.push('task query failed: ' + String(o.tasksError).slice(0, 200));
  for (const k of ['processes', 'tasks']) if (!(k in o) || o[k] === null || o[k] === undefined) errors.push('probe returned no ' + k + ' list');
  const list = v => Array.isArray(v) ? v : v ? [v] : [];
  const processes = list(o.processes).map(p => ({ pid: Number(p.pid), cmd: String(p.cmd || '').slice(0, 200), started: p.started || null })).filter(p => p.pid !== Number(ownPid));
  const tasks = list(o.tasks).map(t => ({ name: String(t.name || ''), state: String(t.state || '') }));
  return errors.length ? { processes, tasks, error: errors.join('; ') } : { processes, tasks };
}

/** The desk's read-only observability snapshot, or { error }. */
export async function probeDesk(url, { timeoutMs = 10_000 } = {}) {
  try {
    const r = await fetch(url.replace(/\/$/, '') + '/api/desk/observability', { signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return { error: 'HTTP ' + r.status };
    const o = await r.json();
    if (!o || typeof o !== 'object') return { error: 'no snapshot object' };
    return { at: o.at, pid: o.process?.pid ?? null, uptimeS: o.process?.uptimeS ?? null, sources: o.sources && typeof o.sources === 'object' ? o.sources : {}, recorder: o.recorder ?? null, stalls: Array.isArray(o.stalls?.last) ? o.stalls.last.length : null, markets: o.markets ?? null, clients: o.clients ?? null, pressure: Boolean(o.memory?.pressure) };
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

/** Why recorder figures are not a measurement, or null: a boolean `enabled` and a finite non-negative `failures` are required. */
export function recorderProblem(rec) {
  if (rec == null) return 'recorder state unknown (no recorder figures in the snapshot)';
  if (typeof rec !== 'object') return 'recorder figures incomplete: not an object';
  const missing = [];
  if (typeof rec.enabled !== 'boolean') missing.push('boolean enabled');
  if (!Number.isFinite(rec.failures) || rec.failures < 0) missing.push('finite non-negative failures');
  return missing.length ? 'recorder figures incomplete: need ' + missing.join(' and ') + ', got ' + JSON.stringify(rec).slice(0, 120) : null;
}

/**
 * Judge readiness from the gathered facts. `needs`: 'browser' (environment start judgement), 'rithmic' (source connected).
 * Returns { ok, reasons[], notes[], unknown[] }: a reason holds the run; a note is reported only; `unknown` lists the facts
 * that could not be established (each is also a reason) — they hold every run whatever `needs` says, and give exit 2.
 */
export function judgeReadiness({ mem, env, desk, jobs }, { needs = ['browser'] } = {}) {
  const reasons = [], notes = [], unknown = [];
  const need = n => needs.includes(n);
  const unk = r => { reasons.push(r); unknown.push(r); };
  // A failed or incomplete memory probe is an unknown fact. A measured limit violation holds a browser run and is a note
  // for one that needs no browser (Codex review of 1b26ec1).
  const probeFailed = !mem || mem.error || (env && env.reasons.some(r => /^memory probe/.test(r)));
  if (!env) unk('environment not judged');
  else if (probeFailed) for (const r of env.reasons) unk('environment: ' + r);
  else if (need('browser') && !env.ok) for (const r of env.reasons) reasons.push('environment: ' + r);
  else if (!env.ok) for (const r of env.reasons) notes.push('environment (no browser needed): ' + r);
  if (mem && !mem.error) { const d = deniedRunning(mem); if (!need('browser') && d.length) notes.push('denied programs running: ' + d.map(p => p.name + ' ' + p.pid).join(', ')); }
  if (!desk || desk.error) unk('desk not readable: ' + (desk?.error || 'no snapshot'));
  else {
    const rithmic = desk.sources?.rithmic;
    const state = typeof rithmic?.state === 'string' ? rithmic.state : null, reason = rithmic?.reason ? ' — ' + rithmic.reason : '';
    if (state === null) { if (need('rithmic')) unk('rithmic state unknown (no source figures in the snapshot)'); else notes.push('rithmic state unknown (not needed by this run)'); }
    else if (need('rithmic') && state !== 'connected') reasons.push('rithmic ' + state + reason);
    else if (state !== 'connected') notes.push('rithmic ' + state + reason + ' (not needed by this run)');
    // Recorder figures are a measurement only when complete (Codex review of 321ee18: {} or a partial object read as healthy).
    const rp = recorderProblem(desk.recorder);
    if (rp) unk(rp);
    else {
      if (desk.recorder.failures > 0) reasons.push('recorder failures ' + desk.recorder.failures);
      if (desk.recorder.enabled === false) reasons.push('recorder disabled');
    }
    if (desk.stalls) notes.push('hub stalls in the last window: ' + desk.stalls);
    if (desk.pressure) reasons.push('hub memory pressure');
    if (desk.clients) notes.push('desk windows open: ' + desk.clients + ' (a Kevin window; the run adds its own)');
  }
  if (!jobs || jobs.error) unk('competing jobs unknown: ' + (jobs?.error || 'no probe'));
  else {
    for (const p of jobs.processes) reasons.push('another harness job is running: pid ' + p.pid + ' ' + p.cmd.slice(0, 80));
    for (const t of jobs.tasks) if (/^(ready|running|queued)$/i.test(t.state)) reasons.push('scheduled task ' + t.name + ' is ' + t.state.toLowerCase());
    if (jobs.note) notes.push(jobs.note);
  }
  return { ok: reasons.length === 0, reasons, notes, unknown };
}

/** 0 GO, 1 HOLD on measured facts, 2 a fact is unknown (whatever else the judgement says). */
export function exitCodeFor(judged) { return judged.unknown.length ? 2 : judged.ok ? 0 : 1; }

export function readinessMarkdown(r) {
  const gb = b => Number.isFinite(b) ? Math.round(b / 2 ** 30 * 10) / 10 : '?';
  const d = r.desk || {}, s = d.sources || {};
  return ['# Readiness — ' + r.label + ' — ' + r.at, '', '**' + (r.ok ? 'GO' : r.unknown?.length ? 'HOLD (facts unknown)' : 'HOLD') + '** for a run needing ' + r.needs.join(' + ') + '.', '',
    '- Installed desk: ' + (r.installedSha || 'unknown') + ' (hub pid ' + (d.pid ?? '?') + ', uptime ' + (d.uptimeS ?? '?') + ' s) · harness: ' + (r.harnessSha || 'unknown'),
    '- Environment: commit ' + (r.mem?.commitPct ?? '?') + ' % (' + gb(r.mem?.committedBytes) + ' of ' + gb(r.mem?.commitLimitBytes) + ' GB), free physical ' + gb(r.mem?.freePhysBytes) + ' GB; denied running: ' + ((r.mem && !r.mem.error ? deniedRunning(r.mem) : []).map(p => p.name + ' ' + p.pid).join(', ') || 'none'),
    '- Desk: rithmic ' + (s.rithmic?.state || '?') + (s.rithmic?.reason ? ' (' + s.rithmic.reason + ')' : '') + ', schwab ' + (s.schwab?.state || '?') + '; recorder ' + (d.recorder && !recorderProblem(d.recorder) ? d.recorder.lines + ' lines, ' + d.recorder.failures + ' failures' : '?') + '; markets ' + (d.markets ?? '?') + ', clients ' + (d.clients ?? '?') + ', stalls ' + (d.stalls ?? '?'),
    '- Competing jobs: ' + (r.jobs?.processes || []).length + ' harness processes; ' + ((r.jobs?.tasks || []).length ? r.jobs.tasks.map(t => t.name + ' ' + t.state).join(', ') : 'no tradedesk-* task') + (r.jobs?.error ? ' — ' + r.jobs.error : ''),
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
  const report = { kind: 'acceptance-readiness', label, at: new Date().toISOString(), url, needs, ok: judged.ok, reasons: judged.reasons, notes: judged.notes, unknown: judged.unknown, installedSha, harnessSha, mem, env, desk, jobs };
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
  process.exitCode = exitCodeFor(judged);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
