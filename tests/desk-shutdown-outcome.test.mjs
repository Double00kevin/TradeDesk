// The desk's real shutdown outcome reaches the launcher (GPT FIX7 review, Oct 12). DeskService.stop() returns what
// each step did, or rejects naming every failure; the Rithmic bridge's logout counts only on its own report; the hub
// records the outcome under the launcher's request id (server/desk/shutdown.mjs). Offline only: fake bridge children,
// counter stubs, and scratch hubs on a random port with a temporary desk runtime (TRADEDESK_DESK_AUTOCONNECT=0, so
// no source starts). No provider, credential, bridge executable or the user's desk is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BridgeProcess } from '../server/desk/bridge.mjs';
import { stopDeskRecorded, SHUTDOWN_RESULT } from '../server/desk/shutdown.mjs';
import { deskFor, temp } from './helpers/replay-fixtures.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const pause = ms => new Promise(f => setTimeout(f, ms));

/** A fake bridge child. `onStop`: what it does when asked to stop. */
function child(onStop) {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stdin = new EventEmitter();
  c.say = line => c.stdout.emit('data', JSON.stringify(line) + '\n');
  c.end = code => { c.emit('exit', code); c.emit('close', code); };
  c.stdin.write = text => { if (JSON.parse(text).op === 'stop') queueMicrotask(() => onStop(c)); return true; };
  c.kill = () => { c.killed = true; c.end(null); };
  return c;
}
async function bridgeStop(onStop, timeoutMs = 200) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-bridge-stop-')), configPath = join(runtime, 'fixture.config');
  await writeFile(configPath, 'DomainName=offline-fixture');
  let c = null;
  const b = new BridgeProcess({ exe: 'unused.exe', configPath, allowNonWindows: true, ready: async () => true, launch: () => (c = child(onStop)) });
  try {
    await b.start(); c.say(['S', 'connected', 'login-complete', 'direct-feed']);
    return { outcome: await b.stop(timeoutMs), killed: Boolean(c.killed) };
  } finally { await rm(runtime, { recursive: true, force: true }); }
}

test('bridge stop outcome: logout counts only on the bridge\'s own cleanup report followed by exit 0', async () => {
  const ok = await bridgeStop(c => { c.say(['S', 'stopped', 'operator-stop', 'cleanup-returned']); c.end(0); });
  assert.deepEqual([ok.outcome.logout, ok.outcome.exitCode, ok.outcome.forced], ['returned', 0, false]);
  assert.match(ok.outcome.summary, /exited \(code 0\) after its unsubscribe\/logout\/shutdown calls returned/);
  const incomplete = await bridgeStop(c => { c.say(['S', 'stopped', 'operator-stop', 'cleanup-incomplete']); c.end(0); });
  assert.deepEqual([incomplete.outcome.logout, incomplete.outcome.summary], ['not confirmed', 'bridge logout not confirmed: exit code 0 (last bridge report: stopped/operator-stop/cleanup-incomplete)']);
  const silent = await bridgeStop(c => c.end(0)); // exit 0 alone proves nothing
  assert.deepEqual([silent.outcome.logout, silent.outcome.summary], ['not confirmed', 'bridge logout not confirmed: exit code 0 (last bridge report: connected/login-complete/direct-feed)']);
  const refused = await bridgeStop(c => { c.say(['S', 'stopped', 'forced-logout', 'cleanup-returned']); c.end(5); });
  assert.equal(refused.outcome.logout, 'not confirmed'); assert.match(refused.outcome.summary, /exit code 5/);
  const hung = await bridgeStop(() => {}, 100);
  assert.deepEqual([hung.outcome.logout, hung.outcome.forced, hung.killed], ['not confirmed', true, true]);
  assert.match(hung.outcome.summary, /no exit within 0.1 s, process killed/);
  // Output after 'exit' is still read ('close'): the report that arrives with the exit counts.
  const late = await bridgeStop(c => { c.emit('exit', 0); c.say(['S', 'stopped', 'operator-stop', 'cleanup-returned']); c.emit('close', 0); });
  assert.equal(late.outcome.logout, 'returned');
  const idle = new BridgeProcess({ exe: 'unused.exe', configPath: 'none' });
  assert.deepEqual(await idle.stop(), { bridge: true, running: false, summary: 'bridge was not running' });
});

/** A desk whose sources, recorder and GEX are stubs (bridge stub returns the given outcome). */
function stubbedDesk(runtime, { bridge = { bridge: true, running: false, summary: 'bridge was not running' }, recorderFails = 0 } = {}) {
  const d = deskFor(runtime);
  d.sources = new Map([['rithmic', { stop: async () => bridge }], ['sim', { stop: async () => undefined }]]);
  d.recorder = { failures: 0, errors: [], close: async function () { for (let i = 0; i < recorderFails; i++) { this.failures++; this.errors.push({ op: 'write', file: 'x.ndjson.gz', code: 'EIO' }); } } };
  d.gex.close = () => {};
  return d;
}

test('desk stop report: what each step did; an unconfirmed bridge logout or a failed recording write while closing is a failure', async () => {
  const runtime = await temp();
  try {
    const clean = await stubbedDesk(runtime, { bridge: { bridge: true, running: true, logout: 'returned', summary: 'bridge exited (code 0) after its unsubscribe/logout/shutdown calls returned' } }).stop();
    assert.deepEqual(clean, { replays: { open: 0, checkpointsWritten: 0 }, closes: 0, recorder: { state: 'closed', failuresDuringClose: 0, failuresTotal: 0, lastError: null }, sources: { rithmic: 'bridge exited (code 0) after its unsubscribe/logout/shutdown calls returned', sim: 'stopped' } });
    const notConfirmed = await stubbedDesk(runtime, { bridge: { bridge: true, running: true, logout: 'not confirmed', summary: 'bridge logout not confirmed: exit code 0 (last bridge report: none)' } }).stop().catch(e => e);
    assert.deepEqual(notConfirmed.failures, ['source rithmic stop: bridge logout not confirmed: exit code 0 (last bridge report: none)']);
    assert.equal(notConfirmed.report.recorder.state, 'closed', 'the recorder still closed');
    const rec = await stubbedDesk(runtime, { recorderFails: 2 }).stop().catch(e => e);
    assert.deepEqual(rec.failures, ['recorder close: 2 recording write(s) failed while closing (last: write x.ndjson.gz EIO)']);
    assert.deepEqual(rec.report.sources, { rithmic: 'bridge was not running', sim: 'stopped' }, 'sources were stopped first');
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('stopDeskRecorded: "stopping" first, then the outcome under the request id and pid; never rejects; an unwritable result is reported', async () => {
  const runtime = await temp();
  try {
    const dir = join(runtime, 'desk'), file = join(dir, SHUTDOWN_RESULT), seen = [];
    let release; const held = new Promise(f => { release = f; });
    const desk = { stop: async () => { seen.push(JSON.parse(await readFile(file, 'utf8'))); await held; return { recorder: { state: 'closed' } }; } };
    const running = stopDeskRecorded({ desk, dir, requestId: 'req-00000001', pid: 4242, now: () => 'T' });
    await pause(20); release();
    const r = await running;
    assert.deepEqual(seen, [{ version: 1, requestId: 'req-00000001', pid: 4242, startedAt: 'T', state: 'stopping' }]);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 1, requestId: 'req-00000001', pid: 4242, startedAt: 'T', state: 'stopped', ok: true, errors: [], report: { recorder: { state: 'closed' } }, finishedAt: 'T' });
    assert.equal(r.recorded, true);
    const failing = { stop: async () => { throw Object.assign(Error('Desk stopped with errors: a; b'), { failures: ['a', 'b'], report: { x: 1 } }); } };
    const f = await stopDeskRecorded({ desk: failing, dir, requestId: 'req-00000002', pid: 1, now: () => 'T' });
    assert.deepEqual([f.ok, f.errors, f.report], [false, ['a', 'b'], { x: 1 }]);
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).errors, ['a', 'b']);
    const blocked = join(runtime, 'blocked'); await mkdir(join(blocked, SHUTDOWN_RESULT), { recursive: true }); // a folder where the file should be
    const logs = [], u = await stopDeskRecorded({ desk, dir: blocked, requestId: 'req-00000003', pid: 1, log: m => logs.push(m) });
    assert.deepEqual([u.ok, u.recorded], [true, false]); assert.equal(logs.length, 2); assert.match(logs[0], /shutdown result not recorded/);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

/** Start a scratch hub (desk on, no autoconnect) with an optional injected fault; returns { base, deskDir, hub, exited }. */
async function scratchHub(fault) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-hub-shutdown-')), port = 20000 + Math.floor(Math.random() * 20000);
  const args = fault ? ['--import', pathToFileURL(join(repo, 'tests', 'helpers', 'shutdown-faults.mjs')).href, 'server/hub.mjs'] : ['server/hub.mjs'];
  const env = { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: runtime, TRADEDESK_DESK_AUTOCONNECT: '0', TRADEDESK_TEST_SHUTDOWN_FAULT: fault || '' };
  const hub = spawn(process.execPath, args, { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; hub.stderr.on('data', d => { err += d; });
  const exited = new Promise(r => hub.once('exit', code => r(code)));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 200; i++) { try { if ((await fetch(base + '/api/health')).ok) break; } catch { await pause(100); } }
  const token = await readFile(join(runtime, 'desk', 'control.token'), 'utf8');
  return { runtime, base, deskDir: join(runtime, 'desk'), hub, exited, token, stderr: () => err };
}
const shutdownRequest = (h, id) => fetch(h.base + '/api/desk/shutdown', { method: 'POST', headers: { 'x-tradedesk-token': h.token, ...(id ? { 'x-tradedesk-request': id } : {}) } });

test('hub: the shutdown result carries the launcher\'s request id and pid; a failed recorder close is recorded and gives exit code 1', async () => {
  for (const [fault, ok, code, error] of [[null, true, 0, null], ['recorder', false, 1, /^recorder close: 1 recording write\(s\) failed while closing \(last: write injected-segment\.ndjson\.gz EIO\)$/], ['source', false, 1, /^source sim stop: simulated source stop failure$/]]) {
    const h = await scratchHub(fault);
    try {
      assert.equal((await shutdownRequest(h, 'bad id!')).status, 400, 'an invalid request id is refused');
      const reply = await (await shutdownRequest(h, 'req-' + (fault || 'clean') + '-0001')).json();
      assert.deepEqual(reply, { stopping: true, requestId: 'req-' + (fault || 'clean') + '-0001', pid: h.hub.pid });
      const again = await (await shutdownRequest(h, 'req-later-00000001').catch(() => null))?.json().catch(() => null);
      if (again) assert.equal(again.requestId, reply.requestId, 'a second request is told the shutdown already under way');
      assert.equal(await Promise.race([h.exited, pause(30000).then(() => 'timeout')]), code, (fault || 'clean') + ' exit code; stderr: ' + h.stderr());
      const r = JSON.parse(await readFile(join(h.deskDir, SHUTDOWN_RESULT), 'utf8'));
      assert.deepEqual([r.requestId, r.pid, r.state, r.ok], [reply.requestId, h.hub.pid, 'stopped', ok]);
      if (ok) { assert.deepEqual(r.errors, []); assert.equal(r.report.recorder.state, 'closed'); assert.equal(r.report.sources.rithmic, 'bridge was not running'); }
      else { assert.equal(r.errors.length, 1); assert.match(r.errors[0], error); assert.equal(r.report.recorder.state, 'closed'); }
    } finally { if (h.hub.exitCode === null) h.hub.kill(); await h.exited; await rm(h.runtime, { recursive: true, force: true }); }
  }
});

test('hub: a result that cannot be written leaves no current result (an older one stays, under its own id)', async () => {
  const h = await scratchHub('result-write');
  try {
    const stale = { version: 1, requestId: 'old-run-00000001', pid: 1, startedAt: 'earlier', state: 'stopped', ok: true, errors: [], report: null, finishedAt: 'earlier' };
    await writeFile(join(h.deskDir, SHUTDOWN_RESULT), JSON.stringify(stale));
    const reply = await (await shutdownRequest(h, 'req-unrecorded-0001')).json();
    assert.equal(await Promise.race([h.exited, pause(30000).then(() => 'timeout')]), 0);
    assert.deepEqual(JSON.parse(await readFile(join(h.deskDir, SHUTDOWN_RESULT), 'utf8')), stale, 'only the older result is there');
    assert.notEqual(reply.requestId, stale.requestId);
    assert.match(h.stderr(), /shutdown result not recorded \(EACCES\)/);
  } finally { if (h.hub.exitCode === null) h.hub.kill(); await h.exited; await rm(h.runtime, { recursive: true, force: true }); }
});

// GPT FIX8 review: X's Close is running when the desk stops and settles while shutdown persists Y (or later, while
// shutdown waits for it). Its outcome must reach the shutdown error and the recorded result; cleanup runs once.
test('a running Close that fails while another replay is persisted (or during the wait) is in the shutdown error and the recorded result', async () => {
  const { lostCloseScenario, VARIANTS } = await import('./helpers/lost-close-scenario.mjs');
  for (const variant of VARIANTS) {
    const dir = await mkdtemp(join(tmpdir(), 'td-lost-close-'));
    try {
      const s = await lostCloseScenario({ variant, resultDir: dir, requestId: 'req-lost-close-1', pid: 4321 });
      const kind = variant.split('-')[0], g = s.xGroup;
      assert.deepEqual(s.cleanup, { sourceStops: 1, recorderCloses: 1, gexCloses: 1, windowCloses: 1 }, variant + ': every cleanup step ran once');
      assert.deepEqual([s.written.requestId, s.written.pid, s.written.state], ['req-lost-close-1', 4321, 'stopped'], variant);
      if (kind === 'success') {
        assert.deepEqual([s.closeReply, s.result.ok, s.written.ok, s.written.errors, s.written.report.closes], [{ ok: true, saveError: null }, true, true, [], 1], variant);
        assert.deepEqual([s.xSaved, s.xCheckpoint], [false, null], variant + ': X is gone');
        continue;
      }
      const want = kind === 'list' ? new RegExp('^replay ' + g + ' saved entry not removed: Replay sessions could not be saved \\(EIO\\)$') : new RegExp('^replay ' + g + ' checkpoint not removed \\((EISDIR|EPERM)\\)$');
      assert.equal(s.closeReply.ok, true, variant); assert.match(s.closeReply.saveError, want, variant + ': the Close reply names it');
      assert.equal(s.result.ok, false, variant + ': not a clean stop');
      assert.equal(s.written.ok, false, variant + ': the recorded result is not clean');
      assert.equal(s.written.errors.length, 1, variant + ': ' + JSON.stringify(s.written.errors));
      assert.match(s.written.errors[0].replace(/^running replay close: /, ''), want, variant + ': the recorded result names it');
      assert.match(s.written.errors[0], /^running replay close: /, variant);
      // The evidence stays as it is: a refused list update keeps X saved; a checkpoint that could not be removed stays.
      assert.deepEqual([s.xSaved, s.xCheckpoint], kind === 'list' ? [true, null] : [false, 'folder'], variant);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }
});
