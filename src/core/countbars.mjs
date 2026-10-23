// Tick, volume, range and delta bars from a trade tape, for the desk server's pattern and study alerts (step 7b,
// docs/PATTERN.md#alerts). The same rules as the chart's BarBuilder (src/desk/bars.ts; docs/CHART.md#bars), tested equal to
// it on the same tapes: a trade is never split; a new bar starts with the first trade after the current one reached its
// size (tick: N trades; volume: N contracts; delta: |buy − sell| ≥ N) or, for range bars, with the trade that would take
// the bar beyond N ticks (or the first trade after it spans N ticks); cancelled prints count for nothing. Bars carry the
// fields Pattern Builder reads (footprint Map tick → [sell, buy, no side], aggressive orders, correction flags).
// Incremental: update(tape, revision) consumes new trades; a shrunk tape or a new revision (history insert, correction)
// rebuilds from the start.

import { FLAG } from './tape.mjs';
import { bandOrdinal } from './band-grid.mjs';

/** Bar kinds alerts accept: kind → [label, unit]. Renko, vol and point-and-figure bars are built from synthetic prices: not offered. */
export const COUNT_BAR_KINDS = { tick: ['tick', 'trades'], volume: ['volume', 'contracts'], range: ['range', 'ticks'], delta: ['delta', 'contracts of |delta|'] };
/** Read an alert's bar spec { kind, n } (throws with the reason). */
export function readCountSpec(x) {
  if (!x || typeof x !== 'object' || !Object.prototype.hasOwnProperty.call(COUNT_BAR_KINDS, x.kind)) throw Error('Bars must be time bars (seconds) or tick, volume, range or delta bars (renko, vol and point-and-figure bars are built from synthetic prices and carry no alerts)');
  const n = Number(x.n);
  if (!Number.isInteger(n) || n < 1 || n > 1e7) throw Error(COUNT_BAR_KINDS[x.kind][0] + ' bars need a whole number 1–10000000 of ' + COUNT_BAR_KINDS[x.kind][1]);
  return { kind: x.kind, n };
}
/** The chart's short text of a spec (500T, 2000V, 8R, 300Δ). */
export const countSpecText = s => s.n + ({ tick: 'T', volume: 'V', range: 'R', delta: 'Δ' })[s.kind];

function newBar(start, index) {
  return { start, end: 0, open: 0, high: -Infinity, low: Infinity, close: 0, volume: 0, buy: 0, sell: 0, trades: 0, deltaMax: -Infinity, deltaMin: Infinity, fp: new Map(), first: index, last: -1, history: false, noAggressor: false, corrected: 0, uncertain: false, late: 0, orders: 0, lastPrintTime: -1, lastPrintSide: 2 };
}

export class CountBarBuilder {
  /** @param {{ kind: 'tick' | 'volume' | 'range' | 'delta', n: number }} spec @param {any[]|null} [bands] variable-tick grid bands: range sizes in BAND ticks (docs/DEFINITIONS.md#band-tick-bars) */
  constructor(spec, bands = null) { this.spec = readCountSpec(spec); this.bands = bands; this.bars = []; this.processed = 0; this.revision = null; }
  reset() { this.bars = []; this.processed = 0; }
  /** Consume trades [processed, tape.length). Returns true when bars changed. */
  update(tape, revision = null) {
    if (tape.length < this.processed || revision !== this.revision) { this.reset(); this.revision = revision; }
    if (tape.length === this.processed) return false;
    const s = this.spec, ord = k => this.bands ? bandOrdinal(this.bands, k) : k;
    for (let i = this.processed; i < tape.length; i++) {
      const time = tape.time[i], tick = tape.tick[i], size = tape.size[i], side = tape.side[i], flags = tape.flags[i];
      if (flags & FLAG.CANCELLED) continue; // kept for the record; counts for nothing (the chart's rule for these bars)
      let bar = this.bars[this.bars.length - 1];
      const full = !bar ? true
        : s.kind === 'tick' ? bar.trades >= s.n
        : s.kind === 'volume' ? bar.volume >= s.n
        : s.kind === 'delta' ? Math.abs(bar.buy - bar.sell) >= s.n
        : (ord(bar.high) - ord(bar.low) >= s.n && bar.trades > 0) || (bar.trades > 0 && ord(Math.max(bar.high, tick)) - ord(Math.min(bar.low, tick)) > s.n);
      if (full) { bar = newBar(time, i); this.bars.push(bar); }
      if (bar.trades === 0) bar.open = tick;
      bar.close = tick; bar.end = time;
      if (tick > bar.high) bar.high = tick; if (tick < bar.low) bar.low = tick;
      bar.volume += size; bar.trades++;
      let row = bar.fp.get(tick); if (!row) bar.fp.set(tick, row = [0, 0, 0]);
      if (side > 0) { bar.buy += size; row[1] += size; } else if (side < 0) { bar.sell += size; row[0] += size; } else row[2] += size;
      const d = bar.buy - bar.sell; if (d > bar.deltaMax) bar.deltaMax = d; if (d < bar.deltaMin) bar.deltaMin = d;
      bar.last = i;
      if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders++; bar.lastPrintTime = time; bar.lastPrintSide = side; }
      if (flags & FLAG.CORRECTED) bar.corrected++; if (flags & FLAG.UNCERTAIN) bar.uncertain = true; if (flags & FLAG.LATE) bar.late++;
    }
    this.processed = tape.length;
    return true;
  }
  /**
   * Completed bars: every bar but the newest — a bar is complete when the next one has started, so its end (the next bar's
   * start) and everything inside it (signals) are known.
   */
  completed() { return Math.max(0, this.bars.length - 1); }
  /** Each completed bar's exclusive end: the next bar's start. */
  ends(done = this.completed()) { const out = []; for (let i = 0; i < done; i++) out.push(this.bars[i + 1].start); return out; }
}
