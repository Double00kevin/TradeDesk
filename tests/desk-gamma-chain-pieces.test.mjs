// fix/hub-periodic-stalls — a Schwab option chain is processed in bounded pieces (docs/handoff/2026-10-23-fix-hub-periodic-stalls.md).
// The desk's October 23 endurance run had 28 hub stalls of 1.0–1.43 s on a ~64 s rhythm (a gamma chain refresh: 60 s chain
// age + the 2 s gamma tick + the fetch). In the container, one chain's processing was one synchronous piece of 1.6–11 s
// (2,240–10,240 contracts): selectChain built two Intl.DateTimeFormat objects per contract, twice per fetch. Synthetic chains,
// fake Schwab, no provider is called. Not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';
import * as core from '../src/core/gex.mjs';
import * as gexServer from '../server/desk/gex.mjs';
import { normaliseChain } from '../server/desk/schwab.mjs';

const { GexService } = gexServer;
const DAY = 86400e3, NOW = Date.parse('2026-10-23T15:00:00Z');

/** Reference: the zone offset with a new formatter for every call (the code before this change). */
function refOffset(ms, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60e3);
}
function refZoned(date, hh, mm, tz) {
  const [y, m, d] = date.split('-').map(Number), guess = Date.UTC(y, m - 1, d, hh, mm);
  let ms = guess - refOffset(guess, tz) * 60e3; const again = guess - refOffset(ms, tz) * 60e3; if (again !== ms) ms = again; return ms;
}
const refNyDate = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

/** A Schwab /chains payload (spec field names): `exps` weekday expiries from `now` × `strikes` × call/put × `roots`. */
function payload(symbol, { exps = 20, strikes = 80, roots = 2, spot = 6700, now = NOW } = {}) {
  const call = {}, put = {}; let t = now, n = 0;
  while (n < exps) {
    const w = new Date(t).getUTCDay();
    if (w && w !== 6) {
      const exp = new Date(t).toISOString().slice(0, 10), key = exp + ':' + Math.round((t - now) / DAY); call[key] = {}; put[key] = {};
      for (let i = -strikes / 2; i < strikes / 2; i++) {
        const K = Math.round(spot / 5) * 5 + i * 5;
        for (const [map, pc] of [[call, 'CALL'], [put, 'PUT']]) map[key][K.toFixed(1)] = Array.from({ length: roots }, (_, r) => ({
          putCall: pc, symbol: (r ? 'SPXW' : 'SPX') + '  ' + exp.slice(2).replace(/-/g, '') + pc[0] + String(K * 1000).padStart(8, '0'), bidPrice: 10 + i, askPrice: 10.5 + i, lastPrice: 10.2 + i, markPrice: 10.25 + i,
          totalVolume: 1000 + i * 3 + n, quoteTimeInLong: now - 1000, volatility: 18 + Math.abs(i) * 0.1, delta: pc === 'CALL' ? 0.5 : -0.5, gamma: 0.0012 + Math.abs(i) * 1e-5, theta: -1, vega: 3, rho: 0.2,
          openInterest: pc === 'CALL' ? 300 + Math.max(0, i) * 40 + n : 900 + Math.max(0, -i) * 60 + n, strikePrice: K, daysToExpiration: Math.round((t - now) / DAY), expirationType: 'W', multiplier: 100, settlementType: r ? 'P' : 'A', nonStandard: false }));
      }
      n++;
    }
    t += DAY;
  }
  return { symbol, underlying: { symbol, last: spot, quoteTime: now - 500 }, isDelayed: false, isIndex: true, underlyingPrice: spot, callExpDateMap: call, putExpDateMap: put };
}

test('zonedTimeMs and nyDateOf with reused formatters equal a new formatter per call (DST edges, three zones, past the memo bound)', () => {
  for (const d of ['2026-03-08', '2026-03-09', '2026-03-29', '2026-10-25', '2026-11-01', '2026-11-02', '2026-10-23', '2027-02-28', '2028-02-29'])
    for (const [hh, mm] of [[0, 0], [1, 30], [2, 0], [2, 30], [3, 0], [9, 30], [16, 0], [23, 59]])
      for (const tz of ['America/New_York', 'America/Chicago', 'Europe/Berlin']) assert.equal(core.zonedTimeMs(d, hh, mm, tz), refZoned(d, hh, mm, tz), d + ' ' + hh + ':' + mm + ' ' + tz);
  // More distinct inputs than the memo keeps (4,096): still exact after it is cleared.
  for (let k = 0; k < 5000; k++) { const date = new Date(Date.UTC(2026, 0, 1) + k * DAY).toISOString().slice(0, 10); if (k % 97 === 0) assert.equal(core.zonedTimeMs(date, 16, 0), refZoned(date, 16, 0, 'America/New_York')); else core.zonedTimeMs(date, 16, 0); }
  for (let t = Date.parse('2026-03-07T00:00:00Z'); t < Date.parse('2026-03-10T00:00:00Z'); t += 900e3) assert.equal(core.nyDateOf(t), refNyDate(t));
  for (let t = Date.parse('2026-10-31T00:00:00Z'); t < Date.parse('2026-11-03T00:00:00Z'); t += 900e3) assert.equal(core.optionExpiryMs(core.nyDateOf(t), 'A'), refZoned(refNyDate(t), 9, 30, 'America/New_York'));
});

test('selectChain over 6,400 contracts builds at most one date formatter (was two per contract: 12,800)', () => {
  const chain = normaliseChain(payload('$SPX', { exps: 20, strikes: 80, roots: 2, now: NOW - 40 * DAY }), '$SPX', NOW); // expiries not seen before in this process
  const un = core.unpackChain(core.packChain({ source: 'schwab', underlying: '$SPX', spot: chain.spot, capturedAt: NOW, contracts: core.chainContracts(chain) }));
  const Real = Intl.DateTimeFormat; let made = 0;
  Intl.DateTimeFormat = new Proxy(Real, { construct(T, args) { made++; return Reflect.construct(T, args); } });
  try { core.selectChain(un, { expiries: 'all', strikes: 'all' }); core.selectChain(un); core.selectNear(chain); } finally { Intl.DateTimeFormat = Real; }
  assert.equal(un.contracts.length, 6400);
  assert.ok(made <= 1, made + ' formatters built');
});

function desk(dir, text) {
  const schwab = { api: { chain: async () => JSON.parse(text) }, expirations: async () => [], watchOptions: () => () => {}, streaming: () => true };
  const pieces = [];
  const stallWatch = { measure: (label, fn) => { const t = performance.now(); try { return fn(); } finally { pieces.push([label, performance.now() - t]); } }, begin: label => { pieces.push(['begin ' + label, 0]); return () => pieces.push(['end ' + label, 0]); } };
  const service = { runtime: dir, markets: new Map(), sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, settings: {}, stallWatch };
  const gex = new GexService(service); gex.clock = () => NOW;
  return { gex, pieces };
}

test('a 6,400-contract chain is processed in pieces with event-loop turns between them; entry and stored capture equal one synchronous run', async () => {
  const text = JSON.stringify(payload('$SPX', { exps: 20, strikes: 80, roots: 2 }));
  const dirs = [mkdtempSync(join(tmpdir(), 'gamma-pieces-')), mkdtempSync(join(tmpdir(), 'gamma-ref-'))];
  try {
    // Expected: the steps of chain() run synchronously, on a second service (analyticsFor is the one-piece form).
    // (anchorChain decides the price the levels use, docs/OPTIONS.md §7; the capture keeps Schwab's own price.)
    const ref = desk(dirs[1], text).gex, chain = core.anchorChain(normaliseChain(JSON.parse(text), '$SPX', NOW)), selected = core.selectNear(chain);
    const packed = core.packChain({ source: 'schwab', underlying: '$SPX', spot: chain.anchor.underlyingPrice, last: chain.last, capturedAt: NOW, quoteTime: chain.quoteTime, delayed: chain.delayed, gammaFrom: 'provider (Schwab chain)', contracts: core.chainContracts(chain) });
    const extra = ref.analyticsFor(packed, 'bs', 0, 'schwab:$SPX', { minGapMs: 0 });

    let best = Infinity, entry = null, turns = 0, ticks = 0;
    for (let run = 0; run < 3; run++) {
      const { gex, pieces } = desk(dirs[0], text);
      const turn = gex.turn; gex.turn = () => { turns++; return turn(); };
      let on = true; const tick = () => { if (on) { ticks++; setImmediate(tick); } }; setImmediate(tick);
      turns = 0; ticks = 0;
      entry = await gex.chain('$SPX', { scheduled: true }); on = false;
      const measured = pieces.filter(p => !p[0].startsWith('begin') && !p[0].startsWith('end'));
      assert.ok(pieces.some(p => p[0] === 'begin gamma chain $SPX') && pieces.some(p => p[0] === 'end gamma chain $SPX'), 'named for the stall log');
      assert.ok(measured.some(p => /unpack/.test(p[0])) && measured.some(p => /normalise/.test(p[0])) && measured.some(p => /analytics/.test(p[0])), JSON.stringify(measured.map(p => p[0])));
      assert.ok(turns >= 9, turns + ' turns (normalise, pack, save, 5 unpack pieces, select, analytics, series)');
      assert.ok(ticks >= turns, 'other event-loop work ran between the pieces (' + ticks + ' ticks, ' + turns + ' turns)');
      best = Math.min(best, Math.max(...measured.map(p => p[1])));
    }
    assert.ok(best <= 100, 'longest piece ' + Math.round(best) + ' ms (bound 100 ms on the container)');
    assert.equal(JSON.stringify({ packed: entry.packed, selected: entry.selected, extra: entry.extra, chain: entry.chain }), JSON.stringify({ packed, selected, extra, chain }));
    const capDir = join(dirs[0], 'options-chains', '$SPX'), [date] = readdirSync(capDir), files = readdirSync(join(capDir, date));
    assert.deepEqual(files, [NOW + '.json.gz']);
    assert.equal(gunzipSync(readFileSync(join(capDir, date, files[0]))).toString(), JSON.stringify(packed));
    // The incremental unpack equals unpackChain.
    assert.equal(JSON.stringify(await gexServer.unpackChainInTurns(packed, async () => {})), JSON.stringify(core.unpackChain(packed)));
    await assert.rejects(gexServer.unpackChainInTurns({ v: 2 }, async () => {}), /unsupported chain capture format/);
  } finally { for (const d of dirs) rmSync(d, { recursive: true, force: true }); }
});
