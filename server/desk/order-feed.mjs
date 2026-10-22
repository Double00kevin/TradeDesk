// Per-order market-by-order events for the browser (hub2 item 1; docs/LIVE_PROTOCOL.md#order-events): adds, changes and
// deletes with order ids and ages, each decrease split into the part filled (trades naming the order as passive) and the
// part pulled. Subscribe-on-demand: a feed exists for a market only while a browser window has asked for it
// ('orders-watch'), and it covers from that moment (its `from`); it is not replay state (never in checkpoints or digests),
// so after a replay seek it restarts at the new position (a 'reset' snapshot).
//
// Rows (arrays, in the order the hub applied the book updates; times are source µs, made non-decreasing as the tape's are):
//   [seq, op, t, id, side, tick, size, qty, fill, pull, since]
//   op 'A' add            size = displayed size, qty = +size added
//   op 'C' change         size = new displayed size; qty = new − old (> 0 added in place, < 0 removed: fill + pull = −qty)
//   op 'X' delete         size = 0; qty = −old size (fill + pull = old size)
//   A price change is sent as 'X' at the old price and 'A' at the new one (CME: a new queue position).
//   side 0 bid, 1 ask; since = when the order last joined its queue (add, price change or queue-priority change), source µs;
//   orders resting before the feed began carry the hub book's first-seen time.
// Fills: a print whose passive order id names the order (T field 8). A decrease takes the fills seen for that order since its
// previous decrease; a fill that arrives after the decrease (feeds may send the book update first) moves quantity from that
// decrease's pull to its fill when its source time is within RECONCILE_US of it. To make every row final when sent, rows are
// held until the feed's data clock is RECONCILE_US past them (`through` in each message: rows up to that time are complete).
//
// Bounds: at most KEEP rows and SPAN_US of source time are kept for a new subscriber's window; the pending queue holds one
// RECONCILE_US of rows; per-order bookkeeping is one entry per resting order plus at most GONE_KEEP deleted orders.

export const ORDER_FEED_VERSION = 1;
export const KEEP = 50000, SPAN_US = 600e6, RECONCILE_US = 1e6, GONE_KEEP = 4096;

export class OrderFeed {
  /** @param {any} market the hub Market (its OrderBook gives the resting orders when the feed starts) */
  constructor(market, { keep = KEEP, spanUs = SPAN_US } = {}) {
    this.keep = keep; this.spanUs = spanUs;
    this.seq = 0; this.window = []; this.pending = []; this.clockUs = 0; this.lastT = 0;
    this.from = Math.max(market.stats?.lastTime || 0, 0); // coverage start: rows describe changes after this source time
    this.subs = 0; this.needSnapshot = false;
    this.orders = new Map(); // id → { since, pend (fills not yet matched to a decrease), last: { row, at } (latest decrease with pull) }
    this.gone = new Map();   // deleted orders still open for late fills: id → { row, at }
    this.start(market);
  }
  /** Book as of the feed's start (or a rebuild): every resting order's since. */
  start(market) {
    this.orders.clear(); this.gone.clear(); this.base = new Map(); this.drainedThrough = -Infinity;
    for (const [id, o] of market.mbo.orders) { this.orders.set(id, { since: o.born || 0, pend: 0, last: null }); this.base.set(id, [o.side, o.tick, o.size, o.born || 0]); }
  }
  time(t) { t = Math.max(t || 0, this.lastT); this.lastT = t; if (t > this.clockUs) this.clockUs = t; return t; }
  push(op, t, id, side, tick, size, qty, fill, pull, since) {
    const row = [++this.seq, op, t, id, side, tick, size, qty, fill, pull, since];
    this.pending.push(row); return row;
  }
  /** An OrderBook lifecycle event (Market.wire): kind add / change / delete. */
  event(kind, id, order, previous, time) {
    const t = this.time(time);
    let rec = this.orders.get(id);
    if (kind === 'add') {
      this.gone.delete(id);
      if (!rec) this.orders.set(id, rec = { since: t, pend: 0, last: null }); else { rec.since = t; rec.last = null; }
      this.push('A', t, id, order.side, order.tick, order.size, order.size, 0, 0, t); return;
    }
    if (!rec) this.orders.set(id, rec = { since: previous?.born ?? t, pend: 0, last: null });
    if (kind === 'delete') {
      const row = this.decrease(rec, 'X', t, id, previous.side, previous.tick, 0, previous.size);
      this.orders.delete(id);
      if (row && row[9] > 0) { this.gone.set(id, { row, at: t, pend: 0 }); while (this.gone.size > GONE_KEEP) this.gone.delete(this.gone.keys().next().value); }
      return;
    }
    // change
    if (previous && order.tick !== previous.tick) { // a price change: removed at the old price, added at the new one
      this.decrease(rec, 'X', t, id, previous.side, previous.tick, 0, previous.size);
      rec.since = t; rec.last = null;
      this.push('A', t, id, order.side, order.tick, order.size, order.size, 0, 0, t); return;
    }
    if (previous && order.priority !== previous.priority) rec.since = t;
    const d = order.size - (previous ? previous.size : 0);
    if (d < 0) this.decrease(rec, 'C', t, id, order.side, order.tick, order.size, -d);
    else this.push('C', t, id, order.side, order.tick, order.size, d, 0, 0, rec.since);
  }
  decrease(rec, op, t, id, side, tick, size, amount) {
    const fill = Math.min(amount, rec.pend); rec.pend -= fill;
    const row = this.push(op, t, id, side, tick, size, -amount, fill, amount - fill, rec.since);
    rec.last = amount - fill > 0 ? { row, at: t } : null;
    return row;
  }
  /** A print naming `id` as its passive order (Market.trade): its quantity is a fill of that order. */
  fill(id, qty, time) {
    const t = this.time(time);
    const rec = this.orders.get(id) || this.gone.get(id);
    if (!rec) { this.orders.set(id, { since: t, pend: qty, last: null }); this.trimPend(); return; } // an order the book has not shown (yet)
    const last = rec.last ?? (rec.row ? rec : null);
    const target = last && last.row && t - last.at <= RECONCILE_US && last.row[2] > this.drainedThrough ? last.row : null; // still pending (not sent)
    if (target && target[9] > 0) { const move = Math.min(qty, target[9]); target[8] += move; target[9] -= move; qty -= move; }
    if (qty > 0 && this.orders.has(id)) rec.pend = (rec.pend || 0) + qty;
  }
  trimPend() { if (this.orders.size > 200000) for (const [id, r] of this.orders) { if (this.orders.size <= 150000) break; if (r.pend && !r.last) this.orders.delete(id); } }
  /** The hub's order book was rebuilt (DE): a fresh book is sent to subscribers; the window restarts. */
  rebuilt(market, time) {
    this.time(time); this.pending.length = 0; this.window.length = 0; this.from = this.clockUs; this.start(market); this.needSnapshot = true;
  }
  /** Note the market's data clock (its newest print time): rows RECONCILE_US behind it are final. */
  advance(clockUs) { if (clockUs > this.clockUs) this.clockUs = clockUs; }
  /** Rows that became final since the last drain (moved to the kept window). */
  drain() {
    const through = this.clockUs - RECONCILE_US; let n = 0;
    while (n < this.pending.length && this.pending[n][2] <= through) n++;
    if (!n) return [];
    const out = this.pending.splice(0, n); this.drainedThrough = out[out.length - 1][2];
    for (const r of out) this.window.push(r);
    let cut = 0; const oldest = (this.window[this.window.length - 1]?.[2] ?? 0) - this.spanUs;
    while (cut < this.window.length && (this.window.length - cut > this.keep || this.window[cut][2] < oldest)) cut++;
    if (cut) { for (const r of this.window.splice(0, cut)) applyRow(this.base, r); this.from = Math.max(this.from, this.window[0]?.[2] ?? this.from); }
    for (const [id, g] of this.gone) if (through - g.at > RECONCILE_US) this.gone.delete(id); else break;
    return out;
  }
  through() { return Math.max(this.from, this.clockUs - RECONCILE_US); }
  /**
   * What a new subscriber gets: the resting orders at the start of the kept rows (`base`: [id, side, tick, size, since]), the
   * kept final rows, coverage start and how far rows are complete. base + rows = the book at `through`; later rows follow.
   */
  snapshot() {
    return { version: ORDER_FEED_VERSION, from: this.from, through: this.through(), base: [...this.base].map(([id, o]) => [id, ...o]), rows: this.window.slice() };
  }
}

/** Apply one row to a resting-order map id → [side, tick, size, since] (shared rule with src/core/orderfeed.mjs). */
export function applyRow(map, r) {
  const [, op, , id, side, tick, size, , , , since] = r;
  if (op === 'X') map.delete(id); else map.set(id, [side, tick, size, since]);
}
