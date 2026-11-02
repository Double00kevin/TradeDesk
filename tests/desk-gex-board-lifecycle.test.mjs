// The futures-option board's life (Monday findings item 3, November 2, 2026): NQ option quotes were subscribed and recorded
// on Rithmic from Sunday's restart until 07:08 CT with nobody knowing which chart asked for them. A board of options on
// the future (OptionsBoard, source 'cme') starts for a futures market when the gamma mode is `cme`, or `auto` while the
// Schwab chain is unavailable. It now logs who started it (client, market, mode), stops when the automatic source returns
// to Schwab, and stops when the market has no watcher — unless the capture schedule keeps it because its last result was
// the market's gamma source (docs/OPTIONS.md §9). The desk service is a stub here: the board's requests, subscriptions and
// unsubscriptions are the stub's record; the rules are checked on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GexService } from '../server/desk/gex.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';

const ID = 'rithmic|CME:NQZ6';
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout'); await new Promise(r => setTimeout(r, 10)); } };
/** Six NQZ6 options (December 2026): what the Rithmic bridge's 'options' request answers in the stub. */
const ROWS = [26400, 26500, 26600].flatMap(k => ['C', 'P'].map(pc => ({ exchange: 'CME', symbol: 'NQZ6 ' + pc + k, putCall: pc, strike: k, expiration: '2026-12-18', expirationTime: '15:00', pointValue: 20, underlying: 'NQZ6' })));
function stub() {
  const sent = [], market = { inst: makeInstrument('CME', 'NQZ6'), lastTick: 26500 * 4, center: () => null, stats: {} }; // 26500.00 in 0.25 ticks
  return { markets: new Map([[ID, market]]), sources: new Map([['rithmic', { send: c => sent.push(c) }]]), sent, nextRequest: 1, sourceStatus: { rithmic: { state: 'connected' } },
    request: async (source, c) => (c.op === 'options' ? { instruments: ROWS } : { instruments: [] }), settings: { schwab: { chainSchedule: { enabled: true, maxSymbols: 6 } } } };
}
const schwabOk = () => ({ market: ID, source: 'schwab', status: 'ok', reason: 'chain 15:00:00 UTC · QQQ', levels: [], profile: [], computedAt: Date.now(), stamp: 'x' });
const subs = s => s.sent.filter(c => c.op === 'sub').map(c => c.sym).sort(), unsubs = s => s.sent.filter(c => c.op === 'unsub').map(c => c.sym).sort();
const client = n => ({ label: 'client #' + n + ' (connected 01:00:00 UTC)', send: () => {} });

test('mode auto with Schwab unavailable starts a board and logs client, market and mode; when the automatic source returns to Schwab the board stops, its subscriptions are released and the capture schedule does not keep it', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c1 = client(1); gex.add(c1, ID, 'auto');
  const r1 = await gex.refresh(ID, 'auto');
  assert.equal(r1.status, 'unavailable'); assert.match(r1.reason, /Schwab is not connected · options on NQZ6: /); assert.ok(gex.boards.has(ID)); // Schwab's refusal stays the published result while the board loads
  await until(() => gex.boards.get(ID)?.state === 'live');
  assert.deepEqual(subs(s), ROWS.map(r => r.symbol).sort(), 'the six option quotes are subscribed on the Rithmic source');
  assert.equal(logs[0], '[desk] gamma: options on NQZ6 (rithmic) board started for rithmic|CME:NQZ6 — mode auto (automatic: Schwab is not connected); watched by client #1 (connected 01:00:00 UTC); its option quotes are subscribed and recorded until it stops');
  // Schwab answers: the automatic source goes back to it, so the board stops and every option quote subscription is released.
  gex.fromSchwab = async () => schwabOk();
  const r2 = await gex.refresh(ID, 'auto');
  assert.equal(r2.source, 'schwab'); assert.equal(gex.boards.has(ID), false); assert.equal(gex.kept.has(ID), false);
  assert.deepEqual(unsubs(s), ROWS.map(r => r.symbol).sort());
  assert.equal(logs[1], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — the automatic source returned to Schwab (ok); its 6 option quote subscriptions are released');
  // Refreshing on Schwab again starts nothing.
  await gex.refresh(ID, 'auto'); assert.equal(gex.boards.has(ID), false); assert.equal(logs.length, 2);
  gex.close();
});

test('mode cme: the board stops when its last client stops watching (no result of its own yet → nothing for the capture schedule to keep)', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c2 = client(2); gex.add(c2, ID, 'cme');
  await gex.refresh(ID, 'cme'); await until(() => gex.boards.get(ID)?.state === 'live');
  assert.match(logs[0], /board started for rithmic\|CME:NQZ6 — mode cme; watched by client #2/);
  gex.remove(c2, ID);
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6);
  assert.equal(logs[1], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — the market is no longer watched (client #2 (connected 01:00:00 UTC) stopped watching); its 6 option quote subscriptions are released');
  gex.close();
});

test('mode cme with a result of its own: the capture schedule keeps the board after the last client leaves (logged), and stops it when the schedule is off or the market is removed', async () => {
  const s = stub(), gex = new GexService(s), logs = []; gex.log = l => logs.push(l);
  const c3 = client(3); gex.add(c3, ID, 'cme');
  await gex.refresh(ID, 'cme'); await until(() => gex.boards.get(ID)?.state === 'live');
  gex.kept.set(ID, 'cme'); // what noteKept records once the board's own computation succeeded for a watched market
  gex.remove(c3, ID);
  assert.ok(gex.boards.has(ID)); assert.equal(unsubs(s).length, 0);
  assert.equal(logs[1], '[desk] gamma: options on the future board kept for rithmic|CME:NQZ6 after client #3 (connected 01:00:00 UTC) stopped watching — the capture schedule keeps a board whose last result was the market\'s gamma source (settings.schwab.chainSchedule); it stops when the schedule is off, the source disconnects or the market is removed');
  // The schedule's own tick stops it when the source is down …
  s.sourceStatus.rithmic.state = 'reconnecting';
  await gex.captureTick(Date.now());
  assert.equal(gex.boards.has(ID), false); assert.equal(unsubs(s).length, 6);
  assert.equal(logs[2], '[desk] gamma: options on the future board stopped for rithmic|CME:NQZ6 — its source is not connected (the capture schedule starts it again once connected); its 6 option quote subscriptions are released');
  // … and with the schedule off, the last client leaving stops it at once.
  s.sourceStatus.rithmic.state = 'connected'; s.settings.schwab.chainSchedule.enabled = false;
  const c4 = client(4); gex.add(c4, ID, 'cme'); await gex.refresh(ID, 'cme'); await until(() => gex.boards.get(ID)?.state === 'live');
  gex.kept.set(ID, 'cme'); gex.remove(c4, ID);
  assert.equal(gex.boards.has(ID), false); assert.equal(gex.kept.has(ID), false);
  assert.match(logs.at(-1), /stopped for rithmic\|CME:NQZ6 — the market is no longer watched \(client #4/);
  gex.close();
});
