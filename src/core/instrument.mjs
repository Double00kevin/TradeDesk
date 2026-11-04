// Instrument identity, price grid and display formatting shared by the desk server
// and the browser. Live reference data (Rithmic RefData + PriceIncr) always wins over
// the built-in product table, which only covers the gap until reference data arrives
// and powers the offline simulator.

/** Futures month codes. */
export const MONTHS = 'FGHJKMNQUVXZ';

/**
 * Built-in product table: tick size, point value (currency per 1.0 price), display.
 * Exchange codes follow Rithmic symbology.
 */
export const PRODUCTS = {
  ES: { exchange: 'CME', name: 'E-mini S&P 500', tick: 0.25, pointValue: 50, currency: 'USD', group: 'Equity index' },
  MES: { exchange: 'CME', name: 'Micro E-mini S&P 500', tick: 0.25, pointValue: 5, currency: 'USD', group: 'Equity index' },
  NQ: { exchange: 'CME', name: 'E-mini Nasdaq-100', tick: 0.25, pointValue: 20, currency: 'USD', group: 'Equity index' },
  MNQ: { exchange: 'CME', name: 'Micro E-mini Nasdaq-100', tick: 0.25, pointValue: 2, currency: 'USD', group: 'Equity index' },
  RTY: { exchange: 'CME', name: 'E-mini Russell 2000', tick: 0.1, pointValue: 50, currency: 'USD', group: 'Equity index' },
  M2K: { exchange: 'CME', name: 'Micro E-mini Russell 2000', tick: 0.1, pointValue: 5, currency: 'USD', group: 'Equity index' },
  YM: { exchange: 'CBOT', name: 'E-mini Dow', tick: 1, pointValue: 5, currency: 'USD', group: 'Equity index' },
  MYM: { exchange: 'CBOT', name: 'Micro E-mini Dow', tick: 1, pointValue: 0.5, currency: 'USD', group: 'Equity index' },
  CL: { exchange: 'NYMEX', name: 'Crude Oil', tick: 0.01, pointValue: 1000, currency: 'USD', group: 'Energy' },
  MCL: { exchange: 'NYMEX', name: 'Micro Crude Oil', tick: 0.01, pointValue: 100, currency: 'USD', group: 'Energy' },
  NG: { exchange: 'NYMEX', name: 'Natural Gas', tick: 0.001, pointValue: 10000, currency: 'USD', group: 'Energy' },
  RB: { exchange: 'NYMEX', name: 'RBOB Gasoline', tick: 0.0001, pointValue: 42000, currency: 'USD', group: 'Energy' },
  HO: { exchange: 'NYMEX', name: 'Heating Oil', tick: 0.0001, pointValue: 42000, currency: 'USD', group: 'Energy' },
  GC: { exchange: 'COMEX', name: 'Gold', tick: 0.1, pointValue: 100, currency: 'USD', group: 'Metals' },
  MGC: { exchange: 'COMEX', name: 'Micro Gold', tick: 0.1, pointValue: 10, currency: 'USD', group: 'Metals' },
  SI: { exchange: 'COMEX', name: 'Silver', tick: 0.005, pointValue: 5000, currency: 'USD', group: 'Metals' },
  HG: { exchange: 'COMEX', name: 'Copper', tick: 0.0005, pointValue: 25000, currency: 'USD', group: 'Metals' },
  ZT: { exchange: 'CBOT', name: '2-Year T-Note', tick: 1 / 256, pointValue: 2000, currency: 'USD', group: 'Rates', display: 'treasury' },
  ZF: { exchange: 'CBOT', name: '5-Year T-Note', tick: 1 / 128, pointValue: 1000, currency: 'USD', group: 'Rates', display: 'treasury' },
  ZN: { exchange: 'CBOT', name: '10-Year T-Note', tick: 1 / 64, pointValue: 1000, currency: 'USD', group: 'Rates', display: 'treasury' },
  ZB: { exchange: 'CBOT', name: 'U.S. Treasury Bond', tick: 1 / 32, pointValue: 1000, currency: 'USD', group: 'Rates', display: 'treasury' },
  UB: { exchange: 'CBOT', name: 'Ultra U.S. Treasury Bond', tick: 1 / 32, pointValue: 1000, currency: 'USD', group: 'Rates', display: 'treasury' },
  ZC: { exchange: 'CBOT', name: 'Corn', tick: 0.25, pointValue: 50, currency: 'USD', group: 'Grains' },
  ZS: { exchange: 'CBOT', name: 'Soybeans', tick: 0.25, pointValue: 50, currency: 'USD', group: 'Grains' },
  ZW: { exchange: 'CBOT', name: 'Wheat', tick: 0.25, pointValue: 50, currency: 'USD', group: 'Grains' },
  '6E': { exchange: 'CME', name: 'Euro FX', tick: 0.00005, pointValue: 125000, currency: 'USD', group: 'FX' },
  '6J': { exchange: 'CME', name: 'Japanese Yen', tick: 0.0000005, pointValue: 12500000, currency: 'USD', group: 'FX' },
  '6B': { exchange: 'CME', name: 'British Pound', tick: 0.0001, pointValue: 62500, currency: 'USD', group: 'FX' },
  '6A': { exchange: 'CME', name: 'Australian Dollar', tick: 0.00005, pointValue: 100000, currency: 'USD', group: 'FX' },
  '6C': { exchange: 'CME', name: 'Canadian Dollar', tick: 0.00005, pointValue: 100000, currency: 'USD', group: 'FX' },
  BTC: { exchange: 'CME', name: 'Bitcoin', tick: 5, pointValue: 5, currency: 'USD', group: 'Crypto' },
  MBT: { exchange: 'CME', name: 'Micro Bitcoin', tick: 5, pointValue: 0.1, currency: 'USD', group: 'Crypto' },
  FDAX: { exchange: 'EUREX', name: 'DAX', tick: 0.5, pointValue: 25, currency: 'EUR', group: 'Equity index' },
  FESX: { exchange: 'EUREX', name: 'Euro Stoxx 50', tick: 1, pointValue: 10, currency: 'EUR', group: 'Equity index' },
  FGBL: { exchange: 'EUREX', name: 'Euro-Bund', tick: 0.01, pointValue: 1000, currency: 'EUR', group: 'Rates' },
};

/**
 * The price grid of a currency pair (exchange FX). Schwab's tick is not usable (0 for USD/HKD, 0 in every REST quote), and its "last" is the midpoint of bid and
 * ask, half a step off their grid: EUR/USD 1.125755, USD/JPY 158.4285 (November 4, 2026). So a fixed rule, the same after a restart and in a replay: half of
 * Schwab's quoted step, which holds every live price exactly. Quotes have five decimals, or three where a unit of the quote currency is small, so 0.000005 or
 * 0.0005. Finer than that a normal spread would be 100 steps wide: more than a DOM ladder shows, and more than manual chart scaling allows for.
 */
const SMALL_UNIT_QUOTES = ['JPY', 'HUF', 'KRW', 'IDR', 'VND', 'CLP', 'COP', 'ISK'];
const pairTick = symbol => (SMALL_UNIT_QUOTES.includes(String(symbol).split('/')[1]) ? 0.0005 : 0.000005);

/** Count of decimal places needed to show a tick size exactly (up to 10). */
export function decimalsFor(tick) {
  for (let d = 0; d <= 10; d++) {
    const scaled = tick * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9 * Math.max(1, scaled)) return d;
  }
  return 10;
}

/** Split "ESZ6" / "ESZ26" / "6EH7" into { root, month, year }. */
export function parseFutureSymbol(symbol) {
  const m = /^([A-Z0-9]{1,6}?)([FGHJKMNQUVXZ])(\d{1,2})$/.exec(symbol);
  if (!m) return null;
  return { root: m[1], month: m[2], year: m[3] };
}

export function instrumentKey(exchange, symbol) { return exchange + ':' + symbol; }
export function splitKey(key) { const i = key.indexOf(':'); return { exchange: key.slice(0, i), symbol: key.slice(i + 1) }; }

/**
 * Build an instrument spec. `ref` is optional live reference data:
 * { description, product, type, expiration, currency, pointValue, tick, increments, underlying, putCall, strike }
 */
export function makeInstrument(exchange, symbol, ref = {}) {
  const parsed = parseFutureSymbol(symbol);
  const root = ref.product || parsed?.root || symbol;
  const product = PRODUCTS[root] || {}, pair = exchange === 'FX';
  const tick = Number.isFinite(ref.tick) && ref.tick > 0 ? ref.tick : pair ? pairTick(symbol) : product.tick || 0.01;
  return {
    key: instrumentKey(exchange, symbol), exchange, symbol, root,
    description: ref.description || (product.name ? product.name + (parsed ? ' ' + parsed.month + parsed.year : '') : symbol),
    type: ref.type || (exchange === 'US' ? 'Stock' : pair ? 'Forex' : parsed ? 'Future' : 'Unknown'),
    expiration: ref.expiration || null,
    currency: ref.currency || product.currency || (pair && String(symbol).split('/')[1]) || 'USD',
    pointValue: Number.isFinite(ref.pointValue) && ref.pointValue > 0 ? ref.pointValue : product.pointValue || 1,
    tickSize: tick,
    priceDecimals: decimalsFor(tick),
    display: product.display || 'decimal',
    group: product.group || ref.type || (pair ? 'Forex' : 'Other'),
    underlying: ref.underlying || null, putCall: ref.putCall || null, strike: ref.strike ?? null,
    source: ref.source || (PRODUCTS[root] ? 'builtin' : 'default'),
  };
}

/** Price → integer tick index on the instrument grid. Exact for on-grid prices. */
export function toTick(inst, price) { return Math.round(price / inst.tickSize); }
/** Tick index → price as a number. */
export function toPrice(inst, tick) { return tick * inst.tickSize; }

/** Format a tick index for display. Treasuries use 32nds notation (e.g. 112'16.5); a negative value keeps its sign on the whole (−16/32 is -0'16). */
export function formatTick(inst, tick) {
  const price = tick * inst.tickSize;
  if (inst.display === 'treasury') {
    if (price < 0) return '-' + formatTick(inst, -tick);
    const whole = Math.floor(price + 1e-12);
    const thirtySeconds = (price - whole) * 32;
    const thirty = Math.floor(thirtySeconds + 1e-9);
    const frac = thirtySeconds - thirty;
    const fracText = frac < 1e-9 ? '' : '.' + String(Math.round(frac * 1000)).padStart(3, '0').replace(/0+$/, '');
    return whole + "'" + String(thirty).padStart(2, '0') + fracText;
  }
  return price.toFixed(inst.priceDecimals);
}

/** Compact volume formatting: 1234 → 1.23K. */
export function formatVolume(v) {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M';
  if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}

/** Pick the active contract from search results: highest recent volume wins, else nearest unexpired. */
export function pickFrontMonth(contracts, today = new Date()) {
  const ymd = Number(today.toISOString().slice(0, 10).replace(/-/g, ''));
  const live = contracts.filter(c => !c.expiration || Number(String(c.expiration).slice(0, 8)) >= ymd);
  const withVolume = live.filter(c => Number.isFinite(c.volume) && c.volume > 0);
  if (withVolume.length) return withVolume.sort((a, b) => b.volume - a.volume)[0];
  return live.sort((a, b) => Number(String(a.expiration).slice(0, 8)) - Number(String(b.expiration).slice(0, 8)))[0] || null;
}

// ---- band ticks on the engine grid (hub2 item 7, F17.02) -------------------------------------------------------------
// A variable-tick instrument's engine index is one exact grid (the gcd of its increments; server priceGrid). Distances a user
// gives in ticks ("±400 ticks of heat", "10 ticks from the best") mean BAND ticks: the tick that applies where the price is.
// gridBands converts the INC rows ([firstPrice, firstOp, lastPrice, lastOp, increment, precision]) to grid-index bands
// { lo, hi, step } (lo inclusive, hi exclusive; null = open); bandOffset steps n band ticks from a grid index. A fixed-tick
// instrument (no increments) has no bands: every helper is the identity on index ± n, so its results never change.
const gridBandCache = new WeakMap();
/** Grid-index bands of an instrument with INC bands, or null (fixed tick). */
export function gridBands(inst) {
  const rows = inst && Array.isArray(inst.increments) && inst.increments.length ? inst.increments : null;
  if (!rows || !(inst.tickSize > 0)) return null;
  let b = gridBandCache.get(rows); if (b !== undefined) return b;
  const g = inst.tickSize, idx = p => p == null ? null : Math.round(Number(p) / g);
  b = rows.map(r => ({ lo: idx(r[0]), hi: idx(r[2]), step: Math.max(1, Math.round(Number(r[4]) / g)) })).sort((x, y) => (x.lo ?? -Infinity) - (y.lo ?? -Infinity));
  if (b.every(x => x.step === 1)) b = null; // every band on the grid's own tick: the identity
  gridBandCache.set(rows, b); return b;
}
/** The grid index `n` band ticks from `index` (n may be negative). bands null → index + n. */
export function bandOffset(bands, index, n) {
  if (!bands || !n) return index + n;
  let i = index, left = Math.abs(n);
  const up = n > 0;
  for (let guard = 0; left > 0 && guard < 64; guard++) {
    const b = up ? bands.find(x => (x.lo == null || i >= x.lo) && (x.hi == null || i < x.hi)) : bands.find(x => (x.lo == null || i > x.lo) && (x.hi == null || i <= x.hi));
    if (!b) return i + (up ? left : -left); // outside every band: one grid unit per tick
    const edge = up ? b.hi : b.lo, room = edge == null ? Infinity : Math.ceil(Math.abs(edge - i) / b.step);
    const take = Math.min(left, Math.max(1, room));
    i += (up ? 1 : -1) * take * b.step; left -= take;
  }
  return i;
}
/** Band ticks between grid indices a and b (signed; b − a when fixed tick). */
export function bandTicks(bands, a, b) {
  if (!bands || a === b) return b - a;
  const up = b > a; let i = a, n = 0;
  for (let guard = 0; guard < 64 && (up ? i < b : i > b); guard++) {
    const x = up ? bands.find(y => (y.lo == null || i >= y.lo) && (y.hi == null || i < y.hi)) : bands.find(y => (y.lo == null || i > y.lo) && (y.hi == null || i <= y.hi));
    if (!x) return n + (b - i); // outside every band: one grid unit per tick
    const edge = up ? (x.hi == null ? b : Math.min(x.hi, b)) : (x.lo == null ? b : Math.max(x.lo, b));
    const k = Math.ceil(Math.abs(edge - i) / x.step); n += up ? k : -k; i += (up ? 1 : -1) * k * x.step;
  }
  return n;
}
