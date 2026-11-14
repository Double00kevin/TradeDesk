// Offline supervisor lifecycle: only injected readiness and fake EventEmitter children.
// No bridge, hub, provider, credential reader or operating-system child is started.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BridgeProcess } from '../server/desk/bridge.mjs';
import { DeskService } from '../server/desk/service.mjs';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
function fakeChild() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stdin = new EventEmitter();
  // Like the real bridge (Worker.cs): on stop it reports its cleanup (S stopped … cleanup-returned), exits 0, then its output closes.
  c.stdin.write = text => { if (JSON.parse(text).op === 'stop') queueMicrotask(() => { c.stdout.emit('data', JSON.stringify(['S', 'stopped', 'operator-stop', 'cleanup-returned']) + '\n'); c.emit('exit', 0); c.emit('close', 0); }); return true; };
  c.kill = () => { c.emit('exit', null); c.emit('close', null); };
  return c;
}
async function fixture(ready) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-supervisor-lifecycle-'));
  const configPath = join(runtime, 'public-fixture.config');
  await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [];
  const options = { ready, allowNonWindows: true, launch: () => { const c = fakeChild(); children.push(c); return c; } };
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: options });
  const bridge = desk.sources.get('rithmic');
  desk.sources = new Map([['rithmic', bridge]]);
  return { desk, bridge, children, runtime, cleanup: () => rm(runtime, { recursive: true, force: true }) };
}

test('desk stop cancels a bridge start already waiting on readiness', async () => {
  const gate = deferred(), f = await fixture(() => gate.promise);
  try {
    const starting = f.desk.connect('rithmic');
    await f.desk.stop(); gate.resolve(true); await starting;
    assert.equal(f.children.length, 0); assert.equal(f.bridge.child, null);
    assert.equal(f.bridge.state, 'stopped'); assert.equal(f.bridge.wanted, false);
  } finally { gate.resolve(true); await f.desk.stop(); await f.cleanup(); }
});

test('concurrent bridge starts share one preflight and launch exactly one child', async () => {
  const gate = deferred(); let checks = 0;
  const f = await fixture(() => { checks++; return gate.promise; });
  try {
    const starts = Array.from({ length: 12 }, () => f.bridge.start());
    gate.resolve(true); await Promise.all(starts);
    assert.equal(checks, 1); assert.equal(f.children.length, 1);
    assert.equal(f.bridge.child, f.children[0]); assert.equal(f.bridge.epoch, 1);
  } finally { gate.resolve(true); await f.bridge.stop(); await f.cleanup(); }
});

test('stop then a new start cannot revive the earlier preflight or clear the newer one', async () => {
  const old = deferred(), latest = deferred(); let checks = 0;
  const f = await fixture(() => (++checks === 1 ? old.promise : latest.promise));
  try {
    const first = f.bridge.start(); await f.bridge.stop();
    const second = f.bridge.start();
    old.resolve(true); await first;
    assert.equal(f.children.length, 0); assert.notEqual(f.bridge.starting, null);
    latest.resolve(true); await second;
    assert.equal(f.children.length, 1); assert.equal(f.bridge.child, f.children[0]);
  } finally { old.resolve(true); latest.resolve(true); await f.bridge.stop(); await f.cleanup(); }
});

test('a synchronous stop listener at connecting prevents the launch', async () => {
  const f = await fixture(async () => true);
  try {
    f.bridge.onLine(l => { if (l[0] === 'S' && l[1] === 'connecting') void f.bridge.stop(); });
    await f.bridge.start();
    assert.equal(f.children.length, 0); assert.equal(f.bridge.state, 'stopped');
  } finally { await f.bridge.stop(); await f.cleanup(); }
});

// ---- Claude, 2026-10-12: failed launch, start during a graceful stop, subscription state ----------------

test('a launch that fails (missing executable: error + close, never exit) leaves no dead child; a later start tries again', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-supervisor-lifecycle-'));
  try {
    await writeFile(join(dir, 'c.config'), 'DomainName=offline-fixture');
    const bridge = new BridgeProcess({ exe: join(dir, 'missing', 'TradeDesk.RithmicBridge.exe'), configPath: join(dir, 'c.config'), ready: async () => true, allowNonWindows: true });
    const states = []; bridge.onLine(l => { if (l[0] === 'S') states.push(l[1] + ':' + l[2]); });
    for (let attempt = 1; attempt <= 2; attempt++) {
      await bridge.start();
      for (let i = 0; i < 100 && bridge.child; i++) await new Promise(r => setTimeout(r, 20));
      assert.equal(bridge.child, null, 'attempt ' + attempt + ': the failed child is not kept');
      assert.equal(bridge.state + ':' + bridge.reason, 'unavailable:launch-failed');
    }
    assert.equal(states.filter(x => x === 'connecting:launching').length, 2); // the second start really launched again
    const t = Date.now(); await bridge.stop(); assert.ok(Date.now() - t < 1000, 'stop does not wait for a child that never ran');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a start asked for during a graceful stop runs when that child has exited (not dropped)', async () => {
  const f = await fixture(async () => true);
  try {
    await f.bridge.start(); const first = f.children[0];
    first.stdin.write = () => true; // this child exits only when told below
    const stopping = f.bridge.stop(5000);
    await f.bridge.start();
    assert.equal(f.children.length, 1, 'nothing launched while the old child is still running');
    first.emit('exit', 0); await stopping;
    for (let i = 0; i < 50 && f.children.length < 2; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(f.children.length, 2); assert.equal(f.bridge.child, f.children[1]); assert.equal(f.bridge.wanted, true);
    // and a stop before the old child exits cancels that start
    const second = f.children[1]; second.stdin.write = () => true;
    const s2 = f.bridge.stop(5000); await f.bridge.start(); await f.bridge.stop(5000).catch(() => {}); second.emit('exit', 0); await s2;
    await new Promise(r => setTimeout(r, 30));
    assert.equal(f.children.length, 2); assert.equal(f.bridge.child, null);
  } finally { await f.bridge.stop(); await f.cleanup(); }
});

/** A fake bridge child that answers sub (ACK per `acks`) and trades (HTE) and lets the test send lines. */
function answering(acks) {
  const c = fakeChild(), say = line => c.stdout.emit('data', JSON.stringify(line) + '\n'), base = c.stdin.write;
  c.subs = [];
  c.stdin.write = text => {
    const m = JSON.parse(text);
    if (m.op === 'sub') { c.subs.push(m.sym); const ok = acks(m.sym); queueMicrotask(() => say(['ACK', m.id, 'sub', ok === true, ok === true ? '' : ok])); }
    if (m.op === 'trades') queueMicrotask(() => say(['HTE', m.id, m.ex + ':' + m.sym, 0]));
    return base(text);
  };
  c.say = say;
  return c;
}

test('subscriptions: taken while degraded, a refusal is shown, and a bridge process that ends leaves markets waiting until the next login', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-supervisor-lifecycle-'));
  const configPath = join(runtime, 'public-fixture.config'); await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [];
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: { ready: async () => true, allowNonWindows: true, restartDelays: [10],
    launch: () => { const c = answering(sym => sym === 'NQZ6' ? 'subscription-limit' : true); children.push(c); return c; } } });
  const tick = () => new Promise(r => setTimeout(r, 20));
  try {
    await desk.connect('rithmic');
    children[0].say(['S', 'connected', 'login-complete', 'direct-feed']); await tick();
    children[0].say(['S', 'degraded', 'service-error', 'market-data']); await tick();
    await desk.addInstrument('rithmic|CME:ESZ6'); await desk.addInstrument('rithmic|CME:NQZ6'); await tick();
    const es = desk.markets.get('rithmic|CME:ESZ6'), nq = desk.markets.get('rithmic|CME:NQZ6');
    assert.deepEqual(children[0].subs, ['ESZ6', 'NQZ6'], 'subscribed although the source is degraded');
    assert.deepEqual(es.subscription, { state: 'subscribed', reason: '' });
    assert.deepEqual(nq.subscription, { state: 'refused', reason: 'subscription-limit' }); assert.equal(nq.subscribed, false);
    assert.equal(es.summary().subscription, 'subscribed'); // the market status clients receive
    children[0].emit('exit', 10); await tick(); // the bridge process ends (retryable): restarted after 10 ms
    assert.equal(es.subscription.state, 'waiting'); assert.equal(es.subscribed, false);
    for (let i = 0; i < 50 && children.length < 2; i++) await tick();
    children[1].say(['S', 'connected', 'login-complete', 'direct-feed']); await tick();
    assert.deepEqual(children[1].subs, ['ESZ6'], 'the new process gets the subscription back; the refused one waits for the user');
    assert.equal(es.subscription.state, 'subscribed');
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('an instrument added while the source is down is marked waiting, then subscribed when it connects', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-supervisor-lifecycle-'));
  const configPath = join(runtime, 'public-fixture.config'); await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [];
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: { ready: async () => true, allowNonWindows: true,
    launch: () => { const c = answering(() => true); children.push(c); return c; } } });
  try {
    await desk.addInstrument('rithmic|CME:ESZ6');
    const es = desk.markets.get('rithmic|CME:ESZ6');
    assert.equal(es.subscription.state, 'waiting'); assert.match(es.subscription.reason, /rithmic stopped/);
    await desk.connect('rithmic');
    children[0].say(['S', 'connected', 'login-complete', 'direct-feed']); await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(children[0].subs, ['ESZ6']); assert.equal(es.subscription.state, 'subscribed');
    // The bridge's own market-data reconnect keeps its process and subscriptions; an instrument added meanwhile
    // waits, and is subscribed as soon as the source can take it again — here a degraded state, without a relogin.
    children[0].say(['S', 'reconnecting', 'disconnect', 'market-data']); await new Promise(r => setTimeout(r, 20));
    assert.equal(es.subscription.state, 'subscribed', 'not ended: still subscribed');
    await desk.addInstrument('rithmic|CME:NQZ6');
    assert.equal(desk.markets.get('rithmic|CME:NQZ6').subscription.state, 'waiting');
    children[0].say(['S', 'degraded', 'quiet-heartbeat', 'market-data']); await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(children[0].subs, ['ESZ6', 'NQZ6']); assert.equal(desk.markets.get('rithmic|CME:NQZ6').subscription.state, 'subscribed');
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('a live source stopping does not touch replay markets recorded from that source', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-supervisor-lifecycle-'));
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: 'none' });
  try {
    const live = desk.marketFor('rithmic|CME:ESZ6'), replay = desk.marketFor('replay-1|CME:ESZ6');
    replay.source = 'rithmic'; live.book.state = 'ready'; replay.book.state = 'ready'; live.subscribed = true;
    desk.handle('rithmic', ['S', 'stopped', 'operator-stop', null]);
    assert.equal(live.book.state, 'empty'); assert.equal(live.subscription.state, 'waiting');
    assert.equal(replay.book.state, 'ready'); assert.equal(replay.subscription.state, 'none');
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- 2026-11-14: Rithmic's own words for a stop reach the log, the chip and the dialog -----------------

test('a bridge that stops on an SDK error: its own text and code stay on the status after the exit, and are logged', async () => {
  const f = await fixture(async () => true), logged = [], log = console.log;
  try {
    const lines = []; f.bridge.onLine(l => { if (l[0] === 'S') lines.push(l); });
    f.bridge.options.restartDelays = [60000];
    await f.bridge.start(); const child = f.children[0];
    console.log = (...a) => logged.push(a.join(' '));
    child.stdout.emit('data', JSON.stringify(['S', 'stopped', 'sdk-error', 'cleanup-returned', 'OMException: login refused', 6]) + '\n');
    child.emit('exit', 10); child.emit('close', 10);
    console.log = log;
    assert.deepEqual(lines.at(-1), ['S', 'reconnecting', 'sdk-error', 'restart in 60s', 'OMException: login refused', 6, 10]);
    const status = f.desk.sourceStatus.rithmic;
    assert.deepEqual([status.state, status.reason, status.message, status.code, status.exit], ['reconnecting', 'sdk-error', 'OMException: login refused', 6, 10]);
    assert.ok(logged.includes('[desk] rithmic stopped \u2014 R|API error (reason sdk-error, cleanup-returned): "OMException: login refused" (rp 6)'), logged.join(' | '));
    assert.ok(logged.includes('[desk] rithmic reconnecting \u2014 R|API error \u2014 restarting (reason sdk-error, exit code 10, restart in 60s): "OMException: login refused" (rp 6)'), logged.join(' | '));
  } finally { console.log = log; await f.desk.stop(); await f.cleanup(); }
});
