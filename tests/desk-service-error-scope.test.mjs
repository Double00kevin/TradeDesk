// Wave 1 (STATUS#v1-waves, October 27, 2026): a source's service error about one instrument is that market's fact, not
// the source's state (docs/LIVE_PROTOCOL.md "SE"). October 25, 18:24 CT: COMEX:HGZ6 (outside Kevin's CME-only depth
// entitlement) was refused with two SDK ServiceError alerts (rp 13) and the whole Rithmic source read "degraded" until a
// desk restart, although the other eleven instruments flowed. Offline: lines are handed to DeskService.handle or come
// from a fake bridge child (as in desk-bridge-lifecycle.test.mjs); no process, provider or credential is touched. The
// bridge side (an alert with Exchange and Symbol becomes "SE", one without still degrades) is checked against the real
// SDK types by scripts/rithmic_bridge/BridgeChecks.cs (build.ps1 -Checks). Expected values are written by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeskService } from '../server/desk/service.mjs';
import { lineChecker } from '../server/desk/adapters.mjs';
import { makeConstantAdapter } from './fixtures/adapter-constant.mjs';

const ABORTED = 'The subscription to this instrument has been aborted. Dependent network services and/or data were not available. (mrv error : 13)';
const HG = ['SE', 'COMEX:HGZ6', 'market-data', ABORTED, 13];
const tick = () => new Promise(r => setTimeout(r, 20));

test('an SE line is kept on its market and logged once per change; the source state and the subscription are untouched', () => {
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const logged = [], log = console.log; console.log = (...a) => logged.push(a.join(' '));
  try {
    desk.handle('rithmic', ['S', 'connected', 'login-complete', 'direct-feed']);
    const hg = desk.marketFor('rithmic|COMEX:HGZ6'), es = desk.marketFor('rithmic|CME:ESZ6');
    hg.subscribed = true; hg.subscription = { state: 'subscribed', reason: '' };
    const stale = new Set(); desk.watchers.set(hg.id, new Set([{ stale }])); // a client watching HGZ6 (resnapshot marks it stale)
    desk.handle('rithmic', HG);
    // The source: still connected, no alert text on it (the chip stays green).
    const r = desk.sourceStatus.rithmic;
    assert.deepEqual([r.state, r.reason, r.message, r.code], ['connected', 'login-complete', null, null]);
    assert.equal(desk.status().sources.rithmic.state, 'connected');
    // The market: the alert, in its snapshot; the other market has none; the subscription is what the bridge acknowledged.
    assert.deepEqual([hg.sourceAlert.detail, hg.sourceAlert.message, hg.sourceAlert.code], ['market-data', ABORTED, 13]);
    assert.ok(Number.isFinite(hg.sourceAlert.at) && Math.abs(hg.sourceAlert.at - Date.now()) < 5000);
    assert.equal(desk.snapshotMessage(hg).sourceAlert, hg.sourceAlert);
    assert.equal(desk.snapshotMessage(es).sourceAlert, null); assert.equal(es.sourceAlert, undefined);
    assert.ok(stale.has(hg.id), 'the watching client is sent a fresh snapshot');
    assert.deepEqual([hg.subscribed, hg.subscription], [true, { state: 'subscribed', reason: '' }]);
    // One log line per change: a repeat is not logged, a different code is.
    desk.handle('rithmic', HG);
    assert.deepEqual(logged, ['[desk] rithmic COMEX:HGZ6 service-error (market-data): "' + ABORTED + '" (rp 13)']);
    desk.handle('rithmic', ['SE', 'COMEX:HGZ6', 'market-data', 'get_order_book error : 13', 13]);
    assert.equal(logged.length, 2); assert.equal(hg.sourceAlert.message, 'get_order_book error : 13');
    // No text, a code only; then a key that is no desk market (an option a gamma board subscribed, an unknown symbol): logged, no market created.
    desk.handle('rithmic', ['SE', 'COMEX:HGZ6', 'history', null, 7]);
    assert.equal(logged.at(-1), '[desk] rithmic COMEX:HGZ6 service-error (history): rp 7');
    desk.handle('rithmic', ['SE', 'CME:NKDZ6', 'market-data', 'x', 13]);
    assert.equal(logged.at(-1), '[desk] rithmic CME:NKDZ6 service-error (market-data): "x" (rp 13) — not a desk market');
    assert.equal(desk.markets.has('rithmic|CME:NKDZ6'), false);
    // A service error naming no instrument still degrades the source, as before (desk-oct18-fixes.test.mjs).
    desk.handle('rithmic', ['S', 'degraded', 'service-error', 'market-data', 'service unavailable', 9]);
    assert.deepEqual([desk.sourceStatus.rithmic.state, desk.sourceStatus.rithmic.code], ['degraded', 9]);
  } finally { console.log = log; }
});

/** A fake bridge child that answers sub (ACK ok) and trades (HTE) and lets the test send lines (desk-bridge-lifecycle.test.mjs). */
function fakeBridge() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stdin = new EventEmitter();
  const say = line => c.stdout.emit('data', JSON.stringify(line) + '\n');
  c.subs = [];
  c.stdin.write = text => {
    const m = JSON.parse(text);
    if (m.op === 'sub') { c.subs.push(m.sym); queueMicrotask(() => say(['ACK', m.id, 'sub', true, ''])); }
    if (m.op === 'trades') queueMicrotask(() => say(['HTE', m.id, m.ex + ':' + m.sym, 0]));
    if (m.op === 'stop') queueMicrotask(() => { say(['S', 'stopped', 'operator-stop', 'cleanup-returned']); c.emit('exit', 0); c.emit('close', 0); });
    return true;
  };
  c.kill = () => { c.emit('exit', null); c.emit('close', null); };
  c.say = say;
  return c;
}

test('with a bridge: the alert does not stop the other instruments, and it is cleared by a relogin or a new bridge process', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-service-error-scope-'));
  const configPath = join(runtime, 'public-fixture.config'); await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [];
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: { ready: async () => true, allowNonWindows: true, restartDelays: [10],
    launch: () => { const c = fakeBridge(); children.push(c); return c; } } });
  const log = console.log; console.log = () => {};
  try {
    await desk.connect('rithmic');
    children[0].say(['S', 'connected', 'login-complete', 'direct-feed']); await tick();
    await desk.addInstrument('rithmic|COMEX:HGZ6'); await desk.addInstrument('rithmic|CME:ESZ6'); await tick();
    const hg = desk.markets.get('rithmic|COMEX:HGZ6'), es = desk.markets.get('rithmic|CME:ESZ6');
    assert.deepEqual(children[0].subs, ['HGZ6', 'ESZ6']);
    children[0].say(HG); await tick();
    assert.equal(desk.sourceStatus.rithmic.state, 'connected', 'one refused instrument does not degrade the source');
    assert.equal(hg.sourceAlert.code, 13); assert.equal(es.sourceAlert, null); // null since its subscribe(); never set
    assert.equal(hg.subscription.state, 'subscribed'); assert.equal(es.subscription.state, 'subscribed');
    // A relogin re-sends every subscription: the alert is cleared (and reported again by the bridge if it recurs).
    children[0].say(['S', 'connected', 'relogin', 'market-data']); await tick();
    assert.deepEqual(children[0].subs, ['HGZ6', 'ESZ6', 'HGZ6', 'ESZ6']); assert.equal(hg.sourceAlert, null);
    children[0].say(HG); await tick(); assert.equal(hg.sourceAlert.code, 13);
    // The bridge process ends (retryable): the alert is cleared with the book facts; the new process subscribes HGZ6
    // again (its subscription was never "refused": the desk waits for the bridge's own ACK).
    children[0].emit('exit', 10); await tick();
    assert.equal(hg.sourceAlert, null); assert.equal(hg.subscription.state, 'waiting');
    for (let i = 0; i < 50 && children.length < 2; i++) await tick();
    children[1].say(['S', 'connected', 'login-complete', 'direct-feed']); await tick();
    assert.deepEqual(children[1].subs, ['HGZ6', 'ESZ6']); assert.equal(hg.subscription.state, 'subscribed'); assert.equal(hg.sourceAlert, null);
  } finally { console.log = log; await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

test('the adapter line checker accepts SE as a status line and refuses one without an instrument key', () => {
  const a = { ...makeConstantAdapter({ depth: true }) };
  const c = lineChecker(a);
  c.feed(['S', 'connected', 'x', null]);
  c.feed(['SE', 'COMEX:HGZ6', 'market-data', ABORTED, 13]);
  c.feed(['SE', 'CME:ESZ6', 'history', null, 7]);
  assert.deepEqual(c.finish().errors, []);
  const bad = lineChecker(a); bad.feed(['S', 'connected', 'x', null]); bad.feed(['SE', 42, 'market-data', 'x', 13]);
  assert.ok(bad.finish().errors.some(e => /SE without an instrument key/.test(e)), JSON.stringify(bad.finish().errors));
});
