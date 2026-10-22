// Liquidity heatmap columns: periodic samples of resting size per price level.
//
// Columns are delta-encoded against the previous column with a full keyframe every
// KEY_EVERY columns, so a whole session at fine resolution stays small (far-from-price
// liquidity rarely changes). Encoding used in memory and on the wire:
//   { t: ms, k: 1|0, r: [tick, bid, ask, tick, bid, ask, ...] }
// In a keyframe r lists every non-empty level inside the sampled window. In a delta r
// lists only levels whose (bid, ask) changed; (0, 0) means the level emptied or left
// the window.
// A column sampled while the market-by-order book was in use also carries m: [lo, hi] — the market-by-price range at that
// instant: a level at tick lo…hi came from MBP (includes implied), any other level from MBO (heatLevelSource). A column
// without m is all MBP. m describes the column's whole decoded state, not only the levels listed in r.

export const KEY_EVERY = 40;

export class HeatSeries {
  /**
   * @param {number} resolutionMs sampling interval
   * @param {number} maxColumns retained columns (Infinity = whole session)
   * @param {number} halfWindow ticks sampled on each side of the reference price
   */
  constructor(resolutionMs, maxColumns = Infinity, halfWindow = 400) {
    this.res = resolutionMs; this.max = maxColumns; this.half = halfWindow;
    /** @type {{t:number,k:number,r:number[]}[]} */ this.columns = [];
    /** @type {Map<number, number>} */ this.prevBid = new Map();
    /** @type {Map<number, number>} */ this.prevAsk = new Map();
    this.sinceKey = KEY_EVERY; this.base = 0; // index offset of columns[0] in the series lifetime
    this.lastT = 0;
  }
  get end() { return this.base + this.columns.length; }
  /**
   * Sample now. `levels` iterates [tick, bid, ask]. `center` is the reference tick
   * (last trade or mid). Returns the appended column or null if not yet due.
   */
  sample(t, levels, center) {
    if (!this.due(t)) return null;
    const lo = center - this.half, hi = center + this.half;
    const bid = new Map(), ask = new Map();
    for (const [tick, b, a] of levels) {
      if (tick < lo || tick > hi) continue;
      if (b > 0) bid.set(tick, b);
      if (a > 0) ask.set(tick, a);
    }
    return this.sampleWindow(t, bid, ask);
  }
  /** True when a column is due at time t (sample/sampleWindow would append one). */
  due(t) { return !(this.lastT && t - this.lastT < this.res); }
  /**
   * Sample from sizes already cut to this series' window [center − half, center + half]: bid/ask maps of
   * tick → size > 0, in the order sample() would have inserted them (the order of `levels`). The maps are
   * kept as the previous column's state and must not be changed afterwards.
   */
  sampleWindow(t, bid, ask) {
    if (!this.due(t)) return null;
    this.lastT = t;
    const key = this.sinceKey >= KEY_EVERY;
    const r = [];
    if (key) {
      const ticks = new Set([...bid.keys(), ...ask.keys()]);
      for (const tick of [...ticks].sort((x, y) => x - y)) r.push(tick, bid.get(tick) || 0, ask.get(tick) || 0);
      this.sinceKey = 1;
    } else {
      // Each tick once, in first-appearance order over bid, ask, previous bid, previous ask (no combined set).
      const pb = this.prevBid, pa = this.prevAsk;
      const visit = tick => {
        const b = bid.get(tick) || 0, a = ask.get(tick) || 0;
        if (b !== (pb.get(tick) || 0) || a !== (pa.get(tick) || 0)) r.push(tick, b, a);
      };
      for (const tick of bid.keys()) visit(tick);
      for (const tick of ask.keys()) if (!bid.has(tick)) visit(tick);
      for (const tick of pb.keys()) if (!bid.has(tick) && !ask.has(tick)) visit(tick);
      for (const tick of pa.keys()) if (!bid.has(tick) && !ask.has(tick) && !pb.has(tick)) visit(tick);
      this.sinceKey++;
    }
    this.prevBid = bid; this.prevAsk = ask;
    const column = { t, k: key ? 1 : 0, r };
    this.columns.push(column);
    this.trim();
    return column;
  }
  /** Drop the oldest columns beyond the cap, always restarting at a keyframe. */
  trim() {
    if (this.columns.length <= this.max) return;
    let cut = this.columns.length - this.max;
    while (cut < this.columns.length && !this.columns[cut].k) cut++;
    this.columns.splice(0, cut); this.base += cut;
  }
  /** Columns from lifetime index `from` (rounded back to a keyframe) for transfer. */
  since(from = 0) {
    let i = Math.max(0, from - this.base);
    if (i >= this.columns.length) return [];
    while (i > 0 && !this.columns[i].k) i--;
    return this.columns.slice(i);
  }
}

/**
 * Book that supplied a heat level: 'mbp' or 'mbo' (server rule Market.heatWindow: MBP inside its covered range, MBO beyond).
 * `column.m` null/absent → 'mbp'; an end of m that is null (that MBP side empty) → no level is MBP.
 */
export function heatLevelSource(column, tick) {
  const m = column?.m; if (!m) return 'mbp';
  return m[0] != null && m[1] != null && tick >= m[0] && tick <= m[1] ? 'mbp' : 'mbo';
}

/**
 * Decoder that walks encoded columns and yields full level state per column.
 * Used by the browser renderer and by tests.
 */
export class HeatCursor {
  constructor() { /** @type {Map<number, [number, number]>} */ this.levels = new Map(); }
  apply(column) {
    if (column.k) this.levels.clear();
    const r = column.r;
    for (let i = 0; i < r.length; i += 3) {
      if (r[i + 1] === 0 && r[i + 2] === 0) this.levels.delete(r[i]);
      else this.levels.set(r[i], [r[i + 1], r[i + 2]]);
    }
    return this.levels;
  }
}
