// AI wingman: Schwab positions and executed trades, read-only (Kevin, 2026-11-15). The rules (src/core/wingman.mjs
// schwabPositions, schwabFills), the reader (server/desk/schwab-account.mjs), the three GETs it may make
// (server/desk/schwab.mjs) and the positions view (server/desk/wingman.mjs).
// Every account number, path id, balance, stock and trade here is made up, in the shape of Schwab's real replies as
// sampled on 2026-11-15 with every value hidden (field names and types only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closedTrips, schwabFills, schwabPositions, schwabTime } from '../src/core/wingman.mjs';
import { SchwabApi } from '../server/desk/schwab.mjs';
import { ACCOUNT_LIMITS, SchwabAccountReader, accountEnding } from '../server/desk/schwab-account.mjs';
import { VIEW_LIMITS, WingmanViews } from '../server/desk/wingman.mjs';
import { LIMITS } from '../server/desk/snapshot.mjs';

const MIN = 60e3, OPEN = Date.UTC(2026, 10, 11, 14, 30), NOW = OPEN + 60 * MIN; // 9:30 AM Central, Wednesday November 11, 2026
const stamp = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000'); // Schwab's time text
const cash = (amount, feeType) => ({ instrument: { assetType: 'CURRENCY', status: 'ACTIVE', symbol: 'CURRENCY_USD', description: 'USD currency', instrumentId: 1, closingPrice: 0 }, amount: Math.abs(amount), cost: -Math.abs(amount), ...(feeType ? { feeType } : {}) });
let nextId = 9000;
/** One executed trade as Schwab sends it: a security item (signed amount), fee items and a cash item. */
function trade(at, assetType, symbol, amount, price, effect, { fees = {}, orderId = 70000 + nextId, more = {}, type = 'TRADE', status = 'VALID', multiplier = 1 } = {}) {
  const instrument = assetType === 'FUTURE' ? { assetType, status: 'ACTIVE', symbol: symbol + ':XCME', uniformSymbol: symbol, description: 'A made-up future', instrumentId: 5, closingPrice: price, quoteSymbol: symbol, rootSymbol: symbol.slice(0, -3) }
    : { assetType, status: 'ACTIVE', symbol, description: 'A MADE UP CO', instrumentId: 4, closingPrice: price, ...more };
  return { activityId: ++nextId, time: stamp(at), accountNumber: '33334444', type, status, subAccount: 'MARGIN', tradeDate: stamp(at), orderId, netAmount: -amount * price * multiplier,
    transferItems: [...Object.entries(fees).map(([k, v]) => cash(v, k)), cash(0), { instrument, amount, cost: -amount * price * multiplier, price, positionEffect: effect }] };
}
const m = n => OPEN + n * MIN;
function madeUp() {
  nextId = 9000;
  const trades = [ // newest first, as Schwab sends them
    trade(m(40), 'EQUITY', 'OLDD', -50, 3, 'CLOSING'),                                             // closes a position opened before the window
    trade(m(35), 'FUTURE', '/MNQZ26', 1, 24990, 'CLOSING', { fees: { COMMISSION: 0.5, FUTURES_EXCHANGE_FEE: 0.12 }, multiplier: 2 }),
    trade(m(30), 'FUTURE', '/MNQZ26', -1, 25000, 'OPENING', { fees: { COMMISSION: 0.5, FUTURES_EXCHANGE_FEE: 0.12 }, multiplier: 2 }), // a short: 10 points x $2 = +20
    trade(m(28), 'EQUITY', 'BADD', 10, 1, 'OPENING', { status: 'INVALID' }), trade(m(27), 'EQUITY', 'DIVV', 1, 1, 'OPENING', { type: 'DIVIDEND_OR_INTEREST' }),
    trade(m(20), 'EQUITY', 'ZZZT', -500, 9.6, 'CLOSING', { fees: { COMMISSION: 0, SEC_FEE: 0.1, TAF_FEE: 0 } }),   // (9.6 - 10.2) x 500 = -300
    trade(m(11), 'EQUITY', 'ZZZT', 200, 10.5, 'OPENING', { orderId: 71111 }), trade(m(10), 'EQUITY', 'ZZZT', 300, 10, 'OPENING', { orderId: 71111 }), // one order, two fills
    trade(m(5), 'COLLECTIVE_INVESTMENT', 'YYYT', -200, 4, 'CLOSING', { fees: { SEC_FEE: 0.05 } }), // (4 - 5) x 200 = -200, opened yesterday
    trade(m(-22 * 60), 'COLLECTIVE_INVESTMENT', 'YYYT', 200, 5, 'OPENING'),
  ];
  const accounts = [
    { securitiesAccount: { type: 'CASH', accountNumber: '11112222', roundTrips: 0, isDayTrader: false, positions: [
      { shortQuantity: 0, averagePrice: 12.5, currentDayProfitLoss: 81.25, longQuantity: 100, instrument: { assetType: 'EQUITY', cusip: '000000001', symbol: 'ZZZT', netChange: 0.4 }, marketValue: 1331.25, averageLongPrice: 12.5, longOpenProfitLoss: 81.25 },
      { shortQuantity: 0, averagePrice: 1, longQuantity: 98765.43, instrument: { assetType: 'CASH_EQUIVALENT', cusip: '000000002', symbol: 'SWEEP', type: 'SWEEP_VEHICLE' }, marketValue: 98765.43 }],
      initialBalances: { cashBalance: 98765.43, accountValue: 123456.78 }, currentBalances: { cashBalance: 98765.43, liquidationValue: 123456.78, totalCash: 98765.43 }, projectedBalances: { cashAvailableForTrading: 98765.43 } },
      aggregatedBalance: { currentLiquidationValue: 123456.78, liquidationValue: 123456.78 } },
    { securitiesAccount: { type: 'MARGIN', accountNumber: '33334444', roundTrips: 3, isDayTrader: true, positions: [
      { shortQuantity: 2, averagePrice: 25001.5, longQuantity: 0, instrument: { assetType: 'FUTURE', symbol: '/MNQZ26', netChange: -3 }, marketValue: -55555.55 }],
      currentBalances: { buyingPower: 55555.55, equity: 44444.44 } }, aggregatedBalance: { liquidationValue: 44444.44 } },
    { securitiesAccount: { type: 'MARGIN', accountNumber: '55556666', currentBalances: { buyingPower: 77777.77 } }, aggregatedBalance: { liquidationValue: 77777.77 } }, // no positions: the field is absent
  ];
  const numbers = [{ accountNumber: '11112222', hashValue: 'HASHAAAA' + 'A'.repeat(56) }, { accountNumber: '33334444', hashValue: 'HASHBBBB' + 'B'.repeat(56) }, { accountNumber: '55556666', hashValue: 'HASHCCCC' + 'C'.repeat(56) }];
  return { trades, accounts, numbers };
}
const SECRETS = /11112222|33334444|55556666|HASH[ABC]|98765|123456|55555|44444|77777|accountNumber|hashValue|orderId|activityId|cusip|71111|cashBalance|Balances|aggregatedBalance|liquidationValue|buyingPower|marketValue|isDayTrader|roundTrips/;

test('rules: positions and fills from Schwab\'s replies; a closing fill never opens a trade; nothing that names an account survives', () => {
  const { trades, accounts } = madeUp();
  assert.equal(schwabTime('2026-11-13T19:39:15+0000'), Date.UTC(2026, 10, 13, 19, 39, 15)); assert.equal(schwabTime('2026-11-13T13:39:15-0600'), Date.UTC(2026, 10, 13, 19, 39, 15)); assert.equal(schwabTime('nonsense'), null);
  const positions = schwabPositions(accounts);
  assert.deepEqual(positions, [{ symbol: '/MNQZ26', kind: 'future', quantity: -2, averagePrice: 25001.5 }, { symbol: 'ZZZT', kind: 'stock', quantity: 100, averagePrice: 12.5 }], 'the cash sweep is not a position; a short is negative');
  assert.deepEqual([schwabPositions(null), schwabPositions([{}]), schwabPositions([{ securitiesAccount: { positions: [{ longQuantity: 0, shortQuantity: 0, instrument: { assetType: 'EQUITY', symbol: 'GONE' } }] } }])], [[], [], []]);
  const fills = schwabFills(trades, 'a1');
  assert.deepEqual(fills.map(f => [f.symbol, f.kind, f.side, f.qty, f.price, f.commission, f.closing, f.multiplier ?? null]), [
    ['YYYT', 'stock', 1, 200, 5, 0, false, 1], ['YYYT', 'stock', -1, 200, 4, 0.05, true, 1], ['ZZZT', 'stock', 1, 300, 10, 0, false, 1], ['ZZZT', 'stock', 1, 200, 10.5, 0, false, 1], ['ZZZT', 'stock', -1, 500, 9.6, 0.1, true, 1],
    ['/MNQZ26', 'future', -1, 1, 25000, 0.62, false, 2], ['/MNQZ26', 'future', 1, 1, 24990, 0.62, true, 2], ['OLDD', 'stock', -1, 50, 3, 0, true, 1]], 'oldest first; the invalid one and the dividend are not fills');
  assert.equal(fills.every(f => f.account === 'a1' && f.time > 0), true);
  // A future the desk's product list does not have: the multiplier is worked from the fill itself, or left unknown.
  const odd = schwabFills([trade(m(1), 'FUTURE', '/QQXZ26', 2, 100, 'OPENING', { multiplier: 25 })])[0]; assert.equal(odd.multiplier, 25);
  const none = schwabFills([{ ...trade(m(1), 'FUTURE', '/QQXZ26', 2, 100, 'OPENING'), transferItems: [{ instrument: { assetType: 'FUTURE', quoteSymbol: '/QQXZ26', rootSymbol: '/QQX' }, amount: 2, price: 100, positionEffect: 'OPENING' }] }])[0]; assert.equal('multiplier' in none, false);
  assert.deepEqual([schwabFills(null), schwabFills([{ type: 'TRADE', time: 'x', transferItems: [] }])], [[], []]);
  const { trips, open, orphans } = closedTrips(fills);
  assert.deepEqual(trips.map(t => [t.symbol, t.direction, t.qty, Math.round(t.pnl * 100) / 100, Math.round(t.net * 100) / 100, t.fills]), [['YYYT', 1, 200, -200, -200.05, 2], ['ZZZT', 1, 500, -300, -300.1, 3], ['/MNQZ26', -1, 1, 20, 18.76, 2]]);
  assert.deepEqual([open, orphans.map(o => [o.symbol, o.qty])], [[], [['OLDD', 50]]], 'the close of a position opened before the window is set aside, never turned into a short');
  // A closing fill larger than what is open closes that and sets the rest aside (it does not reverse).
  const over = closedTrips([{ time: 1, symbol: 'ZZZT', side: 1, qty: 100, price: 10, commission: 0, multiplier: 1, currency: 'USD' }, { time: 2, symbol: 'ZZZT', side: -1, qty: 150, price: 11, commission: 0, closing: true, multiplier: 1, currency: 'USD' }]);
  assert.deepEqual([over.trips.map(t => [t.qty, t.pnl]), over.orphans.map(o => o.qty), over.open], [[[100, 100]], [50], []]);
  assert.equal(SECRETS.test(JSON.stringify({ positions, fills, trips })), false);
});

test('the three Schwab addresses the desk may read: GET only, the path id in the path, nothing else', async () => {
  const asked = [], api = new SchwabApi({ accessToken: async () => 'T', renew: async () => {} }, { fetch: async (url, o) => { asked.push([url, o.method ?? 'GET', Object.keys(o).sort().join(',')]); return { status: 200, ok: true, json: async () => [] }; }, urls: { api: 'https://schwab.test' } });
  await api.accountNumbers(); await api.accountsWithPositions(); await api.accountTrades('HASH/X', Date.UTC(2026, 10, 1), Date.UTC(2026, 10, 11, 15, 30));
  assert.deepEqual(asked, [['https://schwab.test/trader/v1/accounts/accountNumbers', 'GET', 'headers,redirect'], ['https://schwab.test/trader/v1/accounts?fields=positions', 'GET', 'headers,redirect'],
    ['https://schwab.test/trader/v1/accounts/HASH%2FX/transactions?startDate=2026-11-01T00%3A00%3A00.000Z&endDate=2026-11-11T15%3A30%3A00.000Z&types=TRADE', 'GET', 'headers,redirect']]);
  const verbs = Object.getOwnPropertyNames(SchwabApi.prototype).filter(n => /^(post|put|patch|delete|send|request)$/i.test(n)); assert.deepEqual(verbs, [], 'the client can only GET');
});

/** The real reader over a pretend Schwab, and the views over it. */
async function world({ waitMs = 40 } = {}) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-wingman-schwab-')), clock = { now: NOW }, w = { clock, runtime, connected: true, calls: [], fail: null, logs: [], ...madeUp() };
  await mkdir(join(runtime, 'desk'), { recursive: true });
  await writeFile(join(runtime, 'desk', 'kevin-rules.md'), '## Stocks\n- Risk per trade: $250.\n- Position cap $25,000. Target 2:1.\n- Done for the day: -$500, counted on closed trades only.\n');
  const api = { accountNumbers: async () => { await w.gate; w.calls.push('ids'); if (w.fail) throw Error(w.fail); return w.numbers; }, accountsWithPositions: async () => { await w.gate; w.calls.push('positions'); if (w.fail) throw Error(w.fail); return w.accounts; },
    accountTrades: async (id, from, to) => { w.calls.push('trades ' + id.slice(0, 8) + ' ' + Math.round((to - from) / 86400e3) + 'd'); if (w.fail) throw Error(w.fail); return id.startsWith('HASHBBBB') ? w.trades : []; } };
  w.reader = new SchwabAccountReader({ api: () => api, connected: () => w.connected, only: () => w.only ?? null, now: () => clock.now, log: t => w.logs.push(t), tickMs: 3600e3 });
  w.views = new WingmanViews({ desk: { runtime, schwabAccount: w.reader }, now: () => clock.now, positionsWaitMs: waitMs });
  w.waits = 0; const settled = w.reader.settled.bind(w.reader); w.reader.settled = ms => { w.waits++; return settled(ms); }; // how often a view waited for a read
  w.settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };
  w.close = async () => { w.views.stop(); w.reader.stop(); await rm(runtime, { recursive: true, force: true }); };
  return w;
}

test('reader and view: positions, today\'s fills and the closed result against the daily stop; read only while watched, at its own pace; no account detail', async () => {
  const w = await world();
  try {
    const { views, reader, clock } = w;
    assert.deepEqual([reader.timer, w.calls], [null, []], 'nothing is asked until something watches');
    let open; w.gate = new Promise(r => { open = r; }); // Schwab has not answered yet, and does not inside the view's wait (40 ms here, 8 s on the desk)
    const first = (await views.build('positions')).sections; assert.equal(w.waits, 1);
    assert.deepEqual([first.positions.state, first.positions.reason, first.positions.data, first.fills.state, first.fills.data], ['warming', 'reader-starting', null, 'warming', null]); assert.match(first.fills.warnings[0], /ask again in a few seconds/);
    open(); w.gate = null; await w.settle();
    assert.deepEqual(w.calls, ['positions', 'ids', 'trades HASHAAAA 10d', 'trades HASHBBBB 10d', 'trades HASHCCCC 10d']);
    const body = await views.build('positions'), { positions: p, fills: f } = body.sections, text = JSON.stringify(body);
    assert.deepEqual([p.state, p.reason, p.dataTimeMs, p.dataTimeCT, p.data.count, p.data.accountsRead], ['ok', null, NOW, 'Wed 2026-11-11 9:30:00 AM CT', 2, 3]);
    assert.deepEqual(p.data.rows, [{ symbol: '/MNQZ26', kind: 'future', quantity: -2, averagePrice: 25001.5 }, { symbol: 'ZZZT', kind: 'stock', quantity: 100, averagePrice: 12.5 }]);
    assert.deepEqual([f.state, f.dataTimeMs, f.data.dayCT, f.data.fillsToday, f.data.fills.length, f.data.closedTrades.length], ['ok', NOW, '2026-11-11', 7, 7, 3]);
    assert.deepEqual(f.data.fills[0], { atMs: m(40), atCT: 'Wed 2026-11-11 9:10:00 AM CT', symbol: 'OLDD', kind: 'stock', side: 'sell', qty: 50, price: 3, fees: 0, effect: 'closing' });
    assert.deepEqual(f.data.fills.slice(-2).map(x => [x.symbol, x.side, x.qty, x.price, x.effect, x.atCT]), [['ZZZT', 'buy', 300, 10, 'opening', 'Wed 2026-11-11 8:40:00 AM CT'], ['YYYT', 'sell', 200, 4, 'closing', 'Wed 2026-11-11 8:35:00 AM CT']], 'yesterday\'s buy is not a fill of today');
    assert.deepEqual(f.data.closedTrades.map(t => [t.symbol, t.kind, t.direction, t.qty, t.entry, t.exit, t.result, t.net, t.exitCT]), [['/MNQZ26', 'future', 'short', 1, 25000, 24990, 20, 18.76, 'Wed 2026-11-11 9:05:00 AM CT'], ['ZZZT', 'stock', 'long', 500, 10.2, 9.6, -300, -300.1, 'Wed 2026-11-11 8:50:00 AM CT'], ['YYYT', 'stock', 'long', 200, 5, 4, -200, -200.05, 'Wed 2026-11-11 8:35:00 AM CT']]);
    // Stocks: -200 and -300 closed = -500 before fees: at the daily stop. The future's +20 is shown apart and not counted against it.
    assert.deepEqual([f.data.stocksToday.closedTrades, f.data.stocksToday.gross, f.data.stocksToday.net, f.data.stocksToday.dailyStop, f.data.stocksToday.stopReached, f.data.stocksToday.roomLeft, f.data.stocksToday.losses], [2, -500, -500.15, -500, true, -0.15, 2]);
    assert.deepEqual([f.data.futuresToday.closedTrades, f.data.futuresToday.gross, f.data.futuresToday.net, f.data.futuresToday.dailyStop, f.data.futuresToday.stopReached], [1, 20, 18.76, null, null]);
    assert.ok(f.warnings.some(x => /^Stocks: today's closed trades are at or past the daily stop in the rules file \(-500\)/.test(x)) && f.warnings.some(x => /1 closing fill\(s\) today \(OLDD\) closed a position opened more than 10 days ago/.test(x)) && f.warnings.some(x => /futures results are shown apart/.test(x)));
    assert.match(f.data.meaning, /closed trades only: an open losing position is not in it/);
    assert.equal(SECRETS.test(text), false, 'no account number, path id, balance, order id or market value in the reply'); assert.ok(Buffer.byteLength(text) < LIMITS.responseBytes / 2);
    // Its own pace: positions every 15 s, trades every 30 s, the path ids once a day.
    const before = w.calls.length; clock.now += 5000; await reader.tick(); assert.equal(w.calls.length, before);
    clock.now += 10e3; await reader.tick(); assert.deepEqual(w.calls.slice(before), ['positions']);
    clock.now += 15e3; await reader.tick(); assert.deepEqual(w.calls.slice(before + 1), ['positions', 'trades HASHAAAA 10d', 'trades HASHBBBB 10d', 'trades HASHCCCC 10d'], 'the ids are not asked again today');
    // Schwab refuses: the last read stands, marked stale with its time, in plain words; the path id is never logged.
    w.fail = 'http-403'; clock.now += 30e3; await reader.tick();
    const refused = (await views.build('positions')).sections;
    assert.deepEqual([refused.positions.state, refused.positions.reason, refused.positions.data.count, refused.positions.ageMs, refused.fills.state], ['stale', 'schwab-not-answering', 2, 30e3, 'stale']); assert.match(refused.positions.warnings[0], /^Schwab: Schwab refused the read \(the app may not be approved to read accounts\)\./);
    assert.deepEqual(w.logs, ['[schwab account] positions not read: Schwab refused the read (the app may not be approved to read accounts)', '[schwab account] trades not read: Schwab refused the read (the app may not be approved to read accounts)']);
    w.fail = null; w.connected = false; clock.now += 20e3; await reader.tick(); assert.match((await views.build('positions')).sections.fills.warnings[0], /Schwab is not connected/);
    w.connected = true; clock.now += 20e3; await reader.tick(); assert.equal((await views.build('positions')).sections.positions.state, 'ok');
    // A read that stops arriving goes stale by itself; the watch ends three minutes after the last read.
    clock.now += ACCOUNT_LIMITS.staleMs + 1000; const old = (await views.build('positions')).sections.positions; assert.deepEqual([old.state, old.reason], ['stale', 'read-older-than-limit']);
    clock.now += 181e3; views.sweep(); assert.deepEqual([reader.watchers.size, reader.timer], [0, null], 'nothing watching: Schwab is not asked');
  } finally { await w.close(); }
});

test('a desk never signed in to accounts, and a rules file with no daily stop, are said plainly', async () => {
  const w = await world();
  try {
    w.fail = 'http-401'; await w.views.build('positions'); await w.settle();
    const s = (await w.views.build('positions')).sections;
    assert.deepEqual([s.positions.state, s.positions.reason, s.positions.data, s.fills.state, s.fills.data], ['unavailable', 'schwab-not-answering', null, 'unavailable', null]);
    await writeFile(join(w.runtime, 'desk', 'kevin-rules.md'), '## Stocks\n- Risk per trade: $250.\n'); w.fail = null; w.clock.now += 20e3; await w.reader.tick();
    const f = (await w.views.build('positions')).sections.fills;
    assert.deepEqual([f.state, f.data.stocksToday.gross, f.data.stocksToday.dailyStop, f.data.stocksToday.stopReached], ['ok', -500, null, null]); assert.ok(f.warnings.some(x => /does not state the daily stop \(not written yet\)/.test(x)));
    const none = new WingmanViews({ desk: { runtime: w.runtime }, now: () => w.clock.now }), off = (await none.build('positions')).sections; assert.deepEqual([off.positions.reason, off.fills.reason], ['no-account-reader', 'no-account-reader']);
  } finally { await w.close(); }
});

test('one account only (Kevin: "only the IRA account"): the others are never read into anything, and a missing choice shows nothing', async () => {
  assert.deepEqual([accountEnding('633'), accountEnding(' 2222 '), accountEnding(''), accountEnding(null), accountEnding(633), accountEnding('6'), accountEnding('63x'), accountEnding('123456789')], ['633', '2222', null, null, null, null, null, null]);
  const w = await world();
  try {
    const { views, reader, clock } = w, read = async () => { clock.now += 31e3; await reader.tick(); return (await views.build('positions')).sections; };
    // The trading account only: its future, its fills; the other account's stock position is not there.
    w.only = '4444'; await views.build('positions'); await w.settle();
    let s = (await views.build('positions')).sections;
    assert.deepEqual(w.calls, ['positions', 'ids', 'trades HASHBBBB 10d'], 'the other two accounts are never asked for their trades');
    assert.deepEqual([s.positions.state, s.positions.data.accountsRead, s.positions.data.scope, s.positions.data.rows.map(r => r.symbol), s.fills.data.fillsToday, s.fills.data.stocksToday.gross, s.fills.data.scope], ['ok', 1, 'one account, chosen by Kevin', ['/MNQZ26'], 7, -500, 'one account, chosen by Kevin']);
    // The choice changes to the account that only holds a stock: everything read under the old choice is forgotten at once.
    w.only = '2222'; s = await read();
    assert.deepEqual([s.positions.data.rows.map(r => r.symbol), s.positions.data.accountsRead, s.fills.state, s.fills.data.fillsToday, s.fills.data.closedTrades, s.fills.data.stocksToday.closedTrades, s.fills.data.stocksToday.stopReached], [['ZZZT'], 1, 'ok', 0, [], 0, null]);
    assert.deepEqual(w.calls.slice(3), ['positions', 'ids', 'trades HASHAAAA 10d']);
    // An ending no linked account has: nothing is shown, in plain words; the other accounts are not used in its place.
    w.only = '9999'; const before = w.calls.length; s = await read();
    assert.deepEqual([s.positions.state, s.positions.reason, s.positions.data, s.fills.state, s.fills.data], ['unavailable', 'schwab-not-answering', null, 'unavailable', null]);
    assert.match(s.positions.warnings[0], /the one Schwab account Kevin chose is not among the linked accounts, so nothing is shown/); assert.deepEqual(w.calls.slice(before), ['positions', 'ids'], 'no trades are asked for');
    assert.equal(/9999|4444|2222/.test(JSON.stringify(s) + w.logs.join(' ')), false, 'the ending is never echoed to a reply or the log');
    // No choice: every linked account, said so.
    w.only = null; s = await read(); assert.deepEqual([s.positions.data.accountsRead, s.positions.data.scope, s.positions.data.count], [3, 'every linked account', 2]);
    assert.equal(SECRETS.test(JSON.stringify(s)), false);
  } finally { await w.close(); }
});

test('the first ask after a quiet spell waits for the reads it woke and answers fresh; it adds no request and does not wait when there is nothing to wait for', async () => {
  const w = await world({ waitMs: 5000 });
  try {
    const { views, reader, clock } = w, round = ['positions', 'ids', 'trades HASHAAAA 10d', 'trades HASHBBBB 10d', 'trades HASHCCCC 10d'], again = round.filter(c => c !== 'ids');
    const slowly = () => { w.gate = new Promise(r => setTimeout(r, 30)); }, ask = async () => (await views.build('positions')).sections;
    assert.equal(VIEW_LIMITS.positionsWaitMs, 8000);
    // The very first ask: nothing held. Schwab answers 30 ms later; the view waits for it instead of answering "warming".
    slowly(); let s = await ask();
    assert.deepEqual([s.positions.state, s.positions.dataTimeMs, s.positions.data.count, s.fills.state, s.fills.dataTimeMs, s.fills.data.fillsToday, w.waits], ['ok', NOW, 2, 'ok', NOW, 7, 1]);
    assert.deepEqual(w.calls, round, 'only the reads the reader makes anyway when it is woken');
    // Asked again while fresh: no wait, no request.
    clock.now += 5000; s = await ask(); assert.deepEqual([s.positions.state, s.positions.ageMs, w.waits, w.calls.length], ['ok', 5000, 1, round.length]);
    // The watch ends; four minutes pass with nothing asked. The next first ask is fresh, where it used to answer with the old read.
    clock.now += 181e3; views.sweep(); assert.equal(reader.timer, null); clock.now += 60e3; const woke = clock.now;
    slowly(); const body = await views.build('positions'); s = body.sections;
    assert.deepEqual([s.positions.state, s.positions.reason, s.positions.dataTimeMs, s.positions.ageMs, s.fills.state, s.fills.dataTimeMs, w.waits], ['ok', null, woke, 0, 'ok', woke, 2]);
    assert.deepEqual([s.positions.warnings, body.freshness.status], [[], 'ok']); assert.deepEqual(w.calls.slice(round.length), again, 'one round, as any waking makes');
    assert.equal(SECRETS.test(JSON.stringify(body) + w.logs.join(' ')), false, 'still no account number, path id or balance in the reply or the log');
    // Schwab starts refusing while the reader runs: the old read is marked stale with Schwab's words, at once.
    w.gate = null; w.fail = 'http-403'; clock.now += 31e3; await reader.tick(); clock.now += ACCOUNT_LIMITS.staleMs; const n = w.calls.length;
    s = await ask(); assert.deepEqual([s.positions.state, s.positions.reason, w.waits, w.calls.length], ['stale', 'schwab-not-answering', 2, n], 'refusing: no wait');
    // The reader sleeps with that refusal noted. Schwab is answering again by the next first ask: it waits for the new try and is fresh.
    clock.now += 181e3; views.sweep(); w.fail = null; slowly(); s = await ask();
    assert.deepEqual([s.positions.state, s.positions.ageMs, s.fills.state, w.waits], ['ok', 0, 'ok', 3]);
    // Not connected at a first ask: said at once, nothing asked, no wait.
    clock.now += 181e3; views.sweep(); clock.now += 60e3; w.connected = false; const m = w.calls.length;
    s = await ask(); assert.deepEqual([s.positions.state, s.positions.reason, w.waits, w.calls.length], ['stale', 'schwab-not-answering', 3, m]); assert.match(s.positions.warnings[0], /Schwab is not connected/);
  } finally { await w.close(); }
});

test('a first ask that Schwab does not answer in time is answered as before, marked stale with the time of the old read', async () => {
  const w = await world({ waitMs: 40 });
  try {
    const { views, reader, clock } = w;
    await views.build('positions'); const read = clock.now; clock.now += 181e3; views.sweep(); clock.now += 60e3;
    let open; w.gate = new Promise(r => { open = r; }); const t0 = performance.now(), s = (await views.build('positions')).sections, took = performance.now() - t0;
    assert.deepEqual([s.positions.state, s.positions.reason, s.positions.dataTimeMs, s.fills.state, s.fills.reason, w.waits], ['stale', 'read-older-than-limit', read, 'stale', 'read-older-than-limit', 2]);
    assert.match(s.positions.warnings[0], /^Positions were last read at /); assert.ok(took >= 30 && took < 2000, 'it waited its short limit, then answered');
    assert.equal(reader.waiters.size, 0, 'nothing is left waiting'); open(); w.gate = null; await w.settle();
    assert.equal((await views.build('positions')).sections.positions.state, 'ok', 'the read lands for the next ask');
  } finally { await w.close(); }
});
