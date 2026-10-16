// Desk service end to end: process supervisor with a protocol-identical stand-in bridge,
// lossless client fan-out under load, and the hub's WebSocket endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DeskService } from '../server/desk/service.mjs';
import { BridgeProcess } from '../server/desk/bridge.mjs';
import { Tape } from '../src/core/tape.mjs';

const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const simBridge = join(repo, 'server', 'desk', 'sim-bridge.mjs');
const pause = ms => new Promise(r => setTimeout(r, ms));
const launchSim = extra => (exe, args, opts) => spawn(process.execPath, [simBridge, ...args, ...extra], { ...opts, cwd: repo });

/** Minimal client mirror: applies snapshot + ticks exactly like the browser does. */
class Mirror {
  constructor() { this.tape = new Tape(); this.bids = new Map(); this.asks = new Map(); this.gaps = 0; this.snapshots = 0; this.ticks = 0; }
  message(m) {
    if (m.t === 'snapshot') {
      this.snapshots++; this.tape = new Tape(); this.tape.decode(m.tape);
      this.bids = new Map(m.book.bids.map(([t, s]) => [t, s])); this.asks = new Map(m.book.asks.map(([t, s]) => [t, s]));
    }
    if (m.t === 'tick') {
      this.ticks++;
      if (m.trades) {
        if (m.from > this.tape.length) this.gaps++;
        const incoming = new Tape(); incoming.decode(m.trades, m.prevTime || 0, m.prevTick || 0);
        for (let i = this.tape.length - m.from; i < incoming.length; i++) this.tape.push(incoming.time[i], incoming.tick[i], incoming.size[i], incoming.side[i], incoming.flags[i]);
      }
      for (const [side, tick, size] of m.book) { const map = side ? this.asks : this.bids; if (size > 0) map.set(tick, size); else map.delete(tick); }
    }
  }
}
function fakeSocket(onMessage) {
  return { bufferedAmount: 0, send(text) { onMessage(JSON.parse(text)); }, close() {}, onmessage: null, onclose: null };
}

test('supervisor: protocol-identical bridge child connects, subscribes, streams and stops cleanly', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-bridge-'));
  try {
    await writeFile(join(dir, 'c.config'), 'DomainName=d\n');
    const bridge = new BridgeProcess({ exe: 'sim', configPath: join(dir, 'c.config'), launch: launchSim([]), allowNonWindows: true, ready: async () => true });
    const lines = []; bridge.onLine(l => lines.push(l));
    await bridge.start();
    for (let i = 0; i < 100 && bridge.state !== 'connected'; i++) await pause(50);
    assert.equal(bridge.state, 'connected');
    bridge.send({ op: 'sub', id: 5, ex: 'CME', sym: 'GCZ6', depth: true, mbo: true });
    await pause(1500);
    const kinds = new Set(lines.map(l => l[0]));
    for (const k of ['ACK', 'REF', 'QI', 'D', 'DE', 'BB']) assert.ok(kinds.has(k), 'missing ' + k);
    assert.equal(bridge.badLines, 0);
    await bridge.stop(5000);
    assert.equal(bridge.state, 'stopped'); assert.equal(bridge.lastExit, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('supervisor: a retryable disconnect (exit 10) restarts the bridge; operator stop does not', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-bridge-'));
  try {
    await writeFile(join(dir, 'c.config'), 'DomainName=d\n');
    const bridge = new BridgeProcess({ exe: 'sim', configPath: join(dir, 'c.config'), launch: launchSim(['--exit-after=600:10']), allowNonWindows: true, ready: async () => true, restartDelays: [200] });
    const states = []; bridge.onLine(l => { if (l[0] === 'S') states.push(l[1] + ':' + l[2]); });
    await bridge.start();
    for (let i = 0; i < 60 && bridge.epoch < 2; i++) await pause(50);
    assert.ok(bridge.epoch >= 2, 'restarted: ' + states.join(','));
    assert.ok(states.includes('reconnecting:disconnected'));
    await bridge.stop(5000);
    const epoch = bridge.epoch; await pause(500);
    assert.equal(bridge.epoch, epoch, 'no restart after operator stop');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('fan-out: a client mirror stays identical to the server under a fast simulated feed', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-desk-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 6000, historyHours: 0.3 } });
  try {
    await desk.start();
    const mirror = new Mirror(), replies = [];
    const client = desk.attach(fakeSocket(m => { if (m.t === 'reply') replies.push(m); else mirror.message(m); }));
    await client.ws.onmessage(JSON.stringify({ op: 'watch', id: 'sim|CME:NQZ6', rid: 1 }));
    await pause(3000);
    const market = desk.markets.get('sim|CME:NQZ6');
    desk.flush(); // deliver the tail
    assert.ok(replies[0].ok, JSON.stringify(replies[0]));
    assert.equal(mirror.gaps, 0);
    assert.ok(mirror.ticks > 20, 'ticks ' + mirror.ticks + ' snapshots ' + mirror.snapshots + ' trades ' + mirror.tape.length + '/' + market.tape.length);
    assert.equal(mirror.tape.length, market.tape.length);
    assert.equal(mirror.tape.volume, market.tape.volume);
    assert.deepEqual([...mirror.bids].sort(), [...market.book.bids].sort());
    assert.deepEqual([...mirror.asks].sort(), [...market.book.asks].sort());
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('a restored layout watching 12 new instruments at once: every watch succeeds, every window gets its snapshot, all 12 are saved (checkpoint workload finding)', async () => {
  // Before the fix, overlapping settings saves shared one temporary file name: 11 of 12 concurrent watch
  // requests failed with ENOENT on rename and those windows never received their market.
  const runtime = await mkdtemp(join(tmpdir(), 'td-desk-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 50, historyHours: 0.05 } });
  const ids = ['CME:ESZ6', 'CME:NQZ6', 'NYMEX:CLZ6', 'COMEX:GCZ6', 'CBOT:YMZ6', 'CBOT:ZNZ6', 'CME:MESZ6', 'CME:MNQZ6', 'CME:RTYZ6', 'NYMEX:NGZ6', 'COMEX:SIZ6', 'COMEX:HGZ6'].map(k => 'sim|' + k);
  try {
    await desk.start();
    const replies = [], snapshots = new Set();
    const client = desk.attach(fakeSocket(m => { if (m.t === 'reply') replies.push(m); else if (m.t === 'snapshot') snapshots.add(m.id); }));
    ids.forEach((id, i) => client.ws.onmessage(JSON.stringify({ op: 'watch', id, rid: i + 1 }))); // all at once, as a restored layout does
    for (let i = 0; i < 100 && (replies.length < 12 || snapshots.size < 12); i++) { await pause(100); desk.flush(); }
    assert.deepEqual(replies.filter(r => !r.ok).map(r => r.error), []);
    assert.equal(replies.length, 12); assert.deepEqual([...snapshots].sort(), [...ids].sort());
    await desk.settingsWrites;
    const saved = JSON.parse(await readFile(join(runtime, 'desk', 'settings.json'), 'utf8'));
    assert.deepEqual(saved.instruments.map(e => e.id).sort(), [...ids].sort());
    const left = (await readdir(join(runtime, 'desk'))).filter(n => n.endsWith('.tmp'));
    assert.deepEqual(left, [], 'no temporary files left');
    // Reference data is labelled with the market's own source (simulated instruments once showed "rithmic").
    for (let i = 0; i < 30 && ids.some(id => desk.markets.get(id).inst.source !== 'sim'); i++) await pause(100);
    assert.deepEqual([...new Set(ids.map(id => desk.markets.get(id).inst.source))], ['sim']);
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('stopping while watches are still in flight starts no source afterwards (checkpoint finding)', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-desk-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 50, historyHours: 0.05 } });
  try {
    await desk.start();
    const replies = [];
    const client = desk.attach(fakeSocket(m => { if (m.t === 'reply') replies.push(m); }));
    ['CME:ESZ6', 'CME:NQZ6', 'NYMEX:CLZ6'].forEach((k, i) => client.ws.onmessage(JSON.stringify({ op: 'watch', id: 'sim|' + k, rid: i + 1 })));
    await desk.stop();
    await desk.settingsWrites; await pause(300);
    assert.notEqual(desk.sourceStatus.sim.state, 'connected', 'the simulator was started after stop');
    assert.equal(replies.length, 3);
    assert.ok(replies.every(r => !r.ok && /stopping/.test(r.error)), JSON.stringify(replies));
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('hub: /ws serves the desk to a same-origin browser client and refuses foreign origins', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-hub-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const hub = spawn(process.execPath, ['server/hub.mjs'], { cwd: repo, env: { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: runtime, TRADEDESK_DESK_AUTOCONNECT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(`http://127.0.0.1:${port}/api/health`); break; } catch { await pause(100); } }
    const foreign = await new Promise(r => { const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: 'http://evil.example' } }); ws.onopen = () => r('open'); ws.onerror = () => r('refused'); });
    assert.equal(foreign, 'refused');
    const got = await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } });
      const seen = [];
      ws.onmessage = e => { const m = JSON.parse(e.data); seen.push(m.t); if (m.t === 'hello') ws.send(JSON.stringify({ op: 'watch', id: 'sim|CME:ESZ6', rid: 1 })); if (m.t === 'snapshot') { ws.close(); resolve({ seen, snapshot: m }); } };
      ws.onerror = reject; setTimeout(() => reject(Error('timeout ' + seen.join(','))), 30000);
    });
    assert.deepEqual(got.seen.slice(0, 1), ['hello']);
    assert.equal(got.snapshot.inst.tickSize, 0.25);
    assert.ok(got.snapshot.tapeLength > 0);
  } finally {
    // Wait for the hub to exit before removing its runtime folder: it may still be writing there
    // (seen once under load as ENOTEMPTY from rm).
    const exited = hub.exitCode !== null || hub.signalCode !== null ? Promise.resolve() : new Promise(r => hub.once('exit', r));
    hub.kill(); await exited; await rm(runtime, { recursive: true, force: true });
  }
});
