// Renko, vol and point-and-figure bars for the desk server's pattern and study alerts (docs/DEFINITIONS.md#r5-synthetic-bar-alerts).
// The same rules as the chart's BarBuilder (src/desk/bars.ts; docs/CHART.md#bars), tested equal to it on the same tapes:
// Renko bricks of n ticks (a reversal needs two bricks; one trade may complete several bricks, the later ones without
// trades), vol bars (the target range reached, then a move of `reversal` ticks back from the newest extreme starts the
// next bar with that trade), point-and-figure columns of `box` ticks with a `reversal`-box reversal (high/low method on
// every trade, or the close method on each completed base interval's last trade). Bars carry the fields Pattern Builder
// reads. A bar is complete when the next one has started. Cancelled prints count for nothing.
// Also the alert bar specs: time, count (countbars.mjs) and these, as the chart writes them.

import { FLAG } from './tape.mjs';
import { CountBarBuilder, COUNT_BAR_KINDS, readCountSpec, countSpecText } from './countbars.mjs';
import { bandOrdinal, ordinalIndex } from './band-grid.mjs';

export const SYNTH_BAR_KINDS = { renko: 'Renko bricks (ticks)', vol: 'vol bars (target, reversal ticks)', pnf: 'point-and-figure (box, reversal)' };
const whole = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
/** Read an alert's bar spec (count or synthetic; throws with the reason). */
export function readAlertBarSpec(x) {
  if (x && typeof x === 'object' && Object.prototype.hasOwnProperty.call(SYNTH_BAR_KINDS, x.kind)) {
    const n = Number(x.n);
    if (x.kind === 'renko') { if (!whole(n, 1, 100000)) throw Error('Renko bars (built from synthetic prices) need a whole number of ticks 1–100000'); return { kind: 'renko', n }; }
    const reversal = Number(x.reversal);
    if (x.kind === 'vol') { if (!whole(n, 1, 100000) || !whole(reversal, 1, 100000)) throw Error('vol bars (built from synthetic prices) need a whole target and reversal in ticks (1–100000)'); return { kind: 'vol', n, reversal }; }
    if (!whole(n, 1, 100000) || !whole(reversal, 1, 100)) throw Error('point-and-figure bars (built from synthetic prices) need a whole box in ticks and a reversal of 1–100 boxes');
    if (x.method === 'close') { const base = Number(x.base ?? 60); if (!whole(base, 1, 86400)) throw Error('close-method point-and-figure needs a base interval of 1–86400 seconds'); return { kind: 'pnf', n, reversal, method: 'close', base }; }
    if (x.method !== undefined && x.method !== 'hl') throw Error('point-and-figure method must be hl or close');
    return { kind: 'pnf', n, reversal };
  }
  if (x && typeof x === 'object' && !Object.prototype.hasOwnProperty.call(COUNT_BAR_KINDS, x.kind)) throw Error('Bars must be time bars (seconds), tick, volume, range or delta bars, or Renko, vol or point-and-figure bars');
  return readCountSpec(x);
}
const secText = s => s % 3600 === 0 ? s / 3600 + 'h' : s % 60 === 0 ? s / 60 + 'm' : s + 's';
/** The chart's short text of an alert bar spec: 500T, 4Rk, 10/3VB, 4x3PF, 4x3PFc1m. */
export function alertBarSpecText(s) {
  if (s.kind === 'renko') return s.n + 'Rk';
  if (s.kind === 'vol') return s.n + '/' + s.reversal + 'VB';
  if (s.kind === 'pnf') return s.n + 'x' + s.reversal + 'PF' + (s.method === 'close' ? 'c' + secText(s.base ?? 60) : '');
  return countSpecText(s);
}
/**
 * Alert params' bars from a chart bar spec (src/desk/bars.ts BarSpec): { seconds } for time bars, { bars } for the others,
 * or null (day / week / month bars carry no alert).
 */
export function alertBarsOfSpec(spec) {
  if (!spec) return null;
  switch (spec.kind) {
    case 'time': return spec.seconds >= 10 && spec.seconds <= 86400 ? { seconds: spec.seconds } : null;
    case 'tick': return { bars: { kind: 'tick', n: spec.count } }; case 'volume': return { bars: { kind: 'volume', n: spec.size } };
    case 'range': return { bars: { kind: 'range', n: spec.ticks } }; case 'delta': return { bars: { kind: 'delta', n: spec.size } };
    case 'renko': return { bars: { kind: 'renko', n: spec.ticks } }; case 'vol': return { bars: { kind: 'vol', n: spec.target, reversal: spec.reversal } };
    case 'pnf': return { bars: { kind: 'pnf', n: spec.box, reversal: spec.reversal, ...(spec.method === 'close' ? { method: 'close', base: spec.base ?? 60 } : {}) } };
  }
  return null;
}
/** The chart's BarSpec of alert bars (for the "+ New alert" dialog's text field). */
export function specOfAlertBars(p) {
  if (!p.bars) return { kind: 'time', seconds: p.seconds };
  const b = p.bars;
  switch (b.kind) {
    case 'tick': return { kind: 'tick', count: b.n }; case 'volume': return { kind: 'volume', size: b.n }; case 'range': return { kind: 'range', ticks: b.n }; case 'delta': return { kind: 'delta', size: b.n };
    case 'renko': return { kind: 'renko', ticks: b.n }; case 'vol': return { kind: 'vol', target: b.n, reversal: b.reversal };
    case 'pnf': return { kind: 'pnf', box: b.n, reversal: b.reversal, ...(b.method === 'close' ? { method: 'close', base: b.base ?? 60 } : {}) };
  }
  return null;
}

function newBar(start, index) {
  return { start, end: 0, open: 0, high: -Infinity, low: Infinity, close: 0, volume: 0, buy: 0, sell: 0, trades: 0, deltaMax: -Infinity, deltaMin: Infinity, fp: new Map(), first: index, last: -1, history: false, noAggressor: false, corrected: 0, uncertain: false, late: 0, orders: 0, lastPrintTime: -1, lastPrintSide: 2 };
}
/** The chart Bar's add() (src/desk/bars.ts). */
function add(bar, time, tick, size, side) {
  if (bar.trades === 0) { bar.open = tick; bar.start = bar.start || time; }
  bar.close = tick; bar.end = time;
  if (tick > bar.high) bar.high = tick; if (tick < bar.low) bar.low = tick;
  bar.volume += size; bar.trades++;
  let row = bar.fp.get(tick); if (!row) bar.fp.set(tick, row = [0, 0, 0]);
  if (side > 0) { bar.buy += size; row[1] += size; } else if (side < 0) { bar.sell += size; row[0] += size; } else row[2] += size;
  const d = bar.buy - bar.sell; if (d > bar.deltaMax) bar.deltaMax = d; if (d < bar.deltaMin) bar.deltaMin = d;
}
function marks(bar, i, time, side, flags) {
  bar.last = i; if (bar.first < 0) bar.first = i;
  if (time !== bar.lastPrintTime || side !== bar.lastPrintSide) { bar.orders++; bar.lastPrintTime = time; bar.lastPrintSide = side; }
  if (flags & FLAG.CORRECTED) bar.corrected++; if (flags & FLAG.UNCERTAIN) bar.uncertain = true; if (flags & FLAG.LATE) bar.late++;
}

export class SynthBarBuilder {
  /**
   * @param {{ kind: 'renko' | 'vol' | 'pnf', n: number, reversal?: number, method?: 'close', base?: number }} spec @param {number} [sessionStart] µs (close-method base anchor)
   * @param {any[]|null} [bands] grid bands of a variable-tick instrument (instrument.mjs gridBands): sizes in BAND ticks (docs/DEFINITIONS.md#band-tick-bars); null = fixed tick, unchanged
   */
  constructor(spec, sessionStart = 0, bands = null) { this.spec = readAlertBarSpec(spec); this.sessionStart = sessionStart; this.bands = bands; this.revision = null; this.reset(); }
  ord(k) { return this.bands ? bandOrdinal(this.bands, k) : k; }
  idx(o) { return this.bands ? ordinalIndex(this.bands, o) : o; }
  reset() { this.bars = []; this.processed = 0; this.renkoClose = null; this.renkoDir = 0; this.volExt = 0; this.pnf = { dir: 0, top: 0, bottom: 0 }; this.pnfBase = null; this.pnfInit = false; }
  next(time, index) { const b = newBar(time, index); this.bars.push(b); return b; }
  pnfShape(bar) { const p = this.pnf, box = this.spec.n; bar.low = this.idx(p.bottom * box); bar.high = this.idx((p.top + 1) * box - 1); if (p.dir >= 0) { bar.open = bar.low; bar.close = bar.high; } else { bar.open = bar.high; bar.close = bar.low; } }
  /** Consume trades [processed, tape.length); a shrunk tape or a new revision rebuilds. Returns true when bars changed. */
  update(tape, revision = null) {
    if (tape.length < this.processed || revision !== this.revision) { this.reset(); this.revision = revision; }
    if (tape.length === this.processed) return false;
    const s = this.spec;
    for (let i = this.processed; i < tape.length; i++) {
      const time = tape.time[i], tick = tape.tick[i], size = tape.size[i], side = tape.side[i], flags = tape.flags[i];
      if (flags & FLAG.CANCELLED) continue;
      let bar = this.bars[this.bars.length - 1];
      if (s.kind === 'vol') {
        if (!bar) { bar = this.next(time, i); this.volExt = 0; }
        else if (this.ord(bar.high) - this.ord(bar.low) >= s.n && ((this.volExt > 0 && this.ord(tick) <= this.ord(bar.high) - s.reversal) || (this.volExt < 0 && this.ord(tick) >= this.ord(bar.low) + s.reversal))) { bar = this.next(time, i); this.volExt = 0; }
        const fresh = bar.trades === 0, hi = bar.high, lo = bar.low;
        add(bar, time, tick, size, side); marks(bar, i, time, side, flags);
        if (!fresh) { if (tick > hi) this.volExt = 1; else if (tick < lo) this.volExt = -1; }
      } else if (s.kind === 'pnf') {
        const p = this.pnf, box = s.n;
        if (s.method === 'close') {
          const period = (s.base ?? 60) * 1e6, anchor = 3600 % (s.base ?? 60) === 0 ? 0 : this.sessionStart, start = anchor + Math.floor((time - anchor) / period) * period;
          if (this.pnfBase && this.pnfBase.start !== start) {
            const k = Math.floor(this.ord(this.pnfBase.tick) / box), q = this.pnf;
            if (!this.pnfInit) { this.pnf = { dir: 0, top: k, bottom: k }; this.pnfInit = true; }
            else if (q.dir === 0) { if (k > q.top) { q.dir = 1; q.top = k; } else if (k < q.bottom) { q.dir = -1; q.bottom = k; } }
            else if (q.dir > 0) { if (k > q.top) q.top = k; else if (k <= q.top - s.reversal) { bar = this.next(time, i); this.pnf = { dir: -1, top: q.top - 1, bottom: k }; } }
            else { if (k < q.bottom) q.bottom = k; else if (k >= q.bottom + s.reversal) { bar = this.next(time, i); this.pnf = { dir: 1, top: k, bottom: q.bottom + 1 }; } }
          }
          if (!bar) { bar = this.next(time, i); const k = Math.floor(this.ord(tick) / box); this.pnf = { dir: 0, top: k, bottom: k }; }
          this.pnfBase = { start, tick };
        } else {
          const k = Math.floor(this.ord(tick) / box);
          if (!bar) { bar = this.next(time, i); this.pnf = { dir: 0, top: k, bottom: k }; }
          else if (p.dir === 0) { if (k > p.top) { p.dir = 1; p.top = k; } else if (k < p.bottom) { p.dir = -1; p.bottom = k; } }
          else if (p.dir > 0) { if (k > p.top) p.top = k; else if (k <= p.top - s.reversal) { bar = this.next(time, i); this.pnf = { dir: -1, top: p.top - 1, bottom: k }; } }
          else { if (k < p.bottom) p.bottom = k; else if (k >= p.bottom + s.reversal) { bar = this.next(time, i); this.pnf = { dir: 1, top: k, bottom: p.bottom + 1 }; } }
        }
        add(bar, time, tick, size, side); marks(bar, i, time, side, flags); this.pnfShape(bar);
      } else { // renko
        const n = s.n;
        if (this.renkoClose === null) { this.renkoClose = tick; bar = this.next(time, -1); bar.open = tick; }
        bar = this.bars[this.bars.length - 1];
        add(bar, time, tick, size, side); marks(bar, i, time, side, flags);
        while (true) {
          const close = this.renkoClose, oc = this.ord(close), up = this.idx(this.renkoDir >= 0 ? oc + n : oc + 2 * n), down = this.idx(this.renkoDir <= 0 ? oc - n : oc - 2 * n);
          if (tick >= up) { bar.open = this.renkoDir < 0 ? this.idx(oc + n) : close; bar.close = up; bar.high = Math.max(bar.high, up); this.renkoClose = up; this.renkoDir = 1; bar = this.next(time, -1); bar.open = up; bar.close = up; }
          else if (tick <= down) { bar.open = this.renkoDir > 0 ? this.idx(oc - n) : close; bar.close = down; bar.low = Math.min(bar.low, down); this.renkoClose = down; this.renkoDir = -1; bar = this.next(time, -1); bar.open = down; bar.close = down; }
          else break;
        }
        bar.open = bar.close = this.renkoClose; // the forming brick shows its brick level until it completes (docs/CHART.md#bars)
      }
    }
    this.processed = tape.length;
    return true;
  }
  /** Completed bars: every bar but the newest (complete when the next one has started). */
  completed() { return Math.max(0, this.bars.length - 1); }
  /** Each completed bar's exclusive end: the next bar's start. */
  ends(done = this.completed()) { const out = []; for (let i = 0; i < done; i++) out.push(this.bars[i + 1].start); return out; }
}
/** The server bar builder of an alert's `bars` spec: count bars (countbars.mjs) or these. */
export function alertBarBuilder(spec, sessionStart = 0, bands = null) {
  return Object.prototype.hasOwnProperty.call(SYNTH_BAR_KINDS, spec?.kind) ? new SynthBarBuilder(spec, sessionStart, bands) : new CountBarBuilder(spec, bands);
}
