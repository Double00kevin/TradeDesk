// The futures-option board's life (Monday findings item 3, November 2, 2026): NQ option quotes were subscribed and recorded
// on Rithmic from Sunday's restart until 07:08 CT with nobody knowing which chart asked for them. A board of options on
// the future (OptionsBoard, source 'cme') starts for a futures market when the gamma mode is `cme`, or `auto` while the
// Schwab chain is unavailable. It now logs who started it (client, market, mode), stops when the automatic source returns
// to Schwab, and stops when the market has no watcher — unless the capture schedule keeps it, which it does only when the
// view's own mode is `cme` and the board's result was in use (docs/OPTIONS.md §9); a board `auto` fell back to is never
// kept. The desk service is a stub here: the board's requests, subscriptions and unsubscriptions are the stub's record;
// the rules are checked on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GexService } from '../server/desk/gex.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';

const ID = 'rithmic|CME:NQZ6';
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout'); await new Promise(r => setTimeout(r, 10)); } };
/** Six NQZ6 options (December 2026): what the Rithmic bridge's 'options' request answers in the stub. */
const ROWS = [26400, 26500, 26600].flatMap(k => ['C', 'P'].map(pc => ({ exchange: 'CME', symbol: 'NQZ6 ' + pc + k, putCall: pc, strike: k, expiration: '2026-12-18', expirationTime: '15:00', pointValue: 20, underlying: 'NQZ6' })));
/** Crude oil, a future with no ETF chain: options on the future are its only gamma source. */
const CL = 'rithmic|NYMEX:CLZ6', CL_ROWS = [69, 70, 71].flatMap(k => ['C', 'P'].map(pc => ({ exchange: 'NYMEX', symbol: 'CLZ6 ' + pc + k, putCall: pc, strike: k, expiration: '2026-11-17', expirationTime: '14:30', pointValue: 1000, underlying: 'CLZ6' })));
function stub() {
  const sent = [], market = { inst: makeInstrument('CME', 'NQZ6'), lastTick: 26500 * 4, center: () => null, stats: {} }; // 26500.00 in 0.25 ticks
  const cl = { inst: makeInstrument('NYMEX', 'CLZ6'), lastTick: 7000, center: () => null, stats: {} }; // 70.00 in 0.01 ticks
  return { markets: new Map([[ID, market], [CL, cl]]), sources: new Map([['rithmic', { send: c => sent.push(c) }]]), sent, nextRequest: 1, sourceStatus: { rithmic: { state: 'connected' } },
    request: async (source, c) => (c.op === 'options' ? { instruments: c.product === 'CL' || c.product?.startsWith('LO') ? CL_ROWS : ROWS } : { instruments: [] }), settings: { schwab: { chainSchedule: { enabled: true, maxSymbols: 6 } } } };
}
const schwabOk = () => ({ market: ID, source: 'schwab', status: 'ok', reason: 'chain 15:00:00 UTC · QQQ', levels: [], profile: [], computedAt: Date.now(), stamp: 'x' });
/** What a live board computes once its quotes and open interest are in: an ok result from options on the future (the pricing itself is tested in desk-gex.test.mjs). */
const cmeOk = board => { board.compute = () => ({ market: ID, source: 'cme', status: 'ok', reason: '6 options priced', levels: [], profile: [], computedAt: Date.now(), capturedAt: Date.now() }); };
const subs = s => s.sent.filter(c => c.op === 'sub').map(c => c.sym), unsubs = s => s.sent.filter(c => c.op === 'unsub').map(c => c.sym).sort();
const client = n => ({ label: 'client #' + n + ' (connected 01:00:00 UTC)', send: () => {} });
async function started(gex, s, c, mode) { gex.add(c, ID, mode); await gex.refresh(ID, mode); await until(() => gex.boards.get(ID)?.state === 'live'); assert.deepEqual(subs(s).slice(-6).sort(), ROWS.map(r => r.symbol).sort()); }

test('mode auto with Schwab unavailable starts a board and logs client, market and mode; when the automatic source returns to Schwab the board stops, its subscriptions are released and the capture schedule does not keep it', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c1 = client(1); gex.add(c1, ID, 'auto');
  const r1 = await gex.refresh(ID, 'auto');
  assert.equal(r1.status, 'unavailable'); assert.match(r1.reason, /Schwab is not connected · options on NQZ6: /); assert.ok(gex.boards.has(ID)); // Schwab's refusal stays the published result while the board loads
  await until(() => gex.boards.get(ID)?.state === 'live');
  assert.deepEqual(subs(s).sort(), ROWS.map(r => r.symbol).sort(), 'the six option quotes are subscribed on the Rithmic source');
  assert.equal(logs[0], '[desk] gamma: options on NQZ6 (rithmic) board started for rithmic|CME:NQZ6 — mode auto (automatic: Schwab is not connected); watched by client #1 (connected 01:00:00 UTC); its option quotes are subscribed and recorded until it stops');
  // Schwab answers: the automatic source goes back to it, so the board stops and every option quote subscription is released.
  gex.fromSchwab = async () => schwabOk();
  const r2 = await gex.refresh(ID, 'auto');
  assert.equal(r2.source, 'schwab'); assert.equal(gex.boards.has(ID), false); assert.equal(gex.kept.has(ID), false);
  assert.deepEqual(unsubs(s), ROWS.map(r => r.symbol).sort());
  assert.equal(logs[1], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — the automatic source returned to Schwab (ok); its 6 option quote subscriptions are released');
  // Refreshing on Schwab again starts nothing.
  await gex.refresh(ID, 'auto'); assert.equal(gex.boards.has(ID), false); assert.equal(logs.length, 2);
  gex.close(); assert.equal(logs.length, 2, 'nothing left to stop at desk stop');
});

test('mode auto: a board whose own result is in use (Schwab still unavailable) is never kept by the capture schedule — it stops with its last watcher (the Sunday-night NQ case)', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c = client(5); await started(gex, s, c, 'auto');
  cmeOk(gex.boards.get(ID));
  const r = await gex.refresh(ID, 'auto');
  assert.equal(r.source, 'cme'); assert.equal(r.status, 'ok'); assert.equal(gex.kept.has(ID), false, 'an automatic fallback is not kept');
  gex.remove(c, ID);
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6);
  assert.match(logs.at(-1), /board stopped for rithmic\|CME:NQZ6 — the market is no longer watched \(client #5/);
  gex.close();
});

test('mode auto on a future with no ETF chain (crude oil): options on the future are its only source, so the board is still kept by the capture schedule after the last client leaves', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c = client(8); gex.add(c, CL, 'auto');
  const r0 = await gex.refresh(CL, 'auto'); assert.equal(r0.source, 'cme'); // no Schwab alternative was tried: the result is the board's own
  await until(() => gex.boards.get(CL)?.state === 'live');
  assert.match(logs[0], /options on CLZ6 \(rithmic\) board started for rithmic\|NYMEX:CLZ6 — mode auto; watched by client #8/);
  const board = gex.boards.get(CL); board.compute = () => ({ market: CL, source: 'cme', status: 'ok', reason: '6 options priced', levels: [], profile: [], computedAt: Date.now(), capturedAt: Date.now() });
  const r = await gex.refresh(CL, 'auto'); assert.equal(r.status, 'ok'); assert.equal(gex.kept.get(CL), 'cme');
  gex.remove(c, CL);
  assert.ok(gex.boards.has(CL)); assert.match(logs.at(-1), /board kept for rithmic\|NYMEX:CLZ6/);
  gex.close();
});

test('mode cme: the board stops when its last client stops watching (no result of its own yet → nothing for the capture schedule to keep)', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c2 = client(2); await started(gex, s, c2, 'cme');
  assert.match(logs[0], /board started for rithmic\|CME:NQZ6 — mode cme; watched by client #2/);
  gex.remove(c2, ID);
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6);
  assert.equal(logs[1], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — the market is no longer watched (client #2 (connected 01:00:00 UTC) stopped watching); its 6 option quote subscriptions are released');
  gex.close();
});

test('mode cme with a result of its own: the capture schedule keeps the board after the last client leaves (logged), and stops it when the source is down, or at once when the schedule is off; desk stop logs the boards it stops', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c3 = client(3); await started(gex, s, c3, 'cme');
  cmeOk(gex.boards.get(ID)); await gex.refresh(ID, 'cme'); // the view's own mode is cme and the board's result is in use → noteKept records the keep
  assert.equal(gex.kept.get(ID), 'cme');
  gex.remove(c3, ID);
  assert.ok(gex.boards.has(ID)); assert.equal(unsubs(s).length, 0);
  assert.equal(logs[1], '[desk] gamma: options on the future board kept for rithmic|CME:NQZ6 after client #3 (connected 01:00:00 UTC) stopped watching — the capture schedule keeps a board whose last result was the market\'s gamma source (settings.schwab.chainSchedule); it stops when the schedule is off, the source disconnects or the market is removed');
  // The schedule's own tick stops it when the source is down, but keeps the entry …
  s.sourceStatus.rithmic.state = 'reconnecting';
  await gex.captureTick(Date.now());
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6); assert.equal(gex.kept.get(ID), 'cme', 'a temporary disconnection keeps the schedule entry');
  assert.equal(logs[2], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — its source is not connected (the capture schedule starts it again once connected); its 6 option quote subscriptions are released');
  // … and starts the board again on the first tick after the source is back (Codex review of PR #130).
  s.sourceStatus.rithmic.state = 'connected';
  await gex.captureTick(Date.now()); await until(() => gex.boards.get(ID)?.state === 'live');
  assert.equal(subs(s).length, 12); assert.equal(gex.kept.get(ID), 'cme');
  assert.equal(logs[3], '[desk] gamma: options on NQZ6 (rithmic) board started for rithmic|CME:NQZ6 — mode cme; watched by no client (capture schedule); its option quotes are subscribed and recorded until it stops');
  // A market removed from the desk forgets the keep for good.
  s.markets.delete(ID); await gex.captureTick(Date.now());
  assert.equal(gex.boards.has(ID), false); assert.equal(gex.kept.has(ID), false); assert.match(logs.at(-1), /the market was removed from the desk/);
  s.markets.set(ID, { inst: makeInstrument('CME', 'NQZ6'), lastTick: 26500 * 4, center: () => null, stats: {} });
  // With the schedule off, the last client leaving stops it at once.
  s.settings.schwab.chainSchedule.enabled = false;
  const c4 = client(4); await started(gex, s, c4, 'cme');
  cmeOk(gex.boards.get(ID)); await gex.refresh(ID, 'cme'); assert.equal(gex.kept.get(ID), 'cme');
  gex.remove(c4, ID);
  assert.equal(gex.boards.has(ID), false); assert.equal(gex.kept.has(ID), false);
  assert.match(logs.at(-1), /stopped for rithmic\|CME:NQZ6 — the market is no longer watched \(client #4/);
  // Desk stop: a running board is stopped and the stop is logged.
  const c6 = client(6); await started(gex, s, c6, 'cme');
  gex.close();
  assert.equal(logs.at(-1), '[desk] gamma: 1 futures-option board stopped — desk stop'); assert.equal(gex.boards.size, 0);
});

test('switching a watched market to Schwab futures options stops its board of options on the future', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c7 = client(7); await started(gex, s, c7, 'cme');
  gex.add(c7, ID, 'schwab-fop'); await gex.refresh(ID, 'schwab-fop');
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6);
  assert.equal(logs[1], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — the gamma source changed to Schwab futures options; its 6 option quote subscriptions are released');
  gex.close();
});
