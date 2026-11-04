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
  // "(net)": ranked by the strike's net exposure (calls − puts), not by one side alone (the activity levels rank one side).
  g.calls.forEach((k, i) => add('call_conc_' + (i + 1), 'Call Concentration #' + (i + 1) + ' (net)', k));
  g.puts.forEach((k, i) => add('put_conc_' + (i + 1), 'Put Concentration #' + (i + 1) + ' (net)', k));
  g.pockets.forEach((p, i) => add('pocket_' + (i + 1), `Air Pocket #${i + 1} (${p.low}–${p.high})`, p.center));
  const z = g.zeroDte;
  if (z) {
    add('0dte_call_wall', '0DTE Call Resistance', z.callWall, true); add('0dte_put_wall', '0DTE Put Support', z.putWall, true);
    add('0dte_flip', '0DTE GEX Zero-Cross', z.flip, true); add('0dte_peak', '0DTE Peak GEX strike', z.peak, true);
    z.calls.forEach((k, i) => add('0dte_call_conc_' + (i + 1), '0DTE Call Concentration #' + (i + 1) + ' (net)', k, true));
    z.puts.forEach((k, i) => add('0dte_put_conc_' + (i + 1), '0DTE Put Concentration #' + (i + 1) + ' (net)', k, true));
  }
  return out;
}

/**
 * Contract selection used for the levels (TTD-V2 "near2_40" map view, the same rule as
 * src/options-map.mjs, for any underlying): expirations from today (New York date) to 45 days
 * out, without a contract at or after its expiry (selectChain's rule); complete Greeks, integer open interest ≥ 0, CALL/PUT, positive strike, gamma ≥ 0 and the
 * standard 100 multiplier; then the nearest `expirations` expiration dates and, per expiration,
 * the `strikes` strikes nearest the underlying price (ties → lower strike).
 */
export function selectNear(chain, { expirations = 2, strikes = 40, days = 45 } = {}) {
  const ny = nyDateOf;
  const today = ny(chain.capturedAt), last = ny(Date.parse(today + 'T12:00:00Z') + days * 86400e3);
  const groups = new Map(); let excluded = 0;
  for (const c of chain.contracts) {
    const exp = typeof c.expiration_date === 'string' ? c.expiration_date.slice(0, 10) : '';
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(exp) && exp >= today && exp <= last && chain.capturedAt < optionExpiryMs(exp, c.settlement_type === 'A' ? 'A' : 'P') && ['delta', 'gamma', 'theta', 'vega', 'rho'].every(k => Number.isFinite(c[k]))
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
  const rows = out.map(c => ({ c, key: c.expiration_date.slice(0, 10) + '|' + c.strike, side: c.put_call, gamma: c.gamma, strike: c.strike, iv: c.iv, T: (optionExpiryMs(c.expiration_date.slice(0, 10), c.settlement_type === 'A' ? 'A' : 'P') - chain.capturedAt) / YEAR_365_MS }));
  const outliers = gammaOutliers(rows, chain.spot);
  return { contracts: rows.map(r => ({ putCall: r.c.put_call, strike: r.c.strike, gamma: outliers.get(r) ?? r.c.gamma, openInterest: r.c.open_interest, dte: r.c.days_to_expiration, multiplier: r.c.multiplier })), excluded, replaced: outliers.size, expirations: [...groups.keys()].sort().slice(0, expirations) };
}

// ---- Option profiles, activity levels and exposure conventions (docs/OPTIONS.md) -------------
// F14.01 / E21 selectors and weights, F14.03 splits, E22 activity levels, E27 units and sign
// models. Pure functions shared by the server and the gamma panel. The levels above (TTD-V2
// near2_40, units per 1.0 move) are unchanged.

export const NY_TZ = 'America/New_York';
const DAY_MS = 86400e3, YEAR_365_MS = 365 * DAY_MS;
export const EXPOSURE_UNITS = {
  usd_1pct: { label: '$ per 1% move', factor: 0.01, dollars: true },
  usd_1x: { label: '$ per 1.00 move (TTD-V2 units)', factor: 1, dollars: true },
  units_1pt: { label: 'underlying units per 1.00 point', factor: 1, dollars: false },
};
export const SIGN_MODELS = {
  classic: '+calls / −puts (assumes dealers long calls, short puts — a labelling convention, not observed positions)',
  gross: 'gross: all exposure positive (no side assumption)',
};
export const PROFILE_WEIGHTS = {
  gex: { label: 'GEX', short: 'GEX' },
  oi: { label: 'Open interest', short: 'OI', unit: 'contracts' },
  volume: { label: 'Volume', short: 'Vol', unit: 'contracts' },
  gamma_oi: { label: 'Gamma × OI', short: 'γ·OI', unit: 'underlying units per 1.00 point' },
  gamma_volume: { label: 'Gamma × volume', short: 'γ·Vol', unit: 'underlying units per 1.00 point' },
};
export const PROFILE_SOURCE_NOTE = 'modelled from open interest/volume — not observed positions';

// fix/hub-periodic-stalls: one Intl.DateTimeFormat per zone, reused. Constructing one costs ~0.1–0.5 ms, and selectChain
// called zonedTimeMs (two constructions) for every contract — twice per chain fetch (levels, series sample): a 2,000–10,000
// contract Schwab chain spent 1–9 s in one synchronous piece (the desk's ~1 s hub stalls every ~64 s, October 23). A reused
// formatter gives the same parts; zonedTimeMs results are also remembered (pure: same date, time and zone → same instant).
const offsetFormats = new Map(), zonedMemo = new Map(), ZONED_MEMO_MAX = 4096;
function tzOffsetMinutes(ms, tz) {
  let f = offsetFormats.get(tz);
  if (!f) offsetFormats.set(tz, f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000) / 60e3);
}
/** Wall-clock time in `tz` on `date` ('YYYY-MM-DD') → UTC ms (DST-exact via the IANA zone). */
export function zonedTimeMs(date, hh, mm, tz = NY_TZ) {
  const key = date + '|' + hh + '|' + mm + '|' + tz, hit = zonedMemo.get(key);
  if (hit !== undefined) return hit;
  const [y, m, d] = date.split('-').map(Number), guess = Date.UTC(y, m - 1, d, hh, mm);
  let ms = guess - tzOffsetMinutes(guess, tz) * 60e3;
  const again = guess - tzOffsetMinutes(ms, tz) * 60e3; if (again !== ms) ms = again;
  if (zonedMemo.size >= ZONED_MEMO_MAX) zonedMemo.clear();
  zonedMemo.set(key, ms);
  return ms;
}
const NY_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: NY_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
/** New York calendar date of an instant. */
export const nyDateOf = ms => NY_DATE.format(new Date(ms));
/** Expiry instant: PM-settled 16:00 New York, AM-settled 09:30 New York on the expiry date. */
export function optionExpiryMs(date, settlement = 'P') { return settlement === 'A' ? zonedTimeMs(date, 9, 30) : zonedTimeMs(date, 16, 0); }
const dayDiff = (from, to) => Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / DAY_MS);

/** Normalised Schwab chain (server/desk/schwab.mjs normaliseChain) → core contracts. */
export function chainContracts(chain) {
  return chain.contracts.map(c => ({ symbol: c.symbol ?? '', expiration: typeof c.expiration_date === 'string' ? c.expiration_date.slice(0, 10) : '', settlement: c.settlement_type === 'A' ? 'A' : 'P',
    putCall: c.put_call, strike: c.strike, multiplier: c.multiplier, nonStandard: c.non_standard === true, gamma: c.gamma, iv: c.iv ?? null, openInterest: c.open_interest, volume: c.volume ?? null,
    // Step 11c capture fields (docs/DEFINITIONS.md#td-gex-heatmap): provider delta and the contract's bid/ask/last.
    delta: c.delta ?? null, bid: c.bid ?? null, ask: c.ask ?? null, lastPrice: c.last ?? null,
    // Server-residuals: the contract's mark and Schwab's own quote time (ms) of it.
    mark: c.mark ?? null, quoteTime: c.quote_time ?? null }));
}

// Packed chain (wire and capture format v1).
// Fields are listed in each capture, so older captures (without the step-11c fields) still unpack; those read as absent.
export const PACK_FIELDS = ['symbol', 'expiration', 'settlement', 'putCall', 'strike', 'multiplier', 'nonStandard', 'gamma', 'iv', 'openInterest', 'volume', 'delta', 'bid', 'ask', 'lastPrice', 'mark', 'quoteTime'];
export function packChain(c) {
  // capturedAt = TradeDesk's receive time (the as-of time, OPTIONS §2); quoteTime = the provider's own quote time of the chain (null when not sent).
  return { v: 1, source: c.source, underlying: c.underlying, spot: c.spot, last: c.last ?? null, capturedAt: c.capturedAt, quoteTime: c.quoteTime ?? null, delayed: c.delayed ?? null, standardMultiplier: c.standardMultiplier ?? 100, underlyingPointValue: c.underlyingPointValue ?? 1, gammaFrom: c.gammaFrom ?? null,
    fields: PACK_FIELDS, rows: c.contracts.map(x => PACK_FIELDS.map(f => x[f] ?? null)) };
}
export function unpackChain(p) {
  if (!p || p.v !== 1 || !Array.isArray(p.rows) || !Array.isArray(p.fields)) throw Error('unsupported chain capture format');
  const { rows, fields, ...rest } = p;
  return { ...rest, contracts: rows.map(r => Object.fromEntries(fields.map((f, i) => [f, r[i]]))) };
}

/** Option quotes this much older than the underlying's quote are "stopped" (the 15:00 CT option close vs the 19:00 CT stock close). */
export const ANCHOR_STALE_MS = 15 * 60e3;
/**
 * The price every level is computed at (docs/OPTIONS.md §7; Kevin's decision of October 31, 2026, DECISIONS oct31-weekend-anchor):
 * the stock price from the same moment as the option quotes. Schwab's chain carries its own underlying price (`spot`, the latest
 * print, after hours included) and the underlying's `last`; while the market is open the two agree. When the newest contract
 * quote is more than ANCHOR_STALE_MS older than the underlying's quote time and `last` is a different positive price, `spot`
 * becomes `last` (the price the options were quoted against) and `anchor.switched` says so; otherwise `spot` is unchanged.
 * `anchor.underlyingPrice` always keeps the chain's own price (captures store that one). Idempotent; sources without `last`
 * (cme, schwab-fop, older captures) are never switched. Works on the normalised chain (quote_time) and the core form (quoteTime).
 */
export function anchorChain(chain) {
  if (!chain || chain.anchor) return chain;
  const optionQuoteMs = (chain.contracts || []).reduce((m, c) => { const q = c.quoteTime ?? c.quote_time; return q > m ? q : m; }, 0);
  const underlyingQuoteMs = chain.quoteTime > 0 ? chain.quoteTime : 0;
  const base = { underlyingPrice: chain.spot, last: chain.last > 0 ? chain.last : null, optionQuoteMs: optionQuoteMs || null, underlyingQuoteMs: underlyingQuoteMs || null, switched: false,
    basis: chain.source === 'schwab' ? 'Schwab underlying price' : 'live underlying price', staleMinutes: optionQuoteMs > 0 && underlyingQuoteMs > optionQuoteMs ? Math.round((underlyingQuoteMs - optionQuoteMs) / 60e3) : 0 };
  const switched = base.last != null && base.last !== chain.spot && optionQuoteMs > 0 && underlyingQuoteMs > optionQuoteMs + ANCHOR_STALE_MS;
  if (!switched) return { ...chain, anchor: base };
  return { ...chain, spot: base.last, anchor: { ...base, switched: true, basis: `underlying last ${base.last} (the option quotes stopped ${base.staleMinutes} min before Schwab's underlying price ${chain.spot}; levels at the price the options were quoted against)` } };
}

const validCount = v => Number.isInteger(v) && v >= 0;
/**
 * The words for a selection (docs/OPTIONS.md §5, §12), the same on the server's chart levels and in the panel,
 * so two figures from different selections say so: "nearest 2 expiries × 40 strikes", "0DTE × ± 5 % strikes · DTE 0–1".
 */
export function describeSelection(sel = {}) {
  const { expiries = 'near', near = 2, strikes = 'count', count = 40, pct = 5, days = 45, minDte = 0, maxDte = Infinity } = sel;
  const exp = expiries === 'near' ? `nearest ${near} expir${near === 1 ? 'y' : 'ies'}` : expiries === 'ex0dte' ? `nearest ${near} expir${near === 1 ? 'y' : 'ies'} (ex 0DTE)`
    : expiries === '0dte' ? '0DTE' : expiries === 'all' ? `all expiries ≤ ${days} days` : `expiry ${expiries}`;
  const str = strikes === 'count' ? `${count} strikes` : strikes === 'pct' ? `± ${pct} % strikes` : 'all strikes';
  const dte = minDte > 0 || (Number.isFinite(maxDte) && maxDte < days) ? ` · DTE ${minDte}–${Number.isFinite(maxDte) ? maxDte : days}` : '';
  return `${exp} × ${str}${dte}`;
}
/**
 * Choose contracts for profiles (docs/OPTIONS.md §3–5) and report coverage.
 * chain: { spot, capturedAt, contracts (core form), standardMultiplier = 100 }.
 * sel: { expiries: 'near' | '0dte' | 'all' | 'YYYY-MM-DD', near = 2, strikes: 'count' | 'pct' | 'all', count = 40, pct = 5, days = 45 }.
 */
export function selectChain(chain, sel = {}) {
  const { expiries = 'near', near = 2, strikes = 'count', count = 40, pct = 5, days = 45, minDte = 0, maxDte = Infinity } = sel;
  const asOf = chain.capturedAt, today = nyDateOf(asOf), lastDate = nyDateOf(zonedTimeMs(today, 12, 0) + days * DAY_MS), std = chain.standardMultiplier ?? 100, S = chain.spot;
  const cov = { rows: chain.contracts.length, badRow: 0, expired: 0, beyondWindow: 0, nonStandard: 0, outsideExpiry: 0, outsideRange: 0, zeroOi: 0, noOi: 0, noVolume: 0, gammaProvider: 0, gammaModelled: 0, noGamma: 0,
    strikes: 0, paired: 0, callOnly: 0, putOnly: 0, partial: false };
  const live = [];
  for (const c of chain.contracts) {
    if ((c.putCall !== 'CALL' && c.putCall !== 'PUT') || !(c.strike > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(c.expiration || '')) { cov.badRow++; continue; }
    const expMs = optionExpiryMs(c.expiration, c.settlement);
    if (asOf >= expMs) { cov.expired++; continue; }
    if (c.expiration > lastDate) { cov.beyondWindow++; continue; }
    if (c.nonStandard || c.multiplier !== std) { cov.nonStandard++; continue; }
    live.push({ ...c, expMs });
  }
  // Carry window (docs/OPTIONS.md §12): days to expiry within [minDte, maxDte]; applied before the expiry choice.
  const available = [...new Set(live.map(c => c.expiration))].sort().filter(d => { const n = dayDiff(today, d); return n >= minDte && n <= maxDte; });
  const ex0 = available.filter(d => d !== today);
  const chosen = expiries === 'all' ? available : expiries === '0dte' ? available.filter(d => d === today) : expiries === 'ex0dte' ? ex0.slice(0, Math.max(1, near)) : expiries === 'near' ? available.slice(0, Math.max(1, near)) : available.filter(d => d === expiries);
  const out = [];
  for (const exp of chosen) {
    const list = live.filter(c => c.expiration === exp), ks = [...new Set(list.map(c => c.strike))];
    let keep;
    if (strikes === 'all') keep = new Set(ks);
    else if (strikes === 'pct') keep = new Set(ks.filter(k => Math.abs(k - S) <= S * pct / 100 + 1e-9));
    else keep = new Set(ks.sort((a, b) => Math.abs(a - S) - Math.abs(b - S) || a - b).slice(0, count));
    for (const c of list) { if (keep.has(c.strike)) out.push(c); else cov.outsideRange++; }
  }
  cov.outsideExpiry = live.length - out.length - cov.outsideRange;
  const checked = out.map(c => ({ c, key: c.expiration + '|' + c.strike, side: c.putCall, gamma: c.gamma, strike: c.strike, iv: c.iv, T: (c.expMs - asOf) / YEAR_365_MS }));
  const outliers = new Map([...gammaOutliers(checked, S)].map(([r, m]) => [r.c, m]));
  cov.gammaReplaced = outliers.size;
  const contracts = out.map(c => {
    const T = (c.expMs - asOf) / YEAR_365_MS;
    let gamma = null, gammaSource = 'none';
    if (outliers.has(c)) { gamma = outliers.get(c); gammaSource = 'modelled'; cov.gammaModelled++; }
    else if (Number.isFinite(c.gamma) && c.gamma >= 0) { gamma = c.gamma; gammaSource = 'provider'; cov.gammaProvider++; }
    else if (c.iv > 0 && T > 0) { gamma = black76Gamma(S, c.strike, T, c.iv, 0); gammaSource = 'modelled'; cov.gammaModelled++; }
    else cov.noGamma++;
    const openInterest = validCount(c.openInterest) ? c.openInterest : null, volume = validCount(c.volume) ? c.volume : null;
    if (openInterest == null) cov.noOi++; else if (openInterest === 0) cov.zeroOi++;
    if (volume == null) cov.noVolume++;
    return { symbol: c.symbol, expiration: c.expiration, settlement: c.settlement, putCall: c.putCall, strike: c.strike, multiplier: c.multiplier, gamma, gammaSource, iv: c.iv ?? null, openInterest, volume, dte: dayDiff(today, c.expiration), T };
  });
  const sides = new Map();
  for (const c of contracts) { const k = c.expiration + '|' + c.strike, s = sides.get(k) || 0; sides.set(k, s | (c.putCall === 'CALL' ? 1 : 2)); }
  const v = [...sides.values()], missingExpiry = chosen.length === 0 || (!['near', 'all', '0dte', 'ex0dte'].includes(expiries) && !available.includes(expiries));
  cov.strikes = v.length; cov.paired = v.filter(x => x === 3).length; cov.callOnly = v.filter(x => x === 1).length; cov.putOnly = v.filter(x => x === 2).length;
  cov.partial = cov.callOnly + cov.putOnly > 0 || missingExpiry;
  return { contracts, expirations: available, chosen, today, coverage: cov };
}

/**
 * The contracts offered in the option-book dialog: Schwab option symbols not yet expired, the nearest `expiries` expiries and in each
 * the `strikes` strikes nearest the price, calls and puts. Oldest expiry first, then nearest the price.
 */
export function optionBookChoices(chain, nowMs, { expiries = 3, strikes = 10 } = {}) {
  const spot = chain?.spot, live = (chain?.contracts || []).filter(c => /^[A-Z./]{1,6} {0,5}\d{6}[CP]\d{8}$/.test(c.symbol || '') && /^\d{4}-\d{2}-\d{2}$/.test(c.expiration || '') && nowMs < optionExpiryMs(c.expiration, c.settlement));
  const dist = c => Math.abs(c.strike - spot), out = [];
  for (const exp of [...new Set(live.map(c => c.expiration))].sort().slice(0, expiries)) {
    const list = live.filter(c => c.expiration === exp), keep = new Set([...new Set(list.map(c => c.strike))].sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot) || a - b).slice(0, strikes));
    out.push(...list.filter(c => keep.has(c.strike)).sort((a, b) => dist(a) - dist(b) || a.strike - b.strike || (a.putCall === 'CALL' ? -1 : 1)));
  }
  return out;
}

/**
 * Value of one contract under `weight` (docs/OPTIONS.md §6–7); null when its inputs are missing. Always ≥ 0 before the sign model.
 * @param {any} c @param {string} weight @param {{ spot?: number, units?: string, underlyingPointValue?: number }} [opts]
 */
export function contractValue(c, weight, { spot = NaN, units = 'usd_1pct', underlyingPointValue = 1 } = {}) {
  switch (weight) {
    case 'oi': return c.openInterest;
    case 'volume': return c.volume;
    case 'gamma_oi': return c.gamma == null || c.openInterest == null ? null : c.gamma * c.openInterest * c.multiplier / underlyingPointValue;
    case 'gamma_volume': return c.gamma == null || c.volume == null ? null : c.gamma * c.volume * c.multiplier / underlyingPointValue;
    case 'gex': {
      if (c.gamma == null || c.openInterest == null) return null;
      const u = EXPOSURE_UNITS[units] || EXPOSURE_UNITS.usd_1pct;
      if (u.dollars && !(spot > 0)) throw Error('GEX in dollars needs the as-of underlying price');
      return u.dollars ? c.gamma * c.openInterest * c.multiplier * spot * spot * u.factor : c.gamma * c.openInterest * c.multiplier / underlyingPointValue;
    }
  }
  throw Error('unknown profile weight ' + weight);
}

/**
 * Per-strike profile of selected contracts. Rows: { strike, price, call, put, net, total, byExpiry }.
 * Activity weights: call/put ≥ 0, net = call − put. GEX: classic signs puts negative, gross keeps
 * them positive; net = call + put. `project` maps a strike to the charted price.
 */
export function optionProfile(selected, { weight = 'gex', units = 'usd_1pct', sign = 'classic', spot = NaN, underlyingPointValue = 1, project = (/** @type {number} */ x) => x } = {}) {
  const rows = new Map(); let skipped = 0;
  const totals = { call: 0, put: 0, net: 0, total: 0 };
  for (const c of selected.contracts) {
    const v = contractValue(c, weight, { spot, units, underlyingPointValue });
    if (v == null) { skipped++; continue; }
    const signed = weight === 'gex' && sign === 'classic' && c.putCall === 'PUT' ? -v : v;
    let r = rows.get(c.strike);
    if (!r) rows.set(c.strike, r = { strike: c.strike, price: project(c.strike), call: 0, put: 0, net: 0, total: 0, byExpiry: {} });
    if (c.putCall === 'CALL') r.call += signed; else r.put += signed;
    r.byExpiry[c.expiration] = (r.byExpiry[c.expiration] || 0) + Math.abs(signed);
  }
  const out = [...rows.values()].sort((a, b) => a.strike - b.strike);
  for (const r of out) {
    r.net = weight === 'gex' ? r.call + r.put : r.call - r.put; r.total = Math.abs(r.call) + Math.abs(r.put);
    totals.call += r.call; totals.put += r.put; totals.total += r.total;
  }
  totals.net = weight === 'gex' ? totals.call + totals.put : totals.call - totals.put;
  const unit = weight === 'gex' ? (EXPOSURE_UNITS[units] || EXPOSURE_UNITS.usd_1pct).label : PROFILE_WEIGHTS[weight].unit;
  return { weight, units: weight === 'gex' ? units : null, sign: weight === 'gex' ? sign : null, unit, rows: out, totals, skipped, expirations: selected.chosen ?? [] };
}

/** What each activity rank counts, said on the label: one side alone, or both sides added as sizes (gross, never netted). */
export const ACTIVITY_BASIS = { call: 'call side', put: 'put side', total: 'call + put, gross' };
/** E22 activity levels: Call/Put/Total #1..count; ties → larger, nearer spot, lower strike; zeros never rank. */
export function activityLevels(profile, { count = 3, spot = NaN, project = (/** @type {number} */ x) => x } = {}) {
  const w = PROFILE_WEIGHTS[profile.weight]?.short || profile.weight, out = [];
  const rank = (key, value) => profile.rows.map(r => ({ r, v: value(r) })).filter(x => x.v > 0)
    .sort((a, b) => b.v - a.v || Math.abs(a.r.strike - spot) - Math.abs(b.r.strike - spot) || a.r.strike - b.r.strike).slice(0, count)
    .forEach((x, i) => out.push({ kind: `act_${key}_${i + 1}`, label: `${key[0].toUpperCase() + key.slice(1)} ${w} #${i + 1} (${ACTIVITY_BASIS[key]})`, source: x.r.strike, price: project(x.r.strike), value: x.v, zeroDte: false }));
  rank('call', r => Math.abs(r.call)); rank('put', r => Math.abs(r.put)); rank('total', r => r.total);
  return out;
}

// ---- Step 8b: spot-repriced gamma, envelopes, expected move, option series, futures options --
// F14.02 / E24 (classic), F14.05 / E26, F14.07 / E32 / E33 and Schwab futures options (rules:
// docs/OPTIONS.md §11–16). TradeDesk's own definitions; no vendor equivalence is claimed.

/** Black–Scholes gamma with carry (r, q); r = q = 0 equals Black-76 gamma with F = S. */
export function bsGamma(S, K, T, vol, r = 0, q = 0) {
  if (!(S > 0) || !(K > 0) || !(T > 0) || !(vol > 0)) return 0;
  const s = vol * Math.sqrt(T), d1 = (Math.log(S / K) + (r - q + 0.5 * vol * vol) * T) / s;
  return Math.exp(-q * T) * normPdf(d1) / (S * s);
}
/**
 * Schwab's chain sometimes carries an impossible gamma on one contract (QQQ 710 put, November 2, 2026: 6.814, with the call at the
 * same strike 0.005). A gamma counts as an outlier when it is above 0.05, at least 5 times the model's from the contract's own IV,
 * and at least 5 times the other side's at the same strike and expiry: a call and a put there have the same gamma, which keeps the
 * real near-expiry values the model misses. Returns Map row → the model's gamma, for rows { key, side, gamma, strike, T, iv }.
 */
export function gammaOutliers(rows, S) {
  const sides = new Map(), out = new Map();
  for (const r of rows) sides.set(r.key + '|' + r.side, r.gamma);
  for (const r of rows) {
    if (!(r.gamma > 0.05) || !(r.iv > 0) || !(r.T > 0)) continue;
    const model = bsGamma(S, r.strike, r.T, r.iv), other = sides.get(r.key + '|' + (r.side === 'CALL' ? 'PUT' : 'CALL'));
    if (r.gamma > 5 * model && !(Number.isFinite(other) && r.gamma <= 5 * other)) out.set(r, model);
  }
  return out;
}
/** Gamma of one contract at a hypothetical underlying price X: 'black76' (options on futures) or 'bs' (stocks/ETFs/indexes). */
export function gammaAt(model, X, K, T, vol, r = 0, q = 0) { return model === 'black76' ? black76Gamma(X, K, T, vol, r) : bsGamma(X, K, T, vol, r, q); }

/**
 * E24 spot-repriced net gamma (docs/OPTIONS.md §11). Each contract keeps its IV (sticky strike) and its
 * time to expiry at the as-of time; X runs over spot × (1 ± width) in `points` steps. Value at X =
 * Σ s·γ(X)·OI·m·X²·0.01 ($ per 1 % move), s = +1 call / −1 put (classic). Roots are found on the grid
 * and refined by bisection; `zero` is the root nearest spot (null when G keeps one sign).
 */
export function repricedGamma(contracts, { spot = NaN, model = 'bs', r = 0, q = 0, width = 0.10, points = 201 } = {}) {
  if (!(spot > 0)) throw Error('repricing needs the as-of underlying price');
  const used = [], skipped = { noIv: 0, noOi: 0 };
  for (const c of contracts) {
    if (!(c.iv > 0) || !(c.T > 0)) { skipped.noIv++; continue; }
    if (!Number.isInteger(c.openInterest) || c.openInterest < 0) { skipped.noOi++; continue; }
    used.push(c);
  }
  const G = X => { let v = 0; for (const c of used) v += (c.putCall === 'PUT' ? -1 : 1) * gammaAt(model, X, c.strike, c.T, c.iv, r, q) * c.openInterest * c.multiplier; return v * X * X * 0.01; };
  const n = Math.max(3, points | 0), lo = spot * (1 - width), hi = spot * (1 + width), grid = [];
  for (let i = 0; i < n; i++) { const x = lo + (hi - lo) * i / (n - 1); grid.push({ x, net: G(x) }); }
  const roots = [];
  for (let i = 1; i < grid.length; i++) {
    const a = grid[i - 1], b = grid[i];
    if (a.net === 0) { if (!roots.length || roots[roots.length - 1] !== a.x) roots.push(a.x); continue; }
    if ((a.net < 0) !== (b.net < 0) && b.net !== 0) { let l = a.x, h = b.x, gl = a.net; for (let k = 0; k < 60; k++) { const m = (l + h) / 2, gm = G(m); if ((gm < 0) === (gl < 0)) { l = m; gl = gm; } else h = m; } roots.push((l + h) / 2); }
  }
  if (grid[grid.length - 1].net === 0) roots.push(grid[grid.length - 1].x);
  const atSpot = G(spot), zero = roots.length ? roots.slice().sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot) || a - b)[0] : null;
  return { grid, roots, zero, atSpot, regime: atSpot > 0 ? 'positive' : atSpot < 0 ? 'negative' : 'neutral', used: used.length, skipped, model, r, q, width };
}

/** E24 major/minor levels and envelopes from a classic GEX profile (optionProfile weight 'gex', sign 'classic'). */
export function gammaEnvelopes(profile) {
  const pos = profile.rows.filter(x => x.net > 0).sort((a, b) => b.net - a.net || a.strike - b.strike);
  const neg = profile.rows.filter(x => x.net < 0).sort((a, b) => a.net - b.net || b.strike - a.strike);
  const majorCall = pos[0]?.strike ?? null, minorCall = pos[1]?.strike ?? null, majorPut = neg[0]?.strike ?? null, minorPut = neg[1]?.strike ?? null;
  const env = (a, b) => a == null || b == null ? null : { low: Math.min(a, b), high: Math.max(a, b) };
  return { majorCall, majorPut, minorCall, minorPut, major: env(majorPut, majorCall), minor: env(minorPut, minorCall) };
}

/** Horizons of the expected move, in years of 252 trading days of 390 minutes (docs/OPTIONS.md §13). */
export const EM_HORIZONS = { day: { label: 'daily', years: 1 / 252 }, m30: { label: '30-minute', years: 30 / 390 / 252 } };
/**
 * E26 expected move: ATM IV (mean of the call and put IV at the strike nearest spot, ties → lower) of the
 * nearest selected expiry still open at the horizon's end; move = spot·σ·√h; bands spot ± k·move.
 */
export function expectedMove(contracts, { spot = NaN, horizon = 'day', ks = [1, 2] } = {}) {
  const h = EM_HORIZONS[horizon]; if (!h) throw Error('unknown horizon ' + horizon);
  if (!(spot > 0)) return { status: 'unavailable', reason: 'no underlying price' };
  const byExp = new Map();
  for (const c of contracts) if (c.iv > 0 && c.T > 0) { if (!byExp.has(c.expiration)) byExp.set(c.expiration, []); byExp.get(c.expiration).push(c); }
  const horizonCal = horizon === 'day' ? 1 / 365 : 30 / 525600; // the expiry must still be open after the horizon (calendar time)
  const exps = [...byExp.keys()].sort().filter(e => byExp.get(e)[0].T >= horizonCal);
  if (!exps.length) return { status: 'unavailable', reason: 'no expiry with IV open beyond the ' + h.label + ' horizon' };
  const list = byExp.get(exps[0]), strike = [...new Set(list.map(c => c.strike))].sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot) || a - b)[0];
  const atm = list.filter(c => c.strike === strike), iv = atm.reduce((a, c) => a + c.iv, 0) / atm.length;
  const move = spot * iv * Math.sqrt(h.years);
  return { status: 'ok', horizon, label: h.label, expiry: exps[0], strike, iv, sides: atm.length, move, spot, bands: ks.map(k => ({ k, low: spot - k * move, high: spot + k * move })) };
}

/**
 * Spot-repriced zero gamma, envelopes and expected moves for one selected chain, as chart levels
 * (kinds gzero*, env_*, em_*). `project` maps an underlying price to the charted price. `selection` (words from
 * describeSelection) goes on the zero-gamma label: the root moves with the strike set, so the level says which one.
 */
export function optionAnalytics(selected, { spot = NaN, model = 'bs', r = 0, q = 0, project = x => x, ks = [1, 2], selection = '' } = {}) {
  const levels = [], add = (kind, label, source) => { if (source != null && Number.isFinite(source)) levels.push({ kind, label, source, price: project(source), zeroDte: false }); };
  const curve = repricedGamma(selected.contracts, { spot, model, r, q });
  add('gzero', 'Zero Gamma (spot-repriced' + (selection ? '; ' + selection : '') + ')', curve.zero);
  const p = optionProfile(selected, { weight: 'gex', units: 'usd_1pct', sign: 'classic', spot }), env = gammaEnvelopes(p);
  add('env_major_call', 'Major Gamma Call', env.majorCall); add('env_major_put', 'Major Gamma Put', env.majorPut);
  add('env_minor_call', 'Minor Gamma Call', env.minorCall); add('env_minor_put', 'Minor Gamma Put', env.minorPut);
  const em = {};
  for (const hz of ['day', 'm30']) {
    const e = em[hz] = expectedMove(selected.contracts, { spot, horizon: hz, ks });
    if (e.status === 'ok') for (const b of e.bands) { const tag = hz === 'day' ? 'Day' : '30m'; add(`em_${hz}_hi_${b.k}`, `EM ${tag} +${b.k}σ`, b.high); add(`em_${hz}_lo_${b.k}`, `EM ${tag} −${b.k}σ`, b.low); }
  }
  return { levels, curve: { zero: curve.zero, roots: curve.roots, regime: curve.regime, atSpot: curve.atSpot, used: curve.used, skipped: curve.skipped, model, r, q }, envelopes: env, em };
}

/**
 * One series sample (F14.07 / E32 / E33): call/put volume increments since `prev` (per contract;
 * a contract whose session volume fell restarted, so its increment is its new volume; contracts
 * new since prev contribute nothing; first sample → null), call/put OI, and classic GEX ($ per 1 %).
 * Returns { sample, volumes } (volumes: symbol → volume, the next call's `prev`).
 */
export function seriesSample(contracts, { t, spot, prev = null } = {}) {
  let cv = 0, pv = 0, coi = 0, poi = 0, callG = 0, putG = 0, n = 0, anyVol = false;
  const volumes = new Map();
  for (const c of contracts) {
    const isCall = c.putCall === 'CALL';
    if (Number.isInteger(c.volume) && c.volume >= 0 && c.symbol) {
      volumes.set(c.symbol, c.volume);
      const before = prev?.get(c.symbol);
      if (before != null) { const inc = c.volume >= before ? c.volume - before : c.volume; if (isCall) cv += inc; else pv += inc; anyVol = true; }
    }
    if (Number.isInteger(c.openInterest) && c.openInterest >= 0) { if (isCall) coi += c.openInterest; else poi += c.openInterest; }
    if (c.gamma != null && Number.isFinite(c.gamma) && Number.isInteger(c.openInterest) && spot > 0) { const g = c.gamma * c.openInterest * c.multiplier * spot * spot * 0.01; if (isCall) callG += g; else putG -= g; n++; }
  }
  const first = prev == null;
  return { sample: { t, spot, cv: first || !anyVol ? null : cv, pv: first || !anyVol ? null : pv, coi, poi, callG, putG, net: callG + putG, gross: callG - putG, n }, volumes };
}
export const SERIES_FIELDS = ['t', 'spot', 'cv', 'pv', 'coi', 'poi', 'callG', 'putG', 'net', 'gross', 'n'];

// ---- CME futures options on Schwab's streamer (docs/OPTIONS.md §14) ------------------------------
/**
 * Option series per futures root. ES/NQ: daily/weekly, end-of-month and quarterly series (CME Globex
 * codes; Schwab symbol './' + code + month code + YY + C/P + strike); expiry 15:00 America/Chicago.
 * Other roots: the standard option on the charted future (expiry taken from the stream's field 26).
 * The table is an assumption validated by what the stream returns (silent symbols are dropped).
 */
export const FOP_PRODUCTS = {
  ES: { step: 5, quarterly: 'ES', eom: 'EW', weekday: { 1: n => `E${n}A`, 2: n => `E${n}B`, 3: n => `E${n}C`, 4: n => `E${n}D`, 5: n => `EW${n}` } },
  NQ: { step: 10, quarterly: 'NQ', eom: 'QNE', weekday: { 1: n => `Q${n}A`, 2: n => `Q${n}B`, 3: n => `Q${n}C`, 4: n => `Q${n}D`, 5: n => `QN${n}` } },
  CL: { step: 0.5, monthly: 'LO' }, GC: { step: 5, monthly: 'OG' }, SI: { step: 0.25, monthly: 'SO' }, NG: { step: 0.05, monthly: 'ON' },
  ZN: { step: 0.25, monthly: 'OZN' }, ZB: { step: 0.5, monthly: 'OZB' }, ZF: { step: 0.25, monthly: 'OZF' }, ZC: { step: 5, monthly: 'OZC' }, ZS: { step: 10, monthly: 'OZS' }, ZW: { step: 5, monthly: 'OZW' },
};
/** Futures root whose options a chart root uses (micros use the full-size options, priced at the micro's price). */
export const FOP_ROOT_FOR = { MES: 'ES', MNQ: 'NQ', MCL: 'CL', MGC: 'GC' };
export const FOP_EXPIRY_TZ = 'America/Chicago';
const MONTH_CODES = 'FGHJKMNQUVXZ';
/** '6000' / '6012.5' / '4.5' (no trailing zeros). */
export const fopStrikeText = k => String(Number(Number(k).toFixed(6)));
export function fopSymbol(code, year, month, putCall, strike) { return './' + code + MONTH_CODES[month - 1] + String(year % 100).padStart(2, '0') + (putCall === 'CALL' ? 'C' : 'P') + fopStrikeText(strike); }
/** Parse a Schwab futures option key → { code, month, year (2-digit), putCall, strike } or null. */
export function parseFopSymbol(key) {
  const m = /^\.\/([A-Z0-9]{1,5}?)([FGHJKMNQUVXZ])(\d{2})([CP])(\d+(?:\.\d+)?)$/.exec(String(key || ''));
  return m ? { code: m[1], month: MONTH_CODES.indexOf(m[2]) + 1, year: +m[3], putCall: m[4] === 'C' ? 'CALL' : 'PUT', strike: Number(m[5]) } : null;
}
/** A futures symbol's contract month (ESZ6 / ESZ26 → { root, month, year }), the decade the nearest one not more than a year past `asOfMs`. */
export function futureMonth(symbol, asOfMs) {
  const m = /^([A-Z0-9]{1,6}?)([FGHJKMNQUVXZ])(\d{1,2})$/.exec(symbol); if (!m) return null;
  const month = MONTH_CODES.indexOf(m[2]) + 1, nowY = +nyDateOf(asOfMs).slice(0, 4);
  let year = m[3].length === 2 ? 2000 + +m[3] : Math.floor(nowY / 10) * 10 + +m[3];
  if (m[3].length === 1 && year < nowY - 1) year += 10;
  return { root: m[1], month, year };
}
const ymd = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const weekdayOf = date => new Date(date + 'T12:00:00Z').getUTCDay();
function thirdFriday(y, m) { for (let d = 15; d <= 21; d++) if (weekdayOf(ymd(y, m, d)) === 5) return ymd(y, m, d); return null; }
function lastBusinessDay(y, m) { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); for (let d = last; d > 0; d--) { const w = weekdayOf(ymd(y, m, d)); if (w >= 1 && w <= 5) return ymd(y, m, d); } return null; }
/** ES/NQ series for one expiry date: quarterly (3rd Friday Mar/Jun/Sep/Dec) > end-of-month (last weekday) > weekday weekly (n-th occurrence). */
export function fopSeriesOn(product, date) {
  const p = FOP_PRODUCTS[product]; if (!p?.weekday) return null;
  const [y, m, d] = date.split('-').map(Number), w = weekdayOf(date); if (w < 1 || w > 5) return null;
  if (m % 3 === 0 && date === thirdFriday(y, m)) return { code: p.quarterly, kind: 'quarterly' };
  if (date === lastBusinessDay(y, m)) return { code: p.eom, kind: 'end of month' };
  return { code: p.weekday[w](Math.ceil(d / 7)), kind: 'weekly' };
}
/** The quarterly future (year, month) an ES/NQ option expiring on `date` exercises into: the first quarter month whose 3rd Friday is ≥ date. */
export function fopUnderlyingMonth(date) {
  let [y, m] = date.split('-').map(Number);
  for (let i = 0; i < 6; i++) { if (m % 3 === 0 && thirdFriday(y, m) >= date) return { year: y, month: m }; m++; if (m > 12) { m = 1; y++; } }
  return null;
}
/**
 * Contracts to subscribe for a charted future (docs/OPTIONS.md §14): the nearest `expirations` listed
 * expiries within `days` that exercise into the charted contract (ES/NQ), or its standard option
 * (other roots); per expiry the `strikes` grid strikes nearest F (ties → lower). Excluded expiries are reported.
 */
export function futuresOptionCandidates(futuresSymbol, { asOf, F, expirations = 2, strikes = 40, days = 45 } = {}) {
  const fm = futureMonth(futuresSymbol, asOf); if (!fm) return { error: 'not a futures symbol: ' + futuresSymbol, contracts: [] };
  const product = FOP_ROOT_FOR[fm.root] || fm.root, p = FOP_PRODUCTS[product];
  if (!p) return { error: 'no futures-option product known for ' + fm.root, contracts: [] };
  if (!(F > 0)) return { error: 'waiting for the futures price', contracts: [] };
  const center = Math.round(F / p.step) * p.step, grid = [];
  for (let i = -strikes; i <= strikes; i++) { const k = Number((center + i * p.step).toFixed(6)); if (k > 0) grid.push(k); }
  const ks = grid.sort((a, b) => Math.abs(a - F) - Math.abs(b - F) || a - b).slice(0, strikes).sort((a, b) => a - b);
  const series = [], otherUnderlying = [];
  if (p.weekday) {
    const today = nyDateOf(asOf);
    for (let i = 0; i <= days && series.length < expirations; i++) {
      const date = nyDateOf(zonedTimeMs(today, 12, 0) + i * DAY_MS), s = fopSeriesOn(product, date); if (!s) continue;
      const expiryMs = zonedTimeMs(date, 15, 0, FOP_EXPIRY_TZ); if (asOf >= expiryMs) continue;
      const u = fopUnderlyingMonth(date);
      if (!u || u.year !== fm.year || u.month !== fm.month) { otherUnderlying.push(date); continue; }
      const [y, m] = date.split('-').map(Number);
      series.push({ code: s.code, kind: s.kind, date, year: y, month: m, expiryMs, expiryKnown: true });
    }
  } else series.push({ code: p.monthly, kind: 'standard', date: null, year: fm.year, month: fm.month, expiryMs: null, expiryKnown: false });
  const contracts = [];
  for (const s of series) for (const k of ks) for (const pc of ['CALL', 'PUT']) contracts.push({ key: fopSymbol(s.code, s.year, s.month, pc, k), series: s.code, kind: s.kind, expiration: s.date, expiryMs: s.expiryMs, putCall: pc, strike: k });
  return { product, step: p.step, center, series, otherUnderlying, contracts, underlying: '/' + fm.root.replace(/^M(ES|NQ)$/, '$1') + MONTH_CODES[fm.month - 1] + String(fm.year % 100).padStart(2, '0') };
}
/** Price used for IV (docs/OPTIONS.md §14): mid of a two-sided quote, else mark, last, settlement. */
export function fopPrice(q) {
  if (q.bid > 0 && q.ask > 0 && q.ask >= q.bid) return { price: (q.bid + q.ask) / 2, from: 'mid' };
  for (const k of ['mark', 'last', 'settle']) if (q[k] > 0) return { price: q[k], from: k };
  return null;
}
/**
 * Black-76 IV and gamma for a set of quoted futures options at one F (docs/OPTIONS.md §14). A contract
 * whose own IV cannot be solved (price at/below intrinsic or above the bound, typically deep ITM)
 * takes the IV of the other side at the same strike and expiry (put–call parity: same IV) and is
 * counted 'otmSide'; otherwise it has no gamma.
 */
export function priceFuturesOptions(quotes, { F, asOf, r = 0 }) {
  const out = [], cov = { quoted: 0, noPrice: 0, ivSolved: 0, otmSide: 0, noIv: 0, expired: 0 };
  const iv = new Map();
  for (const q of quotes) {
    if (!(q.expiryMs > asOf)) { cov.expired++; continue; }
    const T = (q.expiryMs - asOf) / YEAR_365_MS, px = fopPrice(q);
    const v = px ? black76ImpliedVol(px.price, F, q.strike, T, r, q.putCall === 'CALL') : null;
    if (!px) cov.noPrice++; else cov.quoted++;
    if (v != null) iv.set(q.expiration + '|' + q.strike + '|' + q.putCall, v);
    out.push({ ...q, T, price: px?.price ?? null, priceFrom: px?.from ?? null, ownIv: v });
  }
  for (const c of out) {
    let v = c.ownIv, from = 'own';
    if (v == null) { v = iv.get(c.expiration + '|' + c.strike + '|' + (c.putCall === 'CALL' ? 'PUT' : 'CALL')) ?? null; from = v == null ? 'none' : 'otm-side'; }
    c.iv = v; c.ivFrom = from; c.gamma = v == null ? null : black76Gamma(F, c.strike, c.T, v, r);
    if (from === 'own') cov.ivSolved++; else if (from === 'otm-side') cov.otmSide++; else cov.noIv++;
  }
  return { contracts: out, coverage: cov };
}
