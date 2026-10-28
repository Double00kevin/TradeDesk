// Readiness check before a browser or live run (scripts/acceptance/readiness.mjs): the judgement from gathered facts,
// the jobs-probe parser and the report text. Expected verdicts are stated from the operating policy, not from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeReadiness, parseJobsProbe, readinessMarkdown, parseNeeds } from '../scripts/acceptance/readiness.mjs';
import { parseWindowsProbe, judgeEnvironment } from '../scripts/acceptance/lib/environment.mjs';

const GB = 2 ** 30;
const mem = (over = {}) => parseWindowsProbe({ committed: 25.5 * GB, limit: 44.7 * GB, freePhys: 12.3 * GB, totalPhys: 32 * GB,
  top: [{ pid: 34616, name: 'thinkorswim.exe', commit: 1.8 * GB }, { pid: 27812, name: 'node.exe', commit: 1.6 * GB }], denied: [], ...over });
const desk = (over = {}) => ({ at: '2026-10-28T21:36:33Z', pid: 27812, uptimeS: 71615, sources: { rithmic: { state: 'connected', reason: 'login-complete' }, schwab: { state: 'connected', reason: 'login-complete' } },
  recorder: { enabled: true, lines: 254385226, failures: 0, recovered: 0 }, stalls: 0, markets: 18, clients: 0, pressure: false, ...over });
const jobs = (over = {}) => ({ processes: [], tasks: [], ...over });
const facts = (m, d, j) => ({ mem: m, env: judgeEnvironment(m, { phase: 'start' }), desk: d, jobs: j });

test('a healthy machine, a connected desk and no competing job: GO for browser and for rithmic', () => {
  const r = judgeReadiness(facts(mem(), desk(), jobs()), { needs: ['browser', 'rithmic'] });
  assert.deepEqual(r, { ok: true, reasons: [], notes: [] });
});

test('October 28: Codex computer-use (the -swift helper) running holds every browser run, with the guard reason', () => {
  const m = mem({ denied: [{ pid: 23048, name: 'codex-computer-use-swift.exe', commit: 0.06 * GB }] });
  const r = judgeReadiness(facts(m, desk(), jobs()), { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['environment: codex-computer-use-swift.exe (23048) is running (kept closed during acceptance runs)']);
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
});

test('facts that could not be gathered hold the run (the check never fails open)', () => {
  const r = judgeReadiness({ mem: { error: 'powershell timed out' }, env: judgeEnvironment({ error: 'powershell timed out' }, { phase: 'start' }), desk: { error: 'fetch failed' }, jobs: { processes: [], tasks: [], error: 'timed out' } }, { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['environment: memory probe failed: powershell timed out', 'desk not readable: fetch failed', 'competing jobs unknown: timed out']);
  const none = judgeReadiness({ mem: null, env: null, desk: null, jobs: null }, { needs: ['browser'] });
  assert.deepEqual(none.reasons, ['environment not judged', 'desk not readable: no snapshot', 'competing jobs unknown: no probe']);
});

test('a failed or incomplete memory probe holds a run that needs no browser too (Codex review of 1b26ec1): only a measured limit becomes a note', () => {
  const failed = { error: 'powershell timed out' };
  const r = judgeReadiness({ mem: failed, env: judgeEnvironment(failed, { phase: 'start' }), desk: desk(), jobs: jobs() }, { needs: ['rithmic'] });
  assert.equal(r.ok, false); assert.deepEqual(r.reasons, ['environment: memory probe failed: powershell timed out']); assert.deepEqual(r.notes, []);
  const incomplete = parseWindowsProbe({ committed: 0, limit: 44.7 * GB, freePhys: 12 * GB, totalPhys: 32 * GB, top: [], denied: [] });
  const r2 = judgeReadiness({ mem: incomplete, env: judgeEnvironment(incomplete, { phase: 'start' }), desk: desk(), jobs: jobs() }, { needs: ['rithmic'] });
  assert.equal(r2.ok, false); assert.deepEqual(r2.reasons, ['environment: memory probe incomplete: no valid commit charge']);
  const measured = judgeReadiness(facts(mem({ committed: 40 * GB }), desk(), jobs()), { needs: ['rithmic'] });
  assert.equal(measured.ok, true); assert.deepEqual(measured.notes, ['environment (no browser needed): commit 89.5 % of the limit (> 85 %)']);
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

test('a snapshot without recorder figures holds the run: an unknown recorder is not a healthy one (review of 315f3ac)', () => {
  const r = judgeReadiness(facts(mem(), desk({ recorder: null }), jobs()), { needs: ['browser'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, ['recorder state unknown (no recorder figures in the snapshot)']);
});

test('jobs probe: single objects are lists, this process is left out, names and states are strings', () => {
  const one = parseJobsProbe(JSON.stringify({ processes: { pid: 77, cmd: 'node scripts/acceptance/run.mjs', started: '20261028170000.000000-300' }, tasks: { name: 'tradedesk-x', state: 'Disabled' } }), 1);
  assert.deepEqual(one, { processes: [{ pid: 77, cmd: 'node scripts/acceptance/run.mjs', started: '20261028170000.000000-300' }], tasks: [{ name: 'tradedesk-x', state: 'Disabled' }] });
  assert.deepEqual(parseJobsProbe({ processes: [{ pid: 5, cmd: 'x' }], tasks: null }, 5), { processes: [], tasks: [] });
});

test('report text names GO / HOLD, both commits, the denied programs and the reasons', () => {
  const m = mem({ denied: [{ pid: 23048, name: 'codex-computer-use-swift.exe', commit: 0.06 * GB }] });
  const f = facts(m, desk(), jobs());
  const j = judgeReadiness(f, { needs: ['browser'] });
  const md = readinessMarkdown({ label: 'desk', at: '2026-10-28T21:36:00Z', needs: ['browser'], ok: j.ok, reasons: j.reasons, notes: j.notes, installedSha: 'b6e9b16', harnessSha: '55fa6f4', mem: m, desk: f.desk, jobs: f.jobs });
  assert.ok(md.startsWith('# Readiness — desk — 2026-10-28T21:36:00Z'));
  assert.ok(md.includes('**HOLD** for a run needing browser.'));
  assert.ok(md.includes('Installed desk: b6e9b16 (hub pid 27812, uptime 71615 s) · harness: 55fa6f4'));
  assert.ok(md.includes('denied running: codex-computer-use-swift.exe 23048'));
  assert.ok(md.includes('- environment: codex-computer-use-swift.exe (23048) is running'));
  assert.ok(md.includes('commit 57 % (25.5 of 44.7 GB), free physical 12.3 GB'));
  assert.ok(md.includes('- Competing jobs: 0 harness processes; no tradedesk-* task'));
});
