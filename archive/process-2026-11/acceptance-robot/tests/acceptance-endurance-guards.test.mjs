// Endurance run guards (scripts/acceptance/lib/environment.mjs, scripts/acceptance/endurance.mjs browserDeath / summarize):
// the 2026-10-26 failure — another program exhausted the Windows commit limit, the renderers died and the harness went
// on sampling the hub alone (runtime\claude-evidence\endurance-20261026-crash\REPORT.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWindowsProbe, parseMeminfo, judgeEnvironment, deniedRunning, isDenied, systemMemory, ENV_LIMITS } from '../scripts/acceptance/lib/environment.mjs';
import { summarize, browserDeath as reExported } from '../scripts/acceptance/endurance.mjs';
import { browserDeath } from '../scripts/acceptance/lib/environment.mjs';

const GB = 2 ** 30;
const win = (over = {}) => parseWindowsProbe({ committed: 24 * GB, limit: 82 * GB, freePhys: 17 * GB, totalPhys: 32 * GB,
  top: [{ pid: 19760, name: 'thinkorswim.exe', commit: 1.2 * GB }, { pid: 12508, name: 'node.exe', commit: 0.6 * GB }], denied: [], ...over });

test('Windows probe: commit % from the commit charge and limit; a single-object top list is a list', () => {
  const m = win(); assert.equal(m.commitPct, 29.3); assert.equal(m.top.length, 2); assert.equal(m.platform, 'win32');
  const one = parseWindowsProbe(JSON.stringify({ committed: 1, limit: 4, freePhys: 1, totalPhys: 2, top: { pid: 1, name: 'a.exe', commit: 5 }, denied: null }));
  assert.deepEqual(one.top, [{ pid: 1, name: 'a.exe', commitBytes: 5 }]); assert.deepEqual(one.denied, []); assert.equal(one.commitPct, 25);
});

test('Linux /proc/meminfo: Committed_AS / CommitLimit and MemAvailable', () => {
  const m = parseMeminfo('MemTotal:       16000000 kB\nMemAvailable:    8000000 kB\nCommitLimit:    20000000 kB\nCommitted_AS:    5000000 kB\n');
  assert.equal(m.commitPct, 25); assert.equal(m.freePhysBytes, 8000000 * 1024); assert.equal(m.totalPhysBytes, 16000000 * 1024);
});

test('a healthy machine is ok; the 2026-10-26 machine (codex-computer-use.exe 99 GB of an 82 GB limit) is not', () => {
  assert.deepEqual(judgeEnvironment(win(), { phase: 'start' }), { ok: true, reasons: [] });
  const oct26 = win({ committed: 80 * GB, freePhys: 1 * GB, top: [{ pid: 31140, name: 'codex-computer-use.exe', commit: 92.5 * GB }, { pid: 29684, name: 'chrome.exe', commit: 8.4 * GB }] });
  const j = judgeEnvironment(oct26, { phase: 'run' });
  assert.equal(j.ok, false);
  assert.ok(j.reasons.some(r => /commit 97\.6 % of the limit/.test(r)), j.reasons.join(' | '));
  assert.ok(j.reasons.some(r => /free physical memory 1 GB/.test(r)));
  assert.ok(j.reasons.some(r => /codex-computer-use\.exe \(31140\) holds 92\.5 GB commit/.test(r)));
  assert.ok(!j.reasons.some(r => /chrome\.exe/.test(r)), 'an 8 GB process under half the limit is not named');
});

test('a denied program refuses the start whatever its size, by its name check; during the run only its size counts', () => {
  const small = win({ denied: [{ pid: 31140, name: 'codex-computer-use.exe', commit: 0.2 * GB }] });
  assert.deepEqual(deniedRunning(small).map(p => p.pid), [31140]);
  const start = judgeEnvironment(small, { phase: 'start' });
  assert.equal(start.ok, false); assert.match(start.reasons[0], /codex-computer-use\.exe \(31140\) is running/);
  assert.equal(judgeEnvironment(small, { phase: 'run' }).ok, true);
  assert.ok(isDenied('codex-computer-use.exe'), 'the 2026-10-26 name is denied by prefix');
});

test('denied by name prefix: the codex-computer-use-swift.exe helper (2026-10-27) refuses the start; codex.exe and a lookalike do not', () => {
  const swift = win({ denied: [{ pid: 23048, name: 'codex-computer-use-swift.exe', commit: 0.05 * GB }], top: [{ pid: 26292, name: 'codex.exe', commit: 0.3 * GB }, { pid: 5, name: 'my-codex-computer-use.exe', commit: 0.1 * GB }] });
  assert.deepEqual(deniedRunning(swift).map(p => p.pid), [23048]);
  const start = judgeEnvironment(swift, { phase: 'start' });
  assert.equal(start.ok, false); assert.deepEqual(start.reasons, ['codex-computer-use-swift.exe (23048) is running (kept closed during acceptance runs)']);
  assert.equal(judgeEnvironment(swift, { phase: 'run' }).ok, true, 'during the run only its size counts');
  assert.ok(isDenied('CODEX-COMPUTER-USE-SWIFT.EXE') && !isDenied('codex.exe') && !isDenied('my-codex-computer-use.exe') && !isDenied('') && !isDenied(null));
  assert.deepEqual(deniedRunning(win({ top: [{ pid: 7, name: 'Codex-Computer-Use.exe', commit: 1 }] })).map(p => p.pid), [7], 'the top list is checked by the same prefix rule');
  assert.equal(deniedRunning(swift, { ...ENV_LIMITS, deny: [''] }).length, 0, 'an empty prefix denies nothing');
  assert.deepEqual(ENV_LIMITS.deny, ['codex-computer-use']);
  assert.ok(ENV_LIMITS.deny.every(d => typeof d === 'string' && d && d === d.toLowerCase()), 'prefixes are lower case: the PowerShell probe lower-cases them again and compares ordinally, isDenied() lower-cases them too');
});

test('the run\'s own processes are not foreign load; a failed probe is never healthy', () => {
  const big = win({ committed: 50 * GB, top: [{ pid: 4242, name: 'node.exe', commit: 45 * GB }] });
  assert.equal(judgeEnvironment(big, { ownPids: [4242] }).ok, true);
  assert.equal(judgeEnvironment(big).ok, false);
  assert.deepEqual(judgeEnvironment({ error: 'powershell timed out' }), { ok: false, reasons: ['memory probe failed: powershell timed out'] });
  assert.equal(judgeEnvironment(null).ok, false);
});

test('systemMemory() on this machine returns figures or an error, never throws', async () => {
  const m = await systemMemory();
  if (m.error) { assert.equal(typeof m.error, 'string'); return; }
  assert.ok(m.totalPhysBytes > 0 && m.freePhysBytes >= 0, JSON.stringify(m));
  if (m.commitPct != null) assert.ok(m.commitPct > 0 && m.commitPct < 100, String(m.commitPct));
});

const sample = (atMs, over = {}) => ({ kind: 'sample', atMs, sinceMs: atMs - 60e3, elapsedMs: 60e3, hub: { heapUsed: 3e8, rss: 6e8, postGc: [[atMs, 3e8]], stalls: [] },
  windows: [0, 1, 2, 3].map(i => ({ index: i, main: i === 0, closed: false, hiddenMs: 0, frames: 10000, frameHist: {}, longTasks: [], inputs: 0, inputHist: {} })),
  heaps: [0, 1, 2, 3].map(i => ({ page: i, main: i === 0, used: 2e8 })), dataLatencyHist: {}, dataLatencyN: 0, log: null, browserError: null, ...over });

test('browserDeath: crash / close events, missing or closed windows, metric errors and dead-target heaps end the run', () => {
  assert.equal(browserDeath({ sample: sample(60e3), expectedWindows: 4 }), null);
  assert.equal(browserDeath({ events: [{ atMs: 1, what: 'renderer crashed (http://127.0.0.1:8740/)' }] }), 'renderer crashed (http://127.0.0.1:8740/)');
  assert.match(browserDeath({ sample: sample(1, { browserError: 'Target crashed' }) }), /browser metrics unavailable: Target crashed/);
  assert.equal(browserDeath({ sample: sample(1, { windows: sample(1).windows.slice(0, 2) }), expectedWindows: 4 }), '2 of 4 windows reported');
  assert.equal(browserDeath({ sample: sample(1, { windows: sample(1).windows.map((w, i) => ({ ...w, closed: i === 3 })) }), expectedWindows: 4 }), 'a window reported closed');
  assert.match(browserDeath({ sample: sample(1, { heaps: [{ page: 0, used: null, error: 'Target page, context or browser has been closed' }] }) }), /window heap unreadable/);
});

test('summarize: an aborted run is never acceptance or complete, and samples after the failure are left out', () => {
  const base = Date.parse('2026-10-30T13:30:00Z');
  const lines = [{ kind: 'start', atMs: base, label: 'desk' }, sample(base + 60e3), sample(base + 120e3), sample(base + 180e3, { hub: { heapUsed: 9e9, rss: 9e9, postGc: [[base + 180e3, 9e9]], stalls: [] } }),
    { kind: 'abort', atMs: base + 185e3, validUntilMs: base + 120e3, reason: 'BROWSER-FAILED', detail: 'renderer crashed' }];
  const s = summarize(lines);
  assert.equal(s.acceptance, false); assert.equal(s.complete, false);
  assert.deepEqual(s.aborted, { reason: 'BROWSER-FAILED', detail: 'renderer crashed', atMs: base + 185e3, validUntilMs: base + 120e3 });
  assert.equal(s.judged.minutes, 2, 'the 180 s sample (after the failure) is not judged');
  const clean = summarize(lines.slice(0, 3));
  assert.equal(clean.aborted, null); assert.equal(clean.acceptance, false, 'a clean two-minute run is still not full-session acceptance');
});

test('endurance.mjs re-exports the shared browserDeath (budgets.mjs --phase live uses the same rule)', () => {
  assert.equal(reExported, browserDeath);
});

test('incomplete memory figures are never healthy (no fail-open): NaN / zero commit figures, missing free memory', () => {
  const linuxFallback = { committedBytes: NaN, commitLimitBytes: NaN, freePhysBytes: 8 * GB, totalPhysBytes: 16 * GB, top: [], denied: [], commitPct: null };
  const j = judgeEnvironment(linuxFallback, { phase: 'start' });
  assert.equal(j.ok, false); assert.match(j.reasons[0], /memory probe incomplete: no valid commit charge, commit limit/);
  const zeros = parseWindowsProbe({ committed: 0, limit: 0, freePhys: 17 * GB, totalPhys: 32 * GB, top: [], denied: [] });
  assert.equal(judgeEnvironment(zeros).ok, false);
  const noFree = parseWindowsProbe({ committed: 24 * GB, limit: 82 * GB, totalPhys: 32 * GB, top: [], denied: [] });
  assert.match(judgeEnvironment(noFree).reasons[0], /free physical memory/);
});

test('budgets exit status keeps an abort: refused start 2, aborted run 1, never 0 (finish() used to overwrite it)', async () => {
  const { budgetsExitCode } = await import('../scripts/acceptance/budgets.mjs');
  assert.equal(budgetsExitCode({ errors: [], aborted: { reason: 'INVALID-ENVIRONMENT', notStarted: true } }, {}), 2);
  assert.equal(budgetsExitCode({ errors: [], aborted: { reason: 'BROWSER-FAILED', atMs: 1 } }, { PASS: 13 }), 1);
  assert.equal(budgetsExitCode({ errors: [], aborted: null }, { PASS: 13, SKIP: 5 }), 0);
  assert.equal(budgetsExitCode({ errors: [], aborted: null }, { PASS: 12, FAIL: 1 }), 1);
  assert.equal(budgetsExitCode({ errors: ['x'] }, {}), 1);
});
