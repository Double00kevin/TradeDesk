// TradeDesk's own book studies (step 11a; docs/DEFINITIONS.md#flow, TD_DEFS 1): TradeDesk's own definitions, written
// from public descriptions — no vendor formula, parameter set or equivalence is claimed. docs/STUDIES.md#own-flow-studies.
//
//   E10            TD Wall               WallTracker
//   F13.03 / E15   TD Reload             ReloadTracker
//   F13.04 / E16   TD Liquidity Scan     LiquidityScan
//   E20            TD Liquidity Tracker  LiquidityTracker   (E20's regime output is src/core/regime.mjs, step 6c)
//
// Input: the heat columns the browser already holds ({ t ms, k, r [tick, bid, ask]…, e book updates/s }, decoded with
// HeatCursor) and the tape. Data basis: the columns carry displayed sizes per price — market-by-price, with market-by-
// order sizes beyond the MBP depth (the hub's merge) — so every quantity here is MBP-inferred: order ids, ages and
// exact deletes come only with the hub's per-order feed (hub2 item 1; src/core/orderfeed.mjs OrderMirror, `orders` below):
// where it covers, TD Wall's pull rule uses order deletes / decreases not matched to fills (MBO), TD Reload labels same-id
// re-adds "refresh", and the Liquidity Scan's minimum order age counts only orders resting that long; elsewhere MBP-inferred.
// A column inside the feed's coverage is applied only once the feed's rows are complete through it (`through`).
// Data clock: the newest column applied. A study that matches trades (Wall, Reload) applies a column only once the
// tape's newest print is past it, so the prints at or before it are all present and a result never changes later; the
// columns' time is the hub's receive / replay clock and the prints' is exchange time (a stated limit, as in step 6c).
// Gaps (C7): consecutive columns more than 5 s apart, no book updates (e = 0) for 5 s, a session start, or a book image
// time given in `images`: trackers restart there. Columns trimmed past what a tracker applied: it reports false and is
// rebuilt from the columns held (the browser keeps about 30 minutes of 250 ms columns; 2 s columns for the session).

import { HeatCursor } from './heatmap.mjs';
import { FLAG } from './tape.mjs';
import { nearDepth } from './regime.mjs';
import { RollingQuantile, appendOnly, tapeFingerprint } from './flowstudies.mjs';
import { OrderCursor } from './orderfeed.mjs';
import { bandOffset, bandTicks } from './instrument.mjs';

export const BOOK_STUDIES_VERSION = 2; // TD_DEFS 1; a change to a calculation here bumps it. 2: fix/wall-threshold (TD Wall's newest thresholds at the newest second before the tape clock, not held back by the order feed's reconcile window)
const CXL = FLAG.CANCELLED, SEC = 1000;
const median10 = vals => { if (!vals.length) return null; const s = vals.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Best bid / ask ticks of a column state (null when that side is empty). */
export function bestOf(levels) {
  let bb = null, ba = null;
  for (const [tick, [b, a]] of levels) { if (b > 0 && (bb == null || tick > bb)) bb = tick; if (a > 0 && (ba == null || tick < ba)) ba = tick; }
  return { bb, ba };
}
const sizeAt = (levels, tick, side) => { const l = levels.get(tick); return l ? l[side] : 0; };

/**
 * Column walker shared by the trackers: applies columns in order from a keyframe, detects gaps, gates on the tape
 * clock when `tapeGate` and calls back per whole second of the column clock (`onSecond(sMs, levels)`: the state after the
 * last column at or before s) and per column (`onColumn(tMs, levels, col)`). `onGap(tMs, reason)` before the column
 * that reveals a gap; seconds inside the gap are not evaluated.
 */
class ColumnLoop {
  constructor({ gapMs = 5000, staleMs = 5000, images = [], sessionOf = null } = {}) {
    this.gapMs = gapMs; this.staleMs = staleMs; this.images = images; this.sessionOf = sessionOf;
    this.cursor = new HeatCursor(); this.colIndex = -1; this.prevT = null; this.staleFrom = null; this.staleFired = false; this.nextSec = null; this.img = 0; this.session = undefined; this.pending = false;
  }
  /** False when the columns were trimmed past what was applied (rebuild). `orders`: an OrderMirror whose coverage gates columns. */
  run(columns, base, tape, cb, tapeGate, orders = null) {
    if (this.colIndex >= 0 && this.colIndex < base) return false;
    if (this.colIndex < 0) { let i = 0; while (i < columns.length && !columns[i].k) i++; this.colIndex = base + i; }
    const clock = tape && tape.length ? tape.time[tape.length - 1] : -Infinity;
    let i = this.colIndex - base;
    for (; i < columns.length; i++) {
      const c = columns[i], t = c.t;
      if (tapeGate && !(clock > t * 1000)) break;
      if (orders && t * 1000 >= orders.from && t * 1000 > orders.through) break; // order rows not complete through this column yet
      let gap = null;
      if (this.prevT != null && t - this.prevT > this.gapMs) gap = 'no samples';
      while (this.img < this.images.length && this.images[this.img] <= t) { if (this.prevT != null) gap = gap || 'book image'; this.img++; }
      if (c.i && this.prevT != null) gap = gap || 'book image'; // the hub marks a book image / MBO rebuild in the column (hub2 item 3)
      if (this.sessionOf) { const s = this.sessionOf(t * 1000); if (this.session !== undefined && s !== this.session) gap = gap || 'session'; this.session = s; }
      if (this.nextSec == null) this.nextSec = Math.ceil(t / SEC) * SEC;
      if (gap) { cb.onGap?.(t, gap); this.nextSec = Math.ceil(t / SEC) * SEC; }
      else if (cb.onSecond) while (this.nextSec < t) { cb.onSecond(this.nextSec, this.cursor.levels); this.nextSec += SEC; }
      const levels = this.cursor.apply(c);
      if (c.e === 0) { if (this.staleFrom == null) this.staleFrom = this.prevT ?? t; if (!this.staleFired && t - this.staleFrom >= this.staleMs) { this.staleFired = true; cb.onGap?.(t, 'stale'); } }
      else { this.staleFrom = null; this.staleFired = false; }
      this.prevT = t;
      if (cb.onSecond && this.nextSec === t) { cb.onSecond(t, levels); this.nextSec += SEC; }
      cb.onColumn?.(t, levels, c);
    }
    this.colIndex = base + i; this.pending = i < columns.length;
    return true;
  }
}
/** Prints of the tape in (fromUs, toUs] (non-cancelled) summed per tick: tick → { buy, sell, unk, any }. */
function tradesIn(tape, fromUs, toUs, start = 0) {
  const out = new Map(); let i = start;
  while (i < tape.length && tape.time[i] <= fromUs) i++;
  for (; i < tape.length && tape.time[i] <= toUs; i++) {
    if (tape.flags[i] & CXL) continue;
    const k = tape.tick[i], q = tape.size[i], s = tape.side[i]; let r = out.get(k); if (!r) out.set(k, r = { buy: 0, sell: 0, unk: 0, any: 0 });
    r.any += q; if (s > 0) r.buy += q; else if (s < 0) r.sell += q; else r.unk += q;
  }
  return { byTick: out, next: i };
}
/** Whether a corrected or cancelled print at `tick` (any tick when null) lies in [fromUs, toUs] (C6 "revised (correction)"). */
export function correctedIn(tape, fromUs, toUs, tick = null) {
  if (!tape || !tape.originals || !tape.originals.size) return false;
  for (const [i] of tape.originals) if (i < tape.length && tape.time[i] >= fromUs && tape.time[i] <= toUs && (tick == null || tape.tick[i] === tick || tape.originals.get(i)[1] === tick)) return true;
  return false;
}

// ---- E10 TD Wall ----------------------------------------------------------------------------------------------------

export const WALL_DEFAULTS = Object.freeze({ k: 5, floor: 50, persist: 10, maxDist: 10, hold: 4, pullShare: 0.25, levels: 10, expire: 60 });
/**
 * TD Wall (DEFINITIONS #td-wall), evaluated each second of the column clock. Threshold per side = max(floor, k × median
 * displayed size of that side's best `levels` non-empty levels). A level is a candidate (provisional) while its size ≥
 * threshold within maxDist ticks of the same-side best price, confirmed after `persist` seconds of that. From
 * confirmation: traded = aggressive volume at the level against the wall (sells into a bid wall, buys into an ask wall;
 * unknown-side prints are counted apart as "(?n)", never as absorption); peak = largest displayed size since it was first
 * a candidate; absorbed = traded ÷ peak. Ends: broken (a print beyond the wall), pulled (size < pullShare × peak and the
 * fall since the previous second exceeds all volume traded at the level in that second — MBP rule), held (traded ≥
 * threshold and the same-side best ≥ hold ticks away from the wall), expired (farther than 2 × maxDist from the best for
 * `expire` seconds), gap. A candidate that stops qualifying disappears.
 */
/**
 * TD Wall size threshold of one side (DEFINITIONS #td-wall step 1): max(floor, k × median displayed size of the side's best
 * `levels` non-empty levels); the median of an even count is the mean of the two middle values. null when the side is empty.
 */
export function wallThreshold(levels, side, o = WALL_DEFAULTS) {
  const sizes = [...levels].filter(([, l]) => l[side] > 0).sort((a, b) => side ? a[0] - b[0] : b[0] - a[0]).slice(0, o.levels).map(([, l]) => l[side]);
  return sizes.length ? Math.max(o.floor, o.k * median10(sizes)) : null;
}
export class WallTracker {
  constructor(o = {}, gapOpts = {}) { this.o = { ...WALL_DEFAULTS, ...o }; this.gapOpts = gapOpts; this.reset(); }
  reset() { this.seenTape = null; this.loop = new ColumnLoop(this.gapOpts); this.walls = []; this.live = new Map(); this.id = 0; this.thr = [null, null]; this.ti = 0; this.prevSec = null; this.lastSec = null; this.ordersSeen = undefined; this.resetThr(); }
  /**
   * The newest thresholds (result().thr: the study's bidThr / askThr) come from their own column walk, gated by the tape only:
   * the threshold reads the displayed sizes alone, so it is final once the tape is past the column. The walls' walk also waits
   * for the order feed's rows to be complete (`through`, the hub's 1 s reconcile window behind its data clock) where the feed
   * covers; the thresholds must not lag with it — or depend on when the feed began (fix/wall-threshold: the legend read the
   * second before the clock's, 595 for 600, on a replay sought with the feed attached mid-way).
   */
  resetThr() { this.thrLoop = new ColumnLoop(this.gapOpts); this.thrNow = [null, null]; this.thrSec = null; }
  /**
   * A non-append change of the tape (history inserted, a correction), trimmed columns or a new order-feed window: rebuilt
   * from the data held. `orders`: the per-order feed (OrderMirror) or null.
   */
  update(columns, base, tape, orders = null) {
    if (this.seenTape && !appendOnly(this.seenTape, tape)) this.reset();
    const os = orders ? orders.resets : null; if (this.ordersSeen !== undefined && this.ordersSeen !== os) this.reset(); // a new order-feed window (or none): rebuilt
    this.ordersSeen = os; this.orders = orders;
    const cb = { onSecond: (s, lv) => this.onSecond(s, lv, tape), onGap: t => this.onGap(t) };
    if (!this.loop.run(columns, base, tape, cb, true, orders)) { this.reset(); this.ordersSeen = os; this.loop.run(columns, base, tape, cb, true, orders); }
    const tcb = { onSecond: (s, lv) => { this.thrNow = [wallThreshold(lv, 0, this.o), wallThreshold(lv, 1, this.o)]; this.thrSec = s; } };
    if (!this.thrLoop.run(columns, base, tape, tcb, true, null)) { this.resetThr(); this.thrLoop.run(columns, base, tape, tcb, true, null); }
    this.seenTape = tapeFingerprint(tape);
    return this;
  }
  onGap(t) {
    for (const w of this.live.values()) { if (w.state === 'confirmed') { w.end = 'gap'; w.endAt = t; } else w.dropped = true; }
    this.live.clear(); this.prevSec = null;
  }
  onSecond(s, levels, tape) {
    const o = this.o, { bb, ba } = bestOf(levels);
    // Prints in (s − 1 s, s] (µs).
    const tr = tradesIn(tape, (s - SEC) * 1000, s * 1000, this.ti); this.ti = tr.next;
    const consecutive = this.prevSec === s - SEC;
    // MBO: per level, the quantity pulled (decreases / deletes not matched to fills) and filled in (s − 1 s, s] (order feed).
    const ob = this.orders && this.orders.covers((s - SEC) * 1000, s * 1000) ? this.orders.levelsBetween((s - SEC) * 1000, s * 1000) : null;
    for (const side of [0, 1]) {
      const best = side ? ba : bb; if (best == null) { this.thr[side] = null; continue; }
      const thr = wallThreshold(levels, side, o); this.thr[side] = thr;
      const B = this.gapOpts.bands || null, within = k => side ? bandTicks(B, best, k) : bandTicks(B, k, best); // band ticks from the best (variable tick)
      // Existing walls of this side.
      for (const [key, w] of [...this.live]) {
        if (w.side !== side) continue;
        const size = sizeAt(levels, w.tick, side), at = tr.byTick.get(w.tick);
        if (w.state === 'candidate') {
          if (size >= thr && within(w.tick) >= 0 && within(w.tick) <= o.maxDist) { w.peak = Math.max(w.peak, size); w.prev = size; w.thr = thr; if (s - w.first >= o.persist * SEC) { w.state = 'confirmed'; w.conf = s; } }
          else { this.live.delete(key); w.dropped = true; }
          continue;
        }
        if (at) { w.traded += side ? at.buy : at.sell; w.unk += at.unk; }
        w.peak = Math.max(w.peak, size);
        let end = null;
        for (const [k, q] of tr.byTick) if (q.any > 0 && (side ? k > w.tick : k < w.tick)) end = 'broken';
        if (!end && consecutive && size < o.pullShare * w.peak) {
          if (ob) { const x = ob.get(side + ':' + w.tick); if (x && x.pull > x.fill) { end = 'pulled'; w.pullBasis = 'MBO'; } } // MBO rule: removed by deletes / decreases not matched to fills > the filled part
          else if (w.prev - size > (at ? at.any : 0)) { end = 'pulled'; w.pullBasis = 'MBP'; }
        }
        if (!end && w.traded >= thr && within(w.tick) >= o.hold) end = 'held';
        if (!end) { if (Math.abs(within(w.tick)) > 2 * o.maxDist) { w.far ??= s; if (s - w.far >= o.expire * SEC) end = 'expired'; } else w.far = null; }
        w.prev = size; w.thr = thr;
        if (end) { w.end = end; w.endAt = s; this.live.delete(key); }
      }
      // New candidates.
      for (let d = 0; d <= o.maxDist; d++) {
        const k = bandOffset(B, best, side ? d : -d), size = sizeAt(levels, k, side), key = side + ':' + k;
        if (size >= thr && !this.live.has(key)) { const w = { id: ++this.id, side, tick: k, first: s, conf: null, state: 'candidate', peak: size, traded: 0, unk: 0, prev: size, far: null, end: null, endAt: null, thr }; this.live.set(key, w); this.walls.push(w); }
      }
    }
    this.prevSec = s; this.lastSec = s;
  }
  /**
   * Walls (confirmed ones, and current candidates as provisional), each with its absorbed ratio and end state; `thr` the
   * newest thresholds [bid, ask] at `thrClock` (the newest second before the tape clock); `clock` the walls' newest second
   * (up to 1 s earlier while the order feed's rows are not complete yet). A wall's own `thr` is the threshold at its newest
   * evaluated second: live while it is active, the one at its end second once it ended (DEFINITIONS #td-wall "Drawn").
   */
  result(tape = null) {
    const out = [];
    for (const w of this.walls) {
      if (w.dropped && w.state !== 'confirmed') continue;
      const absorbed = w.peak > 0 ? w.traded / w.peak : null;
      const revised = w.conf != null && tape ? correctedIn(tape, w.conf * 1000, (w.endAt ?? Infinity) * 1000, w.tick) : false;
      out.push({ id: w.id, side: w.side, tick: w.tick, first: w.first, conf: w.conf, state: w.state, peak: w.peak, traded: w.traded, unknown: w.unk, absorbed, end: w.end, endAt: w.endAt, thr: w.thr, revised, pullBasis: w.pullBasis || null });
    }
    return { walls: out, thr: this.thrNow.slice(), thrClock: this.thrSec, clock: this.lastSec };
  }
}

// ---- F13.03 / E15 TD Reload -----------------------------------------------------------------------------------------

export const RELOAD_DEFAULTS = Object.freeze({ range: 20, threshold: 'auto', autoFloor: 20, autoMult: 3, autoMinutes: 5, autoMinSec: 60, lookback: 1, window: 5, fraction: 0.5, bands: 2, bandWindow: 60, through: 2, trend: false, monitored: null });
/**
 * TD Reload (DEFINITIONS #td-reload), evaluated at each column. Monitored: ticks within ±range of the mid, or a manual
 * list. Removal at level L, time t: size(t) ≤ max size over (t − lookback, t] (since the last removal there) − pull
 * threshold; removed A = that max − size(t); consumed = volume traded at L in (t − 1 s, t] (any side, ≤ A); pulled = A −
 * consumed (MBP split). Reload: the first time in (t, t + window] with size ≥ size(t) + fraction × A. Band: confirmed at
 * the reload that brings the level's reloads within bandWindow to `bands`; it ends when a print goes `through` ticks
 * through it, or after bandWindow without a reload ("inactive"). Auto threshold = max(autoFloor, autoMult × median of
 * the monitored non-empty level sizes sampled each second over the trailing autoMinutes), warming up for autoMinSec.
 * Trend filter (off by default): bid bands only while the last price is above the session VWAP, ask bands below.
 * Gaps / images: all tracking restarts (pending reloads and counts dropped; active bands end "gap").
 */
export class ReloadTracker {
  constructor(o = {}, gapOpts = {}, sessionOf = () => 0) { this.o = { ...RELOAD_DEFAULTS, ...o }; this.gapOpts = gapOpts; this.sessionOf = sessionOf; this.reset(); }
  reset() {
    this.seenTape = null; this.loop = new ColumnLoop(this.gapOpts); this.removals = []; this.reloads = []; this.bands = []; this.ti = 0; this.vw = { ses: undefined, pv: 0, v: 0, last: null }; this.ordersSeen = undefined;
    this.win = { lo: 0, hi: 0, by: new Map() }; this.restart(); this.lastT = null;
  }
  restart() { this.lv = new Map(); for (const b of this.bands) if (b.end == null) { b.end = 'gap'; b.endAt = this.lastT; } this.rq = new RollingQuantile(); this.snap = []; this.snapHead = 0; this.snapFrom = null; this.lastSnapSec = null; }
  update(columns, base, tape, orders = null) {
    if (this.seenTape && !appendOnly(this.seenTape, tape)) this.reset();
    const os = orders ? orders.resets : null; if (this.ordersSeen !== undefined && this.ordersSeen !== os) this.reset(); // a new order-feed window (or none): rebuilt
    this.ordersSeen = os; this.orders = orders;
    const cb = { onColumn: (t, lv) => this.onColumn(t, lv, tape), onGap: t => { this.lastT = t; this.restart(); } };
    if (!this.loop.run(columns, base, tape, cb, true, orders)) { this.reset(); this.ordersSeen = os; this.loop.run(columns, base, tape, cb, true, orders); }
    this.seenTape = tapeFingerprint(tape);
    return this;
  }
  threshold(t) {
    const o = this.o; if (o.threshold !== 'auto') return Number(o.threshold);
    if (this.snapFrom == null || t - this.snapFrom < o.autoMinSec * SEC || !this.rq.n) return null; // warming up (C8)
    return Math.max(o.autoFloor, o.autoMult * this.rq.median());
  }
  onColumn(t, levels, tape) {
    const o = this.o, us = t * 1000; this.lastT = t;
    // Tape: the (t − 1 s, t] window by tick (any side), new prints for band breaks and the session VWAP.
    const w = this.win;
    while (w.hi < tape.length && tape.time[w.hi] <= us) {
      const i = w.hi++; if (tape.flags[i] & CXL) continue;
      const k = tape.tick[i], q = tape.size[i]; w.by.set(k, (w.by.get(k) || 0) + q);
      const ses = this.sessionOf(tape.time[i]); if (ses !== this.vw.ses) { this.vw = { ses, pv: 0, v: 0, last: null }; } this.vw.pv += k * q; this.vw.v += q; this.vw.last = k;
      for (const b of this.bands) if (b.end == null && tape.time[i] > b.from * 1000 && (b.side ? k >= bandOffset(this.gapOpts.bands || null, b.tick, o.through) : k <= bandOffset(this.gapOpts.bands || null, b.tick, -o.through))) { b.end = 'through'; b.endAt = t; }
    }
    while (w.lo < w.hi && tape.time[w.lo] <= us - 1e6) { const i = w.lo++; if (tape.flags[i] & CXL) continue; const k = tape.tick[i], v = (w.by.get(k) || 0) - tape.size[i]; if (v > 0) w.by.set(k, v); else w.by.delete(k); }
    const { bb, ba } = bestOf(levels);
    let ticks;
    if (Array.isArray(o.monitored) && o.monitored.length) ticks = o.monitored;
    else if (bb != null && ba != null) { const mid = Math.round((bb + ba) / 2), B = this.gapOpts.bands || null; ticks = []; if (B) { for (let n = -o.range; n <= o.range; n++) ticks.push(bandOffset(B, mid, n)); } else for (let k = mid - o.range; k <= mid + o.range; k++) ticks.push(k); }
    else ticks = [];
    // Auto threshold samples: once per whole second, the monitored non-empty level sizes.
    const sec = Math.floor(t / SEC) * SEC;
    if (o.threshold === 'auto' && sec !== this.lastSnapSec) {
      this.lastSnapSec = sec; if (this.snapFrom == null) this.snapFrom = t;
      const vals = []; for (const k of ticks) { const l = levels.get(k); if (l) { if (l[0] > 0) vals.push(l[0]); if (l[1] > 0) vals.push(l[1]); } }
      this.snap.push([t, vals]); for (const v of vals) this.rq.add(v);
      while (this.snapHead < this.snap.length && this.snap[this.snapHead][0] <= t - o.autoMinutes * 60 * SEC) { for (const v of this.snap[this.snapHead][1]) this.rq.remove(v); this.snapHead++; }
    }
    const thr = this.threshold(t), monitored = new Set(ticks);
    for (const side of [0, 1]) for (const k of ticks) {
      const key = side + ':' + k; let s = this.lv.get(key); if (!s) this.lv.set(key, s = { side, tick: k, samples: [], refFrom: -Infinity, pending: null, reloads: [], band: null });
      const size = sizeAt(levels, k, side);
      // Reload of a pending removal.
      if (s.pending && t > s.pending.t + o.window * SEC) s.pending = null;
      if (s.pending && size >= s.pending.base + o.fraction * s.pending.A) {
        const r = { side, tick: k, t, removal: s.pending.t, A: s.pending.A, refresh: this.refreshAt(side, k, s.pending.t, t) }; this.reloads.push(r); s.reloads.push(t); s.pending = null;
        while (s.reloads.length && s.reloads[0] <= t - o.bandWindow * SEC) s.reloads.shift();
        const near = this.removals.filter(x => x.side === side && x.tick === k && x.t > t - o.bandWindow * SEC);
        if (s.band && s.band.end == null) { s.band.reloads++; s.band.last = t; if (r.refresh) s.band.refresh = (s.band.refresh || 0) + 1; }
        else if (s.reloads.length >= o.bands) {
          const vwap = this.vw.v ? this.vw.pv / this.vw.v : null, px = this.vw.last;
          const trendOk = !o.trend || (vwap != null && px != null && (side ? px < vwap : px > vwap));
          if (trendOk) { s.band = { side, tick: k, from: t, last: t, reloads: s.reloads.length, pulled: near.reduce((a, x) => a + x.pulled, 0), consumed: near.reduce((a, x) => a + x.consumed, 0), end: null, endAt: null, refresh: this.reloads.filter(x => x.side === side && x.tick === k && x.t > t - o.bandWindow * SEC && x.refresh).length }; this.bands.push(s.band); }
        }
      }
      // Removal (needs a threshold: auto warming up → none).
      s.samples.push([t, size]); while (s.samples.length && (s.samples[0][0] <= t - o.lookback * SEC || s.samples[0][0] < s.refFrom)) s.samples.shift();
      if (thr != null) {
        let max = -Infinity; for (const [, q] of s.samples) if (q > max) max = q;
        if (size <= max - thr) {
          const A = max - size, consumed = Math.min(A, w.by.get(k) || 0), rem = { side, tick: k, t, A, consumed, pulled: A - consumed, size, thr };
          this.removals.push(rem); s.pending = { t, base: size, A }; s.refFrom = t; s.samples = [[t, size]];
          if (s.band && s.band.end == null) { s.band.pulled += rem.pulled; s.band.consumed += consumed; }
        }
      }
    }
    // Inactive bands; levels that left the monitored range keep their band, not their samples.
    for (const b of this.bands) if (b.end == null && t - b.last >= o.bandWindow * SEC) { b.end = 'inactive'; b.endAt = t; }
    for (const [key, s] of this.lv) if (!monitored.has(s.tick)) { if (!s.band || s.band.end != null) this.lv.delete(key); else { s.samples = []; s.pending = null; } }
  }
  /**
   * MBO "refresh" (DEFINITIONS #td-reload step 2): a reload at (side, tick) at t whose added orders include an order id removed
   * there in the removal's second (rt − 1 s, rt]. null where the order feed does not cover that span (MBP: unknown).
   */
  refreshAt(side, tick, rt, t) {
    const m = this.orders; if (!m || !m.covers((rt - SEC) * 1000, t * 1000)) return null;
    const key = side + ':' + tick, rem = m.levelsBetween((rt - SEC) * 1000, rt * 1000).get(key), add = m.levelsBetween(rt * 1000, t * 1000).get(key);
    if (!rem || !add) return false;
    for (const id of add.addedIds) if (rem.removedIds.has(id)) return true;
    return false;
  }
  result(tape = null) {
    const thr = this.threshold(this.lastT ?? 0);
    return { removals: this.removals.slice(), reloads: this.reloads.slice(), bands: this.bands.map(b => ({ ...b, revised: tape ? correctedIn(tape, b.from * 1000 - 1e6 * this.o.bandWindow, (b.endAt ?? Infinity) * 1000, b.tick) : false })), threshold: thr, warming: thr == null, counts: [...this.lv.values()].filter(s => s.reloads.length).map(s => ({ side: s.side, tick: s.tick, reloads: s.reloads.length })) };
  }
}

// ---- F13.04 / E16 TD Liquidity Scan ---------------------------------------------------------------------------------

export const SCAN_DEFAULTS = Object.freeze({ depth: 10, weighting: 'linear', halfLife: 5, smoothing: 8, reference: 'peak', minAge: 0 });
/** Weight of the k-th tick from the best (k = 1 at the best price). */
export function scanWeight(k, depth, weighting = 'linear', halfLife = 5) {
  if (weighting === 'flat') return 1;
  if (weighting === 'exponential') return Math.pow(0.5, (k - 1) / halfLife);
  return (depth - k + 1) / depth;
}
/**
 * One Liquidity Scan sample (DEFINITIONS #td-liquidity-scan step 2–3): B = Σ w(k) × bid size at best bid − (k − 1)
 * ticks (empty ticks 0), A likewise above the best ask; null when a side is missing. With minAge > 0 only orders resting
 * at least that long count: `orders(side, tick)` → [{ size, born ms }] (per-order MBO; the browser has none — the
 * study then reports the age option unavailable).
 */
export function scanSample(levels, o = SCAN_DEFAULTS, tMs = 0, orders = null) {
  const { bb, ba } = bestOf(levels); if (bb == null || ba == null) return null;
  const qty = (side, tick) => {
    if (!(o.minAge > 0)) return sizeAt(levels, tick, side);
    let q = 0; for (const x of orders(side, tick) || []) if (tMs - x.born >= o.minAge * SEC) q += x.size; return q;
  };
  let B = 0, A = 0;
  const bands = o.bands || null; // k-th BAND tick from each best (variable tick); null: index steps
  for (let k = 1; k <= o.depth; k++) { const w = scanWeight(k, o.depth, o.weighting, o.halfLife); B += w * qty(0, bandOffset(bands, bb, -(k - 1))); A += w * qty(1, bandOffset(bands, ba, k - 1)); }
  return { B, A, diff: B - A, ratio: B + A > 0 ? B / (B + A) : null };
}
/**
 * TD Liquidity Scan over the columns: each sample's B, A, difference and ratio; EMA smoothing with α = 2 ÷ (n + 1),
 * seeded with the first sample; reference "peak" (largest smoothed B / A since the last restart) or "last" (the previous
 * sample's smoothed value), shown as % of it. Restarts (EMA and peak) at session starts, gaps, images and reset(t).
 */
export class LiquidityScan {
  /** `orders`: a function (side, tick) → [{ size, born ms }] (tests), or set per update from the order feed (OrderMirror). */
  constructor(o = {}, gapOpts = {}, orders = null) { this.o = { ...SCAN_DEFAULTS, ...o, bands: gapOpts.bands || null }; this.gapOpts = gapOpts; this.orders = orders; this.reset(); }
  reset() { this.loop = new ColumnLoop(this.gapOpts); this.t = []; this.B = []; this.A = []; this.diff = []; this.ratio = []; this.sB = []; this.sA = []; this.sD = []; this.pB = []; this.pA = []; this.cursor = null; this.mirrorSeen = null; this.uncovered = 0; this.restart(); }
  restart() { this.ema = null; this.peak = null; this.prevS = null; }
  /** `mirror`: the order feed (OrderMirror) for the minimum order age; a new window of it rebuilds the scan. */
  update(columns, base, mirror = null) {
    const age = this.o.minAge > 0;
    if (age && !this.orders && !mirror) throw Error('unavailable: the minimum order age needs per-order market-by-order data (order ages) — the hub\'s order feed was asked for; it covers from that moment');
    if (age && mirror && this.mirrorSeen !== mirror.resets) { if (this.mirrorSeen != null || this.t.length) this.reset(); this.mirrorSeen = mirror.resets; }
    this.mirror = age ? mirror : null;
    const cb = { onColumn: (t, lv) => this.onColumn(t, lv), onGap: () => this.restart() };
    if (!this.loop.run(columns, base, null, cb, false, this.mirror)) { this.reset(); this.mirrorSeen = mirror?.resets ?? null; this.loop.run(columns, base, null, cb, false, this.mirror); }
    return this;
  }
  /** Orders resting at (side, tick) at column time t (ms) from the feed; null when the feed does not cover t. */
  ordersAt(t) {
    const m = this.mirror; if (!m) return this.orders;
    const us = t * 1000; if (!m.covers(us)) return null;
    if (!this.cursor || !this.cursor.valid() || this.cursor.at > us) this.cursor = new OrderCursor(m);
    const c = this.cursor.advance(us);
    return (side, tick) => c.level(side, tick).map(x => ({ size: x.size, born: x.since / 1000 }));
  }
  onColumn(t, levels) {
    const o = this.o, a = 2 / (o.smoothing + 1);
    const orders = o.minAge > 0 ? this.ordersAt(t) : null;
    if (o.minAge > 0 && !orders) { this.uncovered++; this.t.push(t); for (const k of ['B', 'A', 'diff', 'ratio', 'sB', 'sA', 'sD', 'pB', 'pA']) this[k].push(null); return; } // no order data here: unknown, never 0
    const x = scanSample(levels, o, t, orders);
    this.t.push(t);
    if (!x) { for (const k of ['B', 'A', 'diff', 'ratio', 'sB', 'sA', 'sD', 'pB', 'pA']) this[k].push(null); return; }
    this.B.push(x.B); this.A.push(x.A); this.diff.push(x.diff); this.ratio.push(x.ratio);
    const e = this.ema = this.ema ? { B: this.ema.B + a * (x.B - this.ema.B), A: this.ema.A + a * (x.A - this.ema.A), D: this.ema.D + a * (x.diff - this.ema.D) } : { B: x.B, A: x.A, D: x.diff };
    this.sB.push(e.B); this.sA.push(e.A); this.sD.push(e.D);
    let rB, rA;
    if (o.reference === 'last') { rB = this.prevS?.B ?? null; rA = this.prevS?.A ?? null; }
    else { this.peak = { B: Math.max(this.peak?.B ?? 0, e.B), A: Math.max(this.peak?.A ?? 0, e.A) }; rB = this.peak.B; rA = this.peak.A; }
    this.pB.push(rB ? e.B / rB * 100 : null); this.pA.push(rA ? e.A / rA * 100 : null);
    this.prevS = { B: e.B, A: e.A };
  }
}

// ---- E20 TD Liquidity Tracker ---------------------------------------------------------------------------------------

export const TRACKER_DEFAULTS = Object.freeze({ near: 10, trailing: 30, minMinutes: 10, thin: 0.5, thick: 1.5, hold: 5 });
/**
 * TD Liquidity Tracker (DEFINITIONS #td-liquidity-regime, tracker output). Each column: depth = displayed size within
 * ±near ticks of the mid, both sides (regime.mjs nearDepth); d = depth ÷ median depth of the samples in the trailing
 * `trailing` minutes before it (at least minMinutes of samples since the last restart, C8). Events: "thin" once d < thin
 * has held for `hold` seconds, "thick" once d > thick has. Medians restart at session starts and gaps.
 */
export class LiquidityTracker {
  constructor(o = {}, gapOpts = {}) { this.o = { ...TRACKER_DEFAULTS, ...o }; this.gapOpts = gapOpts; this.reset(); }
  reset() { this.loop = new ColumnLoop(this.gapOpts); this.t = []; this.depth = []; this.d = []; this.med = []; this.events = []; this.restart(); }
  restart() { this.rq = new RollingQuantile(); this.q = []; this.qHead = 0; this.from = null; this.run = null; }
  update(columns, base) {
    const cb = { onColumn: (t, lv) => this.onColumn(t, lv), onGap: () => this.restart() };
    if (!this.loop.run(columns, base, null, cb, false)) { this.reset(); this.loop.run(columns, base, null, cb, false); }
    return this;
  }
  onColumn(t, levels) {
    const o = this.o, depth = nearDepth(levels, o.near, this.gapOpts.bands || null);
    while (this.qHead < this.q.length && this.q[this.qHead][0] < t - o.trailing * 60 * SEC) this.rq.remove(this.q[this.qHead++][1]);
    if (this.qHead > 8192) { this.q = this.q.slice(this.qHead); this.qHead = 0; }
    const ok = this.from != null && t - this.from >= o.minMinutes * 60 * SEC && this.rq.n > 0, med = ok ? this.rq.median() : null;
    const d = depth != null && med ? depth / med : null;
    this.t.push(t); this.depth.push(depth); this.d.push(d); this.med.push(med);
    const kind = d == null ? null : d < o.thin ? 'thin' : d > o.thick ? 'thick' : null;
    if (!kind) this.run = null;
    else if (!this.run || this.run.kind !== kind) this.run = { kind, from: t, fired: false };
    if (this.run && !this.run.fired && t - this.run.from >= o.hold * SEC) { this.run.fired = true; this.events.push({ kind, t, d, from: this.run.from }); }
    if (depth != null) { if (this.from == null) this.from = t; this.q.push([t, depth]); this.rq.add(depth); }
  }
}
