// F14.04 / E29 — TD Hedging Profile, classic (docs/DEFINITIONS.md#td-hedging; TradeDesk's own
// definition, comparison reference only: "GEX Profile Hedging"; no vendor formula or equivalence).
//
// An ESTIMATE of how the delta hedge of an ASSUMED dealer position (+1 per call OI, −1 per put OI —
// the same labelling convention as cumulative_strike_gex_proxy_v1, not measured positioning) would
// change as the underlying moves, repricing every contract with its own IV held (sticky strike):
//
//   D(S) = Σ s·OI·m·Δ(S) / u      dealer delta        (u = underlying point value: 1 for stocks/ETFs,
//   G(S) = Σ s·OI·m·Γ(S) / u      dealer gamma             the future's point value for options on futures)
//   H(S) = −D(S)                  hedge; change for S0 → S = H(S) − H(S0)
//   class: G < −band amplifying · G > band attenuating · else neutral; band = 5 % of max |G| on the grid
//
// Units: shares for stock/ETF chains, futures contracts for options on futures (each delivers one
// future). An ETF chain shown on a future converts shares → futures with the capture's ratio:
// futures = shares × ETF price ÷ (futures price × contract multiplier), futures price = ETF price × ratio.

import { bsGamma, black76Gamma } from './gex.mjs';

export const HEDGING_VERSION = 'td_hedging_profile_classic_v1';
export const HEDGING_LABEL = 'estimated, assumed +call/−put dealer position';
export const HEDGING_DEFAULTS = { width: 0.05, points: 41, bandFrac: 0.05, r: 0, q: 0 };

/**
 * Standard normal CDF to double precision (Hart 1968 / West 2005 "Better approximations to cumulative
 * normal functions", |error| ≈ 1e-15) — the Greeks here are checked to 1e-6, which the A–S erf used
 * for gamma bounds would only just meet.
 */
export function normCdfHi(x) {
  const z = Math.abs(x);
  let c;
  if (z > 37) c = 0;
  else {
    const e = Math.exp(-z * z / 2);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-02 * z + 0.700383064443688; n = n * z + 6.37396220353165; n = n * z + 33.912866078383; n = n * z + 112.079291497871; n = n * z + 221.213596169931; n = n * z + 220.206867912376;
      let d = 8.83883476483184e-02 * z + 1.75566716318264; d = d * z + 16.064177579207; d = d * z + 86.7807322029461; d = d * z + 296.564248779674; d = d * z + 637.333633378831; d = d * z + 793.826512519948; d = d * z + 440.413735824752;
      c = e * n / d;
    } else {
      let b = z + 0.65; b = z + 4 / b; b = z + 3 / b; b = z + 2 / b; b = z + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

/** Black–Scholes delta with carry r, q (call e^{−qT}N(d1), put e^{−qT}(N(d1) − 1)). */
export function bsDelta(S, K, T, vol, isCall, r = 0, q = 0) {
  if (!(S > 0) || !(K > 0) || !(T > 0) || !(vol > 0)) return NaN;
  const s = vol * Math.sqrt(T), d1 = (Math.log(S / K) + (r - q + 0.5 * vol * vol) * T) / s, dq = Math.exp(-q * T);
  return isCall ? dq * normCdfHi(d1) : dq * (normCdfHi(d1) - 1);
}
/** Black-76 delta (options on futures): call e^{−rT}N(d1), put e^{−rT}(N(d1) − 1). */
export function black76Delta(F, K, T, vol, isCall, r = 0) {
  if (!(F > 0) || !(K > 0) || !(T > 0) || !(vol > 0)) return NaN;
  const s = vol * Math.sqrt(T), d1 = (Math.log(F / K) + 0.5 * vol * vol * T) / s, df = Math.exp(-r * T);
  return isCall ? df * normCdfHi(d1) : df * (normCdfHi(d1) - 1);
}

/**
 * Which contracts the profile can use (docs/DEFINITIONS.md: "contracts without IV or OI are left out
 * and counted"). Input: selectChain contracts (putCall, strike, multiplier, iv, openInterest, T).
 */
export function hedgingInputs(contracts) {
  const used = [], excluded = { noIv: 0, noOi: 0, noTime: 0, badRow: 0 };
  for (const c of contracts) {
    if ((c.putCall !== 'CALL' && c.putCall !== 'PUT') || !(c.strike > 0) || !(c.multiplier > 0)) { excluded.badRow++; continue; }
    if (!(c.T > 0)) { excluded.noTime++; continue; }
    if (!(Number.isFinite(c.iv) && c.iv > 0)) { excluded.noIv++; continue; }
    if (!Number.isInteger(c.openInterest) || c.openInterest < 0) { excluded.noOi++; continue; }
    used.push(c);
  }
  return { used, excluded };
}

/**
 * Dealer delta and gamma at a hypothetical underlying price X (classic signs), in underlying units.
 * model 'bs' (stocks/ETFs/indexes) or 'black76' (options on futures).
 */
export function dealerGreeks(used, X, { model = 'bs', r = 0, q = 0, underlyingPointValue = 1 } = {}) {
  let D = 0, G = 0;
  for (const c of used) {
    const s = c.putCall === 'CALL' ? 1 : -1, isCall = s === 1, w = s * c.openInterest * c.multiplier / underlyingPointValue;
    const delta = model === 'black76' ? black76Delta(X, c.strike, c.T, c.iv, isCall, r) : bsDelta(X, c.strike, c.T, c.iv, isCall, r, q);
    const gamma = model === 'black76' ? black76Gamma(X, c.strike, c.T, c.iv, r) : bsGamma(X, c.strike, c.T, c.iv, r, q);
    D += w * delta; G += w * gamma;
  }
  return { D, G };
}

/**
 * TD Hedging Profile for one snapshot (as-of = the snapshot's time). Grid: spot × (1 ± width) in
 * `points` points (odd → spot is the centre point). Per point: price (projected to the chart),
 * D, G, hedge H = −D, change H(X) − H(S0) (+ = hedge buying into that price), change in futures when
 * an ETF chain is shown on a future, and the class. Crossings: grid prices where G changes sign,
 * refined by bisection (60 steps) — the neutral crossing(s).
 * @param {any[]} contracts selectChain contracts
 * @param {{ spot: number, asOf?: number|null, model?: 'bs'|'black76', r?: number, q?: number, width?: number, points?: number, bandFrac?: number,
 *   underlyingPointValue?: number, project?: (x: number) => number, futures?: { ratio: number, pointValue: number } | null }} opts
 */
export function hedgingProfile(contracts, opts) {
  const { spot, asOf = null, model = 'bs', r = 0, q = 0, width = HEDGING_DEFAULTS.width, points = HEDGING_DEFAULTS.points, bandFrac = HEDGING_DEFAULTS.bandFrac,
    underlyingPointValue = 1, project = x => x, futures = null } = opts;
  if (!(spot > 0)) return { status: 'unavailable', reason: 'needs the snapshot\'s underlying price', version: HEDGING_VERSION };
  const { used, excluded } = hedgingInputs(contracts);
  const base = { version: HEDGING_VERSION, label: HEDGING_LABEL, asOf, spot, model, r, q, width, bandFrac, used: used.length, excluded,
    units: underlyingPointValue !== 1 ? 'futures' : 'shares', futuresUnits: futures && futures.ratio > 0 && futures.pointValue > 0 ? { ...futures } : null };
  if (!used.length) return { ...base, status: 'unavailable', reason: 'no contract with IV, open interest and time to expiry', grid: [], crossings: [], band: null, atSpot: null };
  const g = { model, r, q, underlyingPointValue };
  const n = Math.max(3, points | 0) | 1, m = (n - 1) / 2, at0 = dealerGreeks(used, spot, g), H0 = -at0.D;
  const toFut = base.futuresUnits ? (/** @type {number} */ sh) => sh / (base.futuresUnits.ratio * base.futuresUnits.pointValue) : null;
  const grid = [];
  for (let i = 0; i < n; i++) {
    const x = i === m ? spot : spot * (1 + width * (i - m) / m), v = i === m ? at0 : dealerGreeks(used, x, g), H = -v.D, change = i === m ? 0 : H - H0;
    grid.push({ x, price: project(x), D: v.D, G: v.G, H, change, changeFutures: toFut ? toFut(change) : null, cls: '' });
  }
  const maxG = Math.max(...grid.map(p => Math.abs(p.G))), band = bandFrac * maxG;
  const cls = (/** @type {number} */ G) => G < -band ? 'amplifying' : G > band ? 'attenuating' : 'neutral';
  for (const p of grid) p.cls = cls(p.G);
  const crossings = [];
  for (let i = 1; i < grid.length; i++) {
    const a = grid[i - 1], b = grid[i];
    if (a.G === 0) { if (!crossings.length || crossings[crossings.length - 1] !== a.x) crossings.push(a.x); continue; }
    if (b.G !== 0 && (a.G < 0) !== (b.G < 0)) {
      let lo = a.x, hi = b.x, glo = a.G;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2, gm = dealerGreeks(used, mid, g).G; if ((gm < 0) === (glo < 0)) { lo = mid; glo = gm; } else hi = mid; }
      crossings.push((lo + hi) / 2);
    }
  }
  if (grid[grid.length - 1].G === 0) crossings.push(grid[grid.length - 1].x);
  return { ...base, status: 'ok', grid, band, crossings: crossings.map(x => ({ x, price: project(x) })), atSpot: { D: at0.D, G: at0.G, H: H0, cls: cls(at0.G) } };
}

/** No hindsight: the newest snapshot whose time is ≤ t (snapshots: [{ capturedAt }]), or null. */
export function snapshotAt(snapshots, t) {
  let best = null;
  for (const s of snapshots) if (s.capturedAt <= t && (!best || s.capturedAt > best.capturedAt)) best = s;
  return best;
}

const NY_HM = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
/** "estimated, assumed +call/−put dealer position, as of hh:mm EDT" (New York time, DST-exact). */
export function hedgingCaption(asOf) { return HEDGING_LABEL + (asOf ? ', as of ' + NY_HM.format(new Date(asOf)) : ''); }
