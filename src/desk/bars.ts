// Bar construction from the trade tape: time, tick, volume, range, Renko and delta bars,
// each carrying a full footprint (volume by price split by aggressor side). Builders are
// incremental: append new trades as they arrive; rebuild when the tape is replaced.
//
// Conventions (our implementation, documented in docs/DASHBOARD_DESIGN.md#engineering-defaults):
//  * time bars are half-open [start, start+period), aligned to UTC for periods that divide
//    an hour and to the session open otherwise;
//  * volume bars never split a trade (a bar closes once it reaches or exceeds the size);
//  * delta bars close when |buy − sell| inside the bar reaches the size; trades without an
//    aggressor do not move delta;
//  * range bars close when high − low reaches the range; the next trade opens a new bar;
//  * Renko bricks are N ticks; a reversal needs a 2N move from the last brick close.

import { FLAG, type Tape } from '../core/tape.mjs';

export type BarSpec =
  | { kind: 'time'; seconds: number }
  | { kind: 'tick'; count: number }
  | { kind: 'volume'; size: number }
  | { kind: 'range'; ticks: number }
  | { kind: 'renko'; ticks: number }
  | { kind: 'delta'; size: number };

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

export function specLabel(s: BarSpec) {
  switch (s.kind) {
    case 'time': return s.seconds % 86400 === 0 ? s.seconds / 86400 + 'D' : s.seconds % 3600 === 0 ? s.seconds / 3600 + 'h' : s.seconds % 60 === 0 ? s.seconds / 60 + 'm' : s.seconds + 's';
    case 'tick': return s.count + 'T'; case 'volume': return s.size + 'V'; case 'range': return s.ticks + 'R'; case 'renko': return s.ticks + 'Rk'; case 'delta': return s.size + 'Δ';
  }
}
export function parseSpec(text: string): BarSpec | null {
  const m = /^(\d+(?:\.\d+)?)(s|m|h|D|T|V|R|Rk|Δ|d)$/.exec(text.trim()); if (!m) return null;
  const n = Number(m[1]);
  switch (m[2]) {
    case 's': return { kind: 'time', seconds: n }; case 'm': return { kind: 'time', seconds: n * 60 }; case 'h': return { kind: 'time', seconds: n * 3600 };
    case 'D': return { kind: 'time', seconds: n * 86400 }; case 'T': return { kind: 'tick', count: n }; case 'V': return { kind: 'volume', size: n };
    case 'R': return { kind: 'range', ticks: n }; case 'Rk': return { kind: 'renko', ticks: n }; case 'Δ': case 'd': return { kind: 'delta', size: n };
  }
  return null;
}

export class BarBuilder {
  bars: Bar[] = [];
  processed = 0;
  private renkoClose: number | null = null; private renkoDir = 0;
  constructor(public spec: BarSpec, public sessionStart = 0) {}
  /** Cancelled trades seen in a time period before its first counted trade: noted on that bar when it appears. */
  private carry: { start: number; n: number } | null = null;
  reset() { this.bars = []; this.processed = 0; this.renkoClose = null; this.renkoDir = 0; this.carry = null; }
  private bucket(time: number) {
    const s = this.spec as { kind: 'time'; seconds: number };
    const period = s.seconds * 1e6;
    const anchor = 3600 % s.seconds === 0 ? 0 : this.sessionStart;
    return anchor + Math.floor((time - anchor) / period) * period;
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
        if (s.kind === 'time') { const start = this.bucket(time); if (bar && bar.start === start) bar.corrected++; else this.carry = { start, n: (this.carry?.start === start ? this.carry.n : 0) + 1 }; }
        continue;
      }
      switch (s.kind) {
        case 'time': {
          const start = this.bucket(time);
          if (!bar || bar.start !== start) { bar = new Bar(); bar.start = start; bar.first = i; this.bars.push(bar); if (this.carry?.start === start) bar.corrected += this.carry.n; this.carry = null; }
          break;
        }
        case 'tick': if (!bar || bar.trades >= s.count) { bar = this.next(time, i); } break;
        case 'volume': if (!bar || bar.volume >= s.size) { bar = this.next(time, i); } break;
        case 'delta': if (!bar || Math.abs(bar.delta) >= s.size) { bar = this.next(time, i); } break;
        case 'range': if (!bar || (bar.high - bar.low >= s.ticks && bar.trades > 0) || (bar.trades > 0 && Math.max(bar.high, tick) - Math.min(bar.low, tick) > s.ticks)) { bar = this.next(time, i); } break;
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
            const up: number = this.renkoDir >= 0 ? close + n : close + 2 * n;
            const down: number = this.renkoDir <= 0 ? close - n : close - 2 * n;
            if (tick >= up) { bar.open = this.renkoDir < 0 ? close + n : close; bar.close = up; bar.high = Math.max(bar.high, up); this.renkoClose = up; this.renkoDir = 1; bar = this.next(time, -1); bar.open = up; }
            else if (tick <= down) { bar.open = this.renkoDir > 0 ? close - n : close; bar.close = down; bar.low = Math.min(bar.low, down); this.renkoClose = down; this.renkoDir = -1; bar = this.next(time, -1); bar.open = down; }
            else break;
          }
          continue;
        }
      }
      bar.add(time, tick, size, side); bar.last = i;
      if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders = (bar.orders ?? 0) + 1; bar.lastPrintTime = time; bar.lastPrintSide = side; }
      if (flags & (FLAG.CORRECTED | FLAG.UNCERTAIN | FLAG.LATE)) { if (flags & FLAG.CORRECTED) bar.corrected++; if (flags & FLAG.UNCERTAIN) bar.uncertain = true; if (flags & FLAG.LATE) bar.late++; }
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
    if (!(r[12] >= 0) || !(r[13] >= 0)) bar.noAggressor = true;
    const d = bar.buy - bar.sell; if (d > bar.deltaMax) bar.deltaMax = d; if (d < bar.deltaMin) bar.deltaMin = d;
    if (r[10] > 0 && !r[17]?.length) bar.fpMissing = true; // traded, but no profile for this minute
    if (r[17]) for (const [p, none, buy, sell] of r[17]) {
      const t = toTick(p); let row = bar.fp.get(t); if (!row) bar.fp.set(t, row = [0, 0, 0]);
      row[0] += sell; row[1] += buy; row[2] += none;
    }
  }
  return out;
}
