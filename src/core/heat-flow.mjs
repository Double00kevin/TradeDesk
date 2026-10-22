// Liquidity added / removed beside the heatmap (F12.03; docs/HEATMAP.md#flow). From consecutive heat columns: per
// sample interval, resting size added and removed at the levels near the best bid / ask, and how much of each removal
// is linked to executions by the tape. Removal not linked to a print is "unknown cause": the heat columns hold
// market-by-price sizes (and MBO sizes beyond the MBP range), not order events, so a cancel cannot be told from a
// modify or a fill the tape did not show. Pure: the result is a function of the arrays as they are now, so an
// incremental tracker equals a fresh one (tested) and a replay paused at C equals a live run at C.

import { HeatCursor } from './heatmap.mjs';
import { isCancelled } from './tape.mjs';
import { REGIME_DEFAULTS } from './regime.mjs';

export const FLOW_SERIES = ['added', 'removed', 'net', 'executed', 'unknown'];
export const FLOW_LABELS = { added: 'Added', removed: 'Removed', net: 'Net (added − removed)', executed: 'Removed by executions', unknown: 'Removed, unknown cause' };

export class FlowTracker {
  /** depthTicks: levels from the previous sample's best bid (down) / best ask (up) that are compared. */
  constructor({ depthTicks = 10, gapMs = REGIME_DEFAULTS.gapMs, staleMs = REGIME_DEFAULTS.staleMs } = {}) {
    this.depth = depthTicks; this.gapMs = gapMs; this.staleMs = staleMs;
    this.cursor = new HeatCursor(); this.colIndex = -1;
    this.prev = null; this.prevT = null; this.staleFrom = null;
    /** Transitions: { t0, t1, gap, addB, addA, remB: [tick, q]…, remA: [tick, q]… } */
    this.steps = []; this.pending = false;
  }
  /** Apply new columns, at most `budget` per call (`pending` until all are applied); false when trimmed past what was applied. */
  addColumns(columns, base, budget = Infinity) {
    if (this.colIndex >= 0 && this.colIndex < base) return false;
    if (this.colIndex < 0) { let i = 0; while (i < columns.length && !columns[i].k) i++; this.colIndex = base + i; }
    const end = Math.min(columns.length, this.colIndex - base + budget);
    for (let i = this.colIndex - base; i < end; i++) this.apply(columns[i]);
    this.colIndex = base + end; this.pending = end < columns.length;
    return true;
  }
  apply(col) {
    const levels = this.cursor.apply(col), t = col.t, D = this.depth;
    let gap = this.prevT != null && t - this.prevT > this.gapMs;
    if (col.e === 0) { if (this.staleFrom == null) this.staleFrom = this.prevT ?? t; if (t - this.staleFrom >= this.staleMs) gap = true; } else this.staleFrom = null;
    const at = (k, side) => { const l = levels.get(k); return l ? l[side] : 0; };
    const p = this.prev;
    if (p) {
      const step = { t0: this.prevT, t1: t, gap, addB: 0, addA: 0, remB: [], remA: [] };
      if (!gap) {
        // The previous sample's window: D ticks down from its best bid, D up from its best ask (only those sizes are kept).
        if (p.bb != null) for (let j = 0; j < D; j++) { const k = p.bb - j, d = at(k, 0) - p.bid[j]; if (d > 0) step.addB += d; else if (d < 0) step.remB.push(k, -d); }
        if (p.ba != null) for (let j = 0; j < D; j++) { const k = p.ba + j, d = at(k, 1) - p.ask[j]; if (d > 0) step.addA += d; else if (d < 0) step.remA.push(k, -d); }
      }
      this.steps.push(step);
    }
    let bb = null, ba = null;
    for (const [tick, [b, a]] of levels) { if (b > 0 && (bb == null || tick > bb)) bb = tick; if (a > 0 && (ba == null || tick < ba)) ba = tick; }
    const bid = new Float64Array(D), ask = new Float64Array(D);
    for (let j = 0; j < D; j++) { if (bb != null) bid[j] = at(bb - j, 0); if (ba != null) ask[j] = at(ba + j, 1); }
    this.prev = { bb, ba, bid, ask }; this.prevT = t;
  }
  /**
   * Attribute removals with the tape and return the steps from `fromMs` on: { t, gap, added, removed, executed, unknown }
   * per side ('both' | 'bid' | 'ask'). A removal at a bid tick is linked to sell-aggressor prints at that tick with source
   * time in (t0, t1] (ask: buy-aggressor prints), up to the removed size; unknown-side prints are never assigned a side
   * (C2), so a removal they may explain stays "unknown cause".
   */
  evaluate(tape, side = 'both', fromMs = -Infinity) {
    const out = [];
    for (const s of this.steps) {
      if (s.t0 < fromMs) continue;
      if (s.gap) { out.push({ t: s.t1, gap: true, added: 0, removed: 0, executed: 0, unknown: 0 }); continue; }
      let added = 0, removed = 0, executed = 0;
      const traded = side === 'both' || side === 'bid' ? tradedAt(tape, s.t0, s.t1, -1) : null, tradedA = side === 'both' || side === 'ask' ? tradedAt(tape, s.t0, s.t1, 1) : null;
      if (traded) { added += s.addB; for (let i = 0; i < s.remB.length; i += 2) { const q = s.remB[i + 1]; removed += q; executed += Math.min(q, traded.get(s.remB[i]) || 0); } }
      if (tradedA) { added += s.addA; for (let i = 0; i < s.remA.length; i += 2) { const q = s.remA[i + 1]; removed += q; executed += Math.min(q, tradedA.get(s.remA[i]) || 0); } }
      out.push({ t: s.t1, gap: false, added, removed, executed, unknown: removed - executed });
    }
    return out;
  }
}
/** Volume per tick of prints with the given aggressor side and source time in (t0, t1] ms (cancelled prints excluded). */
function tradedAt(tape, t0, t1, side) {
  const m = new Map(); if (!tape) return m;
  for (let i = tape.lowerBound(t0 * 1000); i < tape.length && tape.time[i] <= t1 * 1000; i++) {
    if (tape.time[i] <= t0 * 1000 || tape.side[i] !== side || isCancelled(tape, i)) continue;
    m.set(tape.tick[i], (m.get(tape.tick[i]) || 0) + tape.size[i]);
  }
  return m;
}

/**
 * Per-bar values of the flow steps: for each bar (start µs, sorted), the sum of each series over steps whose time falls
 * in the bar, `gap` when one of them is a gap, and a cumulative line of the chosen series with its reset and decay:
 * reset 'session' (segmentOf changes), 'none', or 'anchor' (only steps at or after anchorMs count); decay half-life H
 * seconds: c(t) = c(t_prev) × 0.5^((t − t_prev) / H) + x (H = 0: no decay). A bar no step reaches is null.
 */
/** @param {any[]} steps @param {number[]} barStarts @param {{ series?: string, reset?: string, decaySec?: number, anchorMs?: number, segmentOf?: (us: number) => any }} [o] */
export function flowBars(steps, barStarts, { series = 'net', reset = 'session', decaySec = 0, anchorMs = 0, segmentOf = (_us) => 0 } = {}) {
  const n = barStarts.length, bars = new Array(n).fill(null);
  let k = 0, cum = 0, lastT = null, seg;
  const cumulative = new Array(n).fill(null);
  for (const s of steps) {
    const tUs = s.t * 1000;
    while (k + 1 < n && barStarts[k + 1] <= tUs) k++;
    if (!n || tUs < barStarts[0]) continue;
    const b = bars[k] || (bars[k] = { added: 0, removed: 0, net: 0, executed: 0, unknown: 0, gap: false });
    if (s.gap) { b.gap = true; continue; }
    b.added += s.added; b.removed += s.removed; b.net += s.added - s.removed; b.executed += s.executed; b.unknown += s.unknown;
    if (reset === 'anchor' && s.t < anchorMs) continue;
    const g = reset === 'session' ? segmentOf(tUs) : 0;
    if (seg !== undefined && g !== seg) { cum = 0; lastT = null; }
    seg = g;
    if (decaySec > 0 && lastT != null) cum *= Math.pow(0.5, (s.t - lastT) / 1000 / decaySec);
    const x = series === 'net' ? s.added - s.removed : s[series];
    cum += x; lastT = s.t; cumulative[k] = cum;
  }
  return { bars, cumulative };
}
