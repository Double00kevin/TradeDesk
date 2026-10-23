// Browser side of the hub's per-order market-by-order feed (hub2 item 1; server/desk/order-feed.mjs has the row format and
// the fill / pull rule). OrderMirror keeps the rows of a bounded window (KEEP rows, SPAN_US of source time — the hub's
// bounds) and the resting orders at its start (`base`); OrderCursor rebuilds the resting orders at any time inside the window
// for studies that walk heat columns (Liquidity Scan's minimum order age), with per-level lookups.
//
// Rows: [seq, op, t, id, side, tick, size, qty, fill, pull, since] — op A add / C change / X delete; side 0 bid, 1 ask;
// t and since in source µs, t non-decreasing. Rows up to `through` (µs) are complete; `from` is where the coverage starts.

export const ORDER_KEEP = 50000, ORDER_SPAN_US = 600e6;
export const ORDER_COVERAGE_REASON = 'no per-order data here (the order feed covers only from when this window asked for it, at most the last 10 minutes)';

/** Apply one row to a resting-order map id → [side, tick, size, since]. */
export function applyOrderRow(map, r) {
  const [, op, , id, side, tick, size, , , , since] = r;
  if (op === 'X') map.delete(id); else map.set(id, [side, tick, size, since]);
}

export class OrderMirror {
  constructor() { this.resets = 0; this.reset({ from: 0, through: 0, base: [], rows: [] }); }
  /** A window from the hub (subscription, rebuild, replay seek). */
  reset(snap) {
    this.from = snap.from || 0; this.through = snap.through || 0;
    this.base = new Map((snap.base || []).map(([id, side, tick, size, since]) => [id, [side, tick, size, since]]));
    this.rows = []; this.offset = 0; // offset: rows trimmed from the front so far (cursors keep absolute positions)
    this.now = new Map(this.base);
    this.resets++; this.version = 0;
    this.append(snap.rows || [], snap.through);
  }
  /** Rows that became final (in order); `through` = how far rows are complete. */
  append(rows, through, keep = ORDER_KEEP, spanUs = ORDER_SPAN_US) {
    for (const r of rows) { this.rows.push(r); applyOrderRow(this.now, r); }
    if (through != null && through > this.through) this.through = through;
    const newest = this.rows.length ? this.rows[this.rows.length - 1][2] : 0;
    let cut = 0; while (cut < this.rows.length && (this.rows.length - cut > keep || this.rows[cut][2] < newest - spanUs)) cut++;
    if (cut) { for (const r of this.rows.splice(0, cut)) applyOrderRow(this.base, r); this.offset += cut; this.from = Math.max(this.from, this.rows[0]?.[2] ?? this.from); }
    this.version++;
  }
  /** Whether rows describe every order change in (fromUs, toUs]. */
  covers(fromUs, toUs = fromUs) { return fromUs >= this.from && toUs <= this.through; }
  /** First row index (into rows) with t > us. */
  after(us) { let lo = 0, hi = this.rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.rows[m][2] <= us) lo = m + 1; else hi = m; } return lo; }
  /** Rows with fromUs < t ≤ toUs. */
  between(fromUs, toUs) { return this.rows.slice(this.after(fromUs), this.after(toUs)); }
  /** Per (side, tick): added, filled and pulled quantities and the ids removed / added, over rows with fromUs < t ≤ toUs. */
  levelsBetween(fromUs, toUs) {
    const out = new Map();
    for (const r of this.between(fromUs, toUs)) {
      const key = r[4] + ':' + r[5]; let x = out.get(key); if (!x) out.set(key, x = { added: 0, fill: 0, pull: 0, removedIds: new Set(), addedIds: new Set() });
      if (r[7] > 0) { x.added += r[7]; x.addedIds.add(r[3]); } else if (r[7] < 0) { x.fill += r[8]; x.pull += r[9]; x.removedIds.add(r[3]); }
    }
    return out;
  }
}

/** The resting orders at a time inside a mirror's window, advanced forward; per-level lookups. */
export class OrderCursor {
  constructor(mirror) { this.m = mirror; this.resets = mirror.resets; this.state = new Map(mirror.base); this.pos = mirror.offset; this.at = mirror.from; this.levels = null; this.index(); }
  index() { this.levels = new Map(); for (const [id, o] of this.state) this.link(id, o, 1); }
  link(id, o, add) { const k = o[0] + ':' + o[1]; let s = this.levels.get(k); if (!s) { if (!add) return; this.levels.set(k, s = new Set()); } if (add) s.add(id); else { s.delete(id); if (!s.size) this.levels.delete(k); } }
  /** False when the mirror was reset or trimmed past this cursor (make a new one). */
  valid() { return this.resets === this.m.resets && this.pos >= this.m.offset; }
  /** Advance to source time us (rows with t ≤ us applied). */
  advance(us) {
    const rows = this.m.rows;
    for (let i = this.pos - this.m.offset; i < rows.length && rows[i][2] <= us; i++, this.pos++) {
      const r = rows[i], old = this.state.get(r[3]); if (old) this.link(r[3], old, 0);
      applyOrderRow(this.state, r); const now = this.state.get(r[3]); if (now) this.link(r[3], now, 1);
    }
    if (us > this.at) this.at = us;
    return this;
  }
  /** Orders resting at (side, tick): [{ size, since µs }]. */
  level(side, tick) { const s = this.levels.get(side + ':' + tick); if (!s) return []; const out = []; for (const id of s) { const o = this.state.get(id); out.push({ size: o[2], since: o[3] }); } return out; }
}

/**
 * Deep Delta "Order" unit (DEFINITIONS F08.05 default; hub2 item 1): per bar, the net change of resting liquidity —
 * (bid added − bid pulled) − (ask added − ask pulled) — from the order rows with bar.start ≤ t < next bar's start; fills
 * (decreases matched to prints by passive order id) are excluded; a size range filters by the order's size (added: the
 * quantity added; pulled: the order's size before the decrease). Bars not wholly inside the feed's coverage are null.
 * Returns per bar { delta, max, min, unknown: 0, buy: bid net, sell: ask net } like the execution units.
 * `ends` (rules; DEFINITIONS B1): each bar's exclusive end (µs; null = unknown → the bar is null) instead of the next bar's
 * start, with no "so far" newest bar: rows after a completed bar's end never count in it.
 */
export function orderDeltaBars(bars, mirror, range = null, ends = null) {
  const n = bars.length, out = new Array(n).fill(null);
  if (!mirror) return out;
  const inR = q => !range || (q >= (range.min || 0) && (!(range.max > 0) || q < range.max));
  for (let i = 0; i < n; i++) {
    const start = bars[i].start, last = !ends && i === n - 1, end = ends ? ends[i] : last ? Infinity : bars[i + 1].start;
    if (end == null || !(end > start)) continue; // an unknown end (rules): unknown
    if (start < mirror.from || (!last && end - 1 > mirror.through)) continue; // before the coverage, or rows not complete yet (the forming bar: so far)
    let d = 0, max = 0, min = 0, bid = 0, ask = 0;
    for (let j = mirror.after(start - 1); j < mirror.rows.length && mirror.rows[j][2] < end; j++) {
      // range size: an add by the quantity added (r[7]; not the order's new size r[6], so a small add onto a large resting
      // order is small), a pull by the order's size before the decrease (r[6] − r[7]) — DEFINITIONS F08.05 validation
      const r = mirror.rows[j], q = r[7] > 0 ? r[7] : r[9]; if (!q || !inR(r[7] > 0 ? r[7] : r[6] - r[7])) continue;
      const signed = r[7] > 0 ? q : -q, v = r[4] === 0 ? signed : -signed; // bid liquidity up = +, ask liquidity up = −
      if (r[4] === 0) bid += signed; else ask += signed;
      d += v; if (d > max) max = d; if (d < min) min = d;
    }
    out[i] = { delta: d, max, min, unknown: 0, buy: bid, sell: ask };
  }
  return out;
}
