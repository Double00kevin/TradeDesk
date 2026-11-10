// Independent expected values for the chart acceptance suite (scripts/acceptance/checks/charts.mjs), from the documented
// rules only (docs/CHART.md, docs/STUDIES.md, docs/DEFINITIONS.md). Imports nothing from server/ or src/.
// Input: trade rows from ./recording.mjs tapeFrom ({ t, price, size, side }) — every bar builder below works in ticks.
import { toTick, zoneParts, zoneTime, sessionStartUs } from './expect.mjs';
import { maxOf, minOf } from './arrays.mjs';

const newBar = (r, k) => ({ start: r.t, open: k, high: k, low: k, close: k, volume: 0, buy: 0, sell: 0, trades: 0, firstT: r.t, lastT: r.t });
const add = (b, r, k) => { b.close = k; b.high = Math.max(b.high, k); b.low = Math.min(b.low, k); b.volume += r.size; b.trades++; if (r.side > 0) b.buy += r.size; else if (r.side < 0) b.sell += r.size; b.lastT = r.t; };

/** Range bars (docs/CHART.md#bars): close when high − low has reached N; a trade that would exceed N opens the next bar (no gap fill). */
export function rangeBars(rows, tickSize, n) {
  const bars = []; let b = null;
  for (const r of rows) {
    const k = toTick(r.price, tickSize);
    if (!b || b.high - b.low >= n || Math.max(b.high, k) - Math.min(b.low, k) > n) { b = newBar(r, k); bars.push(b); }
    add(b, r, k);
  }
  return bars;
}

/**
 * Renko (docs/CHART.md#bars): bricks of N ticks from the previous brick's close (the first brick from the first trade); a
 * reversal needs 2N; a move of several bricks completes several at once, the bricks between holding no trades. A trade is
 * added to the forming brick before the bricks it completes are closed; the brick after it starts empty. Returns bricks with
 * open / close (brick levels), high / low (traded extremes and the brick's levels), volume, trades; empty bricks have trades 0.
 */
export function renkoBricks(rows, tickSize, n) {
  const bricks = []; let close = null, dir = 0, b = null;
  const open = (t, at) => { b = { start: t, open: at, close: at, high: -Infinity, low: Infinity, volume: 0, buy: 0, sell: 0, trades: 0 }; bricks.push(b); };
  for (const r of rows) {
    const k = toTick(r.price, tickSize);
    if (close === null) { close = k; open(r.t, k); }
    b.high = Math.max(b.high, k); b.low = Math.min(b.low, k); b.volume += r.size; b.trades++; if (r.side > 0) b.buy += r.size; else if (r.side < 0) b.sell += r.size;
    for (;;) {
      const up = dir >= 0 ? close + n : close + 2 * n, down = dir <= 0 ? close - n : close - 2 * n;
      if (k >= up) { b.open = dir < 0 ? close + n : close; b.close = up; b.high = Math.max(b.high, up); close = up; dir = 1; open(r.t, up); }
      else if (k <= down) { b.open = dir > 0 ? close - n : close; b.close = down; b.low = Math.min(b.low, down); close = down; dir = -1; open(r.t, down); }
      else break;
    }
  }
  return bricks;
}

/**
 * Vol bars target / reversal (docs/CHART.md#bars): a bar grows until high − low ≥ target; from then the first trade `reversal`
 * ticks back from the most recent extreme (after a new high: ≤ high − reversal; after a new low: ≥ low + reversal) opens the
 * next bar. Before the target no reversal closes it.
 */
export function volBars(rows, tickSize, target, reversal) {
  const bars = []; let b = null, ext = 0;
  for (const r of rows) {
    const k = toTick(r.price, tickSize);
    if (!b || (b.high - b.low >= target && ((ext > 0 && k <= b.high - reversal) || (ext < 0 && k >= b.low + reversal)))) { b = newBar(r, k); bars.push(b); ext = 0; add(b, r, k); continue; }
    if (k > b.high) ext = 1; else if (k < b.low) ext = -1;
    add(b, r, k);
  }
  return bars;
}

/**
 * Point and figure, high/low method (docs/CHART.md#bars): boxes of `box` ticks aligned at tick 0; the first column's direction
 * from the first trade a whole box away from the first box; X extends on a higher box and reverses when a trade is ≥ `reversal`
 * boxes below its top (O mirrors); the reversing trade starts the new column one box beyond the previous extreme. open / close
 * = first / last box edge by direction, high / low = the extreme boxes' edges (ticks), volume / trades = the column's trades.
 */
export function pnfColumns(rows, tickSize, box, reversal) {
  const cols = []; let c = null;
  const shape = () => { c.low = c.bottom * box; c.high = (c.top + 1) * box - 1; if (c.dir >= 0) { c.open = c.low; c.close = c.high; } else { c.open = c.high; c.close = c.low; } };
  for (const r of rows) {
    const k = Math.floor(toTick(r.price, tickSize) / box);
    if (!c) { c = { start: r.t, dir: 0, top: k, bottom: k, volume: 0, trades: 0 }; cols.push(c); }
    else if (c.dir === 0) { if (k > c.top) { c.dir = 1; c.top = k; } else if (k < c.bottom) { c.dir = -1; c.bottom = k; } }
    else if (c.dir > 0) { if (k > c.top) c.top = k; else if (k <= c.top - reversal) { c = { start: r.t, dir: -1, top: c.top - 1, bottom: k, volume: 0, trades: 0 }; cols.push(c); } }
    else { if (k < c.bottom) c.bottom = k; else if (k >= c.bottom + reversal) { c = { start: r.t, dir: 1, top: k, bottom: c.bottom + 1, volume: 0, trades: 0 }; cols.push(c); } }
    c.volume += r.size; c.trades++; shape();
  }
  return cols;
}

/** Countdown of a forming time bar (docs/CHART.md#markers): m:ss / h:mm:ss left by the data clock, "ended" once passed. */
export function countdownText(barStartUs, periodSec, clockUs) {
  const left = barStartUs + periodSec * 1e6 - clockUs; if (left <= 0) return 'ended';
  const s = Math.ceil(left / 1e6), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60, p = x => String(x).padStart(2, '0');
  return h ? h + ':' + p(m) + ':' + p(ss) : m + ':' + p(ss);
}

// ---- conventional studies (docs/STUDIES.md "Conventional inventory": ticks in, ticks out) ---------------------------------------
export function sma(xs, n) { return xs.map((_, i) => { if (i < n - 1) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) { if (xs[j] == null) return null; s += xs[j]; } return s / n; }); }
/** EMA k = 2/(n+1), seeded with the first value, reported from the n-th (docs/STUDIES.md). */
export function ema(xs, n) { const k = 2 / (n + 1); let e = null; return xs.map((x, i) => { e = e == null ? x : e + k * (x - e); return i >= n - 1 ? e : null; }); }
export function wma(xs, n) { const d = n * (n + 1) / 2; return xs.map((_, i) => { if (i < n - 1) return null; let s = 0; for (let j = 0; j < n; j++) s += xs[i - n + 1 + j] * (j + 1); return s / d; }); }
/** RSI, Wilder: averages seeded by the first n changes, then (prev·(n−1)+x)/n; no gains and no losses → 50. */
export function rsi(xs, n) {
  const out = xs.map(() => null); let g = 0, l = 0;
  for (let i = 1; i < xs.length; i++) {
    const d = xs[i] - xs[i - 1], up = Math.max(0, d), dn = Math.max(0, -d);
    if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; } else continue; }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    out[i] = g === 0 && l === 0 ? 50 : l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
/** Bollinger: SMA ± mult × population σ over n. */
export function bollinger(xs, n, mult = 2) {
  const mid = sma(xs, n);
  return xs.map((_, i) => { if (mid[i] == null) return null; let v = 0; for (let j = i - n + 1; j <= i; j++) v += (xs[j] - mid[i]) ** 2; const sd = Math.sqrt(v / n); return { mid: mid[i], upper: mid[i] + mult * sd, lower: mid[i] - mult * sd }; });
}
/** Momentum x − x[n]; ROC (x − x[n]) / x[n] × 100. */
export const momentum = (xs, n) => xs.map((x, i) => i >= n ? x - xs[i - n] : null);
export const roc = (xs, n) => xs.map((x, i) => i >= n && xs[i - n] ? (x - xs[i - n]) / xs[i - n] * 100 : null);
/** Donchian: highest high / lowest low over n, middle the mean. */
export const donchian = (bars, n) => bars.map((_, i) => { if (i < n - 1) return null; let hh = -Infinity, ll = Infinity; for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, bars[j].high); ll = Math.min(ll, bars[j].low); } return { upper: hh, lower: ll, middle: (hh + ll) / 2 }; });
/** Williams %R −100 (HH − C)/(HH − LL) over n; null when HH = LL. */
export const williams = (bars, n) => bars.map((b, i) => { if (i < n - 1) return null; let hh = -Infinity, ll = Infinity; for (let j = i - n + 1; j <= i; j++) { hh = Math.max(hh, bars[j].high); ll = Math.min(ll, bars[j].low); } return hh === ll ? null : -100 * (hh - b.close) / (hh - ll); });

// ---- VWAP, deep delta, sessions --------------------------------------------------------------------------------------------------
/** VWAP (ticks) of rows with fromUs ≤ t < toUs, and the volume-weighted population σ. */
export function vwapOf(rows, tickSize, fromUs, toUs = Infinity) {
  let q = 0, pq = 0, p2q = 0; for (const r of rows) { if (r.t < fromUs || r.t >= toUs) continue; const k = toTick(r.price, tickSize); q += r.size; pq += k * r.size; p2q += k * k * r.size; }
  if (!q) return null; const v = pq / q; return { vwap: v, sigma: Math.sqrt(Math.max(0, p2q / q - v * v)), volume: q };
}
/**
 * Deep Delta size ranges (docs/STUDIES.md#deep-delta) of one bar's rows: unit volume (±size per print), aggregated orders
 * (consecutive prints with the same time and side are one order, its size decides, ±size) or trades (±1); [min, max), 0 = open.
 */
export function deepDelta(rows, ranges, unit = 'volume') {
  const units = [];
  if (unit === 'aggregate') { for (const r of rows) { const last = units.at(-1); if (last && last.t === r.t && last.side === r.side) last.size += r.size; else units.push({ t: r.t, side: r.side, size: r.size }); } }
  else for (const r of rows) units.push({ t: r.t, side: r.side, size: r.size });
  return ranges.map(([min, max]) => { let d = 0, unknown = 0; for (const u of units) { if (u.size < min || (max > 0 && u.size >= max)) continue; const w = unit === 'trades' ? 1 : u.size; if (u.side > 0) d += w; else if (u.side < 0) d -= w; else unknown += w; } return { delta: d, unknown }; });
}
/** First touch after `fromUs` (docs/CHART.md#drawings reward / risk): which of target / stop traded first in the tape (ticks). */
export function firstTouch(rows, tickSize, fromUs, { target, stop, long }) {
  for (const r of rows) {
    if (r.t < fromUs) continue; const k = toTick(r.price, tickSize);
    const hitT = long ? k >= target : k <= target, hitS = long ? k <= stop : k >= stop;
    if (hitT) return { first: 'target', t: r.t, tick: k }; if (hitS) return { first: 'stop', t: r.t, tick: k };
  }
  return { first: null, t: null };
}
/** Volume profile of a time / price box (docs/CHART.md#drawings): trades with t in [t0, t1) and tick in [k0, k1]; POC lower on ties. */
export function boxProfile(rows, tickSize, t0, t1, k0, k1) {
  const m = new Map(); let total = 0;
  for (const r of rows) { if (r.t < t0 || r.t >= t1) continue; const k = toTick(r.price, tickSize); if (k < k0 || k > k1) continue; m.set(k, (m.get(k) || 0) + r.size); total += r.size; }
  let poc = null, max = -1; for (const k of [...m.keys()].sort((a, b) => a - b)) if (m.get(k) > max) { max = m.get(k); poc = k; }
  return { total, poc, rows: m };
}
/** Chicago wall-clock µs of the same trading day as `us` at hh:mm. */
export function sameDayAt(us, h, mi, zone = 'America/Chicago') { const p = zoneParts(us, zone); return zoneTime({ y: p.y, m: p.m, d: p.d, h, mi, s: 0 }, zone); }
export { sessionStartUs };

// ---- context and own studies (docs/STUDIES.md#context-studies, docs/DEFINITIONS.md) -------------------------------------------
/** Swing Point (left L, right R; strict): last confirmed swing high / low at bar n−1 (confirmed at j + R ≤ n − 1). Bars: { high, low }. */
export function lastConfirmedSwings(bars, left = 3, right = 3) {
  let high = null, low = null; const n = bars.length;
  for (let j = left; j + right <= n - 1; j++) {
    let isH = true, isL = true;
    for (let k = j - left; k <= j + right; k++) { if (k === j) continue; if (!(bars[j].high > bars[k].high)) isH = false; if (!(bars[j].low < bars[k].low)) isL = false; }
    if (isH) high = bars[j].high; if (isL) low = bars[j].low;
  }
  return { high, low };
}
/** Speed of Tape: prints / s and contracts / s over (t − W, t], t = the bar's last print. */
export function tapeSpeedAt(rows, t, windowSec) { let n = 0, v = 0; for (const r of rows) { if (r.t > t - windowSec * 1e6 && r.t <= t) { n++; v += r.size; } } return { prints: n / windowSec, volume: v / windowSec }; }
/** TD Effort (DEFINITIONS F08.07): E = volume ÷ max(1, |close − open| ticks); z = E ÷ mean E of the previous N bars; direction by |Δ| share. */
export function tdEffort(bars, tickSize, { n = 20, share = 0.2 } = {}) {
  const E = bars.map(b => b.volume / Math.max(1, Math.abs(Math.round(b.close / tickSize) - Math.round(b.open / tickSize))));
  return bars.map((b, i) => { const prev = i >= n ? E.slice(i - n, i) : null, mean = prev ? prev.reduce((a, x) => a + x, 0) / n : null; const sided = b.buy + b.sell, d = b.buy - b.sell;
    return { effort: E[i], z: mean ? E[i] / mean : null, dir: sided && Math.abs(d) / sided >= share ? Math.sign(d) : 0 }; });
}
/** TD Pace & Pressure rate and pressure at evaluation second t: r = volume in (t − W, t] ÷ W; P = (buy − sell) ÷ (buy + sell), null without sides. */
export function paceAt(rows, t, w = 10) { let v = 0, b = 0, s = 0; for (const r of rows) { if (r.t > t - w * 1e6 && r.t <= t) { v += r.size; if (r.side > 0) b += r.size; else if (r.side < 0) s += r.size; } } return { r: v / w, P: b + s ? (b - s) / (b + s) : null }; }

// ---- footprint, statistics, resets (docs/STUDIES.md#footprint, #bar-statistics, #session-reset) --------------------------------
/** Footprint cells of a bar's rows grouped into rows of n ticks (anchored at tick 0), optionally only prints / aggressive orders ≥ minSize. Map row → [sell, buy, none]. */
export function footprintCells(rows, tickSize, n = 1, { minSize = 0, unit = 'print' } = {}) {
  let use = rows;
  if (minSize > 0) {
    if (unit === 'order') { const groups = []; for (const r of rows) { const g = groups.at(-1); if (g && g.t === r.t && g.side === r.side) { g.rows.push(r); g.size += r.size; } else groups.push({ t: r.t, side: r.side, size: r.size, rows: [r] }); } use = groups.filter(g => g.size >= minSize).flatMap(g => g.rows); }
    else use = rows.filter(r => r.size >= minSize);
  }
  const m = new Map(); for (const r of use) { const k = Math.floor(toTick(r.price, tickSize) / n) * n, c = m.get(k) || [0, 0, 0]; if (r.side < 0) c[0] += r.size; else if (r.side > 0) c[1] += r.size; else c[2] += r.size; m.set(k, c); }
  return { cells: m, contracts: use.reduce((a, r) => a + r.size, 0), prints: use.length };
}
/** Diagonal imbalances (docs/STUDIES.md#footprint): buy at r when ask(r) ≥ ratio × bid(r − n), sell at r when bid(r) ≥ ratio × ask(r + n); min; zero opposite counts at min × ratio; stacked ≥ k rows one row apart. */
export function imbalances(cells, n, { ratio = 3, min = 5, stacked = 3 } = {}) {
  const buy = [], sell = [];
  for (const [k, [bid, ask]] of cells) {
    const below = cells.get(k - n)?.[0] ?? 0, above = cells.get(k + n)?.[1] ?? 0;
    if (ask > 0 && ask >= min && (below > 0 ? ask >= ratio * below : ask >= min * ratio)) buy.push(k);
    if (bid > 0 && bid >= min && (above > 0 ? bid >= ratio * above : bid >= min * ratio)) sell.push(k);
  }
  buy.sort((a, b) => a - b); sell.sort((a, b) => a - b);
  const runs = ks => { const out = []; let s = null, p = null; for (const k of ks) { if (p !== null && k === p + n) { p = k; continue; } if (s !== null && (p - s) / n + 1 >= stacked) out.push([s, p]); s = p = k; } if (s !== null && (p - s) / n + 1 >= stacked) out.push([s, p]); return out; };
  return { buy, sell, stackedBuy: runs(buy), stackedSell: runs(sell) };
}
/** Close of trade (docs/STUDIES.md#bar-statistics): net delta from the first (or last) print at the bar's high / low through its last print; % of those prints' volume. */
export function cot(rows, from = 'first') {
  if (!rows.length) return null;
  const hi = maxOf(rows, r => r.price), lo = minOf(rows, r => r.price);
  const at = p => { let j = -1; for (let i = 0; i < rows.length; i++) if (rows[i].price === p) { j = i; if (from === 'first') break; } return j; };
  const part = j => { let d = 0, v = 0; for (let i = j; i < rows.length; i++) { d += rows[i].side > 0 ? rows[i].size : rows[i].side < 0 ? -rows[i].size : 0; v += rows[i].size; } return { cot: d, pct: v ? d / v * 100 : null }; };
  const h = part(at(hi)), l = part(at(lo));
  return { cotHigh: h.cot, cotHighPct: h.pct, cotLow: l.cot, cotLowPct: l.pct };
}
