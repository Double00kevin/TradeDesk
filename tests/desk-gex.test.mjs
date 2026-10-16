// GEX levels: the port must reproduce TTD-V2's stored levels for real captured snapshots
// (QQQ→NQ and SPY→ES, 2026-10-02 19:59 UTC, map view near2_40), and Black-76 must invert.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeGex, black76Price, black76ImpliedVol, black76Gamma, normCdf, stickiness, airPockets } from '../src/core/gex.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/ttdv2-gex-2026-10-02.json', import.meta.url), 'utf8'));
const close = (a, b, tol = 1e-9) => assert.ok(a != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

for (const snap of fixture) {
  test(`TTD-V2 parity ${snap.profile}: walls, flips, peak, concentrations and 0DTE levels match the stored snapshot`, () => {
    const spot = snap.universe[1];
    const g = computeGex(snap.contracts, spot);
    const o = snap.overlays;
    assert.equal(g.callWall, o.options_gamma_call_wall); assert.equal(g.putWall, o.options_gamma_put_wall);
    close(g.flip, o.options_gamma_flip); close(g.nearFlip, o.options_gamma_flip_near); assert.equal(g.peak, o.options_gamma_hvl);
    assert.deepEqual(g.calls, [1, 2, 3].map(i => o['options_gamma_call_concentration_' + i]).filter(x => x != null));
    assert.deepEqual(g.puts, [1, 2, 3].map(i => o['options_gamma_put_concentration_' + i]).filter(x => x != null));
    assert.equal(g.zeroDte.callWall, o.options_gamma_0dte_call_wall); assert.equal(g.zeroDte.putWall, o.options_gamma_0dte_put_wall);
    close(g.zeroDte.flip, o.options_gamma_0dte_flip); assert.equal(g.zeroDte.peak, o.options_gamma_0dte_hvl);
    // Per-strike net GEX equals V2's stored strike table.
    const mine = new Map(g.strikes.map(s => [s.strike, s.net]));
    for (const [strike, net] of snap.strikeNet) close(mine.get(strike), net, 1e-9);
    // Projection into futures: source strike × (futures quote last / ETF quote last) — the ETF
    // quote last (qqq_spot / spy_spot), not the options-computation spot (signal_spot).
    const etfLast = { NQ_FUTURES: 749.2, ES_FUTURES: 769.465 }[snap.profile];
    close(snap.tradeLast / etfLast, snap.ratio, 1e-12);
  });
}

test('stickiness uses the modal strike gap; air pockets need flanking significant gamma', () => {
  assert.equal(stickiness(new Map([[1, 0], [2, 0], [3, 0], [3.5, 0], [4, 0], [5, 0]])), 0.5);
  const gross = new Map([[100, 10], [101, 1], [102, 1], [103, 9], [104, 1], [105, 8]]);
  assert.deepEqual(airPockets(gross).map(p => [p.low, p.high, p.thin]), [[100, 103, 2], [103, 105, 1]]);
});

test('Black-76 price/implied-vol round trip, put-call parity and gamma by finite difference', () => {
  assert.ok(Math.abs(normCdf(1.96) - 0.9750021) < 2e-7);
  const F = 6500, K = 6450, T = 30 / 365, r = 0.04, vol = 0.18;
  const c = black76Price(F, K, T, vol, r, true), p = black76Price(F, K, T, vol, r, false);
  assert.ok(Math.abs((c - p) - Math.exp(-r * T) * (F - K)) < 1e-6);
  assert.ok(Math.abs(black76ImpliedVol(c, F, K, T, r, true) - vol) < 1e-5);
  assert.ok(Math.abs(black76ImpliedVol(p, F, K, T, r, false) - vol) < 1e-5);
  const h = 0.5, fd = (black76Price(F + h, K, T, vol, r, true) - 2 * c + black76Price(F - h, K, T, vol, r, true)) / (h * h);
  assert.ok(Math.abs(black76Gamma(F, K, T, vol, r) - fd) < 1e-6);
  assert.equal(black76ImpliedVol(0.0001, F, K, T, r, true), null); // below intrinsic
});

test('CME options board on the simulator: chain → quotes/OI → Black-76 gamma → levels on the future', async () => {
  const { DeskService } = await import('../server/desk/service.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs'); const { tmpdir } = await import('node:os'); const { join } = await import('node:path');
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const dir = mkdtempSync(join(tmpdir(), 'gexsim-'));
  const s = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 }, });
  await s.start();
  await s.addInstrument('sim|CME:ESZ6');
  const got = []; s.gex.add({ send: v => got.push(v) }, 'sim|CME:ESZ6', 'auto');
  await s.gex.refresh('sim|CME:ESZ6', 'auto');
  let r; for (let i = 0; i < 40 && r?.status !== 'ok'; i++) { await new Promise(res => setTimeout(res, 100)); r = await s.gex.refresh('sim|CME:ESZ6', 'auto'); }
  assert.equal(r.status, 'ok'); assert.equal(r.source, 'cme'); assert.ok(r.contracts >= 160);
  const call = r.levels.find(l => l.kind === 'call_wall'), put = r.levels.find(l => l.kind === 'put_wall');
  assert.ok(call.price >= r.spot - 2.5 && put.price <= r.spot + 2.5 && call.price === call.source);
  assert.ok(got.some(m => m.t === 'gex' && m.result.status === 'ok'));
  await s.stop(); rmSync(dir, { recursive: true });
});

test('selection keeps TTD-V2\'s near2_40 universe: the captured 2026-10-02 contracts select unchanged', async () => {
  const { selectNear } = await import('../src/core/gex.mjs');
  for (const snap of fixture) {
    const chain = { spot: snap.universe[1], capturedAt: Date.parse(snap.capturedAt), contracts: snap.contracts.map(c => ({ put_call: c.putCall, strike: c.strike, gamma: c.gamma, open_interest: c.openInterest, days_to_expiration: c.dte, multiplier: c.multiplier, expiration_date: c.expiration, delta: 0.1, theta: -0.1, vega: 0.1, rho: 0.01 })) };
    const sel = selectNear(chain);
    assert.equal(sel.contracts.length, snap.contracts.length);
    const g = computeGex(sel.contracts, chain.spot);
    assert.equal(g.callWall, snap.overlays.options_gamma_call_wall); assert.equal(g.putWall, snap.overlays.options_gamma_put_wall);
    // Outside the 45-day window or with missing Greeks/OI → excluded.
    const later = selectNear({ ...chain, capturedAt: Date.parse('2026-10-06T15:00:00Z') });
    assert.equal(later.contracts.length, 0);
  }
});
