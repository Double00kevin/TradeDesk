// Option profiles, activity levels, exposure conventions and as-of chain captures
// (F14.01, F14.03, F14.13, E21, E22, E27; rules in docs/OPTIONS.md). Expected values are worked
// by hand or computed independently (Python, see docs/OPTIONS.md §10) — never from this code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selectChain, optionProfile, activityLevels, contractValue, optionExpiryMs, zonedTimeMs, nyDateOf, packChain, unpackChain, chainContracts, computeGex } from '../src/core/gex.mjs';
import { normaliseChain } from '../server/desk/schwab.mjs';
import { ChainStore, GexService } from '../server/desk/gex.mjs';
import { Market } from '../server/desk/market.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ttdv2-gex-2026-10-02.json', import.meta.url), 'utf8'));
const near = (a, b, tol = 1e-9) => assert.ok(a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const T = s => Date.parse(s);
const k = (putCall, strike, extra = {}) => ({ symbol: putCall[0] + strike, expiration: '2026-10-31', settlement: 'P', putCall, strike, multiplier: 100, nonStandard: false, gamma: 0.05, iv: 0.2, openInterest: 100, volume: 10, ...extra });
const chainOf = (contracts, extra = {}) => ({ spot: 100, capturedAt: T('2026-10-01T15:00:00Z'), standardMultiplier: 100, underlyingPointValue: 1, contracts, ...extra });

test('E27 units and sign models: hand-worked call/put GEX (γ·OI·m·S², ×0.01 per 1%, shares per point)', () => {
  const call = { putCall: 'CALL', strike: 100, multiplier: 100, gamma: 0.05, openInterest: 1000 }, put = { putCall: 'PUT', strike: 95, multiplier: 100, gamma: 0.03, openInterest: 2000 };
  near(contractValue(call, 'gex', { spot: 100, units: 'usd_1x' }), 5.0e7); near(contractValue(call, 'gex', { spot: 100, units: 'usd_1pct' }), 5.0e5); near(contractValue(call, 'gex', { spot: 100, units: 'units_1pt' }), 5000);
  near(contractValue(put, 'gex', { spot: 100, units: 'usd_1x' }), 6.0e7); // magnitude; the sign model applies in the profile
  const sel = { contracts: [call, put].map(c => ({ ...c, expiration: '2026-10-31', volume: null })), chosen: ['2026-10-31'] };
  const classic = optionProfile(sel, { weight: 'gex', units: 'usd_1pct', sign: 'classic', spot: 100 });
  near(classic.rows.find(r => r.strike === 95).put, -6.0e5); near(classic.rows.find(r => r.strike === 100).call, 5.0e5); near(classic.totals.net, -1.0e5);
  const gross = optionProfile(sel, { weight: 'gex', units: 'usd_1pct', sign: 'gross', spot: 100 });
  near(gross.rows.find(r => r.strike === 95).put, 6.0e5); near(gross.totals.net, 1.1e6);
  const shares = optionProfile(sel, { weight: 'gex', units: 'units_1pt', sign: 'classic', spot: 100 });
  near(shares.totals.call, 5000); near(shares.totals.put, -6000);
  // Futures: m = $50/point and u = 50 → units_1pt is futures contracts (γ × OI).
  near(contractValue({ ...call, multiplier: 50 }, 'gex', { spot: 6500, units: 'units_1pt', underlyingPointValue: 50 }), 50);
  assert.throws(() => contractValue(call, 'gex', { units: 'usd_1pct' }), /as-of underlying price/);
});

test('GEX uses the one as-of spot for every strike, never the strike (spot vs cumulative strikes)', () => {
  const sel = selectChain(chainOf([k('CALL', 90), k('CALL', 110)]), { expiries: 'all', strikes: 'all' });
  const p = optionProfile(sel, { weight: 'gex', units: 'usd_1x', spot: 100 });
  near(p.rows[0].call, 0.05 * 100 * 100 * 100 * 100); near(p.rows[1].call, p.rows[0].call); // strike² would give 8.1e6 vs 1.21e7
});

test('TTD-V2 parity on the real 2026-10-02 QQQ/SPY chains: net GEX per strike equals V2\'s stored table; per-1% is ×0.01', () => {
  for (const snap of fixture) {
    const chain = { spot: snap.universe[1], capturedAt: T(snap.capturedAt), standardMultiplier: 100, contracts: snap.contracts.map(c => ({ symbol: '', expiration: c.expiration.slice(0, 10), settlement: 'P', putCall: c.putCall, strike: c.strike, multiplier: c.multiplier, nonStandard: false, gamma: c.gamma, iv: null, openInterest: c.openInterest, volume: null })) };
    const sel = selectChain(chain, { expiries: 'all', strikes: 'all' });
    assert.equal(sel.contracts.length, snap.contracts.length); assert.equal(sel.coverage.expired, 0); // 19:59 UTC = 15:59 EDT: 0DTE still live
    assert.equal(sel.coverage.gammaProvider, snap.contracts.length); // provider gamma 0 counts as provider gamma
    const v2 = optionProfile(sel, { weight: 'gex', units: 'usd_1x', sign: 'classic', spot: chain.spot }), pct = optionProfile(sel, { weight: 'gex', units: 'usd_1pct', sign: 'classic', spot: chain.spot });
    const mine = new Map(v2.rows.map(r => [r.strike, r.net])), mine1 = new Map(pct.rows.map(r => [r.strike, r.net]));
    for (const [strike, net] of snap.strikeNet) { near(mine.get(strike), net); near(mine1.get(strike), net * 0.01); }
    // Selection 'near'/40 = V2's near2_40 universe: the same levels.
    const n = selectChain(chain, {});
    const g = computeGex(n.contracts.map(c => ({ ...c })), chain.spot);
    assert.equal(g.callWall, snap.overlays.options_gamma_call_wall); assert.equal(g.putWall, snap.overlays.options_gamma_put_wall);
    // OI profile: independent sum per strike from the raw fixture rows.
    const oi = optionProfile(sel, { weight: 'oi' }), want = new Map();
    for (const c of snap.contracts) { const w = want.get(c.strike) || { call: 0, put: 0 }; w[c.putCall === 'CALL' ? 'call' : 'put'] += c.openInterest; want.set(c.strike, w); }
    for (const r of oi.rows) { assert.equal(r.call, want.get(r.strike).call); assert.equal(r.put, want.get(r.strike).put); assert.equal(r.net, r.call - r.put); }
  }
});

test('missing gamma is modelled from IV with an exact ACT/365F time to expiry (EDT and across the DST change)', () => {
  // As-of 2026-10-01 20:00 UTC, PM expiry 2026-10-31 16:00 EDT = 20:00 UTC → T = 30/365.
  let sel = selectChain(chainOf([k('CALL', 100, { gamma: -999, iv: 0.2 })], { capturedAt: T('2026-10-01T20:00:00Z') }), { expiries: 'all', strikes: 'all' });
  assert.equal(sel.contracts[0].gammaSource, 'modelled'); near(sel.contracts[0].gamma, 0.06954844076977439, 1e-12); assert.equal(sel.coverage.gammaModelled, 1);
  // As-of 2026-11-02 20:00 UTC (15:00 EST), expiry 2026-11-06 16:00 EST = 21:00 UTC → 97 h.
  sel = selectChain(chainOf([k('CALL', 100, { expiration: '2026-11-06', gamma: null, iv: 0.2 })], { capturedAt: T('2026-11-02T20:00:00Z') }), { expiries: 'all', strikes: 'all' });
  near(sel.contracts[0].gamma, 0.18954931149458745, 1e-12); assert.equal(sel.contracts[0].dte, 4);
  // Neither gamma nor IV: kept for OI/volume, skipped for gamma weights.
  sel = selectChain(chainOf([k('CALL', 100, { gamma: null, iv: null, openInterest: 7, volume: 3 }), k('PUT', 100)]), { expiries: 'all', strikes: 'all' });
  assert.equal(sel.coverage.noGamma, 1);
  assert.equal(optionProfile(sel, { weight: 'oi' }).totals.call, 7); assert.equal(optionProfile(sel, { weight: 'volume' }).totals.call, 3);
  const g = optionProfile(sel, { weight: 'gamma_oi' }); assert.equal(g.skipped, 1); assert.equal(g.totals.call, 0); near(g.totals.put, 0.05 * 100 * 100);
  near(optionProfile(sel, { weight: 'gamma_volume' }).totals.put, 0.05 * 10 * 100);
});

test('expiry instants and expired contracts: PM 16:00 / AM 09:30 New York, exact across EDT→EST', () => {
  assert.equal(optionExpiryMs('2026-10-30'), T('2026-10-30T20:00:00Z')); assert.equal(optionExpiryMs('2026-11-02'), T('2026-11-02T21:00:00Z'));
  assert.equal(optionExpiryMs('2026-10-16', 'A'), T('2026-10-16T13:30:00Z')); assert.equal(zonedTimeMs('2027-03-15', 9, 30), T('2027-03-15T13:30:00Z'));
  const one = (exp, at, settlement = 'P') => selectChain(chainOf([k('CALL', 100, { expiration: exp, settlement })], { capturedAt: T(at) }), { expiries: 'all', strikes: 'all' });
  let s = one('2026-11-02', '2026-11-02T20:59:59Z'); assert.equal(s.contracts.length, 1); assert.equal(s.contracts[0].dte, 0); assert.equal(s.today, '2026-11-02');
  s = one('2026-11-02', '2026-11-02T21:00:00Z'); assert.equal(s.contracts.length, 0); assert.equal(s.coverage.expired, 1);
  s = one('2026-11-02', '2026-11-02T20:00:00Z'); assert.equal(s.contracts.length, 1); // a fixed EDT offset would call this expired
  assert.equal(one('2026-10-16', '2026-10-16T13:29:00Z', 'A').contracts.length, 1); assert.equal(one('2026-10-16', '2026-10-16T13:30:00Z', 'A').coverage.expired, 1);
  // 0DTE selection uses the New York date: 2026-11-03 02:00 UTC is still 2026-11-02 in New York.
  assert.equal(nyDateOf(T('2026-11-03T02:00:00Z')), '2026-11-02');
  s = selectChain(chainOf([k('CALL', 100, { expiration: '2026-11-03' }), k('CALL', 100, { expiration: '2026-11-04' })], { capturedAt: T('2026-11-03T02:00:00Z') }), { expiries: '0dte', strikes: 'all' });
  assert.deepEqual(s.chosen, []); assert.equal(s.coverage.partial, true); // nothing expires on 2026-11-02 → empty, flagged
  // > 45 days out is outside the window.
  s = one('2026-12-31', '2026-10-01T15:00:00Z'); assert.equal(s.coverage.beyondWindow, 1);
});

test('F14.01 selectors and coverage: expiries, strike ranges, partial chains, zero/missing OI, non-standard and bad rows', () => {
  const rows = [];
  for (const exp of ['2026-10-02', '2026-10-09', '2026-10-16']) for (const K of [96, 98, 99, 100, 101, 102, 104]) { rows.push(k('CALL', K, { expiration: exp })); rows.push(k('PUT', K, { expiration: exp })); }
  rows.push(k('CALL', 106, { expiration: '2026-10-02' })); // call-only strike
  rows.push(k('PUT', 100, { expiration: '2026-10-02', multiplier: 10 })); // adjusted/non-standard
  rows.push(k('PUT', 99, { expiration: '2026-10-09', nonStandard: true }));
  rows.push(k('CALL', -1), { ...k('CALL', 100), putCall: 'X' }, k('CALL', 100, { expiration: '2026-10-1' }));
  rows.push(k('CALL', 97, { expiration: '2026-10-09', openInterest: 0 }), k('PUT', 97, { expiration: '2026-10-09', openInterest: null, volume: -1 }));
  const chain = chainOf(rows, { spot: 100.4, capturedAt: T('2026-10-01T15:00:00Z') });
  let s = selectChain(chain, {});
  assert.deepEqual(s.expirations, ['2026-10-02', '2026-10-09', '2026-10-16']); assert.deepEqual(s.chosen, ['2026-10-02', '2026-10-09']);
  assert.equal(s.coverage.badRow, 3); assert.equal(s.coverage.nonStandard, 2); assert.equal(s.coverage.zeroOi, 1); assert.equal(s.coverage.noOi, 1); assert.equal(s.coverage.noVolume, 1);
  assert.equal(s.coverage.callOnly, 1); assert.equal(s.coverage.putOnly, 0); assert.equal(s.coverage.partial, true);
  // Nearest 2 strikes to 100.4: 100 (0.4) then 101 (0.6). Ties → lower strike: spot 100.5 → 100 and 101 tie, both kept with count 2; count 1 keeps 100.
  s = selectChain(chain, { expiries: '2026-10-16', strikes: 'count', count: 2 });
  assert.deepEqual([...new Set(s.contracts.map(c => c.strike))].sort((a, b) => a - b), [100, 101]); assert.equal(s.coverage.partial, false); assert.equal(s.coverage.outsideRange, 10);
  s = selectChain({ ...chain, spot: 100.5 }, { expiries: '2026-10-16', strikes: 'count', count: 1 }); assert.deepEqual([...new Set(s.contracts.map(c => c.strike))], [100]);
  // ±2 % of 100 = 98…102 inclusive.
  s = selectChain({ ...chain, spot: 100 }, { expiries: '2026-10-16', strikes: 'pct', pct: 2 }); assert.deepEqual([...new Set(s.contracts.map(c => c.strike))].sort((a, b) => a - b), [98, 99, 100, 101, 102]);
  s = selectChain(chain, { expiries: 'all', strikes: 'all' }); assert.deepEqual(s.chosen, s.expirations); assert.equal(s.coverage.outsideExpiry, 0);
  s = selectChain(chain, { expiries: '2026-10-23' }); assert.equal(s.contracts.length, 0); assert.equal(s.coverage.partial, true);
  // Split by expiry: per-strike byExpiry adds up to the total.
  const p = optionProfile(selectChain(chain, { expiries: 'all', strikes: 'all' }), { weight: 'oi' });
  for (const r of p.rows) assert.equal(Object.values(r.byExpiry).reduce((a, b) => a + b, 0), r.total);
  assert.equal(p.rows.find(r => r.strike === 100).byExpiry['2026-10-02'], 200); // call 100 + put 100; the non-standard put is excluded
});

test('E22 activity levels: ranked call/put/total strikes, ties nearer spot then lower strike, zeros never rank, projected', () => {
  const profile = { weight: 'oi', rows: [
    { strike: 95, call: 0, put: 500, total: 500 }, { strike: 98, call: 300, put: 500, total: 800 }, { strike: 100, call: 300, put: 0, total: 300 },
    { strike: 102, call: 300, put: 100, total: 400 }, { strike: 105, call: 900, put: 0, total: 900 }] };
  const L = activityLevels(profile, { spot: 100.5, project: x => x * 2 });
  const by = p => L.filter(l => l.kind.startsWith('act_' + p)).map(l => l.source);
  assert.deepEqual(by('call'), [105, 100, 102]); // 300-ties: 100 (0.5 away) before 102 (1.5) before 98 (2.5)
  assert.deepEqual(by('put'), [98, 95, 102]); // 500-tie: 98 (2.0 away) before 95 (5.5)
  assert.deepEqual(by('total'), [105, 98, 95]);
  assert.equal(L.find(l => l.kind === 'act_call_1').label, 'Call OI #1 (call side)'); assert.equal(L.find(l => l.kind === 'act_call_1').price, 210);
  assert.equal(activityLevels({ weight: 'volume', rows: [{ strike: 1, call: 0, put: 0, total: 0 }] }, { spot: 1 }).length, 0);
});

test('Schwab chain read path keeps volume, IV (percent → decimal), settlement style and the non-standard flag', () => {
  const payload = { symbol: 'SPX', underlyingPrice: 6500, underlying: { last: 6500 }, callExpDateMap: { '2026-10-16:15': { '6500.0': [{ putCall: 'CALL', symbol: 'SPX 261016C6500', strikePrice: 6500, multiplier: 100, gamma: -999, volatility: 18.5, openInterest: 10, totalVolume: 4, settlementType: 'A', nonStandard: false, delta: 0.5, theta: -1, vega: 1, rho: 0.1, daysToExpiration: 15 }] } },
    putExpDateMap: { '2026-10-16:15': { '6500.0': [{ putCall: 'PUT', symbol: 'SPX 261016P6500', strikePrice: 6500, multiplier: 100, gamma: 0.001, volatility: -999, openInterest: 12, totalVolume: 'x', isNonStandard: true }] } } };
  const n = normaliseChain(payload, 'SPX', T('2026-10-01T15:00:00Z')), [c, p] = n.contracts;
  assert.equal(c.volume, 4); near(c.iv, 0.185); assert.equal(c.settlement_type, 'A'); assert.equal(c.non_standard, false);
  assert.equal(p.volume, null); assert.equal(p.iv, null); assert.equal(p.settlement_type, 'P'); assert.equal(p.non_standard, true);
  const core = chainContracts(n), sel = selectChain({ ...n, contracts: core }, { expiries: 'all', strikes: 'all' });
  assert.equal(sel.coverage.nonStandard, 1); assert.equal(sel.contracts[0].gammaSource, 'modelled'); // −999 gamma → modelled from IV
  const back = unpackChain(JSON.parse(JSON.stringify(packChain({ source: 'schwab', underlying: 'SPX', spot: 6500, capturedAt: n.capturedAt, contracts: core }))));
  assert.deepEqual(back.contracts, core); assert.equal(back.spot, 6500);
  assert.throws(() => unpackChain({ v: 2, rows: [], fields: [] }), /unsupported/);
});

const packed = (sym, iso, spot = 100) => packChain({ source: 'schwab', underlying: sym, spot, capturedAt: T(iso), contracts: [k('CALL', 100)] });

test('F14.13 chain captures: New York day folders across DST, latest at or before t (never later), retention', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chains-')), store = new ChainStore(dir, { retentionDays: 30 });
  try {
    for (const iso of ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '2026-11-02T03:30:00Z', '2026-11-02T15:00:00Z']) await store.save(packed('QQQ', iso));
    // 05:30Z = 01:30 EDT and 06:30Z = 01:30 EST, both 2026-11-01; 03:30Z on the 2nd = 22:30 EST on the 1st.
    assert.deepEqual(await store.dates('QQQ'), ['2026-11-01', '2026-11-02']);
    assert.deepEqual(await store.times('QQQ', '2026-11-01'), ['2026-11-01T05:30:00Z', '2026-11-01T06:30:00Z', '2026-11-02T03:30:00Z'].map(T));
    assert.equal((await store.at('QQQ', T('2026-11-01T06:00:00Z'))).capturedAt, T('2026-11-01T05:30:00Z'));
    assert.equal((await store.at('QQQ', T('2026-11-01T06:30:00Z'))).capturedAt, T('2026-11-01T06:30:00Z')); // exact time included
    assert.equal((await store.at('QQQ', T('2026-11-02T14:59:59Z'))).capturedAt, T('2026-11-02T03:30:00Z')); // previous NY day
    assert.equal(await store.at('QQQ', T('2026-11-01T05:29:59Z')), null); // before the first capture: nothing, not a later one
    assert.equal(await store.at('SPY', T('2026-11-02T15:00:00Z')), null);
    const recent = await store.recent('QQQ', T('2026-11-02T03:30:00Z'));
    assert.deepEqual(recent.map(d => [d.date, d.times.length]), [['2026-11-01', 3]]); // the 2nd's 15:00Z capture is later → not listed
    await store.noteRatio('QQQ', T('2026-11-02T15:00:00Z'), 'NQ', 41.5, 'live ratio');
    assert.equal((await store.ratioFor('QQQ', T('2026-11-02T15:00:00Z'), 'NQ')).ratio, 41.5); assert.equal(await store.ratioFor('QQQ', T('2026-11-02T15:00:00Z'), 'ES'), null);
    // Retention: a 2026-12-05 capture prunes days before 2026-11-05.
    await store.save(packed('QQQ', '2026-12-05T15:00:00Z'));
    assert.deepEqual(await store.dates('QQQ'), ['2026-12-05']);
    await assert.rejects(store.save(packed('../x', '2026-12-05T15:00:00Z')), /bad symbol/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('GexService: each fetched Schwab chain is captured; the panel chain is current, as-of, or a replay\'s position — never later', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gexsvc-')), fetches = [];
  let now = T('2026-10-01T15:00:00Z'); const realNow = Date.now; Date.now = () => now;
  try {
    const rawChain = spot => ({ symbol: 'QQQ', underlyingPrice: spot, underlying: { last: spot }, callExpDateMap: { '2026-10-02:1': { '100.0': [{ putCall: 'CALL', strikePrice: 100, multiplier: 100, gamma: 0.05, openInterest: 10, totalVolume: 2, volatility: 20, delta: 0.5, theta: -0.1, vega: 0.1, rho: 0.01, daysToExpiration: 1 }] } },
      putExpDateMap: { '2026-10-02:1': { '100.0': [{ putCall: 'PUT', strikePrice: 100, multiplier: 100, gamma: 0.04, openInterest: 20, totalVolume: 3, volatility: 21, delta: -0.5, theta: -0.1, vega: 0.1, rho: 0.01, daysToExpiration: 1 }] } } });
    const markets = new Map(), service = { runtime: dir, markets, sources: new Map([['schwab', { api: { chain: async sym => { fetches.push(sym); return rawChain(100 + fetches.length); } } }]]), sourceStatus: { schwab: { state: 'connected' } }, addInstrument: async () => {} };
    const qqq = new Market('US:QQQ'); qqq.id = 'schwab|US:QQQ'; markets.set(qqq.id, qqq);
    const gex = new GexService(service, { chainMaxAgeMs: 60e3 });
    const r1 = await gex.refresh(qqq.id, 'auto'); assert.equal(r1.status, 'ok');
    now += 30e3; await gex.refresh(qqq.id, 'auto'); assert.equal(fetches.length, 1); // cached: one capture per minute at most
    now += 45e3; await gex.refresh(qqq.id, 'auto'); assert.equal(fetches.length, 2);
    const files = readdirSync(join(dir, 'options-chains', 'QQQ', '2026-10-01')); assert.equal(files.length, 2);
    const live = await gex.chainFor(qqq.id, null);
    assert.equal(live.chain.capturedAt, T('2026-10-01T15:01:15Z')); assert.equal(live.chain.spot, 102); assert.equal(live.ratio, 1);
    assert.deepEqual(live.captures[0].times, [T('2026-10-01T15:00:00Z'), T('2026-10-01T15:01:15Z')]);
    const asOf = await gex.chainFor(qqq.id, T('2026-10-01T15:01:14Z'));
    assert.equal(asOf.chain.capturedAt, T('2026-10-01T15:00:00Z')); assert.equal(asOf.chain.spot, 101);
    const p = optionProfile(selectChain(unpackChain(asOf.chain), { expiries: 'all', strikes: 'all' }), { weight: 'gex', units: 'usd_1pct', spot: asOf.chain.spot });
    near(p.totals.net, (0.05 * 10 - 0.04 * 20) * 100 * 101 * 101 * 0.01);
    assert.match((await gex.chainFor(qqq.id, T('2026-10-01T14:59:00Z'))).note, /no QQQ chain captured at or before/);
    // A replayed NQ market: the capture at or before its last trade, with the recorded NQ/QQQ ratio.
    const nq = new Market('CME:NQZ6'); nq.id = 'replay-1|CME:NQZ6'; markets.set(nq.id, nq);
    nq.apply(['T', 'CME:NQZ6', 'U', T('2026-10-01T15:00:30Z') * 1000, 31060, 1, 'B', '', '', '', 0, 0, 0, 0]);
    let rp = await gex.chainFor(nq.id, null);
    assert.equal(rp.asOf, T('2026-10-01T15:00:30Z')); assert.equal(rp.chain.capturedAt, T('2026-10-01T15:00:00Z')); assert.equal(rp.ratio, null); assert.match(rp.note, /no NQ\/QQQ ratio/);
    assert.deepEqual(rp.captures[0].times, [T('2026-10-01T15:00:00Z')]); // the later capture is not offered to the replay
    await gex.captures.noteRatio('QQQ', T('2026-10-01T15:00:00Z'), 'NQ', 307.5, 'ratio 307.5');
    rp = await gex.chainFor(nq.id, null); assert.equal(rp.ratio, 307.5);
    // A capture write failure is reported, not hidden.
    gex.captures.root = join(dir, 'missing\0bad'); now += 61e3; await gex.refresh(qqq.id, 'auto');
    assert.match((await gex.chainFor(qqq.id, null)).captureError, /chain capture not saved/);
  } finally { Date.now = realNow; rmSync(dir, { recursive: true }); }
});

test('options on the future (simulator): the panel chain is Black-76 gamma in futures units', async () => {
  const { DeskService } = await import('../server/desk/service.mjs');
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const dir = mkdtempSync(join(tmpdir(), 'gexcme-'));
  const s = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 } });
  await s.start();
  try {
    await s.addInstrument('sim|CME:ESZ6');
    s.gex.add({ send() {} }, 'sim|CME:ESZ6', 'cme');
    let r; for (let i = 0; i < 40 && r?.status !== 'ok'; i++) { r = await s.gex.refresh('sim|CME:ESZ6', 'cme'); if (r.status !== 'ok') await new Promise(res => setTimeout(res, 100)); }
    assert.equal(r.status, 'ok');
    const reply = await s.gex.chainFor('sim|CME:ESZ6', null), chain = unpackChain(reply.chain);
    assert.equal(chain.source, 'cme'); assert.equal(chain.underlyingPointValue, 50); assert.equal(chain.standardMultiplier, 50); assert.equal(reply.ratio, 1);
    const sel = selectChain(chain, { expiries: 'all', strikes: 'all' });
    assert.ok(sel.contracts.length > 0); assert.equal(sel.coverage.nonStandard, 0); assert.equal(sel.coverage.noVolume, sel.contracts.length);
    const fut = optionProfile(sel, { weight: 'gex', units: 'units_1pt', sign: 'classic', spot: chain.spot, underlyingPointValue: chain.underlyingPointValue });
    let want = 0; for (const c of sel.contracts) want += (c.putCall === 'CALL' ? 1 : -1) * c.gamma * c.openInterest; // futures contracts per point
    near(fut.totals.net, want, 1e-9);
    assert.equal(optionProfile(sel, { weight: 'volume' }).skipped, sel.contracts.length);
    assert.ok(!existsSync(join(dir, 'options-chains'))); // only Schwab chains are captured
  } finally { await s.stop(); rmSync(dir, { recursive: true }); }
});
