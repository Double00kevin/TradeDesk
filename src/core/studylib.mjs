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

export const STUDYLIB_VERSION = 2; // 2: tape-input VWAP configurations (vwapx)
import { vwapConfig, anchorToUs, parseAnchor } from './vwap.mjs';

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
    let r = 0; for (let k = 0; k < n; k++) r += (x[a + k] - (icpt + slope * k)) ** 2;
    return [icpt + slope * (n - 1), slope, Math.sqrt(r / n)];
  });
}
/** Session completed values: for each bar, the [high, low, close, open] of the previous completed session (null before one exists). */
function priorSessions(bars, sessionOf, count = 1) {
  const out = [], done = []; let cur, hi = null, lo = null, close = null, open = null;
  bars.forEach((b, i) => {
    const s = sessionOf(b.start);
    if (i === 0 || s !== cur) { if (i > 0 && close !== null) done.push([hi, lo, close, open]); cur = s; hi = lo = close = open = null; }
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
const hl2 = bars => bars.map(b => (b.high + b.low) / 2);
const atrOf = (bars, n) => rmaN(trueRange(bars), n);
function supertrend(bars, n, m) {
  const atr = atrOf(bars, n), value = nulls(bars.length), trend = nulls(bars.length);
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
    params: { length: P(1, 1000, 20, true), type: { options: MA_TYPES, default: 'sma' } },
    warmup: p => ({ dema: 2, tema: 3 }[p.type] ?? 1) * (p.length - 1) + (p.type === 'hma' ? Math.floor(Math.sqrt(p.length)) - 1 : 0),
    compute: ({ x, bars, p }) => ({ ma: movingAverage(x, p.length, p.type, bars) }) },
  t3: { label: 'Tillson T3', place: 'overlay', input: 'series', outputs: [['t3', 'T3']], params: { length: P(1, 200, 5, true), vfactor: P(0, 1, 0.7) },
    warmup: p => 6 * (p.length - 1),
    compute: ({ x, p }) => {
      const a = p.vfactor, e = [x]; for (let k = 1; k <= 6; k++) e.push(emaN(e[k - 1], p.length, true));
      const c1 = -(a ** 3), c2 = 3 * a * a + 3 * a ** 3, c3 = -6 * a * a - 3 * a - 3 * a ** 3, c4 = 1 + 3 * a + a ** 3 + 3 * a * a, r = runLengths(x);
      return { t3: x.map((_, i) => e[6][i] == null || r[i] < 6 * (p.length - 1) + 1 ? null : c1 * e[6][i] + c2 * e[5][i] + c3 * e[4][i] + c4 * e[3][i]) };
    } },
  stdev: { label: 'Standard deviation', place: 'pane', input: 'series', outputs: [['sd', 'Std dev']], params: { length: P(2, 1000, 20, true), sample: P(0, 1, 0, true) },
    warmup: p => p.length - 1, compute: ({ x, p }) => ({ sd: stdevN(x, p.length, p.sample === 1) }) },
  bollinger: { label: 'Bollinger Bands', place: 'overlay', input: 'series', outputs: [['mid', 'Middle'], ['upper', 'Upper'], ['lower', 'Lower']], params: { length: P(2, 1000, 20, true), mult: P(0.1, 10, 2) },
    warmup: p => p.length - 1,
    compute: ({ x, p }) => { const mid = smaN(x, p.length), sd = stdevN(x, p.length); return { mid, upper: zip(mid, sd, (m, s) => m + p.mult * s), lower: zip(mid, sd, (m, s) => m - p.mult * s) }; } },
  rsi: { label: 'RSI', place: 'pane', input: 'series', outputs: [['rsi', 'RSI']], params: { length: P(1, 500, 14, true) }, levels: [30, 50, 70], warmup: p => p.length,
    compute: ({ x, p }) => {
      const d = lagged(x, 1).map(v => v && v[0] - v[1]);
      const g = rmaN(d.map(v => v == null ? null : Math.max(0, v)), p.length), l = rmaN(d.map(v => v == null ? null : Math.max(0, -v)), p.length);
      return { rsi: zip(g, l, (a, b) => b === 0 ? (a === 0 ? 50 : 100) : 100 - 100 / (1 + a / b)) };
    } },
  macd: { label: 'MACD', place: 'pane', input: 'series', outputs: [['macd', 'MACD'], ['signal', 'Signal'], ['hist', 'Histogram']], params: { fast: P(1, 500, 12, true), slow: P(1, 500, 26, true), signal: P(1, 500, 9, true) }, levels: [0],
    warmup: p => Math.max(p.fast, p.slow) - 1 + p.signal - 1,
    compute: ({ x, p }) => { const macd = zip(emaN(x, p.fast), emaN(x, p.slow), (a, b) => a - b), signal = emaN(macd, p.signal); return { macd, signal, hist: zip(macd, signal, (a, b) => a - b) }; } },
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
  regchannel: { label: 'Regression channel', place: 'overlay', input: 'series', outputs: [['mid', 'Regression'], ['upper', 'Upper'], ['lower', 'Lower']], params: { length: P(2, 1000, 100, true), mult: P(0.1, 10, 2) }, warmup: p => p.length - 1,
    compute: ({ x, p }) => { const r = linreg(x, p.length); return { mid: r.map(v => v && v[0]), upper: r.map(v => v && v[0] + p.mult * v[2]), lower: r.map(v => v && v[0] - p.mult * v[2]) }; } },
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
  atr: { label: 'ATR (Wilder)', place: 'pane', input: 'bars', outputs: [['atr', 'ATR']], params: { length: P(1, 500, 14, true) }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => ({ atr: atrOf(bars, p.length) }) },
  keltner: { label: 'Keltner Channel', place: 'overlay', input: 'series', priceOnly: true, outputs: [['mid', 'Middle'], ['upper', 'Upper'], ['lower', 'Lower']], params: { length: P(1, 500, 20, true), mult: P(0.1, 10, 2), atrLength: P(1, 500, 10, true) },
    warmup: p => Math.max(p.length, p.atrLength) - 1,
    compute: ({ x, bars, p }) => { const mid = emaN(x, p.length), atr = atrOf(bars, p.atrLength); return { mid, upper: zip(mid, atr, (m, a) => m + p.mult * a), lower: zip(mid, atr, (m, a) => m - p.mult * a) }; } },
  donchian: { label: 'Donchian Channel', place: 'overlay', input: 'bars', outputs: [['upper', 'Upper'], ['mid', 'Middle'], ['lower', 'Lower']], params: { length: P(1, 1000, 20, true) }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => { const up = highestN(bars.map(b => b.high), p.length), lo = lowestN(bars.map(b => b.low), p.length); return { upper: up, mid: zip(up, lo, (a, b) => (a + b) / 2), lower: lo }; } },
  stochastic: { label: 'Stochastic', place: 'pane', input: 'bars', outputs: [['k', '%K'], ['d', '%D']], params: { length: P(1, 500, 14, true), smoothK: P(1, 100, 3, true), smoothD: P(1, 100, 3, true) }, levels: [20, 50, 80],
    warmup: p => p.length + p.smoothK + p.smoothD - 3,
    compute: ({ bars, p }) => {
      const hh = highestN(bars.map(b => b.high), p.length), ll = lowestN(bars.map(b => b.low), p.length);
      const raw = bars.map((b, i) => hh[i] == null ? null : hh[i] === ll[i] ? null : (b.close - ll[i]) / (hh[i] - ll[i]) * 100);
      const k = smaN(raw, p.smoothK); return { k, d: smaN(k, p.smoothD) };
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
  supertrend: { label: 'Super Trend', place: 'overlay', input: 'bars', outputs: [['value', 'Super Trend'], ['trend', 'Trend (+1 up, −1 down)']], params: { length: P(1, 500, 10, true), mult: P(0.1, 20, 3) }, warmup: p => p.length - 1,
    compute: ({ bars, p }) => supertrend(bars, p.length, p.mult) },
  stdiff: { label: 'Super Trend Difference', place: 'pane', input: 'bars', outputs: [['diff', 'Close − Super Trend']], params: { length: P(1, 500, 10, true), mult: P(0.1, 20, 3) }, levels: [0], warmup: p => p.length - 1, histogram: true,
    compute: ({ bars, p }) => { const s = supertrend(bars, p.length, p.mult); return { diff: bars.map((b, i) => s.value[i] == null ? null : b.close - s.value[i]) }; } },
  zigzag: { label: 'Zig Zag (confirmed swings)', place: 'overlay', input: 'bars', outputs: [['last', 'Last confirmed swing'], ['dir', 'Leg direction (+1 up, −1 down)'], ['extreme', 'Current leg extreme (provisional)']], params: { reversal: P(1, 100000, 20, true) }, warmup: () => 0,
    compute: ({ bars, p }) => zigzag(bars, p.reversal) },
  pivots: { label: 'Pivot Points (prior session)', place: 'overlay', input: 'bars', outputs: [['p', 'P'], ['r1', 'R1'], ['r2', 'R2'], ['r3', 'R3'], ['s1', 'S1'], ['s2', 'S2'], ['s3', 'S3']], params: { method: { options: ['classic', 'fibonacci', 'camarilla', 'woodie'], default: 'classic' } }, warmup: () => 0, steps: true,
    compute: ({ bars, p, sessionOf }) => pivots(bars, p.method, sessionOf) },
  pml: { label: 'Price Movement Levels', place: 'overlay', input: 'bars', steps: true,
    outputs: [['base', 'Base (0)'], ...[1, 2, 3, 4, 5].flatMap(k => [['up' + k, '+' + k], ['dn' + k, '−' + k]])],
    params: { base: { options: ['open', 'priorClose'], default: 'open' }, mode: { options: ['percent', 'ticks'], default: 'percent' }, step: P(0.0001, 100000, 0.5), levels: P(1, 5, 3, true) }, warmup: () => 0,
    compute: ({ bars, p, sessionOf }) => {
      const s = priorSessions(bars, sessionOf), out = { base: [] }; for (let k = 1; k <= 5; k++) { out['up' + k] = []; out['dn' + k] = []; }
      s.forEach(({ prior, session }) => {
        const base = p.base === 'open' ? session.open : prior.length ? prior[0][2] : null; out.base.push(base);
        for (let k = 1; k <= 5; k++) {
          const on = base != null && k <= p.levels, d = p.mode === 'percent' ? base * p.step * k / 100 : p.step * k;
          out['up' + k].push(on ? base + d : null); out['dn' + k].push(on ? base - d : null);
        }
      });
      return out;
    } },
  adr: { label: 'Average Daily Range target', place: 'overlay', input: 'bars', steps: true, outputs: [['adr', 'Average daily range'], ['up', 'Upside target (session low + ADR)'], ['down', 'Downside target (session high − ADR)']], params: { length: P(1, 250, 10, true) }, warmup: () => 0,
    compute: ({ bars, p, sessionOf }) => {
      const s = priorSessions(bars, sessionOf, p.length), adr = [], up = [], down = [];
      for (const { prior, session } of s) {
        const a = prior.length === p.length ? prior.reduce((t, x) => t + (x[0] - x[1]), 0) / p.length : null; adr.push(a);
        up.push(a == null || session.low == null ? null : session.low + a); down.push(a == null || session.high == null ? null : session.high - a);
      }
      return { adr, up, down };
    } },
  // Rolling / anchored / session VWAP with one envelope, for rules and alerts (charts use their own
  // 'vwapx' study with three envelopes; same calculation, src/core/vwap.mjs). Input: the trade tape
  // (every print once), so it is unknown on history bars and wherever no tape is given.
  vwapx: { label: 'VWAP (session, anchored or rolling)', place: 'overlay', input: 'tape',
    outputs: [['mid', 'VWAP'], ['upper', 'Upper envelope'], ['lower', 'Lower envelope'], ['sd', 'Deviation (σ)']],
    params: { mode: { options: ['session', 'anchored', 'seconds', 'minutes', 'orders'], default: 'minutes' }, value: P(1, 100000, 30, true), anchor: { text: 'anchor', default: '' },
      envelope: { options: ['sd', 'percent'], default: 'sd' }, band: P(0, 20, 1) },
    warmup: () => 0,
    compute: ({ bars, p, sessionOf, tape, exchange }) => {
      if (!tape) return { mid: nulls(bars.length), upper: nulls(bars.length), lower: nulls(bars.length), sd: nulls(bars.length) };
      const r = vwapConfig(bars, tape, { mode: p.mode, value: p.value, anchorUs: p.mode === 'anchored' ? anchorToUs(p.anchor, exchange || 'CME') : null, envelope: p.envelope, bands: [p.band], sessionOf });
      return { mid: r.mid, upper: r.upper[0] ?? r.mid.map(() => null), lower: r.lower[0] ?? r.mid.map(() => null), sd: r.sd };
    } },
};

/** Outputs with no price unit (oscillators, percentages, volume-based or ±1 states). Every other output is in ticks. */
const UNITLESS = new Set(['rsi.*', 'roc.*', 'kst.*', 'icycle.*', 'stochastic.*', 'williams.*', 'cci.*', 'adx.*', 'aroon.*', 'aroonosc.*', 'chaikin.*', 'psar.trend', 'supertrend.trend', 'zigzag.dir']);
/** Outputs that are a price distance (a difference of prices), in ticks — not a price level. */
const DISTANCE = new Set(['vwapx.sd', 'stdev.sd', 'macd.macd', 'macd.signal', 'macd.hist', 'momentum.mom', 'linreg.slope', 'atr.atr', 'ao.ao', 'stdiff.diff', 'adr.adr']);
/**
 * Units (docs/STUDIES.md#units): 'level' a price in ticks; 'distance' a price difference in ticks;
 * 'volume' contracts (volume, buy/sell volume, delta); 'count' trades or aggressive orders;
 * 'none' unit-free (oscillators, percentages, ratios, ±1 states); 'number' a typed constant;
 * 'mixed' a combination with no single unit (e.g. volume + price). Charts multiply only 'level'
 * and 'distance' values by the tick size; everything else is shown as computed.
 */
export const SOURCE_UNITS = { close: 'level', open: 'level', high: 'level', low: 'level', hl2: 'level', hlc3: 'level', ohlc4: 'level', volume: 'volume', delta: 'volume', trades: 'count', orders: 'count' };
/** Studies whose calculation assumes a price input (Keltner adds price ATR bands; the cycle filter converts ticks to prices). */
export const needsPriceInput = id => Boolean(STUDYLIB[id]?.priceOnly);
/**
 * Unit of one study output, given the unit of its input series (studies that use the bars: price).
 * A level- or distance-shaped output of a series study takes its input's unit: an average of volume
 * is volume, of a price distance a price distance, of a unit-free value unit-free.
 * @param {string} id @param {string} out @param {string} [input] @returns {string}
 */
export function outputUnit(id, out, input = 'level') {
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
  let d = 0, hi = -Infinity, hiAt = -1, lo = Infinity, loAt = -1, lastPivot = null;
  bars.forEach((b, i) => {
    if (d === 0) {
      if (b.high > hi) { hi = b.high; hiAt = i; } if (b.low < lo) { lo = b.low; loAt = i; }
      if (hi - lo >= rev && hiAt !== loAt) {
        if (hiAt < loAt) { pivots.push({ index: hiAt, price: hi, kind: 'high', confirmedAt: i }); lastPivot = hi; d = -1; }
        else { pivots.push({ index: loAt, price: lo, kind: 'low', confirmedAt: i }); lastPivot = lo; d = 1; }
      }
    } else if (d === 1) { // a bar that makes a new high extends the leg (whether it also fell back within the bar is unknown)
      if (b.high > hi) { hi = b.high; hiAt = i; }
      else if (hi - b.low >= rev) { pivots.push({ index: hiAt, price: hi, kind: 'high', confirmedAt: i }); lastPivot = hi; d = -1; lo = b.low; loAt = i; }
    } else {
      if (b.low < lo) { lo = b.low; loAt = i; }
      else if (b.high - lo >= rev) { pivots.push({ index: loAt, price: lo, kind: 'low', confirmedAt: i }); lastPivot = lo; d = 1; hi = b.high; hiAt = i; }
    }
    last[i] = lastPivot; dir[i] = d === 0 ? null : d; extreme[i] = d === 1 ? hi : d === -1 ? lo : null;
  });
  return { last, dir, extreme, _pivots: pivots };
}
function pivots(bars, method, sessionOf) {
  const s = priorSessions(bars, sessionOf), keys = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'], out = Object.fromEntries(keys.map(k => [k, []]));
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
  const def = STUDYLIB[id]; if (!def) throw Error('unknown study ' + id);
  const out = {}; for (const [k, s] of Object.entries(def.params)) out[k] = p[k] ?? (Array.isArray(s) ? s[2] : s.default);
  return out;
}
/** Check parameters; returns error messages ([] when valid). */
export function checkStudyParams(id, p = {}) {
  const def = STUDYLIB[id]; if (!def) return ['unknown study ' + id];
  const errors = [];
  for (const [k, v] of Object.entries(p || {})) {
    const s = def.params[k]; if (!s) { if (k !== 'src') errors.push('unknown setting ' + k); continue; }
    if (Array.isArray(s)) { if (typeof v !== 'number' || !Number.isFinite(v) || v < s[0] || v > s[1]) errors.push(k + ' must be a number ' + s[0] + '–' + s[1]); else if (s[3] === 'int' && !Number.isInteger(v)) errors.push(k + ' must be a whole number'); }
    else if (s.text === 'anchor') { const e = typeof v === 'string' ? parseAnchor(v).error : 'must be text'; if (e) errors.push(k + ': ' + e); }
    else if (!s.options.includes(v)) errors.push(k + ' must be one of ' + s.options.join(', '));
  }
  return errors;
}
/**
 * Compute a study on bars. `x` is the input series for 'series' studies (default: closes).
 * Returns { output: values } (+ `_pivots` for zigzag).
 * @param {string} id @param {any[]} bars
 * @param {{ p?: Record<string, any>, x?: (number | null)[], sessionOf?: (startUs: number) => any, tickSize?: number, tape?: any, exchange?: string | null }} [opts]
 * @returns {Record<string, any>}
 */
export function computeStudy(id, bars, { p = {}, x, sessionOf = () => 0, tickSize = 1, tape = null, exchange = null } = {}) {
  const def = STUDYLIB[id]; if (!def) throw Error('unknown study ' + id);
  const errors = checkStudyParams(id, p); if (errors.length) throw Error(def.label + ': ' + errors.join('; '));
  const pp = studyParams(id, p), series = def.input === 'series' ? (x ?? bars.map(b => b.close)) : null;
  return def.compute({ x: series, bars, p: pp, sessionOf, tickSize, tape, exchange });
}
