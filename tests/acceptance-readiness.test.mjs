// Readiness check before a browser or live run (scripts/acceptance/readiness.mjs): the judgement from gathered facts,
// the jobs probe (its generated PowerShell, its runner and its parser), the recorder validation, the exit code and the
// report text. Expected verdicts are stated from the operating policy, not from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { judgeReadiness, parseJobsProbe, probeJobs, jobsProbeScript, readinessMarkdown, parseNeeds, recorderProblem, exitCodeFor } from '../scripts/acceptance/readiness.mjs';
import { parseWindowsProbe, judgeEnvironment } from '../scripts/acceptance/lib/environment.mjs';

const GB = 2 ** 30;
const mem = (over = {}) => parseWindowsProbe({ committed: 25.5 * GB, limit: 44.7 * GB, freePhys: 12.3 * GB, totalPhys: 32 * GB,
  top: [{ pid: 34616, name: 'thinkorswim.exe', commit: 1.8 * GB }, { pid: 27812, name: 'node.exe', commit: 1.6 * GB }], denied: [], ...over });
const desk = (over = {}) => ({ at: '2026-10-28T21:36:33Z', pid: 27812, uptimeS: 71615, sources: { rithmic: { state: 'connected', reason: 'login-complete' }, schwab: { state: 'connected', reason: 'login-complete' } },
  recorder: { enabled: true, lines: 254385226, failures: 0, recovered: 0 }, stalls: 0, markets: 18, clients: 0, pressure: false, ...over });
const jobs = (over = {}) => ({ processes: [], tasks: [], ...over });
const facts = (m, d, j) => ({ mem: m, env: judgeEnvironment(m, { phase: 'start' }), desk: d, jobs: j });

test('a healthy machine, a connected desk and no competing job: GO for browser and for rithmic, exit 0', () => {
  const r = judgeReadiness(facts(mem(), desk(), jobs()), { needs: ['browser', 'rithmic'] });
  assert.deepEqual(r, { ok: true, reasons: [], notes: [], unknown: [] });
  assert.equal(exitCodeFor(r), 0);
});

test('October 28: Codex computer-use (the -swift helper) running holds every browser run, with the guard reason, exit 1', () => {
  const m = mem({ denied: [{ pid: 23048, name: 'codex-computer-use-swift.exe', commit: 0.06 * GB }] });
  const r = judgeReadiness(facts(m, desk(), jobs()), { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['environment: codex-computer-use-swift.exe (23048) is running (kept closed during acceptance runs)']);
  assert.deepEqual(r.unknown, []); assert.equal(exitCodeFor(r), 1);
});

test('October 28: Rithmic forced logout holds a live run but not a replay run, which only notes it', () => {
  const d = desk({ sources: { rithmic: { state: 'error', reason: 'forced-logout' }, schwab: { state: 'connected', reason: 'login-complete' } } });
  const live = judgeReadiness(facts(mem(), d, jobs()), { needs: ['browser', 'rithmic'] });
  assert.equal(live.ok, false); assert.deepEqual(live.reasons, ['rithmic error — forced-logout']);
  const replay = judgeReadiness(facts(mem(), d, jobs()), { needs: ['browser'] });
  assert.equal(replay.ok, true); assert.deepEqual(replay.notes, ['rithmic error — forced-logout (not needed by this run)']);
});

test('a run that needs no browser is not held by a denied program or an exhausted machine, only told about it', () => {
  const m = mem({ committed: 40 * GB, denied: [{ pid: 1, name: 'codex-computer-use.exe', commit: 30 * GB }] });
  const r = judgeReadiness(facts(m, desk(), jobs()), { needs: ['rithmic'] });
  assert.equal(r.ok, true);
  assert.ok(r.notes.some(n => n.startsWith('environment (no browser needed): commit 89.5 % of the limit')), r.notes.join(' | '));
  assert.ok(r.notes.some(n => n === 'denied programs running: codex-computer-use.exe 1'), r.notes.join(' | '));
});

test('another harness process, an enabled tradedesk-* task, recorder failures, hub pressure: each holds the run; a disabled task does not', () => {
  const j = jobs({ processes: [{ pid: 4242, cmd: 'node scripts\\acceptance\\endurance.mjs --channel chrome', started: null }], tasks: [{ name: 'tradedesk-mon-endurance-20261026', state: 'Ready' }, { name: 'tradedesk-wave1-install-20261028', state: 'Disabled' }] });
  const r = judgeReadiness(facts(mem(), desk({ recorder: { enabled: true, lines: 1, failures: 2, recovered: 0 }, pressure: true }), j), { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['recorder failures 2', 'hub memory pressure', 'another harness job is running: pid 4242 node scripts\\acceptance\\endurance.mjs --channel chrome', 'scheduled task tradedesk-mon-endurance-20261026 is ready']);
  assert.deepEqual(r.unknown, []); assert.equal(exitCodeFor(r), 1);
});

test('facts that could not be gathered hold the run and are unknown: exit 2 (the check never fails open)', () => {
  const r = judgeReadiness({ mem: { error: 'powershell timed out' }, env: judgeEnvironment({ error: 'powershell timed out' }, { phase: 'start' }), desk: { error: 'fetch failed' }, jobs: { processes: [], tasks: [], error: 'timed out' } }, { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['environment: memory probe failed: powershell timed out', 'desk not readable: fetch failed', 'competing jobs unknown: timed out']);
  assert.deepEqual(r.unknown, r.reasons); assert.equal(exitCodeFor(r), 2);
  const none = judgeReadiness({ mem: null, env: null, desk: null, jobs: null }, { needs: ['browser'] });
  assert.deepEqual(none.reasons, ['environment not judged', 'desk not readable: no snapshot', 'competing jobs unknown: no probe']);
  assert.equal(exitCodeFor(none), 2);
});

test('a failed or incomplete memory probe holds a run that needs no browser too (Codex review of 1b26ec1): only a measured limit becomes a note', () => {
  const failed = { error: 'powershell timed out' };
  const r = judgeReadiness({ mem: failed, env: judgeEnvironment(failed, { phase: 'start' }), desk: desk(), jobs: jobs() }, { needs: ['rithmic'] });
  assert.equal(r.ok, false); assert.deepEqual(r.reasons, ['environment: memory probe failed: powershell timed out']); assert.deepEqual(r.notes, []); assert.equal(exitCodeFor(r), 2);
  const incomplete = parseWindowsProbe({ committed: 0, limit: 44.7 * GB, freePhys: 12 * GB, totalPhys: 32 * GB, top: [], denied: [] });
  const r2 = judgeReadiness({ mem: incomplete, env: judgeEnvironment(incomplete, { phase: 'start' }), desk: desk(), jobs: jobs() }, { needs: ['rithmic'] });
  assert.equal(r2.ok, false); assert.deepEqual(r2.reasons, ['environment: memory probe incomplete: no valid commit charge']); assert.equal(exitCodeFor(r2), 2);
  const measured = judgeReadiness(facts(mem({ committed: 40 * GB }), desk(), jobs()), { needs: ['rithmic'] });
  assert.equal(measured.ok, true); assert.deepEqual(measured.notes, ['environment (no browser needed): commit 89.5 % of the limit (> 85 %)']); assert.equal(exitCodeFor(measured), 0);
});

test('--needs: a typo, an empty value or a bare flag is refused, never silently a run that needs nothing (review of 315f3ac)', () => {
  assert.deepEqual(parseNeeds(undefined), { needs: ['browser'] });
  assert.deepEqual(parseNeeds('browser,rithmic'), { needs: ['browser', 'rithmic'] });
  assert.deepEqual(parseNeeds('rithmic, browser'), { needs: ['browser', 'rithmic'] });
  assert.deepEqual(parseNeeds('rithmic'), { needs: ['rithmic'] });
  assert.deepEqual(parseNeeds('browser,'), { needs: ['browser'] }); // a trailing comma is tolerated
  for (const bad of ['rithmc', '', true, ',', 'browser,codex']) { const r = parseNeeds(bad); assert.ok(r.error && !r.needs, JSON.stringify(bad) + ' → ' + JSON.stringify(r)); }
  assert.ok(parseNeeds('rithmc').error.includes('got "rithmc"'));
});

test('recorder figures: missing, empty or partial snapshots are unknown facts that hold with exit 2 (Codex review of 321ee18); complete ones are measured', () => {
  assert.equal(recorderProblem(null), 'recorder state unknown (no recorder figures in the snapshot)');
  assert.equal(recorderProblem(undefined), 'recorder state unknown (no recorder figures in the snapshot)');
  assert.equal(recorderProblem({}), 'recorder figures incomplete: need boolean enabled and finite non-negative failures, got {}');
  assert.equal(recorderProblem({ enabled: true }), 'recorder figures incomplete: need finite non-negative failures, got {"enabled":true}');
  assert.equal(recorderProblem({ failures: 0 }), 'recorder figures incomplete: need boolean enabled, got {"failures":0}');
  assert.equal(recorderProblem({ enabled: 'yes', failures: 0 }), 'recorder figures incomplete: need boolean enabled, got {"enabled":"yes","failures":0}');
  assert.equal(recorderProblem({ enabled: true, failures: -1 }), 'recorder figures incomplete: need finite non-negative failures, got {"enabled":true,"failures":-1}');
  assert.equal(recorderProblem({ enabled: true, failures: NaN }), 'recorder figures incomplete: need finite non-negative failures, got {"enabled":true,"failures":null}');
  assert.equal(recorderProblem('on'), 'recorder figures incomplete: not an object');
  assert.equal(recorderProblem({ enabled: true, failures: 0 }), null);
  assert.equal(recorderProblem({ enabled: false, failures: 3, lines: 1 }), null);
  for (const rec of [null, {}, { enabled: true }, { failures: 0 }, { enabled: 'yes', failures: 0 }]) {
    const r = judgeReadiness(facts(mem(), desk({ recorder: rec }), jobs()), { needs: ['browser'] });
    assert.equal(r.ok, false, JSON.stringify(rec)); assert.equal(r.reasons.length, 1, JSON.stringify(rec));
    assert.ok(/^recorder (state unknown|figures incomplete)/.test(r.reasons[0]), r.reasons[0]);
    assert.deepEqual(r.unknown, r.reasons); assert.equal(exitCodeFor(r), 2, JSON.stringify(rec));
  }
  const disabled = judgeReadiness(facts(mem(), desk({ recorder: { enabled: false, failures: 0 } }), jobs()), { needs: ['browser'] });
  assert.deepEqual(disabled.reasons, ['recorder disabled']); assert.deepEqual(disabled.unknown, []); assert.equal(exitCodeFor(disabled), 1);
});

test('a snapshot without a Rithmic source state is unknown for a live run (exit 2) and a note for a replay run', () => {
  const d = desk({ sources: { schwab: { state: 'connected' } } });
  const live = judgeReadiness(facts(mem(), d, jobs()), { needs: ['rithmic'] });
  assert.deepEqual(live.reasons, ['rithmic state unknown (no source figures in the snapshot)']); assert.equal(exitCodeFor(live), 2);
  const replay = judgeReadiness(facts(mem(), d, jobs()), { needs: ['browser'] });
  assert.equal(replay.ok, true); assert.deepEqual(replay.notes, ['rithmic state unknown (not needed by this run)']);
});

test('jobs probe parser: a failed process query or task query is an error (unknown), never an empty list; present empty lists are "none"', () => {
  const okEmpty = parseJobsProbe(JSON.stringify({ processes: [], tasks: [], processesError: '', tasksError: '' }), 1);
  assert.deepEqual(okEmpty, { processes: [], tasks: [] });
  const pe = parseJobsProbe(JSON.stringify({ processes: [], tasks: [{ name: 'tradedesk-x', state: 'Ready' }], processesError: 'Access denied', tasksError: '' }), 1);
  assert.equal(pe.error, 'process query failed: Access denied'); assert.equal(pe.tasks.length, 1);
  const te = parseJobsProbe(JSON.stringify({ processes: [], tasks: [], processesError: '', tasksError: 'The term Get-ScheduledTask is not recognized' }), 1);
  assert.equal(te.error, 'task query failed: The term Get-ScheduledTask is not recognized');
  const both = parseJobsProbe({ processes: null, tasks: null, processesError: 'a', tasksError: 'b' }, 1);
  assert.equal(both.error, 'process query failed: a; task query failed: b; probe returned no processes list; probe returned no tasks list');
  assert.equal(parseJobsProbe({ tasks: [] }, 1).error, 'probe returned no processes list');
  assert.throws(() => parseJobsProbe('not json', 1)); assert.throws(() => parseJobsProbe('null', 1));
  for (const bad of [pe, te, both]) { const r = judgeReadiness(facts(mem(), desk(), bad), { needs: ['browser'] }); assert.equal(r.ok, false); assert.ok(r.unknown[0].startsWith('competing jobs unknown: '), r.unknown[0]); assert.equal(exitCodeFor(r), 2); }
});

test('jobs probe parser: single objects are lists, this process is left out, names and states are strings', () => {
  const one = parseJobsProbe(JSON.stringify({ processes: { pid: 77, cmd: 'node scripts/acceptance/run.mjs', started: '20261028170000.000000-300' }, tasks: { name: 'tradedesk-x', state: 'Disabled' }, processesError: '', tasksError: '' }), 1);
  assert.deepEqual(one, { processes: [{ pid: 77, cmd: 'node scripts/acceptance/run.mjs', started: '20261028170000.000000-300' }], tasks: [{ name: 'tradedesk-x', state: 'Disabled' }] });
  assert.deepEqual(parseJobsProbe({ processes: [{ pid: 5, cmd: 'x' }], tasks: [] }, 5), { processes: [], tasks: [] });
});

test('probeJobs: a runner that rejects, returns garbage or returns a query error gives an error (unknown fact); a good probe gives the lists', async () => {
  const win = { platform: 'win32', ownPid: 1 };
  const rejects = await probeJobs({ ...win, run: async () => { throw Error('powershell.exe not found'); } });
  assert.equal(rejects.error, 'jobs probe failed: powershell.exe not found');
  const garbage = await probeJobs({ ...win, run: async () => 'Access denied\r\n' });
  assert.ok(garbage.error.startsWith('jobs probe failed: '), garbage.error);
  const empty = await probeJobs({ ...win, run: async () => '' });
  assert.ok(empty.error.startsWith('jobs probe failed: '), empty.error);
  const taskFail = await probeJobs({ ...win, run: async () => JSON.stringify({ processes: [], tasks: [], processesError: '', tasksError: 'denied' }) });
  assert.equal(taskFail.error, 'task query failed: denied');
  const good = await probeJobs({ ...win, run: async () => JSON.stringify({ processes: [{ pid: 9, cmd: 'node scripts/bench/full-day-seek.mjs' }], tasks: [], processesError: '', tasksError: '' }) });
  assert.deepEqual(good, { processes: [{ pid: 9, cmd: 'node scripts/bench/full-day-seek.mjs', started: null }], tasks: [] });
  assert.deepEqual(await probeJobs({ platform: 'linux', run: async () => { throw Error('never called'); } }), { processes: [], tasks: [], note: 'process and task probe is Windows-only' });
});

test('the generated PowerShell makes both queries terminating inside try / catch and reports each failure in its own field', () => {
  const s = jobsProbeScript();
  assert.equal((s.match(/-ErrorAction Stop/g) || []).length, 2);
  assert.ok(s.includes('try{$p=@(Get-CimInstance Win32_Process') && s.includes('}catch{$pe=[string]$_}'));
  assert.ok(s.includes('try{$t=@(Get-ScheduledTask -ErrorAction Stop') && s.includes('}catch{$te=[string]$_}'));
  assert.ok(s.includes('processesError=$pe;tasksError=$te'));
});

test('Windows: the real probe with a broken task cmdlet or process cmdlet reports that query as failed (unknown), not as no jobs', { skip: process.platform !== 'win32' }, async () => {
  const taskFail = await probeJobs({ ownPid: process.pid, script: jobsProbeScript({ taskCmdlet: 'Get-ScheduledTaskNoSuchCmdlet' }) });
  assert.ok(taskFail.error && taskFail.error.startsWith('task query failed: '), JSON.stringify(taskFail));
  assert.ok(!/process query failed/.test(taskFail.error), taskFail.error);
  const procFail = await probeJobs({ ownPid: process.pid, script: jobsProbeScript({ processCmdlet: 'Get-CimInstanceNoSuchCmdlet' }) });
  assert.ok(procFail.error && procFail.error.startsWith('process query failed: '), JSON.stringify(procFail));
  assert.ok(!/task query failed/.test(procFail.error), procFail.error);
  const real = await probeJobs({ ownPid: process.pid });
  assert.equal(real.error, undefined, JSON.stringify(real)); assert.ok(Array.isArray(real.processes) && Array.isArray(real.tasks));
});

test('CLI: a desk whose snapshot has an empty recorder object gives HOLD (facts unknown) and exit 2', async () => {
  const server = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ at: new Date().toISOString(), process: { pid: 1, uptimeS: 1 }, sources: { rithmic: { state: 'connected', reason: 'login-complete' }, schwab: { state: 'connected' } }, recorder: {}, stalls: { last: [] }, markets: 1, clients: 0, memory: { pressure: false } })); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const url = 'http://127.0.0.1:' + server.address().port;
    const script = join(import.meta.dirname, '..', 'scripts', 'acceptance', 'readiness.mjs');
    const { code, stdout } = await new Promise(res => execFile(process.execPath, [script, '--url', url, '--needs', 'rithmic', '--label', 'container'], { timeout: 60_000, windowsHide: true }, (e, so) => res({ code: e ? e.code : 0, stdout: so })));
    assert.equal(code, 2, stdout);
    assert.ok(stdout.includes('**HOLD (facts unknown)** for a run needing rithmic.'), stdout);
    assert.ok(stdout.includes('- recorder figures incomplete: need boolean enabled and finite non-negative failures, got {}'), stdout);
  } finally { server.close(); }
});

test('report text names GO / HOLD, both commits, the denied programs and the reasons', () => {
  const m = mem({ denied: [{ pid: 23048, name: 'codex-computer-use-swift.exe', commit: 0.06 * GB }] });
  const f = facts(m, desk(), jobs());
  const j = judgeReadiness(f, { needs: ['browser'] });
  const md = readinessMarkdown({ label: 'desk', at: '2026-10-28T21:36:00Z', needs: ['browser'], ok: j.ok, reasons: j.reasons, notes: j.notes, unknown: j.unknown, installedSha: 'b6e9b16', harnessSha: '55fa6f4', mem: m, desk: f.desk, jobs: f.jobs });
  assert.ok(md.startsWith('# Readiness — desk — 2026-10-28T21:36:00Z'));
  assert.ok(md.includes('**HOLD** for a run needing browser.'));
  assert.ok(md.includes('Installed desk: b6e9b16 (hub pid 27812, uptime 71615 s) · harness: 55fa6f4'));
  assert.ok(md.includes('denied running: codex-computer-use-swift.exe 23048'));
  assert.ok(md.includes('- environment: codex-computer-use-swift.exe (23048) is running'));
  assert.ok(md.includes('commit 57 % (25.5 of 44.7 GB), free physical 12.3 GB'));
  assert.ok(md.includes('- Competing jobs: 0 harness processes; no tradedesk-* task'));
  const unk = judgeReadiness(facts(m, desk({ recorder: {} }), jobs({ error: 'task query failed: denied' })), { needs: ['browser'] });
  const md2 = readinessMarkdown({ label: 'desk', at: 'x', needs: ['browser'], ok: unk.ok, reasons: unk.reasons, notes: unk.notes, unknown: unk.unknown, mem: m, desk: desk({ recorder: {} }), jobs: jobs({ error: 'task query failed: denied' }) });
  assert.ok(md2.includes('**HOLD (facts unknown)**')); assert.ok(md2.includes('recorder ?;')); assert.ok(md2.includes('no tradedesk-* task — task query failed: denied'));
});
