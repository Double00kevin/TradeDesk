// Currency pairs through Schwab as desk markets (Kevin, November 3, 2026). The replies and records below are Schwab's real ones of the morning of November 4
// (docs/handoff/2026-11-04-schwab-forex.md); the expected desk lines and tick counts are worked out from them by hand, not from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import { Market } from '../server/desk/market.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { GexService } from '../server/desk/gex.mjs';
import { Recorder, recordingKey } from '../server/desk/recorder.mjs';
import { SchwabSource, forexFields } from '../server/desk/schwab.mjs';
import { folderKey } from '../scripts/acceptance/lib/recording.mjs';
import { capabilityMatrix, featureState, regimeUnavailableText } from '../src/core/capabilities.mjs';
import { contractInfo, instrumentSpec, quantityUnit } from '../src/core/reference.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';
import { sessionStart, tradingDate, plainSessionStart, plainDateOfStart } from '../src/core/session.mjs';

const NOV4 = Date.UTC(2026, 10, 4, 14, 10), settle = (ms = 5) => new Promise(r => setTimeout(r, ms));
// GET /quotes, real.
const EUR = { assetMainType: 'FOREX', realtime: true, symbol: 'EUR/USD',
  quote: { '52WeekHigh': 1.127295, '52WeekLow': 1.118655, askPrice: 1.12583, askSize: 1000000, bidPrice: 1.12571, bidSize: 1000000, closePrice: 1.11847, highPrice: 1.127295, lastPrice: 1.12577, lastSize: 0, lowPrice: 1.118655, mark: 1.12577, netChange: 0.0073, netPercentChange: 0.65267732, openPrice: 1.118795, quoteTime: 1793801467036, securityStatus: 'Unknown', tick: 0, tickAmount: 0, totalVolume: 0, tradeTime: 1793801467036 },
  reference: { description: 'Euro/USDollar Spot', exchange: '!', exchangeName: 'GFT', isTradable: false } };
const JPY = { assetMainType: 'FOREX', realtime: true, symbol: 'USD/JPY', quote: { askPrice: 158.435, bidPrice: 158.422, closePrice: 158.654, highPrice: 158.7435, lastPrice: 158.4285, lowPrice: 157.3835, openPrice: 158.6865, quoteTime: 1793801467434, tradeTime: 1793801467434, totalVolume: 0, tick: 0, securityStatus: 'Unknown' }, reference: { description: 'USDollar/Japanese Yen Spot', exchangeName: 'GFT' } };
const TRY = { assetMainType: 'FOREX', realtime: true, symbol: 'USD/TRY', quote: { askPrice: 0, bidPrice: 0, lastPrice: 0, closePrice: 50.0053, totalVolume: 0, tick: 0 }, reference: { description: 'USDollar/New Turkish Lira', exchangeName: 'GFT' } };
// LEVELONE_FOREX, real: field 12 (close) and 16 are wrong, 15 differs from REST's open, 21 is 0 for USD/HKD.
const EUR_L1 = { 1: 1.12575, 2: 1.12588, 3: 1.125815, 4: 1000000, 5: 1000000, 6: 0, 7: 0, 8: 1793801468466, 9: 1793801468466, 10: 1.127295, 11: 1.118655, 12: 1.1599, 13: '!', 14: 'Euro/USDollar Spot', 15: 1.11876, 16: -0.034085, 17: 0, 18: 'GFT', 19: 2, 20: 'Unknown', 21: 0.00001, 22: 0, 23: '', 25: false, 26: '', 27: 1.127295, 28: 1.118655, 29: 1.125815, key: 'EUR/USD', delayed: false, assetMainType: 'FOREX' };

function source({ rows = { 'EUR/USD': EUR, 'USD/JPY': JPY, 'USD/TRY': TRY }, now = NOV4 } = {}) {
  const s = new SchwabSource({ store: new MemoryCredStore(), fetch: async () => { throw Error('no network in this test'); }, WebSocketImpl: null, log: () => {}, now: () => now });
  const stream = { subs: [], unsubs: [], subscribe(service, key, fields) { this.subs.push([service, key, fields]); }, unsubscribe(service, key) { this.unsubs.push([service, key]); }, subscribeMany() {}, unsubscribeMany() {}, close() {} };
  const lines = [], asked = []; s.stream = stream; s.onLine(l => lines.push(l));
  s.api.quotes = async syms => { asked.push(syms); const out = {}; for (const n of syms) { if (rows[n] === 'fail') throw Error('http-500'); if (rows[n]) out[n] = rows[n]; else (out.errors ??= { invalidSymbols: [] }).invalidSymbols.push(n); } return out; };
  return { s, stream, lines, asked };
}
const of = (lines, type) => lines.filter(l => l[0] === type);
const sub = async (x, sym, id = 5) => { x.s.send({ op: 'sub', id, ex: 'FX', sym }); await settle(); };

test('the instrument: the desk\'s own rule, so every price Schwab sends sits on the grid, after a restart and in a replay too', () => {
  const eur = makeInstrument('FX', 'EUR/USD'), jpy = makeInstrument('FX', 'USD/JPY'), gbpJpy = makeInstrument('FX', 'GBP/JPY'), huf = makeInstrument('FX', 'USD/HUF');
  assert.deepEqual([eur.tickSize, eur.priceDecimals, eur.type, eur.currency, eur.pointValue, eur.display, eur.group], [0.000005, 6, 'Forex', 'USD', 1, 'decimal', 'Forex']);
  assert.deepEqual([jpy.tickSize, jpy.priceDecimals, jpy.currency], [0.0005, 4, 'JPY']);
  assert.equal(gbpJpy.tickSize, 0.0005); assert.equal(huf.tickSize, 0.0005);
  // Real live prices, each on its grid and read back exactly: 1.125755 / 0.000005 = 225151; 158.4285 / 0.0005 = 316857. A real close of 1.340879 is the one that rounds, to 1.34088.
  for (const [inst, price, ticks] of [[eur, 1.125755, 225151], [eur, 1.127295, 225459], [jpy, 158.4285, 316857], [jpy, 158.7435, 317487], [huf, 322.4965, 644993]]) { assert.equal(Math.round(price / inst.tickSize), ticks, inst.symbol + ' ' + price); assert.equal((ticks * inst.tickSize).toFixed(inst.priceDecimals), price.toFixed(inst.priceDecimals)); }
  assert.equal(Math.round(1.340879 / eur.tickSize), 268176);
  // A real spread is a few dozen steps: EUR/USD 1.12571 to 1.12583 is 24, USD/JPY 158.422 to 158.435 is 26.
  assert.equal(Math.round((1.12583 - 1.12571) / eur.tickSize), 24); assert.equal(Math.round((158.435 - 158.422) / jpy.tickSize), 26);
  // Every tick count fits the tape's 32 bits for a price well beyond any real one.
  assert.ok(Math.round(20 / makeInstrument('FX', 'USD/MXN').tickSize) < 2 ** 31 && Math.round(20000 / makeInstrument('FX', 'USD/IDR').tickSize) < 2 ** 31);
  // Other exchanges are as they were.
  assert.deepEqual([makeInstrument('CME', 'ESZ6').tickSize, makeInstrument('US', 'SPY').tickSize, makeInstrument('NYMEX', 'PLF7').tickSize], [0.25, 0.01, 0.01]);
  assert.deepEqual([contractInfo('EUR/USD', { exchange: 'FX' }).kind, contractInfo('EUR/USD', { exchange: 'FX' }).status, contractInfo('EUR', { exchange: 'FX' }).status], ['pair', 'resolved', 'unknown']);
  assert.equal(quantityUnit(eur).unit, 'none'); assert.equal(instrumentSpec(jpy).priceUnit, 'JPY per USD');
});

test('the session: from 17:00 New York, Sunday to Friday; a weekend belongs to the session before it', () => {
  const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h + 5, m); // November: New York is UTC-5. November 4, 2026 is a Wednesday.
  assert.equal(new Date(plainSessionStart('FX', at(4, 9))).toISOString(), '2026-11-03T22:00:00.000Z'); assert.equal(plainDateOfStart('FX', plainSessionStart('FX', at(4, 9))), '2026-11-04');
  assert.equal(new Date(plainSessionStart('FX', at(4, 17))).toISOString(), '2026-11-04T22:00:00.000Z'); assert.equal(plainDateOfStart('FX', plainSessionStart('FX', at(4, 17))), '2026-11-05');
  assert.equal(new Date(plainSessionStart('FX', at(4, 16, 59))).toISOString(), '2026-11-03T22:00:00.000Z');
  // Friday's close at 17:00 opens nothing: Saturday still reads Thursday evening's session, and Sunday at 17:00 opens Monday's.
  assert.equal(new Date(plainSessionStart('FX', at(7, 12))).toISOString(), '2026-11-05T22:00:00.000Z');
  assert.equal(new Date(plainSessionStart('FX', at(8, 17))).toISOString(), '2026-11-08T22:00:00.000Z'); assert.equal(plainDateOfStart('FX', plainSessionStart('FX', at(8, 17))), '2026-11-09');
  // A market of a pair finds that session through its key.
  assert.equal(sessionStart('FX:EUR/USD', at(4, 9)), sessionStart('FX', at(4, 9))); assert.equal(tradingDate('FX:EUR/USD', at(4, 9)), '2026-11-04');
});

test('a market: real records become lines under FX:EUR/USD; the wrong close, the fake sizes and the empty volume never reach it', async () => {
  const x = source(); await sub(x, 'EUR/USD');
  assert.deepEqual(x.asked[0], ['EUR/USD']);
  assert.deepEqual(of(x.lines, 'ACK').at(-1), ['ACK', 5, 'sub', true, '']);
  assert.deepEqual(x.stream.subs.map(r => [r[0], r[1]]), [['LEVELONE_FOREX', 'EUR/USD']]);
  assert.deepEqual(of(x.lines, 'REF')[0][3].slice(0, 9), ['FX', 'EUR/USD', 'Euro/USDollar Spot', 'EUR/USD', 'Forex', '', '', 'USD', 1]);
  assert.equal(of(x.lines, 'INC').length, 0, 'the grid is the desk\'s own');
  const key = 'FX:EUR/USD', q = 1793801467036 * 1000;
  assert.deepEqual(of(x.lines, 'BB'), [['BB', key, 'B', 1.12571, 0, 0, 0, q, 'U'], ['BB', key, 'A', 1.12583, 0, 0, 0, q, 'U']], 'no size: Schwab says 1,000,000 for every pair');
  assert.deepEqual(of(x.lines, 'LP'), [['LP', key, 1.12577, q]]);
  assert.deepEqual([of(x.lines, 'HI')[0][2], of(x.lines, 'LO')[0][2], of(x.lines, 'OP')[0][2]], [1.127295, 1.118655, 1.118795]);
  assert.deepEqual(of(x.lines, 'SP').map(l => [l[1], l[2], l[3], l[4]]), [[key, 1.11847, 'previous-close', '2026-11-03']], 'the close from REST, with the day before it');
  assert.equal(of(x.lines, 'TV').length, 0, 'no volume line: Schwab\'s is always 0');
  assert.equal(of(x.lines, 'OI').length, 0);
  x.lines.length = 0;
  x.s.data('LEVELONE_FOREX', 1793801468500, [EUR_L1]);
  const t = 1793801468466 * 1000;
  assert.deepEqual(of(x.lines, 'BB'), [['BB', key, 'B', 1.12575, 0, 0, 0, t, 'U'], ['BB', key, 'A', 1.12588, 0, 0, 0, t, 'U']]);
  assert.deepEqual(of(x.lines, 'LP'), [['LP', key, 1.125815, t]]);
  assert.equal(of(x.lines, 'SP').length, 0, 'the stream\'s close of 1.1599 is not used'); assert.equal(of(x.lines, 'OP').length, 0, 'nor its open'); assert.equal(of(x.lines, 'TV').length, 0);
  assert.equal(x.lines.some(l => typeof l[1] === 'string' && l[1].startsWith('US:')), false);
  assert.deepEqual(forexFields(EUR_L1), { bid: 1.12575, ask: 1.12588, last: 1.125815, quoteTime: 1793801468466, tradeTime: 1793801468466, high: 1.127295, low: 1.118655, mark: 1.125815, delayed: false });
  assert.equal(x.s.facts.delayed['EUR/USD'], false); assert.equal(x.s.facts.quotes['EUR/USD'].status, undefined, 'Schwab always says Unknown');
});

test('a pair added while a poll is running has its open and close at once, and asks Schwab only once', async () => {
  const x = source(); await sub(x, 'USD/JPY'); x.lines.length = 0; x.asked.length = 0;
  x.s.polling = true; // another market's poll is out
  await sub(x, 'EUR/USD', 6);
  assert.deepEqual(x.asked, [['EUR/USD']]);
  const key = 'FX:EUR/USD', mine = t => x.lines.filter(l => l[0] === t && l[1] === key);
  assert.deepEqual(mine('OP').map(l => l[2]), [1.118795]); assert.deepEqual(mine('SP').map(l => [l[2], l[4]]), [[1.11847, '2026-11-03']]);
  assert.deepEqual([mine('HI')[0][2], mine('LO')[0][2], mine('LP')[0][2]], [1.127295, 1.118655, 1.12577]);
  // REF first, then prices.
  const order = x.lines.map(l => l[0]); assert.ok(order.indexOf('REF') < order.indexOf('OP'), order.join());
  // The market reads the real open and close on that first quote.
  const m = new Market(key, {}); for (const l of x.lines) if (l[1] === key) m.apply(l); assert.equal(m.stats.settle, 223694); assert.equal(m.stats.settleDate, '2026-11-03');
  // Schwab not answering: the ordinary poll is still asked for, once one is free.
  const y = source({ rows: { 'EUR/USD': 'fail' } }); let polls = 0; y.s.poll = async () => { polls++; }; await sub(y, 'EUR/USD'); assert.equal(polls, 1); assert.equal(y.lines.some(l => l[0] === 'OP'), false);
});

test('lines reach the real market on the right grid, with no size and no side invented', () => {
  const eur = new Market('FX:EUR/USD', {}), jpy = new Market('FX:USD/JPY', {}), x = source();
  x.s.named.set('EUR/USD', { key: 'FX:EUR/USD', exchange: 'FX', symbol: 'EUR/USD', root: 'EUR/USD' }); x.s.named.set('USD/JPY', { key: 'FX:USD/JPY', exchange: 'FX', symbol: 'USD/JPY', root: 'USD/JPY' }); x.s.subs.add('EUR/USD'); x.s.subs.add('USD/JPY');
  x.s.data('LEVELONE_FOREX', 1793801468500, [EUR_L1, { key: 'USD/JPY', 1: 158.422, 2: 158.435, 3: 158.4285, 8: 1793801469460, 9: 1793801469460, 10: 158.7435, 11: 157.3835 }]);
  for (const l of x.lines) (l[1] === 'FX:EUR/USD' ? eur : jpy).apply(l);
  assert.equal(eur.tape.tick[0], 225163); assert.equal(eur.bbo.bid, 225150); assert.equal(eur.bbo.ask, 225176); assert.equal(eur.tape.size[0], 0); assert.equal(eur.tape.flags[0], 4);
  assert.equal(jpy.tape.tick[0], 316857); assert.equal(jpy.bbo.bid, 316844);
  assert.equal(eur.stats.exchangeVolume ?? null, null);
});

test('while streaming, the open and close come from REST once a minute, dated by the pair\'s own session', async () => {
  const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h + 5, m); // New York, November
  const x = source({ now: at(4, 9) }); await sub(x, 'EUR/USD'); x.lines.length = 0;
  await x.s.pollPairs(); assert.deepEqual(x.lines, [], 'nothing new, nothing sent');
  x.s.api.quotes = async () => ({ 'EUR/USD': { ...EUR, quote: { ...EUR.quote, closePrice: 1.1201, openPrice: 1.1205 } } });
  await x.s.pollPairs();
  assert.deepEqual(of(x.lines, 'SP').map(l => [l[2], l[4]]), [[1.1201, '2026-11-03']]); assert.deepEqual(of(x.lines, 'OP').map(l => l[2]), [1.1205]);
  assert.equal(of(x.lines, 'BB').length, 0, 'the prices stay the stream\'s');
  // A value polled before the new session's first stream quote carries REST's time, not the stream's yesterday, so the market keeps it after it rolls.
  const back = source({ now: at(4, 9) }); await sub(back, 'EUR/USD'); back.s.data('LEVELONE_FOREX', at(4, 9), [{ key: 'EUR/USD', 8: at(4, 9), 9: at(4, 9) }]);
  back.s.api.quotes = async () => ({ 'EUR/USD': { ...EUR, quote: { ...EUR.quote, openPrice: 1.2, quoteTime: at(4, 9) - 5000 } } }); back.lines.length = 0; await back.s.pollPairs();
  assert.equal(of(back.lines, 'OP')[0][3], at(4, 9) * 1000, 'REST seconds behind the stream does not move the time back'); assert.equal(back.s.quote.get('EUR/USD').quoteTime, at(4, 9));
  const r = source({ now: at(4, 16, 59) }), market = new Market('FX:EUR/USD', {}); r.s.onLine(l => { if (l[1] === 'FX:EUR/USD') market.apply(l); }); await sub(r, 'EUR/USD');
  r.s.data('LEVELONE_FOREX', at(4, 16, 59), [{ key: 'EUR/USD', 3: 1.1258, 8: at(4, 16, 59), 9: at(4, 16, 59) }]); r.lines.length = 0;
  r.s.now = () => at(4, 17, 1); r.s.api.quotes = async () => ({ 'EUR/USD': { ...EUR, quote: { ...EUR.quote, openPrice: 1.13, quoteTime: at(4, 17, 1) } } }); await r.s.pollPairs();
  assert.deepEqual(of(r.lines, 'OP').map(l => [l[2], l[3]]), [[1.13, at(4, 17, 1) * 1000]]);
  // First seen between the end of the regular hours and the new day: undated, and still undated through Schwab's pause after the roll, when its
  // close is still yesterday's (recorded November 4: no prices from 17:00 to 18:00 New York, the new close first seen on the 18:00:35 poll). Dated 5 minutes past the pause.
  const y = source({ now: at(4, 16, 30) }); await sub(y, 'EUR/USD');
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, '']]);
  y.s.now = () => at(4, 17, 5); y.s.data('LEVELONE_FOREX', at(4, 17, 5), [{ key: 'EUR/USD', 3: 1.1258 }]);
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, '']], 'in the pause');
  y.s.now = () => at(4, 18, 1); y.s.data('LEVELONE_FOREX', at(4, 18, 1), [{ key: 'EUR/USD', 3: 1.12595 }]);
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, '']], 'prices are back, the new close not yet read');
  y.s.now = () => at(4, 18, 5); y.s.data('LEVELONE_FOREX', at(4, 18, 5), [{ key: 'EUR/USD', 3: 1.1259 }]);
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, ''], [1.11847, '2026-11-04']]);
  // First seen in the pause, then Schwab's new close arrives: that change is dated, not left blank.
  const p = source({ now: at(4, 17, 30) }); await sub(p, 'EUR/USD');
  assert.deepEqual(of(p.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, '']]);
  p.s.now = () => at(4, 18, 0); p.s.api.quotes = async () => ({ 'EUR/USD': { ...EUR, quote: { ...EUR.quote, closePrice: 1.12286, quoteTime: at(4, 18, 0) } } }); await p.s.pollPairs();
  assert.deepEqual(of(p.lines, 'SP').map(l => [l[2], l[4]]), [[1.11847, ''], [1.12286, '2026-11-04']]);
  // Stocks and futures are not asked; a stopped stream leaves it to the ordinary poll.
  const z = source(); z.s.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await settle(); z.asked.length = 0; await z.s.pollPairs(); assert.deepEqual(z.asked, []);
  const w = source(); await sub(w, 'EUR/USD'); w.s.stream = null; w.asked.length = 0; await w.s.pollPairs(); assert.deepEqual(w.asked, []);
});

test('polling, when the stream is down: the same lines, and no history asked for', async () => {
  const x = source(); x.s.stream = null; let histories = 0; x.s.api.history = async () => { histories++; return { candles: [] }; };
  await sub(x, 'EUR/USD');
  assert.equal(of(x.lines, 'LP')[0][1], 'FX:EUR/USD'); assert.equal(of(x.lines, 'SP')[0][2], 1.11847); assert.equal(of(x.lines, 'BB')[0][4], 0);
  await x.s.pollMinutes(); assert.equal(histories, 0); assert.equal(of(x.lines, 'TV').length, 0);
});

test('refused or quiet, each with its reason; removing a pair leaves the rest alone', async () => {
  const ack = x => of(x.lines, 'ACK').at(-1).slice(3);
  const a = source(); await sub(a, 'EUR'); assert.deepEqual(ack(a), [false, 'EUR is not a currency pair: write it as EUR/USD']); assert.equal(a.s.named.size, 0); assert.deepEqual(a.asked, []);
  const b = source(); await sub(b, 'EUR/MXN#'); assert.deepEqual(ack(b), [false, 'EUR/MXN# is not a currency pair: write it as EUR/USD']);
  const c = source(); await sub(c, 'XAU/USD'); assert.deepEqual(ack(c), [false, 'Schwab has no pair XAU/USD']); assert.equal(c.s.named.size, 0); assert.deepEqual(c.stream.subs, []);
  // A pair with zeros today can come alive: on the desk, and saying so.
  const d = source(); await sub(d, 'USD/TRY'); assert.deepEqual(ack(d), [true, 'Schwab had no live price for USD/TRY when this was added']); assert.equal(of(d.lines, 'BB').every(l => l[3] === null), true); assert.equal(of(d.lines, 'LP').length, 0); assert.equal(d.stream.subs.length, 1);
  // Schwab not answering: the grid is the desk's own, so it goes on.
  const e = source({ rows: { 'EUR/USD': 'fail' } }); await sub(e, 'EUR/USD'); assert.deepEqual(ack(e), [true, '']); assert.deepEqual(of(e.lines, 'REF')[0][3].slice(0, 2), ['FX', 'EUR/USD']); assert.equal(e.stream.subs.length, 1);
  // A price too large for the grid is refused, not wrapped to nonsense: 0.000005 × 2^31 is about 10,737.
  const big = source({ rows: { 'USD/XXX': { assetMainType: 'FOREX', symbol: 'USD/XXX', quote: { bidPrice: 89500, askPrice: 89510, lastPrice: 89505 }, reference: {} } } }); await sub(big, 'USD/XXX');
  assert.deepEqual(ack(big), [false, 'USD/XXX at 89510 is beyond the desk\'s price grid']); assert.equal(big.s.named.size, 0); assert.deepEqual(big.stream.subs, []);
  // Removed: its key goes, late records go nowhere, and a stock on the same connection is untouched.
  const f = source(); await sub(f, 'EUR/USD'); f.s.send({ op: 'sub', id: 6, ex: 'US', sym: 'SPY' }); await settle(); f.s.data('LEVELONE_FOREX', 1, [EUR_L1]);
  f.s.send({ op: 'unsub', id: 7, ex: 'FX', sym: 'EUR/USD' });
  assert.deepEqual(f.stream.unsubs, [['LEVELONE_FOREX', 'EUR/USD']]); assert.equal(f.s.subs.has('EUR/USD'), false); assert.equal(f.s.named.size, 0); assert.equal(f.s.subs.has('SPY'), true); assert.equal('EUR/USD' in f.s.facts.delayed, false);
  f.lines.length = 0; f.s.data('LEVELONE_FOREX', 2, [{ key: 'EUR/USD', 3: 1.2 }]); assert.deepEqual(f.lines, []);
  // Removed during Schwab's answer: nothing subscribes.
  const g = source(); g.s.send({ op: 'sub', id: 1, ex: 'FX', sym: 'EUR/USD' }); g.s.send({ op: 'unsub', id: 2, ex: 'FX', sym: 'EUR/USD' }); await settle(); assert.deepEqual(g.stream.subs, []); assert.equal(g.s.subs.size, 0);
  // A reconnect asks for it under its own service, and it has no book or chart service.
  const fresh = { asked: [], subscribe(service, key) { this.asked.push([service, key]); } }; const h = source(); await sub(h, 'EUR/USD'); h.s.subscribeLive(fresh, 'EUR/USD'); assert.deepEqual(fresh.asked, [['LEVELONE_FOREX', 'EUR/USD']]); assert.equal(h.s.liveService('EUR/USD'), 'LEVELONE_FOREX');
  h.s.facts.level2 = true; h.s.subscribeBooks('EUR/USD'); assert.equal(h.stream.subs.some(r => /BOOK/.test(r[0])), false);
  // A stock with a slash is still a stock, and a pair under US equities is still refused there.
  const i = source(); i.s.send({ op: 'sub', id: 1, ex: 'US', sym: 'EUR/USD' }); assert.deepEqual(ack(i), [false, 'equities and ETFs only (exchange US)']);
});

test('history answers at once with nothing, without asking Schwab; a contract\'s history is unchanged', async () => {
  const x = source(); let histories = 0; x.s.api.history = async () => { histories++; return { candles: [] }; }; x.s.send({ op: 'bars', id: 9, ex: 'FX', sym: 'EUR/USD', type: 'minute', start: 1, end: 2 });
  assert.deepEqual(of(x.lines, 'BARE')[0], ['BARE', 9, 'FX:EUR/USD', 0]); assert.equal(histories, 0);
  x.s.send({ op: 'bars', id: 10, ex: 'FX', sym: 'EUR', type: 'minute', start: 1, end: 2 }); assert.deepEqual(of(x.lines, 'BARE')[1], ['BARE', 10, 'FX:EUR', 7]);
  x.s.send({ op: 'bars', id: 11, ex: 'CME', sym: 'ESZ6', type: 'minute', start: 1, end: 2 }); await settle(); assert.equal(histories, 1);
  x.s.send({ op: 'trades', id: 12, ex: 'FX', sym: 'EUR/USD', start: 1, end: 0 }); assert.deepEqual(of(x.lines, 'HTE')[0], ['HTE', 12, 'FX:EUR/USD', 0]);
});

test('search: by code on either side, by the start of a pair; no # rows; under US equities a pair\'s row is its own market', async () => {
  const x = source(), said = []; const all = [{ symbol: 'EUR/USD', assetType: 'FOREX', exchange: 'GFT', description: 'Euro/USDollar Spot' }, { symbol: 'EUR/MXN#', assetType: 'FOREX', exchange: 'GFT', description: '(Commission)Euro/NewMexican' }, { symbol: 'EUR/CAD', assetType: 'FOREX', exchange: 'GFT', description: 'Euro/CanadianDollar Spot' }, { symbol: 'USD/JPY', assetType: 'FOREX', exchange: 'GFT', description: 'USDollar/Japanese Yen Spot' }, { symbol: 'CHF/JPY', assetType: 'FOREX', exchange: 'GFT', description: 'Swiss/Yen' }, { symbol: '$BTC/USD', assetType: 'INDEX', description: 'Bitcoin' }];
  x.s.api.search = async (term, projection) => { said.push([term, projection]); const re = new RegExp('^' + term.replace('$', '\\$') + '$'); return { instruments: projection === 'symbol-regex' ? all.filter(i => re.test(i.symbol)) : [] }; };
  const ask = async (ex, term, id = 31) => { x.lines.length = 0; said.length = 0; x.s.send({ op: 'search', id, ex, terms: [{ term }] }); await settle(); const sr = of(x.lines, 'SR')[0]; assert.equal(sr[3], 0); return sr[4]; };
  assert.deepEqual((await ask('FX', 'EUR')).map(r => r.slice(0, 5)), [['FX', 'EUR/CAD', 'Euro/CanadianDollar Spot', 'EUR/CAD', 'Forex'], ['FX', 'EUR/USD', 'Euro/USDollar Spot', 'EUR/USD', 'Forex']]); assert.deepEqual(said, [['EUR/.*', 'symbol-regex'], ['.*/EUR', 'symbol-regex']]);
  assert.deepEqual((await ask('FX', 'JPY')).map(r => r[1]), ['CHF/JPY', 'USD/JPY']);
  assert.deepEqual((await ask('FX', 'EUR/U')).map(r => r[1]), ['EUR/USD']);
  assert.deepEqual((await ask('FX', 'EU')).map(r => r[1]), ['EUR/CAD', 'EUR/USD']);
  assert.deepEqual((await ask('FX', 'EURUSD')).map(r => r[1]), ['EUR/USD']);
  assert.deepEqual(await ask('FX', 'E'), []); assert.deepEqual(said, []);
  assert.deepEqual((await ask('US', 'EUR/')).map(r => [r[0], r[1], r[4]]), [['FX', 'EUR/USD', 'Forex'], ['US', 'EUR/MXN#', 'Forex'], ['FX', 'EUR/CAD', 'Forex']], 'a # row stays Schwab\'s, details only');
  x.s.api.search = async () => { throw Error('http-500'); }; x.lines.length = 0; x.s.send({ op: 'search', id: 32, ex: 'FX', terms: [{ term: 'EUR' }] }); await settle(); assert.deepEqual(of(x.lines, 'SR')[0], ['SR', 32, 'FX', 7, []]);
  x.lines.length = 0; x.s.send({ op: 'exchanges', id: 33 }); assert.deepEqual(of(x.lines, 'EX')[0][3], ['US', 'CME', 'CBOT', 'NYMEX', 'COMEX', 'FX']);
  x.s.api.quotes = async () => ({ 'EUR/USD': EUR }); x.lines.length = 0; x.s.send({ op: 'ref', id: 34, ex: 'FX', sym: 'EUR/USD' }); await settle(); assert.deepEqual([of(x.lines, 'REF')[0][2], of(x.lines, 'REF')[0][3][2]], [0, 'Euro/USDollar Spot']);
});

test('what a Schwab pair can do, in words', () => {
  const inst = makeInstrument('FX', 'EUR/USD'), m = capabilityMatrix('schwab', inst, { level2: true, delayed: false, hours: { source: 'schwab', phase: 'regular', date: '2026-11-04' } });
  assert.equal(m.asset, 'forex');
  assert.deepEqual(['trades', 'side', 'depth', 'mbo', 'tradeHistory', 'quotes', 'greeksOI', 'barHistory'].map(k => m.get(k).state), ['no', 'no', 'no', 'no', 'no', 'yes', 'no', 'conditional']);
  assert.match(m.get('trades').reason, /midpoint/); assert.match(m.get('quotes').reason, /no size is shown/); assert.match(m.get('barHistory').reason, /no price history/); assert.match(m.get('session').reason, /17:00 New York/);
  assert.doesNotMatch(m.get('realtime').reason, /SIP/);
  assert.notEqual(featureState(m, 'candles').state, 'disabled', 'a chart still draws from the prices the desk has seen');
  assert.equal(regimeUnavailableText(capabilityMatrix('replay-1', inst, {}, 'schwab')), null);
});

test('the DOM footer speaks of the stock books on a stock only', async () => {
  installFakeDom();
  const { coverage } = await import('../src/desk/dom.ts');
  const b = { bids: new Map(), asks: new Map(), mboBid: new Map(), mboAsk: new Map() }, src = { mbp: true, mbo: false }, fmt = k => String(k);
  assert.match(coverage(b, src, { exchange: 'US', tickSize: 0.01 }, 'schwab', fmt).text, /NYSE and Nasdaq/);
  for (const exchange of ['CME', 'FX']) assert.doesNotMatch(coverage(b, src, { exchange, tickSize: 0.25 }, 'schwab', fmt).text, /NYSE|Nasdaq/, exchange);
});

test('market state: open through to 17:00 New York, closed for the weekend, on the calendar and on the DOM alike', async () => {
  installFakeDom();
  const { deskCalendar } = await import('../src/desk/calendar-install.ts'), { marketOpen } = await import('../src/desk/dom.ts');
  const at = (d, h, m = 0) => Date.UTC(2026, 10, d, h + 5, m); // New York, November. The 4th is a Wednesday, the 6th a Friday, the 8th a Sunday.
  for (const [t, state] of [[at(4, 9), 'open'], [at(4, 16, 30), 'open'], [at(4, 18), 'open'], [at(6, 16, 30), 'open'], [at(6, 17, 30), 'closed'], [at(7, 12), 'closed'], [at(8, 16), 'closed'], [at(8, 17, 30), 'open']]) {
    assert.equal(deskCalendar.marketState('FX', 'EUR/USD', t).state, state, new Date(t).toISOString());
    assert.equal(marketOpen('FX', t), state === 'open', 'DOM ' + new Date(t).toISOString());
  }
});

test('chart scaling: on a pair the axis wheel goes out and back past the usual floor; on any market the price under the cursor stays put and the scale is saved', async () => {
  const { doc } = installFakeDom(); const { Chart } = await import('../src/desk/chart/chart.ts'), { defaultChartConfig } = await import('../src/desk/chart/types.ts'), { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [] }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('schwab|FX:USD/MXN'); Object.assign(store, { inst: makeInstrument('FX', 'USD/MXN'), sessionStart: sessionStart('FX') * 1000, ready: true, version: 1 }); c.setStore(store); c.frame();
  const wheel = (chart, deltaY) => chart.wheel({ ctrlKey: true, deltaY, offsetX: 100, offsetY: 100, preventDefault() {}, shiftKey: false });
  c.view.tickPx = 0.0167; wheel(c, -200); const inward = c.view.tickPx; assert.ok(inward > 0.0167); wheel(c, 200); assert.ok(Math.abs(c.view.tickPx - 0.0167) < 1e-9, 'and back: ' + c.view.tickPx);
  wheel(c, 40000); assert.equal(c.view.tickPx, 0.0005);
  c.destroy?.();
  // An ordinary market: its floor as before, and the zoom pivots on the cursor and is remembered.
  const root2 = doc.createElement('div'); root2.clientWidth = 900; root2.clientHeight = 500; doc.body.append(root2);
  const es = new Chart(root2, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [] }, { requestHistory: async () => [], onConfig() {} });
  const esStore = new MarketStore('rithmic|CME:ESZ6'); Object.assign(esStore, { inst: makeInstrument('CME', 'ESZ6'), sessionStart: sessionStart('CME') * 1000, ready: true, version: 1 }); es.setStore(esStore); es.frame();
  es.view.top = 24000; es.view.tickPx = 4; const under = es.tickAt(100); wheel(es, -200);
  assert.ok(es.view.tickPx > 4); assert.ok(Math.abs(es.tickAt(100) - under) < 1e-6, 'the price under the cursor: ' + under + ' then ' + es.tickAt(100));
  assert.equal(es.config.autoScale, false); assert.ok(es.config.scaleView, 'the scale is saved');
  wheel(es, 40000); assert.equal(es.view.tickPx, 0.05);
  es.destroy?.();
});

test('a recording comes back under its own name and replays on the right prices, with nothing kept but the rule', async () => {
  for (const f of [recordingKey, folderKey]) { assert.equal(f('FX_EUR_USD'), 'FX:EUR/USD'); assert.equal(f('US_BRK_B'), 'US:BRK/B'); assert.equal(f('CME_ESZ6'), 'CME:ESZ6'); }
  const runtime = await mkdtemp(join(tmpdir(), 'td-schwab-pair-')), root = join(runtime, 'live-store'), key = 'FX:EUR/USD', DAY = '2026-11-05', at = Date.parse(DAY + 'T15:00:00Z') * 1000;
  try {
    const rec = new Recorder(root);
    rec.write('schwab', ['LP', key, 1.125755, at], at); rec.write('schwab', ['LP', key, 1.125815, at + 1e6], at + 1e6); rec.write('schwab', ['BB', key, 'B', 1.12575, 0, 0, 0, at + 2e6, 'U'], at + 2e6);
    await rec.flush(); await rec.close?.();
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); desk.settings.replayKeyframes = false; desk.saveSettings = async () => {};
    assert.deepEqual((await new Recorder(root).catalog()).map(c => [c.source, c.instrument]), [['schwab', key]]);
    const o = await desk.openReplay({ day: DAY, source: 'schwab', key });
    await desk.controlReplay({ id: o.id, action: 'seek', value: at + 3e6 });
    const m = desk.markets.get(o.id);
    assert.deepEqual([m.inst.tickSize, m.inst.priceDecimals, m.inst.type], [0.000005, 6, 'Forex']);
    assert.deepEqual(Array.from({ length: m.tape.length }, (_, i) => m.tape.tick[i]), [225151, 225163]); assert.equal(m.bbo.bid, 225150);
    for (const r of desk.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; await r.keyframeWrite; r.session.close(); }
    await desk.replayWrites;
  } finally { await rm(runtime, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a desk market: the Schwab pair with its own session; gamma says a pair has no options', async () => {
  const desk = new DeskService({ runtime: join(tmpdir(), 'td-unused-' + process.pid), bridgeExe: 'none', bridgeConfig: 'none' }); desk.saveSettings = async () => {};
  const m = desk.marketFor('schwab|FX:EUR/USD');
  assert.equal(m.inst.tickSize, 0.000005); assert.equal(m.sessionStart, sessionStart('FX') * 1000);
  const sent = [], service = { markets: new Map([['schwab|FX:EUR/USD', { inst: makeInstrument('FX', 'EUR/USD'), lastTick: 225151, center: () => null, stats: {} }]]), sources: new Map([['schwab', { send: c => sent.push(c) }]]), sent, nextRequest: 1, sourceStatus: { schwab: { state: 'connected' } }, request: async () => ({ instruments: [] }), settings: { schwab: { chainSchedule: { enabled: true, maxSymbols: 6 } } } };
  const gex = new GexService(service); gex.log = () => {};
  for (const mode of ['auto', 'cme', 'schwab-fop']) { const r = await gex.refresh('schwab|FX:EUR/USD', mode); assert.equal(r.status, 'unavailable', mode); assert.equal(gex.boards.has('schwab|FX:EUR/USD') || gex.fopBoards.has('schwab|FX:EUR/USD'), false, mode); }
  assert.match((await gex.refresh('schwab|FX:EUR/USD', 'auto')).reason, /a currency pair has no options/);
  assert.deepEqual(sent, []); gex.close();
});

test('the desk refuses a pair on any source but Schwab, and saves nothing', async () => {
  const desk = new DeskService({ runtime: join(tmpdir(), 'td-unused-' + process.pid), bridgeExe: 'none', bridgeConfig: 'none' }); let saves = 0; desk.saveSettings = async () => { saves++; };
  for (const id of ['rithmic|FX:EUR/USD', 'sim|FX:EUR/USD']) await assert.rejects(desk.addInstrument(id), /Only Schwab has currency pairs/);
  assert.equal(saves, 0); assert.equal(desk.settings.instruments.length, 0); assert.equal(desk.markets.size, 0);
});

test('a chart says why a pair has no history', async () => {
  const { doc } = installFakeDom(); const { Chart } = await import('../src/desk/chart/chart.ts'), { defaultChartConfig } = await import('../src/desk/chart/types.ts'), { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), spec: { kind: 'time', seconds: 60 }, historyDays: 1, historyPrecision: 'minute', panes: [], profiles: [], studies: [] }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('schwab|FX:EUR/USD'), inst = makeInstrument('FX', 'EUR/USD');
  Object.assign(store, { inst, sessionStart: sessionStart('FX') * 1000, ready: true, version: 1 });
  c.setStore(store); c.frame(); await settle(15); c.frame();
  assert.ok(c.historyNotes.some(n => /no price history for currency pairs/.test(n)), JSON.stringify(c.historyNotes));
  c.destroy?.();
});

test('the picker: Currency pairs lists them; a typed pair selects its own market; a # row is details only; US equities does not make it a stock', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { DeskContext, quickProductsShown } = await import('../src/desk/context.ts'), { quoteOnlyRow } = await import('../src/desk/instrument-info.ts');
  const wait = (ms = 15) => new Promise(r => setTimeout(r, ms)), pair = { exchange: 'FX', symbol: 'EUR/USD', description: 'Euro/USDollar Spot', product: 'EUR/USD', type: 'Forex', currency: 'USD', pointValue: 1 };
  const conn = { request: async (op, args) => (op === 'search' ? { results: /EUR/.test(args.text) && args.source === 'schwab' ? [pair, { exchange: 'US', symbol: 'EUR/MXN#', description: '(Commission)', type: 'Forex' }] : [] } : {}) };
  const ctx = new DeskContext(conn, { status: { sources: { schwab: { state: 'connected' } } }, stores: new Map() });
  const open = async (exchangeName, text) => {
    const pending = ctx.pickInstrument(doc, undefined, {}); await wait();
    const m = doc.body.querySelector('.modal'), [source, exchange] = m.querySelectorAll('select'), query = m.querySelector('input');
    source.value = 'schwab'; source.dispatchEvent({ type: 'change' });
    if (exchangeName) { exchange.value = exchangeName; exchange.dispatchEvent({ type: 'change' }); }
    if (text) { query.value = text; query.dispatchEvent({ type: 'input' }); await wait(350); await wait(); }
    return { pending, m };
  };
  assert.deepEqual([quickProductsShown('schwab', 'FX'), quickProductsShown('schwab', 'CME'), quickProductsShown('schwab', 'US')], [false, true, false]);
  assert.deepEqual([quoteOnlyRow(pair, 'schwab'), quoteOnlyRow({ exchange: 'US', symbol: 'EUR/MXN#', type: 'Forex' }, 'schwab'), quoteOnlyRow({ symbol: 'EUR/USD' }, 'schwab')], [false, true, true]);
  const listed = await open('FX', 'EUR');
  assert.match(listed.m.textContent, /Currency pairs/);
  assert.equal(listed.m.querySelector('.pick-us-note').style.display, 'none');
  const rows = listed.m.querySelector('.pick-results').querySelectorAll('.pick-row');
  assert.doesNotMatch(rows.find(r => r.textContent.includes('EUR/USD')).textContent, /details only/); assert.match(rows.find(r => r.textContent.includes('#')).textContent, /details only/);
  rows.find(r => r.textContent.includes('EUR/USD')).click();
  assert.equal(await listed.pending, 'schwab|FX:EUR/USD');
  // Typed in full and selected, under either exchange.
  for (const ex of ['FX', null]) { const typed = await open(ex, 'EUR/USD'); doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await typed.pending, 'schwab|FX:EUR/USD', String(ex)); }
  const label = await open('FX', 'EUR/USD'); assert.match(label.m.querySelector('.pick-row.typed').textContent, /Currency pair/); assert.doesNotMatch(label.m.querySelector('.pick-row.typed').textContent, /US ticker/); label.m.querySelector('.pick-row.typed').click(); assert.equal(await label.pending, 'schwab|FX:EUR/USD');
  // Not found: nothing, whichever exchange.
  const none = await open('FX', 'XAU/USD'); doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await none.pending, null);
  const bad = await open(null, 'XAU/USD'); doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await bad.pending, null);
  // Rows from Schwab don't stay on the screen under another source, and a late reply is not taken for that source's.
  const moved = await open('FX', 'EUR'); const [mSource] = moved.m.querySelectorAll('select'); mSource.value = 'rithmic'; mSource.dispatchEvent({ type: 'change' });
  assert.equal(moved.m.querySelector('.pick-results').querySelectorAll('.pick-row').length, 0); await wait(350); await wait();
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await moved.pending, null);
  const slow = conn.request; let release; conn.request = (op, args) => (op === 'search' && args.source === 'schwab' ? new Promise(r => { release = () => r({ results: [pair] }); }) : slow(op, args));
  const late = await open('FX', 'EUR/USD'); const [lSource] = late.m.querySelectorAll('select'); lSource.value = 'rithmic'; lSource.dispatchEvent({ type: 'change' }); release(); await wait(350); await wait();
  assert.equal(late.m.querySelector('.pick-results').querySelectorAll('.pick-row').length, 0); doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await late.pending, null); conn.request = slow;
  // The Contracts list: changing the exchange clears it and its choice, so the same product can be chosen again; a search still out does not replace it; closing sends nothing.
  const browsing = await open('CME'); const browseSel = browsing.m.querySelectorAll('select')[2], [, bEx] = browsing.m.querySelectorAll('select');
  browseSel.value = 'ES'; browseSel.dispatchEvent({ type: 'change' }); assert.ok(browsing.m.querySelector('.pick-results').querySelectorAll('.pick-row').length > 0);
  bEx.value = 'CBOT'; bEx.dispatchEvent({ type: 'change' }); assert.equal(browseSel.value, ''); assert.equal(browsing.m.querySelector('.pick-results').querySelectorAll('.pick-row').length, 0);
  const q = browsing.m.querySelector('input'); let searches = 0; const counted = conn.request; conn.request = (op, args) => { if (op === 'search') searches++; return counted(op, args); };
  q.value = 'EUR'; q.dispatchEvent({ type: 'input' }); browseSel.value = 'NQ'; browseSel.dispatchEvent({ type: 'change' }); const shown = browsing.m.querySelector('.pick-results').querySelectorAll('.pick-row').length; await wait(350); await wait();
  assert.ok(shown > 0); assert.equal(searches, 0, 'the list stands'); assert.equal(browsing.m.querySelector('.pick-results').querySelectorAll('.pick-row').length, shown);
  q.value = 'EUR/USD'; q.dispatchEvent({ type: 'input' }); doc.querySelector('.modal-shade').querySelectorAll('button').find(x => x.textContent === 'Cancel').click(); await browsing.pending; await wait(350); assert.equal(searches, 0, 'nothing goes out after closing'); conn.request = counted;
  // Back on Rithmic, the exchange goes back to one it has, and Currency pairs is not offered: nothing there could feed one.
  const back = await open('FX'); const [source, exchange] = back.m.querySelectorAll('select'), fx = exchange.querySelectorAll('option').find(o => o.textContent === 'Currency pairs');
  assert.equal(fx.hidden, false); source.value = 'rithmic'; source.dispatchEvent({ type: 'change' }); assert.equal(exchange.value, 'CME'); assert.equal(fx.hidden, true);
  doc.querySelector('.modal-shade .btn.outline').click(); await back.pending;
});
