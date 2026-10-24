// Heatmap display rules (F12.01, F12.02, F12.05; docs/HEATMAP.md). Pure functions over decoded heat columns, shared
// by the chart renderer and the tests: settings reader, palettes, per-level value with side / depth / price-row /
// filter rules, time aggregation, intensity scale with its saturation, the legend text, and the coverage of the
// recorded depth (what the series holds, where it has gaps, and which resolution is used).
//
// Heat columns ({ t ms, k, r: [tick, bid, ask]…, e, s }) come from the server's HeatSeries: market-by-price sizes
// inside the MBP book's range (implied included) and market-by-order sizes beyond it when the order book is ready.
// Fine columns (250 ms) are kept for the last 30 minutes, coarse ones (2 s) for the whole session (server/desk/market.mjs).

import { HeatCursor, heatLevelSource } from './heatmap.mjs';
import { heatGaps, REGIME_DEFAULTS } from './regime.mjs';
import { selectKth } from './tapeflow.mjs';

/** Palettes: colour stops from low to high intensity. 'theme' uses the theme's heat1…heat6 colours. */
export const HEAT_PALETTES = {
  theme: { label: 'Theme (heat colours)', stops: null },
  thermal: { label: 'Thermal (blue → yellow → white)', stops: ['#0b1a4a', '#1f4fa8', '#2bb3c0', '#f2e14a', '#ff8a1f', '#ffffff'] },
  mono: { label: 'Monochrome (dark → white)', stops: ['#1a1a1a', '#555555', '#8a8a8a', '#c0c0c0', '#e6e6e6', '#ffffff'] },
  viridis: { label: 'Viridis-like (purple → green → yellow)', stops: ['#440154', '#3b528b', '#21918c', '#5ec962', '#b5de2b', '#fde725'] },
  sides: { label: 'By side (bid green / ask red, brightness = size)', stops: null, sided: true },
};
export const HEAT_DEFAULTS = Object.freeze({
  enabled: false, contrast: 1, opacity: 0.9,
  palette: 'theme', scale: 'log', saturation: 'auto', satPct: 98.5, satFixed: 500,
  sides: 'bidFirst', minSize: 0, filterMode: 'hide', maxSize: 0, depthTicks: 0, priceRows: 1,
  timeRes: 'auto', timeAgg: 'max', legend: true, coverage: true, regime: true, book: 'all',
  smoothing: 'none', smoothN: 3,
  flow: { depthTicks: 10, side: 'both', reset: 'session', decaySec: 0, anchorUs: 0, series: 'net' },
});
const TIME_RES = ['auto', 'fine', 'coarse', '5s', '15s', '60s'];
const pick = (v, list, d) => (list.includes(v) ? v : d);
const num = (v, lo, hi, d, problems, name) => {
  if (v == null) return d;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) { problems.push(name + ' ' + String(v) + ' is outside ' + lo + '–' + hi + ': ' + d + ' used'); return d; }
  return n;
};

/** A saved or older heatmap setting brought to the current shape: { settings, problems } (problems name what was replaced). */
export function readHeatSettings(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {}, p = [], D = HEAT_DEFAULTS;
  const f = r.flow && typeof r.flow === 'object' ? r.flow : {};
  const settings = {
    enabled: r.enabled === true,
    contrast: num(r.contrast, 0.1, 10, D.contrast, p, 'contrast'), opacity: num(r.opacity, 0.05, 1, D.opacity, p, 'opacity'),
    palette: pick(r.palette, Object.keys(HEAT_PALETTES), D.palette), scale: pick(r.scale, ['log', 'sqrt', 'linear'], D.scale),
    saturation: pick(r.saturation, ['auto', 'fixed'], D.saturation), satPct: num(r.satPct, 50, 100, D.satPct, p, 'saturation percentile'), satFixed: num(r.satFixed, 1, 1e9, D.satFixed, p, 'saturation size'),
    sides: pick(r.sides, ['bidFirst', 'sum', 'max', 'bid', 'ask'], D.sides), minSize: num(r.minSize, 0, 1e9, D.minSize, p, 'minimum size'), filterMode: pick(r.filterMode, ['hide', 'remove'], D.filterMode),
    maxSize: num(r.maxSize, 0, 1e9, D.maxSize, p, 'maximum size'), depthTicks: Math.round(num(r.depthTicks, 0, 10000, D.depthTicks, p, 'depth limit')), priceRows: Math.round(num(r.priceRows, 1, 1000, D.priceRows, p, 'price row size')),
    timeRes: pick(r.timeRes, TIME_RES, D.timeRes), timeAgg: pick(r.timeAgg, ['max', 'mean', 'last'], D.timeAgg),
    legend: r.legend !== false, coverage: r.coverage !== false, regime: r.regime !== false,
    // Which book's levels are drawn (server-residuals): all, MBP only or MBO only, by each column's recorded MBP range (heatLevelSource).
    book: pick(r.book, ['all', 'mbp', 'mbo'], D.book),
    smoothing: pick(r.smoothing, ['none', 'ema', 'sma'], D.smoothing), smoothN: Math.round(num(r.smoothN, 2, 200, D.smoothN, p, 'smoothing length')),
    flow: { depthTicks: Math.round(num(f.depthTicks, 1, 400, D.flow.depthTicks, p, 'flow depth')), side: pick(f.side, ['both', 'bid', 'ask'], D.flow.side),
      reset: pick(f.reset, ['session', 'none', 'anchor'], D.flow.reset), series: pick(f.series, ['net', 'added', 'removed', 'executed', 'unknown'], 'net'), decaySec: num(f.decaySec, 0, 86400, D.flow.decaySec, p, 'decay half-life'), anchorUs: Number.isFinite(Number(f.anchorUs)) ? Number(f.anchorUs) : 0 },
  };
  if (settings.maxSize && settings.maxSize < settings.minSize) { p.push('maximum size below the minimum: maximum off'); settings.maxSize = 0; }
  return { settings, problems: p };
}

/** The value drawn for one level (before filters) under the side rule. */
export function levelValue(b, a, sides) {
  switch (sides) {
    case 'sum': return b + a;
    case 'max': return Math.max(b, a);
    case 'bid': return b;
    case 'ask': return a;
    default: return b || a; // bidFirst: a level holds one side in a normal book; when both are present the bid is shown (built behaviour)
  }
}

/** Best bid / ask of a decoded column (null when a side is missing). */
export function bestOf(levels) {
  let bb = null, ba = null;
  for (const [tick, [b, a]] of levels) { if (b > 0 && (bb == null || tick > bb)) bb = tick; if (a > 0 && (ba == null || tick < ba)) ba = tick; }
  return { bid: bb, ask: ba };
}

/**
 * Rows of one decoded column after the display rules: depth limit (levels within depthTicks of the column's own best
 * bid on the bid side / best ask on the ask side; 0 = all), price rows (priceRows ticks summed into one row keyed by its
 * lowest tick), side rule, and the size filter. Returns { rows: [[rowTick, value, filtered, side]…], removed } (side 1 bid / −1 ask, the larger) — `filtered`
 * true marks a row below/above the filter in 'hide' mode (kept for the scale, drawn transparent); 'remove' drops it.
 * Rows come in price order (ascending row tick), whatever order the column's encoding left the decoded levels in: a full
 * book and the same book reached through delta columns draw the same image (adjacent rows can share a boundary pixel row;
 * the later-drawn one owns it — fix/browser-heap-growth).
 */
export function projectColumn(levels, s, column = null) {
  const best = s.depthTicks > 0 ? bestOf(levels) : null;
  const rows = new Map(), book = s.book && s.book !== 'all' ? s.book : null;
  for (const [tick, [b0, a0]] of levels) {
    if (book && heatLevelSource(column, tick) !== book) continue; // book projection: the column's own recorded MBP range decides (no column = all MBP)
    let b = b0, a = a0;
    if (best) {
      if (b && (best.bid == null || tick < best.bid - s.depthTicks + 1)) b = 0;
      if (a && (best.ask == null || tick > best.ask + s.depthTicks - 1)) a = 0;
    }
    if (!b && !a) continue;
    const row = s.priceRows > 1 ? Math.floor(tick / s.priceRows) * s.priceRows : tick;
    const cur = rows.get(row);
    if (cur) { cur[0] += b; cur[1] += a; } else rows.set(row, [b, a]);
  }
  const out = []; let removed = 0;
  for (const [row, [b, a]] of rows) {
    const v = levelValue(b, a, s.sides);
    if (!(v > 0)) continue;
    const outside = (s.minSize > 0 && v < s.minSize) || (s.maxSize > 0 && v > s.maxSize);
    if (outside && s.filterMode === 'remove') { removed++; continue; }
    out.push([row, v, outside, s.sides === 'ask' || (s.sides !== 'bid' && a > b) ? -1 : 1]);
  }
  out.sort((x, y) => x[0] - y[0]);
  return { rows: out, removed };
}

/** Columns to draw for a visible span: fine (250 ms, last 30 min) or coarse (2 s, whole session), and the bucket size. */
export function chooseResolution(s, spanUs, store) {
  const fineOk = store.fine.length > 0, coarseOk = store.coarse.length > 0;
  const fixed = { '5s': 5000, '15s': 15000, '60s': 60000 }[s.timeRes] || 0;
  let which = s.timeRes === 'fine' ? 'fine' : s.timeRes === 'coarse' ? 'coarse' : fixed ? (fixed < store.coarseRes && fineOk ? 'fine' : 'coarse') : spanUs < 30 * 60e6 && fineOk ? 'fine' : 'coarse';
  if (which === 'fine' && !fineOk) which = 'coarse'; if (which === 'coarse' && !coarseOk) which = 'fine';
  const res = which === 'fine' ? store.fineRes : store.coarseRes;
  return { which, cols: which === 'fine' ? store.fine : store.coarse, base: which === 'fine' ? store.fineBase : store.coarseBase, resMs: res, bucketMs: Math.max(res, fixed) };
}

/**
 * Decode columns over [t0Ms, t1Ms] (starting at the keyframe before t0) and aggregate them into time buckets of
 * bucketMs: per row, 'max' | 'mean' (over the bucket's columns, absent = 0) | 'last'. One column per bucket
 * otherwise. Returns [{ t, t1, rows: Map row → [value, filtered, side], n }] with rows already projected (projectColumn).
 */
export function aggregate(cols, t0Ms, t1Ms, bucketMs, resMs, s) {
  let lo = 0, hi = cols.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cols[mid].t <= t0Ms) lo = mid; else hi = mid - 1; }
  let start = lo; while (start > 0 && !cols[start].k) start--;
  const cursor = new HeatCursor(), out = [];
  let cur = null;
  for (let i = start; i < cols.length; i++) {
    const col = cols[i]; const levels = cursor.apply(col);
    if (col.t > t1Ms) break;
    const next = i + 1 < cols.length ? cols[i + 1].t : col.t + resMs;
    if (next < t0Ms && col.t < t0Ms) continue;
    const proj = projectColumn(levels, s, col);
    const key = bucketMs > resMs ? Math.floor(col.t / bucketMs) * bucketMs : col.t;
    if (!cur || cur.t !== key) {
      if (cur) out.push(finish(cur, s.timeAgg));
      cur = { t: key, t1: bucketMs > resMs ? key + bucketMs : next, n: 0, acc: new Map(), removed: 0 };
    }
    cur.n++; cur.removed += proj.removed; if (bucketMs <= resMs) cur.t1 = next;
    for (const [row, v, filtered, side] of proj.rows) {
      const a = cur.acc.get(row);
      if (!a) cur.acc.set(row, { max: v, sum: v, last: v, lastN: cur.n, filtered, side });
      else { if (v > a.max) { a.max = v; a.side = side; } a.sum += v; a.last = v; a.lastN = cur.n; a.filtered = a.filtered && filtered; }
    }
  }
  if (cur) out.push(finish(cur, s.timeAgg));
  return out;
}
function finish(b, how) {
  const rows = new Map();
  for (const [row, a] of b.acc) {
    const v = how === 'mean' ? a.sum / b.n : how === 'last' ? (a.lastN === b.n ? a.last : 0) : a.max;
    if (v > 0) rows.set(row, [v, a.filtered, a.side]);
  }
  return { t: b.t, t1: b.t1, rows, n: b.n, removed: b.removed };
}

/**
 * Intensity scale: the saturation size (values at or above it get the top colour) and value → level 1…255. Auto: the
 * satPct percentile of the visible values ÷ contrast ('remove'd values are not in it; 'hide'd ones are). Fixed: the
 * set size ÷ contrast.
 */
export function heatScale(values, s) {
  let sat;
  if (s.saturation === 'fixed') sat = s.satFixed / Math.max(0.1, s.contrast);
  else {
    if (!values.length) return null;
    const v = [...values].sort((a, b) => a - b);
    sat = v[Math.min(v.length - 1, Math.floor(v.length * s.satPct / 100))] / Math.max(0.1, s.contrast);
  }
  sat = Math.max(1, sat);
  const f = s.scale === 'linear' ? x => x / sat : s.scale === 'sqrt' ? x => Math.sqrt(x / sat) : x => Math.log1p(x) / Math.log1p(sat);
  return { sat, level: v => Math.min(255, Math.max(1, Math.round(255 * f(v)))) };
}

/**
 * heatScale over the first n values of a Float64Array (reordered in place): the same saturation and level function, with the
 * percentile found by selection instead of a full sort.
 * @param {Float64Array} buf @param {number} n
 */
export function heatScaleOf(buf, n, s) {
  let sat;
  if (s.saturation === 'fixed') sat = s.satFixed / Math.max(0.1, s.contrast);
  else {
    if (!n) return null;
    sat = selectKth(buf, n, Math.min(n - 1, Math.floor(n * s.satPct / 100))) / Math.max(0.1, s.contrast);
  }
  sat = Math.max(1, sat);
  const f = s.scale === 'linear' ? x => x / sat : s.scale === 'sqrt' ? x => Math.sqrt(x / sat) : x => Math.log1p(x) / Math.log1p(sat);
  return { sat, level: v => Math.min(255, Math.max(1, Math.round(255 * f(v)))) };
}

/** Row flags of HeatFrames' compact frames. */
export const HEAT_ROW_FILTERED = 1, HEAT_ROW_ASK = 2;

/**
 * aggregate() kept between calls (the chart's heatmap redraws on every new column and view change). frames() returns the
 * frames aggregate(cols, t0Ms, t1Ms, bucketMs, resMs, s) returns, in a compact form: { t, t1, n, removed, keys: Int32Array,
 * vals: Float64Array, flags: Uint8Array (HEAT_ROW_FILTERED, HEAT_ROW_ASK) }, rows in the order of aggregate's Map — every
 * row in rowLo…rowHi (the ones a chart can draw or scale by) and possibly others of the kept tick window, which the caller
 * skips (tests/desk-perf-live-render.test.mjs compares them). Each column is decoded and projected once (kept per column object,
 * rows of a tick window around the asked range); single-column frames and complete buckets are kept as made. A column's
 * decoded state does not depend on where decoding starts (it starts at the latest keyframe at or before it, or at the
 * first column when there is none — as aggregate's walk from the keyframe before t0), so the kept projections are exact.
 */
export class HeatFrames {
  constructor() { this.key = ''; this.lo = 0; this.hi = -1; this.proj = new Map(); this.gen = 0; this.cols = null; this.cursor = null; this.cursorAt = -1; this.cursorCol = null; this.buckets = new Map(); this.stats = { calls: 0, projected: 0 }; }
  /** @param {any[]} cols @param {number} t0Ms @param {number} t1Ms @param {number} bucketMs @param {number} resMs @param {any} s @param {number} [rowLo] @param {number} [rowHi] */
  frames(cols, t0Ms, t1Ms, bucketMs, resMs, s, rowLo = -Infinity, rowHi = Infinity) {
    this.stats.calls++;
    const key = [s.depthTicks, s.priceRows, s.sides, s.minSize, s.maxSize, s.filterMode, s.book, s.timeAgg, bucketMs, resMs].join('|');
    if (key !== this.key || rowLo < this.lo || rowHi > this.hi) {
      // Another projection, or a range outside the kept window: a new window with room around the asked range.
      const m = Number.isFinite(rowHi - rowLo) ? Math.max(64, rowHi - rowLo) : 0;
      this.key = key; this.lo = rowLo - m; this.hi = rowHi + m; this.proj.clear(); this.buckets.clear();
    }
    if (cols !== this.cols) { this.cols = cols; this.cursor = null; this.cursorCol = null; this.buckets.clear(); }
    const gen = ++this.gen, out = [];
    if (!cols.length) return out;
    let lo = 0, hi = cols.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cols[mid].t <= t0Ms) lo = mid; else hi = mid - 1; }
    let start = lo; while (start > 0 && !cols[start].k) start--;
    const single = bucketMs <= resMs;
    let cur = null;
    for (let i = start; i < cols.length; i++) {
      const col = cols[i];
      if (col.t > t1Ms) break;
      const next = i + 1 < cols.length ? cols[i + 1].t : col.t + resMs;
      if (next < t0Ms && col.t < t0Ms) continue;
      const bkey = single ? col.t : Math.floor(col.t / bucketMs) * bucketMs;
      if (!cur || cur.t !== bkey) {
        if (cur) out.push(this.finish(cur, s));
        // A complete bucket kept from an earlier call (bucketed time resolution): same first and last column, closed by a
        // column of the next bucket that is not past t1.
        if (!single) {
          const kept = this.buckets.get(bkey);
          if (kept && kept.first === col && i + kept.n < cols.length && cols[i + kept.n - 1] === kept.last && cols[i + kept.n].t <= t1Ms && Math.floor(cols[i + kept.n].t / bucketMs) * bucketMs !== bkey) {
            kept.gen = gen; out.push(kept.frame); i += kept.n - 1; cur = null; continue;
          }
        }
        cur = { t: bkey, t1: single ? next : bkey + bucketMs, n: 0, removed: 0, cols: [], first: col, i };
      }
      const p = this.projection(cols, i, s, gen);
      cur.n++; cur.removed += p.removed; if (single) cur.t1 = next; cur.cols.push(p);
      cur.last = col; cur.end = i;
    }
    if (cur) out.push(this.finish(cur, s, true));
    // Forget columns and buckets not used lately (the kept set follows the view).
    if (this.proj.size > 2 * out.length + 2000) for (const [c, p] of this.proj) if (p.gen < gen) this.proj.delete(c);
    if (this.buckets.size > 2 * out.length + 200) for (const [k, b] of this.buckets) if (b.gen < gen) this.buckets.delete(k);
    return out;
  }
  /** A frame from its columns' projections (aggregate's finish); single columns and complete buckets are kept. */
  finish(cur, s, last = false) {
    if (cur.n === 1) {
      const p = cur.cols[0];
      if (!p.frame || p.frame.t1 !== cur.t1 || p.frame.t !== cur.t) p.frame = { t: cur.t, t1: cur.t1, n: 1, removed: p.removed, keys: p.keys, vals: p.vals, flags: p.flags };
      return p.frame;
    }
    // Several columns: per row max / mean / last, in first-appearance order (aggregate's acc Map).
    const acc = new Map();
    cur.cols.forEach((p, k) => {
      const n = k + 1;
      for (let j = 0; j < p.keys.length; j++) {
        const row = p.keys[j], v = p.vals[j], filtered = (p.flags[j] & HEAT_ROW_FILTERED) !== 0, side = p.flags[j] & HEAT_ROW_ASK ? -1 : 1, a = acc.get(row);
        if (!a) acc.set(row, { max: v, sum: v, last: v, lastN: n, filtered, side });
        else { if (v > a.max) { a.max = v; a.side = side; } a.sum += v; a.last = v; a.lastN = n; a.filtered = a.filtered && filtered; }
      }
    });
    const keys = [], vals = [], flags = [];
    for (const [row, a] of acc) {
      const v = s.timeAgg === 'mean' ? a.sum / cur.n : s.timeAgg === 'last' ? (a.lastN === cur.n ? a.last : 0) : a.max;
      if (v > 0) { keys.push(row); vals.push(v); flags.push((a.filtered ? HEAT_ROW_FILTERED : 0) | (a.side < 0 ? HEAT_ROW_ASK : 0)); }
    }
    const frame = { t: cur.t, t1: cur.t1, n: cur.n, removed: cur.removed, keys: Int32Array.from(keys), vals: Float64Array.from(vals), flags: Uint8Array.from(flags) };
    // Kept when complete: closed by the next bucket (not the last frame) and not cut at t0 (its first column is the bucket's first).
    const bucketMs = cur.t1 - cur.t;
    if (!last && (cur.i === 0 || Math.floor(this.cols[cur.i - 1].t / bucketMs) * bucketMs !== cur.t)) this.buckets.set(cur.t, { first: cur.first, last: cur.last, n: cur.n, frame, gen: this.gen });
    return frame;
  }
  /** Column i's projected rows inside the kept tick window (decoded with a cursor kept between calls). */
  projection(cols, i, s, gen) {
    const col = cols[i];
    let p = this.proj.get(col);
    if (p) { p.gen = gen; return p; }
    // The cursor must stand at column i − 1 (decoded from its keyframe), else decoding starts at the latest keyframe ≤ i.
    let at = this.cursorCol && cols[this.cursorAt] === this.cursorCol ? this.cursorAt : -1;
    if (at < 0 && this.cursorCol) { const k = indexOfColumn(cols, this.cursorCol); if (k >= 0) at = k; }
    let kf = i; while (kf > 0 && !cols[kf].k) kf--;
    if (!(at >= kf && at < i) || !this.cursor) { this.cursor = new HeatCursor(); at = kf - 1; }
    let levels = null;
    for (let j = at + 1; j <= i; j++) levels = this.cursor.apply(cols[j]);
    this.cursorAt = i; this.cursorCol = col;
    const pr = projectColumn(levels, s, col), keys = [], vals = [], flags = [];
    for (const [row, v, filtered, side] of pr.rows) if (row >= this.lo && row <= this.hi) { keys.push(row); vals.push(v); flags.push((filtered ? HEAT_ROW_FILTERED : 0) | (side < 0 ? HEAT_ROW_ASK : 0)); }
    p = { keys: Int32Array.from(keys), vals: Float64Array.from(vals), flags: Uint8Array.from(flags), removed: pr.removed, gen, frame: null };
    this.proj.set(col, p); this.stats.projected++;
    return p;
  }
}
/** Column objects are in time order: find one by its time. */
function indexOfColumn(cols, col) {
  let lo = 0, hi = cols.length - 1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (cols[mid].t < col.t) lo = mid + 1; else if (cols[mid].t > col.t) hi = mid - 1; else { for (let k = mid; k >= 0 && cols[k].t === col.t; k--) if (cols[k] === col) return k; for (let k = mid + 1; k < cols.length && cols[k].t === col.t; k++) if (cols[k] === col) return k; return -1; } }
  return -1;
}
/** The legend lines: unit, side rule, aggregation, saturation and what the filter does (F12.02). */
export function heatLegend(s, scale, res) {
  const sideText = { bidFirst: 'bid size, else ask size', sum: 'bid + ask size', max: 'larger of bid / ask', bid: 'bid size only', ask: 'ask size only' }[s.sides];
  const unit = 'resting contracts (displayed size' + (s.priceRows > 1 ? ', ' + s.priceRows + ' ticks per row summed' : '') + ')';
  const agg = res ? (res.bucketMs > res.resMs ? (res.bucketMs / 1000) + ' s buckets, ' + s.timeAgg + ' of ' + (res.resMs >= 1000 ? res.resMs / 1000 + ' s' : res.resMs + ' ms') + ' samples' : (res.resMs >= 1000 ? res.resMs / 1000 + ' s' : res.resMs + ' ms') + ' samples (' + res.which + ')') : '';
  const sat = scale ? 'top colour at ≥ ' + Math.round(scale.sat).toLocaleString('en-US') + (s.saturation === 'auto' ? ' (' + s.satPct + 'th percentile of visible ÷ contrast)' : ' (fixed ÷ contrast)') + ', ' + s.scale + ' scale' : 'no visible levels';
  const filt = !s.minSize && !s.maxSize ? 'no size filter' : 'size filter ' + (s.minSize ? '≥ ' + s.minSize : '') + (s.minSize && s.maxSize ? ' and ' : '') + (s.maxSize ? '≤ ' + s.maxSize : '') + ': others ' + (s.filterMode === 'hide' ? 'hidden (still in the scale)' : 'removed (not in the scale)');
  const depth = s.depthTicks ? 'depth: ' + s.depthTicks + ' ticks from the best bid / ask of each sample' : 'depth: all recorded levels (±window of the sampled book)';
  const book = s.book === 'mbp' ? 'book: market-by-price levels only (MBO levels beyond the MBP range left out)' : s.book === 'mbo' ? 'book: market-by-order levels only (beyond the MBP range; samples before MBO was ready have none)' : '';
  return [unit + ' · ' + sideText, agg, sat, filt, depth, book].filter(Boolean);
}

/**
 * Coverage of the recorded depth over [t0Ms, t1Ms] (F12.01): intervals with no heat samples before the first column,
 * gaps between columns (> gapMs) and stale books (no updates for ≥ staleMs), each labelled; plus where fine columns
 * end (older history is drawn from coarse 2 s columns). A latest snapshot never fills an absent interval.
 */
export function heatCoverage(store, t0Ms, t1Ms, { gapMs = REGIME_DEFAULTS.gapMs, staleMs = REGIME_DEFAULTS.staleMs } = {}) {
  const cols = store.coarse.length ? store.coarse : store.fine, out = [];
  if (!cols.length) { out.push({ from: t0Ms, to: t1Ms, kind: 'no depth recorded' }); return { intervals: out, fineFrom: null, first: null }; }
  const first = cols[0].t;
  if (t0Ms < first) out.push({ from: t0Ms, to: Math.min(first, t1Ms), kind: 'no depth recorded' });
  // Gap search over the visible part only (plus one column before it).
  let lo = 0, hi = cols.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cols[mid].t <= t0Ms) lo = mid; else hi = mid - 1; }
  let end = lo; while (end < cols.length && cols[end].t <= t1Ms) end++;
  for (const g of heatGaps(cols.slice(lo, Math.min(cols.length, end + 1)), { gapMs: Math.max(gapMs, store.coarse.length ? store.coarseRes * 2 : 0), staleMs })) if (g.to > t0Ms && g.from < t1Ms) out.push(g);
  return { intervals: out, fineFrom: store.fine.length ? store.fine[0].t : null, first };
}
