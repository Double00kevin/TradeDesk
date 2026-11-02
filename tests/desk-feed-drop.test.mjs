// October 21 live Rithmic feed drop (STATUS oct21-rithmic-drop; docs/LIVE_PROTOCOL.md#bridge-supervision):
// - a bridge exit after "server-heartbeat-lost" is a lost connection: restarted with the back-off while wanted;
//   an operator stop stays stopped;
// - stop causes are named in words with the exit code (chip, connection dialog, server.log);
// - event-loop stalls over 2 s are logged with what was running;
// - replay checkpoint writes give the event loop turns between their steps (measured).
// Offline only: fake bridge children (EventEmitter), synthetic recordings in temp folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serialize } from 'node:v8';
import { gzipSync } from 'node:zlib';
import { BridgeProcess } from '../server/desk/bridge.mjs';
import { DeskService, sourceStopLine } from '../server/desk/service.mjs';
import { StallWatch } from '../server/desk/stall-watch.mjs';
import { toPortable } from '../server/desk/checkpoint.mjs';
import { sourceStatusText, sourceChipText, stopCauseText } from '../src/core/source-status.mjs';
import { recordSyntheticDay, stallProbe } from './helpers/synthetic-day.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
/** A fake bridge child like Worker.cs: on stop it reports operator-stop and exits 0; `end(reason, code)` reports a stop and exits. */
function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stdin = new EventEmitter(); c.hb = 0;
  c.say = line => c.stdout.emit('data', JSON.stringify(line) + '\n');
  c.end = (reason, code) => { if (reason) c.say(['S', 'stopped', reason, 'cleanup-returned']); c.emit('exit', code); c.emit('close', code); };
  c.stdin.write = text => { const m = JSON.parse(text); if (m.op === 'hb') c.hb++; if (m.op === 'stop') queueMicrotask(() => c.end('operator-stop', 0)); return true; };
  c.kill = () => c.end(null, null);
  return c;
}
async function bridgeFixture(restartDelays = [20, 40]) {
  const dir = await mkdtemp(join(tmpdir(), 'td-feed-drop-')), configPath = join(dir, 'c.config');
  await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [], lines = [];
  const bridge = new BridgeProcess({ exe: 'unused.exe', configPath, ready: async () => true, allowNonWindows: true, restartDelays, launch: () => { const c = fakeChild(); children.push(c); return c; } });
  bridge.onLine(l => { if (l[0] === 'S') lines.push(l); });
  return { bridge, children, lines, cleanup: () => rm(dir, { recursive: true, force: true }) };
}
const until = async (fn, ms = 1000) => { for (let t = 0; t < ms && !fn(); t += 5) await wait(5); return fn(); };

test('hub heartbeat lost (exit 0 after S stopped server-heartbeat-lost) restarts the bridge with the back-off while wanted', async () => {
  const f = await bridgeFixture([20, 40]);
  try {
    await f.bridge.start(); f.children[0].say(['S', 'connected', 'login-complete', 'direct-feed']);
    f.children[0].end('server-heartbeat-lost', 0);
    // Hand-worked: first restart uses the first delay (20 ms) and names the cause; the supervisor's status carries exit 0.
    assert.deepEqual(f.lines.at(-1), ['S', 'reconnecting', 'server-heartbeat-lost', 'restart in 0.02s', null, null, 0]);
    assert.equal(f.bridge.wanted, true); assert.equal(f.bridge.state, 'reconnecting');
    assert.ok(await until(() => f.children.length === 2), 'a second bridge process was launched');
    assert.equal(f.bridge.epoch, 2);
    // Lost again before it logged in: the next delay (40 ms) is used.
    f.children[1].end('server-heartbeat-lost', 0);
    assert.equal(f.lines.at(-1)[3], 'restart in 0.04s');
    assert.ok(await until(() => f.children.length === 3));
    // Logged in again: the back-off starts over.
    f.children[2].say(['S', 'connected', 'login-complete', 'direct-feed']); assert.equal(f.bridge.restarts, 0);
    f.children[2].end('server-heartbeat-lost', 0);
    assert.equal(f.lines.at(-1)[3], 'restart in 0.02s');
    assert.ok(await until(() => f.children.length === 4));
  } finally { await f.bridge.stop(); await f.cleanup(); }
});

test('an operator stop stays stopped; other exits keep their cause and do not restart unless retryable', async () => {
  const f = await bridgeFixture([10]);
  try {
    await f.bridge.start(); f.children[0].say(['S', 'connected', 'login-complete', 'direct-feed']);
    const outcome = await f.bridge.stop(2000);
    assert.equal(outcome.logout, 'returned');
    await wait(40);
    assert.equal(f.children.length, 1, 'no restart after an operator stop');
    assert.deepEqual([f.bridge.state, f.bridge.reason, f.bridge.wanted], ['stopped', 'operator-stop', false]);
    assert.deepEqual(f.lines.at(-1), ['S', 'stopped', 'operator-stop', null, null, null, 0]);
    // Disconnect while the bridge is already leaving for a lost heartbeat: the operator wanted it stopped, so it stays stopped.
    await f.bridge.start(); const c = f.children[1]; c.stdin.write = () => true; // this child only exits when told below
    const stopping = f.bridge.stop(2000); c.end('server-heartbeat-lost', 0); await stopping; await wait(40);
    assert.equal(f.children.length, 2); assert.equal(f.bridge.state, 'stopped'); assert.equal(f.bridge.reason, 'server-heartbeat-lost');
    // Login rejected (exit 5): an error, named, not restarted.
    await f.bridge.start(); f.children[2].end('login-rejected', 5); await wait(40);
    assert.equal(f.children.length, 3); assert.deepEqual(f.lines.at(-1), ['S', 'error', 'login-rejected', null, null, null, 5]);
    // Exit 0 with no stop report: stays stopped, the exit code's own reason.
    await f.bridge.start(); f.children[3].end(null, 0); await wait(40);
    assert.equal(f.children.length, 4); assert.deepEqual(f.lines.at(-1), ['S', 'stopped', 'stopped', null, null, null, 0]);
    // Exit 10 after the bridge's own stop report: restarted, with that reason (was: "disconnected").
    await f.bridge.start(); f.children[4].end('market-data-unrecovered', 10);
    assert.deepEqual(f.lines.at(-1), ['S', 'reconnecting', 'market-data-unrecovered', 'restart in 0.01s', null, null, 10]);
    assert.ok(await until(() => f.children.length === 6));
  } finally { await f.bridge.stop(); await f.cleanup(); }
});

test('stop causes in words: chip, connection dialog line and server.log line', () => {
  const lost = { state: 'reconnecting', reason: 'server-heartbeat-lost', detail: 'restart in 5s', message: null, code: null, exit: 0 };
  assert.equal(sourceChipText(lost), 'reconnecting — hub heartbeat lost — restarting');
  assert.equal(sourceStatusText(lost), 'reconnecting — hub heartbeat lost — restarting (restart in 5s; exit code 0)');
  assert.equal(sourceStopLine('rithmic', lost), '[desk] rithmic reconnecting — hub heartbeat lost — restarting (reason server-heartbeat-lost, exit code 0, restart in 5s)');
  const op = { state: 'stopped', reason: 'operator-stop', detail: null, exit: 0 };
  assert.equal(sourceChipText(op), 'stopped — operator stop');
  assert.equal(sourceStatusText(op), 'stopped — operator stop (Disconnect Rithmic, a Schwab or Alpaca toggle switched off, or desk stop) (exit code 0)');
  assert.equal(sourceStatusText({ state: 'error', reason: 'login-rejected', detail: null, exit: 5 }), 'error — login rejected (exit code 5)');
  assert.equal(sourceStatusText({ state: 'stopped', reason: 'stopped', detail: null, exit: 0 }), 'stopped — bridge exited without a reason (exit code 0)');
  assert.equal(sourceStatusText({ state: 'error', reason: 'exit-null', detail: null, exit: null }), 'error — bridge exited with code null (no exit code)');
  assert.equal(sourceStatusText({ state: 'unavailable', reason: 'bridge-not-built', detail: null }), 'unavailable — bridge not built');
  assert.equal(stopCauseText('some-new-reason'), 'some-new-reason', 'an unknown reason is shown as received');
  // Unchanged: states that are not stops keep their reason id; the bridge's own market-data reconnect is not a restart.
  assert.equal(sourceStatusText({ state: 'reconnecting', reason: 'disconnect', detail: 'market-data' }), 'reconnecting — disconnect (market-data)');
  assert.equal(sourceChipText({ state: 'reconnecting', reason: 'disconnect', detail: 'market-data' }), 'reconnecting');
  assert.equal(sourceChipText({ state: 'connected', reason: 'login-complete', detail: 'direct-feed' }), 'connected');
  assert.equal(sourceChipText({ state: 'stopped', reason: 'not-started', detail: null }), 'stopped');
  assert.notEqual(sourceStatusText({ state: 'stopped', reason: 'stopped', detail: null, exit: 0 }), 'stopped — stopped');
});

test('desk: a heartbeat-lost exit is logged with cause and exit code, the source restarts and its markets subscribe again', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-feed-drop-desk-')), configPath = join(runtime, 'c.config');
  await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [], logged = [], log = console.log;
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: { ready: async () => true, allowNonWindows: true, restartDelays: [10],
    launch: () => { const c = fakeChild(), base = c.stdin.write; c.subs = []; c.stdin.write = t => { const m = JSON.parse(t); if (m.op === 'sub') { c.subs.push(m.sym); queueMicrotask(() => c.say(['ACK', m.id, 'sub', true, ''])); } if (m.op === 'trades') queueMicrotask(() => c.say(['HTE', m.id, m.ex + ':' + m.sym, 0])); return base(t); }; children.push(c); return c; } } });
  console.log = (...a) => { logged.push(a.join(' ')); };
  try {
    await desk.connect('rithmic'); children[0].say(['S', 'connected', 'login-complete', 'direct-feed']); await wait(10);
    await desk.addInstrument('rithmic|CME:ESZ6'); await wait(10);
    assert.deepEqual(children[0].subs, ['ESZ6']);
    children[0].end('server-heartbeat-lost', 0); await wait(5);
    assert.deepEqual(desk.sourceStatus.rithmic.exit, 0);
    assert.equal(sourceChipText(desk.sourceStatus.rithmic), 'reconnecting — hub heartbeat lost — restarting');
    assert.ok(logged.includes('[desk] rithmic stopped — hub heartbeat lost (reason server-heartbeat-lost, cleanup-returned)'), logged.join('\n'));
    assert.ok(logged.includes('[desk] rithmic reconnecting — hub heartbeat lost — restarting (reason server-heartbeat-lost, exit code 0, restart in 0.01s)'), logged.join('\n'));
    assert.ok(await until(() => children.length === 2));
    children[1].say(['S', 'connected', 'login-complete', 'direct-feed']); await wait(10);
    assert.deepEqual(children[1].subs, ['ESZ6'], 'the restarted bridge gets the instrument back');
    assert.equal(desk.sourceStatus.rithmic.exit, undefined, 'a later status carries no stale exit code');
    assert.equal(sourceChipText(desk.sourceStatus.rithmic), 'connected');
    await desk.disconnect('rithmic'); await wait(20);
    assert.equal(children.length, 2, 'Disconnect stays stopped');
    assert.equal(sourceChipText(desk.sourceStatus.rithmic), 'stopped — operator stop');
    assert.ok(logged.includes('[desk] rithmic stopped — operator stop (Disconnect Rithmic, a Schwab or Alpaca toggle switched off, or desk stop) (reason operator-stop, exit code 0)'), logged.join('\n'));
  } finally { console.log = log; await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('stall watch: a timer turn more than 2 s late is logged with what was running (hand-worked clock)', () => {
  let now = 1000; const lines = [];
  const w = new StallWatch({ now: () => now, log: l => lines.push(l), heap: () => 1234 * 1048576 });
  const endOld = w.begin('replay-1 open'); now += 100; endOld(); // ended before the stall below
  now = 1250; assert.equal(w.check(), null); // on time
  const endSeek = w.begin('replay-2 seek'), endMerge = w.begin('rithmic history merge CME:ESZ6');
  now += 1000; endMerge(); // ends inside the next turn's wait
  now += 749; assert.equal(w.check(), null); // 1,499 ms late (due at 1,500, came at 2,999): under 2 s
  now += 250 + 2431; endSeek(); // still running when the late turn comes: 2,431 ms late
  assert.deepEqual(w.check(), { ms: 2431, running: ['replay-2 seek'] });
  assert.deepEqual(lines, ['[desk] event loop stalled 2,431 ms (running: replay-2 seek) heap 1,234 MB']);
  const endMerge2 = w.begin('rithmic history merge CME:NQZ6'); now += 2600; endMerge2(); now += 250;
  assert.deepEqual(w.check(), { ms: 2600, running: ['rithmic history merge CME:NQZ6'] });
  now += 250 + 3000; assert.deepEqual(w.check().running, [], 'nothing known');
  assert.equal(lines.at(-1), '[desk] event loop stalled 3,000 ms (running: not known) heap 1,234 MB');
});

test('stall watch on the real event loop: a blocked loop is reported once, naming the blocking activity', async () => {
  const lines = [], w = new StallWatch({ thresholdMs: 150, everyMs: 20, log: l => lines.push(l) }).start();
  try {
    await wait(60);
    await w.track('replay-9 checkpoint write', () => { const t = performance.now(); while (performance.now() - t < 400) { /* blocks the loop */ } });
    await wait(60);
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0], /^\[desk\] event loop stalled \d{1,3}(,\d{3})* ms \(running: replay-9 checkpoint write\) heap [\d,]+ MB$/);
    assert.ok(w.stalls[0].ms >= 300 && w.stalls[0].ms < 1000, String(w.stalls[0].ms));
  } finally { w.stop(); }
});

const DAY = '2026-10-12', FROM = Date.parse(DAY + 'T00:00:00Z') * 1000, KEY = 'CME:ESZ6';
test('replay work on a synthetic day: activities are named for the stall log, checkpoint writes yield, and no stall reaches 1 s', { timeout: 180_000 }, async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-feed-drop-replay-'));
  try {
    // ~400 k lines in three busy hours (13:00–16:00Z) with a desk restart and its trade back-fill at 14:00Z; the replay
    // is opened for the whole day like the October 21 one (fewer 5-minute checkpoints than a full day keeps the test short).
    await recordSyntheticDay(join(runtime, 'live-store'), { key: KEY, fromUs: FROM + 13 * 3600e6, spanUs: 3 * 3600e6, lines: 360_000, restarts: [FROM + 14 * 3600e6], flushEvery: 50_000 });
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); desk.durableDelayMs = 5;
    const labels = []; const begin = desk.stallWatch.begin.bind(desk.stallWatch); desk.stallWatch.begin = l => { labels.push(l); return begin(l); };
    const probe = stallProbe({ reportMs: 1000 });
    let o, r;
    try {
      o = await desk.stallWatch.track('replay open', () => desk.openReplay({ day: DAY, source: 'rithmic', key: KEY })); r = desk.replays.get(o.group);
      await desk.controlReplay({ id: o.id, action: 'seek', value: FROM + 15.5 * 3600e6 }); await r.keyframeWrite;
      await desk.controlReplay({ id: o.id, action: 'pause' }); await wait(20); await r.durableWrite;
      await desk.controlReplay({ id: o.id, action: 'seek', value: FROM + 13.5 * 3600e6 });
      await desk.controlReplay({ id: o.id, action: 'seek', value: FROM + 23.9 * 3600e6 }); await r.keyframeWrite;
    } finally { probe.stop(); }
    for (const l of ['replay open', o.group + ' seek', o.group + ' pause', o.group + ' checkpoint capture', o.group + ' checkpoint write', o.group + ' keyframe write']) assert.ok(labels.includes(l), l + ' in ' + labels.join(', '));
    assert.ok(probe.max < 1000, 'longest stall ' + Math.round(probe.max) + ' ms during ' + probe.maxPhase);

    // The durable checkpoint write's longest uninterrupted piece is well under the same work done in one piece
    // (portable copy + serialize + gzip, the previous single block). Measured on the same capture, warm.
    const captured = desk.captureCheckpoint(r);
    const once = () => { const t = performance.now(); gzipSync(serialize({ states: captured.states.map(toPortable), identity: captured.identity }), { level: 1 }); return performance.now() - t; };
    once(); const whole = Math.min(once(), once());
    let longest = 0, last = performance.now(), spinning = true;
    const spin = () => { const t = performance.now(); longest = Math.max(longest, t - last); last = t; if (spinning) setImmediate(spin); };
    setImmediate(spin);
    await desk.writeDurableCheckpoint(r, captured); spinning = false;
    assert.ok(longest < 0.75 * whole, 'longest piece ' + longest.toFixed(1) + ' ms vs ' + whole.toFixed(1) + ' ms in one piece');
    // ...and the checkpoint it wrote is the one a reopen uses.
    const saved = { group: r.group, ...r.session.describe() };
    const back = await desk.readDurableCheckpoint(saved);
    assert.equal(back.position.lines, r.session.lines);
    for (const x of desk.replays.values()) { clearTimeout(x.durableTimer); await x.durableWrite; await x.keyframeWrite; x.session.close(); }
    await desk.replayWrites;
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a seek across a 4-hour recording gap fires every heat sample and checkpoint in order, with event-loop turns between batches', async () => {
  const { ReplaySession, GRID_BATCH } = await import('../server/desk/replay.mjs');
  const { recordLines, trade, H13, A } = await import('./helpers/replay-fixtures.mjs');
  const root = await mkdtemp(join(tmpdir(), 'td-feed-drop-gap-')), H17 = H13 + 4 * 3600e6;
  try {
    await recordLines(root, [[H13 + 100e3, trade(A, H13 + 100e3, 6000, 1, 'B')], [H17 + 100e3, trade(A, H17 + 100e3, 6001, 2, 'S')]]);
    const open = async () => { const s = new ReplaySession({ root, source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 5 * 3600e6 }); await s.open(); return s; };
    const watch = s => { const grids = [], checkpoints = []; s.onGrid(ms => grids.push(ms)); s.onCheckpoint(300e6, p => checkpoints.push(p.atUs)); return { grids, checkpoints }; };
    // Uninterrupted, counting the event-loop turns other work (the hub's heartbeat timer, sockets) gets meanwhile.
    const a = await open(), seen = watch(a); let ticks = 0, spinning = true; const spin = () => { ticks++; if (spinning) setImmediate(spin); };
    const target = H17 + 1e6;
    setImmediate(spin);
    try { assert.equal(await a.seekForward(target), 'ended'); } finally { spinning = false; } // no message after 17:00:00.1
    // Hand-worked: samples from 13:00:00.250 (first multiple of 250 ms after the first message) to 17:00:01.000
    // inclusive = 14,400.75 s / 0.25 s + 1 = 57,604; checkpoints at 13:05, 13:10 … 17:00 = 48.
    assert.equal(seen.grids.length, 57_604); assert.equal(seen.grids[0], (H13 + 250e3) / 1000); assert.equal(seen.grids.at(-1), target / 1000);
    assert.ok(seen.grids.every((g, i) => i === 0 || g - seen.grids[i - 1] === 250), 'in order, none repeated or skipped');
    assert.deepEqual(seen.checkpoints, Array.from({ length: 48 }, (_, i) => H13 + (i + 1) * 300e6));
    assert.equal(a.lines, 2); assert.equal(a.clockUs, target);
    // A turn after every checkpoint (one every 1,200 samples, so no batch reaches 2,000): at least 48 (before the fix: none).
    assert.ok(ticks >= 48, 'event-loop turns during the seek: ' + ticks);
    a.close();
    // Without checkpoints: a turn after every 2,000 samples, ⌊57,604 / 2,000⌋ = 28.
    const c = await open(); let cTicks = 0, cSpin = true; const spinC = () => { cTicks++; if (cSpin) setImmediate(spinC); };
    setImmediate(spinC);
    try { assert.equal(await c.seekForward(target), 'ended'); } finally { cSpin = false; }
    assert.ok(cTicks >= Math.floor(57_604 / GRID_BATCH), 'event-loop turns without checkpoints: ' + cTicks);
    c.close();
    // Superseded inside the gap, then sought again: the same samples, each once; the cancelled position is a valid one.
    const b = await open(), seen2 = watch(b);
    const first = b.seekForward(target);
    while (seen2.grids.length < 10_000) await new Promise(r => setImmediate(r));
    b.cancel(); assert.equal(await first, 'cancelled');
    assert.equal(b.clockUs, b.nextGridUs - b.gridUs, 'clock = the last sample fired'); assert.equal(b.clockUs, seen2.grids.at(-1) * 1000);
    assert.ok(b.clockUs >= b.lastUs && b.clockUs < H17);
    assert.equal(await b.seekForward(target), 'ended');
    assert.deepEqual(seen2.grids, seen.grids); assert.deepEqual(seen2.checkpoints, seen.checkpoints);
    b.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});
