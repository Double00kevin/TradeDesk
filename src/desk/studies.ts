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

export const STATS_VERSION = 1;
/**
 * The statistics grid's rows: settings label, grid label, how a value is shown (count / signed / percent / seconds / rate /
 * ratio) and its definition (hover; the full table is docs/STUDIES.md#bar-statistics). Session rows come from sessionStats.
 */
export const STAT_DEFS: Record<string, { label: string; short: string; kind: 'count' | 'signed' | 'pct' | 'seconds' | 'rate' | 'ratio'; def: string }> = {
  volume: { label: 'Volume', short: 'ΣV', kind: 'count', def: 'all contracts (every side)' },
  delta: { label: 'Delta', short: 'ΔV', kind: 'signed', def: 'buy − sell' },
  deltaPct: { label: 'Delta %', short: 'Δ%', kind: 'pct', def: 'delta ÷ volume × 100 (no-side volume in the denominator)' },
  trades: { label: 'Trades', short: 'Trades', kind: 'count', def: 'prints (history bars: the source\'s count)' },
  orders: { label: 'Aggressive orders', short: 'Orders', kind: 'count', def: 'consecutive prints with the same time and side' },
  duration: { label: 'Bar duration', short: 'Time', kind: 'seconds', def: 'from the bar\'s start (time bars: the period start) to its last trade' },
  volRate: { label: 'Volume per second', short: 'V/s', kind: 'rate', def: 'volume ÷ duration' },
  tradeRate: { label: 'Trades per second', short: 'T/s', kind: 'rate', def: 'trades ÷ duration' },
  avgTrade: { label: 'Average trade size', short: 'V/T', kind: 'rate', def: 'volume ÷ trades' },
  avgOrder: { label: 'Average order size', short: 'V/O', kind: 'rate', def: 'volume ÷ aggressive orders' },
  buySell: { label: 'Buy ÷ sell', short: 'B/S', kind: 'ratio', def: 'buy volume ÷ sell volume (one-sided: no finite ratio)' },
  maxDelta: { label: 'Delta high', short: 'ΔMax', kind: 'signed', def: 'the highest running delta inside the bar after each print' },
  minDelta: { label: 'Delta low', short: 'ΔMin', kind: 'signed', def: 'the lowest running delta inside the bar after each print' },
  cotHigh: { label: 'Close of trade from high', short: 'COT H', kind: 'signed', def: 'net delta from the anchor print at the bar\'s high through its last print' },
  cotLow: { label: 'Close of trade from low', short: 'COT L', kind: 'signed', def: 'net delta from the anchor print at the bar\'s low through its last print' },
  cotHighPct: { label: 'Close of trade from high %', short: 'COT H%', kind: 'pct', def: 'COT high ÷ the volume of the same prints × 100' },
  cotLowPct: { label: 'Close of trade from low %', short: 'COT L%', kind: 'pct', def: 'COT low ÷ the volume of the same prints × 100' },
  buy: { label: 'Buy volume', short: 'Buy', kind: 'count', def: 'buy-aggressor contracts' },
  sell: { label: 'Sell volume', short: 'Sell', kind: 'count', def: 'sell-aggressor contracts' },
  unknown: { label: 'No-side volume', short: 'NoSide', kind: 'count', def: 'volume − buy − sell (prints without an aggressor side)' },
  sessionVolume: { label: 'Session volume (at the reset)', short: 'ΣV ses', kind: 'count', def: 'volume of the bars of this bar\'s reset segment up to it' },
  sessionDelta: { label: 'Session delta (at the reset)', short: 'ΔV ses', kind: 'signed', def: 'delta of the bars of this bar\'s reset segment up to it (the CVD pane\'s value)' },
};
/**
 * Per-bar statistics (rules and the table of every row in docs/STUDIES.md#bar-statistics). Unknown is null, never 0: side
 * values of a history bar without aggressor sides, orders / COT / delta extremes of bars without trade detail, ratios and
 * rates whose denominator is 0.
 */
export type Stat = { volume: number; buy: number | null; sell: number | null; unknown: number | null; delta: number | null; deltaPct: number | null; trades: number; orders: number | null;
  duration: number | null; volRate: number | null; tradeRate: number | null; avgTrade: number | null; avgOrder: number | null; buySell: number | null;
  maxDelta: number | null; minDelta: number | null; cotHigh: number | null; cotLow: number | null; cotHighPct: number | null; cotLowPct: number | null };
/**
 * Per-bar statistics ("Deep Stats"-style grid). COT (Close Of Trade) = net delta of the prints from the anchor print through
 * the bar's last print; the anchor is the print that first made the bar's high / low (cotFrom 'first', a re-test does not
 * reset it) or the last print at it ('last'). COT % = COT ÷ the volume of those prints × 100. Cancelled prints are skipped.
 */
export function barStats(bar: Bar, tape?: Tape, o: { cotFrom?: 'first' | 'last' } = {}): Stat {
  const sides = !bar.noAggressor, ratio = (a: number | null, b: number | null) => a === null || b === null || !(b > 0) ? null : a / b;
  let cotHigh: number | null = null, cotLow: number | null = null, cotHighPct: number | null = null, cotLowPct: number | null = null;
  if (tape && !bar.history && bar.first >= 0 && bar.last >= bar.first) {
    const end = Math.min(bar.last, tape.length - 1), last = o.cotFrom === 'last';
    let hiAt = -1, loAt = -1;
    for (let i = bar.first; i <= end; i++) {
      if (tape.flags[i] & FLAG.CANCELLED) continue;
      if (hiAt < 0 || tape.tick[i] > tape.tick[hiAt] || (last && tape.tick[i] === tape.tick[hiAt])) hiAt = i;
      if (loAt < 0 || tape.tick[i] < tape.tick[loAt] || (last && tape.tick[i] === tape.tick[loAt])) loAt = i;
    }
    if (hiAt >= 0) {
      const cot = (from: number) => { let d = 0, v = 0; for (let i = from; i <= end; i++) { if (tape.flags[i] & FLAG.CANCELLED) continue; d += tape.side[i] * tape.size[i]; v += tape.size[i]; } return [d, v] as const; };
      const [dh, vh] = cot(hiAt), [dl, vl] = cot(loAt);
      cotHigh = dh; cotLow = dl; cotHighPct = vh > 0 ? dh / vh * 100 : null; cotLowPct = vl > 0 ? dl / vl * 100 : null;
    }
  }
  const buy = sides ? bar.buy : null, sell = sides ? bar.sell : null, delta = sides ? bar.delta : null;
  const orders = bar.history || bar.first < 0 ? null : bar.orders, duration = bar.trades > 0 ? (bar.end - bar.start) / 1e6 : null;
  const path = !bar.history && sides && bar.trades > 0; // the running delta after each print is known
  return { volume: bar.volume, buy, sell, unknown: sides ? bar.volume - bar.buy - bar.sell : null, delta, deltaPct: delta === null || !(bar.volume > 0) ? null : delta / bar.volume * 100,
    trades: bar.trades, orders, duration, volRate: ratio(bar.volume, duration), tradeRate: ratio(bar.trades, duration), avgTrade: ratio(bar.volume, bar.trades), avgOrder: ratio(bar.volume, orders),
    buySell: ratio(buy, sell), maxDelta: path && bar.deltaMax !== -Infinity ? bar.deltaMax : null, minDelta: path && bar.deltaMin !== Infinity ? bar.deltaMin : null, cotHigh, cotLow, cotHighPct, cotLowPct };
}
export type SessionStat = { volume: number; delta: number | null; partial: boolean; uncertain: boolean };
/**
 * Session totals per bar (docs/STUDIES.md#bar-statistics, session rows): volume and delta of the bars of the bar's reset
 * segment (segmentOf of the bar's start, as VWAP / CVD) up to and including it. Delta is the CVD pane's value (null from a
 * bar without sides to the segment end). partial: the segment began before the loaded data (loadedFromUs); uncertain: this
 * or an earlier bar of the segment has an unresolved correction.
 */
export function sessionStats(bars: Bar[], segmentOf: (startUs: number) => number, loadedFromUs: number): SessionStat[] {
  const deltas = cvd(bars, segmentOf), out: SessionStat[] = [];
  let seg = NaN, volume = 0, uncertain = false;
  bars.forEach((bar, i) => {
    const s = segmentOf(bar.start);
    if (s !== seg) { seg = s; volume = 0; uncertain = false; }
    volume += bar.volume; if (bar.uncertain) uncertain = true;
    out.push({ volume, delta: deltas[i] ? deltas[i].close : null, partial: s * 1000 < loadedFromUs, uncertain });
  });
  return out;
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

/** reset: the zone / level was ended by the chart's session reset (endAtReset), not revisited. */
export type Zone = { from: number; to: number | null; lo: number; hi: number; side: 1 | -1; reset?: boolean };
/** The first bar after `from` in a later reset segment (endAtReset), or Infinity. */
const resetAfter = (bars: Bar[], from: number, segmentOf?: (startUs: number) => number) => {
  if (!segmentOf) return Infinity;
  const s = segmentOf(bars[from].start); for (let j = from + 1; j < bars.length; j++) if (segmentOf(bars[j].start) !== s) return j;
  return Infinity;
};
/**
 * Stacked-imbalance zones extended to the right until revisited: a zone created in bar i
 * ends at the first later bar whose range overlaps it (to = that bar), otherwise it stays
 * open (to = null). side 1 = buying imbalance (support), -1 = selling (resistance).
 * With segmentOf (End at the session reset; docs/STUDIES.md#session-reset) a zone not revisited before the next reset
 * segment ends at that segment's first bar (reset = true). compare / zero: the footprint's imbalance options.
 */
export function imbalanceZones(bars: Bar[], ratio = 3, minVolume = 5, stack = 3, o: { segmentOf?: (startUs: number) => number; compare?: 'diagonal' | 'horizontal'; zero?: 'minimum' | 'skip' | 'any' } = {}): Zone[] {
  const zones: Zone[] = [];
  bars.forEach((bar, i) => {
    if (!bar.fp.size) return;
    const imb = imbalances(bar.fp, ratio, minVolume, 1, stack, { compare: o.compare, zero: o.zero });
    for (const [lo, hi] of imb.stackedBuy) zones.push({ from: i, to: null, lo, hi, side: 1 });
    for (const [lo, hi] of imb.stackedSell) zones.push({ from: i, to: null, lo, hi, side: -1 });
  });
  for (const z of zones) {
    const stop = resetAfter(bars, z.from, o.segmentOf);
    for (let j = z.from + 1; j < bars.length; j++) { if (j >= stop) { z.to = j; z.reset = true; break; } if (bars[j].trades && bars[j].low <= z.hi && bars[j].high >= z.lo) { z.to = j; break; } }
  }
  return zones;
}
export type Level = { from: number; to: number | null; tick: number; side: 1 | -1; reset?: boolean };
/**
 * Unfinished auctions extended until repaired: an unfinished high (both sides traded at
 * the bar high) is repaired when a later bar trades above it; an unfinished low when a
 * later bar trades below it. side 1 = high, -1 = low. With segmentOf (End at the session reset) a level not repaired
 * before the next reset segment ends at that segment's first bar (reset = true).
 */
export function unfinishedLevels(bars: Bar[], segmentOf?: (startUs: number) => number): Level[] {
  const out: Level[] = [];
  bars.forEach((bar, i) => {
    if (!bar.fp.size) return;
    const u = unfinished(bar);
    if (u.high) out.push({ from: i, to: null, tick: bar.high, side: 1 });
    if (u.low) out.push({ from: i, to: null, tick: bar.low, side: -1 });
  });
  for (const l of out) {
    const stop = resetAfter(bars, l.from, segmentOf);
    for (let j = l.from + 1; j < bars.length; j++) { if (j >= stop) { l.to = j; l.reset = true; break; } if (bars[j].trades && (l.side > 0 ? bars[j].high > l.tick : bars[j].low < l.tick)) { l.to = j; break; } }
  }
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
