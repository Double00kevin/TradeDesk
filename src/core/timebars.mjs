// Time bars from a trade tape, for the desk server (pattern alerts). Same rules as the
// browser's BarBuilder for time bars (src/desk/bars.ts): half-open [start, start + period),
// aligned to UTC for periods that divide an hour and to the session open otherwise; each bar
// carries a footprint Map tick → [sellVolume, buyVolume, noAggressorVolume]. Incremental: call
// update(tape) as trades arrive; a tape that shrank or had trades inserted (history merge) is
// rebuilt from the start (pass the tape's insert sequence as `revision`).

export function timeBucket(time, seconds, sessionStart) {
  const period = seconds * 1e6, anchor = 3600 % seconds === 0 ? 0 : sessionStart;
  return anchor + Math.floor((time - anchor) / period) * period;
}

function newBar(start, index) {
  return { start, end: 0, open: 0, high: -Infinity, low: Infinity, close: 0, volume: 0, buy: 0, sell: 0, trades: 0, deltaMax: -Infinity, deltaMin: Infinity, fp: new Map(), first: index, last: -1, history: false, noAggressor: false, corrected: 0, uncertain: false, late: 0, orders: 0, lastPrintTime: -1, lastPrintSide: 2 };
}

export class TimeBarBuilder {
  constructor(seconds, sessionStart = 0) {
    if (!(seconds > 0)) throw Error('Time bars need a period in seconds');
    this.seconds = seconds; this.sessionStart = sessionStart; this.bars = []; this.processed = 0; this.revision = null; this.carry = null;
  }
  reset() { this.bars = []; this.processed = 0; this.carry = null; }
  /** Consume trades [processed, tape.length). Returns true when bars changed. */
  update(tape, revision = null) {
    if (tape.length < this.processed || revision !== this.revision) { this.reset(); this.revision = revision; }
    if (tape.length === this.processed) return false;
    for (let i = this.processed; i < tape.length; i++) {
      const time = tape.time[i], tick = tape.tick[i], size = tape.size[i], side = tape.side[i], flags = tape.flags[i];
      const start = timeBucket(time, this.seconds, this.sessionStart);
      let bar = this.bars[this.bars.length - 1];
      if (flags & 8) { if (bar && bar.start === start) bar.corrected++; else this.carry = { start, n: (this.carry?.start === start ? this.carry.n : 0) + 1 }; continue; } // cancelled: kept for the record, counts for nothing (same as the browser's BarBuilder)
      if (!bar || bar.start !== start) { bar = newBar(start, i); this.bars.push(bar); if (this.carry?.start === start) bar.corrected += this.carry.n; this.carry = null; }
      if (bar.trades === 0) bar.open = tick;
      bar.close = tick; bar.end = time;
      if (tick > bar.high) bar.high = tick; if (tick < bar.low) bar.low = tick;
      bar.volume += size; bar.trades++;
      let row = bar.fp.get(tick); if (!row) bar.fp.set(tick, row = [0, 0, 0]);
      if (side > 0) { bar.buy += size; row[1] += size; } else if (side < 0) { bar.sell += size; row[0] += size; } else row[2] += size;
      if ((flags & 1) !== 0) bar.history = true;
      if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders++; bar.lastPrintTime = time; bar.lastPrintSide = side; } // same grouping as the browser's BarBuilder
      if (flags & 16) bar.corrected++; if (flags & 32) bar.uncertain = true; if (flags & 64) bar.late++;
      const d = bar.buy - bar.sell; if (d > bar.deltaMax) bar.deltaMax = d; if (d < bar.deltaMin) bar.deltaMin = d;
      bar.last = i;
    }
    this.processed = tape.length;
    return true;
  }
  /**
   * Number of completed bars: every bar except the last, and the last too once `nowUs` has
   * reached its end (start + period). A bar is evaluated only once it is complete.
   */
  completed(nowUs = -Infinity) {
    const n = this.bars.length; if (!n) return 0;
    return nowUs >= this.bars[n - 1].start + this.seconds * 1e6 ? n : n - 1;
  }
}
