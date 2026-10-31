// Columnar, append-only trade storage. One instance holds one instrument's trades for
// a session (or a replay range). Typed arrays keep a full ES/NQ day (1-2 million
// prints) compact and fast to scan for bar/footprint construction.
//
// side: 1 = buyer was aggressor (lifted the offer), -1 = seller aggressor (hit the bid),
// 0 = no aggressor reported (opening/auction/implied trades).

/** Row flags. CANCELLED/CORRECTED/UNCERTAIN come from trade corrections (see Market.correction); LATE marks a print whose source time was earlier than the tape's previous print. */
export const FLAG = { HISTORY: 1, CONDITION: 2, PRICE_ONLY: 4, CANCELLED: 8, CORRECTED: 16, UNCERTAIN: 32, LATE: 64 };
/** True when the row is a cancelled (busted) trade: it is kept for the record but counts for nothing. */
export const isCancelled = (tape, i) => (tape.flags[i] & 8) !== 0;
/** Prints whose source fields (order ids, receive time, condition text) a server tape keeps: the most recent this many. */
export const TAPE_META_KEEP = 50_000;

export class Tape {
  constructor(capacity = 4096) {
    this.length = 0;
    this.time = new Float64Array(capacity);   // source time, microseconds since epoch
    this.tick = new Int32Array(capacity);     // price tick index
    this.size = new Int32Array(capacity);
    this.side = new Int8Array(capacity);
    this.flags = new Uint8Array(capacity);    // bit0 = backfilled history, bit1 = condition (e.g. spread leg)
    this.volume = 0; this.buyVolume = 0; this.sellVolume = 0;
    // The original observation of each row changed by a correction (index → [time, tick, size, side, flags]),
    // and the source time of late prints (index → source µs; the row's time is the placement time).
    this.originals = new Map(); this.lateSource = new Map();
    // Per-print source fields the feed supplies (server-residuals; docs/handoff/2026-10-22-server-residuals.md#tape): index → [aggressorOrderId,
    // passiveOrderId, receiveUs, conditionText] ('' / null when not supplied). The server keeps the most recent TAPE_META_KEEP
    // prints that carry any of them (setMeta); older ones are dropped oldest first (stated limit).
    this.meta = new Map();
  }
  /** Keep a print's source fields (only when one is supplied); the oldest entries beyond `keep` are dropped. */
  setMeta(i, aggressorId, passiveId, receiveUs, condition, keep = TAPE_META_KEEP) {
    if (!aggressorId && !passiveId && !(receiveUs > 0) && !condition) return false;
    this.meta.set(i, [aggressorId || '', passiveId || '', receiveUs > 0 ? receiveUs : null, condition || '']); // a new array each time (checkpoints share entries)
    while (this.meta.size > keep) this.meta.delete(this.meta.keys().next().value);
    return true;
  }
  grow(minimum) {
    let capacity = this.time.length;
    while (capacity < minimum) capacity *= 2;
    for (const name of ['time', 'tick', 'size', 'side', 'flags']) {
      const old = this[name], next = new old.constructor(capacity);
      next.set(old.subarray(0, this.length)); this[name] = next;
    }
  }
  push(time, tick, size, side, flags = 0) {
    if (this.length === this.time.length) this.grow(this.length + 1);
    const i = this.length++;
    this.time[i] = time; this.tick[i] = tick; this.size[i] = size; this.side[i] = side; this.flags[i] = flags;
    this.volume += size; if (side > 0) this.buyVolume += size; else if (side < 0) this.sellVolume += size;
    return i;
  }
  /**
   * Replace row `i`'s effective values (a trade correction). The first change keeps the original
   * observation in `originals`; totals follow the effective values. Returns false for a bad index.
   */
  amend(i, tick, size, side, addFlags, removeFlags = 0) {
    if (!(i >= 0 && i < this.length)) return false;
    if (!this.originals.has(i)) this.originals.set(i, [this.time[i], this.tick[i], this.size[i], this.side[i], this.flags[i]]);
    const old = this.size[i], oldSide = this.side[i];
    this.volume -= old; if (oldSide > 0) this.buyVolume -= old; else if (oldSide < 0) this.sellVolume -= old;
    this.tick[i] = tick; this.size[i] = size; this.side[i] = side; this.flags[i] = (this.flags[i] & ~removeFlags) | addFlags;
    this.volume += size; if (side > 0) this.buyVolume += size; else if (side < 0) this.sellVolume += size;
    return true;
  }
  /** Index of the first trade with time >= t (binary search; times are non-decreasing). */
  lowerBound(t) {
    let lo = 0, hi = this.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (this.time[mid] < t) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /**
   * Compact transferable slice [from, to) as plain arrays (JSON friendly). Time and tick
   * are delta-encoded against the preceding trade (or 0 when from = 0), so a decoder
   * continuing an existing tape passes that trade's time and tick as its base.
   */
  encode(from = 0, to = this.length) {
    const n = Math.max(0, to - from), times = new Array(n), ticks = new Array(n), sizes = new Array(n), sides = new Array(n), flags = new Array(n);
    let prevTime = from > 0 ? this.time[from - 1] : 0, prevTick = from > 0 ? this.tick[from - 1] : 0;
    for (let k = 0; k < n; k++) {
      const i = from + k;
      times[k] = this.time[i] - prevTime; prevTime = this.time[i];
      ticks[k] = this.tick[i] - prevTick; prevTick = this.tick[i];
      sizes[k] = this.size[i]; sides[k] = this.side[i]; flags[k] = this.flags[i];
    }
    return { n, times, ticks, sizes, sides, flags };
  }
  /**
   * Append an encoded slice produced by encode(). For a continuation slice the first
   * deltas are relative to the previous trade, so pass that trade's time and tick.
   */
  decode(slice, baseTime = 0, baseTick = 0) {
    if (this.length + slice.n > this.time.length) this.grow(this.length + slice.n);
    let t = baseTime, p = baseTick;
    for (let k = 0; k < slice.n; k++) {
      t += slice.times[k]; p += slice.ticks[k];
      this.push(t, p, slice.sizes[k], slice.sides[k], slice.flags ? slice.flags[k] : 0);
    }
  }
  /** Row-keyed side tables (originals, late source times) as plain arrays, for clients. */
  notes() { return { originals: [...this.originals], lateSource: [...this.lateSource], ...(this.meta?.size ? { meta: [...this.meta] } : {}) }; }
  /**
   * Insert trades at `index` (between existing trades index-1 and index). Rows are
   * [timeUs, tick, size, side, flags] in time order. Rebuilds the arrays (rare: session
   * back-fill and reconnect gap fill only).
   */
  insert(index, rows) { return this.insertMany(rows.map(r => [index, r])); }
  /**
   * Insert rows at several places in one rebuild. `inserts` is [[position, row], ...] sorted by
   * position, where position is the existing row the new row goes before (tape.length = at the end);
   * rows sharing a position keep their order. Row-keyed side tables move with their rows.
   * Returns the inserted blocks in the order a reader applies them ({ index, count }, each index
   * already counting the blocks before it) and old → new index mapping.
   */
  insertMany(inserts) {
    const blocks = [];
    if (!inserts.length) return { count: 0, blocks, shift: i => i };
    const merged = new Tape(this.length + inserts.length + 1024);
    let k = 0;
    for (let i = 0; i <= this.length; i++) {
      while (k < inserts.length && inserts[k][0] <= i) {
        const at = merged.length; let n = 0;
        while (k < inserts.length && inserts[k][0] <= i) { const h = inserts[k][1]; merged.push(h[0], h[1], h[2], h[3], h[4] ?? 1); k++; n++; }
        blocks.push({ index: at, count: n });
      }
      if (i < this.length) merged.push(this.time[i], this.tick[i], this.size[i], this.side[i], this.flags[i]);
    }
    // Old index i moves by the number of rows inserted at positions <= i.
    const positions = inserts.map(x => x[0]);
    const shift = i => { let lo = 0, hi = positions.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (positions[mid] <= i) lo = mid + 1; else hi = mid; } return i + lo; };
    const move = m => new Map([...m].map(([key, v]) => [shift(key), v]));
    merged.originals = move(this.originals); merged.lateSource = move(this.lateSource); merged.meta = move(this.meta || new Map());
    Object.assign(this, merged);
    return { count: inserts.length, blocks, shift };
  }
}

/** A subset of `sizes` (indices) summing exactly to `target`, or null (bounded search). */
function subsetSum(sizes, target) {
  if (sizes.length > 64 || target > 200000) return null;
  const from = new Map([[0, -1]]), via = new Map();
  for (let j = 0; j < sizes.length; j++) {
    for (const [sum] of [...from]) { const next = sum + sizes[j]; if (next <= target && !from.has(next)) { from.set(next, sum); via.set(next, j); } }
    if (from.has(target)) break;
  }
  if (!from.has(target)) return null;
  const pick = []; for (let sum = target; sum > 0; sum = from.get(sum)) pick.push(via.get(sum));
  return pick.reverse();
}

/**
 * Plan how history rows (from one replayTrades request; [timeUs, tick, size, side, flags] in exchange
 * order) join `tape`, whose live trades from `index` on arrived after the history window opened.
 * Rithmic prints carry no unique trade id, and the provider's history can split one live print into
 * several rows, so overlap is resolved by quantity, not by row. For every (source time, price,
 * aggressor side) group of rows up to the time of tape trade `index` (later rows are live already
 * and ignored), the rows are compared with the tape's observed prints of that group — a late print by
 * its source time, wherever it was placed; a corrected one by its original values — and only the
 * quantity the tape does not hold is inserted:
 *   - nothing held (the window's gap, or a print the tape missed): every row is inserted, identical
 *     prints included — they are separate trades;
 *   - partly held: rows exactly matching an unmatched tape print are dropped first and the rest are
 *     inserted when they sum to the missing quantity; when only some of them can (a split print plus a
 *     genuine extra print), a subset with exactly the missing quantity is inserted and the group is
 *     counted `ambiguous` (the quantity is right, the row split is a choice); when none can, nothing
 *     is inserted and the group is counted `ambiguous`.
 * `sideConflicts` counts inserted quantity at a (time, price) where the tape holds more of another
 * aggressor side than the history does: with no trade ids, one trade reported with different sides
 * cannot be told from two trades — the quantity is kept and the doubt is counted, not resolved.
 * Rows after trade index-1's time go at the window; earlier rows after the tape rows with the same or
 * earlier time. Inserted rows keep the history's order within a time.
 * Returns { inserts: [[position, row]] (position = existing row it goes before), ambiguous, sideConflicts, groups }.
 */
export function planHistory(rows, tape, index, excluded = null) {
  const before = index > 0 ? tape.time[index - 1] : -Infinity;
  const after = index < tape.length ? tape.time[index] : Infinity;
  // Groups by (time, tick, side) and quantities by (time, tick), in nested maps keyed by the values themselves: Map keys
  // match these numbers exactly as the earlier 'time:tick:side' string keys did, without building strings for every
  // history row and every tape row (item 5, Oct 16: a fifth of a cold Oct 12 seek). groups: time → tick → side → group;
  // place: time → tick → { history: side → qty, tape: side → qty }; list: the groups in first-appearance order.
  const groups = new Map(), place = new Map(), list = [];
  let minT = Infinity, maxT = -Infinity;
  rows.forEach((h, order) => {
    if (h[0] > after) return;
    let byTick = groups.get(h[0]); if (!byTick) groups.set(h[0], byTick = new Map());
    let bySide = byTick.get(h[1]); if (!bySide) byTick.set(h[1], bySide = new Map());
    let g = bySide.get(h[3]); if (!g) { bySide.set(h[3], g = { time: h[0], tick: h[1], side: h[3], history: [], tape: [] }); list.push(g); }
    g.history.push([h, order]);
    let atTime = place.get(h[0]); if (!atTime) place.set(h[0], atTime = new Map());
    let p = atTime.get(h[1]); if (!p) atTime.set(h[1], p = { history: new Map(), tape: new Map() });
    p.history.set(h[3], (p.history.get(h[3]) || 0) + h[2]);
    if (h[0] < minT) minT = h[0]; if (h[0] > maxT) maxT = h[0];
  });
  // The tape's observed prints: a row's source time (a late print's own, kept in lateSource) and, for a corrected row, its
  // original values. A row's observed time is never after its placed time, so rows placed before the earliest history
  // time cannot match: the scan starts at the first row placed at or after it.
  if (list.length) for (let i = lowerBound(tape, minT); i < tape.length; i++) {
    const t = tape.lateSource.get(i) ?? tape.time[i];
    if (t < minT || t > maxT) continue;
    if (excluded !== null && excluded.has(i)) continue; // a print the window already accounts for by trade id (Market.claimedIndexes)
    const atTime = place.get(t); if (!atTime) continue;
    const o = tape.originals.get(i), tick = o ? o[1] : tape.tick[i], p = atTime.get(tick);
    if (!p) continue;
    const size = o ? o[2] : tape.size[i], side = o ? o[3] : tape.side[i];
    p.tape.set(side, (p.tape.get(side) || 0) + size);
    const g = groups.get(t).get(tick).get(side); if (g) g.tape.push(size);
  }
  const inserts = []; let ambiguous = 0, sideConflicts = 0;
  const sum = a => a.reduce((x, y) => x + y, 0);
  for (const g of list) {
    const missing = sum(g.history.map(([h]) => h[2])) - sum(g.tape);
    if (missing <= 0) continue;
    const left = [...g.history];
    for (const size of g.tape) { const j = left.findIndex(([h]) => h[2] === size); if (j >= 0) left.splice(j, 1); }
    let keep = null;
    if (sum(left.map(([h]) => h[2])) === missing) keep = left;
    else { const pick = subsetSum(left.map(([h]) => h[2]), missing); ambiguous++; if (pick) keep = pick.sort((a, b) => a - b).map(j => left[j]); }
    if (!keep) continue;
    const p = place.get(g.time).get(g.tick); let surplus = 0;
    for (const [side, qty] of p.tape) if (side !== g.side) surplus += Math.max(0, qty - (p.history.get(side) || 0));
    sideConflicts += Math.min(surplus, sum(keep.map(([h]) => h[2])));
    const position = g.time <= before ? Math.min(upperBound(tape, g.time), index) : index;
    for (const [h, order] of keep) inserts.push([position, h, order]);
  }
  inserts.sort((a, b) => a[0] - b[0] || a[1][0] - b[1][0] || a[2] - b[2]);
  return { inserts: inserts.map(([position, h]) => [position, h]), ambiguous, sideConflicts, groups: list.length };
}
function lowerBound(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tape.time[mid] < t) lo = mid + 1; else hi = mid; } return lo; }
function upperBound(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tape.time[mid] <= t) lo = mid + 1; else hi = mid; } return lo; }

/**
 * Rows of `rows` that join `tape` at the history window `index` (see planHistory), in time order.
 * Kept for callers that only need the rows.
 */
export function selectGap(rows, tape, index) { return planHistory(rows, tape, index).inserts.map(x => x[1]); }
