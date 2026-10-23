// DOM catalog variants and DOM strip settings added by `feat/residuals-tape-dom2` (docs/DEFINITIONS.md#tape-dom-residuals,
// docs/DOM.md). Pure functions and small incremental caches over the store's state (tape, heat columns, signals, MBO
// levels), so the DOM panel, tests and the replay no-future-data check use the same code. Not a replay-engine source.
//
//   POC Dynamic (DOM)        PocDynamic           developing POC / VAH / VAL of the DOM's session + the POC's path by minute
//   Session Imbalance (DOM)  sessionImbalanceRows the footprint diagonal rule on the session's per-price traded rows
//   Volume Swing (DOM)       volumeSwingMarks     the chart study's legs on the DOM's own time bars, marked at swing prices
//   Cumulative Iceberg/Stop  iceStopBuckets       E19 ledger (flowstudies cumulativeIceStop) on the DOM's time buckets
//   CVD size filter          CvdFlow              buy / sell / unknown per bucket of prints or aggressive orders in a size band
//   Book Speed coverage      bookSpeedCoverage    columns present in the window, gaps, where the data starts
//   Spread smoothing         spreadSmoothed       none / EMA / SMA over the 250 ms spread samples, restarting after gaps
//   Order filter (F11.02)    OrderFilterCache     which visible MBO levels to re-read: changed now, all every 5 s

import { FLAG } from './tape.mjs';
import { finishProfile } from './profile.mjs';
import { imbalances } from './orderflow.mjs';
import { groupPrints } from './tapeflow.mjs';
import { volumeSwingLegs } from './ownstudies.mjs';
import { cumulativeIceStop } from './flowstudies.mjs';
import { smoothSeries } from './regime.mjs';
import { computeStudy } from './studylib.mjs';

export const DOM_STUDIES_VERSION = 1;
const CXL = FLAG.CANCELLED, MIN_US = 60e6;
const lowerBound = (tape, t) => { let lo = 0, hi = tape.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tape.time[m] < t) lo = m + 1; else hi = m; } return lo; };

// ---- POC Dynamic (DOM) ---------------------------------------------------------------------------------------------

/**
 * Developing POC / value area of the prints placed at or after fromUs (cancelled and size-0 prints left out; prints
 * without a side count, as in the volume profile), by the desk's one POC rule (core/profile.mjs finishProfile: ties → the
 * lower price). The path: at the end of each data-clock minute the POC of every print placed before that end; an entry
 * is kept when it differs from the previous one ({ at: minute end µs, from, to }). Incremental (only new prints are
 * added); rebuilt when `key` (store resets) or fromUs changes, or the tape shrank.
 */
export class PocDynamic {
  constructor() { this.key = ''; this.index = 0; this.rows = new Map(); this.total = 0; this.minute = null; this.path = []; this.last = null; }
  /** @param {any} tape @param {number} fromUs @param {number} nowUs data clock @param {string} key @param {number} [valueArea] */
  update(tape, fromUs, nowUs, key, valueArea = 0.7) {
    const k = key + '|' + fromUs;
    if (k !== this.key || this.index > tape.length) { this.key = k; this.index = lowerBound(tape, fromUs); this.rows = new Map(); this.total = 0; this.minute = null; this.path = []; this.last = null; }
    for (let i = this.index; i < tape.length; i++) {
      const size = tape.size[i]; if (!(size > 0) || (tape.flags[i] & CXL)) continue;
      const m = Math.floor(tape.time[i] / MIN_US);
      if (this.minute != null && m > this.minute) this.close((this.minute + 1) * MIN_US);
      this.minute = m;
      const t = tape.tick[i]; let r = this.rows.get(t); if (!r) this.rows.set(t, r = [0, 0, 0]);
      if (tape.side[i] > 0) r[1] += size; else if (tape.side[i] < 0) r[0] += size; else r[2] += size;
      this.total += size;
    }
    this.index = tape.length;
    const cur = finishProfile(this.rows, this.total, valueArea);
    // The current minute's entry is final once the data clock passes its end (C3), whether or not a print followed.
    const path = this.path.slice();
    if (this.minute != null && nowUs >= (this.minute + 1) * MIN_US && cur.poc != null && cur.poc !== this.last) path.push({ at: (this.minute + 1) * MIN_US, from: this.last, to: cur.poc });
    return { poc: cur.poc, vah: cur.vah, val: cur.val, total: this.total, path };
  }
  close(at) {
    const p = finishProfile(this.rows, this.total, 0.7).poc;
    if (p != null && p !== this.last) { this.path.push({ at, from: this.last, to: p }); this.last = p; }
  }
}
/** The DOM POC column's marks per tick: 'POC', 'VAH', 'VAL' and the previous POCs of the path ('p1' newest … 'p3'). */
export function pocMarks(r, previous = 3) {
  const m = new Map(), add = (t, s) => { if (t == null) return; m.set(t, m.has(t) ? m.get(t) + ' ' + s : s); };
  add(r.poc, 'POC'); if (r.vah !== r.poc) add(r.vah, 'VAH'); if (r.val !== r.poc) add(r.val, 'VAL');
  const earlier = []; for (let i = r.path.length - 1; i >= 0 && earlier.length < previous; i--) { const t = r.path[i].from; if (t != null && t !== r.poc && !earlier.includes(t)) earlier.push(t); }
  earlier.forEach((t, i) => add(t, 'p' + (i + 1)));
  return m;
}

// ---- Session Imbalance (DOM) ---------------------------------------------------------------------------------------

/**
 * Session Imbalance on the DOM (DEFINITIONS #session-imbalance, DOM adaptation): the footprint diagonal rule
 * (core/orderflow.mjs imbalances; TradeDesk parameters ratio 3, minimum 50, stacked 3, zero opposite skipped) on the DOM
 * session's per-price traded rows (tick → [sold (bid), bought (ask), no side, …]). No-side contracts are never compared
 * and are counted apart; ratio = (ask − bid) ÷ (ask + bid).
 * @param {Map<number, number[]>} rows @param {{ ratio?: number, minVolume?: number, stack?: number, zero?: string }} [p]
 */
export function sessionImbalanceRows(rows, { ratio = 3, minVolume = 50, stack = 3, zero = 'skip' } = {}) {
  const fp = new Map(); let ask = 0, bid = 0, unknown = 0;
  for (const [t, r] of rows) { fp.set(t, [r[0], r[1], 0]); bid += r[0]; ask += r[1]; unknown += r[2]; }
  const imb = imbalances(fp, ratio, minVolume, 1, stack, { zero });
  const stacked = new Set(); for (const [lo, hi] of [...imb.stackedBuy, ...imb.stackedSell]) for (let t = lo; t <= hi; t++) stacked.add(t);
  return { buy: imb.buy, sell: imb.sell, stackedBuy: imb.stackedBuy, stackedSell: imb.stackedSell, stacked, ratio: ask + bid > 0 ? (ask - bid) / (ask + bid) : null, ask, bid, unknown };
}

// ---- Volume Swing (DOM) --------------------------------------------------------------------------------------------

/**
 * Volume Swing on the DOM (DEFINITIONS #volume-swing, DOM adaptation): the chart study's legs (ownstudies volumeSwingLegs,
 * the E04 Zig Zag legs) on the DOM's own time bars; the last `keep` legs are marked at the price of the swing that ends
 * them — 'H 800' / 'L 650' (leg volume; confirmed) — and the developing leg at its extreme so far, lower case with '…'
 * (provisional). Returns { marks: Map tick → [{ text, confirmed, kind, stats }], legs (the kept legs' stats) }.
 * @param {any[]} bars @param {any} p tdvolswing parameters @param {number} [keep]
 */
export function volumeSwingMarks(bars, p, keep = 4) {
  const r = volumeSwingLegs(bars, p), marks = new Map(), list = r._marks.slice(-keep);
  for (const m of list) {
    const text = (m.confirmed ? (m.kind === 'high' ? 'H ' : 'L ') : (m.kind === 'high' ? 'h ' : 'l ')) + m.stats.volume + (m.confirmed ? '' : '…');
    let a = marks.get(m.tick); if (!a) marks.set(m.tick, a = []); a.push({ text, confirmed: m.confirmed, kind: m.kind, stats: m.stats });
  }
  return { marks, legs: list.map(m => ({ tick: m.tick, kind: m.kind, confirmed: m.confirmed, label: m.label })) };
}

// ---- Cumulative Iceberg / Stop (E19) on the DOM -----------------------------------------------------------------------

/**
 * The E19 ledger (flowstudies cumulativeIceStop: each signal counted once, increments booked at the time they became
 * known, corrections rebooked negative and marked) on time buckets of bucketUs, cumulative from the bucket holding fromUs,
 * for the last `count` buckets up to the one holding the data clock (revisedCount: shown buckets marked "revised").
 * mboAvailable false → the iceberg line is null. Increments before fromUs's bucket are not counted (notes).
 * @param {any[]} signals @param {number} fromUs @param {number} nowUs @param {number} bucketUs @param {number} count @param {boolean} mboAvailable
 */
export function iceStopBuckets(signals, fromUs, nowUs, bucketUs, count, mboAvailable) {
  // Bars: one bar from fromUs's bucket holding everything before the shown buckets (its cumulative value carries them), then
  // the last `count` buckets — O(count + signals) however long the session.
  const last = Math.floor(nowUs / bucketUs), from = Math.floor(fromUs / bucketUs), shownFrom = Math.max(from, last - count + 1), bars = [];
  if (shownFrom > from) bars.push({ start: from * bucketUs });
  for (let b = shownFrom; b <= last; b++) bars.push({ start: b * bucketUs });
  // Only what was known by the data clock: steps after it (none arrive in a replay at C; stated guard) are left out.
  const wAt = w => w == null ? null : typeof w === 'number' ? w : w.at;
  const known = (signals || []).filter(s => (s.at ?? s.time) <= nowUs).map(s => ({ ...s, hist: Array.isArray(s.hist) ? s.hist.filter(h => h[0] <= nowUs) : s.hist,
    revisions: (s.revisions || []).filter(h => h[0] <= nowUs), withdrawn: wAt(s.withdrawn) != null && wAt(s.withdrawn) <= nowUs ? s.withdrawn : null }));
  const r = cumulativeIceStop(known, bars, { reset: 'none', mboAvailable });
  const k = bars.length - (last - shownFrom + 1), revised = r.revised.slice(k);
  return { starts: bars.slice(k).map(b => b.start), ice: r.iceCum.slice(k), stop: r.stopCum.slice(k), revised, iceNow: r.iceCum[bars.length - 1] ?? null, stopNow: r.stopCum[bars.length - 1] ?? 0,
    revisedCount: revised.filter(Boolean).length, iceberg: r.iceberg, stopNote: r.stop, notes: r.notes };
}

// ---- CVD with size filters ------------------------------------------------------------------------------------------

/**
 * Buy / sell / unknown per bucket for the DOM CVD (DEFINITIONS #td-dom-cvd-filter): unit 'print' (each print whose size
 * is in [min, max]) or 'order' (each aggressive order — tapeflow orderKey grouping — whose total is in [min, max], in the
 * bucket of its first print's placement time; a print without a side is a trade of its own, counted as unknown).
 * 0 = no bound. Incremental: settled prints / orders are kept; the newest order (it may still grow) is recomputed.
 */
export class CvdFlow {
  constructor() { this.key = ''; this.done = 0; this.buckets = new Map(); }
  /** @param {any} tape @param {number} fromUs @param {number} bucketUs @param {{ unit?: string, min?: number, max?: number }} f @param {string} key */
  update(tape, fromUs, bucketUs, f, key) {
    const unit = f.unit === 'order' ? 'order' : 'print', min = f.min || 0, max = f.max || 0, n = tape.length;
    const k = key + '|' + fromUs + '|' + bucketUs + '|' + unit + '|' + min + '|' + max;
    if (k !== this.key || this.done > n) { this.key = k; this.done = lowerBound(tape, fromUs); this.buckets = new Map(); }
    const ok = size => size > 0 && (!min || size >= min) && (!max || size <= max);
    const add = (map, place, side, size) => { const b = Math.floor(place / bucketUs); let r = map.get(b); if (!r) map.set(b, r = [0, 0, 0]); if (side > 0) r[1] += size; else if (side < 0) r[0] += size; else r[2] += size; };
    if (unit === 'print') {
      for (let i = this.done; i < n; i++) { if (tape.flags[i] & CXL) continue; const size = tape.size[i]; if (ok(size)) add(this.buckets, tape.time[i], tape.side[i], size); }
      this.done = n; return this.buckets;
    }
    const groups = groupPrints(tape, this.done, n, { group: 'order' }).groups, open = groups.length ? groups[groups.length - 1] : null;
    for (const g of groups.slice(0, -1)) if (ok(g.volume)) add(this.buckets, g.place, g.side, g.volume);
    if (groups.length > 1) this.done = open.first;
    if (!open || !ok(open.volume)) return this.buckets;
    const out = new Map(this.buckets), b = Math.floor(open.place / bucketUs), r = out.get(b);
    out.set(b, r ? [...r] : [0, 0, 0]); add(out, open.place, open.side, open.volume);
    return out;
  }
}
export const cvdFilterText = f => (f.unit === 'order' ? 'orders' : 'prints') + (f.min || f.max ? ' ' + (f.min ? '≥ ' + f.min : '') + (f.min && f.max ? ', ' : '') + (f.max ? '≤ ' + f.max : '') : '');

// ---- Book Speed coverage, Spread smoothing ---------------------------------------------------------------------------

/**
 * Coverage of the Book Speed strip (DEFINITIONS #td-book-speed-coverage): of the window's expected 250 ms columns
 * (windowMs ÷ resMs), how many are present with a book-update count; gaps = breaks of > 2 columns between present ones
 * (as the strip draws them); startsAt = the first column in the window when it is later than the window start + 2
 * columns (the data begins inside the window).
 */
export function bookSpeedCoverage(fine, nowMs, windowMs, resMs) {
  const expected = Math.max(1, Math.round(windowMs / resMs)), from = nowMs - windowMs; let covered = 0, gaps = 0, prev = null, firstT = null;
  for (const c of fine || []) {
    if (c.t > nowMs) break; if (c.t <= from) continue;
    if (firstT == null) firstT = c.t;
    if (prev != null && c.t - prev > 2 * resMs) gaps++;
    prev = c.t; if (c.e != null) covered++;
  }
  const pct = Math.min(100, covered / expected * 100);
  return { expected, covered, pct, gaps, startsAt: firstT != null && firstT - from > 2 * resMs ? firstT : null, text: covered ? 'coverage ' + Math.round(pct) + '% of ' + Math.round(windowMs / 1000) + ' s' + (gaps ? ', ' + gaps + ' gap' + (gaps > 1 ? 's' : '') : '') : 'no book columns in the window' };
}

/**
 * The DOM Spread strip with smoothing (DEFINITIONS #td-dom-spread-smoothing): the inside spread (ticks) per 250 ms column
 * in (now − window, now]; one-sided samples are null (they do not advance the smoothing); a break of > 2 columns is a gap
 * (null point) after which the smoothing restarts (regime.mjs smoothSeries: none / EMA α = 2 ÷ (n + 1) seeded with the
 * first value / SMA of the last n values since the restart, null until n exist). min / max / mean are of the raw samples.
 */
export function spreadSmoothed(fine, nowMs, windowMs, resMs, { kind = 'none', n = 4 } = {}) {
  const raw = [], gap = []; let prev = null, min = null, max = null, sum = 0, cnt = 0;
  for (const c of fine || []) {
    if (c.t > nowMs) break; if (c.t <= nowMs - windowMs) continue;
    if (prev != null && c.t - prev > 2 * resMs) { raw.push(null); gap.push(true); }
    prev = c.t;
    const s = c.s == null ? null : c.s; raw.push(s); gap.push(false);
    if (s != null) { min = min == null ? s : Math.min(min, s); max = max == null ? s : Math.max(max, s); sum += s; cnt++; }
  }
  const points = smoothSeries(raw, gap, { kind, n });
  let current = null; for (let i = points.length - 1; i >= 0; i--) { if (gap[i]) break; if (raw[i] != null) { current = points[i]; break; } }
  return { points, raw, current, last: raw.length ? raw[raw.length - 1] : null, min, max, mean: cnt ? sum / cnt : null, gaps: gap.filter(Boolean).length };
}

// ---- F11.02 order filter: incremental re-reads -------------------------------------------------------------------------

/**
 * Individual orders of visible MBO levels for the minimum-order-size filter (DEFINITIONS #td-order-filter-incremental).
 * An entry keeps the level's MBO size and order count when it was read. A level is re-read at once when its current MBO
 * size or count differs from the entry's (the read is stale; the row shows the unfiltered MBO total, dim, until the reply),
 * when it has no entry, or when its entry is older than fullMs (catches a change that keeps both size and count). At most
 * `cap` levels per plan and one read per level in flight.
 */
export class OrderFilterCache {
  constructor(fullMs = 5000, cap = 80) { this.fullMs = fullMs; this.cap = cap; this.entries = new Map(); this.flight = new Set(); }
  clear() { this.entries.clear(); this.flight.clear(); }
  /** The orders to filter for a level, or null when there is no fresh read (size / count changed since it was read). */
  fresh(side, tick, size, count) { const e = this.entries.get(side + ':' + tick); return e && e.size === size && e.count === count ? e.orders : null; }
  /** Levels to read now: [[side, tick]] in visible order. levels(side, tick) → { size, count } of the level's MBO now. */
  plan(visible, levels, nowMs) {
    const out = [];
    for (const k of visible) for (const side of [0, 1]) {
      if (out.length >= this.cap) return out;
      const lv = levels(side, k), id = side + ':' + k; if (!lv.size) { this.entries.delete(id); continue; }
      if (this.flight.has(id)) continue;
      const e = this.entries.get(id);
      if (!e || e.size !== lv.size || e.count !== lv.count || nowMs - e.at >= this.fullMs) { out.push([side, k]); this.flight.add(id); }
    }
    return out;
  }
  /**
   * A read's reply, with the level's MBO size and count in the store when the reply is handled (sizeNow, countNow): book
   * updates sent before the reply arrived before it on the one connection, so a later change of the level makes the entry
   * stale and the level is read again.
   */
  put(side, tick, orders, sizeNow, countNow, nowMs) { const id = side + ':' + tick; this.flight.delete(id); this.entries.set(id, { orders, size: sizeNow, count: countNow, at: nowMs }); }
  fail(side, tick) { this.flight.delete(side + ':' + tick); }
}

// ---- DOM Important Levels (DEFINITIONS #dom-important-levels; feat/dom-reference-final) ---------------------------------
/** Row labels of the Important Levels outputs (lib:tdimportant). */
export const IMPORTANT_MARKS = { pdh: 'PDH', pdl: 'PDL', pdc: 'PDC', ppoc: 'pPOC', pvah: 'pVAH', pval: 'pVAL', open: 'OPEN', high: 'H', low: 'L', onh: 'ONH', onl: 'ONL' };
/**
 * The chart study Important Levels (`computeStudy('tdimportant', …)`, the chart's call) on the DOM's bars; the newest bar's
 * value of each enabled output marked at its price row. Returns { rows: Map tick → labels, values: output → tick,
 * priorLoaded: an earlier session with trades is in the bars }. `sessionOf(startUs)` is the chart's session rule (ETH
 * session start of the instrument's session key).
 */
export function domImportantLevels(bars, p, sessionOf, tickSize, exchange) {
  const rows = new Map(), values = {}, put = (t, label) => { let a = rows.get(t); if (!a) rows.set(t, a = []); a.push(label); };
  const n = bars.length - 1; if (n < 0) return { rows, values, priorLoaded: false };
  const out = computeStudy('tdimportant', bars, { p, sessionOf, tickSize, exchange });
  for (const [k, label] of Object.entries(IMPORTANT_MARKS)) { const v = out[k]?.[n]; if (v != null) { values[k] = v; put(Math.round(v), label); } }
  for (const z of out._zones || []) put(z.top, String(z.label || '').replace(/\s*\S+$/, '') || 'L');
  const cur = sessionOf(bars[n].start), priorLoaded = bars.some(b => b.trades > 0 && sessionOf(b.start) !== cur);
  return { rows, values, priorLoaded };
}
