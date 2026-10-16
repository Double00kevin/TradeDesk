// Study calculations (our implementations; formulas documented in
// docs/DASHBOARD_DESIGN.md#proprietary-study-register). Pure functions over bars/tape so
// they are unit-testable and identical live and in replay.

import type { Bar } from './bars';
import { FLAG, type Tape } from '../core/tape.mjs';
// Shared with the desk server (pattern alerts) so a rule gives the same answer in both places.
import { sma, ema, vwap, cvd, unfinished } from '../core/indicators.mjs';
// vwap: session VWAP and standard-deviation bands from footprint volume-at-price (exact at the
// trade level, because every trade's price and size is in the footprint); resets when a bar
// starts a new session (sessionOf changes).
export { sma, ema, vwap, cvd, unfinished };

export type Profile = { rows: Map<number, [number, number, number]>; total: number; max: number; poc: number | null; vah: number | null; val: number | null };
/**
 * Volume profile over bars with POC and value area. Every profile in the desk (visible,
 * session, custom range, stats panel) uses finishProfile below, so they always agree.
 */
export function profile(bars: Bar[], valueArea = 0.7): Profile {
  const rows = new Map<number, [number, number, number]>(); let total = 0;
  for (const bar of bars) for (const [t, r] of bar.fp) {
    let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]);
    row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2];
  }
  return finishProfile(rows, total, valueArea);
}
/**
 * POC and value area — the one definition used everywhere:
 *  * volume per price includes prints with no aggressor (side unknown) — value area is about
 *    where volume traded, not who initiated it;
 *  * POC = price with the most volume; ties → the lower price;
 *  * value area (default 70%) grows from the POC two prices at a time (the standard
 *    Market Profile method): compare the sum of the next two prices above with the next two
 *    below and add the larger pair; on equal sums add the upper pair; at the profile edge
 *    the remaining single price counts as the pair; stop once ≥ 70% of total is inside.
 *  Worked example (tests/desk-bars): volumes 10, 40, 20, 10 at ticks 0..3 → POC 1,
 *  above-pair 30 vs below 10 → add ticks 2–3 → 70/80 = 87.5% ≥ 70% → VAL 1, VAH 3.
 */
export function finishProfile(rows: Map<number, [number, number, number]>, total: number, valueArea = 0.7): Profile {
  if (!rows.size) return { rows, total: 0, max: 0, poc: null, vah: null, val: null };
  let poc = 0, max = -1;
  for (const [t, r] of rows) { const v = r[0] + r[1] + r[2]; if (v > max || (v === max && t < poc)) { max = v; poc = t; } }
  const vol = (t: number) => { const r = rows.get(t); return r ? r[0] + r[1] + r[2] : 0; };
  let hi = poc, lo = poc, inside = max;
  const top = Math.max(...rows.keys()), bottom = Math.min(...rows.keys());
  while (inside < total * valueArea && (hi < top || lo > bottom)) {
    const up = hi < top ? vol(hi + 1) + vol(hi + 2) : -1, down = lo > bottom ? vol(lo - 1) + vol(lo - 2) : -1;
    if (up >= down) { hi = Math.min(top, hi + 2); inside += Math.max(0, up); } else { lo = Math.max(bottom, lo - 2); inside += Math.max(0, down); }
  }
  return { rows, total, max, poc, vah: hi, val: lo };
}

/**
 * Diagonal imbalances: buyers at t when ask(t) ≥ ratio × bid(t−1); sellers at t when
 * bid(t) ≥ ratio × ask(t+1). Ticks are footprint rows (pass the row grouping in `step`).
 * Stacked = at least `stack` consecutive rows of the same side.
 */
import { imbalances } from '../core/orderflow.mjs';
export { imbalances };


export type BigTrade = { time: number; tick: number; size: number; side: number; prints: number; low: number; high: number };
/**
 * Big trades: consecutive prints with the same timestamp and aggressor side are one
 * aggressive order (a sweep across levels); orders with total size ≥ threshold qualify.
 * Threshold 'auto' uses the 99.5th percentile of aggregated order size in the scanned span.
 */
export function bigTrades(tape: Tape, from: number, to: number, threshold: number | 'auto' = 'auto'): BigTrade[] {
  const orders: BigTrade[] = [];
  let i = from;
  while (i < to) {
    if (tape.flags[i] & FLAG.CANCELLED) { i++; continue; } // cancelled trades are not part of any order
    const time = tape.time[i], side = tape.side[i];
    let size = 0, pv = 0, prints = 0, lo = Infinity, hi = -Infinity, j = i;
    while (j < to && tape.time[j] === time && tape.side[j] === side) { if (tape.flags[j] & FLAG.CANCELLED) { j++; continue; } size += tape.size[j]; pv += tape.size[j] * tape.tick[j]; prints++; lo = Math.min(lo, tape.tick[j]); hi = Math.max(hi, tape.tick[j]); j++; }
    orders.push({ time, tick: Math.round(pv / size), size, side, prints, low: lo, high: hi });
    i = j;
  }
  let min = typeof threshold === 'number' ? threshold : 0;
  if (threshold === 'auto' && orders.length) { const sizes = orders.map(o => o.size).sort((a, b) => a - b); min = Math.max(10, sizes[Math.floor(sizes.length * 0.995)]); }
  return orders.filter(o => o.size >= min);
}

/** cotHigh/cotLow are null when the bar has no tick data (history minute bars): unknown, not 0. */
export type Stat = { volume: number; delta: number; deltaPct: number; trades: number; duration: number; maxDelta: number; minDelta: number; cotHigh: number | null; cotLow: number | null; buy: number; sell: number };
/** Per-bar statistics ("Deep Stats"-style grid). COT = delta accumulated since the bar's high/low was first made (a re-test does not reset it). */
export function barStats(bar: Bar, tape?: Tape): Stat {
  let cotHigh: number | null = null, cotLow: number | null = null;
  if (tape && bar.first >= 0 && bar.last >= bar.first) {
    cotHigh = 0; cotLow = 0;
    let hiAt = bar.first, loAt = bar.first;
    for (let i = bar.first; i <= bar.last; i++) { if (tape.flags[i] & FLAG.CANCELLED) continue; if (tape.tick[i] > tape.tick[hiAt]) hiAt = i; if (tape.tick[i] < tape.tick[loAt]) loAt = i; }
    for (let i = hiAt; i <= bar.last; i++) cotHigh += tape.side[i] * tape.size[i];
    for (let i = loAt; i <= bar.last; i++) cotLow += tape.side[i] * tape.size[i];
  }
  return { volume: bar.volume, delta: bar.delta, deltaPct: bar.volume ? bar.delta / bar.volume * 100 : 0, trades: bar.trades, duration: (bar.end - bar.start) / 1e6,
    maxDelta: bar.deltaMax === -Infinity ? 0 : bar.deltaMax, minDelta: bar.deltaMin === Infinity ? 0 : bar.deltaMin, cotHigh, cotLow, buy: bar.buy, sell: bar.sell };
}

/**
 * Group bars into higher-timeframe boxes (overlay timeframe highlight). `anchor` is either a
 * fixed anchor time (µs) or a function giving each bar's box start — the chart passes one
 * anchored to the bar's own trading-session open (see sessionBucket).
 */
export function higherTimeframe(bars: Bar[], seconds: number, anchor: number | ((startUs: number) => number) = 0) {
  const period = seconds * 1e6, out: { start: number; first: number; last: number; open: number; high: number; low: number; close: number }[] = [];
  bars.forEach((bar, i) => {
    const start = typeof anchor === 'function' ? anchor(bar.start) : anchor + Math.floor((bar.start - anchor) / period) * period;
    let box = out[out.length - 1];
    if (!box || box.start !== start) { box = { start, first: i, last: i, open: bar.open, high: bar.high, low: bar.low, close: bar.close }; out.push(box); }
    box.last = i; box.high = Math.max(box.high, bar.high); box.low = Math.min(box.low, bar.low); box.close = bar.close;
  });
  return out;
}

// TPO / market profile: see ./tpo.ts (configurable periods, period identity, observed or range-filled prices).

export type Zone = { from: number; to: number | null; lo: number; hi: number; side: 1 | -1 };
/**
 * Stacked-imbalance zones extended to the right until revisited: a zone created in bar i
 * ends at the first later bar whose range overlaps it (to = that bar), otherwise it stays
 * open (to = null). side 1 = buying imbalance (support), -1 = selling (resistance).
 */
export function imbalanceZones(bars: Bar[], ratio = 3, minVolume = 5, stack = 3): Zone[] {
  const zones: Zone[] = [];
  bars.forEach((bar, i) => {
    if (!bar.fp.size) return;
    const imb = imbalances(bar.fp, ratio, minVolume, 1, stack);
    for (const [lo, hi] of imb.stackedBuy) zones.push({ from: i, to: null, lo, hi, side: 1 });
    for (const [lo, hi] of imb.stackedSell) zones.push({ from: i, to: null, lo, hi, side: -1 });
  });
  for (const z of zones) for (let j = z.from + 1; j < bars.length; j++) if (bars[j].trades && bars[j].low <= z.hi && bars[j].high >= z.lo) { z.to = j; break; }
  return zones;
}
export type Level = { from: number; to: number | null; tick: number; side: 1 | -1 };
/**
 * Unfinished auctions extended until repaired: an unfinished high (both sides traded at
 * the bar high) is repaired when a later bar trades above it; an unfinished low when a
 * later bar trades below it. side 1 = high, -1 = low.
 */
export function unfinishedLevels(bars: Bar[]): Level[] {
  const out: Level[] = [];
  bars.forEach((bar, i) => {
    if (!bar.fp.size) return;
    const u = unfinished(bar);
    if (u.high) out.push({ from: i, to: null, tick: bar.high, side: 1 });
    if (u.low) out.push({ from: i, to: null, tick: bar.low, side: -1 });
  });
  for (const l of out) for (let j = l.from + 1; j < bars.length; j++) if (bars[j].trades && (l.side > 0 ? bars[j].high > l.tick : bars[j].low < l.tick)) { l.to = j; break; }
  return out;
}

/**
 * Box start for a bar (µs) anchored to its trading session: periods of a day or more give one
 * box per session; shorter periods count from the session open (e.g. 4h boxes from 17:00 CT:
 * 17–21, 21–01, …), so boxes never straddle a session boundary. sessionOfMs gives the
 * session start (ms) of a time (µs).
 */
export function sessionBucket(startUs: number, seconds: number, sessionOfMs: (us: number) => number) {
  const s0 = sessionOfMs(startUs) * 1000;
  if (seconds >= 86400) return s0;
  const period = seconds * 1e6; return s0 + Math.floor((startUs - s0) / period) * period;
}

/** Readout note for a bar's data quality: trades corrected/cancelled by the source, an unresolved correction, late prints. */
export function barQuality(bar: { corrected?: number; uncertain?: boolean; late?: number }): string {
  const parts: string[] = [];
  if (bar.corrected) parts.push(bar.corrected + ' corrected');
  if (bar.uncertain) parts.push('unresolved correction');
  if (bar.late) parts.push(bar.late + ' late');
  return parts.length ? `<span class="warn chart-quality">${parts.join(' · ')}</span>` : '';
}
