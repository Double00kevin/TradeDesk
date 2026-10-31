// Step 8b (feat/options-step8b): spot-repriced gamma, envelopes, expected move, option series and panes, option presets,
// CME futures options from Schwab's streamer (Black-76 by TradeDesk) and the Rithmic product + expiry lookup.
// Rules: docs/OPTIONS.md §11–16. Expected values are hand-worked or computed independently (Python statistics.NormalDist;
// Hull, Options, Futures and Other Derivatives, Black's model example) — never from this code.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { black76Price, black76Gamma, black76ImpliedVol, bsGamma, repricedGamma, gammaEnvelopes, expectedMove, optionAnalytics, seriesSample, SERIES_FIELDS,
  futuresOptionCandidates, fopSymbol, parseFopSymbol, fopSeriesOn, fopUnderlyingMonth, fopPrice, priceFuturesOptions, selectChain, optionProfile, zonedTimeMs,
  describeSelection, gexLevels, computeGex, activityLevels, anchorChain, ANCHOR_STALE_MS, unpackChain, packChain } from '../src/core/gex.mjs';
import { captureTiles } from '../src/core/gex-heatmap.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { futuresOptionFields, SchwabSource, FUTURES_OPTION_FIELDS } from '../server/desk/schwab.mjs';
import { GexService, OptionsBoard, SchwabFuturesOptionsBoard, schwabResult, ChainStore } from '../server/desk/gex.mjs';
import { boundedLabel } from '../server/desk/snapshot.mjs';
const sd = await import('../src/desk/chart/study-defs.ts');

const near = (a, b, tol = 1e-9) => assert.ok(a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const T = s => Date.parse(s);

// ---- Black-76 ------------------------------------------------------------------------------------------------------------
test('Black-76: Hull\'s futures-option example (F = K = 20, T = 4 months, r = 9 %, σ = 25 % → put 1.12) and an independent gamma', () => {
  const T4 = 4 / 12;
  near(black76Price(20, 20, T4, 0.25, 0.09, false), 1.1166414565589438, 1e-5); // textbook 1.12; NormalDist value (the desk's normal CDF is A–S 7.1.26, |ε| < 1.5e-7)
  near(black76Gamma(20, 20, T4, 0.25, 0.09), 0.13376450266134562, 1e-6);
  near(black76ImpliedVol(1.1166414565589438, 20, 20, T4, 0.09, false), 0.25, 1e-5);
});

test('Black-76 hand values on ES: ATM call and OTM put prices recover their IV, gamma matches', () => {
  const t = 7 / 365;
  near(black76Price(6000, 6000, t, 0.15, 0, true), 49.721858662350314, 1e-5);
  near(black76ImpliedVol(49.721858662350314, 6000, 6000, t, 0, true), 0.15, 1e-5);
  near(black76Gamma(6000, 6000, t, 0.15, 0), 0.0032006747481039552, 1e-6);
  near(black76ImpliedVol(22.1294617094552, 6000, 5900, t, 0, false), 0.18, 1e-5);
  near(black76Gamma(6000, 5900, t, 0.18, 0), 0.0021070928209606693, 1e-6);
  near(bsGamma(100, 100, 30 / 365, 0.2), 0.0695484408, 1e-6); // = Black-76 with F = S (docs/OPTIONS.md §10)
});

test('futures-option pricing: mid, else mark/last/settlement; deep ITM IV failure takes the other side; missing quote and expiry day', () => {
  near(fopPrice({ bid: 10, ask: 12 }).price, 11); assert.equal(fopPrice({ bid: 12, ask: 10, mark: 11.5 }).from, 'mark'); // crossed quote → mark
  assert.equal(fopPrice({ bid: 0, ask: 0, settle: 3 }).from, 'settle'); assert.equal(fopPrice({}), null);
  const asOf = T('2026-10-21T14:00:00Z'), expiryMs = zonedTimeMs('2026-10-23', 15, 0, 'America/Chicago'), yrs = (expiryMs - asOf) / (365 * 86400e3), F = 6000;
  const putPx = black76Price(F, 5500, yrs, 0.3, 0, false);
  const q = [
    { symbol: 'C5500', expiration: '2026-10-23', expiryMs, putCall: 'CALL', strike: 5500, bid: 499, ask: 499 }, // below intrinsic 500: unsolvable
    { symbol: 'P5500', expiration: '2026-10-23', expiryMs, putCall: 'PUT', strike: 5500, bid: putPx, ask: putPx },
    { symbol: 'C6100', expiration: '2026-10-23', expiryMs, putCall: 'CALL', strike: 6100 }, // no quote at all
    { symbol: 'Cold', expiration: '2026-10-20', expiryMs: zonedTimeMs('2026-10-20', 15, 0, 'America/Chicago'), putCall: 'CALL', strike: 6000, bid: 1, ask: 2 },
  ];
  const { contracts, coverage } = priceFuturesOptions(q, { F, asOf });
  const c = contracts.find(x => x.symbol === 'C5500'), p = contracts.find(x => x.symbol === 'P5500');
  near(p.iv, 0.3, 1e-5); assert.equal(c.ownIv, null); assert.equal(c.ivFrom, 'otm-side'); near(c.iv, p.iv); near(c.gamma, p.gamma);
  near(p.gamma, black76Gamma(F, 5500, yrs, 0.3, 0), 1e-5);
  assert.equal(contracts.find(x => x.symbol === 'C6100').gamma, null);
  assert.deepEqual({ ...coverage }, { quoted: 2, noPrice: 1, ivSolved: 1, otmSide: 1, noIv: 1, expired: 1 });
});

// ---- Schwab futures-option symbols and contract lists ------------------------------------------------------------------
test('futures-option symbols: ./ + code + month + YY + C/P + strike (reference §11.11 / §12)', () => {
  assert.equal(fopSymbol('EW4', 2026, 10, 'CALL', 6700), './EW4V26C6700');
  assert.equal(fopSymbol('ES', 2026, 12, 'PUT', 6712.5), './ESZ26P6712.5');
  assert.deepEqual(parseFopSymbol('./OZCZ23C565'), { code: 'OZC', month: 12, year: 23, putCall: 'CALL', strike: 565 });
  assert.deepEqual(parseFopSymbol('./E3CV26P6600'), { code: 'E3C', month: 10, year: 26, putCall: 'PUT', strike: 6600 });
  assert.equal(parseFopSymbol('/ESZ26'), null);
});

test('ES/NQ series by date: weekday weeklies (n-th occurrence), end of month, quarterly; underlying quarter', () => {
  assert.deepEqual(fopSeriesOn('ES', '2026-10-21'), { code: 'E3C', kind: 'weekly' }); // 3rd Wednesday of October
  assert.deepEqual(fopSeriesOn('ES', '2026-10-22'), { code: 'E4D', kind: 'weekly' });
  assert.deepEqual(fopSeriesOn('ES', '2026-10-23'), { code: 'EW4', kind: 'weekly' });
  assert.deepEqual(fopSeriesOn('ES', '2026-10-30'), { code: 'EW', kind: 'end of month' }); // last weekday of October
  assert.deepEqual(fopSeriesOn('ES', '2026-12-18'), { code: 'ES', kind: 'quarterly' });
  assert.deepEqual(fopSeriesOn('ES', '2026-11-20'), { code: 'EW3', kind: 'weekly' }); // 3rd Friday, not a quarter month
  assert.deepEqual(fopSeriesOn('NQ', '2026-10-21'), { code: 'Q3C', kind: 'weekly' });
  assert.deepEqual(fopSeriesOn('NQ', '2026-10-30'), { code: 'QNE', kind: 'end of month' });
  assert.equal(fopSeriesOn('ES', '2026-10-24'), null); // Saturday
  assert.deepEqual(fopUnderlyingMonth('2026-12-18'), { year: 2026, month: 12 });
  assert.deepEqual(fopUnderlyingMonth('2026-12-21'), { year: 2027, month: 3 });
});

test('candidate contracts for ESZ6: nearest 2 open expiries on ESZ6, 40 grid strikes nearest F (ties lower), 15:00 Chicago expiry (DST-exact)', () => {
  const morning = futuresOptionCandidates('ESZ6', { asOf: T('2026-10-21T14:00:00Z'), F: 6712 });
  assert.deepEqual(morning.series.map(s => s.code + ' ' + s.date), ['E3C 2026-10-21', 'E4D 2026-10-22']);
  assert.equal(morning.series[0].expiryMs, T('2026-10-21T20:00:00Z')); // 15:00 CDT
  assert.equal(morning.contracts.length, 2 * 40 * 2); assert.equal(morning.underlying, '/ESZ26'); assert.equal(morning.center, 6710);
  const ks = [...new Set(morning.contracts.map(c => c.strike))]; assert.equal(ks[0], 6615); assert.equal(ks.at(-1), 6810); // 6712: 20 below incl. 6710, 20 above; tie 6615 vs 6810 (97 vs 98) → lower side
  assert.ok(morning.contracts.some(c => c.key === './E3CV26C6710'));
  const after = futuresOptionCandidates('ESZ6', { asOf: T('2026-10-21T20:00:00Z'), F: 6712 }); // the 0DTE series expired at 15:00 CT
  assert.deepEqual(after.series.map(s => s.code), ['E4D', 'EW4']);
  const nov = futuresOptionCandidates('ESZ6', { asOf: T('2026-11-02T15:00:00Z'), F: 6700 });
  assert.equal(nov.series[0].date, '2026-11-02'); assert.equal(nov.series[0].expiryMs, T('2026-11-02T21:00:00Z')); // 15:00 CST after the DST change
  const late = futuresOptionCandidates('ESZ6', { asOf: T('2026-12-17T15:00:00Z'), F: 6700, expirations: 3 });
  assert.deepEqual(late.series.map(s => s.code), ['E3D', 'ES']); assert.ok(late.otherUnderlying.includes('2026-12-21')); // later dates exercise into ESH7
  assert.equal(futuresOptionCandidates('MESZ6', { asOf: T('2026-10-21T14:00:00Z'), F: 6712 }).product, 'ES');
  assert.equal(futuresOptionCandidates('NQZ6', { asOf: T('2026-10-21T14:00:00Z'), F: 24555 }).contracts[0].key.slice(0, 7), './Q3CV2');
  assert.match(futuresOptionCandidates('XYZZ6', { asOf: T('2026-10-21T14:00:00Z'), F: 1 }).error, /no futures-option product/);
  assert.match(futuresOptionCandidates('ESZ6', { asOf: T('2026-10-21T14:00:00Z'), F: null }).error, /futures price/);
  const cl = futuresOptionCandidates('CLF7', { asOf: T('2026-10-21T14:00:00Z'), F: 71.23 });
  assert.equal(cl.series[0].code, 'LO'); assert.ok(cl.contracts.some(c => c.key === './LOF27C71')); assert.equal(cl.series[0].expiryMs, null); // expiry from the stream
});

// ---- Schwab streamer records -----------------------------------------------------------------------------------------
test('LEVELONE_FUTURES_OPTIONS records: named fields, only those sent (Change delivery), delayed flag kept', () => {
  const f = futuresOptionFields({ key: './EW4V26C6700', delayed: true, assetMainType: 'FUTURE_OPTION', 1: 10.5, 2: 11, 8: 120, 18: 1234.0, 19: 10.75, 22: 50, 23: 9.5, 24: '/ESZ26', 25: 6700, 26: T('2026-10-23T20:00:00Z'), 28: 'C' });
  assert.deepEqual(f, { key: './EW4V26C6700', bid: 10.5, ask: 11, volume: 120, oi: 1234, mark: 10.75, multiplier: 50, settle: 9.5, strike: 6700, expiryMs: T('2026-10-23T20:00:00Z'), underlying: '/ESZ26', putCall: 'CALL', delayed: true, assetMainType: 'FUTURE_OPTION' });
  assert.deepEqual(futuresOptionFields({ key: './EW4V26C6700', 3: 'NaN' }), { key: './EW4V26C6700' });
  assert.equal(FUTURES_OPTION_FIELDS.split(',').includes('18'), true);
});

test('SchwabSource streams futures options: one ADD per batch, records routed, partial release unsubscribes, resent on reconnect', () => {
  const src = new SchwabSource({ store: { available: async () => true } });
  const sent = [], stream = { open: true, subscribeMany: (s, k, f) => sent.push(['ADD', s, k.join(','), f]), unsubscribeMany: (s, k) => sent.push(['UNSUBS', s, k.join(',')]) };
  src.stream = stream; assert.equal(src.streaming(), true);
  const got = []; const release = src.watchFuturesOptions(['./E3CV26C6700', './E3CV26P6700'], (f, ts) => got.push([f.key, f.bid, ts]));
  assert.deepEqual(sent[0], ['ADD', 'LEVELONE_FUTURES_OPTIONS', './E3CV26C6700,./E3CV26P6700', FUTURES_OPTION_FIELDS]);
  src.data('LEVELONE_FUTURES_OPTIONS', 5, [{ key: './E3CV26C6700', 1: 12.25, delayed: false }, { key: './OTHER', 1: 1 }]);
  assert.deepEqual(got, [['./E3CV26C6700', 12.25, 5]]);
  release(['./E3CV26P6700']); assert.deepEqual(sent.at(-1), ['UNSUBS', 'LEVELONE_FUTURES_OPTIONS', './E3CV26P6700']); assert.deepEqual([...src.fop.keys()], ['./E3CV26C6700']);
  release(); assert.equal(src.fop.size, 0);
});

// ---- Schwab futures-options board end to end (synthetic stream) ----------------------------------------------------
function deskWith({ F = 6712, streaming = true } = {}) {
  const listeners = new Map();
  const schwab = { fop: new Map(), streaming: () => streaming, watchFuturesOptions: (keys, fn) => { for (const k of keys) listeners.set(k, fn); return (subset = keys) => { for (const k of subset) listeners.delete(k); }; } };
  const market = { lastTick: F / 0.25, inst: { symbol: 'ESZ6', tickSize: 0.25, pointValue: 50, exchange: 'CME' }, center: () => F / 0.25 };
  const service = { sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map([['rithmic|CME:ESZ6', market]]), runtime: null };
  return { service, gex: new GexService(service), listeners, market };
}

test('Schwab futures options for ESZ6: built list, stream-validated, Black-76 IV recovered, gamma pipeline, delayed shown', async () => {
  const { gex, listeners } = deskWith();
  const t0 = T('2026-10-21T14:00:00Z'), F = 6712, id = 'rithmic|CME:ESZ6';
  const board = new SchwabFuturesOptionsBoard(gex, id); gex.fopBoards.set(id, board);
  assert.equal(board.compute(t0).status, 'loading'); assert.equal(listeners.size, 160);
  // The stream answers the E4D (Oct 22) series near the money; E3C stays silent (as if not listed); one record on another future.
  const exp = T('2026-10-22T20:00:00Z'), now = t0 + 25e3, yrs = (exp - now) / (365 * 86400e3), ivOf = k => 0.14 + 0.0004 * Math.abs(k - F);
  for (const k of [6650, 6675, 6700, 6725, 6750]) for (const pc of ['C', 'P']) {
    const key = './E4DV26' + pc + k, px = black76Price(F, k, yrs, ivOf(k), 0, pc === 'C');
    listeners.get(key)?.({ key, bid: px - 0.05, ask: px + 0.05, oi: 1000 + k - 6650, volume: 10, multiplier: 50, strike: k, putCall: pc === 'C' ? 'CALL' : 'PUT', underlying: '/ESZ26', delayed: true }, now);
  }
  listeners.get('./E4DV26C6800')({ key: './E4DV26C6800', bid: 1, ask: 1.2, oi: 5, underlying: '/ESH27', delayed: true }, now);
  const r = board.compute(now);
  assert.equal(r.source, 'schwab-fop'); assert.equal(r.status, 'ok'); assert.equal(r.delayed, true); assert.equal(r.delayedText, 'DELAYED');
  assert.match(r.reason, /^11\/160 symbols answered · 149 not listed \(silent\)/); assert.match(r.reason, /1 on another future/); assert.match(r.reason, /delayed while F is live/);
  assert.equal(r.contracts, 10); assert.equal(r.underlying, '/ESZ26'); assert.ok(r.levels.some(l => l.kind === 'call_wall'));
  const chain = board.lastChain, row = chain.rows.find(x => x[0] === './E4DV26C6700'), iv = row[chain.fields.indexOf('iv')], gam = row[chain.fields.indexOf('gamma')];
  near(iv, ivOf(6700), 1e-4); near(gam, black76Gamma(F, 6700, yrs, ivOf(6700), 0), 1e-4);
  assert.equal(chain.source, 'schwab-fop'); assert.equal(chain.delayed, true); assert.equal(chain.standardMultiplier, 50);
  // The panel's chain request returns this chain; real-time records clear the flag.
  gex.results.set(id, r);
  const reply = await gex.chainFor(id); assert.equal(reply.chain.source, 'schwab-fop'); assert.equal(reply.ratio, 1);
  for (const [k, fn] of listeners) if (k.startsWith('./E4DV26') && k !== './E4DV26C6800') fn({ key: k, delayed: false }, now + 1);
  const r2 = board.compute(now + 2000); assert.equal(r2.delayed, 'mixed'); // the ESH7 record is still delayed
});

test('Schwab futures options: unavailable without the streamer, for stock charts, and through refresh mode schwab-fop', async () => {
  const off = deskWith({ streaming: false });
  const r = await off.gex.refresh('rithmic|CME:ESZ6', 'schwab-fop');
  assert.equal(r.status, 'unavailable'); assert.match(r.reason, /streamer/);
  const us = deskWith(); us.service.markets.set('schwab|US:SPY', { inst: { symbol: 'SPY' } });
  assert.match((await us.gex.refresh('schwab|US:SPY', 'schwab-fop')).reason, /futures charts/);
});

// ---- Rithmic CME options lookup ------------------------------------------------------------------------------------
test('Rithmic options on the future: product + expiry lookup (ES 202612) when the chain request by symbol lists nothing', async () => {
  const asked = [], subs = [];
  const ref = (sym, pc, k) => ({ exchange: 'CME', symbol: sym, putCall: pc, strike: k, expiration: '20261218', expirationTime: '15:00:00 America/Chicago', pointValue: 50, underlying: 'ESZ6' });
  const service = {
    markets: new Map([['rithmic|CME:ESZ6', { lastTick: 6712 / 0.25, inst: { tickSize: 0.25 }, center: () => 26848 }]]), nextRequest: 1,
    sources: new Map([['rithmic', { send: c => subs.push(c) }]]),
    request: async (_s, c) => { asked.push(c.op + ' ' + (c.product ?? c.underlying) + ' ' + (c.expiry ?? '')); if (c.op === 'options' && c.product === 'ES' && c.expiry === '202612') return { instruments: [ref('ESZ6 C6700', 'C', 6700), ref('ESZ6 P6700', 'P', 6700), { ...ref('ESH7 C6700', 'C', 6700), underlying: 'ESH7' }] }; return { instruments: [] }; },
  };
  const board = new OptionsBoard(service, 'rithmic|CME:ESZ6'); await board.start();
  assert.equal(board.state, 'live', board.reason); assert.equal(board.contracts.size, 2); // the ESH7 option is not on this future
  assert.ok(asked.includes('options ES 202612')); assert.match(board.lookupNote, /product \+ expiry/);
  assert.deepEqual(subs.map(s => s.sym).sort(), ['ESZ6 C6700', 'ESZ6 P6700']);
  // Simulator (answers only 'chain'): still found through the fallback.
  const sim = { ...service, request: async (_s, c) => c.op === 'chain' ? { instruments: [ref('ESZ6 C6700', 'C', 6700)] } : { instruments: [] } };
  const b2 = new OptionsBoard(sim, 'rithmic|CME:ESZ6'); await b2.start(); assert.equal(b2.state, 'live'); assert.match(b2.lookupNote, /chain/);
});

// ---- E24 spot-repriced gamma and envelopes --------------------------------------------------------------------------
const con = (putCall, strike, oi, extra = {}) => ({ symbol: putCall[0] + strike, expiration: '2026-10-31', putCall, strike, multiplier: 100, iv: 0.2, T: 30 / 365, openInterest: oi, gamma: 0.05, volume: 0, ...extra });
test('E24 spot-repriced net gamma: hand value at spot and the zero-gamma root (independent bisection 101.7285)', () => {
  const c = [con('CALL', 100, 1000), con('PUT', 95, 2000)];
  const r = repricedGamma(c, { spot: 100, model: 'bs' });
  near(r.atSpot, -213181.56875795685, 1e-6); assert.equal(r.regime, 'negative');
  near(r.zero, 101.72848412465383, 1e-7); assert.equal(r.roots.length, 1); assert.equal(r.used, 2);
  // Not the cumulative-strike crossing: the strike-sum of classic GEX at the fixed spot has no sign change between 95 and 100 here.
  const noIv = repricedGamma([...c, con('CALL', 105, 10, { iv: null })], { spot: 100 }); assert.equal(noIv.skipped.noIv, 1); near(noIv.zero, r.zero);
  const pos = repricedGamma([con('CALL', 100, 1000)], { spot: 100 }); assert.equal(pos.zero, null); assert.equal(pos.regime, 'positive');
  near(repricedGamma([con('CALL', 100, 1000)], { spot: 100, model: 'black76' }).atSpot, 0.0695484408 * 1000 * 100 * 100 * 100 * 0.01, 1e-6);
});

test('E24 envelopes: major/minor call and put strikes from classic net GEX; expiry and carry filters select contracts', () => {
  const rows = [[90, -5], [95, -9], [100, 2], [105, 7], [110, 3]].map(([strike, net]) => ({ strike, net }));
  assert.deepEqual(gammaEnvelopes({ rows }), { majorCall: 105, majorPut: 95, minorCall: 110, minorPut: 90, major: { low: 95, high: 105 }, minor: { low: 90, high: 110 } });
  assert.deepEqual(gammaEnvelopes({ rows: [{ strike: 100, net: 1 }] }).major, null);
  const ch = { spot: 100, capturedAt: T('2026-10-21T15:00:00Z'), standardMultiplier: 100, contracts: ['2026-10-21', '2026-10-23', '2026-11-20'].flatMap(e => [100, 105].map(k => ({ symbol: e + k, expiration: e, settlement: 'P', putCall: 'CALL', strike: k, multiplier: 100, gamma: 0.01, iv: 0.2, openInterest: 1, volume: 1 }))) };
  assert.deepEqual(selectChain(ch, { expiries: 'ex0dte', near: 1 }).chosen, ['2026-10-23']);
  assert.deepEqual(selectChain(ch, { expiries: 'all', minDte: 2, maxDte: 7 }).chosen, ['2026-10-23']);
  assert.deepEqual(selectChain(ch, { expiries: 'all', minDte: 8 }).chosen, ['2026-11-20']);
  assert.deepEqual(selectChain(ch, { expiries: 'all' }).chosen, ['2026-10-21', '2026-10-23', '2026-11-20']); // default unchanged
});

// ---- E26 expected move ----------------------------------------------------------------------------------------------
test('E26 expected move: ATM IV × spot × √h (252-day year, 390-minute day); nearest expiry still open after the horizon', () => {
  const list = [con('CALL', 100, 1, { iv: 0.22 }), con('PUT', 100, 1, { iv: 0.18 }), con('CALL', 105, 1, { iv: 0.5 })];
  const d = expectedMove(list, { spot: 100.4, horizon: 'day' });
  near(d.iv, 0.2); near(d.move, 100.4 * 0.2 * Math.sqrt(1 / 252)); assert.equal(d.strike, 100);
  near(expectedMove(list, { spot: 100, horizon: 'day' }).move, 1.259881576697424, 1e-9);
  near(expectedMove(list, { spot: 100, horizon: 'm30' }).move, 0.3494282789073061, 1e-9);
  near(d.bands[1].high, 100.4 + 2 * d.move);
  // A 0DTE expiry with 2 hours left serves the 30-minute horizon but not the daily one.
  const zero = [con('CALL', 100, 1, { expiration: '2026-10-21', T: 2 / 8760, iv: 0.4 }), con('CALL', 100, 1, { expiration: '2026-10-23', iv: 0.2 })];
  assert.equal(expectedMove(zero, { spot: 100, horizon: 'day' }).expiry, '2026-10-23');
  assert.equal(expectedMove(zero, { spot: 100, horizon: 'm30' }).expiry, '2026-10-21');
  assert.equal(expectedMove([con('CALL', 100, 1, { iv: null })], { spot: 100 }).status, 'unavailable');
  const a = optionAnalytics({ contracts: [con('CALL', 100, 1000), con('PUT', 95, 2000)], chosen: ['2026-10-31'] }, { spot: 100, project: x => x * 2 });
  assert.ok(a.levels.find(l => l.kind === 'gzero').price > 203); assert.ok(a.levels.some(l => l.kind === 'em_day_hi_2')); assert.ok(a.levels.some(l => l.kind === 'env_major_put' && l.source === 95));
});

// ---- fix/weekend-anchor (October 31, 2026, Kevin's decision): levels at the price the options were quoted against -----------
test('anchor price: the underlying last replaces Schwab\'s later underlying price only when the option quotes stopped > 15 min earlier', () => {
  const t0 = T('2026-10-30T20:00:06Z'); // option quotes to 16:00:06 ET Friday
  const rows = (q = t0) => [{ ...con('CALL', 136, 100), quoteTime: q }, { ...con('PUT', 136, 100), quoteTime: q - 5e3 }];
  // Weekend chain: Schwab's underlying price set 19:59:55 ET (4 h later), last 134.72 → switched; the chain's own price is kept in anchor.underlyingPrice.
  const weekend = anchorChain({ source: 'schwab', spot: 136.05, last: 134.72, quoteTime: T('2026-10-30T23:59:55Z'), capturedAt: T('2026-10-31T21:39:13Z'), contracts: rows() });
  assert.equal(weekend.spot, 134.72); assert.equal(weekend.anchor.switched, true); assert.equal(weekend.anchor.underlyingPrice, 136.05); assert.equal(weekend.anchor.staleMinutes, 240);
  assert.equal(weekend.anchor.optionQuoteMs, t0); assert.match(weekend.anchor.basis, /^underlying last 134\.72 \(the option quotes stopped 240 min before Schwab's underlying price 136\.05/);
  assert.equal(boundedLabel(weekend.anchor.basis), weekend.anchor.basis); // the snapshot read model keeps the basis
  assert.equal(anchorChain(weekend), weekend); // idempotent
  // Intraday: the underlying quoted 40 s after the newest option → not switched, Schwab's price stays.
  const intraday = anchorChain({ source: 'schwab', spot: 136.05, last: 136.02, quoteTime: t0 + 40e3, capturedAt: t0 + 60e3, contracts: rows() });
  assert.equal(intraday.spot, 136.05); assert.equal(intraday.anchor.switched, false); assert.equal(intraday.anchor.basis, 'Schwab underlying price'); assert.equal(intraday.anchor.last, 136.02);
  // Exactly 15 min is not "more than 15 min"; 15 min + 1 ms is.
  assert.equal(anchorChain({ source: 'schwab', spot: 136.05, last: 134.72, quoteTime: t0 + ANCHOR_STALE_MS, contracts: rows() }).spot, 136.05);
  assert.equal(anchorChain({ source: 'schwab', spot: 136.05, last: 134.72, quoteTime: t0 + ANCHOR_STALE_MS + 1, contracts: rows() }).spot, 134.72);
  // No last (cme / schwab-fop / old captures), no contract quote times, or last equal to spot: never switched.
  assert.equal(anchorChain({ source: 'cme', spot: 7614.5, quoteTime: t0 + 3600e3, contracts: rows() }).spot, 7614.5);
  assert.equal(anchorChain({ source: 'cme', spot: 7614.5, quoteTime: t0 + 3600e3, contracts: rows() }).anchor.basis, 'live underlying price');
  assert.equal(anchorChain({ source: 'schwab', spot: 136.05, last: 134.72, quoteTime: t0 + 3600e3, contracts: [con('CALL', 136, 100)] }).spot, 136.05);
  assert.equal(anchorChain({ source: 'schwab', spot: 136.05, last: 136.05, quoteTime: t0 + 3600e3, contracts: rows() }).spot, 136.05);
  // The normalised (raw) chain form carries quote_time; the same rule applies.
  assert.equal(anchorChain({ source: 'schwab', spot: 136.05, last: 134.72, quoteTime: t0 + 3600e3, contracts: [{ quote_time: t0 }] }).spot, 134.72);
});

test('anchor price flows through the chart-level analytics, the series, the Schwab result and the heatmap tiles; captures keep Schwab\'s own price', async () => {
  const { gex } = deskWith();
  const t0 = T('2026-10-30T20:00:06Z'), capturedAt = T('2026-10-31T21:39:13Z'), contracts = [];
  for (const k of [95, 100, 105]) for (const pc of ['CALL', 'PUT']) contracts.push({ symbol: pc[0] + k, expiration: '2026-11-02', settlement: 'P', putCall: pc, strike: k, multiplier: 100, nonStandard: false, gamma: null, iv: 0.2, openInterest: 1000, volume: 5, delta: null, bid: null, ask: null, lastPrice: null, mark: null, quoteTime: t0 });
  const packed = { v: 1, source: 'schwab', underlying: 'SPY', spot: 101.5, last: 100, capturedAt, quoteTime: T('2026-10-30T23:59:55Z'), delayed: false, standardMultiplier: 100, underlyingPointValue: 1, fields: Object.keys(contracts[0]), rows: contracts.map(c => Object.values(c)) };
  const x = gex.analyticsFor(packed, 'bs', 0, 'schwab:ANCHOR');
  assert.equal(x.analytics.em.day.spot, 100); // expected move anchored at the last, not at 101.5
  near(x.analytics.em.day.move, 100 * 0.2 * Math.sqrt(1 / 252));
  assert.equal(x.series.rows[0][SERIES_FIELDS.indexOf('spot')], 100);
  const chain = anchorChain(unpackChain(packed));
  const r = schwabResult('m', chain, selectChain(chain), { now: capturedAt });
  assert.equal(r.spot, 100); assert.equal(r.anchor.switched, true); assert.match(r.spotBasis, /^underlying last 100 /);
  const tiles = captureTiles(unpackChain(packed), {});
  assert.equal(tiles.spot, 100); // the heatmap's tiles are computed at the same anchor (value ∝ S²)
  const g = computeGex(selectChain(chain).contracts, 100); assert.equal(tiles.tiles.find(t => t.strike === 100).value, g.strikes.find(s => s.strike === 100).net);
  assert.equal(packed.spot, 101.5); // the stored capture is untouched
  // The same chain with the underlying quoted 40 s after the options: nothing switched, levels at Schwab's price.
  const live = gex.analyticsFor({ ...packed, quoteTime: t0 + 40e3, capturedAt: t0 + 60e3 }, 'bs', 0, 'schwab:ANCHOR2');
  assert.equal(live.analytics.em.day.spot, 101.5);
  // The store hands back the chain as stored (Schwab's own price, no anchor), so chainFor's re-pack for the panel keeps both prices
  // and the panel's own anchorChain on unpack still explains the switch (Codex finding on 98d3aa1: an anchored load re-packed lost it).
  const dir = mkdtempSync(join(tmpdir(), 'anchor-')), store = new ChainStore(dir, { retentionDays: 30 });
  try {
    await store.save(packed);
    const stored = await store.load('SPY', capturedAt);
    assert.equal(stored.spot, 101.5); assert.equal(stored.anchor, undefined);
    const again = anchorChain(unpackChain(packChain(stored)));
    assert.equal(again.spot, 100); assert.equal(again.anchor.switched, true); assert.equal(again.anchor.underlyingPrice, 101.5);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- fix/gamma-panel-labels (October 31, 2026): every level label says which rule and which selection produced it -------
test('labels say the rule: selection words, the zero-gamma level carries its selection, concentrations are net, activity ranks one side', () => {
  // Selection words, shared by the server's chart levels and the panel (docs/OPTIONS.md §8).
  assert.equal(describeSelection(), 'nearest 2 expiries × 40 strikes');
  assert.equal(describeSelection({ expiries: 'near', near: 2, strikes: 'count', count: 80, minDte: 0, maxDte: 45 }), 'nearest 2 expiries × 80 strikes');
  assert.equal(describeSelection({ expiries: 'ex0dte', near: 1, strikes: 'pct', pct: 5 }), 'nearest 1 expiry (ex 0DTE) × ± 5 % strikes');
  assert.equal(describeSelection({ expiries: '0dte', strikes: 'all', minDte: 0, maxDte: 1 }), '0DTE × all strikes · DTE 0–1');
  assert.equal(describeSelection({ expiries: 'all', strikes: 'count', count: 20, minDte: 8, maxDte: Infinity }), 'all expiries ≤ 45 days × 20 strikes · DTE 8–45');
  assert.equal(describeSelection({ expiries: '2026-11-02' }), 'expiry 2026-11-02 × 40 strikes');
  // Every selection word passes the snapshot read model's label filter (it would otherwise read 'label-withheld' there).
  for (const sel of [{}, { strikes: 'pct', pct: 5 }, { expiries: 'all' }, { expiries: '0dte', strikes: 'all', maxDte: 1 }]) assert.equal(boundedLabel('Zero Gamma (spot-repriced; ' + describeSelection(sel) + ')'), 'Zero Gamma (spot-repriced; ' + describeSelection(sel) + ')');
  // The zero-gamma level names the selection it was computed on; without one the label is unchanged.
  const sel = { contracts: [con('CALL', 100, 1000), con('PUT', 95, 2000)], chosen: ['2026-10-31'] };
  assert.equal(optionAnalytics(sel, { spot: 100, selection: describeSelection() }).levels.find(l => l.kind === 'gzero').label, 'Zero Gamma (spot-repriced; nearest 2 expiries × 40 strikes)');
  assert.equal(optionAnalytics(sel, { spot: 100 }).levels.find(l => l.kind === 'gzero').label, 'Zero Gamma (spot-repriced)');
  // Hand-built chain: strike 145 has the largest call exposure but heavy puts against it (net 1,000 × 0.05 × 100 × S² units below
  // strike 150's), so it is Call GEX #1 (call side alone) and only Call Concentration #3 (net = calls − puts). Spot 136.
  const chain = [con('CALL', 145, 5000), con('PUT', 145, 4000), con('CALL', 150, 2500), con('PUT', 150, 500), con('CALL', 147, 1800), con('PUT', 147, 300), con('PUT', 140, 6000), con('CALL', 140, 100)];
  const L = gexLevels(computeGex(chain, 136));
  assert.deepEqual(L.filter(l => l.kind.startsWith('call_conc')).map(l => [l.label, l.source]), [['Call Concentration #1 (net)', 150], ['Call Concentration #2 (net)', 147], ['Call Concentration #3 (net)', 145]]);
  assert.equal(L.find(l => l.kind === 'put_conc_1').label, 'Put Concentration #1 (net)');
  const act = activityLevels(optionProfile({ contracts: chain, chosen: ['2026-10-31'], expirations: ['2026-10-31'] }, { weight: 'gex', units: 'usd_1pct', sign: 'classic', spot: 136 }), { spot: 136 });
  assert.deepEqual(act.filter(l => l.kind.startsWith('act_call')).map(l => [l.label, l.source]), [['Call GEX #1 (call side)', 145], ['Call GEX #2 (call side)', 150], ['Call GEX #3 (call side)', 147]]);
  assert.equal(act.find(l => l.kind === 'act_put_1').label, 'Put GEX #1 (put side)');
  assert.equal(act.find(l => l.kind === 'act_total_1').label, 'Total GEX #1 (call + put, gross)');
});

// ---- F14.07 / E32 / E33 series and panes ---------------------------------------------------------------------------
test('series samples: per-contract volume increments (reset → new volume, new contract → nothing, first sample → null), OI, classic GEX', () => {
  const a = seriesSample([con('CALL', 100, 10, { volume: 5 }), con('PUT', 95, 20, { volume: 7 })], { t: 1, spot: 100 });
  assert.equal(a.sample.cv, null); assert.equal(a.sample.pv, null); assert.equal(a.sample.coi, 10); assert.equal(a.sample.poi, 20);
  near(a.sample.callG, 0.05 * 10 * 100 * 1e4 * 0.01); near(a.sample.net, (0.05 * 10 - 0.05 * 20) * 100 * 1e4 * 0.01); near(a.sample.gross, (0.05 * 30) * 100 * 1e4 * 0.01);
  const b = seriesSample([con('CALL', 100, 10, { volume: 9 }), con('PUT', 95, 20, { volume: 3 }), con('CALL', 110, 1, { volume: 50 })], { t: 2, spot: 100, prev: a.volumes });
  assert.equal(b.sample.cv, 4); assert.equal(b.sample.pv, 3); // put volume fell 7 → 3: a reset, increment 3; the new 110 call adds nothing
  assert.equal(SERIES_FIELDS.length, Object.keys(b.sample).length);
});

test('option panes: samples map to the bar holding them (never earlier), volume sums, OI/summary last value, gaps stay null; licensed panes', () => {
  const rows = [[60e3, null, null, 0, 0, 0, 0, 10, 20, 0], [90e3, 5, 2, 0, 0, 0, 0, 30, 40, 0], [119e3, 1, 1, 0, 0, 0, 0, -5, 10, 0], [200e3, 3, 4, 0, 0, 0, 0, 0, 0, 0]]
    .map(([t, cv, pv, coi, poi, cg, pg, net, gross]) => [t, 100, cv, pv, coi ?? 100, poi ?? 200, cg, pg, net, gross, 1]);
  const series = { date: '2026-10-21', fields: ['t', 'spot', 'cv', 'pv', 'coi', 'poi', 'callG', 'putG', 'net', 'gross', 'n'], rows };
  const bars = [0, 60e6, 120e6, 180e6].map(start => ({ start })); // one-minute bars, µs
  const vol = sd.optionPaneValues(series, bars, 'opt:volume');
  assert.deepEqual(vol.a, [null, 6, null, 3]); assert.deepEqual(vol.b, [null, 3, null, 4]); // the 60 s sample has no increment; minute 2 has no sample
  const sum = sd.optionPaneValues(series, bars, 'opt:summary');
  assert.deepEqual(sum.a, [null, -0.5, null, null]); assert.deepEqual(sum.regime, [null, 'negative', null, null]); // last sample in bar 1: −5/10; gross 0 → null
  assert.deepEqual(sd.optionPaneValues(series, bars, 'opt:gex').a, [null, -5, null, 0]);
  assert.equal(sd.optionPaneValues(series, bars.slice(0, 2), 'opt:gex').a[1], 0); // later samples land on the last (forming) bar
  assert.equal(sd.optionPaneValues(null, bars, 'opt:oi').samples, 0);
  assert.equal(sd.OPTION_PANES['opt:delta'].licensed, true); assert.equal(sd.OPTION_PANES['opt:sgex'].licensed, true); assert.match(sd.LICENSED_PANE_NOTE, /appendix/);
});

test('option presets P1–P7 (C/P Σ, C/P L, GAMMA-P, GAMMA-E, OI(RT), GEX-P, GEX-H) and level groups', () => {
  assert.deepEqual(Object.keys(sd.OPTION_PRESETS), ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7']);
  assert.deepEqual(Object.values(sd.OPTION_PRESETS).map(p => p.label), ['C/P Σ', 'C/P L', 'GAMMA-P', 'GAMMA-E', 'OI(RT)', 'GEX-P', 'GEX-H']);
  const base = { gex: { enabled: false, mode: 'auto', concentrations: true, pockets: true, zeroDte: true }, panes: [{ study: 'volume', height: 0.16 }], profiles: [] };
  const p1 = sd.OPTION_PRESETS.P1, on = { ...base, ...p1.toggle(base, true) };
  assert.equal(on.gex.enabled, true); assert.equal(on.gex.em, true); assert.equal(on.gex.walls, false); assert.equal(p1.active(on), true);
  const off = { ...on, ...p1.toggle(on, false) }; assert.equal(off.gex.enabled, false); assert.equal(p1.active(off), false);
  // Toggle restores settings (F19.04; acceptance PL-PRESETS): on then off leaves the chart's gamma settings as before, for every preset.
  for (const [id, p] of Object.entries(sd.OPTION_PRESETS)) {
    const once = { ...base, ...p.toggle(base, true) }, back = { ...once, ...p.toggle(once, false) };
    assert.deepEqual(back, base, id + ' on then off');
  }
  const p1p2 = (() => { let c = { ...base, ...sd.OPTION_PRESETS.P1.toggle(base, true) }; c = { ...c, ...sd.OPTION_PRESETS.P2.toggle(c, true) }; assert.equal(c.gex.walls, true); assert.equal(c.gex.em, true);
    c = { ...c, ...sd.OPTION_PRESETS.P1.toggle(c, false) }; assert.equal(c.gex.enabled, true); assert.equal(c.gex.em, undefined); assert.equal(sd.OPTION_PRESETS.P2.active(c), true);
    return { ...c, ...sd.OPTION_PRESETS.P2.toggle(c, false) }; })();
  assert.deepEqual(p1p2, base, 'P1, P2 on; P1, P2 off');
  const p3 = { ...base, ...sd.OPTION_PRESETS.P3.toggle(base, true) }; assert.ok(p3.panes.some(p => p.study === 'opt:summary')); assert.equal(p3.gex.zeroGamma, true); assert.ok(p3.panes.some(p => p.study === 'volume'));
  const p6 = sd.OPTION_PRESETS.P6.toggle(base, true); assert.deepEqual(p6.profiles, [{ column: 'gex', width: 90 }]);
  const p2on = { ...base, ...sd.OPTION_PRESETS.P2.toggle(base, true) }; assert.equal(p2on.gex.walls, true); assert.equal(p2on.gex.enabled, true);
  assert.equal(sd.shownGexLevel('call_wall', {}), true); assert.equal(sd.shownGexLevel('call_wall', { walls: false }), false);
  assert.equal(sd.shownGexLevel('em_day_hi_1', {}), false); assert.equal(sd.shownGexLevel('em_day_hi_1', { em: true }), true);
  assert.equal(sd.shownGexLevel('env_major_call', { envelopes: true }), true); assert.equal(sd.shownGexLevel('gzero', { zeroGamma: true }), true);
});

test('Schwab chain result carries zero gamma, envelopes, expected moves (projected) and the series', async () => {
  const { gex } = deskWith();
  const capturedAt = T('2026-10-21T15:00:00Z'), contracts = [];
  for (const k of [95, 100, 105]) for (const pc of ['CALL', 'PUT']) contracts.push({ symbol: pc[0] + k, expiration: '2026-10-23', settlement: 'P', putCall: pc, strike: k, multiplier: 100, nonStandard: false, gamma: null, iv: 0.2, openInterest: pc === 'PUT' ? 2000 : 1000, volume: 5 });
  const packed = { v: 1, source: 'schwab', underlying: 'SPY', spot: 100, capturedAt, delayed: false, standardMultiplier: 100, underlyingPointValue: 1, fields: Object.keys(contracts[0]), rows: contracts.map(c => Object.values(c)) };
  const x = gex.analyticsFor(packed, 'bs', 0, 'schwab:SPY');
  assert.equal(x.analytics.curve.regime, 'negative'); assert.equal(x.analytics.curve.zero, null); assert.ok(!x.levels.some(l => l.kind === 'gzero')); // puts dominate everywhere within ±10 %: no neutral level
  assert.ok(x.levels.some(l => l.kind === 'env_major_put' && l.source === 100)); assert.ok(x.levels.some(l => l.kind === 'em_m30_lo_1')); assert.equal(x.series.rows.length, 1);
  const again = gex.analyticsFor({ ...packed, capturedAt: capturedAt + 60e3, rows: packed.rows.map(r => r.map((v, i) => packed.fields[i] === 'volume' ? 8 : v)) }, 'bs', 0, 'schwab:SPY');
  assert.equal(again.series.rows.length, 2); const cv = again.series.rows[1][SERIES_FIELDS.indexOf('cv')]; assert.equal(cv, 9); // 3 calls × (8 − 5)
  const sel = selectChain({ spot: 100, capturedAt, standardMultiplier: 100, contracts });
  const p = optionProfile(sel, { weight: 'gex', spot: 100 }); assert.ok(p.rows.length === 3);
});

test('chart lower panes draw from the gamma result (real draw path): Call/Put Volume and Summary values per bar; licensed pane draws no data', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { Tape } = await import('../src/core/tape.mjs');
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const T0 = Date.parse('2026-10-07T14:00:00Z') * 1000, ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
  const tape = new Tape(4); for (const [s, tick] of [[1, 100], [61, 104], [121, 108], [181, 104]]) tape.push(T0 + s * 1e6, tick, 1, 1, 0);
  const t = s => T0 / 1000 + s * 1000, F = ['t', 'spot', 'cv', 'pv', 'coi', 'poi', 'callG', 'putG', 'net', 'gross', 'n'];
  const series = { date: '2026-10-07', fields: F, rows: [[t(30), 25, null, null, 10, 20, 0, 0, 1, 2, 1], [t(70), 25, 7, 2, 11, 20, 0, 0, 3, 4, 1], [t(200), 25, 1, 9, 12, 21, 0, 0, -1, 4, 1]] };
  const gex = { market: 'sim|CME:ESZ6', source: 'schwab-fop', status: 'ok', reason: '', levels: [], profile: [], delayed: true, series, label: '/ESZ26 futures options' };
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 600; doc.body.append(root);
  const panes = ['opt:volume', 'opt:summary', 'opt:delta'].map(study => ({ study, height: 0.12 }));
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes, profiles: [], studies: [], autoScale: false, scaleView: { top: 120, tickPx: 10 } }, { requestHistory: async () => [], onConfig() {}, gex: () => gex });
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  assert.equal(c.bars.length, 4);
  const vol = JSON.parse(c.canvas.dataset.opt_opt_volume), sum = JSON.parse(c.canvas.dataset.opt_opt_summary);
  assert.deepEqual([vol.i, vol.a, vol.b], [3, 1, 9]); // the 200 s sample is in the 4th minute
  assert.deepEqual([sum.i, sum.a, sum.regime], [3, -0.25, 'negative']);
  assert.equal(c.canvas.dataset.opt_opt_delta, undefined); // licensed: a notice only
});
