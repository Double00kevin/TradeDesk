// TD Regime (E20 regime output; the F12.04 market regime) and the heat-series gap/smoothing rules used beside the
// heatmap. Definitions: docs/DEFINITIONS.md#td-liquidity-regime (TD_DEFS 1) and docs/HEATMAP.md#regime.
//
// Inputs are what the browser already holds: heat columns ({ t ms, k, r, e }) decoded with HeatCursor, and the tape
// (source time µs, tick, size, flags). Everything is evaluated on the data clock — the newest heat column or print
// applied — so a replay paused at C shows exactly what a live run showed at C (no future data).

import { HeatCursor } from './heatmap.mjs';
import { isCancelled } from './tape.mjs';

export const REGIME_MODEL = { id: 'td-regime', version: 1, defs: 'TD_DEFS 1 · E20' };
export const REGIME_DEFAULTS = Object.freeze({ nearTicks: 10, trailingMinutes: 30, minMinutes: 10, confirm: 2, gapMs: 5000, staleMs: 5000 });
export const REGIME_CLASSES = ['Stressed', 'Thin', 'Active', 'Thick', 'Normal', 'Quiet'];
const MINUTE = 60000;

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const ratio = (x, med) => (x != null && med != null && med > 0 ? x / med : null);
const gt = (x, y) => x != null && x > y, lt = (x, y) => x != null && x < y;

/** The first matching class (DEFINITIONS E20). `book` false: range-only classes. */
export function classifyMinute(d, u, v, book = true) {
  if (!book) return gt(v, 1.5) ? 'Active' : lt(v, 0.5) ? 'Quiet' : 'Normal';
  if (lt(d, 0.5) && (gt(u, 2) || gt(v, 2))) return 'Stressed';
  if (lt(d, 0.7)) return 'Thin';
  if (gt(u, 1.5) || gt(v, 1.5)) return 'Active';
  if (gt(d, 1.5) && lt(v, 0.75)) return 'Thick';
  return 'Normal';
}

/** Depth (displayed size, both sides) within ±near ticks of the column's mid; null when either side is missing or the book is crossed. */
import { bandOffset } from './instrument.mjs';
/** `bands` (grid bands of a variable-tick instrument, instrument.mjs gridBands): ±near BAND ticks of the mid; null: ±near index units. */
export function nearDepth(levels, near, bands = null) {
  let bb = -Infinity, ba = Infinity;
  for (const [tick, [b, a]] of levels) { if (b > 0 && tick > bb) bb = tick; if (a > 0 && tick < ba) ba = tick; }
  if (bb === -Infinity || ba === Infinity || ba <= bb) return null;
  const mid = (bb + ba) / 2;
  let depth = 0;
  if (bands) { const lo = bandOffset(bands, Math.ceil(mid), -near), hi = bandOffset(bands, Math.floor(mid), near); for (const [t, l] of levels) if (t >= lo && t <= hi) depth += l[0] + l[1]; return depth; }
  for (let t = Math.ceil(mid - near); t <= Math.floor(mid + near); t++) { const l = levels.get(t); if (l) depth += l[0] + l[1]; }
  return depth;
}

/**
 * Regime evaluation over one market's heat columns and tape (docs/HEATMAP.md#regime). The result is a pure function of
 * the arrays as they are now — a replay paused at C and a live run at C hold the same arrays, so they show the same
 * regime. The per-minute book statistics are accumulated incrementally (columns are append-only and never change);
 * minute ranges are read from the tape and the classification pass is re-run at each evaluate(), so an incremental
 * tracker always equals a fresh one (tested).
 *
 * Data clock: the newest heat column (book mode). A minute is complete once a column at or after its end exists. A gap
 * (C7) — consecutive columns more than gapMs apart, or no book updates (e = 0) for staleMs — makes "no data" the minute
 * of the column that reveals it and the forming minute it started in; trailing medians and the candidate run restart
 * there and at each new session (`sessionOf(tMs)`). Without heat columns (Level 1: no book) minutes come from the tape
 * and are classified range-only; a minute with no prints is then "no data".
 */
export class RegimeTracker {
  /** @param {object} [settings] @param {(tMs: number) => any} [sessionOf] */
  constructor(settings = {}, sessionOf = (_tMs) => 0) {
    this.o = { ...REGIME_DEFAULTS, ...settings };
    this.sessionOf = sessionOf;
    this.cursor = new HeatCursor(); this.colIndex = -1; // next lifetime column index to apply (-1: none yet)
    this.byMinute = new Map(); this.order = []; // minute start → book stats, in time order
    this.prevT = null; this.staleFrom = null; this.lastT = null;
    this.gaps = []; this.pending = false;
  }
  /**
   * Apply new heat columns (lifetime indices from `base`), at most `budget` of them per call (the browser spreads a full
   * session over frames; `pending` is true until all are applied). False when columns were trimmed past what was applied:
   * rebuild.
   */
  addColumns(columns, base, budget = Infinity) {
    if (this.colIndex >= 0 && this.colIndex < base) return false;
    if (this.colIndex < 0) { let i = 0; while (i < columns.length && !columns[i].k) i++; this.colIndex = base + i; } // start at a keyframe
    const end = Math.min(columns.length, this.colIndex - base + budget);
    for (let i = this.colIndex - base; i < end; i++) this.applyColumn(columns[i]);
    this.colIndex = base + end; this.pending = end < columns.length;
    return true;
  }
  minute(start) {
    let m = this.byMinute.get(start);
    if (!m) { m = { start, depths: [], eSum: 0, eN: 0, columns: 0, gap: false }; this.byMinute.set(start, m); this.order.push(m); }
    return m;
  }
  applyColumn(col) {
    const o = this.o, t = col.t;
    const levels = this.cursor.apply(col);
    const m = this.minute(Math.floor(t / MINUTE) * MINUTE);
    let gapFrom = null;
    if (this.prevT != null && t - this.prevT > o.gapMs) gapFrom = this.prevT;
    if (col.e === 0) { if (this.staleFrom == null) this.staleFrom = this.prevT ?? t; if (t - this.staleFrom >= o.staleMs) gapFrom = gapFrom ?? this.staleFrom; }
    else this.staleFrom = null;
    if (col.i && this.prevT != null) gapFrom = gapFrom ?? t; // a book image / MBO rebuild in this column (hub2 item 3; C7): medians restart, the minute is "no data"
    if (gapFrom != null) {
      const last = this.gaps[this.gaps.length - 1];
      if (last && gapFrom <= last[1]) last[1] = Math.max(last[1], t); else this.gaps.push([gapFrom, t]);
      m.gap = true;
      // The minute the gap started in, if it was still forming when this column arrived (no column of a later minute before it).
      const startMinute = Math.floor(gapFrom / MINUTE) * MINUTE;
      if (this.prevT != null && Math.floor(this.prevT / MINUTE) * MINUTE === startMinute && this.byMinute.has(startMinute)) this.byMinute.get(startMinute).gap = true;
    }
    this.prevT = t; this.lastT = t;
    const depth = nearDepth(levels, o.nearTicks, o.bands || null);
    if (depth != null) m.depths.push(depth);
    if (col.e != null) { m.eSum += col.e; m.eN++; }
    m.columns++;
  }
  /** Prints (not cancelled) with source time in [startMs, startMs + 1 min): { hi, lo, n }. */
  static minuteRange(tape, startMs) {
    if (!tape) return { hi: null, lo: null, n: 0 };
    let hi = null, lo = null, n = 0;
    for (let i = tape.lowerBound(startMs * 1000); i < tape.length && tape.time[i] < (startMs + MINUTE) * 1000; i++) {
      if (isCancelled(tape, i)) continue;
      const k = tape.tick[i]; if (hi == null || k > hi) hi = k; if (lo == null || k < lo) lo = k; n++;
    }
    return { hi, lo, n };
  }
  /** Classify every completed minute from the current arrays. Returns { minutes, regime, confirmedAt, provisional, mode }. */
  evaluate(tape) {
    const o = this.o, minutes = [];
    let book = this.order.length > 0, clock;
    let list;
    if (book) { clock = this.lastT; list = this.order; }
    else {
      // Range-only: minutes from the tape (data clock = newest print).
      list = []; clock = tape && tape.length ? tape.time[tape.length - 1] / 1000 : null;
      if (clock != null) { const first = Math.floor(tape.time[0] / 1000 / MINUTE) * MINUTE; for (let s = first; s + MINUTE <= clock; s += MINUTE) list.push({ start: s, depths: [], eSum: 0, eN: 0, columns: 0, gap: false }); }
    }
    let hist = [], candidate = null, run = 0, regime = null, confirmedAt = null, session;
    const reset = () => { hist = []; candidate = null; run = 0; };
    const ratios = (depth, u, range, start) => {
      const w = hist.filter(h => h.start >= start - o.trailingMinutes * MINUTE);
      if (w.length < o.minMinutes) return null;
      return { d: ratio(depth, median(w.filter(h => h.depth != null).map(h => h.depth))), u: ratio(u, median(w.filter(h => h.u != null).map(h => h.u))), v: ratio(range, median(w.filter(h => h.range != null).map(h => h.range))) };
    };
    let forming = null;
    for (const m of list) {
      const s = this.sessionOf(m.start);
      if (session !== undefined && s !== session) reset();
      session = s;
      const r = RegimeTracker.minuteRange(tape, m.start), hasBook = m.depths.length > 0;
      const depth = hasBook ? median(m.depths) : null, u = m.eN ? m.eSum / m.eN : null, range = r.n ? r.hi - r.lo : (m.columns ? 0 : null);
      if (clock == null || m.start + MINUTE > clock) { forming = { m, depth, u, range, hasBook }; break; }
      const out = { start: m.start, session: s, status: 'ok', mode: hasBook ? 'book' : 'range', depth, u, range, d: null, uRatio: null, v: null, cls: null, regime: null, confirmedAt: null };
      if (m.gap || (!m.columns && !r.n)) { out.status = 'no data'; reset(); }
      else {
        const x = ratios(depth, u, range, m.start);
        if (!x) out.status = 'warming';
        else {
          out.d = x.d; out.uRatio = x.u; out.v = x.v; out.cls = classifyMinute(x.d, x.u, x.v, hasBook);
          if (out.cls === candidate) run++; else { candidate = out.cls; run = 1; }
          if (run >= o.confirm && regime !== out.cls) { regime = out.cls; confirmedAt = m.start + MINUTE; }
        }
        hist.push({ start: m.start, depth, u, range });
        while (hist.length && hist[0].start < m.start - o.trailingMinutes * MINUTE) hist.shift();
      }
      out.regime = regime; out.confirmedAt = confirmedAt;
      minutes.push(out);
    }
    let provisional = null;
    if (forming && !forming.m.gap) { const x = ratios(forming.depth, forming.u, forming.range, forming.m.start); if (x) provisional = classifyMinute(x.d, x.u, x.v, forming.hasBook); }
    const last = minutes[minutes.length - 1] || null;
    return { minutes, regime, confirmedAt, provisional, mode: book ? 'book' : 'range', last, gaps: this.gaps.slice(), clock };
  }
}

/**
 * Smoothing of a per-bar series with gaps (F12.04): `values` per bar (null = no sample), `gap[i]` true when bar i
 * contains a gap. A gap bar is null and the smoothing restarts after it; a bar with no sample is null and does not
 * advance the smoothing. kind 'none' | 'ema' (α = 2 ÷ (n + 1), seeded with the first value) | 'sma' (mean of the last n
 * values since the restart; null until n exist).
 */
export function smoothSeries(values, gap, { kind = 'none', n = 3 } = {}) {
  const out = new Array(values.length).fill(null);
  let ema = null, win = [];
  const alpha = 2 / (n + 1);
  for (let i = 0; i < values.length; i++) {
    if (gap && gap[i]) { ema = null; win = []; continue; }
    const v = values[i];
    if (v == null) continue;
    if (kind === 'ema') { ema = ema == null ? v : ema + alpha * (v - ema); out[i] = ema; }
    else if (kind === 'sma') { win.push(v); if (win.length > n) win.shift(); out[i] = win.length === n ? win.reduce((a, b) => a + b, 0) / n : null; }
    else out[i] = v;
  }
  return out;
}

/**
 * Gap intervals in a heat-column series (C7 as the heat data shows it): consecutive columns more than gapMs apart
 * ("no samples": book not ready, source stopped, or nothing recorded), and runs of columns with no book updates (e = 0)
 * lasting at least staleMs ("stale"). Returns [{ from, to, kind }] in ms, merged per kind.
 */
export function heatGaps(columns, { gapMs = REGIME_DEFAULTS.gapMs, staleMs = REGIME_DEFAULTS.staleMs, images = false } = {}) {
  const out = [];
  let prev = null, staleFrom = null;
  const push = (from, to, kind) => { const last = out[out.length - 1]; if (last && last.kind === kind && from <= last.to) last.to = Math.max(last.to, to); else out.push({ from, to, kind }); };
  for (const c of columns) {
    if (prev != null && c.t - prev > gapMs) push(prev, c.t, 'no samples');
    if (images && c.i && prev != null) push(c.t, c.t, 'book image'); // a book image / MBO rebuild (hub2 item 3; C7): trackers restart at it
    if (c.e === 0) { if (staleFrom == null) staleFrom = prev ?? c.t; if (c.t - staleFrom >= staleMs) push(staleFrom, c.t, 'stale'); }
    else staleFrom = null;
    prev = c.t;
  }
  return out;
}
