// November 7, 2026 (docs/handoff/2026-11-07-fix-rithmic-relogin-books.md): after a Rithmic re-login inside one bridge process
// the desk's books were not restored (docs/handoff/2026-11-06-rithmic-relogin-books-defect.md). The bridge side — a re-login
// now always leads to "resubscribed", a history-only outage to "history-relogin" — is checked against the real SDK types by
// scripts/rithmic_bridge/BridgeChecks.cs. Here the hub side, with a fake bridge child (as in desk-service-error-scope.test.mjs):
// what each status does to the books, that a book without its image stays honestly not ready, that repeated recoveries are
// safe, and the server.log lines. Offline: no process, provider or credential is touched. Expected values are written by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeskService } from '../server/desk/service.mjs';

const tick = () => new Promise(r => setTimeout(r, 20));
const T0 = 1794000000000000; // µs

/** A fake bridge child that answers sub (ACK ok) and trades (HTE) and lets the test send lines. */
function fakeBridge() {
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {};
  c.stdin = new EventEmitter();
  const say = line => c.stdout.emit('data', JSON.stringify(line) + '\n');
  c.sent = [];
  c.stdin.write = text => {
    const m = JSON.parse(text); if (m.op !== 'hb') c.sent.push(m.op + ':' + (m.sym ?? ''));
    if (m.op === 'sub') queueMicrotask(() => say(['ACK', m.id, 'sub', true, '']));
    if (m.op === 'trades') queueMicrotask(() => say(['HTE', m.id, m.ex + ':' + m.sym, 0]));
    if (m.op === 'stop') queueMicrotask(() => { say(['S', 'stopped', 'operator-stop', 'cleanup-returned']); c.emit('exit', 0); c.emit('close', 0); });
    return true;
  };
  c.kill = () => { c.emit('exit', null); c.emit('close', null); };
  c.say = say;
  return c;
}
// Bridge book lines (Worker.cs): QI price-book image, Q level update, D market-by-order message, DE its rebuild end.
const QI = (key, us) => ['QI', key, 0, us, [[100, 5, 2, 0]], [[100.25, 7, 3, 0]]];
const Q = (key, us, price) => ['Q', key, 'B', price, 9, 1, 0, 'S', 'U', us];
const D = (key, op, id, us, cb) => ['D', key, op, 'B', 100, 4, id, 'p' + id, null, us, cb];
const DE = key => ['DE', key, 0];
const books = m => m.book.state + '/' + m.mbo.state;

async function deskWithBridge(t, retryMs = []) { // retryMs: when the hub asks again for books still not ready (none in the older tests)
  const runtime = await mkdtemp(join(tmpdir(), 'td-relogin-books-'));
  const configPath = join(runtime, 'public-fixture.config'); await writeFile(configPath, 'DomainName=offline-fixture');
  const children = [], logged = [], log = console.log;
  const desk = new DeskService({ runtime, bridgeExe: 'unused.exe', bridgeConfig: configPath, bridgeOptions: { ready: async () => true, allowNonWindows: true, restartDelays: [10],
    launch: () => { const c = fakeBridge(); children.push(c); return c; } } });
  desk.recoveryCheckMs = 60; desk.recoveryRetryMs = retryMs;
  console.log = (...a) => logged.push(a.join(' '));
  t.after(async () => { console.log = log; await desk.stop(); await rm(runtime, { recursive: true, force: true }); });
  await desk.connect('rithmic');
  children[0].say(['S', 'connected', 'login-complete', 'direct-feed']); await tick();
  await desk.addInstrument('rithmic|CME:ESZ6'); await desk.addInstrument('rithmic|CME:6SZ6'); await tick();
  const es = desk.markets.get('rithmic|CME:ESZ6'), sf = desk.markets.get('rithmic|CME:6SZ6'), b = children[0];
  // Both books ready from a fresh subscription's images, as every fresh bridge start delivered them.
  for (const k of ['CME:ESZ6', 'CME:6SZ6']) { b.say(QI(k, T0)); b.say(D(k, 'I', 1, T0, 'I')); b.say(DE(k)); }
  await tick();
  assert.deepEqual([books(es), books(sf)], ['ready/ready', 'ready/ready']);
  return { desk, es, sf, b, logged, recovery: () => logged.filter(l => / after resubscribed: price books /.test(l)) };
}

test('a market-data re-login in the same bridge: books emptied at the outage, restored only by the images "resubscribed" brings; a book without its image stays not ready', async t => {
  const { desk, es, sf, b, logged, recovery } = await deskWithBridge(t);
  b.sent.length = 0;
  b.say(['S', 'reconnecting', 'disconnect', 'market-data']); await tick();
  assert.deepEqual([books(es), books(sf)], ['empty/empty', 'empty/empty'], 'the outage loses updates: both books wait for images');
  b.say(Q('CME:ESZ6', T0 + 1, 99.75)); await tick();
  assert.equal(es.book.state, 'empty', 'a level update before the image is dropped, not shown as a book');
  // "relogin" alone (the recorded November 6 state: the bridge never re-subscribed) changes no book.
  b.say(['S', 'connected', 'relogin', 'market-data']); await tick();
  assert.deepEqual([books(es), books(sf)], ['empty/empty', 'empty/empty']);
  assert.deepEqual(b.sent.filter(s => s.startsWith('sub:')).sort(), ['sub:6SZ6', 'sub:ESZ6'], 'the hub re-sends each subscription (the bridge answers already-subscribed)');
  // The bridge re-subscribed (now after every re-login): ES gets both images; 6S only its price image and live orders.
  b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']);
  b.say(QI('CME:ESZ6', T0 + 2)); b.say(D('CME:ESZ6', 'I', 2, T0 + 2, 'I')); b.say(DE('CME:ESZ6'));
  b.say(QI('CME:6SZ6', T0 + 2)); b.say(D('CME:6SZ6', 'N', 3, T0 + 3, 'U'));
  await tick();
  assert.equal(books(es), 'ready/ready');
  assert.equal(books(sf), 'ready/rebuilding', 'no order-book image and rebuild end: the order book is marked rebuilding, not ready');
  assert.equal(desk.snapshotMessage(sf).mbo.state, 'rebuilding', 'and what windows are sent says so');
  assert.deepEqual(logged.filter(l => /^\[desk\] rithmic (reconnecting|connected)/.test(l)), [
    '[desk] rithmic reconnecting — disconnect (market-data)', '[desk] rithmic connected — relogin (market-data)', '[desk] rithmic connected — resubscribed (books-rebuilding)']);
  for (let i = 0; i < 20 && !recovery().length; i++) await tick();
  assert.deepEqual(recovery(), ['[desk] rithmic 0 s after resubscribed: price books ready 2/2; order books ready 1/2 (waiting: CME:6SZ6)']);
  assert.equal(books(sf), 'ready/rebuilding', 'the check changes nothing');
});

test('repeated recoveries: each outage empties the books again, one check per burst of re-subscriptions, a late image still completes the book', async t => {
  const { es, sf, b, recovery } = await deskWithBridge(t);
  for (let i = 0; i < 3; i++) {
    b.say(['S', 'reconnecting', 'disconnect', 'market-data']); b.say(['S', 'connected', 'relogin', 'market-data']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']);
    await tick();
    assert.deepEqual([books(es), books(sf)], ['empty/empty', 'empty/empty'], 'round ' + i);
  }
  b.say(QI('CME:ESZ6', T0 + 5)); b.say(QI('CME:6SZ6', T0 + 5)); b.say(D('CME:ESZ6', 'N', 7, T0 + 6, 'U')); await tick();
  for (let i = 0; i < 20 && !recovery().length; i++) await tick();
  await tick(); await tick();
  assert.deepEqual(recovery(), ['[desk] rithmic 0 s after resubscribed: price books ready 2/2; order books ready 0/2 (waiting: CME:ESZ6, CME:6SZ6)'], 'one line for the burst');
  // The order book's image arriving later (as NQ's did 87 s late on November 5) still ends its rebuild.
  b.say(D('CME:ESZ6', 'I', 8, T0 + 7, 'I')); b.say(DE('CME:ESZ6')); await tick();
  assert.equal(books(es), 'ready/ready');
});

test('a history-only outage keeps the books (history carries none) and its recovery returns the source to connected without re-subscribing', async t => {
  const { desk, es, sf, b, logged } = await deskWithBridge(t);
  b.sent.length = 0;
  b.say(['S', 'reconnecting', 'disconnect', 'history']); await tick();
  assert.equal(desk.sourceStatus.rithmic.state, 'reconnecting');
  assert.deepEqual([books(es), books(sf)], ['ready/ready', 'ready/ready'], 'market data was not interrupted');
  b.say(Q('CME:ESZ6', T0 + 1, 99.75)); await tick();
  assert.equal(es.book.state, 'ready', 'and keeps taking updates');
  b.say(['S', 'connected', 'history-relogin', 'history']); await tick();
  assert.equal(desk.sourceStatus.rithmic.state, 'connected');
  assert.deepEqual(b.sent.filter(s => s.startsWith('sub:')), [], 'nothing re-sent: the market-data subscriptions never broke');
  assert.deepEqual([books(es), books(sf)], ['ready/ready', 'ready/ready']);
  assert.deepEqual(logged.filter(l => /^\[desk\] rithmic (reconnecting|connected)/.test(l)), ['[desk] rithmic reconnecting — disconnect (history)', '[desk] rithmic connected — history-relogin (history)']);
});

test('once the bridge process is gone, a reconnecting status empties the books whatever its detail', () => {
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const log = console.log; console.log = () => {};
  try {
    desk.handle('rithmic', ['S', 'connected', 'login-complete', 'direct-feed']);
    const es = desk.marketFor('rithmic|CME:ESZ6'); es.subscribed = true;
    desk.handle('rithmic', QI('CME:ESZ6', T0)); desk.handle('rithmic', D('CME:ESZ6', 'I', 1, T0, 'I')); desk.handle('rithmic', DE('CME:ESZ6'));
    assert.equal(books(es), 'ready/ready');
    desk.handle('rithmic', ['S', 'reconnecting', 'disconnect', 'history']); // no bridge child: nothing stands behind the books
    assert.equal(books(es), 'empty/empty');
  } finally { console.log = log; }
});

test('a market-data re-login with no market-data outage reported first (after a history-only one) still empties the books: no stale order book shown ready', async t => {
  const { es, sf, b } = await deskWithBridge(t);
  b.say(['S', 'reconnecting', 'disconnect', 'history']); await tick();
  assert.deepEqual([books(es), books(sf)], ['ready/ready', 'ready/ready']);
  b.say(['S', 'connected', 'relogin', 'market-data']); await tick();
  assert.deepEqual([books(es), books(sf)], ['empty/empty', 'empty/empty'], 'the re-login proves updates were lost');
  b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']);
  b.say(QI('CME:ESZ6', T0 + 2)); b.say(D('CME:ESZ6', 'N', 4, T0 + 3, 'U')); await tick();
  assert.equal(books(es), 'ready/rebuilding', 'price book from its new image; the order book is not shown ready without its own');
  assert.equal(books(sf), 'empty/empty');
});

test('the 60 s check: none once the bridge process has ended, none after the desk stop began', async t => {
  const { desk, b, recovery } = await deskWithBridge(t);
  b.say(['S', 'reconnecting', 'disconnect', 'market-data']); b.say(['S', 'connected', 'relogin', 'market-data']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']);
  await tick();
  assert.equal(desk.recoveryChecks.size, 1);
  b.emit('exit', 10); await tick(); // the supervisor's own "reconnecting" with an exit code: the process is gone
  assert.equal(desk.recoveryChecks.size, 0);
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(recovery(), []);
  desk.stopping = true;
  desk.handle('rithmic', ['S', 'connected', 'resubscribed', 'books-rebuilding']);
  assert.equal(desk.recoveryChecks.size, 0);
  desk.stopping = false;
});

test('the 60 s check: a newer market-data outage drops the pending count (it would describe the newer outage)', async t => {
  const { desk, b, recovery } = await deskWithBridge(t);
  b.say(['S', 'reconnecting', 'disconnect', 'market-data']); b.say(['S', 'connected', 'relogin', 'market-data']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']);
  await tick(); assert.equal(desk.recoveryChecks.size, 1);
  b.say(['S', 'reconnecting', 'disconnect', 'market-data']); await tick();
  assert.equal(desk.recoveryChecks.size, 0, 'dropped at the newer outage');
  b.say(['S', 'connected', 'relogin', 'market-data']); await tick();
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(recovery(), [], 'a relogin without "resubscribed" arms no count');
  b.say(['S', 'reconnecting', 'disconnect', 'history']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']); await tick();
  b.say(['S', 'reconnecting', 'disconnect', 'history']); await tick();
  assert.equal(desk.recoveryChecks.size, 1, 'a history-only outage leaves it');
});

// November 14, 2026: the recordings of November 5–11 show the bridge's order-book request unanswered for the markets it
// re-subscribed too soon after the re-login (ES on November 11, "rebuilding" from 08:40 to the 16:11 CT restart). The hub now
// asks again, a bounded number of times, for the books that are still not ready (DeskService.askBooksAgain).
const outage = b => { b.say(['S', 'reconnecting', 'disconnect', 'market-data']); b.say(['S', 'connected', 'relogin', 'market-data']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']); };
const rebuilds = b => b.sent.filter(x => x.startsWith('rebuild:'));
const askedLines = logged => logged.filter(l => /asked again for/.test(l));

test('a book still not ready after "resubscribed" is asked for again, only that one, and its late snapshot completes it', async t => {
  const { es, sf, b, logged, recovery } = await deskWithBridge(t, [40, 120]);
  b.sent.length = 0; outage(b);
  // ES gets both snapshots; 6S only its price snapshot and live orders (the recorded shape).
  b.say(QI('CME:ESZ6', T0 + 2)); b.say(D('CME:ESZ6', 'I', 2, T0 + 2, 'I')); b.say(DE('CME:ESZ6'));
  b.say(QI('CME:6SZ6', T0 + 2)); b.say(D('CME:6SZ6', 'N', 3, T0 + 3, 'U'));
  await tick();
  assert.deepEqual(rebuilds(b), [], 'nothing is asked again before the first step');
  for (let i = 0; i < 20 && !rebuilds(b).length; i++) await tick();
  assert.deepEqual(rebuilds(b), ['rebuild:6SZ6'], 'only the market whose order book is not ready');
  assert.deepEqual(askedLines(logged), ['[desk] rithmic 0 s after resubscribed: asked again for CME:6SZ6 (order book)']);
  assert.equal(books(sf), 'ready/rebuilding');
  b.say(D('CME:6SZ6', 'I', 9, T0 + 4, 'I')); b.say(DE('CME:6SZ6')); await tick();
  assert.equal(books(sf), 'ready/ready', 'the answer to the second request completes the book');
  for (let i = 0; i < 20 && !recovery().length; i++) await tick();
  for (let i = 0; i < 6; i++) await tick(); // past the second step
  assert.deepEqual(rebuilds(b), ['rebuild:6SZ6'], 'nothing more once every book is ready');
  assert.deepEqual(recovery(), ['[desk] rithmic 0 s after resubscribed: price books ready 2/2; order books ready 2/2']);
  assert.equal(books(es), 'ready/ready');
});

test('asking again is bounded: one request per waiting market per step, then none', async t => {
  const { es, sf, b, logged } = await deskWithBridge(t, [20, 40]);
  b.sent.length = 0; outage(b);
  b.say(QI('CME:ESZ6', T0 + 2)); // ES: price snapshot only; 6S: nothing
  for (let i = 0; i < 12; i++) await tick();
  assert.deepEqual(rebuilds(b), ['rebuild:ESZ6', 'rebuild:6SZ6', 'rebuild:ESZ6', 'rebuild:6SZ6'], 'two steps, then no more');
  assert.equal(askedLines(logged)[0], '[desk] rithmic 0 s after resubscribed: asked again for CME:ESZ6 (order book), CME:6SZ6 (price book, order book)');
  assert.deepEqual([books(es), books(sf)], ['ready/empty', 'empty/empty'], 'a book without its snapshot is never shown ready');
});

test('nothing is asked again after a newer outage, once the bridge process has ended, or after the desk stop began', async t => {
  const { desk, b } = await deskWithBridge(t, [40]);
  b.sent.length = 0; outage(b); await tick();
  b.say(['S', 'reconnecting', 'disconnect', 'market-data']); // a newer outage: its own "resubscribed" arms the steps again
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(rebuilds(b), [], 'dropped at the newer outage');
  b.say(['S', 'connected', 'relogin', 'market-data']); b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']); await tick();
  desk.stopping = true;
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(rebuilds(b), [], 'none after the stop began');
  desk.stopping = false;
  b.say(['S', 'connected', 'resubscribed', 'books-rebuilding']); await tick();
  b.emit('exit', 10); // the process is gone: its markets are subscribed again by the next one
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(rebuilds(b), [], 'none once the bridge process has ended');
});

test('a market whose order-book snapshot is already arriving is not asked again (a second snapshot could interleave with it)', async t => {
  const { es, sf, b, logged } = await deskWithBridge(t, [40]);
  b.sent.length = 0; outage(b);
  // 6S: the snapshot's entries arrive but not yet its end (November 5: up to three minutes); ES: live orders only.
  b.say(QI('CME:6SZ6', T0 + 2)); b.say(D('CME:6SZ6', 'I', 5, T0 + 2, 'I'));
  b.say(QI('CME:ESZ6', T0 + 2)); b.say(D('CME:ESZ6', 'N', 6, T0 + 3, 'U'));
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(rebuilds(b), ['rebuild:ESZ6']);
  assert.deepEqual(askedLines(logged), ['[desk] rithmic 0 s after resubscribed: asked again for CME:ESZ6 (order book)']);
  b.say(DE('CME:6SZ6')); await tick();
  assert.deepEqual([books(es), books(sf)], ['ready/rebuilding', 'ready/ready']);
});
