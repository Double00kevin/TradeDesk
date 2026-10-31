// Launcher supervision (batch fix/launcher-supervision, finding of October 22: the hub died at 02:05 CT, nothing restarted
// it, and the next start overwrote server.log / server.err.log). scripts/desk/supervisor.mjs:
//  * restarts the hub after an exit without a requested stop: 5 s, 15 s, then 60 s; more than 5 unexpected exits within an
//    hour stop the restarts (said in launcher.log); exits older than an hour no longer count;
//  * a requested stop (the hub's 'stopping' message, its shutdown result, the launcher's stop file) is never restarted,
//    and TradeDesk.cmd stop during the restart wait cancels the restart; a hub that never became ready is not restarted;
//  * logs the exit code/signal, the hub's last heap/RSS figures and the crash report; passes the restart notice;
//  * rotates the logs to timestamped files (never truncated) and keeps the 20 newest / 14 days, whichever is fewer.
// Fake hubs (an EventEmitter per start) drive the logic; the last tests run real Node processes: a crash and a V8 fatal
// error with the hub's report flags, and the real hub killed from outside and restarted with its Diagnostics notice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile, readFile, readdir, utimes, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import { Supervisor, rotateLogs, pruneFiles, hubNodeArgs, restartDelay, describeExit, findReport, summarizeReport, HUB_HEAP_MB, STOP_FILE, STATE_FILE } from '../scripts/desk/supervisor.mjs';
import { readRestartNotice, restartNoticeText, startupLine } from '../server/desk/supervised.mjs';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
{ const { doc, win } = installFakeDom(); win.performance = globalThis.performance; doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {}; }
const { serverRows } = await import('../src/desk/panels/misc-panels.ts');

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MB = 1048576, DAY = 86400e3;
const T0 = Date.UTC(2026, 9, 22, 7, 0, 0);

/** A supervisor over fake hubs and a hand-driven clock and timer queue. */
async function rig({ perHour, delays } = {}) {
  const deskDir = await mkdtemp(join(tmpdir(), 'td-sup-'));
  const lines = [], hubs = [], timers = [];
  let now = T0, pid = 1000;
  const s = new Supervisor({
    repo, deskDir, node: 'node', env: { TRADEDESK_CRASH_TEST: 'oom', KEEP: '1' }, perHour, delays, pollMs: 1e9,
    now: () => now, log: l => lines.push(l),
    setTimer: (fn, ms) => { const t = { fn, ms, at: now + ms }; timers.push(t); return t; }, clearTimer: t => { if (t) t.cancelled = true; },
    spawn: (cmd, args, opts) => { const h = Object.assign(new EventEmitter(), { pid: ++pid, cmd, args, opts, kill() {} }); hubs.push(h); return h; },
  });
  const api = {
    s, deskDir, lines, hubs, timers,
    get now() { return now; }, advance: ms => { now += ms; },
    hub: () => hubs.at(-1),
    ready: (h = api.hub()) => h.emit('message', { t: 'ready', pid: h.pid }),
    metrics: (fields, h = api.hub()) => h.emit('message', { t: 'metrics', atMs: now, ...fields }),
    exit: (code = 1, signal = null, h = api.hub()) => h.emit('exit', code, signal),
    /** Run the pending restart timer (after its delay), returning the delay. */
    fire: () => { const t = timers.filter(x => !x.cancelled && !x.done).at(-1); assert.ok(t, 'a restart is pending'); t.done = true; now = Math.max(now, t.at); t.fn(); return t.ms; },
    pending: () => timers.filter(x => !x.cancelled && !x.done).length,
    state: async () => JSON.parse(await readFile(join(deskDir, STATE_FILE), 'utf8')),
    done: async () => { await rm(deskDir, { recursive: true, force: true }); },
  };
  return api;
}
const settled = (p, ms = 20) => Promise.race([p.then(v => ({ v })), new Promise(r => setTimeout(() => r(null), ms))]);

test('unexpected exits restart after 5 s, 15 s, 60 s, 60 s, 60 s; the sixth within an hour stops the restarts and says so', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready();
    assert.deepEqual(r.hub().args, ['--max-old-space-size=' + HUB_HEAP_MB, '--report-on-fatalerror', '--report-uncaught-exception', '--report-directory=' + join(r.deskDir, 'crash'), join('server', 'hub.mjs')]);
    assert.equal(r.hub().opts.env.TRADEDESK_CRASH_TEST, 'oom', 'the crash test reaches the first hub');
    assert.deepEqual(r.hub().opts.stdio.slice(0, 1).concat(r.hub().opts.stdio.slice(3)), ['ignore', 'ipc']);
    const delays = [];
    for (let i = 1; i <= 5; i++) {
      r.advance(60e3); r.metrics({ heapUsed: 1500 * MB, rss: 2600 * MB, postGcHeap: 1450 * MB, peakRss: 2700 * MB });
      r.exit(3221226505, null);
      assert.equal(r.s.state, 'restarting');
      delays.push(r.fire());
      assert.equal(r.hubs.length, i + 1, 'restarted');
      const notice = JSON.parse(r.hub().opts.env.TRADEDESK_RESTART_NOTICE);
      assert.equal(notice.restarts, i); assert.equal(notice.code, 3221226505); assert.equal(notice.report, null);
      assert.equal(r.hub().opts.env.TRADEDESK_CRASH_TEST, undefined, 'a restarted hub never re-runs the crash test');
      assert.equal(r.hub().opts.env.KEEP, '1');
      r.ready();
    }
    assert.deepEqual(delays, [5000, 15000, 60000, 60000, 60000]);
    const exitLine = r.lines.find(l => l.includes('EXITED UNEXPECTEDLY'));
    assert.match(exitLine, /^\[supervisor\] hub pid 1001 EXITED UNEXPECTEDLY at \d\d:\d\d:\d\d: exit code 3221226505 \(0xC0000409 fast fail \(Node abort \/ fatal error\)\) after 60 s; last hub figures \(\d\d:\d\d:\d\d\): heap 1,500 MB, RSS 2,600 MB, post-GC heap 1,450 MB, peak RSS 2,700 MB; crash report: none written$/);
    r.advance(60e3); r.exit(1);
    assert.equal(r.pending(), 0, 'no sixth restart');
    assert.equal(await r.s.done, 'gave-up');
    assert.match(r.lines.at(-1), /^\[supervisor\] NOT restarting: 6 unexpected exits within an hour \(at most 5 restarts an hour\)\. Start the desk again with TradeDesk\.cmd/);
    const st = await r.state();
    assert.equal(st.state, 'gave-up'); assert.equal(st.restarts.length, 6); assert.equal(st.restarts.filter(x => x.restarted).length, 5);
  } finally { await r.done(); }
});

test('exits more than an hour old no longer count: the next restart waits 5 s again', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready();
    for (let i = 0; i < 5; i++) { r.advance(1000); r.exit(1); r.fire(); r.ready(); }
    r.advance(3600e3 + 1);
    r.exit(1);
    assert.equal(r.s.state, 'restarting');
    assert.equal(r.fire(), 5000);
    assert.equal(r.hubs.length, 7);
    assert.equal(restartDelay(1), 5000); assert.equal(restartDelay(2), 15000); assert.equal(restartDelay(9), 60000);
  } finally { await r.done(); }
});

test('a requested stop is never restarted: the hub said stopping, wrote its shutdown result, or the launcher wrote its stop file', async () => {
  for (const how of ['message', 'result', 'file', 'signal']) {
    const r = await rig();
    try {
      r.s.start(); r.ready(); r.advance(5000);
      if (how === 'message') r.hub().emit('message', { t: 'stopping', id: 'abc-12345' });
      if (how === 'result') await writeFile(join(r.deskDir, 'shutdown-result.json'), JSON.stringify({ version: 1, requestId: 'x', pid: r.hub().pid, state: 'stopping' }));
      if (how === 'file') await writeFile(join(r.deskDir, STOP_FILE), 'req');
      if (how === 'signal') r.s.signalled = true;
      r.exit(how === 'message' ? 0 : 1);
      assert.equal(r.pending(), 0, how + ': no restart');
      assert.equal(await r.s.done, 'stopped', how);
      assert.match(r.lines.at(-1), /stopped on request .*; not restarted$/);
    } finally { await r.done(); }
  }
  // A shutdown result of an EARLIER hub (another pid) and a stop file older than this hub do not count.
  const r = await rig();
  try {
    await writeFile(join(r.deskDir, STOP_FILE), 'old'); // removed at start (an earlier stop)
    r.s.start(); r.ready();
    await writeFile(join(r.deskDir, 'shutdown-result.json'), JSON.stringify({ pid: 4 }));
    r.exit(1);
    assert.equal(r.s.state, 'restarting');
  } finally { await r.done(); }
});

test('TradeDesk.cmd stop during the restart wait cancels the restart; a hub that never became ready is not restarted', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready(); r.advance(1000); r.exit(1);
    await writeFile(join(r.deskDir, STOP_FILE), 'stop during the wait');
    r.fire();
    assert.equal(r.hubs.length, 1, 'no new hub');
    assert.equal(await r.s.done, 'stopped');
    assert.equal(r.lines.at(-1), '[supervisor] restart cancelled: TradeDesk.cmd stop');
  } finally { await r.done(); }
  const f = await rig();
  try {
    f.s.start(); f.exit(1); // before its first 'ready' (a start failure: the launcher shows server.err.log)
    assert.equal(f.pending(), 0);
    assert.equal(await f.s.done, 'failed-to-start');
    assert.match(f.lines.at(-1), /exited before it was ready on its first start \(exit code 1 .*\); not restarted: see server\.err\.log$/);
  } finally { await f.done(); }
  // A restarted hub that dies before it is ready is an unexpected exit like any other (the hourly limit bounds it).
  const g = await rig();
  try {
    g.s.start(); g.ready(); g.exit(1); g.fire(); g.exit(1);
    assert.equal(g.s.state, 'restarting'); assert.equal(g.fire(), 15000);
    assert.equal(await settled(g.s.done), null, 'still supervising');
  } finally { await g.done(); }
});

test('logs are rotated to timestamped files before every hub start, never truncated; the 20 newest within 14 days are kept', async () => {
  const r = await rig();
  try {
    await writeFile(join(r.deskDir, 'server.log'), 'run 1 out\n'); await writeFile(join(r.deskDir, 'server.err.log'), 'run 1 err\n');
    r.s.start(); r.ready();
    let names = (await readdir(r.deskDir)).sort();
    const s1 = names.find(n => /^server\.\d{8}-\d{6}\.log$/.test(n)), e1 = names.find(n => /^server\.err\.\d{8}-\d{6}\.log$/.test(n));
    assert.equal(await readFile(join(r.deskDir, s1), 'utf8'), 'run 1 out\n');
    assert.equal(await readFile(join(r.deskDir, e1), 'utf8'), 'run 1 err\n');
    assert.equal(s1.slice(7, 22), e1.slice(11, 26), 'the pair shares one stamp');
    // The restart after an unexpected exit rotates the crashed hub's logs too (the evidence the finding lost).
    await writeFile(join(r.deskDir, 'server.err.log'), 'FATAL ERROR: heap out of memory\n');
    r.exit(134); r.fire();
    names = await readdir(r.deskDir);
    const errs = names.filter(n => /^server\.err\.\d{8}-\d{6}(-\d+)?\.log$/.test(n));
    assert.equal(errs.length, 2);
    const texts = await Promise.all(errs.map(n => readFile(join(r.deskDir, n), 'utf8')));
    assert.ok(texts.includes('FATAL ERROR: heap out of memory\n'));
    assert.ok(r.lines.some(l => l.startsWith('[supervisor] logs kept: ')));
  } finally { await r.done(); }
  // Retention: 25 rotated files, 3 of them older than 14 days → the 20 newest are kept, minus those older than 14 days.
  const dir = await mkdtemp(join(tmpdir(), 'td-rot-'));
  try {
    const now = T0;
    for (let i = 0; i < 25; i++) { const p = join(dir, 'server.202610' + String(i + 1).padStart(2, '0') + '-000000.log'); await writeFile(p, 'x'); const age = i < 3 ? 20 * DAY : (25 - i) * 3600e3; await utimes(p, (now - age) / 1000, (now - age) / 1000); }
    await writeFile(join(dir, 'server.log'), 'current'); await writeFile(join(dir, 'other.txt'), 'kept');
    const out = rotateLogs(dir, ['server.log'], { now });
    const left = (await readdir(dir)).filter(n => n.startsWith('server.'));
    assert.equal(left.length, 20, 'the 20 newest (the current one rotated included)');
    assert.equal(out.removed.length, 6);
    assert.ok((await readdir(dir)).includes('other.txt'));
    // 14 days is the tighter limit when fewer than 20 are recent.
    // 14 days is the tighter limit when the files are older: 12 h later, the 7 kept files 13-19 h old pass 14 days.
    const removed = pruneFiles(dir, /^server\..*\.log$/, { now: now + 14 * DAY - 12 * 3600e3 });
    assert.equal(removed.length, 7);
  } finally { await rm(dir, { recursive: true, force: true }); }
  // An empty log is not rotated (no empty evidence files).
  const e = await mkdtemp(join(tmpdir(), 'td-rot-'));
  try { await writeFile(join(e, 'server.log'), ''); assert.deepEqual(rotateLogs(e, ['server.log']).rotated, []); } finally { await rm(e, { recursive: true, force: true }); }
});

test('restart notice: one line for the desk, read from the supervisor; Diagnostics shows it; startup line states the heap limit', () => {
  const at = new Date(2026, 9, 22, 2, 5, 37).getTime();
  const n = readRestartNotice({ TRADEDESK_RESTART_NOTICE: JSON.stringify({ exitedAtMs: at, code: 1, signal: null, report: 'runtime/desk/crash/report.20261022.020537.4242.0.001.json', restarts: 1 }) });
  assert.equal(n.text, 'restarted after an unexpected exit at 02:05 (report: runtime/desk/crash/report.20261022.020537.4242.0.001.json)');
  assert.equal(restartNoticeText({ exitedAtMs: at, report: null }), 'restarted after an unexpected exit at 02:05 (report: none written)');
  assert.equal(readRestartNotice({}), null); assert.equal(readRestartNotice({ TRADEDESK_RESTART_NOTICE: '{bad' }), null); assert.equal(readRestartNotice({ TRADEDESK_RESTART_NOTICE: '{"report":3}' }), null);
  const rows = serverRows({ process: { pid: 4243, uptimeS: 60, node: 'v22' }, memory: {}, eventLoop: {}, sources: {}, logs: {}, supervision: { supervised: true, restart: n } });
  const row = rows.filter(r => r.label === 'Restart');
  assert.deepEqual(row, [{ section: 'Server', label: 'Restart', value: n.text, level: 'warn' }]);
  assert.equal(serverRows({ process: {}, memory: {}, eventLoop: {}, sources: {}, logs: {}, supervision: { supervised: true, restart: null } }).some(r => r.label === 'Restart'), false);
  assert.equal(startupLine({ execArgv: ['--max-old-space-size=2560', '--report-on-fatalerror'], heapLimit: 2608 * MB, total: 32 * 1024 ** 3, supervised: true, version: 'v22.16.0' }),
    '[hub] Node v22.16.0; V8 heap limit 2,608 MB (--max-old-space-size=2560); PC memory 32.0 GB; supervised by the launcher (automatic restart after an unexpected exit); crash reports on');
  assert.match(startupLine({ execArgv: [], heapLimit: 4144 * MB, total: 16 * 1024 ** 3, supervised: false, version: 'v22' }), /Node default: no --max-old-space-size\); PC memory 16\.0 GB; not supervised \(no automatic restart\)$/);
  assert.equal(describeExit(1, null), 'exit code 1 (uncaught exception, or ended from outside (Task Manager / taskkill /F))');
  assert.equal(describeExit(null, 'SIGKILL'), 'signal SIGKILL');
});

/** Run the real supervisor over a tiny hub script (real Node, real report flags); resolve with its log once `until` matches. */
async function realRun(hubSource, { heapMb, until, timeoutMs = 30000 }) {
  const deskDir = await mkdtemp(join(tmpdir(), 'td-sup-real-'));
  const script = join(deskDir, 'fake-hub.mjs'); await writeFile(script, hubSource);
  const lines = [];
  const s = new Supervisor({ repo, deskDir, hubScript: script, heapMb, delays: [50, 50, 50], perHour: 1, log: l => lines.push(l), env: { ...process.env, TRADEDESK_RESTART_NOTICE: '' } });
  s.start();
  const deadline = Date.now() + timeoutMs;
  while (!lines.some(l => until.test(l)) && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  s.signal('SIGTERM'); await settled(s.done, 3000);
  return { deskDir, lines };
}
test('real Node: an uncaught exception and a V8 fatal error (heap limit) each write a crash report the log names', async () => {
  const ready = "process.send({t:'ready',pid:process.pid});process.send({t:'metrics',atMs:Date.now(),heapUsed:"+(7*MB)+",rss:"+(40*MB)+",postGcHeap:null,peakRss:0});";
  for (const [label, src, heapMb, trigger] of [
    ['uncaught', ready + "setTimeout(()=>{throw Error('fake hub crash')},100);", 2560, 'Exception'],
    ['fatal', ready + "setTimeout(()=>{const k=[];const g=()=>{for(let i=0;i<20;i++)k.push(new Array(1e5).fill(Math.random()));setImmediate(g)};g()},100);", 48, 'OOMError'],
  ]) {
    const { deskDir, lines } = await realRun(src, { heapMb, until: /restarting the hub|NOT restarting/ });
    try {
      const exit = lines.find(l => l.includes('EXITED UNEXPECTEDLY'));
      assert.ok(exit, label + ': ' + lines.join('\n'));
      const m = exit.match(/crash report: (\S+report\.[^ ]+\.json) \((\w+): /);
      assert.ok(m, label + ' names its report: ' + exit);
      assert.equal(m[2], trigger);
      assert.match(exit, /last hub figures \(\d\d:\d\d:\d\d\): heap 7 MB, RSS 40 MB, post-GC heap n\/a;/);
      const reports = await readdir(join(deskDir, 'crash'));
      assert.equal(reports.length, 1);
      const sum = summarizeReport(join(deskDir, 'crash', reports[0]));
      assert.equal(sum.trigger, trigger);
      if (label === 'fatal') assert.match(sum.event, /heap out of memory/i);
      assert.equal(findReport(join(deskDir, 'crash'), 999999), null);
      const err = await readFile(join(deskDir, 'server.err.log'), 'utf8').catch(() => '');
      const rotated = (await readdir(deskDir)).filter(n => /^server\.err\.\d{8}/.test(n));
      const all = err + (await Promise.all(rotated.map(n => readFile(join(deskDir, n), 'utf8')))).join('');
      assert.match(all, label === 'fatal' ? /heap out of memory/i : /fake hub crash/, label + ': the stderr evidence is kept');
    } finally { await rm(deskDir, { recursive: true, force: true }); }
  }
});

const get = (port, path) => new Promise((yes, no) => { const q = request({ host: '127.0.0.1', port, path, headers: { host: '127.0.0.1:' + port } }, res => { let b = ''; res.on('data', c => b += c); res.on('end', () => { try { yes(JSON.parse(b)); } catch (e) { no(e); } }); }); q.on('error', no); q.end(); });
test('real hub: killed from outside, it comes back by itself with the Diagnostics notice; a signal stop is not restarted', { timeout: 90000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-sup-hub-')), deskRuntime = join(root, 'rt'), deskDir = join(deskRuntime, 'desk');
  await mkdir(deskDir, { recursive: true });
  const port = 20000 + Math.floor(Math.random() * 19999), lines = [];
  let hubPid = null;
  const s = new Supervisor({ repo, deskDir, delays: [100, 100, 100], log: l => lines.push(l), env: { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: deskRuntime, TRADEDESK_DESK_AUTOCONNECT: '0', TRADEDESK_RESTART_NOTICE: '', TRADEDESK_CRASH_TEST: '' } });
  const waitFor = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { try { const v = await fn(); if (v) return v; } catch { /* not up */ } if (Date.now() > end) throw Error('timed out; log:\n' + lines.join('\n')); await new Promise(r => setTimeout(r, 200)); } };
  try {
    s.start();
    const first = await waitFor(async () => { const o = await get(port, '/api/desk/observability'); return o.supervision ? o : null; });
    assert.deepEqual(first.supervision, { supervised: true, restart: null });
    const pid1 = first.process.pid;
    await waitFor(() => s.everReady);
    process.kill(pid1, 'SIGKILL');
    const second = await waitFor(async () => { const o = await get(port, '/api/desk/observability'); return o.process.pid !== pid1 ? o : null; });
    hubPid = second.process.pid;
    assert.match(second.supervision.restart.text, /^restarted after an unexpected exit at \d\d:\d\d \(report: none written\)$/);
    assert.ok(serverRows(second).some(r => r.label === 'Restart' && r.value === second.supervision.restart.text));
    // On Windows, process.kill(pid, 'SIGKILL') is TerminateProcess: Node reports exit code 1 and no signal, which the
    // supervisor describes as "ended from outside". On Linux the exit carries the signal.
    const killedFromOutside = process.platform === 'win32' ? /exit code 1 \(uncaught exception, or ended from outside/ : /signal SIGKILL/;
    assert.ok(lines.some(l => l.includes('hub pid ' + pid1 + ' EXITED UNEXPECTEDLY') && killedFromOutside.test(l)), lines.join('\n'));
    const log = await readFile(join(deskDir, 'server.log'), 'utf8');
    assert.match(log, /\[hub\] Node v\d+.*V8 heap limit [\d,]+ MB \(--max-old-space-size=2560\).*supervised by the launcher/);
    assert.match(log, /\[hub\] restarted after an unexpected exit at \d\d:\d\d \(report: none written\); restart 1 this hour/);
    const rotated = (await readdir(deskDir)).filter(n => /^server\.\d{8}-\d{6}\.log$/.test(n));
    assert.equal(rotated.length, 1, 'the killed hub\'s server.log was kept');
    assert.match(await readFile(join(deskDir, rotated[0]), 'utf8'), new RegExp('PID ' + pid1 + '; desk ready'));
    s.signal('SIGTERM'); // Linux: the hub stops gracefully (its 'stopping' message): not restarted
    assert.equal(await s.done, 'stopped');
    if (process.platform !== 'win32') assert.ok(lines.some(l => /hub pid \d+ stopped on request/.test(l)), lines.join('\n'));
    else { // Windows: a kill would not be graceful, so the supervisor finishes and leaves the hub running, unsupervised (Supervisor.signal)
      assert.ok(lines.some(l => /supervisor received SIGTERM; no further restarts/.test(l)), lines.join('\n'));
      assert.ok(!lines.some(l => l.includes('hub pid ' + hubPid) && /EXITED UNEXPECTEDLY|stopped on request/.test(l)), lines.join('\n'));
      assert.ok((await get(port, '/api/desk/observability')).process.pid === hubPid, 'the hub is still running after the supervisor finished');
    }
    const st = JSON.parse(await readFile(join(deskDir, STATE_FILE), 'utf8'));
    assert.equal(st.state, 'stopped'); assert.equal(st.restarts.length, 1);
  } finally {
    s.signal('SIGTERM');
    // Windows: the supervisor leaves its hub running, whatever stage the test failed at; s.child is still set after signal().
    const leftover = process.platform === 'win32' ? (s.child?.pid ?? hubPid) : null;
    if (leftover) try { process.kill(leftover, 'SIGKILL'); } catch { /* already gone */ }
    await rm(root, { recursive: true, force: true, maxRetries: 5 }); // the dying hub may still hold its log files for a moment
  }
});

test('an older supervisor finishing its stop never overwrites a newer supervisor\'s state (status said "stopped" for a supervised desk)', async () => {
  const r = await rig();
  try {
    r.s.start(); r.ready();
    // TradeDesk.cmd started again: a newer supervisor (another process) has written its state.
    const newer = { version: 1, supervisorPid: process.pid + 1, startedAt: r.s.startedAt + 3000, state: 'running', hubPid: 4242 };
    await writeFile(join(r.deskDir, STATE_FILE), JSON.stringify(newer));
    r.hub().emit('message', { t: 'stopping', id: 'abc-12345' }); r.exit(0);
    assert.equal(await r.s.done, 'stopped');
    assert.deepEqual(await r.state(), newer, 'the newer supervisor\'s state stands');
  } finally { await r.done(); }
  // Its own (or an older) state file is still written as before.
  const q = await rig();
  try {
    q.s.start(); q.ready();
    await writeFile(join(q.deskDir, STATE_FILE), JSON.stringify({ supervisorPid: process.pid + 1, startedAt: q.s.startedAt - 1000, state: 'stopped' }));
    q.hub().emit('message', { t: 'stopping', id: 'abc-12345' }); q.exit(0); await q.s.done;
    assert.equal((await q.state()).state, 'stopped'); assert.equal((await q.state()).supervisorPid, process.pid);
  } finally { await q.done(); }
});
