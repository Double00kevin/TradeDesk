// REFERENCE ONLY — src/core/book.mjs exactly as of main 787510b (October 23), before fix/full-day-replay bounded the order
// book's rebuild bookkeeping (touched). Used by tests/desk-full-day-replay.test.mjs to prove the bounded form decides the same.
// Changes from the original: the class names (ReferencePriceBook, ReferenceOrderBook).
// Market-by-price and market-by-order books keyed by integer tick index.
// Both are plain mutable structures (no cloning per event) because live feeds
// deliver thousands of updates per second.

/**
 * Market-by-price book (aggregated depth, includes implied quantity when the feed does).
 * Rithmic protocol: a LimitOrderBook image replaces the book; BidQuote/AskQuote set a
 * level's quantity (0 removes); a group ends with UpdateType End (or EndQuote).
 */
export class ReferencePriceBook {
  constructor() {
    /** @type {Map<number, number>} */ this.bids = new Map();
    /** @type {Map<number, number>} */ this.asks = new Map();
    /** @type {Map<number, number>} */ this.bidOrders = new Map();
    /** @type {Map<number, number>} */ this.askOrders = new Map();
    this.state = 'empty'; // empty | ready
    this.imageTime = 0; this.updates = 0; this.images = 0;
    /** Levels changed since the last drain: key = side*2^31 + tick (side 0 bid, 1 ask). */
    this.changed = new Set();
  }
  clear() { this.bids.clear(); this.asks.clear(); this.bidOrders.clear(); this.askOrders.clear(); }
  /** Replace with an image: bids/asks arrays of [tick, size, orders]. */
  image(bids, asks, time = 0) {
    for (const t of this.bids.keys()) this.changed.add(t * 2);
    for (const t of this.asks.keys()) this.changed.add(t * 2 + 1);
    this.clear();
    for (const [t, s, o] of bids) if (s > 0) { this.bids.set(t, s); this.bidOrders.set(t, o || 0); this.changed.add(t * 2); }
    for (const [t, s, o] of asks) if (s > 0) { this.asks.set(t, s); this.askOrders.set(t, o || 0); this.changed.add(t * 2 + 1); }
    this.state = 'ready'; this.imageTime = time; this.images++;
  }
  /** Set one level. side: 0 bid, 1 ask. size 0 deletes. */
  set(side, tick, size, orders = 0) {
    const levels = side ? this.asks : this.bids, counts = side ? this.askOrders : this.bidOrders;
    if (size > 0) { levels.set(tick, size); counts.set(tick, orders); } else { levels.delete(tick); counts.delete(tick); }
    this.changed.add(tick * 2 + side); this.updates++;
  }
  bestBid() { let best = -Infinity; for (const t of this.bids.keys()) if (t > best) best = t; return best === -Infinity ? null : best; }
  bestAsk() { let best = Infinity; for (const t of this.asks.keys()) if (t < best) best = t; return best === Infinity ? null : best; }
  /** Drain changed levels as [side, tick, size, orders] (size 0 = removed; orders 0 = not reported). */
  drain() {
    const out = [];
    for (const code of this.changed) {
      const side = code & 1, tick = (code - side) / 2;
      out.push([side, tick, (side ? this.asks : this.bids).get(tick) || 0, (side ? this.askOrders : this.bidOrders).get(tick) || 0]);
    }
    this.changed.clear();
    return out;
  }
  /** Image as arrays sorted best-first. */
  snapshot() {
    const bids = [...this.bids].sort((a, b) => b[0] - a[0]).map(([t, s]) => [t, s, this.bidOrders.get(t) || 0]);
    const asks = [...this.asks].sort((a, b) => a[0] - b[0]).map(([t, s]) => [t, s, this.askOrders.get(t) || 0]);
    return { bids, asks, state: this.state };
  }
  /** Levels within [lo, hi] ticks: returns { ticks:Int32Array, bid:Int32Array, ask:Int32Array } of non-empty rows. */
  window(lo, hi) {
    const rows = [];
    for (const [t, s] of this.bids) if (t >= lo && t <= hi) rows.push([t, s, 0]);
    for (const [t, s] of this.asks) if (t >= lo && t <= hi) rows.push([t, 0, s]);
    return rows;
  }
}

/**
 * Market-by-order book. Orders keyed by exchange order id. Per the SDK guidance, updates
 * received while an image is being rebuilt are preferred over image entries for the
 * same order id.
 */
export class ReferenceOrderBook {
  constructor() {
    /** @type {Map<string, {side:number,tick:number,size:number,priority:string,born:number,updated:number,peak:number}>} */
    this.orders = new Map();
    this.state = 'empty'; // empty | rebuilding | ready
    this.touched = new Set();
    this.adds = 0; this.changes = 0; this.deletes = 0; this.unknownSize = 0;
    /** Incrementally maintained level totals: tick → size / order count, per side. */
    this.bidSize = new Map(); this.askSize = new Map(); this.bidCount = new Map(); this.askCount = new Map();
    /** Ticks whose MBO level totals changed since the last drain. */
    this.changed = new Set();
    /** Optional listener for lifecycle analytics: (kind, order, previous, time, id). */
    this.onEvent = null;
  }
  beginRebuild() {
    for (const t of this.bidSize.keys()) this.changed.add(t);
    for (const t of this.askSize.keys()) this.changed.add(t);
    // The orders held before (a rebuild after a feed gap or a resubscription): an image entry for the same order id at the
    // same side, price and queue priority is the same resting order, so it keeps its first-seen time and largest shown size.
    this.before = this.orders.size ? this.orders : null; this.orders = new Map();
    this.touched.clear(); this.state = 'rebuilding';
    this.bidSize.clear(); this.askSize.clear(); this.bidCount.clear(); this.askCount.clear();
  }
  _add(o, sign) {
    const size = o.side ? this.askSize : this.bidSize, count = o.side ? this.askCount : this.bidCount;
    const s = (size.get(o.tick) || 0) + sign * o.size, c = (count.get(o.tick) || 0) + sign;
    if (c <= 0) { size.delete(o.tick); count.delete(o.tick); } else { size.set(o.tick, s); count.set(o.tick, c); }
    this.changed.add(o.tick);
  }
  /** Drain MBO level changes as [tick, bidSize, askSize, bidOrders, askOrders]. */
  drain() {
    const out = [];
    for (const t of this.changed) out.push([t, this.bidSize.get(t) || 0, this.askSize.get(t) || 0, this.bidCount.get(t) || 0, this.askCount.get(t) || 0]);
    this.changed.clear();
    return out;
  }
  /**
   * Apply one DBO message. op: I image, N new, C change, X delete. side 0 bid 1 ask.
   * size < 0 means size not supplied (keep previous size if known).
   */
  apply(op, id, side, tick, size, priority, time) {
    if (op === 'I') {
      if (this.state !== 'rebuilding') return;
      if (this.touched.has(id)) return; // a live update for this order is more current
      const prior = this.orders.get(id); if (prior) this._add(prior, -1);
      const held = this.before?.get(id), same = held && held.side === side && held.tick === tick && held.priority === priority ? held : null;
      const order = { side, tick, size: Math.max(size, 0), priority, born: same ? same.born : time, updated: same && same.size === Math.max(size, 0) ? same.updated : time, peak: Math.max(size, 0, prior ? prior.peak : 0, same ? same.peak : 0) };
      this.orders.set(id, order); this._add(order, 1);
      return;
    }
    if (this.state === 'rebuilding') this.touched.add(id);
    const previous = this.orders.get(id);
    if (op === 'X') {
      if (previous) { this.orders.delete(id); this._add(previous, -1); this.deletes++; this.onEvent?.('delete', previous, previous, time, id); }
      return;
    }
    if (size < 0) { this.unknownSize++; size = previous ? previous.size : 0; }
    // peak = largest size this order id has displayed (iceberg detection compares fills to it).
    const order = { side, tick, size, priority, born: previous && op === 'C' ? previous.born : time, updated: time, peak: Math.max(size, previous ? previous.peak : 0) };
    if (previous) this._add(previous, -1);
    this.orders.set(id, order); this._add(order, 1);
    if (op === 'N' || !previous) { this.adds++; this.onEvent?.('add', order, null, time, id); }
    else { this.changes++; this.onEvent?.('change', order, previous, time, id); }
  }
  endRebuild() { this.state = 'ready'; this.touched.clear(); this.before = null; }
  /** Orders resting at a level, sorted by queue priority (lower = earlier) then age. */
  level(side, tick) {
    const rows = [];
    for (const [id, o] of this.orders) if (o.side === side && o.tick === tick) rows.push({ id, ...o });
    rows.sort((a, b) => priorityCompare(a.priority, b.priority) || a.born - b.born);
    return rows;
  }
  /** Aggregate to levels: Map tick → {bid, ask, bidOrders, askOrders, maxOrder}. */
  levels() {
    const out = new Map();
    for (const o of this.orders.values()) {
      let row = out.get(o.tick);
      if (!row) { row = { bid: 0, ask: 0, bidOrders: 0, askOrders: 0, maxOrder: 0 }; out.set(o.tick, row); }
      if (o.side) { row.ask += o.size; row.askOrders++; } else { row.bid += o.size; row.bidOrders++; }
      if (o.size > row.maxOrder) row.maxOrder = o.size;
    }
    return out;
  }
}

/** Compare CME-style numeric priority strings without losing 64-bit precision. */
export function priorityCompare(a, b) {
  if (a === b) return 0;
  if (!a) return 1; if (!b) return -1;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) return a.length - b.length || (a < b ? -1 : 1);
  return a < b ? -1 : 1;
}
