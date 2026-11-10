// Bar construction from the trade tape: time, tick, volume, range, Renko and delta bars,
// each carrying a full footprint (volume by price split by aggressor side). Builders are
// incremental: append new trades as they arrive; rebuild when the tape is replaced.
//
// Conventions (our implementation, documented in archive/process-2026-11/DASHBOARD_DESIGN.md#engineering-defaults):
//  * time bars are half-open [start, start+period), aligned to UTC for periods that divide
//    an hour and to the session open otherwise;
//  * volume bars never split a trade (a bar closes once it reaches or exceeds the size);
//  * delta bars close when |buy − sell| inside the bar reaches the size; trades without an
//    aggressor do not move delta;
//  * range bars close when high − low reaches the range; the next trade opens a new bar;
//  * Renko bricks are N ticks; a reversal needs a 2N move from the last brick close.
// Day / week / month bars, vol bars, point and figure and the full rules: docs/CHART.md#bars.

import { FLAG, type Tape } from '../core/tape.mjs';
import { tradingDate, sessionFor, localToUtc } from '../core/session.mjs';
import { bandOrdinal, ordinalIndex } from '../core/band-grid.mjs';
/** Grid-index tick bands of a variable-tick instrument (core/instrument.mjs gridBands); null = fixed tick. */
export type GridBands = { lo: number | null; hi: number | null; step: number }[] | null;

export type BarSpec =
  | { kind: 'time'; seconds: number }
  | { kind: 'tick'; count: number }
  | { kind: 'volume'; size: number }
  | { kind: 'range'; ticks: number }
  | { kind: 'renko'; ticks: number }
  | { kind: 'delta'; size: number }
  | { kind: 'period'; unit: 'day' | 'week' | 'month'; count: number }
  | { kind: 'vol'; target: number; reversal: number }
  /** Point and figure: box × reversal; `method` 'close' builds the boxes from the closes of `base`-second intervals (default 60), else every trade's price (high / low). */
  | { kind: 'pnf'; box: number; reversal: number; method?: 'close'; base?: number };

/** Bars of less than a day (a trading date): the TPO, intraday resets and minute history apply to these only. */
export function isIntraday(s: BarSpec) { return s.kind !== 'period' && !(s.kind === 'time' && s.seconds >= 86400); }
/**
 * A saved or typed spec as this build reads it (docs/CHART.md#bars): whole-day time specs become day bars; anything
 * malformed is null.
 */
export function readSpec(x: any): BarSpec | null {
  if (!x || typeof x !== 'object') return null;
  const pos = (v: any) => Number.isFinite(v) && v > 0, whole = (v: any) => Number.isInteger(v) && v > 0;
  switch (x.kind) {
    case 'time': if (!pos(x.seconds)) return null; return x.seconds % 86400 === 0 ? { kind: 'period', unit: 'day', count: x.seconds / 86400 } : { kind: 'time', seconds: x.seconds };
    case 'tick': return whole(x.count) ? { kind: 'tick', count: x.count } : null;
    case 'volume': return pos(x.size) ? { kind: 'volume', size: x.size } : null;
    case 'range': return whole(x.ticks) ? { kind: 'range', ticks: x.ticks } : null;
    case 'renko': return whole(x.ticks) ? { kind: 'renko', ticks: x.ticks } : null;
    case 'delta': return pos(x.size) ? { kind: 'delta', size: x.size } : null;
    case 'period': return ['day', 'week', 'month'].includes(x.unit) && whole(x.count) ? { kind: 'period', unit: x.unit, count: x.count } : null;
    case 'vol': return whole(x.target) && whole(x.reversal) ? { kind: 'vol', target: x.target, reversal: x.reversal } : null;
    case 'pnf': if (!whole(x.box) || !whole(x.reversal)) return null;
      if (x.method === 'close') return whole(x.base ?? 60) && (x.base ?? 60) <= 86400 ? { kind: 'pnf', box: x.box, reversal: x.reversal, method: 'close', base: x.base ?? 60 } : null;
      return x.method === undefined || x.method === 'hl' ? { kind: 'pnf', box: x.box, reversal: x.reversal } : null;
  }
  return null;
}

const DAY_MS = 86400e3, WEEK0 = Date.UTC(1970, 0, 5); // 1970-01-05 is a Monday
/**
 * The day / week / month bucket of a trading date 'YYYY-MM-DD' (docs/CHART.md#bars): a period index and the period's
 * first calendar day. count > 1 groups consecutive periods from 1970-01-01 (days), 1970-01-05 (weeks), January 1970 (months).
 */
export function periodOf(date: string, unit: 'day' | 'week' | 'month', count = 1): { index: number; first: string } {
  const [y, m, d] = date.split('-').map(Number), utc = Date.UTC(y, m - 1, d);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if (unit === 'day') { const k = Math.floor(utc / DAY_MS / count); return { index: k, first: iso(k * count * DAY_MS) }; }
  if (unit === 'week') { const k = Math.floor((utc - WEEK0) / (7 * DAY_MS) / count); return { index: k, first: iso(WEEK0 + k * count * 7 * DAY_MS) }; }
  const k = Math.floor(((y - 1970) * 12 + m - 1) / count), mo = k * count;
  return { index: k, first: iso(Date.UTC(1970 + Math.floor(mo / 12), mo % 12, 1)) };
}
/** µs of 00:00 exchange time on a calendar date 'YYYY-MM-DD': the start key of a day / week / month bar. */
export function dateStartUs(exchange: string, date: string) {
  const [y, m, d] = date.split('-').map(Number); return localToUtc(y, m, d, 0, 0, sessionFor(exchange).zone) * 1000;
}

export class Bar {
  start = 0; end = 0; open = 0; high = -Infinity; low = Infinity; close = 0;
  volume = 0; buy = 0; sell = 0; trades = 0; deltaMax = -Infinity; deltaMin = Infinity;
  /** tick → [sellAggressor (hit bid), buyAggressor (lifted ask), noAggressor] */
  fp = new Map<number, [number, number, number]>();
  first = -1; last = -1; history = false;
  /** History bar whose source did not say which side was the aggressor: buy/sell/delta are unknown (0 here), not zero. */
  noAggressor = false;
  /** History bar with traded volume whose source sent no volume profile for some of it: the footprint is incomplete. */
  fpMissing = false;
  /**
   * History bars only (historyBars): the source rows behind the bar, which may start after the bar's bucket start —
   * [start, end) µs of the first row, and of the first row that reached the bar's high / low. null on tape-built bars.
   */
  sourceStart: number | null = null; highRow: [number, number] | null = null; lowRow: [number, number] | null = null;
  /** Trades in this bar changed by a correction (cancelled or corrected) when the bar was built; the values include them as corrected. */
  corrected = 0;
  /** A trade in this bar has a correction that could not be applied: its values may be wrong. */
  uncertain = false;
  /** Prints placed in this bar whose source time was earlier (late prints). */
  late = 0;
  /** Aggressive orders: consecutive prints with the same time and side count as one (cancelled prints excluded). */
  orders: number | null = 0; lastPrintTime = -1; lastPrintSide = 2; // null: not known (history bars carry no print grouping)
  /** Day / week / month bars: a bar joined from history rows and tape trades (each part only as complete as its source). */
  mixed = false;
  /** Mixed bars only: the tape part's own side totals (shown beside an unknown delta when the history part has no sides). */
  tapePart: { volume: number; buy: number; sell: number; noAggressor: boolean } | null = null;
  /** Day / week / month bars: the trading date of the newest trade or history row in the bar. */
  lastDate: string | null = null;
  get delta() { return this.buy - this.sell; }
  add(time: number, tick: number, size: number, side: number) {
    if (this.trades === 0) { this.open = tick; this.start = this.start || time; }
    this.close = tick; this.end = time;
    if (tick > this.high) this.high = tick; if (tick < this.low) this.low = tick;
    this.volume += size; this.trades++;
    let row = this.fp.get(tick); if (!row) this.fp.set(tick, row = [0, 0, 0]);
    if (side > 0) { this.buy += size; row[1] += size; } else if (side < 0) { this.sell += size; row[0] += size; } else row[2] += size;
    const d = this.buy - this.sell; if (d > this.deltaMax) this.deltaMax = d; if (d < this.deltaMin) this.deltaMin = d;
  }
  /** Price with the largest volume (point of control). */
  poc(): number {
    let best = this.close, max = -1;
    for (const [t, r] of this.fp) { const v = r[0] + r[1] + r[2]; if (v > max) { max = v; best = t; } }
    return best;
  }
}

export function specLabel(s: BarSpec): string {
  switch (s.kind) {
    case 'time': return s.seconds % 86400 === 0 ? s.seconds / 86400 + 'D' : s.seconds % 3600 === 0 ? s.seconds / 3600 + 'h' : s.seconds % 60 === 0 ? s.seconds / 60 + 'm' : s.seconds + 's';
    case 'tick': return s.count + 'T'; case 'volume': return s.size + 'V'; case 'range': return s.ticks + 'R'; case 'renko': return s.ticks + 'Rk'; case 'delta': return s.size + 'Δ';
    case 'period': return s.count + (s.unit === 'day' ? 'D' : s.unit === 'week' ? 'W' : 'Mo');
    case 'vol': return s.target + '/' + s.reversal + 'VB';
    case 'pnf': return s.box + 'x' + s.reversal + 'PF' + (s.method === 'close' ? 'c' + specLabel({ kind: 'time', seconds: s.base ?? 60 }) : '');
  }
}
export function parseSpec(text: string): BarSpec | null {
  const t = text.trim(), two = /^(\d+)(?:\/|x)(\d+)(VB|PF)(?:c(\d+)(s|m|h))?$/.exec(t);
  if (two && two[3] === 'VB' && two[4]) return null;
  if (two) return readSpec(two[3] === 'VB' ? { kind: 'vol', target: Number(two[1]), reversal: Number(two[2]) } : two[4] ? { kind: 'pnf', box: Number(two[1]), reversal: Number(two[2]), method: 'close', base: Number(two[4]) * (two[5] === 'h' ? 3600 : two[5] === 'm' ? 60 : 1) } : { kind: 'pnf', box: Number(two[1]), reversal: Number(two[2]) });
  const m = /^(\d+(?:\.\d+)?)(s|m|h|D|W|Mo|T|V|R|Rk|Δ|d)$/.exec(t); if (!m) return null;
  const n = Number(m[1]);
  switch (m[2]) {
    case 's': return { kind: 'time', seconds: n }; case 'm': return { kind: 'time', seconds: n * 60 }; case 'h': return { kind: 'time', seconds: n * 3600 };
    case 'D': case 'W': case 'Mo': return readSpec({ kind: 'period', unit: m[2] === 'D' ? 'day' : m[2] === 'W' ? 'week' : 'month', count: n });
    case 'T': return { kind: 'tick', count: n }; case 'V': return { kind: 'volume', size: n };
    case 'R': return { kind: 'range', ticks: n }; case 'Rk': return { kind: 'renko', ticks: n }; case 'Δ': case 'd': return { kind: 'delta', size: n };
  }
  return null;
}

export class BarBuilder {
  bars: Bar[] = [];
  processed = 0;
  private renkoClose: number | null = null; private renkoDir = 0;
  /** Vol bars: the side of the current bar's most recent new extreme (1 high, −1 low, 0 none yet). */
  private volExt = 0;
  /** Point and figure: the current column's direction (1 X, −1 O, 0 not set) and its top / bottom box. */
  private pnf = { dir: 0, top: 0, bottom: 0 };
  /** Close-method point and figure: the base interval in progress (start µs) and its last trade's tick; whether a close has set the boxes yet. */
  private pnfBase: { start: number; tick: number } | null = null; private pnfInit = false;
  /** Trading date per UTC minute (day / week / month bars; tradingDate is the same within a minute). */
  private dateMemo = { minute: NaN, date: '' };
  /**
   * `bands`: a variable-tick instrument's grid bands (gridBands). Range, Renko, vol and point-and-figure sizes are then BAND
   * ticks (docs/DEFINITIONS.md#band-tick-bars): the rules run on band-tick ordinals (core/band-grid.mjs) and prices stay
   * exact grid indices. null (fixed tick): ordinal = index, the bars are unchanged.
   */
  constructor(public spec: BarSpec, public sessionStart = 0, public exchange = 'CME', public bands: GridBands = null) {}
  /** Band-tick ordinal of a grid index, and back (identity for a fixed tick). */
  ord(k: number) { return this.bands ? bandOrdinal(this.bands, k) : k; }
  idx(o: number) { return this.bands ? ordinalIndex(this.bands, o) : o; }
  /** Cancelled trades seen in a time period before its first counted trade: noted on that bar when it appears. */
  private carry: { start: number; n: number } | null = null;
  /** Construction state of the newest bar (countdown / progress text, ./chart/series.ts). */
  state() { return { renkoClose: this.renkoClose, renkoDir: this.renkoDir, volExt: this.volExt, pnf: { ...this.pnf }, bands: this.bands }; }
  reset() { this.bars = []; this.processed = 0; this.renkoClose = null; this.renkoDir = 0; this.carry = null; this.volExt = 0; this.pnf = { dir: 0, top: 0, bottom: 0 }; this.pnfBase = null; this.pnfInit = false; }
  private dateOf(us: number) {
    const minute = Math.floor(us / 60e6);
    if (minute !== this.dateMemo.minute) this.dateMemo = { minute, date: tradingDate(this.exchange, us / 1000) };
    return this.dateMemo.date;
  }
  private bucket(time: number) {
    const s = this.spec;
    if (s.kind === 'period') return dateStartUs(this.exchange, periodOf(this.dateOf(time), s.unit, s.count).first);
    const period = (s as { seconds: number }).seconds * 1e6;
    const anchor = 3600 % (s as { seconds: number }).seconds === 0 ? 0 : this.sessionStart;
    return anchor + Math.floor((time - anchor) / period) * period;
  }
  private put(bar: Bar, i: number, time: number, tick: number, size: number, side: number, flags: number) {
    bar.add(time, tick, size, side); bar.last = i; if (bar.first < 0) bar.first = i;
    if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders = (bar.orders ?? 0) + 1; bar.lastPrintTime = time; bar.lastPrintSide = side; }
    if (flags & (FLAG.CORRECTED | FLAG.UNCERTAIN | FLAG.LATE)) { if (flags & FLAG.CORRECTED) bar.corrected++; if (flags & FLAG.UNCERTAIN) bar.uncertain = true; if (flags & FLAG.LATE) bar.late++; }
  }
  /** Point and figure: a column's open / high / low / close from its boxes (docs/CHART.md#bars). */
  private pnfShape(bar: Bar, box: number) {
    const p = this.pnf; bar.low = this.idx(p.bottom * box); bar.high = this.idx((p.top + 1) * box - 1);
    if (p.dir >= 0) { bar.open = bar.low; bar.close = bar.high; } else { bar.open = bar.high; bar.close = bar.low; }
  }
  /** Consume trades [processed, tape.length). Returns true when bars changed. */
  update(tape: Tape): boolean {
    if (tape.length < this.processed) this.reset();
    if (tape.length === this.processed) return false;
    const s = this.spec;
    for (let i = this.processed; i < tape.length; i++) {
      const time = tape.time[i], tick = tape.tick[i], size = tape.size[i], side = tape.side[i], flags = tape.flags[i];
      let bar = this.bars[this.bars.length - 1];
      if (flags & FLAG.CANCELLED) { // kept in the tape for the record; counts for nothing. Noted on the time bar it falls in.
        if (s.kind === 'time' || s.kind === 'period') { const start = this.bucket(time); if (bar && bar.start === start) bar.corrected++; else this.carry = { start, n: (this.carry?.start === start ? this.carry.n : 0) + 1 }; }
        continue;
      }
      switch (s.kind) {
        case 'time': case 'period': {
          const start = this.bucket(time);
          if (!bar || bar.start !== start) { bar = new Bar(); bar.start = start; bar.first = i; this.bars.push(bar); if (this.carry?.start === start) bar.corrected += this.carry.n; this.carry = null; }
          if (s.kind === 'period') bar.lastDate = this.dateOf(time);
          break;
        }
        case 'tick': if (!bar || bar.trades >= s.count) { bar = this.next(time, i); } break;
        case 'volume': if (!bar || bar.volume >= s.size) { bar = this.next(time, i); } break;
        case 'delta': if (!bar || Math.abs(bar.delta) >= s.size) { bar = this.next(time, i); } break;
        case 'range': if (!bar || (this.ord(bar.high) - this.ord(bar.low) >= s.ticks && bar.trades > 0) || (bar.trades > 0 && this.ord(Math.max(bar.high, tick)) - this.ord(Math.min(bar.low, tick)) > s.ticks)) { bar = this.next(time, i); } break;
        case 'vol': {
          // Target reached: a move of `reversal` ticks back from the most recent extreme closes the bar; that trade opens the next.
          if (!bar) { bar = this.next(time, i); this.volExt = 0; }
          else if (this.ord(bar.high) - this.ord(bar.low) >= s.target && ((this.volExt > 0 && this.ord(tick) <= this.ord(bar.high) - s.reversal) || (this.volExt < 0 && this.ord(tick) >= this.ord(bar.low) + s.reversal))) { bar = this.next(time, i); this.volExt = 0; }
          const fresh = bar.trades === 0, hi = bar.high, lo = bar.low;
          this.put(bar, i, time, tick, size, side, flags);
          if (!fresh) { if (tick > hi) this.volExt = 1; else if (tick < lo) this.volExt = -1; }
          continue;
        }
        case 'pnf': if (s.method === 'close') {
          // Close method (docs/CHART.md#bars): the boxes move only on the close (last trade) of each completed base interval,
          // read when the first trade of a later interval arrives (the forming interval's close is never used). A reversal
          // starts the new column with that trade; the closing interval's trades stay in the column they printed in.
          const period = (s.base ?? 60) * 1e6, anchor = 3600 % (s.base ?? 60) === 0 ? 0 : this.sessionStart, start = anchor + Math.floor((time - anchor) / period) * period;
          if (this.pnfBase && this.pnfBase.start !== start) {
            const k = Math.floor(this.ord(this.pnfBase.tick) / s.box), p = this.pnf;
            if (!this.pnfInit) { this.pnf = { dir: 0, top: k, bottom: k }; this.pnfInit = true; }
            else if (p.dir === 0) { if (k > p.top) { p.dir = 1; p.top = k; } else if (k < p.bottom) { p.dir = -1; p.bottom = k; } }
            else if (p.dir > 0) { if (k > p.top) p.top = k; else if (k <= p.top - s.reversal) { bar = this.next(time, i); this.pnf = { dir: -1, top: p.top - 1, bottom: k }; } }
            else { if (k < p.bottom) p.bottom = k; else if (k >= p.bottom + s.reversal) { bar = this.next(time, i); this.pnf = { dir: 1, top: k, bottom: p.bottom + 1 }; } }
          }
          if (!bar) { bar = this.next(time, i); const k = Math.floor(this.ord(tick) / s.box); this.pnf = { dir: 0, top: k, bottom: k }; } // before the first close: the first trade's box (provisional)
          this.pnfBase = { start, tick };
          this.put(bar, i, time, tick, size, side, flags); this.pnfShape(bar, s.box);
          continue;
        } else {
          const k = Math.floor(this.ord(tick) / s.box), p = this.pnf;
          if (!bar) { bar = this.next(time, i); this.pnf = { dir: 0, top: k, bottom: k }; }
          else if (p.dir === 0) { if (k > p.top) { p.dir = 1; p.top = k; } else if (k < p.bottom) { p.dir = -1; p.bottom = k; } }
          else if (p.dir > 0) { if (k > p.top) p.top = k; else if (k <= p.top - s.reversal) { bar = this.next(time, i); this.pnf = { dir: -1, top: p.top - 1, bottom: k }; } }
          else { if (k < p.bottom) p.bottom = k; else if (k >= p.bottom + s.reversal) { bar = this.next(time, i); this.pnf = { dir: 1, top: k, bottom: p.bottom + 1 }; } }
          this.put(bar, i, time, tick, size, side, flags); this.pnfShape(bar, s.box);
          continue;
        }
        case 'renko': {
          const n = s.ticks;
          if (this.renkoClose === null) { this.renkoClose = tick; bar = this.next(time, -1); bar.open = tick; }
          bar = this.bars[this.bars.length - 1];
          bar.add(time, tick, size, side); bar.last = i; if (bar.first < 0) bar.first = i; // a brick's first trade is the first one added to it
          if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders = (bar.orders ?? 0) + 1; bar.lastPrintTime = time; bar.lastPrintSide = side; }
          if (flags & FLAG.CORRECTED) bar.corrected++; if (flags & FLAG.UNCERTAIN) bar.uncertain = true; if (flags & FLAG.LATE) bar.late++;
          // Complete as many bricks as the move allows.
          while (true) {
            const close: number = this.renkoClose as number;
            const oc = this.ord(close); // band-tick ordinal of the last brick close (= close for a fixed tick)
            const up: number = this.idx(this.renkoDir >= 0 ? oc + n : oc + 2 * n);
            const down: number = this.idx(this.renkoDir <= 0 ? oc - n : oc - 2 * n);
            if (tick >= up) { bar.open = this.renkoDir < 0 ? this.idx(oc + n) : close; bar.close = up; bar.high = Math.max(bar.high, up); this.renkoClose = up; this.renkoDir = 1; bar = this.next(time, -1); bar.open = up; bar.close = up; }
            else if (tick <= down) { bar.open = this.renkoDir > 0 ? this.idx(oc - n) : close; bar.close = down; bar.low = Math.min(bar.low, down); this.renkoClose = down; this.renkoDir = -1; bar = this.next(time, -1); bar.open = down; bar.close = down; }
            else break;
          }
          // The forming brick shows its brick level until it completes (docs/CHART.md#bars): open = close = the last brick's close.
          bar.open = bar.close = this.renkoClose as number;
          continue;
        }
      }
      this.put(bar, i, time, tick, size, side, flags);
    }
    this.processed = tape.length;
    return true;
  }
  private next(time: number, index: number) { const bar = new Bar(); bar.start = time; bar.first = index; this.bars.push(bar); return bar; }
}

/**
 * Convert server history bars (Rithmic minute bars with aggressor profile) into Bars,
 * aggregated to the chart's time period. Rows: ['BAR', id, key, type, startUs, endUs,
 * o, h, l, c, volume, trades, buy, sell, vwap, settle, date, profile|null].
 */
/**
 * A daily / weekly provider row that reports traded volume but no aggressor volume on either side (buy = sell = 0) has no
 * sides, not a delta of 0 (docs/CHART.md#bars; October 21 fix 3: Rithmic daily rows carry the side flags with zero
 * volumes). Minute rows keep their values: a minute can trade only no-side prints (an opening auction).
 */
export function dailySidesMissing(r: any[]) { return (r[3] === 'daily' || r[3] === 'weekly') && r[10] > 0 && r[12] === 0 && r[13] === 0; }
export function historyBars(rows: any[], tickSize: number, seconds: number, sessionStart: number): Bar[] {
  const out: Bar[] = []; const toTick = (p: number) => Math.round(p / tickSize);
  const period = seconds * 1e6, anchor = 3600 % seconds === 0 ? 0 : sessionStart;
  let bar: Bar | null = null;
  for (const r of rows) {
    if (r[6] == null) continue;
    const start = seconds >= 86400 && r[3] === 'daily' ? r[4] : anchor + Math.floor((r[4] - anchor) / period) * period;
    if (!bar || bar.start !== start) { bar = new Bar(); bar.start = start; bar.history = true; bar.orders = null; bar.open = toTick(r[6]); out.push(bar); }
    const h = toTick(r[7]), l = toTick(r[8]);
    if (bar.sourceStart === null) bar.sourceStart = r[4];
    if (h > bar.high) { bar.high = h; bar.highRow = [r[4], r[5]]; } if (l < bar.low) { bar.low = l; bar.lowRow = [r[4], r[5]]; }
    bar.close = toTick(r[9]); bar.end = r[5]; bar.volume += r[10]; bar.trades += r[11];
    if (r[12] >= 0) bar.buy += r[12]; if (r[13] >= 0) bar.sell += r[13];
    if (!(r[12] >= 0) || !(r[13] >= 0) || dailySidesMissing(r)) bar.noAggressor = true;
    const d = bar.buy - bar.sell; if (d > bar.deltaMax) bar.deltaMax = d; if (d < bar.deltaMin) bar.deltaMin = d;
    if (r[10] > 0 && !r[17]?.length) bar.fpMissing = true; // traded, but no profile for this minute
    if (r[17]) for (const [p, none, buy, sell] of r[17]) {
      const t = toTick(p); let row = bar.fp.get(t); if (!row) bar.fp.set(t, row = [0, 0, 0]);
      row[0] += sell; row[1] += buy; row[2] += none;
    }
  }
  return out;
}

/**
 * Day / week / month bars from the provider's daily rows (docs/CHART.md#bars): rows grouped by their trading date — the
 * row's `date` field (YYYYMMDD) when present, else the trading date of its start. Same row layout as historyBars.
 */
export function periodHistoryBars(rows: any[], tickSize: number, unit: 'day' | 'week' | 'month', count: number, exchange: string): Bar[] {
  const out: Bar[] = []; const toTick = (p: number) => Math.round(p / tickSize);
  let bar: Bar | null = null;
  for (const r of rows) {
    if (r[6] == null) continue;
    const date = /^\d{8}$/.test(String(r[16] ?? '')) ? String(r[16]).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : tradingDate(exchange, r[4] / 1000 + 3600e3);
    const start = dateStartUs(exchange, periodOf(date, unit, count).first);
    if (!bar || bar.start !== start) { bar = new Bar(); bar.start = start; bar.history = true; bar.orders = null; bar.open = toTick(r[6]); out.push(bar); }
    const h = toTick(r[7]), l = toTick(r[8]);
    if (bar.sourceStart === null) bar.sourceStart = r[4];
    if (h > bar.high) { bar.high = h; bar.highRow = [r[4], r[5]]; } if (l < bar.low) { bar.low = l; bar.lowRow = [r[4], r[5]]; }
    bar.close = toTick(r[9]); bar.end = r[5]; bar.volume += r[10]; bar.trades += r[11]; bar.lastDate = date;
    if (r[12] >= 0) bar.buy += r[12]; if (r[13] >= 0) bar.sell += r[13];
    if (!(r[12] >= 0) || !(r[13] >= 0) || dailySidesMissing(r)) bar.noAggressor = true;
    if (r[10] > 0 && !r[17]?.length) bar.fpMissing = true;
    if (r[17]) for (const [p, none, buy, sell] of r[17]) { const t = toTick(p); let row = bar.fp.get(t); if (!row) bar.fp.set(t, row = [0, 0, 0]); row[0] += sell; row[1] += buy; row[2] += none; }
  }
  return out;
}

/**
 * The current day / week / month from history (earlier days) and the tape (today) as one bar, marked mixed
 * (docs/CHART.md#bars). Neither input is changed.
 */
export function joinPeriodBars(h: Bar, live: Bar): Bar {
  const b = new Bar(); Object.assign(b, live); b.fp = new Map([...live.fp].map(([t, r]) => [t, [...r] as [number, number, number]]));
  b.start = h.start; b.open = h.open; b.high = Math.max(h.high, live.high); b.low = Math.min(h.low, live.low);
  b.volume = h.volume + live.volume; b.trades = h.trades + live.trades; b.buy = h.buy + live.buy; b.sell = h.sell + live.sell;
  b.noAggressor = h.noAggressor || live.noAggressor; b.fpMissing = h.fpMissing || live.fpMissing; b.orders = null; b.mixed = true; b.history = false;
  b.tapePart = { volume: live.volume, buy: live.buy, sell: live.sell, noAggressor: live.noAggressor };
  b.deltaMax = -Infinity; b.deltaMin = Infinity; // the intrabar delta path across the join is not known
  for (const [t, r] of h.fp) { const row = b.fp.get(t); if (row) { row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; } else b.fp.set(t, [...r] as [number, number, number]); }
  b.highRow = h.high >= live.high ? h.highRow : null; b.lowRow = h.low <= live.low ? h.lowRow : null; b.sourceStart = h.sourceStart;
  return b;
}

/** A closed tick / volume / delta bar's amount past its threshold (docs/CHART.md#bars "a trade is never split"); null otherwise. */
export function overshoot(spec: BarSpec, bar: Bar): number | null {
  if (spec.kind === 'volume') return Math.max(0, bar.volume - spec.size);
  if (spec.kind === 'delta') return bar.noAggressor ? null : Math.max(0, Math.abs(bar.delta) - spec.size);
  return null;
}
