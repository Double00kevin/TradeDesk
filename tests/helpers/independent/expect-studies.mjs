// Independent expected values for the study-inventory suite (archive/process-2026-11/acceptance-robot/scripts/checks/studies.mjs, archive/process-2026-11/ACCEPTANCE.md
// "Study inventory"): the 31 conventional studies and their variants (docs/STUDIES.md "Conventional inventory" and
// "Variants and settings"), the context studies (docs/STUDIES.md#context-studies), TradeDesk's own context studies and the
// register studies (docs/DEFINITIONS.md #register, #residuals-platform2). Written from those documents and the usual
// public formulas; imports nothing from server/ or src/. Where the documents leave a start-up rule open the suite's pass
// rule says which bars are compared (archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#b2-study-acceptance).
//
// Bars: { start, open, high, low, close (ticks), volume, buy, sell, unknown, trades, orders, cells: Map tick → [sell, buy, none],
// lastT } — tickBars() turns ./expect.mjs timeBars into these. Every series is an array with one value per bar, null = unknown.

import { toTick, zoneParts, zoneTime, sessionStartUs } from './expect.mjs';
import { maxOf } from './arrays.mjs';

const nul = n => new Array(n).fill(null);
/** expect.mjs timeBars (prices) → bars in ticks, with lastT (the bar's last print) from the rows. */
export function tickBars(bars, tickSize, rows = null) {
  const out = bars.map(b => ({ ...b, open: toTick(b.open, tickSize), high: toTick(b.high, tickSize), low: toTick(b.low, tickSize), close: toTick(b.close, tickSize), delta: b.buy - b.sell }));
  if (rows) { let j = 0; for (const r of rows) { while (j < out.length - 1 && r.t >= out[j + 1].start) j++; if (out[j] && r.t >= out[j].start) out[j].lastT = r.t; } }
  return out;
}

// ---- primitives: a null input ends a run; values only once a run holds enough inputs (docs/STUDIES.md "Conventions") ------
/** Simple average of the last n values of an unbroken run. */
export function SMA(x, n) { const o = nul(x.length); let run = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { run = 0; continue; } run++; if (run >= n) { let s = 0; for (let k = i - n + 1; k <= i; k++) s += x[k]; o[i] = s / n; } } return o; }
/** EMA, k = 2/(n+1), seeded with the run's first value, reported from the run's n-th value (docs/STUDIES.md Moving Average). */
export function EMA(x, n, all = false) { const o = nul(x.length), k = 2 / (n + 1); let e = null, run = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { e = null; run = 0; continue; } run++; e = e == null ? x[i] : e + k * (x[i] - e); if (all || run >= n) o[i] = e; } return o; }
/** Weighted average, weights 1…n (newest n). */
export function WMA(x, n) { const o = nul(x.length), d = n * (n + 1) / 2; let run = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { run = 0; continue; } run++; if (run >= n) { let s = 0; for (let j = 1; j <= n; j++) s += j * x[i - n + j]; o[i] = s / d; } } return o; }
/** Wilder's smoothing (SMMA / RMA): the first value the SMA of the run's first n, then (prev·(n−1) + x) / n. */
export function RMA(x, n) { const o = nul(x.length); let p = null, run = 0, s = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { p = null; run = 0; s = 0; continue; } run++; if (p == null) { s += x[i]; if (run < n) continue; p = s / n; } else p = (p * (n - 1) + x[i]) / n; o[i] = p; } return o; }
export const smooth = (x, n, type) => type === 'sma' ? SMA(x, n) : type === 'ema' ? EMA(x, n) : type === 'wma' ? WMA(x, n) : RMA(x, n);
/** Standard deviation of the last n values about their mean: population (÷ n) or sample (÷ (n − 1)). */
export function STDEV(x, n, sample = false) { const o = nul(x.length); let run = 0; for (let i = 0; i < x.length; i++) { if (x[i] == null) { run = 0; continue; } run++; if (run < n) continue; let m = 0; for (let k = i - n + 1; k <= i; k++) m += x[k]; m /= n; let v = 0; for (let k = i - n + 1; k <= i; k++) v += (x[k] - m) ** 2; o[i] = Math.sqrt(v / (sample ? n - 1 : n)); } return o; }
const both = (a, b, f) => a.map((v, i) => v == null || b[i] == null ? null : f(v, b[i], i));
const highest = (bars, n, f = b => b.high) => bars.map((_, i) => { if (i < n - 1) return null; let m = -Infinity; for (let k = i - n + 1; k <= i; k++) m = Math.max(m, f(bars[k])); return m; });
const lowest = (bars, n, f = b => b.low) => bars.map((_, i) => { if (i < n - 1) return null; let m = Infinity; for (let k = i - n + 1; k <= i; k++) m = Math.min(m, f(bars[k])); return m; });
const ago = (x, n) => x.map((v, i) => i >= n && v != null && x[i - n] != null ? [v, x[i - n]] : null);

/** Input series of a series study (docs/STUDIES.md "Input series"): prices in ticks, volume, delta, trades, aggressive orders. */
export function inputSeries(bars, src = 'close') {
  const f = { close: b => b.close, open: b => b.open, high: b => b.high, low: b => b.low, hl2: b => (b.high + b.low) / 2, hlc3: b => (b.high + b.low + b.close) / 3, ohlc4: b => (b.open + b.high + b.low + b.close) / 4,
    volume: b => b.volume, delta: b => (b.buy + b.sell ? b.buy - b.sell : null), trades: b => b.trades, orders: b => b.orders }[src];
  if (!f) throw Error('input ' + src); return bars.map(f);
}

// ---- moving averages ---------------------------------------------------------------------------------------------------------
/** Moving Average types (docs/STUDIES.md): SMA, EMA, WMA, SMMA, DEMA = 2E₁ − E₂, TEMA = 3E₁ − 3E₂ + E₃, HMA, VWMA. */
export function MA(x, n, type = 'sma', bars = null) {
  switch (type) {
    case 'sma': return SMA(x, n);
    case 'ema': return EMA(x, n);
    case 'wma': return WMA(x, n);
    case 'smma': return RMA(x, n);
    case 'dema': { const e1 = EMA(x, n), e2 = EMA(e1, n); return both(e1, e2, (a, b) => 2 * a - b); }
    case 'tema': { const e1 = EMA(x, n), e2 = EMA(e1, n), e3 = EMA(e2, n); return e3.map((c, i) => c == null ? null : 3 * e1[i] - 3 * e2[i] + c); }
    case 'hma': { const half = Math.max(1, Math.floor(n / 2)), r = Math.max(1, Math.floor(Math.sqrt(n))); return WMA(both(WMA(x, half), WMA(x, n), (a, b) => 2 * a - b), r); }
    case 'vwma': { const o = nul(x.length); for (let i = n - 1; i < x.length; i++) { let pv = 0, v = 0, ok = true; for (let k = i - n + 1; k <= i; k++) { if (x[k] == null) { ok = false; break; } pv += x[k] * bars[k].volume; v += bars[k].volume; } o[i] = ok && v > 0 ? pv / v : null; } return o; }
  }
  throw Error('MA type ' + type);
}

// ---- the 31 conventional studies (ticks in, ticks out; oscillators unit-free) ---------------------------------------------------
const TR = bars => bars.map((b, i) => i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close)));
export const ATR = (bars, n, type = 'wilder') => smooth(TR(bars), n, type);
function linfit(x, n) { // least squares over the newest n: [endpoint, slope, residual population σ, largest |residual|]
  return x.map((_, i) => {
    if (i < n - 1) return null; const ys = x.slice(i - n + 1, i + 1); if (ys.some(v => v == null)) return null;
    const mx = (n - 1) / 2, my = ys.reduce((a, b) => a + b, 0) / n; let sxy = 0, sxx = 0; ys.forEach((y, k) => { sxy += (k - mx) * (y - my); sxx += (k - mx) ** 2; });
    const b = sxx ? sxy / sxx : 0, a = my - b * mx; let r2 = 0, mx2 = 0; ys.forEach((y, k) => { const e = y - (a + b * k); r2 += e * e; mx2 = Math.max(mx2, Math.abs(e)); });
    return [a + b * (n - 1), b, Math.sqrt(r2 / n), mx2];
  });
}
/** Ehlers Cyber Cycle → 100·tanh (inverse Fisher), in price units: Smooth = (p + 2p₁ + 2p₂ + p₃) / 6; first 6 bars of a run (p − 2p₁ + p₂) / 4. */
export function cyberCycle(x, alpha, tickSize) {
  const o = nul(x.length); let run = 0, sm = [], cy = [];
  for (let i = 0; i < x.length; i++) {
    if (x[i] == null) { run = 0; sm = []; cy = []; continue; }
    run++; const p = k => x[i - k] * tickSize;
    sm.push(run >= 4 ? (p(0) + 2 * p(1) + 2 * p(2) + p(3)) / 6 : null);
    const S = k => sm[sm.length - 1 - k], C = k => cy[cy.length - 1 - k];
    const c = run < 7 ? (run >= 3 ? (p(0) - 2 * p(1) + p(2)) / 4 : 0) : (1 - alpha / 2) ** 2 * (S(0) - 2 * S(1) + S(2)) + 2 * (1 - alpha) * C(0) - (1 - alpha) ** 2 * C(1);
    cy.push(c); if (run >= 3) o[i] = 100 * Math.tanh(c);
  }
  return o;
}
function aroonOf(bars, n) {
  const up = nul(bars.length), down = nul(bars.length);
  for (let i = n; i < bars.length; i++) { let h = i, l = i; for (let k = i; k >= i - n; k--) { if (bars[k].high > bars[h].high) h = k; if (bars[k].low < bars[l].low) l = k; } up[i] = 100 * (n - (i - h)) / n; down[i] = 100 * (n - (i - l)) / n; }
  return { up, down };
}
/** Wilder's Parabolic SAR. Start: trend up when the second close ≥ the first; SAR on bar 1 the two bars' low (high), EP their high (low). */
export function PSAR(bars, { start = 0.02, step = 0.02, max = 0.2 } = {}) {
  const n = bars.length, sar = nul(n), trend = nul(n), flips = []; if (n < 2) return { sar, trend, flips };
  let up = bars[1].close >= bars[0].close, ep = up ? Math.max(bars[0].high, bars[1].high) : Math.min(bars[0].low, bars[1].low), s = up ? Math.min(bars[0].low, bars[1].low) : Math.max(bars[0].high, bars[1].high), af = start;
  sar[1] = s; trend[1] = up ? 1 : -1;
  for (let i = 2; i < n; i++) {
    const b = bars[i]; s += af * (ep - s);
    s = up ? Math.min(s, bars[i - 1].low, bars[i - 2].low) : Math.max(s, bars[i - 1].high, bars[i - 2].high);
    if (up ? b.low < s : b.high > s) { up = !up; s = ep; ep = up ? b.high : b.low; af = start; flips.push(i); }
    else if (up ? b.high > ep : b.low < ep) { ep = up ? b.high : b.low; af = Math.min(max, af + step); }
    sar[i] = s; trend[i] = up ? 1 : -1;
  }
  return { sar, trend, flips };
}
/** Super Trend: hl2 ± mult·ATR; final bands ratchet (lower keeps the higher value while the previous close stayed above it); trend flips on a close through the active band. */
export function superTrend(bars, n = 10, mult = 3, atrType = 'wilder') {
  const atr = ATR(bars, n, atrType), value = nul(bars.length), trend = nul(bars.length); let fu = null, fl = null, prev = null;
  bars.forEach((b, i) => {
    if (atr[i] == null) return;
    const mid = (b.high + b.low) / 2, bu = mid + mult * atr[i], bl = mid - mult * atr[i], pc = i > 0 ? bars[i - 1].close : null;
    const u = fu == null || bu < fu || pc > fu ? bu : fu, l = fl == null || bl > fl || pc < fl ? bl : fl;
    let d; if (prev == null) d = -1; else if (prev.up) d = b.close > u ? 1 : -1; else d = b.close < l ? -1 : 1;
    value[i] = d === 1 ? l : u; trend[i] = d; prev = { up: d === -1 }; fu = u; fl = l;
  });
  return { value, trend };
}
/**
 * Zig Zag, confirmed swings (docs/STUDIES.md): a swing high is confirmed by the first bar whose low is `rev` below the leg
 * high (a bar making a new extreme only extends the leg); before the first confirmation the first pivot is whichever running
 * extreme came first once high − low reaches the reversal. rev(price, bar) → ticks. Returns per-bar last / dir / extreme and the pivots.
 */
export function zigzagOf(bars, rev) {
  const f = typeof rev === 'function' ? rev : () => rev, n = bars.length, last = nul(n), dir = nul(n), extreme = nul(n), pivots = [];
  let d = 0, hi = -Infinity, hiAt = -1, lo = Infinity, loAt = -1, lp = null;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (d === 0) {
      if (b.high > hi) { hi = b.high; hiAt = i; } if (b.low < lo) { lo = b.low; loAt = i; }
      if (hiAt !== loAt) { const firstHigh = hiAt < loAt; if (hi - lo >= f(firstHigh ? hi : lo, firstHigh ? hiAt : loAt)) { if (firstHigh) { pivots.push({ index: hiAt, price: hi, kind: 'high', at: i }); lp = hi; d = -1; } else { pivots.push({ index: loAt, price: lo, kind: 'low', at: i }); lp = lo; d = 1; } } }
    } else if (d === 1) { if (b.high > hi) { hi = b.high; hiAt = i; } else if (hi - b.low >= f(hi, hiAt)) { pivots.push({ index: hiAt, price: hi, kind: 'high', at: i }); lp = hi; d = -1; lo = b.low; loAt = i; } }
    else { if (b.low < lo) { lo = b.low; loAt = i; } else if (b.high - lo >= f(lo, loAt)) { pivots.push({ index: loAt, price: lo, kind: 'low', at: i }); lp = lo; d = 1; hi = b.high; hiAt = i; } }
    last[i] = lp; dir[i] = d || null; extreme[i] = d === 1 ? hi : d === -1 ? lo : null;
  }
  return { last, dir, extreme, pivots };
}

/**
 * Session grouping for the session-based studies. sessionOf(startUs) → a key (the CME session: 17:00 CT open). Returns per bar
 * { prior: [[H, L, C, O]…] (completed sessions before this one, oldest first), session: { high, low, open } so far }.
 */
export function sessionsSoFar(bars, keyOf) {
  const out = [], done = []; let cur, h = null, l = null, c = null, o = null, groups = 0;
  bars.forEach((b, i) => {
    const k = keyOf(b.start);
    // keyOf.firstComplete === false: the loaded data's first week / month may be partial and never counts (docs/STUDIES.md#variants).
    if (i === 0 || k !== cur) { if (i > 0 && c != null && (groups > 1 || keyOf.firstComplete !== false)) done.push([h, l, c, o]); cur = k; h = l = c = o = null; groups++; }
    if (b.trades) { if (o == null) o = b.open; h = h == null ? b.high : Math.max(h, b.high); l = l == null ? b.low : Math.min(l, b.low); c = b.close; }
    out.push({ prior: done.slice(), session: { high: h, low: l, open: o }, key: k });
  });
  return out;
}

/** Pivot Points of the prior completed session (classic, Fibonacci, Camarilla, Woodie — the usual public formulas). */
export function pivotLevels(H, L, C, method = 'classic') {
  const R = H - L;
  if (method === 'woodie') { const P = (H + L + 2 * C) / 4; return { p: P, r1: 2 * P - L, r2: P + R, r3: H + 2 * (P - L), s1: 2 * P - H, s2: P - R, s3: L - 2 * (H - P) }; }
  const P = (H + L + C) / 3;
  if (method === 'fibonacci') return { p: P, r1: P + 0.382 * R, r2: P + 0.618 * R, r3: P + R, s1: P - 0.382 * R, s2: P - 0.618 * R, s3: P - R };
  if (method === 'camarilla') return { p: P, r1: C + R * 1.1 / 12, r2: C + R * 1.1 / 6, r3: C + R * 1.1 / 4, s1: C - R * 1.1 / 12, s2: C - R * 1.1 / 6, s3: C - R * 1.1 / 4 };
  return { p: P, r1: 2 * P - L, r2: P + R, r3: H + 2 * (P - L), s1: 2 * P - H, s2: P - R, s3: L - 2 * (H - P) };
}

/**
 * Conventional study `id` with settings `p` on bars → { output: series } in the study's units (levels / distances in ticks).
 * `ctx`: { tickSize, keyOf (session key of a bar start), sessionOpenUs (key → µs, for PML custom), customAtUs(bar) }.
 */
export function conventional(id, bars, p = {}, ctx = {}) {
  const x = () => inputSeries(bars, p.src || 'close'), N = bars.length;
  switch (id) {
    case 'ma': { const m = MA(x(), p.length ?? 20, p.type ?? 'sma', bars), off = p.offset ?? 0; return { ma: off ? m.map((_, i) => i >= off ? m[i - off] : null) : m }; }
    case 't3': { const n = p.length ?? 5, a = p.vfactor ?? 0.7, e = [x()]; for (let k = 1; k <= 6; k++) e.push(EMA(e[k - 1], n));
      const c1 = -(a ** 3), c2 = 3 * a * a + 3 * a ** 3, c3 = -6 * a * a - 3 * a - 3 * a ** 3, c4 = 1 + 3 * a + a ** 3 + 3 * a * a;
      return { t3: e[6].map((v, i) => v == null ? null : c1 * v + c2 * e[5][i] + c3 * e[4][i] + c4 * e[3][i]) }; }
    case 'stdev': return { sd: STDEV(x(), p.length ?? 20, (p.sample ?? 0) === 1) };
    case 'bollinger': { const n = p.length ?? 20, m = p.mult ?? 2, v = x(), mid = MA(v, n, p.maType ?? 'sma', bars), sd = STDEV(v, n, (p.sample ?? 0) === 1); return { mid, upper: both(mid, sd, (a, s) => a + m * s), lower: both(mid, sd, (a, s) => a - m * s) }; }
    case 'rsi': { const n = p.length ?? 14, d = ago(x(), 1).map(v => v && v[0] - v[1]), g = smooth(d.map(v => v == null ? null : Math.max(v, 0)), n, p.smoothing ?? 'wilder'), l = smooth(d.map(v => v == null ? null : Math.max(-v, 0)), n, p.smoothing ?? 'wilder');
      return { rsi: both(g, l, (G, L) => L === 0 ? (G === 0 ? 50 : 100) : 100 - 100 / (1 + G / L)) }; }
    case 'macd': { const v = x(), f = smooth(v, p.fast ?? 12, p.oscType ?? 'ema'), s = smooth(v, p.slow ?? 26, p.oscType ?? 'ema'), macd = both(f, s, (a, b) => a - b), signal = smooth(macd, p.signal ?? 9, p.signalType ?? 'ema'); return { macd, signal, hist: both(macd, signal, (a, b) => a - b) }; }
    case 'momentum': return { mom: ago(x(), p.length ?? 10).map(v => v && v[0] - v[1]) };
    case 'roc': return { roc: ago(x(), p.length ?? 10).map(v => v && v[1] !== 0 ? 100 * (v[0] - v[1]) / v[1] : null) };
    case 'kst': { const v = x(), r = (n, s) => SMA(ago(v, n).map(q => q && q[1] !== 0 ? 100 * (q[0] - q[1]) / q[1] : null), s);
      const a = r(p.roc1 ?? 10, p.sma1 ?? 10), b = r(p.roc2 ?? 15, p.sma2 ?? 10), c = r(p.roc3 ?? 20, p.sma3 ?? 10), d = r(p.roc4 ?? 30, p.sma4 ?? 15);
      const kst = a.map((q, i) => q == null || b[i] == null || c[i] == null || d[i] == null ? null : q + 2 * b[i] + 3 * c[i] + 4 * d[i]); return { kst, signal: SMA(kst, p.signal ?? 9) }; }
    case 'linreg': { const f = linfit(x(), p.length ?? 20); return { value: f.map(q => q && q[0]), slope: f.map(q => q && q[1]) }; }
    case 'regchannel': { const f = linfit(x(), p.length ?? 100), m = p.mult ?? 2, w = q => m * ((p.width ?? 'stdev') === 'maxdev' ? q[3] : q[2]); return { mid: f.map(q => q && q[0]), upper: f.map(q => q && q[0] + w(q)), lower: f.map(q => q && q[0] - w(q)) }; }
    case 'icycle': return { icycle: cyberCycle(p.src ? x() : inputSeries(bars, 'hl2'), p.alpha ?? 0.07, ctx.tickSize) };
    case 'icycle2': { const v = p.src ? x() : inputSeries(bars, 'hl2'), a = cyberCycle(v, 2 / ((p.lengthA ?? 10) + 1), ctx.tickSize), b = cyberCycle(v, 2 / ((p.lengthB ?? 28) + 1), ctx.tickSize), signal = nul(N); let prev = 0;
      for (let i = 0; i < N; i++) { if (a[i] == null || b[i] == null) { prev = 0; continue; } const s = Math.sign(a[i] - b[i]); signal[i] = prev && s && s !== prev ? s : 0; if (s) prev = s; } return { a, b, signal }; }
    case 'atr': return { atr: ATR(bars, p.length ?? 14, p.smoothing ?? 'wilder') };
    case 'keltner': { const v = x(), n = p.length ?? 20, m = p.mult ?? 2, mid = (p.maType ?? 'ema') === 'sma' ? SMA(v, n) : EMA(v, n), w = (p.bands ?? 'atr') === 'range' ? SMA(bars.map(b => b.high - b.low), p.atrLength ?? 10) : ATR(bars, p.atrLength ?? 10);
      return { mid, upper: both(mid, w, (a, b) => a + m * b), lower: both(mid, w, (a, b) => a - m * b) }; }
    case 'donchian': { const n = p.length ?? 20, u = highest(bars, n), l = lowest(bars, n); return { upper: u, mid: both(u, l, (a, b) => (a + b) / 2), lower: l }; }
    case 'stochastic': { const n = p.length ?? 14, h = highest(bars, n), l = lowest(bars, n), raw = bars.map((b, i) => h[i] == null || h[i] === l[i] ? null : 100 * (b.close - l[i]) / (h[i] - l[i]));
      const k = smooth(raw, p.smoothK ?? 3, p.smoothType ?? 'sma'); return { k, d: smooth(k, p.smoothD ?? 3, p.smoothType ?? 'sma') }; }
    case 'williams': { const n = p.length ?? 14, h = highest(bars, n), l = lowest(bars, n); return { wr: bars.map((b, i) => h[i] == null || h[i] === l[i] ? null : -100 * (h[i] - b.close) / (h[i] - l[i])) }; }
    case 'cci': { const n = p.length ?? 20, tp = bars.map(b => (b.high + b.low + b.close) / 3), m = SMA(tp, n);
      return { cci: tp.map((v, i) => { if (m[i] == null) return null; let md = 0; for (let k = i - n + 1; k <= i; k++) md += Math.abs(tp[k] - m[i]); md /= n; return md === 0 ? null : (v - m[i]) / (0.015 * md); }) }; }
    case 'adx': { const n = p.length ?? 14, up = bars.map((b, i) => i ? b.high - bars[i - 1].high : null), dn = bars.map((b, i) => i ? bars[i - 1].low - b.low : null);
      const pdm = up.map((u, i) => u == null ? null : u > dn[i] && u > 0 ? u : 0), mdm = dn.map((d, i) => d == null ? null : d > up[i] && d > 0 ? d : 0), tr = TR(bars).map((v, i) => i ? v : null), str = RMA(tr, n);
      const plusDI = both(RMA(pdm, n), str, (a, b) => b ? 100 * a / b : null), minusDI = both(RMA(mdm, n), str, (a, b) => b ? 100 * a / b : null), dx = both(plusDI, minusDI, (a, b) => a + b ? 100 * Math.abs(a - b) / (a + b) : 0);
      return { adx: RMA(dx, p.smoothing ?? 14), plusDI, minusDI }; }
    case 'aroon': return aroonOf(bars, p.length ?? 25);
    case 'aroonosc': { const a = aroonOf(bars, p.length ?? 25); return { osc: both(a.up, a.down, (u, d) => u - d) }; }
    case 'ao': { const m = inputSeries(bars, 'hl2'); return { ao: both(SMA(m, p.fast ?? 5), SMA(m, p.slow ?? 34), (a, b) => a - b) }; }
    case 'chaikin': { let acc = 0; const adl = bars.map(b => (acc += b.high === b.low ? 0 : ((b.close - b.low) - (b.high - b.close)) / (b.high - b.low) * b.volume)); return { adl, osc: both(EMA(adl, p.fast ?? 3), EMA(adl, p.slow ?? 10), (a, b) => a - b) }; }
    case 'ichimoku': { const mid = n => both(highest(bars, n), lowest(bars, n), (a, b) => (a + b) / 2), D = p.displacement ?? 26, tenkan = mid(p.conversion ?? 9), kijun = mid(p.base ?? 26), A = both(tenkan, kijun, (a, b) => (a + b) / 2), B = mid(p.spanB ?? 52), sh = s => s.map((_, i) => i >= D ? s[i - D] : null);
      return { tenkan, kijun, spanA: sh(A), spanB: sh(B), lagging: bars.map(b => b.close) }; }
    case 'psar': { const r = PSAR(bars, p); return { sar: r.sar, trend: r.trend, _flips: r.flips }; }
    case 'supertrend': return superTrend(bars, p.length ?? 10, p.mult ?? 3, p.atrSmoothing ?? 'wilder');
    case 'stdiff': { const s = superTrend(bars, p.length ?? 10, p.mult ?? 3, p.atrSmoothing ?? 'wilder'); return { diff: bars.map((b, i) => s.value[i] == null ? null : b.close - s.value[i]) }; }
    case 'zigzag': { const mode = p.mode ?? 'ticks', atr = mode === 'atr' ? ATR(bars, p.atrLength ?? 14) : null;
      const r = zigzagOf(bars, mode === 'percent' ? price => price * (p.percent ?? 1) / 100 : mode === 'atr' ? (_, at) => atr[at] == null ? Infinity : (p.atrMult ?? 3) * atr[at] : (p.reversal ?? 20));
      return { last: r.last, dir: r.dir, extreme: r.extreme, _pivots: r.pivots }; }
    case 'pivots': { const s = sessionsSoFar(bars, ctx.groupKey?.(p.period ?? 'session') ?? ctx.keyOf), keys = ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'], out = Object.fromEntries(keys.map(k => [k, []]));
      for (const { prior } of s) { const q = prior.at(-1), v = q ? pivotLevels(q[0], q[1], q[2], p.method ?? 'classic') : null; for (const k of keys) out[k].push(v ? v[k] : null); } return out; }
    case 'pml': return pml(bars, p, ctx);
    case 'adr': { const n = p.length ?? 10, s = sessionsSoFar(bars, ctx.groupKey?.(p.period ?? 'day') ?? ctx.keyOf), adr = [], up = [], down = [];
      for (const { prior, session } of s) { const q = prior.slice(-n), a = q.length === n ? q.reduce((t, r) => t + (r[0] - r[1]), 0) / n : null; adr.push(a); up.push(a == null || session.low == null ? null : session.low + a); down.push(a == null || session.high == null ? null : session.high - a); }
      return { adr, up, down }; }
  }
  throw Error('conventional study ' + id);
}
/** Price Movement Levels (docs/STUDIES.md, our implementation): base ± k·step (percent of base or ticks), k ≤ levels; grow up to 5 until a level lies beyond the session's range so far. */
function pml(bars, p, ctx) {
  const s = sessionsSoFar(bars, ctx.keyOf), out = { base: [] }; for (let k = 1; k <= 5; k++) { out['up' + k] = []; out['dn' + k] = []; }
  const custom = (p.base ?? 'open') === 'custom' ? ctx.customBase(bars, p.time ?? '08:30') : null;
  let hi = null, lo = null, prevBase;
  s.forEach(({ prior, session }, i) => {
    const base = (p.base ?? 'open') === 'open' ? session.open : custom ? custom[i] : prior.length ? prior.at(-1)[2] : null;
    out.base.push(base);
    if (base !== prevBase) { hi = lo = null; prevBase = base; }
    if (base != null && bars[i].trades) { hi = hi == null ? bars[i].high : Math.max(hi, bars[i].high); lo = lo == null ? bars[i].low : Math.min(lo, bars[i].low); }
    const step = k => (p.mode ?? 'percent') === 'percent' ? base * (p.step ?? 0.5) * k / 100 : (p.step ?? 0.5) * k;
    let L = p.levels ?? 3; if ((p.grow ?? 0) === 1 && base != null && hi != null) while (L < 5 && (base + step(L) <= hi || base - step(L) >= lo)) L++;
    for (let k = 1; k <= 5; k++) { const on = base != null && k <= L; out['up' + k].push(on ? base + step(k) : null); out['dn' + k].push(on ? base - step(k) : null); }
  });
  return out;
}

/**
 * Output units of the conventional studies (docs/STUDIES.md#units): 'level' / 'distance' are shown × tick size; the rest as
 * computed. A series study of a non-price input takes the input's unit for its price-shaped outputs.
 */
const UNITLESS = new Set(['rsi', 'roc', 'kst', 'icycle', 'icycle2', 'stochastic', 'williams', 'cci', 'adx', 'aroon', 'aroonosc', 'chaikin']);
const UNITLESS_OUT = new Set(['psar.trend', 'supertrend.trend', 'zigzag.dir']);
export const PRICE_INPUTS = new Set(['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4']);
export function priceShaped(id, out, src = 'close') {
  if (UNITLESS.has(id) || UNITLESS_OUT.has(id + '.' + out)) return false;
  const seriesStudy = ['ma', 't3', 'stdev', 'bollinger', 'macd', 'momentum', 'linreg', 'regchannel', 'keltner'].includes(id);
  return !seriesStudy || PRICE_INPUTS.has(src);
}

// ---- context studies (docs/STUDIES.md#context-studies) -----------------------------------------------------------------------
/** Swing Point (left L, right R; strict): last confirmed high / low at each bar (confirmed at j + R) and the provisional ones. */
export function swings(bars, L = 3, R = 3) {
  const n = bars.length, high = nul(n), low = nul(n), provHigh = nul(n), provLow = nul(n), confirmed = [];
  const piv = (j, upto, f, sgn) => { const v = f(bars[j]); for (let k = j - L; k <= upto; k++) { if (k === j) continue; if (!(sgn * (v - f(bars[k])) > 0)) return false; } return true; };
  const H = b => b.high, Lo = b => b.low; let lh = null, ll = null;
  for (let i = 0; i < n; i++) {
    const j = i - R;
    if (j >= L) { if (piv(j, i, H, 1)) { lh = bars[j].high; confirmed.push({ index: j, at: i, kind: 'high', price: lh }); } if (piv(j, i, Lo, -1)) { ll = bars[j].low; confirmed.push({ index: j, at: i, kind: 'low', price: ll }); } }
    high[i] = lh; low[i] = ll;
    // provisional: the newest of the last R bars (fewer than R bars after it) above its L bars before and every bar since
    let ph = null, pl = null; for (let c = i; c > i - R && c >= L; c--) { if (ph == null && piv(c, i, H, 1)) ph = bars[c].high; if (pl == null && piv(c, i, Lo, -1)) pl = bars[c].low; }
    provHigh[i] = ph; provLow[i] = pl;
  }
  return { high, low, provHigh, provLow, confirmed };
}
/** FVG Identifier (library): three-bar gaps ≥ min (0: any), filled through, dropped after maxAge bars; newest open per side and the open count. */
export function fvgLib(bars, minTicks = 0, maxAge = 500) {
  const n = bars.length, o = { bullTop: nul(n), bullBottom: nul(n), bearTop: nul(n), bearBottom: nul(n), count: nul(n) }; let open = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    open = open.filter(z => !((z.bull && b.low <= z.bottom) || (!z.bull && b.high >= z.top)) && i - z.at < maxAge);
    if (i >= 2) { const a = bars[i - 2]; if (b.low > a.high && b.low - a.high >= minTicks) open.push({ bull: true, top: b.low, bottom: a.high, at: i }); else if (b.high < a.low && a.low - b.high >= minTicks) open.push({ bull: false, top: a.low, bottom: b.high, at: i }); }
    const bu = open.filter(z => z.bull).at(-1), be = open.filter(z => !z.bull).at(-1);
    o.bullTop[i] = bu?.top ?? null; o.bullBottom[i] = bu?.bottom ?? null; o.bearTop[i] = be?.top ?? null; o.bearBottom[i] = be?.bottom ?? null; o.count[i] = open.length;
  }
  return o;
}
/** Divergence Detector (library): confirmed swing pairs (≤ maxBars apart) against RSI / MACD histogram / CCI / Momentum at the swing bars; signal at the confirmation bar. */
export function divergenceLib(bars, p = {}) {
  const L = p.left ?? 3, R = p.right ?? 3, n = bars.length, osc = { rsi: () => conventional('rsi', bars, { length: p.length ?? 14 }).rsi, macd: () => conventional('macd', bars, {}).hist, cci: () => conventional('cci', bars, { length: p.length ?? 14 }).cci, momentum: () => conventional('momentum', bars, { length: p.length ?? 14 }).mom }[p.osc ?? 'rsi']();
  const sig = nul(n); for (let i = L + R; i < n; i++) sig[i] = 0;
  const prev = { high: null, low: null };
  for (const m of swings(bars, L, R).confirmed) {
    const q = prev[m.kind];
    if (q && m.index - q.index <= (p.maxBars ?? 60) && osc[m.index] != null && osc[q.index] != null) {
      const dp = m.price - q.price, dv = osc[m.index] - osc[q.index], hid = (p.hidden ?? 1) === 1;
      const s = m.kind === 'low' ? (dp < 0 && dv > 0 ? 1 : hid && dp > 0 && dv < 0 ? 2 : 0) : (dp > 0 && dv < 0 ? -1 : hid && dp < 0 && dv > 0 ? -2 : 0);
      if (s && !sig[m.at]) sig[m.at] = s;
    }
    prev[m.kind] = m;
  }
  return { signal: sig };
}
/** Volume per Zig Zag leg: the bars after one confirmed swing's bar through the next swing's bar; current leg (provisional) and the last completed one. */
export function volumeSwingLib(bars, rev) {
  const z = zigzagOf(bars, rev), n = bars.length, leg = nul(n), lastLeg = nul(n), sum = (a, b) => { let s = 0; for (let k = a; k <= b; k++) s += bars[k].volume; return s; };
  let k = 0, last = null, prev = null;
  for (let i = 0; i < n; i++) { while (k < z.pivots.length && z.pivots[k].at <= i) { prev = last; last = z.pivots[k++]; } if (last) { leg[i] = sum(last.index + 1, i); if (prev) lastLeg[i] = sum(prev.index + 1, last.index); } }
  return { leg, lastLeg, pivots: z.pivots };
}
/** Session opening gap (ETH basis: the session's first traded bar against the previous session's last close). */
export function sessionGapLib(bars, keyOf, minTicks = 0) {
  const n = bars.length, gap = nul(n), priorClose = nul(n), open = nul(n), fill = nul(n); let key, last = null, cur = null;
  for (let i = 0; i < n; i++) {
    const b = bars[i], k = keyOf(b.start);
    if (b.trades && (cur == null || cur.key !== k)) { cur = { key: k, open: b.open, prior: last, filled: false }; }
    if (b.trades) last = b.close; key = k; void key;
    if (!cur || cur.prior == null) continue;
    const up = cur.open > cur.prior, size = Math.abs(cur.open - cur.prior);
    if (!cur.filled && b.trades && size > 0 && (up ? b.low <= cur.prior : b.high >= cur.prior)) cur.filled = true;
    gap[i] = cur.open - cur.prior; priorClose[i] = cur.prior; open[i] = cur.open; fill[i] = size === 0 || size < minTicks || cur.filled ? 1 : 0;
  }
  return { gap, priorClose, open, fill };
}

// ---- TradeDesk's own context studies (docs/DEFINITIONS.md #register; 11b) -----------------------------------------------------
/** Diagonal imbalance rows of per-price [sell(bid), buy(ask)] cells (footprint rule): zero opposite → skip / minimum / any. */
export function diagonal(cells, { ratio = 3, min = 5, zero = 'skip', horizontal = false } = {}) {
  const buy = [], sell = [], at = k => cells.get(k) || [0, 0, 0];
  for (const [k, [bid, ask]] of cells) {
    const below = horizontal ? at(k)[0] : at(k - 1)[0], above = horizontal ? at(k)[1] : at(k + 1)[1];
    const ok = (mine, other) => mine >= min && mine > 0 && (other > 0 ? mine >= ratio * other : zero === 'any' ? true : zero === 'minimum' ? mine >= min * ratio : false);
    if (ok(ask, below)) buy.push(k); if (ok(bid, above)) sell.push(k);
  }
  const sort = a => a.sort((p, q) => p - q);
  return { buy: sort(buy), sell: sort(sell) };
}
/** Runs of ≥ k consecutive rows (ticks one apart): [[from, to]…]. */
export function stacked(rows, k = 3) { const out = []; let s = null, p = null; for (const r of rows) { if (p != null && r === p + 1) { p = r; continue; } if (s != null && p - s + 1 >= k) out.push([s, p]); s = p = r; } if (s != null && p - s + 1 >= k) out.push([s, p]); return out; }

/** Session Imbalance (TradeDesk): diagonal rule on the session's cumulative rows (sided bars only); ratio (ask − bid) ÷ (ask + bid). */
export function sessionImbalance(bars, keyOf, p = {}) {
  const n = bars.length, o = { ratio: nul(n), buyRows: nul(n), sellRows: nul(n), stackedBuy: nul(n), stackedSell: nul(n), unsided: nul(n) };
  let key, cells = new Map(), unsided = 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i], k = keyOf(b.start);
    if (k !== key) { key = k; cells = new Map(); unsided = 0; }
    if (!b.cells?.size || !(b.buy + b.sell)) { if (b.trades) unsided++; }
    else for (const [t, c] of b.cells) { const m = cells.get(t) || [0, 0, 0]; m[0] += c[0]; m[1] += c[1]; m[2] += c[2]; cells.set(t, m); }
    let bid = 0, ask = 0; for (const c of cells.values()) { bid += c[0]; ask += c[1]; }
    const d = diagonal(cells, { ratio: p.ratio ?? 3, min: p.minVolume ?? 50, zero: p.zero ?? 'skip' });
    o.ratio[i] = bid + ask ? (ask - bid) / (ask + bid) : null; o.buyRows[i] = d.buy.length; o.sellRows[i] = d.sell.length;
    o.stackedBuy[i] = stacked(d.buy, p.stack ?? 3).length; o.stackedSell[i] = stacked(d.sell, p.stack ?? 3).length; o.unsided[i] = unsided;
  }
  return o;
}
/** Shift Candle (TradeDesk): run of K completed bars one direction with same-sign delta; reversing bar, |Δ| ≥ mult × run mean, close beyond the previous bar's extreme. */
export function shiftCandle(bars, p = {}) {
  const K = p.run ?? 3, m = p.mult ?? 1.5, beyond = (p.beyond ?? 1) === 1, n = bars.length, signal = nul(n);
  const dirOf = b => Math.sign(b.close - b.open), sided = b => b.buy + b.sell > 0;
  for (let i = K; i < n; i++) {
    const run = bars.slice(i - K, i), b = bars[i];
    if (!sided(b) || run.some(r => !sided(r))) { signal[i] = null; continue; }
    const d = dirOf(run[0]);
    if (!d || run.some(r => dirOf(r) !== d || Math.sign(r.delta) !== d)) { signal[i] = 0; continue; }
    const mean = run.reduce((a, r) => a + Math.abs(r.delta), 0) / K, prev = bars[i - 1];
    const ok = dirOf(b) === -d && Math.sign(b.delta) === -d && Math.abs(b.delta) >= m * mean && (!beyond || (-d > 0 ? b.close > prev.high : b.close < prev.low));
    signal[i] = ok ? -d : 0;
  }
  return { signal };
}
/** FVG Identifier (TradeDesk): three-bar gaps ≥ min ticks; 50 % mitigation at the midpoint; filled through. */
export function fvgTd(bars, minTicks = 1) {
  const n = bars.length, o = { bullTop: nul(n), bullBottom: nul(n), bearTop: nul(n), bearBottom: nul(n), count: nul(n), mitigated: nul(n) }; let open = [], mit = 0;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    for (const z of open) { if (z.bull ? b.low <= z.bottom : b.high >= z.top) z.filled = true; else if (!z.mit && (z.bull ? b.low <= (z.top + z.bottom) / 2 : b.high >= (z.top + z.bottom) / 2)) { z.mit = true; } }
    open = open.filter(z => !z.filled);
    if (i >= 2) { const a = bars[i - 2]; if (b.low - a.high >= minTicks && b.low > a.high) open.push({ bull: true, top: b.low, bottom: a.high, at: i }); else if (a.low - b.high >= minTicks && a.low > b.high) open.push({ bull: false, top: a.low, bottom: b.high, at: i }); }
    mit = open.filter(z => z.mit).length;
    const bu = open.filter(z => z.bull).at(-1), be = open.filter(z => !z.bull).at(-1);
    o.bullTop[i] = bu?.top ?? null; o.bullBottom[i] = bu?.bottom ?? null; o.bearTop[i] = be?.top ?? null; o.bearBottom[i] = be?.bottom ?? null; o.count[i] = open.length; o.mitigated[i] = mit;
  }
  return o;
}
/** Swing legs from Zig Zag pivots: per leg volume, delta (null if a bar has no sides), travel in ticks. (docs/DEFINITIONS.md Volume Swing, E04.) */
export function volumeSwingTd(bars, rev) {
  const z = zigzagOf(bars, rev), n = bars.length, o = { legVolume: nul(n), legDelta: nul(n), lastVolume: nul(n), lastDelta: nul(n), lastTicks: nul(n), lastPerTick: nul(n) };
  const agg = (a, b) => { let v = 0, d = 0, partial = false; for (let k = a; k <= b; k++) { v += bars[k].volume; if (bars[k].trades && !(bars[k].buy + bars[k].sell)) partial = true; d += bars[k].delta; } return { v, d: partial ? null : d }; };
  let k = 0, last = null, prev = null;
  for (let i = 0; i < n; i++) {
    while (k < z.pivots.length && z.pivots[k].at <= i) { prev = last; last = z.pivots[k++]; }
    if (!last) continue;
    const cur = agg(last.index + 1, i); o.legVolume[i] = cur.v; o.legDelta[i] = cur.d;
    if (prev) { const l = agg(prev.index + 1, last.index), t = Math.abs(last.price - prev.price); o.lastVolume[i] = l.v; o.lastDelta[i] = l.d; o.lastTicks[i] = t; o.lastPerTick[i] = t ? l.v / t : null; }
  }
  return { ...o, pivots: z.pivots };
}

// ---- register studies (docs/DEFINITIONS.md#residuals-platform2, R1–R6) ----------------------------------------------------------
/** R2 value area and R3 POC tie of a profile Map tick → volume: { poc, vah, val, high, low }. */
export function profileLevels(rows, pct = 70, tie = 'low') {
  const ks = [...rows.keys()].filter(k => rows.get(k) > 0).sort((a, b) => a - b); if (!ks.length) return { poc: null, vah: null, val: null, high: null, low: null };
  const lo = ks[0], hi = ks.at(-1), at = k => rows.get(k) || 0, max = maxOf(ks, at), tied = ks.filter(k => at(k) === max), mid = (lo + hi) / 2;
  const poc = tie === 'high' ? tied.at(-1) : tie === 'center' ? tied.reduce((b, k) => Math.abs(k - mid) < Math.abs(b - mid) ? k : b, tied[0]) : tied[0];
  let total = 0; for (const k of ks) total += at(k);
  let up = poc, dn = poc, inside = at(poc);
  while (inside < total * pct / 100 && (up < hi || dn > lo)) {
    const a = []; for (let k = up + 1; k <= Math.min(hi, up + 2); k++) a.push(k); const b = []; for (let k = dn - 1; k >= Math.max(lo, dn - 2); k--) b.push(k);
    const sa = a.length ? a.reduce((s, k) => s + at(k), 0) : -1, sb = b.length ? b.reduce((s, k) => s + at(k), 0) : -1;
    if (sa >= sb) { inside += sa; up = a.at(-1); } else { inside += sb; dn = b.at(-1); }
  }
  return { poc, vah: up, val: dn, high: hi, low: lo, total };
}
/** R4 nodes: HVN (largest peak other than the POC, ≥ minPct % of the POC's volume) and LVN (smallest row strictly between, nearest the POC on ties). */
export function nodes(rows, poc, { s = 0, minPct = 10 } = {}) {
  const ks = [...rows.keys()].filter(k => rows.get(k) > 0).sort((a, b) => a - b); if (!ks.length || poc == null) return { hvn: null, lvn: null };
  const lo = ks[0], hi = ks.at(-1), all = []; for (let k = lo; k <= hi; k++) all.push(k);
  const sm = new Map(all.map(k => { let t = 0, c = 0; for (let j = k - s; j <= k + s; j++) if (rows.has(j)) { t += rows.get(j); c++; } return [k, c ? t / c : 0]; }));
  const v = k => sm.get(k), pocV = rows.get(poc) || 0, peaks = all.filter((k, i) => k !== poc && (i === 0 || v(k) > v(all[i - 1])) && (i === all.length - 1 || v(k) > v(all[i + 1])) && (rows.get(k) || 0) >= minPct / 100 * pocV);
  if (!peaks.length) return { hvn: null, lvn: null };
  const hvn = peaks.reduce((b, k) => v(k) > v(b) ? k : b, peaks[0]);
  const between = all.filter(k => k > Math.min(poc, hvn) && k < Math.max(poc, hvn)); if (!between.length) return { hvn, lvn: null };
  const lvn = between.reduce((b, k) => v(k) < v(b) || (v(k) === v(b) && Math.abs(k - poc) < Math.abs(b - poc)) ? k : b, between[0]);
  return { hvn, lvn };
}
/** R1: a profile from bars' price rows (every side, unknown included). */
export function barsProfile(bars) { const m = new Map(); for (const b of bars) if (b.cells) for (const [k, c] of b.cells) m.set(k, (m.get(k) || 0) + c[0] + c[1] + c[2]); return m; }

/** Delta % Highlight value per bar: (buy − sell) ÷ volume × 100, null without sides. */
export const deltaPct = bars => bars.map(b => b.buy + b.sell ? (b.buy - b.sell) / b.volume * 100 : null);
/** Ratio Highlight: top = ask at the high ÷ ask one tick below; bottom = bid at the low ÷ bid one tick above (null when the denominator < V). */
export function ratioHighlight(bars, V = 1) {
  return { top: bars.map(b => { if (!(b.buy + b.sell) || !b.cells) return null; const d = b.cells.get(b.high - 1)?.[1] ?? 0; return d < V ? null : (b.cells.get(b.high)?.[1] ?? 0) / d; }),
    bottom: bars.map(b => { if (!(b.buy + b.sell) || !b.cells) return null; const d = b.cells.get(b.low + 1)?.[0] ?? 0; return d < V ? null : (b.cells.get(b.low)?.[0] ?? 0) / d; }) };
}
/** Bar POC by basis (volume / bid / ask / delta) with the R3 tie rule (low / high / close). */
export function barPoc(bars, by = 'volume', tie = 'low') {
  return bars.map(b => {
    if (!b.cells?.size) return null; const val = c => by === 'bid' ? c[0] : by === 'ask' ? c[1] : by === 'delta' ? Math.abs(c[1] - c[0]) : c[0] + c[1] + c[2];
    const ks = [...b.cells.keys()].sort((p, q) => p - q), max = maxOf(ks, k => val(b.cells.get(k))), tied = ks.filter(k => val(b.cells.get(k)) === max);
    return tie === 'high' ? tied.at(-1) : tie === 'close' ? tied.reduce((x, k) => Math.abs(k - b.close) < Math.abs(x - b.close) ? k : x, tied[0]) : tied[0];
  });
}
/** Delta Bar / CVD (TradeDesk): delta per bar or cumulative from the reset (key change); unknown after a bar without sides until the next reset. */
export function cvdOf(bars, keyOf, mode = 'cvd') {
  if (mode === 'delta') return bars.map(b => b.buy + b.sell || !b.trades ? b.delta : null);
  let key, c = 0, bad = false; return bars.map(b => { const k = keyOf(b.start); if (k !== key) { key = k; c = 0; bad = false; } if (b.trades && !(b.buy + b.sell)) bad = true; c += b.delta; return bad ? null : c; });
}
/** Unfinished Auction: open highs / lows (bid and ask both ≥ V at the extreme) not yet traded beyond, at each bar. */
export function unfinished(bars, V = 1) {
  const n = bars.length, openHighs = nul(n), openLows = nul(n), levels = []; let hs = [], ls = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    for (const x of hs) if (b.high > x.tick) x.repairedAt = i; for (const x of ls) if (b.low < x.tick) x.repairedAt = i;
    hs = hs.filter(x => x.repairedAt == null); ls = ls.filter(x => x.repairedAt == null);
    const ch = b.cells?.get(b.high), cl = b.cells?.get(b.low);
    if (ch && ch[0] >= V && ch[1] >= V) { const x = { kind: 'high', tick: b.high, at: i, repairedAt: null }; hs.push(x); levels.push(x); }
    if (cl && cl[0] >= V && cl[1] >= V) { const x = { kind: 'low', tick: b.low, at: i, repairedAt: null }; ls.push(x); levels.push(x); }
    openHighs[i] = hs.length; openLows[i] = ls.length;
  }
  return { openHighs, openLows, _levels: levels }; // _levels: each unfinished extreme with its bar and the bar that repaired it (acceptance/looks; not compared)
}
/** Imbalance Tracker: stacked zones per bar (footprint rule), open until a later bar's range overlaps (R6). */
export function imbalanceTracker(bars, p = {}) {
  const n = bars.length, open = nul(n); let zones = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i]; zones = zones.filter(z => !(b.low <= z.to && b.high >= z.from));
    if (b.cells?.size && b.buy + b.sell) { const d = diagonal(b.cells, { ratio: p.ratio ?? 3, min: p.minVolume ?? 5, zero: p.zero ?? 'minimum', horizontal: p.comparison === 'horizontal' }), side = p.side ?? 'both';
      if (side !== 'sell') for (const [f, t] of stacked(d.buy, p.stack ?? 3)) zones.push({ from: f, to: t }); if (side !== 'buy') for (const [f, t] of stacked(d.sell, p.stack ?? 3)) zones.push({ from: f, to: t }); }
    open[i] = zones.length;
  }
  return { open };
}
/** Absolute Levels: grid step G ticks (0 → 100): below = largest multiple ≤ close, above = next; loaded high / low so far. */
export function absoluteLevels(bars, G = 100) {
  let hi = -Infinity, lo = Infinity;
  return bars.map(b => { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); const below = Math.floor(b.close / G) * G; return { below, above: below + G, loadedHigh: hi, loadedLow: lo }; });
}
/** Overlay Chart: period P minutes counted from the session open; the period's OHLC so far, midpoint, previous completed period's high / low. */
export function overlayChart(bars, sessionStartOf, minutes = 60) {
  let key = null, cur = null, prev = null;
  return bars.map(b => {
    const s = sessionStartOf(b.start), k = s + '|' + Math.floor((b.start - s) / (minutes * 60e6));
    if (k !== key) { if (cur && cur.session === s) prev = cur; else if (cur) prev = null; key = k; cur = { session: s, open: b.open, high: b.high, low: b.low, close: b.close }; }
    else { cur.high = Math.max(cur.high, b.high); cur.low = Math.min(cur.low, b.low); cur.close = b.close; }
    return { open: cur.open, high: cur.high, low: cur.low, close: cur.close, mid: (cur.high + cur.low) / 2, prevHigh: prev?.high ?? null, prevLow: prev?.low ?? null };
  });
}
/** Market Statistics cumulative from the reset key: volume, delta, Δ %, buy ÷ sell, volume / min, trades / min, average trade; unknown-side share. */
export function marketStats(bars, keyOf) {
  let key, s = null;
  return bars.map(b => {
    const k = keyOf(b.start); if (k !== key) { key = k; s = { start: b.start, v: 0, buy: 0, sell: 0, unk: 0, t: 0, bad: false }; }
    s.v += b.volume; s.buy += b.buy; s.sell += b.sell; s.unk += b.unknown; s.t += b.trades; if (b.trades && !(b.buy + b.sell)) s.bad = true;
    const min = ((b.lastT ?? b.start) - s.start) / 60e6, d = s.bad ? null : s.buy - s.sell;
    return { volume: s.v, delta: d, deltaPct: d == null || !s.v ? null : d / s.v * 100, buySell: s.bad || !s.sell ? null : s.buy / s.sell, volRate: min > 0 ? s.v / min : null, tradeRate: min > 0 ? s.t / min : null, avgTrade: s.t ? s.v / s.t : null, unknownPct: s.v ? s.unk / s.v * 100 : null };
  });
}

// ---- exchange time helpers ------------------------------------------------------------------------------------------------------
/** CME trading date (YYYY-MM-DD) of a session that opened at sessionStartUs (17:00 CT → the next calendar day). */
export function tradingDateOf(sessionStartUs) { const p = zoneParts(sessionStartUs + 12 * 3600e6); return p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); }
/** µs of HH:MM Chicago on the trading date of a session that opened at sessionStartUs. */
export function onTradingDate(sessionStartUs, h, mi) { const p = zoneParts(sessionStartUs + 12 * 3600e6); return zoneTime({ y: p.y, m: p.m, d: p.d, h, mi }); }

// ---- tape studies evaluated each second (docs/DEFINITIONS.md C3, #td-pace, #volume-delta-sprint) ---------------------------------
/** Median of numbers (mean of the two middle values for an even count). */
export function median(xs) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
/**
 * Per evaluated second s of the data clock (each whole second the clock — the newest print's time — has crossed, from the
 * first print's next second): volume, buy, sell over (s − W, s]. rows: tape rows { t, size, side }. Returns [{ s, vol, buy, sell }].
 */
export function perSecond(rows, W = 10) {
  const out = []; if (!rows.length) return out;
  const clock = rows.at(-1).t; let lo = 0, hi = 0, vol = 0, buy = 0, sell = 0;
  for (let s = (Math.floor(rows[0].t / 1e6) + 1) * 1e6; s < clock; s += 1e6) {
    while (hi < rows.length && rows[hi].t <= s) { const r = rows[hi++]; vol += r.size; if (r.side > 0) buy += r.size; else if (r.side < 0) sell += r.size; }
    while (lo < hi && rows[lo].t <= s - W * 1e6) { const r = rows[lo++]; vol -= r.size; if (r.side > 0) buy -= r.size; else if (r.side < 0) sell -= r.size; }
    out.push({ s, vol, buy, sell });
  }
  return out;
}
/** The value of a per-second series at each bar: the last sample with bar.start ≤ s < the next bar's start. */
export function lastInBar(bars, samples, f) {
  const out = nul(bars.length); let j = 0;
  for (let i = 0; i < bars.length; i++) { const end = i + 1 < bars.length ? bars[i + 1].start : Infinity; while (j < samples.length && samples[j].s < bars[i].start) j++; let v = null, seen = false; while (j < samples.length && samples[j].s < end) { v = f(samples[j]); seen = true; j++; } out[i] = seen ? v : null; }
  return out;
}
/** For each sample i, the median of value(samples[k]) over samples with lower(t) < s_k ≤ upper(t) (t = samples[i].s; count ≥ min, else null). */
function slidingMedian(samples, value, lower, upper, min) {
  const out = new Array(samples.length).fill(null), win = []; let lo = 0, hi = 0;
  const pos = v => { let a = 0, b = win.length; while (a < b) { const m = (a + b) >> 1; if (win[m] < v) a = m + 1; else b = m; } return a; };
  for (let i = 0; i < samples.length; i++) {
    const t = samples[i].s;
    while (hi < samples.length && samples[hi].s <= upper(t)) { const v = value(samples[hi++]); win.splice(pos(v), 0, v); }
    while (lo < hi && samples[lo].s <= lower(t)) { const v = value(samples[lo++]); win.splice(pos(v), 1); }
    if (win.length >= min) { const m = win.length >> 1; out[i] = win.length % 2 ? win[m] : (win[m - 1] + win[m]) / 2; }
  }
  return out;
}
/**
 * The per-second samples after C7 restarts (docs/DEFINITIONS.md C7; B2 reading archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#b2-study-acceptance P5): `gaps` = [[fromUs,
 * toUs], …] (a recording gap from its last sample to the first after it; a book image or a session start: from = to). A
 * second s has a sample only when its whole window (s − W, s] lies after every gap that began before s (no gap with
 * from < s < to + W); the baselines restart at the first second after each gap's start (`seg` = number of gaps begun before s).
 */
function restartedSamples(rows, W, gaps = []) {
  const g = [...gaps].sort((a, b) => a[0] - b[0]);
  return perSecond(rows, W).flatMap(x => {
    let seg = 0; for (const [from, to] of g) { if (from >= x.s) break; seg++; if (to > x.s - W * 1e6) return []; }
    return [{ ...x, seg }];
  });
}
/** slidingMedian within one restart segment (samples of an earlier segment never enter a later baseline). */
function segmentMedian(samples, value, lower, upper, min) {
  const out = new Array(samples.length).fill(null);
  for (let i0 = 0; i0 < samples.length;) { let i1 = i0; while (i1 < samples.length && samples[i1].seg === samples[i0].seg) i1++; slidingMedian(samples.slice(i0, i1), value, lower, upper, min).forEach((v, k) => { out[i0 + k] = v; }); i0 = i1; }
  return out;
}
/**
 * TD Pace & Pressure per second: r = vol ÷ W, P = (buy − sell) ÷ (buy + sell), b = median r over (s − B, s − W] since the last
 * restart (≥ minMin minutes of samples), I = r ÷ b signed by P. `gaps`: the C7 restarts (heatGapIntervals); none = no restart.
 */
export function paceSeries(rows, { W = 10, B = 30, minMin = 10, gaps = [] } = {}) {
  const sm = restartedSamples(rows, W, gaps);
  const med = segmentMedian(sm, x => x.vol, t => t - B * 60e6, t => t - W * 1e6, minMin * 60);
  return sm.map((x, i) => { const r = x.vol / W, P = x.buy + x.sell ? (x.buy - x.sell) / (x.buy + x.sell) : null, b = med[i] == null ? null : med[i] / W, I = b ? r / b * (P != null && P < 0 ? -1 : 1) : null; return { s: x.s, r, P, b, I }; });
}
/** Volume / Delta Sprint per second: V, Δ over (s − W, s]; medians of V and |Δ| over the trailing B minutes before s since the last restart (≥ minMin minutes of samples). */
export function sprintSeries(rows, { W = 10, B = 30, minMin = 10, gaps = [] } = {}) {
  const sm = restartedSamples(rows, W, gaps), lower = t => t - B * 60e6, upper = t => t - 1;
  const mV = segmentMedian(sm, x => x.vol, lower, upper, minMin * 60), mD = segmentMedian(sm, x => Math.abs(x.buy - x.sell), lower, upper, minMin * 60);
  return sm.map((x, i) => ({ s: x.s, V: x.vol, D: x.buy - x.sell, medV: mV[i], medD: mD[i] }));
}
/**
 * C7 restarts of the tape trackers (TD Pace, Sprint) as the heat data shows them (DEFINITIONS C7; B2 P5): over the market's
 * 2 s heat columns `samples` [{ t (ms), e (book updates since the previous column), image (a book image since it) }] — two
 * columns more than 5 s apart (gap [previous, next]), a column holding a book image ([t, t]), 5 s without a book update
 * ([first quiet column, t]) — plus every session start in their span ([start, start]; `sessionStartOf` µs → µs).
 * Returns [[fromUs, toUs], …] in time order.
 */
export function heatGapIntervals(samples, sessionStartOf = null, { gapMs = 5000, staleMs = 5000 } = {}) {
  const out = []; let prev = null, quietFrom = null, ses;
  for (const x of samples) {
    if (prev != null && x.t - prev > gapMs) out.push([prev * 1000, x.t * 1000]);
    if (x.image && prev != null) out.push([x.t * 1000, x.t * 1000]);
    if (x.e === 0) { if (quietFrom == null) quietFrom = prev ?? x.t; if (x.t - quietFrom >= staleMs) out.push([quietFrom * 1000, x.t * 1000]); } else quietFrom = null;
    if (sessionStartOf) { const s = sessionStartOf(x.t * 1000); if (ses !== undefined && s !== ses) out.push([s, s]); ses = s; }
    prev = x.t;
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}
/** Aggressive orders of rows (DEFINITIONS F10.05 without aggressor ids): consecutive prints with the same source time and a known side. */
export function orderCount(rows) { let n = 0, prev = null; for (const r of rows) { if (r.side && !(prev && prev.side === r.side && prev.srcT === r.srcT)) n++; prev = r.side ? r : null; } return n; }

// ---- more TradeDesk context studies (docs/DEFINITIONS.md #gap-detector, #divergence-detector, #confluence-identifier, #imbalance-rejector) ----
/**
 * Gap Detector (TradeDesk, bar to bar): gap up at bar i when low[i] − high[i−1] ≥ min ticks, zone [high[i−1], low[i]]; a later
 * bar trading into it shrinks it to the untraded part, trading through fills it (down mirrors). Outputs at each bar: the newest
 * open up / down gap's remaining zone, remaining % of the newest open gap (either side), open count.
 */
export function barGaps(bars, minTicks = 1) {
  const n = bars.length, o = { upTop: nul(n), upBottom: nul(n), dnTop: nul(n), dnBottom: nul(n), remaining: nul(n), count: nul(n) }; let open = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    for (const z of open) { if (z.up) { if (b.low <= z.bottom) z.filled = true; else if (b.low < z.top) z.top = b.low; } else { if (b.high >= z.top) z.filled = true; else if (b.high > z.bottom) z.bottom = b.high; } }
    open = open.filter(z => !z.filled);
    if (i >= 1) { const a = bars[i - 1]; if (b.low - a.high >= minTicks) open.push({ up: true, bottom: a.high, top: b.low, size: b.low - a.high, at: i }); else if (a.low - b.high >= minTicks) open.push({ up: false, bottom: b.high, top: a.low, size: a.low - b.high, at: i }); }
    const u = open.filter(z => z.up).at(-1), d = open.filter(z => !z.up).at(-1), last = open.at(-1);
    o.upTop[i] = u?.top ?? null; o.upBottom[i] = u?.bottom ?? null; o.dnTop[i] = d?.top ?? null; o.dnBottom[i] = d?.bottom ?? null; o.remaining[i] = last ? (last.top - last.bottom) / last.size * 100 : null; o.count[i] = open.length;
  }
  return o;
}
/** Session cumulative delta at each bar's close; null from a bar without sides to the session's end. */
export function sessionCvd(bars, keyOf) { let key, c = 0, bad = false; return bars.map(b => { const k = keyOf(b.start); if (k !== key) { key = k; c = 0; bad = false; } if (b.trades && !(b.buy + b.sell)) bad = true; c += b.delta; return bad ? null : c; }); }
/** Divergence Detector (TradeDesk): confirmed Zig Zag swings vs an indicator at the swing bars; regular ±1 (hidden ±2 optional), ≤ maxBars apart, at swing 2's confirmation bar. */
export function divergenceTd(bars, ind, rev = 20, { maxBars = 50, hidden = 0 } = {}) {
  const z = zigzagOf(bars, rev), n = bars.length, signal = nul(n), prev = {}; for (let i = 0; i < n; i++) signal[i] = 0;
  for (const p of z.pivots) {
    const q = prev[p.kind];
    if (q && p.index - q.index <= maxBars && ind[p.index] != null && ind[q.index] != null) {
      const dp = p.price - q.price, di = ind[p.index] - ind[q.index];
      const s = p.kind === 'high' ? (dp > 0 && di < 0 ? -1 : hidden && dp < 0 && di > 0 ? -2 : 0) : (dp < 0 && di > 0 ? 1 : hidden && dp > 0 && di < 0 ? 2 : 0);
      if (s) signal[p.at] = s;
    }
    prev[p.kind] = p;
  }
  return { signal, ind };
}
/**
 * Confluence Identifier from tape-built bars of one session (prior-session sources need an earlier session): RTH IB high and
 * low (developing until the IB's end), session VWAP and developing POC from the price rows. Greedy clusters (tolerance ticks,
 * ≥ minTypes distinct types); strongest = highest score, then nearest the bar's close; price = mean rounded to the tick;
 * confirmed when every member is final. Outputs price, score, count (clusters), confirmed.
 */
export function confluenceTd(bars, keyOf, { tolerance = 4, minTypes = 3, ibMinutes = 60 } = {}) {
  const n = bars.length, o = { price: nul(n), score: nul(n), count: nul(n), confirmed: nul(n), _members: nul(n), _clusters: [] }; let key, rows, pv, v, ib; // _members: the strongest cluster's levels; _clusters: every cluster at the newest bar (acceptance/looks; not compared)
  for (let i = 0; i < n; i++) {
    const b = bars[i], s = keyOf(b.start);
    if (s !== key) { key = s; rows = new Map(); pv = 0; v = 0; ib = null; }
    if (b.trades) {
      for (const [k, c] of b.cells) { const q = c[0] + c[1] + c[2]; rows.set(k, (rows.get(k) || 0) + q); pv += k * q; v += q; }
      const a = onTradingDate(s, 8, 30), e = a + ibMinutes * 60e6;
      if (b.start >= a && b.start < e) ib = ib ? { ...ib, high: Math.max(ib.high, b.high), low: Math.min(ib.low, b.low) } : { high: b.high, low: b.low, final: false };
      else if (ib && b.start >= e) ib.final = true;
    }
    const lv = [];
    if (ib) lv.push({ price: ib.high, type: 'ibHigh', final: ib.final }, { price: ib.low, type: 'ibLow', final: ib.final });
    if (v > 0) { lv.push({ price: pv / v, type: 'vwap', final: false }); lv.push({ price: profileLevels(rows, 70, 'low').poc, type: 'dpoc', final: false }); }
    lv.sort((x, y) => x.price - y.price || x.type.localeCompare(y.type));
    const cl = [];
    for (let k = 0; k < lv.length;) { const st = lv[k].price, m = []; while (k < lv.length && lv[k].price <= st + tolerance) m.push(lv[k++]); const types = new Set(m.map(x => x.type)); if (types.size >= minTypes) cl.push({ price: Math.round(m.reduce((a, x) => a + x.price, 0) / m.length), score: types.size, confirmed: m.every(x => x.final !== false), members: m.map(x => ({ type: x.type, price: x.price, final: x.final !== false })) }); }
    o.count[i] = cl.length; if (i === n - 1) o._clusters = cl; if (!cl.length) continue;
    const best = cl.slice().sort((x, y) => y.score - x.score || Math.abs(x.price - b.close) - Math.abs(y.price - b.close))[0];
    o.price[i] = best.price; o.score[i] = best.score; o.confirmed[i] = best.confirmed ? 1 : 0; o._members[i] = best.members;
  }
  return o;
}
/**
 * Imbalance Rejector (TradeDesk): stacked imbalance zones of each bar (footprint rule); once a later bar trades into a zone,
 * that bar and the next `within`: a close beyond the far side is a rejection (+1 buy zone above its high, −1 sell zone below
 * its low), a close beyond the near side first a failure (the zone ends). Outputs signal at the closing bar, active zones (newest keep).
 */
export function imbalanceRejector(bars, { ratio = 3, min = 5, stack = 3, within = 3, keep = 50, zero = 'minimum' } = {}) {
  const n = bars.length, signal = nul(n), active = nul(n); let zones = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i]; signal[i] = 0;
    for (const z of zones) {
      if (z.done) continue;
      if (z.touch == null && b.low <= z.to && b.high >= z.from) z.touch = i;
      if (z.touch == null || i > z.touch + within) { if (z.touch != null && i > z.touch + within) z.touch = null; continue; }
      if (z.buy ? b.close < z.from : b.close > z.to) { z.done = true; continue; }
      if (z.buy ? b.close > z.to : b.close < z.from) { signal[i] = z.buy ? 1 : -1; z.touch = null; }
    }
    zones = zones.filter(z => !z.done);
    if (b.cells?.size && b.buy + b.sell) { const d = diagonal(b.cells, { ratio, min, zero }); for (const [f, t] of stacked(d.buy, stack)) zones.push({ buy: true, from: f, to: t, at: i }); for (const [f, t] of stacked(d.sell, stack)) zones.push({ buy: false, from: f, to: t, at: i }); }
    zones = zones.slice(-keep); active[i] = zones.length;
  }
  return { signal, active };
}

// ---- book studies from rebuilt heat samples (docs/DEFINITIONS.md #td-liquidity-scan, #td-liquidity-regime, #td-wall, #td-reload) ----
/**
 * Levels of a heat sample from the rebuilt books (flow-expect Books; docs/HEATMAP.md#data): Map tick → [bid, ask] — the
 * market-by-price sizes inside the MBP range [deepest bid, deepest ask], the market-by-order level totals beyond it when the
 * order book is ready (within `near` ticks of the best prices).
 */
export function levelsOf(books, near = 100) {
  const m = new Map(), r = books.mbpRange(), inside = k => r.lo != null && r.hi != null ? k >= r.lo && k <= r.hi : true;
  for (const [k, q] of books.bids) if (q > 0) m.set(k, [q, books.asks.get(k) || 0]);
  for (const [k, q] of books.asks) if (q > 0) m.set(k, [m.get(k)?.[0] || 0, q]);
  if (books.mboState === 'ready') {
    const bb = books.bestBid(), ba = books.bestAsk(), lo = (bb ?? ba ?? 0) - near, hi = (ba ?? bb ?? 0) + near;
    for (const [side, lv] of [[0, books.mboLevels(0)], [1, books.mboLevels(1)]]) for (const [k, l] of lv) { if (inside(k) || k < lo || k > hi || !(l.size > 0)) continue; const x = m.get(k) || [0, 0]; x[side] = l.size; m.set(k, x); }
  }
  return m;
}
export function bestOfLevels(levels) { let bb = null, ba = null; for (const [k, [b, a]] of levels) { if (b > 0 && (bb == null || k > bb)) bb = k; if (a > 0 && (ba == null || k < ba)) ba = k; } return { bb, ba }; }
/** Liquidity Scan sample: B / A = Σ w(k) × size at the k-th tick from each best (k = 1 at the best), w linear (D − k + 1) ÷ D, flat 1 or 0.5^((k − 1) ÷ h). */
export function scanOf(levels, { D = 10, weighting = 'linear', half = 5 } = {}) {
  const { bb, ba } = bestOfLevels(levels); if (bb == null || ba == null) return null;
  const w = k => weighting === 'flat' ? 1 : weighting === 'exponential' ? 0.5 ** ((k - 1) / half) : (D - k + 1) / D;
  let B = 0, A = 0; for (let k = 1; k <= D; k++) { B += w(k) * (levels.get(bb - (k - 1))?.[0] || 0); A += w(k) * (levels.get(ba + (k - 1))?.[1] || 0); }
  return { B, A, diff: B - A, ratio: B + A > 0 ? B / (B + A) : null };
}
/** Liquidity Tracker depth: displayed size (both sides) within ±near ticks of mid. */
export function nearDepthOf(levels, near = 10) { const { bb, ba } = bestOfLevels(levels); if (bb == null || ba == null || ba <= bb) return null; const mid = (bb + ba) / 2; let d = 0; for (let k = Math.ceil(mid - near); k <= Math.floor(mid + near); k++) { const l = levels.get(k); if (l) d += l[0] + l[1]; } return d; }
/** TD Wall threshold of one side: max(floor, k × median of the side's best `levels` non-empty level sizes). */
export function wallThreshold(levels, side, { k = 5, floor = 50, n = 10 } = {}) {
  const xs = [...levels].filter(([, l]) => l[side] > 0).sort((a, b) => side ? a[0] - b[0] : b[0] - a[0]).slice(0, n).map(([, l]) => l[side]);
  return xs.length ? Math.max(floor, k * median(xs)) : null;
}
/** TD Reload auto-threshold sample: the monitored (±range ticks of the mid, rounded) non-empty bid and ask level sizes. */
export function reloadSample(levels, range = 20) { const { bb, ba } = bestOfLevels(levels); if (bb == null || ba == null) return []; const mid = Math.round((bb + ba) / 2), out = []; for (let k = mid - range; k <= mid + range; k++) { const l = levels.get(k); if (l) { if (l[0] > 0) out.push(l[0]); if (l[1] > 0) out.push(l[1]); } } return out; }

/**
 * TD Regime per completed minute — the harness's own reading of DEFINITIONS#td-liquidity-regime (and HEATMAP#regime), printed
 * by acceptance/looks beside the regime strip (no check compares it; a differing class is judged from these inputs). samples:
 * heat samples [{ t (ms), levels, e (book updates since the previous sample), image? }]; restartIdx: Set of sample indices that
 * restart (C7, studies.mjs restarts); bars: 1-minute bars (ticks) up to the clock; clockUs: the data clock.
 * Per minute: depth = median of its samples' depth (±10 ticks of mid, nearDepthOf), upd = mean book updates / s (Σ e ÷ the
 * seconds its sample intervals cover; the first sample, whose e is the whole warm-up, is left out), range = bar high − low
 * (ticks; a minute with samples but no prints: 0). Gaps (C7, from the restarts): > 5 s between samples (from the earlier sample),
 * a book image or another cause (at it), 5 s without book updates (from the sample before the run to the run's last sample); a minute containing
 * part of a gap is "no data" — the minute the gap began in only when it was still forming when the gap was revealed (no sample of
 * a later minute before), as the desk can know it (C5). A no-data minute and a new session (exchange session start) restart the
 * trailing minutes; a no-data minute never enters them. d, u, v = the minute's value ÷ the median (even count: mean of the two
 * middle values) of the same value over the previous ≤ 30 completed minutes since the last restart, the current minute excluded;
 * fewer than 10 such minutes: "warming". Class: Stressed (d < 0.5 and (u > 2 or v > 2)), Thin (d < 0.7), Active (u > 1.5 or
 * v > 1.5), Thick (d > 1.5 and v < 0.75), else Normal; without book samples range-only (every minute from the first bar; a minute
 * without prints is "no data"): Active v > 1.5, Quiet v < 0.5, else Normal. A ratio missing (no median, no value) is "no data"
 * without restarting the trailing minutes. Regime: a class becomes the regime after 2 consecutive minutes meet it. A gap
 * minute or a new session clears the (current) regime: it is none until a class is confirmed again after that restart
 * (td-regime v2); `lastConfirmed` keeps the last confirmed regime as history.
 */
export function regimeMinutes(samples, restartIdx, bars, clockUs) {
  const nowMin = Math.floor(clockUs / 60e6), byMin = new Map(), minOf = tMs => Math.floor(tMs * 1000 / 60e6);
  samples.forEach((x, i) => {
    const m = minOf(x.t); if (m >= nowMin) return;
    const o = byMin.get(m) || { depths: [], upd: 0, sec: 0 }; const d = nearDepthOf(x.levels, 10); if (d != null) o.depths.push(d);
    if (i > 0) { o.upd += x.e || 0; o.sec += (x.t - samples[i - 1].t) / 1000; }
    byMin.set(m, o);
  });
  // Gap minutes (C7) from the restarts; a restart that is only a new session is not a gap (handled below).
  const gapMin = new Set();
  for (const i of restartIdx) {
    const x = samples[i], p = samples[i - 1]; if (!x || !p) continue;
    let from = null, to = x.t;
    if (x.t - p.t > 5000) from = p.t;
    else if (x.image) from = x.t;
    else if (x.e === 0) { let j = i; while (j > 0 && samples[j].e === 0) j--; from = samples[j].t; let k = i; while (samples[k + 1]?.e === 0) k++; to = samples[k].t; }
    else if (sessionStartUs(x.t * 1000) === sessionStartUs(p.t * 1000)) from = x.t; // another restart cause: a gap at the sample
    if (from == null) continue;
    const fm = minOf(from), rm = minOf(x.t);
    if (minOf(p.t) === fm) gapMin.add(fm);
    for (let m = fm + 1; m <= minOf(to); m++) gapMin.add(m);
    gapMin.add(rm);
  }
  const ranges = new Map(bars.filter(b => b.trades && Math.floor(b.start / 60e6) < nowMin).map(b => [Math.floor(b.start / 60e6), b.high - b.low]));
  const book = byMin.size > 0;
  let minutes = [...new Set([...byMin.keys(), ...ranges.keys()])].sort((a, b) => a - b);
  if (!book && minutes.length) { const all = []; for (let m = minutes[0]; m < nowMin; m++) all.push(m); minutes = all; }
  let hist = [], candidate = null, run = 0, regime = null, lastConfirmed = null, session;
  const out = [];
  for (const m of minutes) {
    const s = sessionStartUs(m * 60e6); if (session !== undefined && s !== session) { hist = []; candidate = null; run = 0; regime = null; } session = s;
    const o = byMin.get(m), range = ranges.get(m) ?? (o ? 0 : null);
    let d = null, u = null, v = null, cls;
    if (gapMin.has(m) || (!book && range == null)) { cls = 'no data'; hist = []; regime = null; }
    else {
      const cur = { m, depth: o?.depths.length ? median(o.depths) : null, upd: o?.sec ? o.upd / o.sec : null, range };
      const prev = hist.filter(h => h.m >= m - 30);
      if (prev.length < 10) cls = 'warming';
      else {
        const ratio = (k, val) => { const md = median(prev.map(h => h[k]).filter(x => x != null)); return val == null || !md ? null : val / md; };
        d = book ? ratio('depth', cur.depth) : null; u = book ? ratio('upd', cur.upd) : null; v = ratio('range', range);
        if (!book) cls = v == null ? 'no data' : v > 1.5 ? 'Active' : v < 0.5 ? 'Quiet' : 'Normal';
        else if (d == null || u == null || v == null) cls = 'no data';
        else cls = d < 0.5 && (u > 2 || v > 2) ? 'Stressed' : d < 0.7 ? 'Thin' : u > 1.5 || v > 1.5 ? 'Active' : d > 1.5 && v < 0.75 ? 'Thick' : 'Normal';
      }
      hist.push(cur); while (hist.length && hist[0].m < m - 30) hist.shift();
    }
    if (cls === 'no data') { candidate = null; run = 0; } else if (cls !== 'warming') { if (cls === candidate) run++; else { candidate = cls; run = 1; } }
    if (run >= 2) regime = lastConfirmed = candidate;
    out.push({ minute: m * 60e6, d, u, v, cls, regime, lastConfirmed });
  }
  return out;
}

// ---- TD Reload bands and TD Wall states over heat samples (docs/DEFINITIONS.md #td-reload, #td-wall) ---------------------------
// The harness's own reading, printed by acceptance/looks beside the TD Reload / TD Wall screenshots so the bands and walls can be
// judged (no check compares them: the automated parts are ST-RELOAD / ST-E10). Inputs, as the desk's: heat samples
// { t ms, levels Map tick → [bid, ask] } (the page's 250 ms columns rebuilt from the recording, or a synthetic 250 ms sampling
// for a whole-day scan), the C7 restarts (sample indices), and the tape's prints { t µs, tick, size, side } fed in time order
// before each sample. Market-by-price reading only: the desk's per-order feed (TD Wall's MBO pull rule, TD Reload's "refresh")
// is not re-derived, so a "pulled (MBO)" wall or a refresh label can differ from this list. Fixed tick size (no tick bands).

/** Rolling median of non-negative integer sizes: counts in a Fenwick tree (values clamped to 2^bits − 1). */
export class RollingMedian {
  constructor(bits = 20) { this.size = 1 << bits; this.tree = new Int32Array(this.size + 1); this.n = 0; }
  add(v, d = 1) { let i = Math.min(this.size - 1, Math.max(0, Math.round(v))) + 1; this.n += d; for (; i <= this.size; i += i & -i) this.tree[i] += d; }
  remove(v) { this.add(v, -1); }
  /** The k-th smallest value (1-based). */
  kth(k) { let pos = 0, rem = k; for (let step = this.size; step > 0; step >>= 1) { const nx = pos + step; if (nx <= this.size && this.tree[nx] < rem) { pos = nx; rem -= this.tree[nx]; } } return pos; }
  median() { const n = this.n; if (n <= 0) return null; return n % 2 ? this.kth((n + 1) / 2) : (this.kth(n / 2) + this.kth(n / 2 + 1)) / 2; }
}

export const RELOAD_READING_DEFAULTS = Object.freeze({ range: 20, threshold: 'auto', floor: 20, mult: 3, minutes: 5, minSec: 60, lookback: 1, window: 5, fraction: 0.5, bands: 2, bandWindow: 60, through: 2 });
/**
 * TD Reload per DEFINITIONS#td-reload, evaluated at each sample t (ms). Monitored: ticks within ±range of the mid (rounded).
 * Removal at L: size(t) ≤ max size over (t − lookback, t] (since the last removal at L) − pull threshold; A = that max − size(t);
 * consumed = volume traded at L in (t − 1 s, t] (≤ A), pulled = A − consumed. Reload: the first sample in (t, t + window] with
 * size ≥ size(t) + fraction × A. Band: confirmed at the reload that brings L's reloads within bandWindow to `bands`; ends when a
 * print trades `through` ticks through it ("through"), after bandWindow without a reload ("inactive") or at a restart ("gap").
 * Auto threshold: max(floor, mult × median of the monitored non-empty level sizes sampled once per whole second over the trailing
 * `minutes`), null (warming up) for `minSec` after a restart — as ST-RELOAD's reloadThresholdOf.
 */
export class ReloadReading {
  constructor(o = {}) { this.o = { ...RELOAD_READING_DEFAULTS, ...o }; this.bands = []; this.active = []; this.removals = 0; this.reloads = 0; this.trades = []; this.ti = 0; this.wlo = 0; this.win = new Map(); this.lastT = null; this.thr = null; this.restart(); }
  restart() {
    for (const b of this.active) if (b.end == null) { b.end = 'gap'; b.endAt = this.lastT; }
    this.active = []; this.lv = new Map(); this.rm = new RollingMedian(); this.snaps = []; this.snapHead = 0; this.snapFrom = null; this.lastSnapSec = null;
  }
  /** One print (time order): t µs, price tick, size. */
  trade(t, tick, size) { this.trades.push([t, tick, size]); }
  sample(t, levels, restart = false) {
    const o = this.o, us = t * 1000;
    if (restart && this.lastT != null) this.restart();
    this.lastT = t;
    while (this.ti < this.trades.length && this.trades[this.ti][0] <= us) {
      const [pt, k, q] = this.trades[this.ti++]; this.win.set(k, (this.win.get(k) || 0) + q);
      for (const b of this.active) if (b.end == null && pt > b.from * 1000 && (b.side ? k >= b.tick + o.through : k <= b.tick - o.through)) { b.end = 'through'; b.endAt = t; }
    }
    while (this.wlo < this.ti && this.trades[this.wlo][0] <= us - 1e6) { const [, k, q] = this.trades[this.wlo++], v = (this.win.get(k) || 0) - q; if (v > 0) this.win.set(k, v); else this.win.delete(k); }
    if (this.wlo > 20000) { this.trades.splice(0, this.wlo); this.ti -= this.wlo; this.wlo = 0; }
    const { bb, ba } = bestOfLevels(levels), ticks = [];
    if (bb != null && ba != null) { const mid = Math.round((bb + ba) / 2); for (let k = mid - o.range; k <= mid + o.range; k++) ticks.push(k); }
    const sec = Math.floor(t / 1000) * 1000;
    if (o.threshold === 'auto' && sec !== this.lastSnapSec) {
      this.lastSnapSec = sec; if (this.snapFrom == null) this.snapFrom = t;
      const vals = []; for (const k of ticks) { const l = levels.get(k); if (l) { if (l[0] > 0) vals.push(l[0]); if (l[1] > 0) vals.push(l[1]); } }
      this.snaps.push([t, vals]); for (const v of vals) this.rm.add(v);
      while (this.snapHead < this.snaps.length && this.snaps[this.snapHead][0] <= t - o.minutes * 60e3) { for (const v of this.snaps[this.snapHead][1]) this.rm.remove(v); this.snapHead++; }
      if (this.snapHead > 2000) { this.snaps.splice(0, this.snapHead); this.snapHead = 0; }
    }
    const thr = o.threshold === 'auto' ? (this.snapFrom == null || t - this.snapFrom < o.minSec * 1000 || !this.rm.n ? null : Math.max(o.floor, o.mult * this.rm.median())) : Number(o.threshold);
    this.thr = thr;
    const mon = new Set(ticks), W = o.bandWindow * 1000;
    for (const side of [0, 1]) for (const k of ticks) {
      const key = side + ':' + k; let s = this.lv.get(key);
      if (!s) this.lv.set(key, s = { side, tick: k, samples: [], refFrom: -Infinity, pending: null, reloads: [], rems: [], band: null });
      const size = levels.get(k)?.[side] || 0;
      if (s.pending && t > s.pending.t + o.window * 1000) s.pending = null;
      if (s.pending && size >= s.pending.base + o.fraction * s.pending.A) {
        this.reloads++; s.reloads.push(t); s.pending = null;
        while (s.reloads.length && s.reloads[0] <= t - W) s.reloads.shift();
        if (s.band && s.band.end == null) { s.band.reloads++; s.band.last = t; }
        else if (s.reloads.length >= o.bands) {
          let pulled = 0, consumed = 0; for (const x of s.rems) if (x.t > t - W) { pulled += x.pulled; consumed += x.consumed; }
          s.band = { side, tick: k, from: t, last: t, reloads: s.reloads.length, pulled, consumed, end: null, endAt: null }; this.bands.push(s.band); this.active.push(s.band);
        }
      }
      s.samples.push([t, size]); while (s.samples.length && (s.samples[0][0] <= t - o.lookback * 1000 || s.samples[0][0] < s.refFrom)) s.samples.shift();
      if (thr != null) {
        let max = -Infinity; for (const x of s.samples) if (x[1] > max) max = x[1];
        if (size <= max - thr) {
          const A = max - size, consumed = Math.min(A, this.win.get(k) || 0);
          this.removals++; s.rems.push({ t, pulled: A - consumed, consumed }); while (s.rems.length && s.rems[0].t <= t - W) s.rems.shift();
          s.pending = { t, base: size, A }; s.refFrom = t; s.samples = [[t, size]];
          if (s.band && s.band.end == null) { s.band.pulled += A - consumed; s.band.consumed += consumed; }
        }
      }
    }
    for (const b of this.active) if (b.end == null && t - b.last >= W) { b.end = 'inactive'; b.endAt = t; }
    this.active = this.active.filter(b => b.end == null);
    for (const [key, s] of this.lv) if (!mon.has(s.tick)) { if (!s.band || s.band.end != null) this.lv.delete(key); else { s.samples = []; s.pending = null; } }
  }
  result() { return { bands: this.bands.map(b => ({ ...b })), removals: this.removals, reloads: this.reloads, threshold: this.thr, clock: this.lastT }; }
}

export const WALL_READING_DEFAULTS = Object.freeze({ k: 5, floor: 50, levels: 10, persist: 10, maxDist: 10, hold: 4, pullShare: 0.25, expire: 60 });
/**
 * TD Wall per DEFINITIONS#td-wall, evaluated each whole second s of the sample clock with the book of the last sample at or before
 * s and the prints in (s − 1 s, s]. Threshold per side = max(floor, k × median of the side's best `levels` non-empty sizes). A
 * level within maxDist ticks of the same side's best with size ≥ threshold is a candidate (provisional); confirmed after `persist`
 * seconds of that; a candidate that stops qualifying is dropped. From confirmation: traded = aggressive volume at the level against
 * it (sells into a bid wall, buys into an ask wall; no-side prints counted apart), peak = largest size since it was first a
 * candidate, absorbed = traded ÷ peak; a wall's thr = the threshold at its newest evaluated second (the current one while it is a
 * candidate or active, the one at its end second once it ended). Ends: broken (a print beyond it), pulled (size < pullShare × peak and the fall since the
 * previous second exceeds all volume traded at it in that second — the MBP rule), held (traded ≥ threshold and the best ≥ hold
 * ticks away), expired (farther than 2 × maxDist from the best for `expire` s), gap (restart; candidates are dropped).
 */
export class WallReading {
  constructor(o = {}) { this.o = { ...WALL_READING_DEFAULTS, ...o }; this.walls = []; this.live = new Map(); this.trades = []; this.ti = 0; this.prevT = null; this.nextSec = null; this.levels = new Map(); this.prevSec = null; this.thr = [null, null]; this.id = 0; }
  /** One print (time order): t µs, price tick, size, side (+1 buy, −1 sell, 0 unknown). */
  trade(t, tick, size, side) { this.trades.push([t, tick, size, side]); }
  gap(t) { for (const w of this.live.values()) { if (w.state === 'confirmed') { w.end = 'gap'; w.endAt = t; } else w.dropped = true; } this.live.clear(); this.prevSec = null; }
  sample(t, levels, restart = false) {
    if (this.nextSec == null) this.nextSec = Math.ceil(t / 1000) * 1000;
    if (restart && this.prevT != null) { this.gap(t); this.nextSec = Math.ceil(t / 1000) * 1000; }
    else while (this.nextSec < t) { this.second(this.nextSec, this.levels); this.nextSec += 1000; }
    this.levels = levels; this.prevT = t;
    if (this.nextSec === t) { this.second(t, levels); this.nextSec += 1000; }
  }
  second(s, levels) {
    const o = this.o, lo = (s - 1000) * 1000, hi = s * 1000, by = new Map();
    while (this.ti < this.trades.length && this.trades[this.ti][0] <= lo) this.ti++;
    for (let i = this.ti; i < this.trades.length && this.trades[i][0] <= hi; i++) { const [, k, q, sd] = this.trades[i]; let r = by.get(k); if (!r) by.set(k, r = { buy: 0, sell: 0, unk: 0, any: 0 }); r.any += q; if (sd > 0) r.buy += q; else if (sd < 0) r.sell += q; else r.unk += q; }
    if (this.ti > 20000) { this.trades.splice(0, this.ti); this.ti = 0; }
    const consecutive = this.prevSec === s - 1000, { bb, ba } = bestOfLevels(levels);
    for (const side of [0, 1]) {
      const best = side ? ba : bb; if (best == null) { this.thr[side] = null; continue; }
      const thr = wallThreshold(levels, side, { k: o.k, floor: o.floor, n: o.levels }); this.thr[side] = thr;
      const dist = k => side ? k - best : best - k, sizeAt = k => levels.get(k)?.[side] || 0;
      for (const [key, w] of this.live) {
        if (w.side !== side) continue;
        const size = sizeAt(w.tick), at = by.get(w.tick), d = dist(w.tick);
        if (w.state === 'candidate') {
          if (size >= thr && d >= 0 && d <= o.maxDist) { w.peak = Math.max(w.peak, size); w.prev = size; w.thr = thr; if (s - w.first >= o.persist * 1000) { w.state = 'confirmed'; w.conf = s; } }
          else { this.live.delete(key); w.dropped = true; }
          continue;
        }
        if (at) { w.traded += side ? at.buy : at.sell; w.unknown += at.unk; }
        w.peak = Math.max(w.peak, size);
        let end = null;
        for (const [k, q] of by) if (q.any > 0 && (side ? k > w.tick : k < w.tick)) end = 'broken';
        if (!end && consecutive && size < o.pullShare * w.peak && w.prev - size > (at ? at.any : 0)) end = 'pulled';
        if (!end && w.traded >= thr && d >= o.hold) end = 'held';
        if (!end) { if (Math.abs(d) > 2 * o.maxDist) { w.far ??= s; if (s - w.far >= o.expire * 1000) end = 'expired'; } else w.far = null; }
        w.prev = size; w.thr = thr;
        if (end) { w.end = end; w.endAt = s; this.live.delete(key); }
      }
      for (let d = 0; d <= o.maxDist; d++) {
        const k = side ? best + d : best - d, size = sizeAt(k), key = side + ':' + k;
        if (size >= thr && !this.live.has(key)) { const w = { id: ++this.id, side, tick: k, first: s, conf: null, state: 'candidate', peak: size, traded: 0, unknown: 0, prev: size, far: null, end: null, endAt: null, thr }; this.live.set(key, w); this.walls.push(w); }
      }
    }
    this.prevSec = s; this.clock = s;
  }
  result() {
    const walls = this.walls.filter(w => !(w.dropped && w.state !== 'confirmed')).map(w => ({ id: w.id, side: w.side, tick: w.tick, first: w.first, conf: w.conf, state: w.state, peak: w.peak, traded: w.traded, unknown: w.unknown, absorbed: w.peak > 0 ? w.traded / w.peak : null, end: w.end, endAt: w.endAt, thr: w.thr }));
    return { walls, thr: this.thr.slice(), clock: this.clock ?? null };
  }
}

/**
 * Both readings over one instrument's samples and prints: samples [{ t ms, levels }] in order (the applied ones), restartIdx a
 * Set of sample indices, rows the tape { t µs, tick, size, side } in time order (prints before the first sample − 2 s are skipped).
 */
export function bookReadings(samples, restartIdx, rows, { reload = {}, wall = {} } = {}) {
  const rl = new ReloadReading(reload), wl = new WallReading(wall);
  let j = 0; const first = samples.length ? samples[0].t * 1000 - 2e6 : Infinity;
  while (j < rows.length && rows[j].t < first) j++;
  samples.forEach((x, i) => {
    for (; j < rows.length && rows[j].t <= x.t * 1000; j++) { const r = rows[j]; rl.trade(r.t, r.tick, r.size); wl.trade(r.t, r.tick, r.size, r.side); }
    rl.sample(x.t, x.levels, restartIdx.has(i)); wl.sample(x.t, x.levels, restartIdx.has(i));
  });
  return { reload: rl.result(), wall: wl.result() };
}
