// Instrument reference: contract months and expiries, exact tick tables, fractional prices, tick value, quantity units
// and search ambiguity (F17.01, F17.02, F01). Pure functions, no IO. Not a replay-engine source: nothing here feeds
// replay state, so the engine fingerprint does not depend on it (rules: docs/REFERENCE.md).
//
// Precedence: live reference data (Rithmic REF/PriceIncr, Schwab instrument fields) always wins over the built-in table.
// Built-in expiry dates are ESTIMATES from each product's published rule applied to weekdays only (no exchange holiday
// calendar exists in TradeDesk; that is an external blocker), and every result says which one it is.

import { PRODUCTS, MONTHS, parseFutureSymbol } from './instrument.mjs';
import { decimal, rational, compare, add, multiply, exactText } from '../instruments.mjs';

export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Exchanges the built-in table knows. Anything else is an unknown exchange: reference data only, never mapped. */
export const KNOWN_EXCHANGES = ['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX', 'ICE', 'CFE', 'US', 'FX'];
const ALL = MONTHS;

/**
 * Built-in contract series (TradeDesk's table, from the exchanges' published contract rules; not source-verified at run
 * time). cycle: listed months used for browsing; rule: last-trading-day rule; years: how many years ahead the product is
 * listed (only used to decide whether a one-digit year is ambiguous); asset/priceUnit/fraction: display metadata.
 */
export const SERIES = {
  ES: { cycle: 'HMUZ', rule: 'third-friday', years: 5, priceUnit: 'index points' },
  MES: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  NQ: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  MNQ: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  RTY: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  M2K: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  YM: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  MYM: { cycle: 'HMUZ', rule: 'third-friday', years: 2, priceUnit: 'index points' },
  CL: { cycle: ALL, rule: 'cl', years: 10, priceUnit: 'USD per barrel' },
  MCL: { cycle: ALL, rule: 'mcl', years: 3, priceUnit: 'USD per barrel' },
  NG: { cycle: ALL, rule: 'ng', years: 12, priceUnit: 'USD per MMBtu' },
  RB: { cycle: ALL, rule: 'last-bd-prior', years: 3, priceUnit: 'USD per gallon' },
  HO: { cycle: ALL, rule: 'last-bd-prior', years: 3, priceUnit: 'USD per gallon' },
  GC: { cycle: 'GJMQVZ', rule: 'third-last-bd', years: 5, priceUnit: 'USD per troy ounce' },
  MGC: { cycle: 'GJMQVZ', rule: 'third-last-bd', years: 2, priceUnit: 'USD per troy ounce' },
  SI: { cycle: 'HKNUZ', rule: 'third-last-bd', years: 5, priceUnit: 'USD per troy ounce' },
  HG: { cycle: 'HKNUZ', rule: 'third-last-bd', years: 5, priceUnit: 'USD per pound' },
  ZT: { cycle: 'HMUZ', rule: 'last-bd', years: 1, priceUnit: 'points (32nds) of 100% par', fraction: 'treasury' },
  ZF: { cycle: 'HMUZ', rule: 'last-bd', years: 1, priceUnit: 'points (32nds) of 100% par', fraction: 'treasury' },
  ZN: { cycle: 'HMUZ', rule: 'treasury-7bd', years: 1, priceUnit: 'points (32nds) of 100% par', fraction: 'treasury' },
  ZB: { cycle: 'HMUZ', rule: 'treasury-7bd', years: 1, priceUnit: 'points (32nds) of 100% par', fraction: 'treasury' },
  UB: { cycle: 'HMUZ', rule: 'treasury-7bd', years: 1, priceUnit: 'points (32nds) of 100% par', fraction: 'treasury' },
  ZC: { cycle: 'HKNUZ', rule: 'bd-before-15th', years: 3, priceUnit: 'US cents per bushel', fraction: 'eighths' },
  ZS: { cycle: 'FHKNQUX', rule: 'bd-before-15th', years: 3, priceUnit: 'US cents per bushel', fraction: 'eighths' },
  ZW: { cycle: 'HKNUZ', rule: 'bd-before-15th', years: 3, priceUnit: 'US cents per bushel', fraction: 'eighths' },
  '6E': { cycle: 'HMUZ', rule: 'fx-2bd-3rd-wed', years: 5, priceUnit: 'USD per EUR' },
  '6J': { cycle: 'HMUZ', rule: 'fx-2bd-3rd-wed', years: 5, priceUnit: 'USD per JPY' },
  '6B': { cycle: 'HMUZ', rule: 'fx-2bd-3rd-wed', years: 5, priceUnit: 'USD per GBP' },
  '6A': { cycle: 'HMUZ', rule: 'fx-2bd-3rd-wed', years: 5, priceUnit: 'USD per AUD' },
  '6C': { cycle: 'HMUZ', rule: 'fx-1bd-3rd-wed', years: 5, priceUnit: 'USD per CAD' },
  BTC: { cycle: ALL, rule: 'last-friday', years: 5, priceUnit: 'USD per bitcoin' },
  MBT: { cycle: ALL, rule: 'last-friday', years: 1, priceUnit: 'USD per bitcoin' },
  FDAX: { cycle: 'HMUZ', rule: 'third-friday', years: 1, priceUnit: 'index points' },
  FESX: { cycle: 'HMUZ', rule: 'third-friday', years: 9, priceUnit: 'index points' },
  FGBL: { cycle: 'HMUZ', rule: 'eurex-bund', years: 1, priceUnit: '% of par' },
};
export const RULE_TEXT = {
  'third-friday': 'third Friday of the contract month',
  cl: '3 business days before the 25th of the prior month (4 if the 25th is not a business day)',
  mcl: '4 business days before the 25th of the prior month (5 if the 25th is not a business day)',
  ng: '3 business days before the first day of the contract month',
  'last-bd-prior': 'last business day of the month before the contract month',
  'third-last-bd': 'third-last business day of the contract month',
  'last-bd': 'last business day of the contract month',
  'treasury-7bd': '7th business day before the last business day of the contract month',
  'bd-before-15th': 'business day before the 15th of the contract month',
  'fx-2bd-3rd-wed': '2 business days before the third Wednesday of the contract month',
  'fx-1bd-3rd-wed': '1 business day before the third Wednesday of the contract month',
  'last-friday': 'last Friday of the contract month',
  'eurex-bund': '2 exchange days before the delivery day (the 10th, or the next exchange day)',
};
export const ESTIMATE_BASIS = 'estimated: built-in rule on weekdays only (no exchange holiday calendar) — reference data wins';

// ---- calendar helpers (UTC dates, weekdays as business days) -----------------------------------------------------
const ds = (y, m, d) => String(y).padStart(4, '0') + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
const dayMs = (y, m, d) => Date.UTC(y, m - 1, d);
const dow = (y, m, d) => new Date(dayMs(y, m, d)).getUTCDay();
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isWeekday = (y, m, d) => { const w = dow(y, m, d); return w !== 0 && w !== 6; };
let isBd = isWeekday; // business-day test: weekdays, or a caller's calendar (estimateLastTradeDate's 4th argument)
const shift = (y, m, d, n) => { const t = new Date(dayMs(y, m, d) + n * 86400e3); return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()]; };
/** Move n business days (n < 0 backwards) from a date (the date itself is not counted). */
function addBd([y, m, d], n) { let c = [y, m, d], step = n < 0 ? -1 : 1; for (let k = 0; k < Math.abs(n);) { c = shift(c[0], c[1], c[2], step); if (isBd(c[0], c[1], c[2])) k++; } return c; }
function prevOrSameBd([y, m, d]) { let c = [y, m, d]; while (!isBd(c[0], c[1], c[2])) c = shift(c[0], c[1], c[2], -1); return c; }
function nthWeekday(y, m, weekday, n) { const first = dow(y, m, 1), d = 1 + ((weekday - first + 7) % 7) + (n - 1) * 7; return [y, m, d]; }
function lastWeekday(y, m, weekday) { const last = daysIn(y, m), d = last - ((dow(y, m, last) - weekday + 7) % 7); return [y, m, d]; }
const lastBd = (y, m) => prevOrSameBd([y, m, daysIn(y, m)]);
const prior = (y, m) => (m === 1 ? [y - 1, 12] : [y, m - 1]);

/**
 * Estimated last trading day (YYYY-MM-DD) of root's contract month/year by its built-in rule; null for unknown roots.
 * businessDay (optional, YYYY-MM-DD → boolean): an exchange calendar's business-day test (src/core/roll.mjs passes the
 * exchange calendar's), used instead of weekdays.
 */
export function estimateLastTradeDate(root, year, month, businessDay = null) {
  if (!businessDay) return estimateRule(root, year, month);
  const before = isBd; isBd = (y, m, d) => businessDay(ds(y, m, d));
  try { return estimateRule(root, year, month); } finally { isBd = before; }
}
function estimateRule(root, year, month) {
  const s = SERIES[root]; if (!s || !(month >= 1 && month <= 12)) return null;
  let r;
  switch (s.rule) {
    case 'third-friday': r = prevOrSameBd(nthWeekday(year, month, 5, 3)); break; // a holiday Friday: the business day before (only with a calendar)
    case 'cl': case 'mcl': { const [py, pm] = prior(year, month), n = s.rule === 'cl' ? 3 : 4; r = addBd([py, pm, 25], isBd(py, pm, 25) ? -n : -(n + 1)); break; } // n (n + 1 when the 25th is not a business day) business days before the 25th
    case 'ng': r = addBd([year, month, 1], -3); break;
    case 'last-bd-prior': { const [py, pm] = prior(year, month); r = lastBd(py, pm); break; }
    case 'third-last-bd': r = addBd(lastBd(year, month), -2); break;
    case 'last-bd': r = lastBd(year, month); break;
    case 'treasury-7bd': r = addBd(lastBd(year, month), -7); break;
    case 'bd-before-15th': r = addBd([year, month, 15], -1); break;
    case 'fx-2bd-3rd-wed': r = addBd(nthWeekday(year, month, 3, 3), -2); break;
    case 'fx-1bd-3rd-wed': r = addBd(nthWeekday(year, month, 3, 3), -1); break;
    case 'last-friday': r = prevOrSameBd(lastWeekday(year, month, 5)); break;
    case 'eurex-bund': { let d = [year, month, 10]; while (!isBd(d[0], d[1], d[2])) d = shift(d[0], d[1], d[2], 1); r = addBd(d, -2); break; }
    default: return null;
  }
  return ds(r[0], r[1], r[2]);
}
const isoDay = date => (date instanceof Date ? date : new Date(date)).toISOString().slice(0, 10);
/** Reference-data expiration (YYYYMMDD or YYYY-MM-DD, optional time) → YYYY-MM-DD, or null. Impossible dates are refused. */
export function referenceDate(exp) {
  const d = String(exp ?? '').replace(/[^0-9]/g, '').slice(0, 8); if (d.length !== 8) return null;
  const y = +d.slice(0, 4), m = +d.slice(4, 6), day = +d.slice(6, 8);
  if (m < 1 || m > 12 || day < 1 || day > daysIn(y, m)) return null;
  return ds(y, m, day);
}

/**
 * Exact contract identity of a futures symbol (F17.01). A one-digit year means the nearest listed contract with that
 * digit (the product's listing horizon bounds the future side); it is ambiguous when a contract that expired within the
 * last year and a live one ten years later share the symbol (e.g. CLZ5 in October 2026: Dec 2025, expired, or Dec 2035).
 * Reference data (`ref.expiration`) settles it. Never silently picks one of two candidates.
 * @param {string} symbol
 * @param {{ exchange?: string|null, ref?: any, today?: Date }} [opts]
 * @returns {{ kind: string, status: string, root?: string, month?: number, year?: number|null, label?: string,
 *   expiry?: string|null, expiryBasis?: string|null, candidates?: any[], warnings: string[] }}
 */
export function contractInfo(symbol, { exchange = null, ref = null, today = new Date() } = {}) {
  const sym = String(symbol || '').trim().toUpperCase(), warnings = [];
  if (exchange && !KNOWN_EXCHANGES.includes(exchange)) warnings.push('Unknown exchange ' + exchange + ': no built-in specification or calendar; reference data only, nothing is mapped.');
  if (exchange === 'US') return /^[A-Z][A-Z0-9.\-/]{0,9}$/.test(sym) ? { kind: 'stock', status: 'resolved', label: sym, warnings } : { kind: 'unknown', status: 'unknown', warnings: [...warnings, 'Not a US equity ticker.'] };
  if (exchange === 'FX') return /^[A-Z]{3}\/[A-Z]{3}$/.test(sym) ? { kind: 'pair', status: 'resolved', label: sym, warnings } : { kind: 'unknown', status: 'unknown', warnings: [...warnings, 'Not a currency pair: write it as EUR/USD.'] };
  const p = parseFutureSymbol(sym);
  if (!p) {
    if (PRODUCTS[sym]) return { kind: 'product', status: 'ambiguous', root: sym, warnings: [...warnings, sym + ' is a product code, not a contract: choose a contract month (the product button resolves the active one).'] };
    return { kind: 'unknown', status: 'unknown', warnings: [...warnings, 'Not a recognised contract symbol.'] };
  }
  const root = p.root, month = MONTHS.indexOf(p.month) + 1, product = PRODUCTS[root], series = SERIES[root];
  if (!product) warnings.push('Root ' + root + ' is not in the built-in table: tick, point value and expiry come only from reference data.');
  else if (exchange && KNOWN_EXCHANGES.includes(exchange) && product.exchange !== exchange) warnings.push('The built-in table lists ' + root + ' on ' + product.exchange + ', not ' + exchange + ': confirm the venue; nothing is remapped.');
  if (series && !series.cycle.includes(p.month)) warnings.push(MONTH_NAMES[month - 1] + ' is outside ' + root + "'s usual listing cycle (" + series.cycle + ').');
  const todayDay = isoDay(today), thisYear = +todayDay.slice(0, 4), refDay = referenceDate(ref?.expiration);
  const contract = (year, expiry, basis) => ({ root, month, year, label: MONTH_NAMES[month - 1] + ' ' + year, expiry, expiryBasis: basis, expired: expiry != null ? expiry < todayDay : null });
  let list;
  if (p.year.length === 2) list = [contract(2000 + Number(p.year), estimateLastTradeDate(root, 2000 + Number(p.year), month), series ? ESTIMATE_BASIS : null)];
  else if (!series) {
    // No built-in rule: the year with that digit in [this year − 1, this year + 8], expiry unknown until reference data.
    const digit = Number(p.year); let y = thisYear - 1; while (y % 10 !== digit) y++;
    list = [contract(y, null, null)]; if (!refDay) warnings.push('Year ' + y + ' assumed from the one-digit code; no expiry without reference data.');
  } else {
    // Every year with that digit from 9 years back to the product's listing horizon.
    const digit = Number(p.year), all = [];
    for (let y = thisYear - 9; y <= thisYear + series.years; y++) if (y % 10 === digit) all.push(contract(y, estimateLastTradeDate(root, y, month), ESTIMATE_BASIS));
    const live = all.find(c => !c.expired), lastExpired = all.filter(c => c.expired).pop();
    // A contract that expired within the last year and a live one listed ten years later share the symbol: ambiguous.
    list = live && lastExpired && lastExpired.year >= thisYear - 1 ? [lastExpired, live] : live ? [live] : lastExpired ? [lastExpired] : [];
  }
  if (refDay && list.length) {
    // Reference data names the contract's real expiry: it picks the candidate (the expiry falls in, or the year before,
    // the contract year) and replaces the estimate.
    const ry = +refDay.slice(0, 4), hit = list.find(c => c.year === ry || c.year === ry + 1) || null;
    if (hit) list = [{ ...hit, expiry: refDay, expiryBasis: 'reference data', expired: refDay < todayDay }];
    else warnings.push('Reference expiry ' + refDay + ' does not match the symbol ' + sym + '.');
  }
  if (!list.length) return { kind: 'future', status: 'unknown', root, month, year: null, candidates: [], warnings: [...warnings, 'No contract year fits ' + sym + '.'] };
  if (list.length > 1) return { kind: 'future', status: 'ambiguous', root, month, year: null, candidates: list, warnings: [...warnings, sym + ' could be ' + list.map(c => c.label + (c.expired ? ' (expired)' : '')).join(' or ') + ': reference data decides.'] };
  const c = list[0];
  return { kind: 'future', status: c.expired ? 'expired' : 'resolved', ...c, candidates: list, warnings };
}

/**
 * Contracts of a root for browsing (F17.01): the listed-cycle months from `today`'s month on, `count` of them, plus
 * the most recent expired one, each with its estimated last trading day. The first unexpired one is marked front.
 */
/** @param {string} root @param {{ today?: Date, count?: number }} [opts] */
export function listContracts(root, { today = new Date(), count = 6 } = {}) {
  const s = SERIES[root]; if (!s) return [];
  const todayDay = isoDay(today); let y = +todayDay.slice(0, 4), m = +todayDay.slice(5, 7) - 1;
  const out = [];
  // Step back to find the latest expired contract on the cycle (contracts can expire before their month, so start three
  // months ahead; at most three years back).
  for (let k = 0, yy = y, mm = m + 4; k < 40; k++) { mm--; if (mm > 12) { mm -= 12; yy++; } if (mm < 1) { mm = 12; yy--; } if (!s.cycle.includes(MONTHS[mm - 1])) continue; const e = estimateLastTradeDate(root, yy, mm); if (e < todayDay) { out.push({ yy, mm, e }); break; } }
  const live = [];
  for (let k = 0, yy = y, mm = m; live.length < count && k < 240; k++) { mm++; if (mm > 12) { mm = 1; yy++; } if (!s.cycle.includes(MONTHS[mm - 1])) continue; const e = estimateLastTradeDate(root, yy, mm); if (e >= todayDay) live.push({ yy, mm, e }); }
  return [...out, ...live].map((c, i) => ({ root, symbol: root + MONTHS[c.mm - 1] + String(c.yy % 10), symbol2: root + MONTHS[c.mm - 1] + String(c.yy % 100).padStart(2, '0'), month: c.mm, year: c.yy,
    label: MONTH_NAMES[c.mm - 1] + ' ' + c.yy, expiry: c.e, expiryBasis: ESTIMATE_BASIS, expired: c.e < todayDay, front: i === out.length }));
}

// ---- search results: asset, venue and contract before selecting ----------------------------------------------------
const ASSET = { Future: 'Future', 'Future Option': 'Option on future', Option: 'Option', Stock: 'Stock', ETF: 'ETF', Index: 'Index', Spread: 'Spread' };
/**
 * Annotate search rows (refFields objects) with asset, venue, contract and expiry, mark expired ones and ambiguity, and
 * order them: exact symbol matches first, then live contracts by expiry, expired last. Spreads are kept, labelled.
 */
/** @param {any[]} rows @param {string} query @param {{ today?: Date }} [opts] @returns {any[]} */
export function annotateResults(rows, query, { today = new Date() } = {}) {
  const q = String(query || '').trim().toUpperCase(), todayDay = isoDay(today);
  const venues = new Map(); for (const r of rows) { const s = String(r.symbol || '').toUpperCase(); venues.set(s, new Set([...(venues.get(s) || []), r.exchange])); }
  const out = rows.map((r, i) => {
    const sym = String(r.symbol || '').toUpperCase(), expiry = referenceDate(r.expiration);
    const asset = r.putCall ? (r.type && /future/i.test(r.type) ? 'Option on future' : 'Option') : ASSET[r.type] || r.type || 'Unknown';
    const info = !r.putCall && asset === 'Future' ? contractInfo(sym, { exchange: r.exchange, ref: r, today }) : null;
    return { ...r, asset, venue: r.exchange, contract: info?.label || (r.putCall ? (r.putCall + ' ' + (r.strike ?? '?') + (expiry ? ' exp ' + expiry : '')) : ''), expiry, expired: expiry ? expiry < todayDay : false,
      exact: sym === q, ambiguous: (venues.get(sym)?.size || 0) > 1, order: i };
  });
  out.sort((a, b) => (b.exact - a.exact) || (a.expired - b.expired) || String(a.expiry || '9999').localeCompare(String(b.expiry || '9999')) || a.order - b.order);
  return out;
}
/**
 * What a typed text selects (F17.01): only an exact contract (or a US ticker on US) resolves directly. A product code, a
 * symbol with several venues among the results, an ambiguous year or an unknown symbol is never silently resolved.
 * @param {string} text @param {string} exchange @param {any[]} [results] @param {{ today?: Date }} [opts]
 * @returns {{ status: 'resolved'|'ambiguous'|'unknown', exchange?: string, symbol?: string, reason: string, info?: any }}
 */
export function decideTyped(text, exchange, results = [], { today = new Date() } = {}) {
  const sym = String(text || '').trim().toUpperCase();
  if (!sym) return { status: 'unknown', reason: 'Nothing typed.' };
  const exact = results.filter(r => String(r.symbol || '').toUpperCase() === sym);
  const venues = [...new Set(exact.map(r => r.exchange))];
  if (venues.length > 1) return { status: 'ambiguous', reason: sym + ' is listed on ' + venues.join(' and ') + ': pick the row with the venue you want.' };
  const ex = venues[0] || exchange, info = contractInfo(sym, { exchange: ex, ref: exact[0] || null, today });
  if (info.status === 'resolved' || info.status === 'expired') return { status: 'resolved', exchange: ex, symbol: sym, info, reason: info.kind === 'stock' ? 'US ticker' : info.label + (info.status === 'expired' ? ' (expired — history and replay only)' : '') };
  return { status: info.status === 'ambiguous' ? 'ambiguous' : 'unknown', info, reason: info.warnings.join(' ') || 'Unknown symbol.' };
}

// ---- exact tick tables (F17.02, F01) ------------------------------------------------------------------------------
const sub = (a, b) => add(a, rational(-b.n, b.d));
const div = (a, b) => rational(a.n * b.d, a.d * b.n);
const exact = v => (typeof v === 'object' && v && 'n' in v ? v : decimal(typeof v === 'number' ? String(v) : v));
const isInt = r => r.d === 1n;
const geOp = op => /great|>|ge/i.test(String(op || ''));

/**
 * Tick bands from Rithmic PriceIncr rows [firstPrice, firstOperator, lastPrice, lastOperator, increment, precision]
 * (INC lines). Bands are half-open [from, to): a price on a boundary belongs to the band above it. Open ends are null.
 * Rows that are unusable (no positive increment) are dropped; an empty result means "use the single product tick".
 */
export function tickBandsFromIncrements(rows) {
  const bands = [];
  for (const r of rows || []) {
    if (!Array.isArray(r) || !(Number(r[4]) > 0)) continue;
    const from = Number.isFinite(r[0]) && Math.abs(r[0]) < 1e15 ? exact(r[0]) : null, to = Number.isFinite(r[2]) && Math.abs(r[2]) < 1e15 ? exact(r[2]) : null;
    bands.push({ from: from && compare(from, exact('-1e15')) > 0 ? from : null, to, tick: exact(r[4]), precision: Number.isInteger(r[5]) ? r[5] : null, fromOp: r[1] ?? null, toOp: r[3] ?? null });
  }
  bands.sort((a, b) => (a.from == null ? -1 : b.from == null ? 1 : compare(a.from, b.from)));
  // A one-band table with no bounds is just the tick.
  return bands;
}
const bandCache = new WeakMap();
/** The tick table of an instrument: explicit bands, else its own bands (inst.tickBands, or inst.increments rows), else one open band with its tick. */
export function tickTable(inst, bands = null) {
  if (bands?.length) return bands;
  const t = inst?.tickBands?.length ? inst.tickBands : null; if (t) return t;
  // A variable-tick instrument from the hub carries its INC rows (server Market.setIncrements / priceGrid): bands from them.
  if (Array.isArray(inst?.increments) && inst.increments.length) { let b = bandCache.get(inst.increments); if (!b) bandCache.set(inst.increments, b = tickBandsFromIncrements(inst.increments)); if (b.length) return b; }
  return [{ from: null, to: null, tick: exact(inst?.tickSize ?? inst?.tick ?? 0.01), precision: null }];
}
const inBand = (b, p) => (b.from == null || compare(p, b.from) >= 0) && (b.to == null || compare(p, b.to) < 0);
const inBandBelow = (b, p) => (b.from == null || compare(p, b.from) > 0) && (b.to == null || compare(p, b.to) <= 0);
/** Tick that applies to moves up from `price` (the band containing it). */
export function tickUp(bands, price) { const p = exact(price), b = bands.find(x => inBand(x, p)); return b ? b.tick : null; }
/** Tick that applies to moves down from `price` (the band just below it; equal to tickUp except on a boundary). */
export function tickDown(bands, price) { const p = exact(price), b = bands.find(x => inBandBelow(x, p)); return b ? b.tick : null; }
/** Is the price on its band's grid (measured from the band's start, or from 0 for an open band)? */
export function onGrid(bands, price) {
  const p = exact(price), b = bands.find(x => inBand(x, p)); if (!b) return false;
  return isInt(div(sub(p, b.from || rational(0n)), b.tick));
}
/**
 * Price `n` ticks away from `price` across tick bands, exactly. Crossing into a band uses that band's tick from the
 * boundary. Refuses off-grid starting prices (no rounding).
 */
export function stepTicks(bands, price, n) {
  let p = exact(price); if (!onGrid(bands, p)) throw Error('Off-grid price ' + exactText(p) + ': not rounded');
  for (let k = 0; k < Math.abs(n); k++) {
    if (n > 0) { const b = bands.find(x => inBand(x, p)); if (!b) throw Error('No tick band above ' + exactText(p)); p = add(p, b.tick); }
    else { const b = bands.find(x => inBandBelow(x, p)); if (!b) throw Error('No tick band below ' + exactText(p)); p = sub(p, b.tick); }
  }
  return p;
}
/** Signed number of ticks from a to b across bands (exact). Both prices must be on the grid. */
export function ticksBetween(bands, a, b) {
  let lo = exact(a), hi = exact(b), sign = 1; if (compare(lo, hi) > 0) { [lo, hi] = [hi, lo]; sign = -1; }
  if (!onGrid(bands, lo) || !onGrid(bands, hi)) throw Error('Off-grid price: ticks are not counted by rounding');
  let n = 0n, p = lo;
  for (const band of bands) {
    if (band.to != null && compare(band.to, p) <= 0) continue;
    const end = band.to == null || compare(band.to, hi) > 0 ? hi : band.to;
    if (compare(end, p) <= 0) break;
    const q = div(sub(end, p), band.tick); if (!isInt(q)) throw Error('Band boundary is off the grid'); n += q.n; p = end;
    if (compare(p, hi) >= 0) break;
  }
  return Number(n) * sign;
}

/**
 * Band ticks between two prices given as indices of the instrument's engine grid (price = index × inst.tickSize, the gcd
 * of its tick bands; F17.02 / F01): what charts, footprint and DOM show as "ticks". One band (the usual case): b − a. With
 * variable ticks the exact count across the bands (ticksBetween); an index that is not a tradable price of its band (on
 * the grid but between that band's ticks) gives null — the count is never rounded.
 */
export function bandTickCount(inst, a, b) {
  const bands = tickTable(inst);
  if (bands.length === 1 && bands[0].from == null && bands[0].to == null) return b - a;
  const g = exact(inst?.tickSize ?? 0.01), pa = multiply(rational(BigInt(a), 1n), g), pb = multiply(rational(BigInt(b), 1n), g);
  try { return ticksBetween(bands, pa, pb); } catch { return null; }
}
/** Whether a grid index is a tradable price of its tick band (single band: always). */
export function onBandGrid(inst, k) {
  const bands = tickTable(inst); if (bands.length === 1 && bands[0].from == null && bands[0].to == null) return true;
  return onGrid(bands, multiply(rational(BigInt(k), 1n), exact(inst?.tickSize ?? 0.01)));
}
/** Currency value of one tick (exact): tick × point value. ZN: 1/64 × 1,000 = 15.625. */
export function tickValue(inst, price = null, bands = null) {
  const t = price == null ? tickTable(inst, bands)[0].tick : tickUp(tickTable(inst, bands), price);
  return t == null ? null : multiply(t, exact(inst.pointValue));
}
/** Exact notional: price × point value × quantity (contracts), or price × shares for stocks (point value 1). */
export function notional(inst, price, quantity) { return multiply(multiply(exact(price), exact(inst.pointValue ?? 1)), exact(quantity)); }

// ---- quantity, currency and display (F01) --------------------------------------------------------------------------
/** Quantity unit and lot of an instrument: contracts for futures/options, shares (round lot 100) for stocks/ETFs. */
export function quantityUnit(inst) {
  const t = String(inst?.type || '');
  if (inst?.exchange === 'FX' || /forex/i.test(t)) return { unit: 'none', lot: null, note: 'Schwab gives a currency pair no volume' };
  if (inst?.putCall || /option/i.test(t)) return { unit: 'contracts', lot: 1, note: 'option contracts; deliverable per contract policy' };
  if (inst?.exchange === 'US' || /stock|etf|equity/i.test(t)) return /index/i.test(t) ? { unit: 'none', lot: null, note: 'an index has no tradable quantity' } : { unit: 'shares', lot: 1, roundLot: 100, note: 'volume in shares' };
  if (/index/i.test(t)) return { unit: 'none', lot: null, note: 'an index has no tradable quantity' };
  return { unit: 'contracts', lot: 1, note: 'volume in contracts' };
}
const CURRENCY_SIGN = { USD: '$', EUR: '€', GBP: '£', JPY: '¥', CHF: 'CHF ', CAD: 'C$', AUD: 'A$' };
/** Money with its currency, exact: at least 2 decimals, more only when the value needs them (never rounded). */
export function formatMoney(value, currency = 'USD') {
  const s = exactText(exact(value)), neg = s.startsWith('-'), [w, f = ''] = (neg ? s.slice(1) : s).split('.');
  const frac = f.length >= 2 ? f : f.padEnd(2, '0'), grouped = w.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '−' : '') + (CURRENCY_SIGN[currency] ?? (currency + ' ')) + grouped + '.' + frac;
}

/**
 * Fractional price text (F01), exact. Treasuries: points'32nds with the fraction of a 32nd ("112'16.5" tick style,
 * "112'165" CME compact style); grains: cents'eighths ("445'2" = 445.25). Negative values keep their sign on the whole
 * value (−0'16 is −16/32). Off-grid values are refused rather than rounded.
 */
const CME_EIGHTHS = { 0: '0', 125: '1', 250: '2', 375: '3', 500: '5', 625: '6', 750: '7', 875: '8' };
export function formatFraction(price, style = 'treasury', { compact = false } = {}) {
  const p = exact(price), neg = p.n < 0n, a = neg ? rational(-p.n, p.d) : p;
  const whole = a.n / a.d, rest = rational(a.n - whole * a.d, a.d), sign = neg ? '-' : '';
  if (style === 'eighths') { const e = multiply(rest, rational(8n)); if (!isInt(e)) throw Error('Not on an eighth: ' + exactText(p)); return sign + whole + "'" + e.n; }
  const t32 = multiply(rest, rational(32n)), units = t32.n / t32.d, part = rational(t32.n - units * t32.d, t32.d);
  const thousandths = multiply(part, rational(1000n)); if (!isInt(thousandths)) throw Error('Finer than 1/256: ' + exactText(p));
  const th = Number(thousandths.n);
  if (compact) { const digit = CME_EIGHTHS[th]; if (digit == null) throw Error('Not on an eighth of a 32nd'); return sign + whole + "'" + String(units).padStart(2, '0') + digit; }
  return sign + whole + "'" + String(units).padStart(2, '0') + (th ? '.' + String(th).padStart(3, '0').replace(/0+$/, '') : '');
}
/**
 * Parse a typed price for an instrument (F01) to an exact value: decimals, treasury 32nds ("112'16.5", "112'165",
 * "112-16+" = 16.5), grain eighths ("445'2"). Returns { value, text, onGrid } or throws. Never rounds.
 */
export function parsePrice(text, inst, bands = null) {
  const s = String(text ?? '').trim().replace(/−/g, '-'); let v;
  const m = /^(-?)(\d+)['\-](\d{1,2})(?:\.(\d{1,3})|(\d)|(\+))?$/.exec(s), style = SERIES[inst?.root]?.fraction || (inst?.display === 'treasury' ? 'treasury' : null);
  if (m && style === 'eighths' && m[3].length === 1 && m[4] == null && m[5] == null && !m[6]) v = add(rational(BigInt(m[2])), rational(BigInt(m[3]), 8n));
  else if (m && style === 'treasury') {
    const units = BigInt(m[3]); if (units >= 32n) throw Error('32nds must be below 32');
    let frac = rational(0n);
    if (m[4] != null) frac = decimal('0.' + m[4]);
    else if (m[5] != null) { const k = Object.entries(CME_EIGHTHS).find(([, d]) => d === m[5]); if (!k) throw Error('Unknown compact fraction digit ' + m[5]); frac = rational(BigInt(k[0]), 1000n); }
    else if (m[6]) frac = rational(1n, 2n);
    v = add(rational(BigInt(m[2])), div(add(rational(units), frac), rational(32n)));
  } else if (m) throw Error('Fractional price for an instrument quoted in decimals');
  else v = decimal(s);
  if (m && m[1] === '-') v = rational(-v.n, v.d);
  return { value: v, text: exactText(v), onGrid: onGrid(tickTable(inst, bands), v) };
}
/** Display an exact price in the instrument's own notation (treasury 32nds, else plain decimals at the tick's precision). */
export function formatExact(price, inst, bands = null) {
  const p = exact(price);
  if (inst?.display === 'treasury') return formatFraction(p, 'treasury');
  const table = tickTable(inst, bands), t = tickUp(table, p) || table[0].tick, need = exactText(t).split('.')[1]?.length || 0;
  const s = exactText(p), [w, f = ''] = s.split('.');
  return f.length >= need ? s : w + (need ? '.' + f.padEnd(need, '0') : '');
}

/**
 * Full reference record of a desk instrument (F17.02): built-in table merged with live reference fields, each with its
 * basis. `inst` is the desk instrument (makeInstrument), `bands` optional PriceIncr bands.
 */
/** @param {any} inst @param {{ bands?: any[]|null, today?: Date }} [opts] @returns {any} */
export function instrumentSpec(inst, { bands = null, today = new Date() } = {}) {
  const table = tickTable(inst, bands), series = SERIES[inst.root], q = quantityUnit(inst);
  const info = inst.exchange === 'US' ? null : contractInfo(inst.symbol, { exchange: inst.exchange, ref: inst.expiration ? { expiration: inst.expiration } : null, today });
  const tv = tickValue(inst, null, bands);
  return {
    key: inst.key, symbol: inst.symbol, exchange: inst.exchange, root: inst.root, description: inst.description, type: inst.type, group: inst.group,
    currency: inst.currency, pointValue: inst.pointValue, priceUnit: series?.priceUnit || (inst.exchange === 'US' ? inst.currency + ' per share' : inst.exchange === 'FX' ? inst.currency + ' per ' + String(inst.symbol).split('/')[0] : null),
    tickTable: table.map(b => ({ from: b.from ? exactText(b.from) : null, to: b.to ? exactText(b.to) : null, tick: exactText(b.tick) })),
    variableTick: table.length > 1, tickValue: tv ? exactText(tv) : null, tickValueText: tv ? formatMoney(tv, inst.currency) + (table.length > 1 ? ' (first band)' : '') : null,
    display: inst.display, fraction: series?.fraction || null, quantity: q,
    contract: info, basis: inst.source === 'builtin' ? 'built-in table (not source-verified)' : inst.source === 'default' ? (inst.exchange === 'FX' ? 'TradeDesk\'s rule for a currency pair: half of Schwab\'s quoted step, Schwab gives no usable tick' : 'no reference data yet: defaults (tick 0.01, point value 1) — not market truth') : 'reference data (' + inst.source + ')',
  };
}
