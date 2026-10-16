// Options gamma exposure (GEX) levels — a port of TTD-V2 trade_desk/levels/options_levels.py
// (method "cumulative_strike_gex_proxy_v1") plus Black-76 pricing for options on futures.
//
//   per contract: signed GEX = sign × gamma × open interest × multiplier × spot²
//   sign = +1 CALL, -1 PUT — a labelling convention, NOT a statement about dealer inventory.
//   Units: dollar gamma per 1.0 (100%) underlying move; "per 1%" needs a further 0.01.
//
// Outputs (same definitions as V2):
//   callWall   largest positive net GEX at/above spot − ½ native strike gap (stickiness)
//   putWall    most negative net GEX at/below spot + ½ native strike gap
//   flip       first zero crossing of cumulative net GEX ascending by strike (interpolated)
//   nearFlip   the same over strikes within spot × (1 ± 5%)
//   peak       strike with the largest |net GEX| (V2's internal "hvl"; not a regime line)
//   calls/puts top-3 positive / negative net GEX strikes
//   pockets    low-gamma air pockets: gaps between strikes whose GROSS gamma exceeds 20% of
//              the peak, containing only thinner strikes; widest first, max 2
// The same computation is repeated on the 0DTE subset (days to expiration = 0).

export const GEX_METHOD = { id: 'cumulative_strike_gex_proxy_v1', sign: '+call/-put (labelling convention, not dealer inventory)', units: 'gamma*OI*multiplier*spot^2 (per 1.0 underlying move; not per 1%)', source: 'TTD-V2 levels/options_levels.py' };
export const NEAR_FLIP_BAND = 0.05, POCKET_THIN = 0.2, POCKET_MAX = 2;

/**
 * @param {{ putCall: 'CALL'|'PUT', strike: number, gamma: number, openInterest: number, dte?: number, multiplier?: number }[]} contracts
 * @param {number} spot underlying price used in spot²
 */
export function computeGex(contracts, spot) {
  if (!(spot > 0)) throw Error('GEX needs a positive underlying price');
  const records = [];
  let totalCall = 0, totalPut = 0;
  for (const c of contracts) {
    if (!Number.isFinite(c.gamma) || !Number.isInteger(c.openInterest) || c.openInterest < 0) continue;
    if (c.putCall !== 'CALL' && c.putCall !== 'PUT') continue;
    const magnitude = c.gamma * c.openInterest * (c.multiplier ?? 100) * spot * spot;
    const signed = c.putCall === 'CALL' ? magnitude : -magnitude;
    records.push({ strike: c.strike, putCall: c.putCall, dte: c.dte ?? null, gamma: c.gamma, openInterest: c.openInterest, signed, absolute: Math.abs(signed) });
    if (c.putCall === 'CALL') totalCall += signed; else totalPut += signed;
  }
  if (!records.length) throw Error('No usable contracts (gamma and open interest required)');
  const result = levelsFrom(records, spot);
  result.nearFlip = flip(band(result.net, spot));
  const zero = records.filter(r => r.dte === 0);
  result.zeroDte = zero.length ? levelsFrom(zero, spot) : null;
  result.totalCall = totalCall; result.totalPut = totalPut; result.netTotal = totalCall + totalPut;
  return result;
}
function levelsFrom(records, spot) {
  /** @type {Map<number, number>} */ const net = new Map(), gross = new Map(), call = new Map(), put = new Map(), callOi = new Map(), putOi = new Map();
  for (const r of records) {
    net.set(r.strike, (net.get(r.strike) || 0) + r.signed);
    gross.set(r.strike, (gross.get(r.strike) || 0) + r.absolute);
    if (r.putCall === 'CALL') { call.set(r.strike, (call.get(r.strike) || 0) + r.signed); callOi.set(r.strike, (callOi.get(r.strike) || 0) + r.openInterest); }
    else { put.set(r.strike, (put.get(r.strike) || 0) + r.signed); putOi.set(r.strike, (putOi.get(r.strike) || 0) + r.openInterest); }
  }
  const strikes = [...net.keys()].sort((a, b) => a - b);
  return {
    spot, strikes: strikes.map(k => ({ strike: k, net: net.get(k), call: call.get(k) || 0, put: put.get(k) || 0, callOi: callOi.get(k) || 0, putOi: putOi.get(k) || 0, gross: gross.get(k) })),
    net, callWall: callWall(net, spot), putWall: putWall(net, spot), flip: flip(net), peak: peak(net),
    calls: top(net, 1), puts: top(net, -1), pockets: airPockets(gross),
  };
}
/** Half the modal adjacent strike gap (ties → smaller gap); 0 with < 2 strikes. */
export function stickiness(net) {
  const s = [...net.keys()].sort((a, b) => a - b); if (s.length < 2) return 0;
  const counts = new Map();
  for (let i = 1; i < s.length; i++) { const g = Math.round((s[i] - s[i - 1]) * 1e6) / 1e6; if (g > 0) counts.set(g, (counts.get(g) || 0) + 1); }
  if (!counts.size) return 0;
  const most = Math.max(...counts.values());
  return Math.min(...[...counts].filter(([, n]) => n === most).map(([g]) => g)) / 2;
}
function callWall(net, spot) {
  const buffer = stickiness(net), c = [...net].filter(([k, v]) => k >= spot - buffer && v > 0);
  if (!c.length) return null; c.sort((a, b) => b[1] - a[1] || a[0] - b[0]); return c[0][0];
}
function putWall(net, spot) {
  const buffer = stickiness(net), c = [...net].filter(([k, v]) => k <= spot + buffer && v < 0);
  if (!c.length) return null; c.sort((a, b) => a[1] - b[1] || b[0] - a[0]); return c[0][0];
}
function peak(net) {
  if (!net.size) return null; const items = [...net].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0] - b[0]); return items[0][0];
}
/** Cumulative-strike zero crossing (exact zero → that strike; sign change → linear interpolation). */
export function flip(net) {
  if (!net.size) return null;
  const sorted = [...net].sort((a, b) => a[0] - b[0]); let run = 0, prev = null;
  for (const [strike, v] of sorted) {
    run += v;
    if (run === 0) return strike;
    if (prev && ((prev[1] < 0 && run > 0) || (prev[1] > 0 && run < 0))) { const span = run - prev[1]; return span === 0 ? strike : prev[0] + (-prev[1] / span) * (strike - prev[0]); }
    prev = [strike, run];
  }
  return null;
}
function band(net, spot) { const lo = spot * (1 - NEAR_FLIP_BAND), hi = spot * (1 + NEAR_FLIP_BAND); return new Map([...net].filter(([k]) => k >= lo && k <= hi)); }
function top(net, sign, limit = 3) {
  const items = [...net].filter(([, v]) => sign > 0 ? v > 0 : v < 0);
  items.sort((a, b) => sign > 0 ? b[1] - a[1] || a[0] - b[0] : a[1] - b[1] || b[0] - a[0]);
  return items.slice(0, limit).map(([k]) => k);
}
export function airPockets(gross, thin = POCKET_THIN, max = POCKET_MAX) {
  const strikes = [...gross.keys()].sort((a, b) => a - b); if (strikes.length < 3) return [];
  const peakGross = Math.max(...gross.values()); if (!(peakGross > 0)) return [];
  const sig = strikes.filter(k => gross.get(k) > thin * peakGross); if (sig.length < 2) return [];
  const out = [];
  for (let i = 1; i < sig.length; i++) {
    const lo = sig[i - 1], hi = sig[i], inner = strikes.filter(k => k > lo && k < hi);
    if (!inner.length) continue;
    out.push({ low: lo, high: hi, center: (lo + hi) / 2, width: hi - lo, thin: inner.length, minGross: Math.min(...inner.map(k => gross.get(k))) });
  }
  out.sort((a, b) => b.width - a.width || a.minGross - b.minGross || a.center - b.center);
  return out.slice(0, max);
}

// ---- Black-76 (options on futures) ----------------------------------------------------------
const SQRT2PI = Math.sqrt(2 * Math.PI);
export const normPdf = x => Math.exp(-0.5 * x * x) / SQRT2PI;
/** Standard normal CDF (Abramowitz–Stegun 7.1.26 erf, |error| < 1.5e-7). */
export function normCdf(x) {
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}
export function black76Price(F, K, T, vol, r, isCall) {
  const df = Math.exp(-r * T);
  if (T <= 0 || vol <= 0) return df * Math.max(isCall ? F - K : K - F, 0);
  const s = vol * Math.sqrt(T), d1 = (Math.log(F / K) + 0.5 * vol * vol * T) / s, d2 = d1 - s;
  return isCall ? df * (F * normCdf(d1) - K * normCdf(d2)) : df * (K * normCdf(-d2) - F * normCdf(-d1));
}
export function black76Gamma(F, K, T, vol, r = 0) {
  if (F <= 0 || K <= 0 || T <= 0 || vol <= 0) return 0;
  const s = vol * Math.sqrt(T), d1 = (Math.log(F / K) + 0.5 * vol * vol * T) / s;
  return Math.exp(-r * T) * normPdf(d1) / (F * s);
}
/** Implied vol by bisection in [0.01%, 1000%]; null outside no-arbitrage bounds (as V2). */
export function black76ImpliedVol(price, F, K, T, r, isCall) {
  if (!(price > 0) || !(F > 0) || !(K > 0) || !(T > 0)) return null;
  const df = Math.exp(-r * T), lower = df * Math.max(isCall ? F - K : K - F, 0), upper = df * (isCall ? F : K);
  if (price <= lower || price >= upper) return null;
  let lo = 1e-4, hi = 10;
  if (price > black76Price(F, K, T, hi, r, isCall)) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2, v = black76Price(F, K, T, mid, r, isCall);
    if (Math.abs(v - price) < 1e-7 * Math.max(1, price)) return mid;
    if (v > price) hi = mid; else lo = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Level list with TTD-V2's display labels. `project` maps a source price (option strike)
 * into the charted instrument's price (identity for options on the same future; ×ratio
 * for ETF→futures projection).
 */
export function gexLevels(g, project = x => x) {
  const out = [], add = (kind, label, source, dte0 = false) => { if (source != null && Number.isFinite(source)) out.push({ kind, label, source, price: project(source), zeroDte: dte0 }); };
  add('call_wall', 'Call Resistance', g.callWall); add('put_wall', 'Put Support', g.putWall);
  add('flip', 'GEX 0-Cross (full-window, cum. proxy)', g.flip); add('flip_near', 'GEX 0-Cross (near price, cum. proxy)', g.nearFlip);
  add('peak', 'Peak GEX strike', g.peak);
  g.calls.forEach((k, i) => add('call_conc_' + (i + 1), 'Call Concentration #' + (i + 1), k));
  g.puts.forEach((k, i) => add('put_conc_' + (i + 1), 'Put Concentration #' + (i + 1), k));
  g.pockets.forEach((p, i) => add('pocket_' + (i + 1), `Air Pocket #${i + 1} (${p.low}–${p.high})`, p.center));
  const z = g.zeroDte;
  if (z) {
    add('0dte_call_wall', '0DTE Call Resistance', z.callWall, true); add('0dte_put_wall', '0DTE Put Support', z.putWall, true);
    add('0dte_flip', '0DTE GEX Zero-Cross', z.flip, true); add('0dte_peak', '0DTE Peak GEX strike', z.peak, true);
    z.calls.forEach((k, i) => add('0dte_call_conc_' + (i + 1), '0DTE Call Concentration #' + (i + 1), k, true));
    z.puts.forEach((k, i) => add('0dte_put_conc_' + (i + 1), '0DTE Put Concentration #' + (i + 1), k, true));
  }
  return out;
}

/**
 * Contract selection used for the levels (TTD-V2 "near2_40" map view, the same rule as
 * src/options-map.mjs, for any underlying): expirations from today (New York date) to 45 days
 * out; complete Greeks, integer open interest ≥ 0, CALL/PUT, positive strike, gamma ≥ 0 and the
 * standard 100 multiplier; then the nearest `expirations` expiration dates and, per expiration,
 * the `strikes` strikes nearest the underlying price (ties → lower strike).
 */
export function selectNear(chain, { expirations = 2, strikes = 40, days = 45 } = {}) {
  const ny = ms => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const today = ny(chain.capturedAt), last = ny(Date.parse(today + 'T12:00:00Z') + days * 86400e3);
  const groups = new Map(); let excluded = 0;
  for (const c of chain.contracts) {
    const exp = typeof c.expiration_date === 'string' ? c.expiration_date.slice(0, 10) : '';
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp >= today && exp <= last && ['delta', 'gamma', 'theta', 'vega', 'rho'].every(k => Number.isFinite(c[k]))
      && Number.isInteger(c.open_interest) && c.open_interest >= 0 && (c.put_call === 'CALL' || c.put_call === 'PUT') && c.strike > 0 && c.gamma >= 0 && c.multiplier === 100;
    if (!ok) { excluded++; continue; }
    if (!groups.has(exp)) groups.set(exp, new Map());
    const byStrike = groups.get(exp); if (!byStrike.has(c.strike)) byStrike.set(c.strike, []); byStrike.get(c.strike).push(c);
  }
  const out = [];
  for (const exp of [...groups.keys()].sort().slice(0, expirations)) {
    const byStrike = groups.get(exp);
    const nearest = [...byStrike.keys()].sort((a, b) => Math.abs(a - chain.spot) - Math.abs(b - chain.spot) || a - b).slice(0, strikes);
    for (const k of nearest) out.push(...byStrike.get(k));
  }
  return { contracts: out.map(c => ({ putCall: c.put_call, strike: c.strike, gamma: c.gamma, openInterest: c.open_interest, dte: c.days_to_expiration, multiplier: c.multiplier })), excluded, expirations: [...groups.keys()].sort().slice(0, expirations) };
}
