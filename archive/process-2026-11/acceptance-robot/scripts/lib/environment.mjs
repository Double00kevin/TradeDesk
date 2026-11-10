// Run-environment guard for long acceptance runs (operating policy; endurance 2026-10-26 failure: another program,
// codex-computer-use.exe, grew to ~99 GB of virtual memory, exhausted the Windows commit limit and took the hub and the
// harness's Chrome renderers down — runtime\claude-evidence\endurance-20261026-crash\REPORT.md). The denied programs are
// matched by process-name prefix: on 2026-10-27 the helper ran as codex-computer-use-swift.exe, which the exact name missed.
//
// systemMemory() reads the machine's commit charge / limit, free physical memory and the processes holding the most
// commit. judgeEnvironment() decides from those figures alone whether a run may start (or continue): a run on an
// exhausted or nearly exhausted machine measures the machine, not the desk. Thresholds are the harness's own and never
// relax a DEFINITIONS budget.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { totalmem, freemem } from 'node:os';

export const ENV_LIMITS = Object.freeze({
  maxCommitPct: 85,           // commit charge / commit limit above this: the machine is near exhaustion
  maxForeignShare: 0.5,       // one process outside the run holding over half the commit limit
  minFreePhysBytes: 2 * 2 ** 30,
  deny: ['codex-computer-use'] // lower-case process-name prefixes (codex-computer-use.exe, codex-computer-use-swift.exe): Kevin, 2026-10-26, kept closed during TradeDesk acceptance runs
});

// One process scan (Get-Process: private bytes = the process's commit charge); names get ".exe" to match Windows' own.
const probe = deny => `$m=Get-CimInstance Win32_PerfRawData_PerfOS_Memory;$o=Get-CimInstance Win32_OperatingSystem;`
  + `$a=@(Get-Process|ForEach-Object{[pscustomobject]@{pid=$_.Id;name=($_.ProcessName+'.exe');commit=[double]$_.PrivateMemorySize64}});`
  + `$d=@(${deny.map(n => "'" + String(n).toLowerCase().replace(/'/g, '') + "'").join(',') || "''"});` // prefixes lower-cased here too: the same rule as isDenied()
  + `[pscustomobject]@{committed=[double]$m.CommittedBytes;limit=[double]$m.CommitLimit;freePhys=[double]$o.FreePhysicalMemory*1024;`
  + `totalPhys=[double]$o.TotalVisibleMemorySize*1024;top=@($a|Sort-Object commit -Descending|Select-Object -First 8);`
  + `denied=@($a|Where-Object{$n=$_.name.ToLower();@($d|Where-Object{$_ -ne '' -and $n.StartsWith($_,[System.StringComparison]::OrdinalIgnoreCase)}).Count -gt 0})}|ConvertTo-Json -Compress -Depth 4`;

/** Parse the Windows probe's JSON into the common shape. Exported for tests. */
export function parseWindowsProbe(json) {
  const o = typeof json === 'string' ? JSON.parse(json) : json;
  const list = v => (Array.isArray(v) ? v : v ? [v] : []).map(p => ({ pid: p.pid, name: String(p.name || ''), commitBytes: Number(p.commit) || 0 }));
  return shape({ committedBytes: Number(o.committed), commitLimitBytes: Number(o.limit), freePhysBytes: Number(o.freePhys), totalPhysBytes: Number(o.totalPhys), top: list(o.top), denied: list(o.denied), platform: 'win32' });
}

/** Parse /proc/meminfo (Linux: Committed_AS / CommitLimit, MemAvailable). Exported for tests. */
export function parseMeminfo(text) {
  const kb = k => { const m = new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(text); return m ? Number(m[1]) * 1024 : NaN; };
  return shape({ committedBytes: kb('Committed_AS'), commitLimitBytes: kb('CommitLimit'), freePhysBytes: kb('MemAvailable'), totalPhysBytes: kb('MemTotal'), top: [], denied: [], platform: 'linux' });
}

function shape(m) {
  const commitPct = m.commitLimitBytes > 0 ? Math.round(1000 * m.committedBytes / m.commitLimitBytes) / 10 : null;
  return { ...m, commitPct };
}

/** The machine's memory figures now. Never throws: a failed probe returns { error } (judged as unknown, not healthy). */
export async function systemMemory({ platform = process.platform, timeoutMs = 20_000, limits = ENV_LIMITS } = {}) {
  const atMs = Date.now();
  try {
    if (platform === 'win32') {
      const out = await new Promise((res, rej) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', probe(limits.deny)], { timeout: timeoutMs, windowsHide: true, maxBuffer: 1 << 20 }, (e, so) => e ? rej(e) : res(so)));
      return { atMs, ...parseWindowsProbe(out.trim()) };
    }
    try { return { atMs, ...parseMeminfo(await readFile('/proc/meminfo', 'utf8')) }; }
    catch { return { atMs, ...shape({ committedBytes: NaN, commitLimitBytes: NaN, freePhysBytes: freemem(), totalPhysBytes: totalmem(), top: [], denied: [], platform }) }; }
  } catch (e) { return { atMs, error: String(e.message || e).slice(0, 300) }; }
}

/**
 * Judge the run environment from systemMemory() figures. `ownPids`: processes of this run (harness, its browser) whose
 * commit is the workload, not a foreign load. `phase`: 'start' (a denied program running refuses the start) or 'run'.
 * Returns { ok, reasons[] }; a failed probe is not ok (an unmeasured machine cannot be called healthy).
 */
export function judgeEnvironment(mem, { phase = 'run', ownPids = [], limits = ENV_LIMITS } = {}) {
  const reasons = [];
  if (!mem || mem.error) return { ok: false, reasons: ['memory probe failed: ' + (mem?.error || 'no figures')] };
  // Incomplete figures are a failed probe, not a healthy machine (the guard must not fail open).
  const missing = [];
  if (!Number.isFinite(mem.committedBytes) || mem.committedBytes <= 0) missing.push('commit charge');
  if (!Number.isFinite(mem.commitLimitBytes) || mem.commitLimitBytes <= 0) missing.push('commit limit');
  if (!Number.isFinite(mem.freePhysBytes) || mem.freePhysBytes < 0) missing.push('free physical memory');
  if (missing.length) return { ok: false, reasons: ['memory probe incomplete: no valid ' + missing.join(', ')] };
  if (mem.commitPct != null && mem.commitPct > limits.maxCommitPct) reasons.push(`commit ${mem.commitPct} % of the limit (> ${limits.maxCommitPct} %)`);
  if (Number.isFinite(mem.freePhysBytes) && mem.freePhysBytes < limits.minFreePhysBytes) reasons.push(`free physical memory ${gb(mem.freePhysBytes)} GB (< ${gb(limits.minFreePhysBytes)} GB)`);
  const own = new Set(ownPids.map(Number));
  for (const p of mem.top || []) {
    if (own.has(Number(p.pid))) continue;
    if (mem.commitLimitBytes > 0 && p.commitBytes > limits.maxForeignShare * mem.commitLimitBytes) reasons.push(`${p.name} (${p.pid}) holds ${gb(p.commitBytes)} GB commit (> ${Math.round(limits.maxForeignShare * 100)} % of the ${gb(mem.commitLimitBytes)} GB limit)`);
  }
  if (phase === 'start') for (const p of deniedRunning(mem, limits)) reasons.push(`${p.name} (${p.pid}) is running (kept closed during acceptance runs)`);
  return { ok: reasons.length === 0, reasons };
}

/** Whether a process name starts with one of the denied prefixes (case-insensitive; an empty prefix denies nothing). */
export function isDenied(name, limits = ENV_LIMITS) { const n = String(name || '').toLowerCase(); return (limits.deny || []).some(d => d && n.startsWith(String(d).toLowerCase())); }

/** Denied programs running at all, whatever their size (the probe's name check, plus the top list; both by prefix). */
export function deniedRunning(mem, limits = ENV_LIMITS) {
  const seen = new Map();
  for (const p of [...(mem?.denied || []), ...(mem?.top || [])]) if (isDenied(p.name, limits)) seen.set(p.pid, p);
  return [...seen.values()];
}

/**
 * Why the browser workload can no longer be measured, or null. `events`: crash / close / disconnect events seen since the
 * workload was built; `sample`: the latest sample; `expectedWindows`: the window count once the workload was drawn.
 */
export function browserDeath({ events = [], sample = null, expectedWindows = 0 } = {}) {
  if (events.length) return events.map(e => e.what).join('; ');
  if (!sample) return null;
  if (sample.browserError) return 'browser metrics unavailable: ' + String(sample.browserError).slice(0, 200);
  const windows = sample.windows || [];
  if (expectedWindows && windows.length < expectedWindows) return `${windows.length} of ${expectedWindows} windows reported`;
  if (windows.some(w => w.closed)) return 'a window reported closed';
  const heapErr = (sample.heaps || []).find(h => h.error && /crash|closed|detached|target/i.test(h.error));
  if (heapErr) return 'window heap unreadable: ' + heapErr.error.slice(0, 200);
  return null;
}

const gb = b => Math.round(b / 2 ** 30 * 10) / 10;
