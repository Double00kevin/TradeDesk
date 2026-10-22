// Step 11c — TradeDesk's own options studies (docs/DEFINITIONS.md#options): F14.04 / E29 TD Hedging
// Profile (classic) and E28 TD GEX Heatmap (classic) from TradeDesk's own chain captures. Expected values
// are the definition's hand-worked examples, re-derived independently (Python math.erfc, see the handoff
// report) — never from this code. Synthetic fixtures only: not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hedgingProfile, hedgingInputs, bsDelta, black76Delta, normCdfHi, snapshotAt, hedgingCaption, HEDGING_VERSION } from '../src/core/hedging.mjs';
import { heatmapBuckets, captureTiles, heatScale, GEX_HEATMAP_VERSION } from '../src/core/gex-heatmap.mjs';
import { selectChain, packChain, unpackChain, chainContracts, bsGamma, zonedTimeMs, PACK_FIELDS } from '../src/core/gex.mjs';
import { ChainStore, GexService, heatmapSelection } from '../server/desk/gex.mjs';
import { normaliseChain } from '../server/desk/schwab.mjs';
import { Market } from '../server/desk/market.mjs';

const T = s => Date.parse(s);
const within = (a, b, tol) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} ≠ ${b} (±${tol})`);
const T30 = 30 / 365;
const vc = (putCall, strike, extra = {}) => ({ putCall, strike, multiplier: 100, iv: 0.2, openInterest: 1000, T: T30, ...extra });

// ---- F14.04 / E29 TD Hedging Profile ------------------------------------------------------------

test('E29 validation example: Greeks, D(100), G(100), amplifying, D(101) and the +1,445.6 share hedge change; no-IV contract excluded and counted', () => {
  // Greeks to 1e-6 (definition).
  within(bsDelta(100, 100, T30, 0.2, true), 0.511436, 1e-6); within(bsDelta(100, 95, T30, 0.2, false), -0.177940, 1e-6);
  within(bsGamma(100, 100, T30, 0.2), 0.069548, 1e-6); within(bsGamma(100, 95, T30, 0.2), 0.045433, 1e-6);
  const contracts = [vc('CALL', 100), vc('PUT', 95, { openInterest: 2000 }), vc('CALL', 105, { iv: null })];
  const p = hedgingProfile(contracts, { spot: 100 });
  assert.equal(p.status, 'ok'); assert.equal(p.version, HEDGING_VERSION); assert.equal(p.units, 'shares');
  assert.equal(p.used, 2); assert.equal(p.excluded.noIv, 1);
  within(p.atSpot.D, 86731.6, 0.1); within(p.atSpot.G, -2131.8, 0.1); assert.equal(p.atSpot.cls, 'amplifying');
  assert.equal(p.grid.length, 41); assert.equal(p.grid[20].x, 100); within(p.grid[0].x, 95, 1e-9); within(p.grid[40].x, 105, 1e-9);
  const at101 = p.grid[24]; within(at101.x, 101, 1e-9);
  within(at101.D, 85286.0, 0.1); within(at101.change, 1445.6, 0.1); assert.ok(at101.change > 0); // buy into the rise
  within(at101.H, -at101.D, 1e-9);
});

test('E29 classes, neutral band and the neutral crossing (independent: band 480.38 = 5 % of |G(95)| 9,607.6; G = 0 at 101.728484)', () => {
  const p = hedgingProfile([vc('CALL', 100), vc('PUT', 95, { openInterest: 2000 })], { spot: 100 });
  within(p.band, 480.380823, 1e-5);
  const cls = x => p.grid.find(g => Math.abs(g.x - x) < 1e-9).cls;
  assert.equal(cls(101.25), 'amplifying'); assert.equal(cls(101.5), 'neutral'); assert.equal(cls(102.25), 'neutral'); assert.equal(cls(102.5), 'attenuating'); assert.equal(cls(95), 'amplifying');
  assert.equal(p.crossings.length, 1); within(p.crossings[0].x, 101.728484, 1e-6);
  // The ETF chain on a future: strikes ×ratio, hedge change also in futures = shares ÷ (ratio × point value).
  const f = hedgingProfile([vc('CALL', 100), vc('PUT', 95, { openInterest: 2000 })], { spot: 100, project: x => x * 41.5, futures: { ratio: 41.5, pointValue: 20 } });
  within(f.grid[24].changeFutures, 1.741753, 1e-6); within(f.grid[24].price, 4191.5, 1e-6); within(f.crossings[0].price, 101.728484 * 41.5, 1e-4);
});

test('E29 real path: a Schwab chain → capture (packed) → selectChain → profile gives the same values; T from the as-of and the PM expiry', () => {
  const raw = { symbol: 'XYZ', underlyingPrice: 100, underlying: { last: 100 },
    callExpDateMap: { '2026-10-31:30': { '100.0': [{ putCall: 'CALL', symbol: 'XYZ C100', strikePrice: 100, multiplier: 100, gamma: 0.0695, delta: 0.51, volatility: 20, openInterest: 1000, totalVolume: 5, bid: 2.2, ask: 2.4, last: 2.3 }] } },
    putExpDateMap: { '2026-10-31:30': { '95.0': [{ putCall: 'PUT', symbol: 'XYZ P95', strikePrice: 95, multiplier: 100, gamma: 0.045, delta: -0.18, volatility: 20, openInterest: 2000, totalVolume: 7 }],
      '90.0': [{ putCall: 'PUT', symbol: 'XYZ P90', strikePrice: 90, multiplier: 100, gamma: 0.01, volatility: -999, openInterest: 50 }] } } };
  const n = normaliseChain(raw, 'XYZ', T('2026-10-01T20:00:00Z')); // 16:00 EDT; expiry 2026-10-31 16:00 EDT → 30 days
  const packed = JSON.parse(JSON.stringify(packChain({ source: 'schwab', underlying: 'XYZ', spot: n.spot, capturedAt: n.capturedAt, contracts: chainContracts(n) })));
  assert.deepEqual(packed.fields, PACK_FIELDS); assert.ok(['delta', 'bid', 'ask', 'lastPrice'].every(f => packed.fields.includes(f))); // step 11c capture fields
  const chain = unpackChain(packed), call = chain.contracts.find(c => c.strike === 100);
  assert.equal(call.delta, 0.51); assert.equal(call.bid, 2.2); assert.equal(call.ask, 2.4); assert.equal(call.lastPrice, 2.3);
  const sel = selectChain(chain, { expiries: 'all', strikes: 'all' });
  within(sel.contracts[0].T, 30 / 365, 1e-15);
  const p = hedgingProfile(sel.contracts, { spot: chain.spot, asOf: chain.capturedAt });
  assert.equal(p.used, 2); assert.equal(p.excluded.noIv, 1); // the 90 put has no IV (−999) → left out, counted
  within(p.atSpot.D, 86731.6, 0.1); within(p.grid[24].change, 1445.6, 0.1);
  // An older capture (8a fields only) still unpacks; the new fields read as absent.
  const old = { ...packed, fields: packed.fields.slice(0, 11), rows: packed.rows.map(r => r.slice(0, 11)) };
  assert.equal(unpackChain(old).contracts[0].delta, undefined);
  assert.equal(hedgingProfile(selectChain(unpackChain(old), { expiries: 'all', strikes: 'all' }).contracts, { spot: 100 }).used, 2);
});

test('E29 options on futures: Black-76 delta, units = futures contracts (u = point value)', () => {
  within(black76Delta(6500, 6500, T30, 0.2, true), 0.511436, 1e-6); within(black76Delta(6500, 6500, T30, 0.2, false), 0.511436 - 1, 1e-6);
  const p = hedgingProfile([{ putCall: 'CALL', strike: 6500, multiplier: 50, iv: 0.2, openInterest: 100, T: T30 }], { spot: 6500, model: 'black76', underlyingPointValue: 50 });
  assert.equal(p.units, 'futures'); within(p.atSpot.D, 51.143575, 1e-5); // OI × Δ futures
  assert.ok(p.atSpot.G > 0); assert.equal(p.atSpot.cls, 'attenuating');
});

test('E29 edges: expiry roll (expired at the as-of → excluded), DST-exact time to expiry, missing data, no hindsight', () => {
  const chainAt = (iso, rows) => ({ spot: 100, capturedAt: T(iso), standardMultiplier: 100, contracts: rows });
  const row = (exp, extra = {}) => ({ symbol: 'C' + exp, expiration: exp, settlement: 'P', putCall: 'CALL', strike: 100, multiplier: 100, nonStandard: false, gamma: 0.05, iv: 0.2, openInterest: 100, volume: 1, ...extra });
  // 2026-11-02 PM expiry: included at 20:59:59Z (15:59:59 EST), expired at 21:00:00Z.
  const rows = [row('2026-11-02'), row('2026-11-06')];
  assert.equal(hedgingProfile(selectChain(chainAt('2026-11-02T20:59:59Z', rows), { expiries: 'all', strikes: 'all' }).contracts, { spot: 100 }).used, 2);
  const after = selectChain(chainAt('2026-11-02T21:00:00Z', rows), { expiries: 'all', strikes: 'all' });
  assert.equal(after.coverage.expired, 1); assert.equal(hedgingProfile(after.contracts, { spot: 100 }).used, 1);
  // DST: as-of 2026-11-02 20:00Z (15:00 EST) → 2026-11-06 16:00 EST = 21:00Z: 97 h (a fixed EDT offset would give 96 h).
  const dst = selectChain(chainAt('2026-11-02T20:00:00Z', [row('2026-11-06')]), { expiries: 'all', strikes: 'all' });
  within(dst.contracts[0].T, 97 / 8760, 1e-15);
  const d = hedgingProfile(dst.contracts, { spot: 100 });
  within(d.atSpot.D, 100 * 100 * 0.5041979365, 1e-4); within(d.atSpot.G, 100 * 100 * 0.1895493115, 1e-4); // independent (96 h gives Δ 0.5041762424)
  assert.match(hedgingCaption(T('2026-11-02T20:00:00Z')), /as of 15:00 EST$/); assert.match(hedgingCaption(T('2026-10-01T20:00:00Z')), /as of 16:00 EDT$/);
  assert.match(hedgingCaption(null), /^estimated, assumed \+call\/−put dealer position$/);
  // Missing data: no usable contract → unavailable, nothing drawn, no zeros; OI missing counted.
  const none = hedgingProfile([vc('CALL', 100, { iv: 0 }), vc('PUT', 95, { openInterest: null }), vc('CALL', 99, { T: 0 })], { spot: 100 });
  assert.equal(none.status, 'unavailable'); assert.deepEqual(none.grid, []); assert.equal(none.atSpot, null);
  assert.deepEqual(none.excluded, { noIv: 1, noOi: 1, noTime: 1, badRow: 0 });
  assert.equal(hedgingProfile([vc('CALL', 100)], { spot: NaN }).status, 'unavailable');
  assert.deepEqual(hedgingInputs([{ putCall: 'X', strike: 1, multiplier: 100 }]).excluded.badRow, 1);
  // No hindsight: the profile at t uses the newest snapshot received ≤ t.
  const snaps = [{ capturedAt: 100 }, { capturedAt: 300 }, { capturedAt: 200 }];
  assert.equal(snapshotAt(snaps, 299).capturedAt, 200); assert.equal(snapshotAt(snaps, 300).capturedAt, 300); assert.equal(snapshotAt(snaps, 99), null);
  assert.equal(normCdfHi(0), 0.5); within(normCdfHi(-3), 0.0013498980316301, 1e-15);
});

// ---- E28 TD GEX Heatmap ---------------------------------------------------------------------------

const k = (putCall, strike, gamma, openInterest, extra = {}) => ({ symbol: putCall[0] + strike + (extra.expiration || ''), expiration: '2026-10-16', settlement: 'P', putCall, strike, multiplier: 100, nonStandard: false, gamma, iv: 0.2, openInterest, volume: 1, ...extra });
const cap = (iso, spot, contracts, sym = 'SPY') => packChain({ source: 'schwab', underlying: sym, spot, capturedAt: T(iso), contracts });
// 2026-10-15 is EDT: 09:30 New York = 13:30Z.
const C0931 = () => cap('2026-10-15T13:31:00Z', 451, [k('CALL', 450, 0.01, 10), k('PUT', 450, 0.01, 10)]);
const C0934 = () => cap('2026-10-15T13:34:00Z', 450, [k('CALL', 450, 0.02, 1000), k('PUT', 450, 0.018, 1500)]);

test('E28 validation example: 09:31 and 09:34 in 09:30–09:35 → 09:34 used; 450 tile = −141,750,000 exactly; 09:35–09:40 without a capture is blank', () => {
  const plan = heatmapBuckets([T('2026-10-15T13:31:00Z'), T('2026-10-15T13:34:00Z')], { from: T('2026-10-15T13:30:00Z'), until: T('2026-10-15T13:40:00Z') });
  assert.deepEqual(plan.map(b => [new Date(b.start).toISOString().slice(11, 16), b.capturedAt, b.final]), [['13:30', T('2026-10-15T13:34:00Z'), true], ['13:35', null, true], ['13:40', null, false]]);
  const t = captureTiles(unpackChain(C0934()), { sel: { expiries: 'all', strikes: 'all' } });
  // "Exact" = to double precision: 0.018 × 1,500 × 100 × 450² is not representable exactly (|error| ≈ 1e-7 of a dollar).
  assert.equal(t.tiles.length, 1); assert.equal(t.tiles[0].strike, 450); assert.equal(t.tiles[0].price, 450); within(t.tiles[0].value, -141750000, 1e-6);
  // Exact bucket boundary: a capture at 09:35:00 belongs to 09:35–09:40, not to 09:30–09:35.
  const edge = heatmapBuckets([T('2026-10-15T13:35:00Z')], { from: T('2026-10-15T13:30:00Z'), until: T('2026-10-15T13:39:00Z') });
  assert.equal(edge[0].capturedAt, null); assert.equal(edge[1].capturedAt, T('2026-10-15T13:35:00Z')); assert.equal(edge[1].final, false);
  assert.deepEqual(heatmapBuckets([1], { from: 10, until: 5 }), []);
  assert.equal(heatScale([{ tiles: [{ strike: 1, price: 1, value: -5 }, { strike: 2, price: 2, value: 3 }] }]), 5);
  assert.equal(heatScale([{ tiles: [{ strike: 1, price: 1, value: -5 }, { strike: 2, price: 2, value: 3 }] }], { low: 1.5 }), 3); // visible tiles only
});

test('E28 DST: 5-minute buckets stay aligned to New York wall-clock through the repeated 01:00 hour (2026-11-01)', () => {
  const plan = heatmapBuckets([], { from: T('2026-11-01T05:00:00Z'), until: T('2026-11-01T06:59:59Z'), bucketMs: 300000 }); // 01:00 EDT → 01:59:59 EST
  assert.equal(plan.length, 24); assert.equal(new Set(plan.map(b => b.start)).size, 24);
  const ny = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
  assert.equal(ny.format(new Date(plan[0].start)), '01:00 EDT'); assert.equal(ny.format(new Date(plan[12].start)), '01:00 EST');
  for (const b of plan) assert.equal(Number(ny.format(new Date(b.start)).slice(3, 5)) % 5, 0);
});

function svc(dir, markets = new Map()) { return new GexService({ runtime: dir, markets, sources: new Map(), sourceStatus: {} }); }

test('E28 server path: heatmapFor over stored captures — last capture per bucket, blanks, futures ratio per capture, partial and unreadable captures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heat-'));
  try {
    const markets = new Map(), spy = new Market('US:SPY'); spy.id = 'schwab|US:SPY'; markets.set(spy.id, spy);
    const es = new Market('CME:ESZ6'); es.id = 'rithmic|CME:ESZ6'; markets.set(es.id, es);
    const gex = svc(dir, markets);
    for (const c of [C0931(), C0934(), cap('2026-10-15T13:41:00Z', 452, [k('CALL', 450, 0.02, 1000), k('CALL', 455, 0.01, 100)])]) await gex.captures.save(c);
    await gex.captures.noteRatio('SPY', T('2026-10-15T13:34:00Z'), 'ES', 10.1, 'live ratio');
    const sel = { expiries: 'all', strikes: 'all' }, from = T('2026-10-15T13:30:00Z'), until = T('2026-10-15T13:44:00Z');
    const h = await gex.heatmapFor(spy.id, { from, until, sel });
    assert.equal(h.version, GEX_HEATMAP_VERSION); assert.equal(h.underlying, 'SPY'); assert.equal(h.captures, 3);
    assert.deepEqual(h.buckets.map(b => b.capturedAt), [T('2026-10-15T13:34:00Z'), null, T('2026-10-15T13:41:00Z')]);
    assert.deepEqual(h.buckets.map(b => b.final), [true, true, false]); // 09:40–09:45 holds the cap → provisional
    assert.equal(h.buckets[0].tiles.length, 1); within(h.buckets[0].tiles[0].value, -141750000, 1e-6); assert.deepEqual(h.buckets[1].tiles, []);
    assert.equal(h.buckets[2].partial, true); // 450 and 455 have calls only
    assert.deepEqual(h.buckets[2].tiles.map(t => t.value), [0.02 * 1000 * 100 * 452 * 452, 0.01 * 100 * 100 * 452 * 452]);
    // ES: strikes projected with each capture's own ratio; a capture with none keeps SPY strikes and is flagged.
    const f = await gex.heatmapFor(es.id, { from, until, sel });
    assert.equal(f.buckets[0].ratio, 10.1); assert.equal(f.buckets[0].tiles[0].price, 450 * 10.1); within(f.buckets[0].tiles[0].value, -141750000, 1e-6);
    assert.equal(f.buckets[2].ratio, null); assert.equal(f.buckets[2].tiles[0].price, 450); assert.equal(f.missingRatio, 1); assert.match(f.note, /no ES\/SPY ratio recorded/);
    // Partial-day range, no captures, non-Schwab market.
    assert.match((await gex.heatmapFor(spy.id, { from: T('2026-10-14T13:30:00Z'), until: T('2026-10-14T14:00:00Z'), sel })).note, /no SPY chain captured/);
    const cl = new Market('CME:CLZ6'); cl.id = 'rithmic|CME:CLZ6'; markets.set(cl.id, cl);
    assert.match((await gex.heatmapFor(cl.id, { from, until })).note, /Schwab ETF\/stock chain captures/);
    // An unreadable capture is reported in its bucket, not thrown.
    writeFileSync(join(dir, 'options-chains', 'SPY', '2026-10-15', T('2026-10-15T13:52:00Z') + '.json.gz'), 'not gzip');
    const bad = await gex.heatmapFor(spy.id, { from, until: T('2026-10-15T13:55:00Z'), sel });
    assert.match(bad.buckets.find(b => b.capturedAt === T('2026-10-15T13:52:00Z')).error, /capture unreadable/);
    // Selection input is reduced to known keys.
    assert.deepEqual(heatmapSelection({ expiries: 'x', strikes: 'all', count: 1e9, near: 2, junk: 1 }), { strikes: 'all', near: 2 });
  } finally { rmSync(dir, { recursive: true }); }
});

test('E28 expiry roll: each capture uses its own selection — after the 0DTE expiry the next expiry\'s strikes appear', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heatroll-'));
  try {
    const markets = new Map(), spy = new Market('US:SPY'); spy.id = 'schwab|US:SPY'; markets.set(spy.id, spy);
    const gex = svc(dir, markets), rows = [k('CALL', 450, 0.02, 100), k('CALL', 460, 0.03, 100, { expiration: '2026-10-19' })];
    await gex.captures.save(cap('2026-10-15T19:58:00Z', 450, rows.map(r => ({ ...r, expiration: r.expiration === '2026-10-16' ? '2026-10-15' : r.expiration })))); // 15:58 EDT, 0DTE live
    await gex.captures.save(cap('2026-10-15T20:02:00Z', 450, rows.map(r => ({ ...r, expiration: r.expiration === '2026-10-16' ? '2026-10-15' : r.expiration })))); // 16:02 EDT, 0DTE expired
    const h = await gex.heatmapFor(spy.id, { from: T('2026-10-15T19:55:00Z'), until: T('2026-10-15T20:10:00Z'), sel: { expiries: 'near', near: 1, strikes: 'all' } });
    assert.deepEqual(h.buckets[0].tiles.map(t => t.strike), [450]); assert.deepEqual(h.buckets[0].expiries, ['2026-10-15']);
    assert.deepEqual(h.buckets[1].tiles.map(t => t.strike), [460]); assert.deepEqual(h.buckets[1].expiries, ['2026-10-19']);
  } finally { rmSync(dir, { recursive: true }); }
});

test('C5 no future data: a replayed market\'s heatmap and hedging snapshot at clock C equal a run on the captures truncated at C (3 positions, one inside a provisional bucket)', async () => {
  const full = mkdtempSync(join(tmpdir(), 'heatfull-'));
  const all = [C0931(), C0934(), cap('2026-10-15T13:37:00Z', 449, [k('CALL', 449, 0.02, 500), k('PUT', 449, 0.02, 400)]), cap('2026-10-15T13:46:00Z', 448, [k('PUT', 445, 0.01, 900)])];
  try {
    const markets = new Map(), rp = new Market('US:SPY'); rp.id = 'replay-1|US:SPY'; markets.set(rp.id, rp);
    let clock = 0; rp.replayClock = () => clock;
    const gex = svc(full, markets); for (const c of all) await gex.captures.save(c);
    const sel = { expiries: 'all', strikes: 'all' }, from = T('2026-10-15T13:30:00Z');
    for (const C of [T('2026-10-15T13:33:30Z'), T('2026-10-15T13:37:00Z'), T('2026-10-15T13:50:00Z')]) {
      clock = C;
      const dir = mkdtempSync(join(tmpdir(), 'heattrunc-'));
      try {
        const m2 = new Map(), lv = new Market('US:SPY'); lv.id = 'schwab|US:SPY'; m2.set(lv.id, lv);
        const truncated = svc(dir, m2); for (const c of all.filter(x => x.capturedAt <= C)) await truncated.captures.save(c);
        // The replay asks for more than its clock (until far later): the server still caps at C.
        const a = await gex.heatmapFor(rp.id, { from, until: T('2026-10-15T15:00:00Z'), sel }), b = await truncated.heatmapFor(lv.id, { from, until: C, sel });
        assert.deepEqual(a.buckets, b.buckets); assert.equal(a.until, C);
        assert.ok(a.buckets.every(x => x.capturedAt == null || x.capturedAt <= C));
        assert.equal(a.buckets[a.buckets.length - 1].final, false);
        // Hedging snapshot behind the panel: the capture at or before C, never later.
        const reply = await gex.chainFor(rp.id, null), want = all.filter(x => x.capturedAt <= C).pop();
        assert.equal(reply.asOf, C); assert.equal(reply.chain.capturedAt, want.capturedAt);
      } finally { rmSync(dir, { recursive: true }); }
    }
    // First position: 09:30–09:35 is provisional with the 09:31 capture only (09:34 not yet received).
    clock = T('2026-10-15T13:33:30Z');
    const p = await gex.heatmapFor(rp.id, { from, sel });
    assert.equal(p.buckets[0].capturedAt, T('2026-10-15T13:31:00Z')); assert.equal(p.buckets[0].final, false);
    // Incremental equals fresh: the same request on a new service (no tile cache) gives the same buckets.
    clock = T('2026-10-15T13:50:00Z');
    const again = await gex.heatmapFor(rp.id, { from, sel }), m3 = new Map([[rp.id, rp]]), fresh = await svc(full, m3).heatmapFor(rp.id, { from, sel });
    assert.deepEqual(again.buckets, fresh.buckets);
    // Replay with a last trade but no replay clock (older market objects): capped at the last trade time.
    delete rp.replayClock; rp.apply(['T', 'US:SPY', 'U', T('2026-10-15T13:36:00Z') * 1000, 45000, 1, 'B', '', '', '', 0, 0, 0, 0]);
    assert.equal((await gex.heatmapFor(rp.id, { from, sel })).until, T('2026-10-15T13:36:00Z'));
  } finally { rmSync(full, { recursive: true }); }
});

test('heatmap default range starts at the New York midnight of the cap', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heatday-'));
  try {
    const markets = new Map(), spy = new Market('US:SPY'); spy.id = 'schwab|US:SPY'; markets.set(spy.id, spy);
    const gex = svc(dir, markets); await gex.captures.save(C0934());
    const h = await gex.heatmapFor(spy.id, { until: T('2026-10-15T13:36:00Z'), sel: { expiries: 'all', strikes: 'all' } });
    assert.equal(h.from, zonedTimeMs('2026-10-15', 0, 0)); assert.equal(h.from, T('2026-10-15T04:00:00Z'));
    assert.equal(h.buckets.filter(b => b.capturedAt != null).length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});
