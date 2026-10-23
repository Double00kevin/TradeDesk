// Study library shared by charts and Pattern Builder (rules, backtests, server alerts): the
// conventional study inventory (PROJECT "Conventional studies") as pure, causal functions.
// Version STUDYLIB_VERSION; definitions, references and known differences: docs/STUDIES.md.
//
// Conventions (every study):
//  - Prices are in ticks (bars' units). Percent/ratio outputs are unit-free. A study that needs
//    real prices (icycle) converts with ctx.tickSize.
//  - Causal: the value at bar i uses bars ≤ i only (tests/desk-studylib.test.mjs checks every
//    study on every prefix). A display shift (Ichimoku lagging line) is drawing only.
//  - Unknown is null, never 0. A null input ends a running calculation: window studies are null
//    while a null is in the window; recursive smoothing restarts after it.
//  - Warm-up: values are null until enough inputs exist (documented per study).

export const STUDYLIB_VERSION = 4; // 2: tape-input VWAP configurations (vwapx); 3: step 5 variants (docs/STUDIES.md#variants) and context studies (#context-studies); 4: Zig Zag ATR reversal, two-line Inverse Cyber Cycle (step 11b)
import { vwapConfig, anchorToUs, parseAnchor } from './vwap.mjs';
import { tradingDate, sessionFor, localToUtc, rthWindow } from './session.mjs';
import { FLAG } from './tape.mjs';
import { auctionExclusion } from './auctions.mjs';
// TradeDesk's own-definition studies (step 11b; docs/STUDIES.md#own-studies): their own registry, resolved by computeStudy too.
import { OWN_STUDIES, OWN_FLOW_STUDIES } from './ownstudies.mjs';
// Register studies whose controls remained (feat/residuals-platform2; docs/DEFINITIONS.md#residuals-platform2): a third own registry.
import { REGISTER_STUDIES } from './registerstudies.mjs';
import { RUNTIME_STUDIES } from './runtime-studies.mjs'; // study modules installed at runtime (docs/TOOLS.md#studies)
import { DPOC_STUDY } from './dpoc.mjs';
/** Rule-only studies (no chart type of their own; DEFINITIONS B4): the chart's Dynamic POC as a rule / alert output. */
export const RULE_STUDIES = { dpoc: DPOC_STUDY };

// ---- primitives (null-tolerant) -----------------------------------------------------------------

const nulls = n => new Array(n).fill(null);
/** Simple moving average: null while the window holds a null or fewer than n values. */
export function smaN(x, n) {
  const out = nulls(x.length); let sum = 0, run = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { sum = 0; run = 0; continue; }
    sum += x[i]; run++; if (run > n) { sum -= x[i - n]; run = n; }
    if (run === n) out[i] = sum / n;
  }
  return out;
}
/** Linearly weighted moving average (weights 1…n, newest heaviest). */
export function wmaN(x, n) {
  const out = nulls(x.length), d = n * (n + 1) / 2; let run = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { run = 0; continue; }
    if (++run >= n) { let s = 0; for (let k = 0; k < n; k++) s += x[i - k] * (n - k); out[i] = s / d; }
  }
  return out;
}
/**
 * Exponential moving average, k = 2/(n+1), seeded with the first value of a run (after a null it
 * starts again) and reported from the n-th value of the run on. `raw` returns every value from the seed.
 */
export function emaN(x, n, raw = false) {
  const out = nulls(x.length), k = 2 / (n + 1); let prev = null, run = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { prev = null; run = 0; continue; }
    prev = prev === null ? x[i] : x[i] * k + prev * (1 - k); run++;
    if (raw || run >= n) out[i] = prev;
  }
  return out;
}
/** Wilder's smoothing (RMA / SMMA): seeded with the SMA of the first n values, then (prev·(n−1) + x)/n. */
export function rmaN(x, n) {
  const out = nulls(x.length); let prev = null, run = 0, sum = 0;
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { prev = null; run = 0; sum = 0; continue; }
    run++;
    if (prev === null) { sum += x[i]; if (run === n) prev = sum / n; else continue; }
    else prev = (prev * (n - 1) + x[i]) / n;
    out[i] = prev;
  }
  return out;
}
const windowed = (x, n, fn) => { const out = nulls(x.length); let run = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { run = 0; continue; } if (++run >= n) out[i] = fn(i - n + 1, i); } return out; };
/** Standard deviation over n values: population (÷n) or sample (÷(n−1)). */
export function stdevN(x, n, sample = false) {
  return windowed(x, n, (a, b) => { let m = 0; for (let k = a; k <= b; k++) m += x[k]; m /= n; let s = 0; for (let k = a; k <= b; k++) s += (x[k] - m) ** 2; return n - (sample ? 1 : 0) > 0 ? Math.sqrt(s / (n - (sample ? 1 : 0))) : null; });
}
export const highestN = (x, n) => windowed(x, n, (a, b) => { let m = -Infinity; for (let k = a; k <= b; k++) if (x[k] > m) m = x[k]; return m; });
export const lowestN = (x, n) => windowed(x, n, (a, b) => { let m = Infinity; for (let k = a; k <= b; k++) if (x[k] < m) m = x[k]; return m; });
const zip = (a, b, f) => a.map((v, i) => v == null || b[i] == null ? null : f(v, b[i], i));
const lagged = (x, n) => x.map((v, i) => i >= n && v != null && x[i - n] != null ? [v, x[i - n]] : null);
/** True range: max(high − low, |high − prior close|, |low − prior close|); the first bar uses high − low. */
export function trueRange(bars) { return bars.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))); }
/** Least-squares line over the last n values: [endpoint value, slope per bar, residual population standard deviation]. */
function linreg(x, n) {
  const sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6, den = n * sxx - sx * sx;
  return windowed(x, n, (a, b) => {
    let sy = 0, sxy = 0; for (let k = 0; k < n; k++) { sy += x[a + k]; sxy += k * x[a + k]; }
    const slope = den ? (n * sxy - sx * sy) / den : 0, icpt = (sy - slope * sx) / n;
    let r = 0, m = 0; for (let k = 0; k < n; k++) { const e = x[a + k] - (icpt + slope * k); r += e * e; if (Math.abs(e) > m) m = Math.abs(e); }
    return [icpt + slope * (n - 1), slope, Math.sqrt(r / n), m];
  });
}
/**
 * Calendar grouping of bars (docs/STUDIES.md#variants): 'session' — the session key; 'week' — the trading date's week
 * (Monday to Sunday, so a Sunday-evening open belongs to the Monday it trades for); 'month' — its calendar month. The
 * trading date is computed once per session (at the session's first bar), so it costs one time-zone conversion per session.
 */
function groupKeys(bars, sessionOf, period = 'session', exchange = 'CME') {
  if (period === 'session') return bars.map(b => sessionOf(b.start));
  const out = []; let prevS, key = null;
  for (const b of bars) {
    const s = sessionOf(b.start);
    if (s !== prevS || key === null) {
      prevS = s; const [y, m, d] = tradingDate(exchange || 'CME', b.start / 1000).split('-').map(Number); key = period === 'month' ? y * 12 + m - 1 : Math.floor((Date.UTC(y, m - 1, d) / 864e5 - 4) / 7);
      // The loaded data's first week / month is complete only when it starts on that period's first trading date by the session
      // table (a Monday; the month's first weekday) — otherwise it may be partial and is never used as a prior period.
      if (out.firstComplete === undefined) { const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(), firstWeekday = d === 1 ? dow >= 1 && dow <= 5 : d <= 3 && dow === 1; out.firstComplete = period === 'week' ? dow === 1 : firstWeekday; }
    }
    out.push(key);
  }
  return out;
}
/** Session completed values: for each bar, the [high, low, close, open] of the previous completed session (null before one exists). */
function priorSessions(bars, sessionOf, count = 1, keys = null) {
  const out = [], done = []; let cur, hi = null, lo = null, close = null, open = null, groups = 0;
  bars.forEach((b, i) => {
    const s = keys ? keys[i] : sessionOf(b.start);
    if (i === 0 || s !== cur) { if (i > 0 && close !== null && (groups > 1 || keys?.firstComplete !== false)) done.push([hi, lo, close, open]); cur = s; hi = lo = close = open = null; groups++; }
    if (b.trades !== 0) { if (open === null) open = b.open; hi = hi === null ? b.high : Math.max(hi, b.high); lo = lo === null ? b.low : Math.min(lo, b.low); close = b.close; }
    out.push({ prior: done.slice(-count), session: { high: hi, low: lo, open } });
  });
  return out;
}

// ---- library ------------------------------------------------------------------------------------

/**
 * Study definitions: id → {
 *   label, place: 'overlay' (price scale) | 'pane' (own scale), input: 'series' (one value series,
 *   default close) | 'bars', outputs: [[key, label]], params: { name: [min, max, default, 'int'?] |
 *   { options: [...], default } }, levels?: reference lines for panes, compute(ctx) → { key: values },
 *   warmup(p) → bars before the first possible value }.
 * ctx = { x (series input), bars, p (params with defaults), sessionOf(startUs), tickSize }.
 */
const MA_TYPES = ['sma', 'ema', 'wma', 'smma', 'dema', 'tema', 'hma', 'vwma'];
function movingAverage(x, n, type, bars) {
  switch (type) {
    case 'sma': return smaN(x, n);
    case 'ema': return emaN(x, n);
    case 'wma': return wmaN(x, n);
    case 'smma': return rmaN(x, n);
    case 'dema': { const e1 = emaN(x, n, true), e2 = emaN(e1, n, true), r = runLengths(x); return x.map((_, i) => e2[i] == null || r[i] < 2 * n - 1 ? null : 2 * e1[i] - e2[i]); }
    case 'tema': { const e1 = emaN(x, n, true), e2 = emaN(e1, n, true), e3 = emaN(e2, n, true), r = runLengths(x); return x.map((_, i) => e3[i] == null || r[i] < 3 * n - 2 ? null : 3 * e1[i] - 3 * e2[i] + e3[i]); }
    case 'hma': { const h = Math.max(1, Math.floor(n / 2)), s = Math.max(1, Math.floor(Math.sqrt(n))); return wmaN(zip(wmaN(x, h), wmaN(x, n), (a, b) => 2 * a - b), s); }
    case 'vwma': { const v = bars.map(b => b.volume), pv = zip(x, v, (a, b) => a * b), sp = smaN(pv, n), sv = smaN(v.map((q, i) => x[i] == null ? null : q), n); return zip(sp, sv, (a, b) => b > 0 ? a / b : null).map(y => Number.isNaN(y) ? null : y); }
  }
  throw Error('unknown moving average ' + type);
}
/** For each i, the length of the unbroken (non-null) run of x ending at i. */
function runLengths(x) { const out = new Array(x.length); let r = 0; for (let i = 0; i < x.length; i++) { r = x[i] == null ? 0 : r + 1; out[i] = r; } return out; }
const P = (min, max, def, int = false) => [min, max, def, int ? 'int' : undefined];
const O = (options, def) => ({ options, default: def });
/** Auction prints (F18.02; docs/SESSIONS.md#auction-prints): 'include' (default, results unchanged) or 'exclude' — prints TradeDesk's rule marks (no aggressor side within 1 s after a scheduled auction of the exchange calendar; the feed has no auction flag). */
const AUCTIONS = O(['include', 'exclude'], 'include');
const hl2 = bars => bars.map(b => (b.high + b.low) / 2);
/** Smoothing of a series by type: wilder / smma (seeded by the SMA), sma, ema (seeded by the first value), wma. */
function smoothN(x, n, type) { return type === 'sma' ? smaN(x, n) : type === 'ema' ? emaN(x, n) : type === 'wma' ? wmaN(x, n) : rmaN(x, n); }
const atrOf = (bars, n, type = 'wilder') => smoothN(trueRange(bars), n, type);
/** ATR (Wilder) of the bars (shared with the own-definition studies: Zig Zag ATR reversal). */
export function trueRangeAtr(bars, n) { return atrOf(bars, n); }
/** Zig Zag ATR reversal: mult × ATR(length) at the swing bar; Infinity (no confirmation) while the ATR warms up. */
function atrReversal(bars, mult, length) { const atr = atrOf(bars, length); return (_, at) => atr[at] == null ? Infinity : mult * atr[at]; }
function supertrend(bars, n, m, type = 'wilder') {
  const atr = atrOf(bars, n, type), value = nulls(bars.length), trend = nulls(bars.length);
  let pu = null, pl = null, pst = null;
  bars.forEach((b, i) => {
    if (atr[i] == null) return;
    const src = (b.high + b.low) / 2; let up = src + m * atr[i], lo = src - m * atr[i];
    const pc = i > 0 ? bars[i - 1].close : null;
    if (pl != null) lo = lo > pl || pc < pl ? lo : pl;
    if (pu != null) up = up < pu || pc > pu ? up : pu;
    let dir; // +1 up (line below price), −1 down (line above price)
    if (pst == null) dir = -1; else if (pst === pu) dir = b.close > up ? 1 : -1; else dir = b.close < lo ? -1 : 1;
    const st = dir === 1 ? lo : up; value[i] = st; trend[i] = dir; pu = up; pl = lo; pst = st;
  });
  return { value, trend };
}

export const STUDYLIB = {
  ma: { label: 'Moving average', place: 'overlay', input: 'series', outputs: [['ma', 'Average']],
    params: { length: P(1, 1000, 20, true), type: { options: MA_TYPES, default: 'sma' }, offset: P(0, 500, 0, true) },
    warmup: p => ({ dema: 2, tema: 3 }[p.type] ?? 1) * (p.length - 1) + (p.type === 'hma' ? Math.floor(Math.sqrt(p.length)) - 1 : 0) + (p.offset || 0),
    // offset k: the value at bar i is the average computed at bar i − k (shifted forward; uses bars ≤ i − k only).
    compute: ({ x, bars, p }) => { const m = movingAverage(x, p.length, p.type, bars); return { ma: p.offset ? m.map((_, i) => i >= p.offset ? m[i - p.offset] : null) : m }; } },
  t3: { label: 'Tillson T3', place: 'overlay', input: 'series', outputs: [['t3', 'T3']], params: { length: P(1, 200, 5, true), vfactor: P(0, 1, 0.7) },
    warmup: p => 6 * (p.length - 1),
    compute: ({ x, p }) => {
      const a = p.vfactor, e = [x]; for (let k = 1; k <= 6; k++) e.push(emaN(e[k - 1], p.length, true));
      const c1 = -(a ** 3), c2 = 3 * a * a + 3 * a ** 3, c3 = -6 * a * a - 3 * a - 3 * a ** 3, c4 = 1 + 3 * a + a ** 3 + 3 * a * a, r = runLengths(x);
      return { t3: x.map((_, i) => e[6][i] == null || r[i] < 6 * (p.length - 1) + 1 ? null : c1 * e[6][i] + c2 * e[5][i] + c3 * e[4][i] + c4 * e[3][i]) };
    } },
  stdev: { label: 'Standard deviation', place: 'pane', input: 'series', outputs: [['sd', 'Std dev']], params: { length: P(2, 1000, 20, true), sample: P(0, 1, 0, true) },
    warmup: p => p.length - 1, compute: ({ x, p }) => ({ sd: stdevN(x, p.length, p.sample === 1) }) },
  bollinger: { label: 'Bollinger Bands', place: 'overlay', input: 'series', outputs: [['mid', 'Middle'], ['upper', 'Upper'], ['lower', 'Lower']],
    params: { length: P(2, 1000, 20, true), mult: P(0.1, 10, 2), maType: O(['sma', 'ema', 'wma', 'smma'], 'sma'), sample: P(0, 1, 0, true) },
    warmup: p => p.length - 1,
    // Middle: the chosen average; σ: the standard deviation of the last n inputs about their own mean (population, or sample ÷ (n − 1)).
    compute: ({ x, p, bars }) => { const mid = movingAverage(x, p.length, p.maType, bars), sd = stdevN(x, p.length, p.sample === 1); return { mid, upper: zip(mid, sd, (m, s) => m + p.mult * s), lower: zip(mid, sd, (m, s) => m - p.mult * s) }; } },
  rsi: { label: 'RSI', place: 'pane', input: 'series', outputs: [['rsi', 'RSI']], params: { length: P(1, 500, 14, true), smoothing: O(['wilder', 'sma', 'ema'], 'wilder') }, levels: [30, 50, 70], warmup: p => p.length,
    compute: ({ x, p }) => {
      // Average gain / loss by Wilder's smoothing (default), a simple average (Cutler's RSI) or an EMA.
      const d = lagged(x, 1).map(v => v && v[0] - v[1]);
      const g = smoothN(d.map(v => v == null ? null : Math.max(0, v)), p.length, p.smoothing), l = smoothN(d.map(v => v == null ? null : Math.max(0, -v)), p.length, p.smoothing);
      return { rsi: zip(g, l, (a, b) => b === 0 ? (a === 0 ? 50 : 100) : 100 - 100 / (1 + a / b)) };
    } },
  macd: { label: 'MACD', place: 'pane', input: 'series', outputs: [['macd', 'MACD'], ['signal', 'Signal'], ['hist', 'Histogram']],
    params: { fast: P(1, 500, 12, true), slow: P(1, 500, 26, true), signal: P(1, 500, 9, true), oscType: O(['ema', 'sma'], 'ema'), signalType: O(['ema', 'sma'], 'ema') }, levels: [0],
    warmup: p => Math.max(p.fast, p.slow) - 1 + p.signal - 1,
    compute: ({ x, p }) => { const macd = zip(smoothN(x, p.fast, p.oscType), smoothN(x, p.slow, p.oscType), (a, b) => a - b), signal = smoothN(macd, p.signal, p.signalType); return { macd, signal, hist: zip(macd, signal, (a, b) => a - b) }; } },
  momentum: { label: 'Momentum', place: 'pane', input: 'series', outputs: [['mom', 'Momentum']], params: { length: P(1, 1000, 10, true) }, levels: [0], warmup: p => p.length,
    compute: ({ x, p }) => ({ mom: lagged(x, p.length).map(v => v && v[0] - v[1]) }) },
  roc: { label: 'Rate of change (%)', place: 'pane', input: 'series', outputs: [['roc', 'ROC %']], params: { length: P(1, 1000, 10, true) }, levels: [0], warmup: p => p.length,
    compute: ({ x, p }) => ({ roc: lagged(x, p.length).map(v => v && v[1] !== 0 ? (v[0] - v[1]) / v[1] * 100 : null) }) },
  kst: { label: 'KST (Know Sure Thing)', place: 'pane', input: 'series', outputs: [['kst', 'KST'], ['signal', 'Signal']], levels: [0],
    params: { roc1: P(1, 500, 10, true), roc2: P(1, 500, 15, true), roc3: P(1, 500, 20, true), roc4: P(1, 500, 30, true), sma1: P(1, 500, 10, true), sma2: P(1, 500, 10, true), sma3: P(1, 500, 10, true), sma4: P(1, 500, 15, true), signal: P(1, 500, 9, true) },
    warmup: p => Math.max(p.roc1 + p.sma1, p.roc2 + p.sma2, p.roc3 + p.sma3, p.roc4 + p.sma4) - 1,
    compute: ({ x, p }) => {
      const r = (n, s) => smaN(lagged(x, n).map(v => v && v[1] !== 0 ? (v[0] - v[1]) / v[1] * 100 : null), s);
      const a = r(p.roc1, p.sma1), b = r(p.roc2, p.sma2), c = r(p.roc3, p.sma3), d = r(p.roc4, p.sma4);
      const kst = a.map((v, i) => v == null || b[i] == null || c[i] == null || d[i] == null ? null : v + 2 * b[i] + 3 * c[i] + 4 * d[i]);
      return { kst, signal: smaN(kst, p.signal) };
    } },
  linreg: { label: 'Linear regression', place: 'overlay', input: 'series', outputs: [['value', 'Regression value'], ['slope', 'Slope per bar']], params: { length: P(2, 1000, 20, true) }, warmup: p => p.length - 1,
    compute: ({ x, p }) => { const r = linreg(x, p.length); return { value: r.map(v => v && v[0]), slope: r.map(v => v && v[1]) }; } },
  regchannel: { label: 'Regression channel', place: 'overlay', input: 'series', outputs: [['mid', 'Regression'], ['upper', 'Upper'], ['lower', 'Lower']], params: { length: P(2, 1000, 100, true), mult: P(0.1, 10, 2), width: O(['stdev', 'maxdev'], 'stdev') }, warmup: p => p.length - 1,
    // Band width: mult × the residuals' population σ (default), or mult × the largest absolute residual of the fit.
    compute: ({ x, p }) => { const r = linreg(x, p.length), w = v => p.mult * (p.width === 'maxdev' ? v[3] : v[2]); return { mid: r.map(v => v && v[0]), upper: r.map(v => v && v[0] + w(v)), lower: r.map(v => v && v[0] - w(v)) }; } },
  icycle: { label: 'Inverse Cyber Cycle (Ehlers)', place: 'pane', input: 'series', priceOnly: true, outputs: [['icycle', 'ICycle']], params: { alpha: P(0.01, 1, 0.07) }, levels: [-50, 0, 50], warmup: () => 0, defaultSrc: 'hl2',
    compute: ({ x, p, tickSize }) => {
      const a = p.alpha, out = nulls(x.length), smooth = [], cycle = []; let run = 0;
      for (let i = 0; i < x.length; i++) {
        if (x[i] == null) { run = 0; smooth.length = 0; cycle.length = 0; continue; }
        const price = k => x[i - k] * tickSize; run++;
        const sm = run >= 4 ? (price(0) + 2 * price(1) + 2 * price(2) + price(3)) / 6 : null; smooth.push(sm);
        const s = k => smooth[smooth.length - 1 - k], c = k => cycle[cycle.length - 1 - k];
        let cy;
        if (run < 7) cy = run >= 3 ? (price(0) - 2 * price(1) + price(2)) / 4 : 0;
        else cy = (1 - 0.5 * a) ** 2 * (s(0) - 2 * s(1) + s(2)) + 2 * (1 - a) * c(0) - (1 - a) ** 2 * c(1);
        cycle.push(cy);
        if (run >= 3) out[i] = 100 * Math.tanh(cy); // (e^{2c} − 1)/(e^{2c} + 1) = tanh(c), scaled ×100
      }
      return { icycle: out };
    } },
  // Two-line form (TradeDesk's own definition, docs/DEFINITIONS.md#defaults, step 11b): two instances of the single-line calculation above,
  // Cycle A α = 2/(lengthA + 1), Cycle B α = 2/(lengthB + 1); signal +1 / −1 at the bar where sign(A − B) changes to + / −.
  icycle2: { label: 'Inverse Cyber Cycle — two lines (TradeDesk definition)', place: 'pane', input: 'series', priceOnly: true, outputs: [['a', 'Cycle A (fast)'], ['b', 'Cycle B (slow)'], ['signal', 'A crosses B (+1 up, −1 down)']],
    params: { lengthA: P(1, 500, 10), lengthB: P(1, 500, 28) }, levels: [-50, 0, 50], warmup: () => 0, defaultSrc: 'hl2',
    compute: ({ x, p, tickSize }) => {
      const one = len => STUDYLIB.icycle.compute({ x, p: { alpha: 2 / (len + 1) }, tickSize }).icycle, a = one(p.lengthA), b = one(p.lengthB), signal = nulls(x.length);
      let prev = 0; // the sign of A − B before this bar (0: none yet, or equal)
      for (let i = 0; i < x.length; i++) {
        if (a[i] == null || b[i] == null) { prev = 0; continue; }
        const s = Math.sign(a[i] - b[i]); signal[i] = prev !== 0 && s !== 0 && s !== prev ? s : 0; if (s !== 0) prev = s;
      }
      return { a, b, signal };
    } },
  atr: { label: 'ATR (Wilder)', place: 'pane', input: 'bars', outputs: [['atr', 'ATR']], params: { length: P(1, 500, 14, true), smoothing: O(['wilder', 'sma', 'ema'], 'wilder') }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => ({ atr: atrOf(bars, p.length, p.smoothing) }) },
  keltner: { label: 'Keltner Channel', place: 'overlay', input: 'series', priceOnly: true, outputs: [['mid', 'Middle'], ['upper', 'Upper'], ['lower', 'Lower']],
    params: { length: P(1, 500, 20, true), mult: P(0.1, 10, 2), atrLength: P(1, 500, 10, true), maType: O(['ema', 'sma'], 'ema'), bands: O(['atr', 'range'], 'atr') },
    warmup: p => Math.max(p.length, p.atrLength) - 1,
    // Middle: EMA (default) or SMA; bands: mult × ATR (Wilder) or mult × the simple average of high − low over atrLength.
    compute: ({ x, bars, p }) => { const mid = p.maType === 'sma' ? smaN(x, p.length) : emaN(x, p.length), atr = p.bands === 'range' ? smaN(bars.map(b => b.high - b.low), p.atrLength) : atrOf(bars, p.atrLength); return { mid, upper: zip(mid, atr, (m, a) => m + p.mult * a), lower: zip(mid, atr, (m, a) => m - p.mult * a) }; } },
  donchian: { label: 'Donchian Channel', place: 'overlay', input: 'bars', outputs: [['upper', 'Upper'], ['mid', 'Middle'], ['lower', 'Lower']], params: { length: P(1, 1000, 20, true) }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => { const up = highestN(bars.map(b => b.high), p.length), lo = lowestN(bars.map(b => b.low), p.length); return { upper: up, mid: zip(up, lo, (a, b) => (a + b) / 2), lower: lo }; } },
  stochastic: { label: 'Stochastic', place: 'pane', input: 'bars', outputs: [['k', '%K'], ['d', '%D']], params: { length: P(1, 500, 14, true), smoothK: P(1, 100, 3, true), smoothD: P(1, 100, 3, true), smoothType: O(['sma', 'ema'], 'sma') }, levels: [20, 50, 80],
    warmup: p => p.length + p.smoothK + p.smoothD - 3,
    compute: ({ bars, p }) => {
      const hh = highestN(bars.map(b => b.high), p.length), ll = lowestN(bars.map(b => b.low), p.length);
      const raw = bars.map((b, i) => hh[i] == null ? null : hh[i] === ll[i] ? null : (b.close - ll[i]) / (hh[i] - ll[i]) * 100);
      const k = smoothN(raw, p.smoothK, p.smoothType); return { k, d: smoothN(k, p.smoothD, p.smoothType) };
    } },
  williams: { label: 'Williams %R', place: 'pane', input: 'bars', outputs: [['wr', '%R']], params: { length: P(1, 500, 14, true) }, levels: [-80, -50, -20], warmup: p => p.length - 1,
    compute: ({ bars, p }) => { const hh = highestN(bars.map(b => b.high), p.length), ll = lowestN(bars.map(b => b.low), p.length); return { wr: bars.map((b, i) => hh[i] == null || hh[i] === ll[i] ? null : -100 * (hh[i] - b.close) / (hh[i] - ll[i])) }; } },
  cci: { label: 'CCI', place: 'pane', input: 'bars', outputs: [['cci', 'CCI']], params: { length: P(1, 500, 20, true) }, levels: [-100, 0, 100], warmup: p => p.length - 1,
    compute: ({ bars, p }) => {
      const tp = bars.map(b => (b.high + b.low + b.close) / 3), m = smaN(tp, p.length);
      return { cci: windowed(tp, p.length, (a, b) => { let md = 0; for (let k = a; k <= b; k++) md += Math.abs(tp[k] - m[b]); md /= p.length; return md === 0 ? null : (tp[b] - m[b]) / (0.015 * md); }) };
    } },
  adx: { label: 'ADX / DMI (Wilder)', place: 'pane', input: 'bars', outputs: [['adx', 'ADX'], ['plusDI', '+DI'], ['minusDI', '−DI']], params: { length: P(1, 500, 14, true), smoothing: P(1, 500, 14, true) }, levels: [20, 25],
    warmup: p => p.length + p.smoothing - 1,
    compute: ({ bars, p }) => {
      const up = bars.map((b, i) => i === 0 ? null : b.high - bars[i - 1].high), dn = bars.map((b, i) => i === 0 ? null : bars[i - 1].low - b.low);
      const pdm = up.map((u, i) => u == null ? null : u > dn[i] && u > 0 ? u : 0), mdm = dn.map((d, i) => d == null ? null : d > up[i] && d > 0 ? d : 0);
      const tr = trueRange(bars).map((v, i) => i === 0 ? null : v), str = rmaN(tr, p.length);
      const plusDI = zip(rmaN(pdm, p.length), str, (a, b) => b === 0 ? null : 100 * a / b), minusDI = zip(rmaN(mdm, p.length), str, (a, b) => b === 0 ? null : 100 * a / b);
      const dx = zip(plusDI, minusDI, (a, b) => a + b === 0 ? 0 : 100 * Math.abs(a - b) / (a + b));
      return { adx: rmaN(dx, p.smoothing), plusDI, minusDI };
    } },
  aroon: { label: 'Aroon Up/Down', place: 'pane', input: 'bars', outputs: [['up', 'Aroon Up'], ['down', 'Aroon Down']], params: { length: P(1, 1000, 25, true) }, levels: [30, 70], warmup: p => p.length,
    compute: ({ bars, p }) => aroon(bars, p.length) },
  aroonosc: { label: 'Aroon Oscillator', place: 'pane', input: 'bars', outputs: [['osc', 'Aroon Osc']], params: { length: P(1, 1000, 25, true) }, levels: [0], warmup: p => p.length,
    compute: ({ bars, p }) => { const a = aroon(bars, p.length); return { osc: zip(a.up, a.down, (u, d) => u - d) }; } },
  ao: { label: 'Awesome Oscillator', place: 'pane', input: 'bars', outputs: [['ao', 'AO']], params: { fast: P(1, 500, 5, true), slow: P(1, 500, 34, true) }, levels: [0], warmup: p => Math.max(p.fast, p.slow) - 1,
    compute: ({ bars, p }) => { const m = hl2(bars); return { ao: zip(smaN(m, p.fast), smaN(m, p.slow), (a, b) => a - b) }; } },
  chaikin: { label: 'Chaikin Accumulation/Distribution', place: 'pane', input: 'bars', outputs: [['adl', 'A/D line'], ['osc', 'Chaikin oscillator']], params: { fast: P(1, 500, 3, true), slow: P(1, 500, 10, true) }, warmup: p => Math.max(p.fast, p.slow) - 1,
    compute: ({ bars, p }) => {
      let acc = 0; const adl = bars.map(b => { acc += b.high === b.low ? 0 : ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low) * b.volume; return acc; });
      return { adl, osc: zip(emaN(adl, p.fast), emaN(adl, p.slow), (a, b) => a - b) };
    } },
  ichimoku: { label: 'Ichimoku', place: 'overlay', input: 'bars', outputs: [['tenkan', 'Conversion (Tenkan)'], ['kijun', 'Base (Kijun)'], ['spanA', 'Leading span A (cloud at this bar)'], ['spanB', 'Leading span B (cloud at this bar)'], ['lagging', 'Lagging span (close; drawn back)']],
    params: { conversion: P(1, 500, 9, true), base: P(1, 500, 26, true), spanB: P(1, 500, 52, true), displacement: P(1, 500, 26, true) },
    displayShift: p => ({ lagging: -p.displacement }),
    warmup: p => Math.max(p.conversion, p.base, p.spanB) - 1 + p.displacement,
    compute: ({ bars, p }) => {
      const H = bars.map(b => b.high), L = bars.map(b => b.low), mid = n => zip(highestN(H, n), lowestN(L, n), (a, b) => (a + b) / 2);
      const tenkan = mid(p.conversion), kijun = mid(p.base), a = zip(tenkan, kijun, (x, y) => (x + y) / 2), b = mid(p.spanB);
      // The cloud at bar i was computed `displacement` bars earlier (plotted forward): known at i.
      const shift = s => s.map((_, i) => i >= p.displacement ? s[i - p.displacement] : null);
      return { tenkan, kijun, spanA: shift(a), spanB: shift(b), lagging: bars.map(x => x.close) };
    } },
  psar: { label: 'Parabolic SAR', place: 'overlay', input: 'bars', outputs: [['sar', 'SAR'], ['trend', 'Trend (+1 up, −1 down)']], params: { start: P(0.001, 1, 0.02), step: P(0.001, 1, 0.02), max: P(0.01, 1, 0.2) }, warmup: () => 1,
    compute: ({ bars, p }) => psar(bars, p) },
  supertrend: { label: 'Super Trend', place: 'overlay', input: 'bars', outputs: [['value', 'Super Trend'], ['trend', 'Trend (+1 up, −1 down)']], params: { length: P(1, 500, 10, true), mult: P(0.1, 20, 3), atrSmoothing: O(['wilder', 'sma'], 'wilder') }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => supertrend(bars, p.length, p.mult, p.atrSmoothing) },
  stdiff: { label: 'Super Trend Difference', place: 'pane', input: 'bars', outputs: [['diff', 'Close − Super Trend']], params: { length: P(1, 500, 10, true), mult: P(0.1, 20, 3), atrSmoothing: O(['wilder', 'sma'], 'wilder') }, levels: [0], warmup: p => p.length - 1, histogram: true,
    compute: ({ bars, p }) => { const s = supertrend(bars, p.length, p.mult, p.atrSmoothing); return { diff: bars.map((b, i) => s.value[i] == null ? null : b.close - s.value[i]) }; } },
  zigzag: { label: 'Zig Zag (confirmed swings)', place: 'overlay', input: 'bars', outputs: [['last', 'Last confirmed swing'], ['dir', 'Leg direction (+1 up, −1 down)'], ['extreme', 'Current leg extreme (provisional)']],
    params: { reversal: P(1, 100000, 20, true), mode: O(['ticks', 'percent', 'atr'], 'ticks'), percent: P(0.01, 50, 1), atrMult: P(0.1, 100, 3), atrLength: P(1, 500, 14, true) }, warmup: () => 0,
    // mode percent: the reversal is `percent` % of the leg's extreme (in ticks, so the same share of the price); mode atr (step 11b,
    // E04): atrMult × ATR(atrLength, Wilder) of the same bars at the swing bar (no swing is confirmed while that ATR is warming up).
    compute: ({ bars, p }) => zigzag(bars, p.mode === 'percent' ? ext => ext * p.percent / 100 : p.mode === 'atr' ? atrReversal(bars, p.atrMult, p.atrLength) : p.reversal) },
  pivots: { label: 'Pivot Points (prior session)', place: 'overlay', input: 'bars', outputs: [['p', 'P'], ['r1', 'R1'], ['r2', 'R2'], ['r3', 'R3'], ['s1', 'S1'], ['s2', 'S2'], ['s3', 'S3']],
    params: { method: { options: ['classic', 'fibonacci', 'camarilla', 'woodie'], default: 'classic' }, period: O(['session', 'week', 'month'], 'session') }, warmup: () => 0, steps: true,
    compute: ({ bars, p, sessionOf, exchange }) => pivots(bars, p.method, sessionOf, groupKeys(bars, sessionOf, p.period, exchange)) },
  pml: { label: 'Price Movement Levels', place: 'overlay', input: 'bars', steps: true,
    outputs: [['base', 'Base (0)'], ...[1, 2, 3, 4, 5].flatMap(k => [['up' + k, '+' + k], ['dn' + k, '−' + k]])],
    params: { base: { options: ['open', 'priorClose', 'custom'], default: 'open' }, mode: { options: ['percent', 'ticks'], default: 'percent' }, step: P(0.0001, 100000, 0.5), levels: P(1, 5, 3, true),
      time: { text: 'clock', default: '08:30' }, grow: P(0, 1, 0, true) }, warmup: () => 0,
    compute: ({ bars, p, sessionOf, exchange }) => {
      const s = priorSessions(bars, sessionOf), out = { base: [] }; for (let k = 1; k <= 5; k++) { out['up' + k] = []; out['dn' + k] = []; }
      const custom = p.base === 'custom' ? customOpens(bars, sessionOf, p.time, exchange) : null;
      let hi = null, lo = null, prevBase = null;
      s.forEach(({ prior, session }, i) => {
        const base = p.base === 'open' ? session.open : p.base === 'custom' ? custom[i] : prior.length ? prior[0][2] : null; out.base.push(base);
        // grow: from the base on, the levels shown grow (up to 5) until one lies beyond the session's high / low so far.
        if (base !== prevBase) { hi = lo = null; prevBase = base; }
        if (base != null && bars[i].trades !== 0) { hi = hi === null ? bars[i].high : Math.max(hi, bars[i].high); lo = lo === null ? bars[i].low : Math.min(lo, bars[i].low); }
        const step = k => p.mode === 'percent' ? base * p.step * k / 100 : p.step * k;
        let n = p.levels;
        if (p.grow === 1 && base != null && hi !== null) { while (n < 5 && (base + step(n) <= hi || base - step(n) >= lo)) n++; }
        for (let k = 1; k <= 5; k++) {
          const on = base != null && k <= n, d = step(k);
          out['up' + k].push(on ? base + d : null); out['dn' + k].push(on ? base - d : null);
        }
      });
      return out;
    } },
  adr: { label: 'Average Daily Range target', place: 'overlay', input: 'bars', steps: true, outputs: [['adr', 'Average daily range'], ['up', 'Upside target (session low + ADR)'], ['down', 'Downside target (session high − ADR)']],
    params: { length: P(1, 250, 10, true), period: O(['day', 'week', 'month'], 'day') }, warmup: () => 0,
    compute: ({ bars, p, sessionOf, exchange }) => {
      // period week / month: the average range of the prior n completed weeks / months; targets from the current one's low / high.
      const s = priorSessions(bars, sessionOf, p.length, p.period === 'day' ? null : groupKeys(bars, sessionOf, p.period, exchange)), adr = [], up = [], down = [];
      for (const { prior, session } of s) {
        const a = prior.length === p.length ? prior.reduce((t, x) => t + (x[0] - x[1]), 0) / p.length : null; adr.push(a);
        up.push(a == null || session.low == null ? null : session.low + a); down.push(a == null || session.high == null ? null : session.high - a);
      }
      return { adr, up, down };
    } },
  // ---- context studies (F08.09; docs/STUDIES.md#context-studies; our implementations of the conventional definitions) ----
  swing: { label: 'Swing Point (confirmed and provisional swing highs / lows)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['high', 'Last confirmed swing high'], ['low', 'Last confirmed swing low'], ['provHigh', 'Provisional swing high'], ['provLow', 'Provisional swing low']],
    params: { left: P(1, 50, 3, true), right: P(1, 50, 3, true) }, warmup: p => p.left + p.right,
    compute: ({ bars, p }) => swingPoints(bars, p.left, p.right) },
  gaps: { label: 'Gap Detector (session opening gap and its fill)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['gap', 'Gap (open − prior close)'], ['priorClose', 'Prior close (gap reference)'], ['open', 'Session open'], ['fill', 'Filled (1) or not (0)']],
    params: { basis: O(['eth', 'rth'], 'eth'), minTicks: P(0, 100000, 0, true) }, warmup: () => 0,
    compute: ({ bars, p, sessionOf, exchange }) => sessionGaps(bars, p, sessionOf, exchange) },
  fvg: { label: 'FVG Identifier (three-bar fair value gaps)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['bullTop', 'Newest open bullish gap — top'], ['bullBottom', 'Newest open bullish gap — bottom'], ['bearTop', 'Newest open bearish gap — top'], ['bearBottom', 'Newest open bearish gap — bottom'], ['count', 'Open gaps (count)']],
    params: { minTicks: P(0, 100000, 0, true), maxAge: P(1, 5000, 500, true) }, warmup: () => 2,
    compute: ({ bars, p }) => fairValueGaps(bars, p.minTicks, p.maxAge) },
  divergence: { label: 'Divergence Detector (price swings against an oscillator)', place: 'overlay', input: 'bars',
    outputs: [['signal', 'Signal at confirmation (+1 bullish, −1 bearish, ±2 hidden)']],
    params: { osc: O(['rsi', 'macd', 'cci', 'momentum'], 'rsi'), length: P(1, 500, 14, true), left: P(1, 50, 3, true), right: P(1, 50, 3, true), maxBars: P(2, 1000, 60, true), hidden: P(0, 1, 1, true) },
    warmup: p => p.length + p.left + p.right,
    compute: ({ bars, p }) => divergences(bars, p) },
  volswing: { label: 'Volume Swing (volume of each Zig Zag leg)', place: 'pane', input: 'bars',
    outputs: [['leg', 'Current leg volume (provisional)'], ['lastLeg', 'Last confirmed leg volume']], params: { mode: O(['percent', 'ticks'], 'percent'), percent: P(0.01, 50, 0.1), reversal: P(1, 100000, 20, true) }, warmup: () => 0,
    compute: ({ bars, p }) => volumeSwings(bars, p.mode === 'percent' ? ext => ext * p.percent / 100 : p.reversal) },
  tapespeed: { label: 'Speed of Tape (prints and contracts per second)', place: 'pane', input: 'tape', chart: true,
    outputs: [['prints', 'Prints per second'], ['volume', 'Contracts per second']], params: { window: P(1, 3600, 60, true), auctions: AUCTIONS }, warmup: () => 0,
    compute: ({ bars, p, tape, exchange, market }) => tapeSpeed(bars, tape, p.window, auctionExclusion(p.auctions, tape, exchange, market)) },
  tapespeedi: { label: 'Speed of Tape (Instant)', place: 'pane', input: 'tape', chart: true,
    outputs: [['prints', 'Prints per second'], ['volume', 'Contracts per second']], params: { window: P(1, 60, 3, true), auctions: AUCTIONS }, warmup: () => 0,
    compute: ({ bars, p, tape, exchange, market }) => tapeSpeed(bars, tape, p.window, auctionExclusion(p.auctions, tape, exchange, market)) },
  // Rolling / anchored / session VWAP with one envelope, for rules and alerts (charts use their own
  // 'vwapx' study with three envelopes; same calculation, src/core/vwap.mjs). Input: the trade tape
  // (every print once), so it is unknown on history bars and wherever no tape is given.
  vwapx: { label: 'VWAP (session, anchored or rolling)', place: 'overlay', input: 'tape',
    outputs: [['mid', 'VWAP'], ['upper', 'Upper envelope'], ['lower', 'Lower envelope'], ['sd', 'Deviation (σ)']],
    params: { mode: { options: ['session', 'week', 'month', 'anchored', 'seconds', 'minutes', 'orders'], default: 'minutes' }, value: P(1, 100000, 30, true), anchor: { text: 'anchor', default: '' },
      envelope: { options: ['sd', 'percent'], default: 'sd' }, band: P(0, 20, 1), auctions: AUCTIONS },
    warmup: () => 0,
    compute: ({ bars, p, sessionOf, tape, exchange, market }) => {
      if (!tape) return { mid: nulls(bars.length), upper: nulls(bars.length), lower: nulls(bars.length), sd: nulls(bars.length) };
      const r = vwapConfig(bars, tape, { mode: p.mode, value: p.value, anchorUs: p.mode === 'anchored' ? anchorToUs(p.anchor, exchange || 'CME') : null, envelope: p.envelope, bands: [p.band], sessionOf, exchange: exchange || 'CME', skip: auctionExclusion(p.auctions, tape, exchange, market) });
      return { mid: r.mid, upper: r.upper[0] ?? r.mid.map(() => null), lower: r.lower[0] ?? r.mid.map(() => null), sd: r.sd };
    } },
};

/**
 * Settings added as variants in step 5 (docs/STUDIES.md#variants). Each default reproduces the earlier study exactly; rule
 * wording names them only when they differ from it, and chart forms that do not carry them leave them unset.
 */
export const VARIANT_PARAMS = { tapespeed: ['auctions'], tapespeedi: ['auctions'], vwapx: ['auctions'], tdpace: ['auctions'], tdsprint: ['auctions'], tdspeed: ['auctions'], tdspeedi: ['auctions'], ma: ['offset'], bollinger: ['maType', 'sample'], rsi: ['smoothing'], macd: ['oscType', 'signalType'], regchannel: ['width'], atr: ['smoothing'],
  keltner: ['maType', 'bands'], stochastic: ['smoothType'], supertrend: ['atrSmoothing'], stdiff: ['atrSmoothing'], zigzag: ['mode', 'percent', 'atrMult', 'atrLength'], pivots: ['period'], pml: ['time', 'grow'], adr: ['period'] };
/** Outputs with no price unit (oscillators, percentages, volume-based or ±1 states). Every other output is in ticks. */
const UNITLESS = new Set(['gaps.fill', 'fvg.count', 'divergence.*', 'volswing.*', 'tapespeed.*', 'tapespeedi.*', 'rsi.*', 'roc.*', 'kst.*', 'icycle.*', 'icycle2.*', 'stochastic.*', 'williams.*', 'cci.*', 'adx.*', 'aroon.*', 'aroonosc.*', 'chaikin.*', 'psar.trend', 'supertrend.trend', 'zigzag.dir']);
/** Outputs that are a price distance (a difference of prices), in ticks — not a price level. */
const DISTANCE = new Set(['gaps.gap', 'vwapx.sd', 'stdev.sd', 'macd.macd', 'macd.signal', 'macd.hist', 'momentum.mom', 'linreg.slope', 'atr.atr', 'ao.ao', 'stdiff.diff', 'adr.adr']);
/**
 * Units (docs/STUDIES.md#units): 'level' a price in ticks; 'distance' a price difference in ticks;
 * 'volume' contracts (volume, buy/sell volume, delta); 'count' trades or aggressive orders;
 * 'none' unit-free (oscillators, percentages, ratios, ±1 states); 'number' a typed constant;
 * 'mixed' a combination with no single unit (e.g. volume + price). Charts multiply only 'level'
 * and 'distance' values by the tick size; everything else is shown as computed.
 */
export const SOURCE_UNITS = { close: 'level', open: 'level', high: 'level', low: 'level', hl2: 'level', hlc3: 'level', ohlc4: 'level', volume: 'volume', delta: 'volume', trades: 'count', orders: 'count' };
/** Studies whose calculation assumes a price input (Keltner adds price ATR bands; the cycle filter converts ticks to prices). */
export const needsPriceInput = id => Boolean(studyDef(id)?.priceOnly);
/** A study's definition: the conventional library, or TradeDesk's own-definition studies (src/core/ownstudies.mjs). */
export function studyDef(id) { return Object.prototype.hasOwnProperty.call(STUDYLIB, id) ? STUDYLIB[id] : Object.prototype.hasOwnProperty.call(OWN_STUDIES, id) ? OWN_STUDIES[id] : Object.prototype.hasOwnProperty.call(OWN_FLOW_STUDIES, id) ? OWN_FLOW_STUDIES[id] : Object.prototype.hasOwnProperty.call(REGISTER_STUDIES, id) ? REGISTER_STUDIES[id] : Object.prototype.hasOwnProperty.call(RULE_STUDIES, id) ? RULE_STUDIES[id] : Object.prototype.hasOwnProperty.call(RUNTIME_STUDIES, id) ? RUNTIME_STUDIES[id] : undefined; }
export { OWN_STUDIES, OWN_FLOW_STUDIES, REGISTER_STUDIES, RUNTIME_STUDIES };
/**
 * Unit of one study output, given the unit of its input series (studies that use the bars: price).
 * A level- or distance-shaped output of a series study takes its input's unit: an average of volume
 * is volume, of a price distance a price distance, of a unit-free value unit-free.
 * @param {string} id @param {string} out @param {string} [input] @returns {string}
 */
export function outputUnit(id, out, input = 'level') {
  if (OWN_STUDIES[id]) return OWN_STUDIES[id].units?.[out] ?? 'none'; // own-definition studies declare each output's unit
  if (Object.prototype.hasOwnProperty.call(OWN_FLOW_STUDIES, id)) return OWN_FLOW_STUDIES[id].units?.[out] ?? 'none';
  if (Object.prototype.hasOwnProperty.call(REGISTER_STUDIES, id)) return REGISTER_STUDIES[id].units?.[out] ?? 'none';
  if (Object.prototype.hasOwnProperty.call(RULE_STUDIES, id)) return RULE_STUDIES[id].units?.[out] ?? 'none';
  if (Object.prototype.hasOwnProperty.call(RUNTIME_STUDIES, id)) return RUNTIME_STUDIES[id].units?.[out] ?? 'none'; // declared by the module
  if (UNITLESS.has(id + '.*') || UNITLESS.has(id + '.' + out)) return 'none';
  const base = DISTANCE.has(id + '.' + out) ? 'distance' : 'level';
  if (STUDYLIB[id]?.input !== 'series' || input === 'level') return base;
  if (input === 'distance') return 'distance';
  return input === 'number' ? base : input; // volume, count, none, mixed
}
/** Whether values in this unit are prices or price differences (shown × tick size). */
export const isPriceUnit = unit => unit === 'level' || unit === 'distance';

function aroon(bars, n) {
  const up = nulls(bars.length), down = nulls(bars.length);
  for (let i = n; i < bars.length; i++) {
    let hi = i, lo = i; // the most recent highest high / lowest low over the last n + 1 bars
    for (let k = i - 1; k >= i - n; k--) { if (bars[k].high > bars[hi].high) hi = k; if (bars[k].low < bars[lo].low) lo = k; }
    up[i] = 100 * (n - (i - hi)) / n; down[i] = 100 * (n - (i - lo)) / n;
  }
  return { up, down };
}
function psar(bars, p) {
  const sar = nulls(bars.length), trend = nulls(bars.length); if (bars.length < 2) return { sar, trend };
  let up = bars[1].close >= bars[0].close, ep = up ? Math.max(bars[0].high, bars[1].high) : Math.min(bars[0].low, bars[1].low);
  let s = up ? Math.min(bars[0].low, bars[1].low) : Math.max(bars[0].high, bars[1].high), af = p.start;
  sar[1] = s; trend[1] = up ? 1 : -1;
  for (let i = 2; i < bars.length; i++) {
    const b = bars[i];
    s = s + af * (ep - s); // the stop for bar i (from data before it); it may not cross the prior two bars
    if (up) s = Math.min(s, bars[i - 1].low, bars[i - 2].low); else s = Math.max(s, bars[i - 1].high, bars[i - 2].high);
    if (up ? b.low < s : b.high > s) { up = !up; s = ep; ep = up ? b.high : b.low; af = p.start; } // stopped on this bar: the SAR flips to the old extreme (shown on this bar, as TA-Lib does)
    else if (up ? b.high > ep : b.low < ep) { ep = up ? b.high : b.low; af = Math.min(af + p.step, p.max); }
    sar[i] = s;
    trend[i] = up ? 1 : -1;
  }
  return { sar, trend };
}
/**
 * Zig Zag on confirmed swings: a swing high is confirmed when price falls `rev` ticks below the
 * leg's high (a swing low: rises `rev` above the leg's low). A bar that makes a new extreme only
 * extends the leg: whether it also reversed within that bar is unknown (no intrabar order). Before the first confirmation the
 * first pivot is whichever of the running high/low came first once their distance reaches `rev`.
 * Values at bar i: last confirmed pivot price, the leg direction after it, the current leg's
 * provisional extreme. `_pivots` lists pivots with the bar they were confirmed on (drawing).
 */
function zigzag(bars, rev) {
  const last = nulls(bars.length), dir = nulls(bars.length), extreme = nulls(bars.length), pivots = [];
  // rev: ticks, or a function of the swing's price and bar (percent / ATR modes): the reversal measured from the swing being confirmed.
  const th = typeof rev === 'function' ? rev : () => rev;
  let d = 0, hi = -Infinity, hiAt = -1, lo = Infinity, loAt = -1, lastPivot = null;
  bars.forEach((b, i) => {
    if (d === 0) {
      if (b.high > hi) { hi = b.high; hiAt = i; } if (b.low < lo) { lo = b.low; loAt = i; }
      if (hiAt !== loAt && hi - lo >= th(hiAt < loAt ? hi : lo, hiAt < loAt ? hiAt : loAt)) {
        if (hiAt < loAt) { pivots.push({ index: hiAt, price: hi, kind: 'high', confirmedAt: i }); lastPivot = hi; d = -1; }
        else { pivots.push({ index: loAt, price: lo, kind: 'low', confirmedAt: i }); lastPivot = lo; d = 1; }
      }
    } else if (d === 1) { // a bar that makes a new high extends the leg (whether it also fell back within the bar is unknown)
      if (b.high > hi) { hi = b.high; hiAt = i; }
      else if (hi - b.low >= th(hi, hiAt)) { pivots.push({ index: hiAt, price: hi, kind: 'high', confirmedAt: i }); lastPivot = hi; d = -1; lo = b.low; loAt = i; }
    } else {
      if (b.low < lo) { lo = b.low; loAt = i; }
      else if (b.high - lo >= th(lo, loAt)) { pivots.push({ index: loAt, price: lo, kind: 'low', confirmedAt: i }); lastPivot = lo; d = 1; hi = b.high; hiAt = i; }
    }
    last[i] = lastPivot; dir[i] = d === 0 ? null : d; extreme[i] = d === 1 ? hi : d === -1 ? lo : null;
  });
  return { last, dir, extreme, _pivots: pivots };
}
/** Confirmed Zig Zag swings [{ index, price, kind, confirmedAt }] (shared with the own-definition studies: E04 legs, Volume Swing, Divergence). */
export function zigzagPivots(bars, rev) { return zigzag(bars, rev)._pivots; }
/**
 * Swing points (docs/STUDIES.md#context-studies): bar j is a swing high when its high is strictly above the highs of the
 * `left` bars before it and of the `right` bars after it (a tie is no swing); confirmed at bar j + right, and only known
 * from then. Provisional: the newest bar among the last `right` that is above its `left` bars and every bar since — it can
 * still be withdrawn by a higher high, so it is reported as provisional, never as a swing. Lows mirror.
 * Outputs at bar i: the last swing high / low confirmed by bar i, and the provisional ones at i.
 */
export function swingPoints(bars, L, R) {
  const n = bars.length, high = nulls(n), low = nulls(n), provHigh = nulls(n), provLow = nulls(n), marks = [];
  let lastH = null, lastL = null;
  const isPivot = (j, get, upto, sign) => { const v = get(bars[j]); for (let k = j - L; k < j; k++) if (!(sign * (v - get(bars[k])) > 0)) return false; for (let k = j + 1; k <= upto; k++) if (!(sign * (v - get(bars[k])) > 0)) return false; return true; };
  const H = b => b.high, Lo = b => b.low;
  const provisional = (i, get, sign) => { for (let c = i; c > i - R && c >= L; c--) if (isPivot(c, get, i, sign)) return c; return -1; };
  for (let i = 0; i < n; i++) {
    const j = i - R;
    if (j >= L) {
      if (isPivot(j, H, i, 1)) { lastH = bars[j].high; marks.push({ index: j, tick: lastH, kind: 'high', confirmed: true, known: i, label: '' }); }
      if (isPivot(j, Lo, i, -1)) { lastL = bars[j].low; marks.push({ index: j, tick: lastL, kind: 'low', confirmed: true, known: i, label: '' }); }
    }
    high[i] = lastH; low[i] = lastL;
    const ph = provisional(i, H, 1), pl = provisional(i, Lo, -1);
    provHigh[i] = ph >= 0 ? bars[ph].high : null; provLow[i] = pl >= 0 ? bars[pl].low : null;
  }
  if (n) { // the provisional swings at the newest bar (drawn hollow; not history)
    const ph = provisional(n - 1, H, 1), pl = provisional(n - 1, Lo, -1);
    if (ph >= 0) marks.push({ index: ph, tick: bars[ph].high, kind: 'high', confirmed: false, known: n - 1, label: '?' });
    if (pl >= 0) marks.push({ index: pl, tick: bars[pl].low, kind: 'low', confirmed: false, known: n - 1, label: '?' });
  }
  return { high, low, provHigh, provLow, _marks: marks };
}
/**
 * Session opening gaps (docs/STUDIES.md#context-studies): at each session's first bar (basis eth: the chart's sessions;
 * rth: the first bar starting in each trading date's regular hours), gap = open − the prior session's close (rth: the
 * prior date's last regular-hours bar's close). A gap of at least `minTicks` is a zone between the prior close and the
 * open; it is filled once a bar of the same session (the opening bar included) trades back to the prior close (up gap:
 * low ≤ prior close; down gap: high ≥ it). Values hold for the session; fill is 1 or 0 (a gap below minTicks is filled).
 */
function sessionGaps(bars, p, sessionOf, exchange) {
  const n = bars.length, gap = nulls(n), prior = nulls(n), open = nulls(n), fill = nulls(n), zones = [];
  let prevS, lastClose = null, cur = null, rth = null;
  const start = (b, i, key) => { if (cur) lastClose = cur.close; cur = { from: i, open: b.open, prior: lastClose, close: b.close, filledAt: null, key, zone: null }; };
  bars.forEach((b, i) => {
    const s = sessionOf(b.start);
    if (p.basis === 'rth') {
      if (s !== prevS || !rth) rth = rthWindow(exchange || 'CME', b.start / 1000).map(x => x * 1000);
      const inside = b.start >= rth[0] && b.start < rth[1] && b.trades !== 0;
      if (inside && (!cur || cur.key !== rth[0])) start(b, i, rth[0]);
      if (inside) cur.close = b.close; else if (cur && cur.key === rth[0]) { /* after the close: the session's gap stays as it was */ }
    } else if (b.trades !== 0) { if (!cur || cur.key !== s) start(b, i, s); cur.close = b.close; }
    prevS = s;
    if (!cur || cur.prior == null) return;
    const up = cur.open > cur.prior, size = Math.abs(cur.open - cur.prior);
    if (cur.filledAt == null && b.trades !== 0 && (p.basis !== 'rth' || cur.key === rth[0]) && (up ? b.low <= cur.prior : b.high >= cur.prior) && size > 0) cur.filledAt = i;
    gap[i] = cur.open - cur.prior; prior[i] = cur.prior; open[i] = cur.open; fill[i] = size < p.minTicks || size === 0 || cur.filledAt != null ? 1 : 0;
    if (!cur.zone && size >= p.minTicks && size > 0) { cur.zone = { from: cur.from, to: null, top: Math.max(cur.open, cur.prior), bottom: Math.min(cur.open, cur.prior), kind: up ? 'up' : 'down', filled: false, known: cur.from, label: 'gap ' + (up ? '+' : '') + (cur.open - cur.prior) + 't' }; zones.push(cur.zone); }
    if (cur.zone) { cur.zone.to = cur.filledAt ?? i; cur.zone.filled = cur.filledAt != null; }
  });
  return { gap, priorClose: prior, open, fill, _zones: zones };
}
/**
 * Fair value gaps (three bars): bullish at bar i when low[i] > high[i − 2] by at least `minTicks` (0: any gap) — the zone
 * high[i − 2] … low[i]; bearish when high[i] < low[i − 2] likewise — the zone high[i] … low[i − 2]. Known at bar i. A zone is filled when a
 * later bar trades through it entirely (bullish: low ≤ its bottom; bearish: high ≥ its top) and dropped after `maxAge`
 * bars. Outputs: the newest open zone of each side, and the number of open zones.
 */
function fairValueGaps(bars, minTicks, maxAge) {
  const n = bars.length, out = { bullTop: nulls(n), bullBottom: nulls(n), bearTop: nulls(n), bearBottom: nulls(n), count: nulls(n) }, zones = [];
  let open = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    for (const z of open) if ((z.kind === 'bull' && b.low <= z.bottom) || (z.kind === 'bear' && b.high >= z.top)) { z.to = i; z.filled = true; }
    for (const z of open) if (z.to == null && i - z.known >= maxAge) z.to = i;
    open = open.filter(z => z.to == null);
    if (i >= 2) {
      const a = bars[i - 2];
      if (b.low - a.high > 0 && b.low - a.high >= minTicks) { const z = { from: i - 1, to: null, top: b.low, bottom: a.high, kind: 'bull', filled: false, known: i, label: '' }; zones.push(z); open.push(z); }
      else if (a.low - b.high > 0 && a.low - b.high >= minTicks) { const z = { from: i - 1, to: null, top: a.low, bottom: b.high, kind: 'bear', filled: false, known: i, label: '' }; zones.push(z); open.push(z); }
    }
    const bull = open.filter(z => z.kind === 'bull').pop(), bear = open.filter(z => z.kind === 'bear').pop();
    out.bullTop[i] = bull?.top ?? null; out.bullBottom[i] = bull?.bottom ?? null; out.bearTop[i] = bear?.top ?? null; out.bearBottom[i] = bear?.bottom ?? null; out.count[i] = open.length;
  }
  return { ...out, _zones: zones };
}
/**
 * Divergences between price swings (swingPoints with left / right bars) and an oscillator (RSI of closes, MACD
 * histogram 12/26/9, CCI or Momentum of closes; `length`). When a swing low is confirmed and the previous confirmed swing
 * low is at most `maxBars` earlier: a lower price low with a higher oscillator value is a regular bullish divergence (+1);
 * a higher price low with a lower oscillator value a hidden bullish one (+2, with `hidden` 1). Highs mirror: −1 regular
 * bearish, −2 hidden bearish. The signal is at the confirmation bar (pivot + right), never earlier; 0 elsewhere once the
 * swings can be judged.
 */
function divergences(bars, p) {
  const n = bars.length, closes = bars.map(b => b.close), signal = nulls(n), marks = [];
  const osc = p.osc === 'macd' ? STUDYLIB.macd.compute({ x: closes, p: { fast: 12, slow: 26, signal: 9, oscType: 'ema', signalType: 'ema' } }).hist
    : p.osc === 'cci' ? STUDYLIB.cci.compute({ bars, p: { length: p.length } }).cci
    : p.osc === 'momentum' ? lagged(closes, p.length).map(v => v && v[0] - v[1])
    : STUDYLIB.rsi.compute({ x: closes, p: { length: p.length, smoothing: 'wilder' } }).rsi;
  const piv = swingPoints(bars, p.left, p.right)._marks.filter(m => m.confirmed);
  for (let i = p.left + p.right; i < n; i++) signal[i] = 0;
  let prevHigh = null, prevLow = null;
  for (const m of piv) {
    const j = m.index, at = m.known, prev = m.kind === 'high' ? prevHigh : prevLow;
    if (prev && j - prev.index <= p.maxBars && osc[j] != null && osc[prev.index] != null) {
      const dp = m.tick - prev.tick, dosc = osc[j] - osc[prev.index];
      const s = m.kind === 'low' ? (dp < 0 && dosc > 0 ? 1 : p.hidden && dp > 0 && dosc < 0 ? 2 : 0) : (dp > 0 && dosc < 0 ? -1 : p.hidden && dp < 0 && dosc > 0 ? -2 : 0);
      if (s && !signal[at]) { signal[at] = s; marks.push({ index: j, tick: m.tick, kind: s > 0 ? 'low' : 'high', confirmed: true, known: at, label: { 1: 'bull div', 2: 'hidden bull', '-1': 'bear div', '-2': 'hidden bear' }[s] }); }
    }
    if (m.kind === 'high') prevHigh = m; else prevLow = m;
  }
  return { signal, _marks: marks };
}
/**
 * Volume per Zig Zag leg (zigzag, confirmed swings): the bars after one confirmed swing's bar up to and including the next
 * confirmed swing's bar make a leg. At bar i: the volume of the bars after the last confirmed swing through i (the current
 * leg — provisional: once the next swing is confirmed the bars after it belong to the following leg) and the volume of
 * the last completed leg. Contracts (classed unit-free, like the Chaikin line).
 */
function volumeSwings(bars, rev) {
  const z = zigzag(bars, rev), n = bars.length, leg = nulls(n), lastLeg = nulls(n), cum = []; let c = 0;
  for (let i = 0; i < n; i++) { c += bars[i].volume || 0; cum.push(c); }
  const sum = (a, b) => b < a ? 0 : cum[b] - (a > 0 ? cum[a - 1] : 0); // bars a..b
  let k = 0, last = null, prev = null;
  for (let i = 0; i < n; i++) {
    while (k < z._pivots.length && z._pivots[k].confirmedAt <= i) { prev = last; last = z._pivots[k]; k++; }
    if (last) { leg[i] = sum(last.index + 1, i); if (prev) lastLeg[i] = sum(prev.index + 1, last.index); }
  }
  return { leg, lastLeg };
}
/**
 * Speed of tape: prints and contracts per second over the `window` seconds ending at each bar's last print (trades with
 * time in (t − W, t]). Unknown on bars without tape rows (history) and while the desk holds no trade from before the
 * window (it would understate the speed). Cancelled prints count for nothing. The Instant variant is a short window.
 */
function tapeSpeed(bars, tape, window, skip = null) {
  const n = bars.length, prints = nulls(n), volume = nulls(n); if (!tape || !tape.length) return { prints, volume };
  const W = window * 1e6; let first = -1; for (let i = 0; i < tape.length; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) { first = i; break; }
  if (first < 0) return { prints, volume };
  bars.forEach((b, i) => {
    if (!(b.last >= 0) || b.last >= tape.length) return;
    const t = tape.time[b.last]; if (tape.time[first] > t - W) return; // the window reaches before the first trade held
    let c = 0, v = 0; for (let k = b.last; k >= 0 && tape.time[k] > t - W; k--) { if ((tape.flags[k] & FLAG.CANCELLED) || (skip && skip.has(k))) continue; c++; v += tape.size[k]; }
    prints[i] = c / window; volume[i] = v / window;
  });
  return { prints, volume };
}
/** 'HH:MM' → minutes after midnight, or null (00:00–23:59). */
export function clockMinutes(text) { const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim()); if (!m) return null; const h = +m[1], mi = +m[2]; return h < 24 && mi < 60 ? h * 60 + mi : null; }
/**
 * Price Movement Levels' custom-session base (docs/STUDIES.md#variants): per trading date, the open of the first bar that
 * starts at or after the custom time (exchange wall time; a time at or after the session's evening open is on the calendar
 * day before the trading date, otherwise on it). From that bar on the base is that open, until the next date's custom
 * open; bars before it on the first date are null. Per bar, causal (only bars ≤ i).
 */
function customOpens(bars, sessionOf, time, exchange) {
  const mins = clockMinutes(time), out = nulls(bars.length); if (mins === null) return out;
  const ses = sessionFor(exchange || 'CME'), evening = ses.openHour >= 12 && mins >= ses.openHour * 60 + ses.openMinute;
  let prevS, atUs = null, base = null, takenFor = null;
  bars.forEach((b, i) => {
    const s = sessionOf(b.start);
    if (s !== prevS || atUs === null) {
      prevS = s; const [y, m, d] = tradingDate(exchange || 'CME', b.start / 1000).split('-').map(Number), day = new Date(Date.UTC(y, m - 1, d - (evening ? 1 : 0)));
      atUs = localToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), Math.floor(mins / 60), mins % 60, ses.zone) * 1000;
    }
    if (takenFor !== atUs && b.start >= atUs && b.trades !== 0) { base = b.open; takenFor = atUs; }
    out[i] = base;
  });
  return out;
}
function pivots(bars, method, sessionOf, groups = null) {
  const s = priorSessions(bars, sessionOf, 1, groups), keys = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'], out = Object.fromEntries(keys.map(k => [k, []]));
  for (const { prior } of s) {
    if (!prior.length) { for (const k of keys) out[k].push(null); continue; }
    const [H, L, C] = prior[0], R = H - L; let v;
    if (method === 'woodie') { const p = (H + L + 2 * C) / 4; v = [p, 2 * p - L, p + R, H + 2 * (p - L), 2 * p - H, p - R, L - 2 * (H - p)]; }
    else {
      const p = (H + L + C) / 3;
      if (method === 'fibonacci') v = [p, p + 0.382 * R, p + 0.618 * R, p + R, p - 0.382 * R, p - 0.618 * R, p - R];
      else if (method === 'camarilla') v = [p, C + R * 1.1 / 12, C + R * 1.1 / 6, C + R * 1.1 / 4, C - R * 1.1 / 12, C - R * 1.1 / 6, C - R * 1.1 / 4];
      else v = [p, 2 * p - L, p + R, H + 2 * (p - L), 2 * p - H, p - R, L - 2 * (H - p)];
    }
    keys.forEach((k, j) => out[k].push(v[j]));
  }
  return out;
}

/** Parameters with defaults filled in (unknown names ignored). */
export function studyParams(id, p = {}) {
  const def = studyDef(id); if (!def) throw Error('unknown study ' + id);
  const out = {}; for (const [k, s] of Object.entries(def.params)) out[k] = p[k] ?? (Array.isArray(s) ? s[2] : s.default);
  return out;
}
/** Check parameters; returns error messages ([] when valid). */
export function checkStudyParams(id, p = {}) {
  const def = studyDef(id); if (!def) return ['unknown study ' + id];
  const errors = [];
  for (const [k, v] of Object.entries(p || {})) {
    const s = def.params[k]; if (!s) { if (k !== 'src') errors.push('unknown setting ' + k); continue; }
    if (Array.isArray(s)) { if (typeof v !== 'number' || !Number.isFinite(v) || v < s[0] || v > s[1]) errors.push(k + ' must be a number ' + s[0] + '–' + s[1]); else if (s[3] === 'int' && !Number.isInteger(v)) errors.push(k + ' must be a whole number'); }
    else if (s.text === 'anchor') { const e = typeof v === 'string' ? parseAnchor(v).error : 'must be text'; if (e) errors.push(k + ': ' + e); }
    else if (s.text === 'clock') { if (typeof v !== 'string' || clockMinutes(v) === null) errors.push(k + ' must be a time of day HH:MM'); }
    else if (s.text === 'free') { if (typeof v !== 'string' || v.length > 4000) errors.push(k + ' must be text (at most 4,000 characters)'); else { const e = s.check?.(v); if (e) errors.push(k + ': ' + e); } } // register studies' typed lists (registerstudies.mjs)
    else if (!s.options.includes(v)) errors.push(k + ' must be one of ' + s.options.join(', '));
  }
  return errors;
}
/**
 * Compute a study on bars. `x` is the input series for 'series' studies (default: closes).
 * Returns { output: values } (+ `_pivots` for zigzag).
 * @param {string} id @param {any[]} bars
 * segmentOf: the chart's session reset segments (own studies that reset there, e.g. Session Imbalance; default: sessionOf).
 * market / spec (step 11a own flow studies): the desk's market store (heat columns, signals) and the chart's bar spec; absent elsewhere.
 * @param {{ p?: Record<string, any>, x?: (number | null)[], sessionOf?: (startUs: number) => any, segmentOf?: (startUs: number) => any, tickSize?: number, tape?: any, exchange?: string | null, market?: any, spec?: any }} [opts]
 * @returns {Record<string, any>}
 */
export function computeStudy(id, bars, { p = {}, x, sessionOf = () => 0, segmentOf, tickSize = 1, tape = null, exchange = null, market = null, spec = null } = {}) {
  const def = studyDef(id); if (!def) throw Error('unknown study ' + id);
  const errors = checkStudyParams(id, p); if (errors.length) throw Error(def.label + ': ' + errors.join('; '));
  const pp = studyParams(id, p), series = def.input === 'series' ? (x ?? bars.map(b => b.close)) : null;
  return def.compute({ x: series, bars, p: pp, sessionOf, segmentOf: segmentOf ?? sessionOf, tickSize, tape, exchange, market, spec });
}
