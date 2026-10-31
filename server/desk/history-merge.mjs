// History back-fill merge, in pieces (October 21 startup stall: `[desk] event loop stalled 5,920 ms (running: rithmic
// history merge CME:MNQZ6) heap 2,642 MB`). The same rules as planHistory and Tape.insertMany (src/core/tape.mjs) — the
// result is identical — computed as generators that yield between pieces, without changing the market or its tape, so a
// caller can give the event loop a turn between pieces and apply the result in one short step (Market.mergeSteps).
//
// Where 9774f8b spent its time (busy MNQ day, 1.4 M back-fill rows on a desk start): planHistory built a group object,
// two Maps and a [row, order] pair for every history row (7.8 s, 1.8 GB of heap for one instrument). Here a row only
// gets that treatment when the tape holds a print at the row's source time; every other row is a gap row the tape lacks,
// which planHistory always inserts whole (no tape quantity, no side conflict), so it is kept with one byte of state.

import { FLAG } from '../../src/core/tape.mjs';

/** Rows between yields in the loops below (each piece of work stays far under the 250 ms budget at a full day's scale). */
export const CHUNK = 32768;
const INT32 = 2 ** 31;

/**
 * The rows of one history request window, columnar: source time (µs), tick, size, aggressor side, flags. A row is stored
 * here only when it is plain — a finite time, whole tick and size within Int32 — so the merge below gives exactly what
 * planHistory gives on the same rows; a window that receives any other row turns into the earlier array of rows
 * (Market.trade) and is merged by the earlier code.
 */
export class HistoryRows {
  constructor(capacity = 1024) {
    this.length = 0;
    this.time = new Float64Array(capacity); this.tick = new Float64Array(capacity); this.size = new Float64Array(capacity);
    this.side = new Int8Array(capacity); this.flags = new Uint8Array(capacity);
  }
  static plain(time, tick, size, side, flags) {
    return typeof time === 'number' && Number.isFinite(time) && Number.isInteger(tick) && tick >= -INT32 && tick < INT32 && Number.isInteger(size) && size > 0 && size < INT32
      && (side === 1 || side === -1 || side === 0) && Number.isInteger(flags) && flags >= 1 && flags < 256;
  }
  push(time, tick, size, side, flags) {
    if (this.length === this.time.length) {
      const capacity = Math.max(1024, this.time.length * 2);
      for (const name of ['time', 'tick', 'size', 'side', 'flags']) { const old = this[name], next = new old.constructor(capacity); next.set(old.subarray(0, this.length)); this[name] = next; }
    }
    const i = this.length++;
    this.time[i] = time; this.tick[i] = tick; this.size[i] = size; this.side[i] = side; this.flags[i] = flags;
  }
  row(i) { return [this.time[i], this.tick[i], this.size[i], this.side[i], this.flags[i]]; }
  /** The rows as [time, tick, size, side, flags] arrays (the earlier representation). */
  toArray() { return Array.from({ length: this.length }, (_, i) => this.row(i)); }
}

/**
 * Logical row order for the merge: the window's arrival order, reversed when it runs newest first (more descending steps
 * than ascending, or Rithmic with no direction to see), then stably sorted by time — Market.mergeHistory's order.
 * Returns an Int32Array: logical position → row.
 */
export function* historyOrder(rows, rithmic) {
  const n = rows.length, T = rows.time;
  let down = 0, up = 0, work = 0;
  for (let i = 1; i < n; i++) { if (T[i] < T[i - 1]) down++; else if (T[i] > T[i - 1]) up++; if (++work === CHUNK) { work = 0; yield 'order'; } }
  const reverse = down > up || (down === up && rithmic);
  let order = new Int32Array(n);
  for (let k = 0; k < n; k++) order[k] = reverse ? n - 1 - k : k;
  let ordered = true;
  for (let k = 1; ordered && k < n; k++) if (!(T[order[k]] >= T[order[k - 1]])) ordered = false;
  if (!ordered) order = yield* stableSortByTime(order, T);
  return order;
}

/** Bottom-up merge sort of `order` by T[row], stable (equal times keep their order). */
function* stableSortByTime(order, T) {
  const n = order.length; let src = order, dst = new Int32Array(n), work = 0;
  for (let width = 1; width < n; width *= 2) {
    for (let lo = 0; lo < n; lo += 2 * width) {
      const mid = Math.min(lo + width, n), hi = Math.min(lo + 2 * width, n);
      let i = lo, j = mid, k = lo;
      while (i < mid && j < hi) dst[k++] = T[src[j]] < T[src[i]] ? src[j++] : src[i++];
      while (i < mid) dst[k++] = src[i++];
      while (j < hi) dst[k++] = src[j++];
      work += hi - lo; if (work >= CHUNK) { work = 0; yield 'order'; }
    }
    const x = src; src = dst; dst = x;
  }
  return src;
}

/** A subset of `sizes` (indices) summing exactly to `target`, or null (bounded search) — planHistory's. */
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
function lowerBound(a, n, t) { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < t) lo = mid + 1; else hi = mid; } return lo; }
function upperBound(a, n, t) { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] <= t) lo = mid + 1; else hi = mid; } return lo; }

/**
 * planHistory (src/core/tape.mjs) for a window of plain rows in logical `order` (time ascending): the same rows kept, in
 * the same order, at the same positions, with the same ambiguous / side-conflict / group counts. Rules (see planHistory):
 * rows after the time of tape trade `index` are ignored; for each (time, price, side) group the tape's observed prints
 * (late prints by source time, corrected ones by original values) are compared with the rows and only the quantity the
 * tape lacks is inserted. A group at a time where the tape observed no print holds nothing, so all its rows are
 * inserted — the shortcut taken here for every such time; times the tape did observe get planHistory's full treatment.
 * Inserts are in planHistory's order (position, time, row order): with rows in time order and positions non-decreasing
 * in time, that is simply the kept rows in logical order.
 * Returns { kept: Int32Array (rows), positions: Int32Array, count, ambiguous, sideConflicts, groups }.
 */
export function* planHistorySteps(rows, order, tape, index, excluded = null) {
  const n = order.length, T = rows.time;
  const before = index > 0 ? tape.time[index - 1] : -Infinity;
  const after = index < tape.length ? tape.time[index] : Infinity;
  let m = 0; { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (T[order[mid]] > after) hi = mid; else lo = mid + 1; } m = lo; }
  if (!m) return { kept: new Int32Array(0), positions: new Int32Array(0), count: 0, ambiguous: 0, sideConflicts: 0, groups: 0 };
  const ht = new Float64Array(m); let work = 0;
  for (let k = 0; k < m; k++) { ht[k] = T[order[k]]; if (++work === CHUNK) { work = 0; yield 'plan'; } }
  const minT = ht[0], maxT = ht[m - 1];
  // The tape's prints observed at a history time, in tape order: placed rows in time order, late prints (placed later than
  // their source time) merged in by source time.
  const normal = [], late = [], lateSource = tape.lateSource, hasLate = lateSource.size > 0;
  for (let i = lowerBound(tape.time, tape.length, minT); i < tape.length; i++) {
    const ls = hasLate ? lateSource.get(i) : undefined, t = ls ?? tape.time[i];
    if (++work >= CHUNK) { work = 0; yield 'plan'; }
    if (t < minT || t > maxT) continue;
    const k = lowerBound(ht, m, t); if (k >= m || ht[k] !== t) continue;
    if (excluded !== null && excluded.has(i)) continue; // a print the window already accounts for by trade id (Market.claimedIndexes)
    if (ls === undefined) normal.push(i); else late.push(i);
  }
  const observedAt = i => lateSource.get(i) ?? tape.time[i];
  late.sort((a, b) => observedAt(a) - observedAt(b) || a - b);
  const cand = new Array(normal.length + late.length), candT = new Float64Array(cand.length);
  for (let a = 0, b = 0, c = 0; c < cand.length; c++) {
    const takeLate = b < late.length && (a >= normal.length || observedAt(late[b]) < tape.time[normal[a]] || (observedAt(late[b]) === tape.time[normal[a]] && late[b] < normal[a]));
    cand[c] = takeLate ? late[b++] : normal[a++]; candT[c] = observedAt(cand[c]);
  }
  const keep = new Uint8Array(m), R = rows, originals = tape.originals;
  let count = 0, ambiguous = 0, sideConflicts = 0, groups = 0, c = 0;
  const sizeOf = k => R.size[order[k]];
  for (let a = 0; a < m;) {
    const t = ht[a]; let b = a + 1; while (b < m && ht[b] === t) b++;
    if (b - a === 1) groups++;
    else { const seen = new Set(); for (let k = a; k < b; k++) { const p = order[k]; seen.add(R.tick[p] * 4 + R.side[p] + 1); } groups += seen.size; }
    while (c < cand.length && candT[c] < t) c++;
    if (c < cand.length && candT[c] === t) { // the tape observed prints at this time: planHistory's groups, for this time only
      let e = c; while (e < cand.length && candT[e] === t) e++;
      const byTick = new Map(), place = new Map(), list = [];
      for (let k = a; k < b; k++) {
        const p = order[k], tick = R.tick[p], side = R.side[p];
        let bySide = byTick.get(tick); if (!bySide) byTick.set(tick, bySide = new Map());
        let g = bySide.get(side); if (!g) { bySide.set(side, g = { side, tick, history: [], tape: [] }); list.push(g); }
        g.history.push(k);
        let q = place.get(tick); if (!q) place.set(tick, q = { history: new Map(), tape: new Map() });
        q.history.set(side, (q.history.get(side) || 0) + R.size[p]);
      }
      for (let j = c; j < e; j++) {
        const i = cand[j], o = originals.get(i), tick = o ? o[1] : tape.tick[i], q = place.get(tick);
        if (!q) continue;
        const size = o ? o[2] : tape.size[i], side = o ? o[3] : tape.side[i];
        q.tape.set(side, (q.tape.get(side) || 0) + size);
        const g = byTick.get(tick).get(side); if (g) g.tape.push(size);
      }
      for (const g of list) {
        let held = 0; for (const s of g.tape) held += s;
        let total = 0; for (const k of g.history) total += sizeOf(k);
        const missing = total - held;
        if (missing <= 0) continue;
        const left = [...g.history];
        for (const size of g.tape) { const j = left.findIndex(k => sizeOf(k) === size); if (j >= 0) left.splice(j, 1); }
        let keepList = null, leftSum = 0; for (const k of left) leftSum += sizeOf(k);
        if (leftSum === missing) keepList = left;
        else { const pick = subsetSum(left.map(sizeOf), missing); ambiguous++; if (pick) keepList = pick.sort((x, y) => x - y).map(j => left[j]); }
        if (!keepList) continue;
        const q = place.get(g.tick); let surplus = 0;
        for (const [side, qty] of q.tape) if (side !== g.side) surplus += Math.max(0, qty - (q.history.get(side) || 0));
        let kept = 0; for (const k of keepList) { kept += sizeOf(k); keep[k] = 1; count++; }
        sideConflicts += Math.min(surplus, kept);
      }
      c = e;
    } else { for (let k = a; k < b; k++) keep[k] = 1; count += b - a; } // the tape holds nothing at this time
    work += b - a; if (work >= CHUNK) { work = 0; yield 'plan'; }
    a = b;
  }
  const kept = new Int32Array(count), positions = new Int32Array(count);
  for (let a = 0, q = 0; a < m;) {
    const t = ht[a]; let b = a + 1; while (b < m && ht[b] === t) b++;
    const position = t <= before ? Math.min(upperBound(tape.time, tape.length, t), index) : index;
    for (let k = a; k < b; k++) if (keep[k]) { kept[q] = order[k]; positions[q] = position; q++; }
    work += b - a; if (work >= CHUNK) { work = 0; yield 'plan'; }
    a = b;
  }
  return { kept, positions, count, ambiguous, sideConflicts, groups };
}

/** Old tape index → new: i plus the inserts at positions ≤ i (Tape.insertMany's shift). */
export function shiftFor(positions) {
  const n = positions.length;
  return i => { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (positions[mid] <= i) lo = mid + 1; else hi = mid; } return i + lo; };
}

/**
 * Tape.insertMany of the planned rows, built beside the tape (the tape is not changed): the new columns (capacity as
 * insertMany's: length + 1024), totals summed over the new rows, the inserted blocks in reader order and the row-keyed
 * side tables moved with their rows. Assign the returned `fields` to the tape to apply it.
 */
export function* buildInserted(tape, rows, kept, positions) {
  const L = tape.length, K = kept.length, capacity = L + K + 1024;
  const time = new Float64Array(capacity), tick = new Int32Array(capacity), size = new Int32Array(capacity), side = new Int8Array(capacity), flags = new Uint8Array(capacity);
  const copy = function* (from, to, at) { // tape rows [from, to) to `at`, a million at a time
    for (let s = from; s < to; s += 1 << 20) {
      const e = Math.min(to, s + (1 << 20)), w = at + (s - from);
      time.set(tape.time.subarray(s, e), w); tick.set(tape.tick.subarray(s, e), w); size.set(tape.size.subarray(s, e), w); side.set(tape.side.subarray(s, e), w); flags.set(tape.flags.subarray(s, e), w);
      yield 'insert';
    }
  };
  const blocks = []; let w = 0, from = 0, q = 0, work = 0;
  while (q < K) {
    const position = positions[q];
    if (position > from) { yield* copy(from, position, w); w += position - from; from = position; }
    const at = w;
    while (q < K && positions[q] === position) {
      const p = kept[q++]; time[w] = rows.time[p]; tick[w] = rows.tick[p]; size[w] = rows.size[p]; side[w] = rows.side[p]; flags[w] = rows.flags[p]; w++;
      if (++work === CHUNK) { work = 0; yield 'insert'; }
    }
    blocks.push({ index: at, count: w - at });
  }
  if (L > from) { yield* copy(from, L, w); w += L - from; }
  let volume = 0, buyVolume = 0, sellVolume = 0;
  for (let i = 0; i < w; i++) { const s = size[i]; volume += s; if (side[i] > 0) buyVolume += s; else if (side[i] < 0) sellVolume += s; if (++work === CHUNK) { work = 0; yield 'insert'; } }
  const shift = shiftFor(positions), move = m => new Map([...m].map(([key, v]) => [shift(key), v]));
  return { fields: { length: w, time, tick, size, side, flags, volume, buyVolume, sellVolume, originals: move(tape.originals), lateSource: move(tape.lateSource), meta: move(tape.meta || new Map()) }, blocks, shift };
}

/**
 * Market.recomputeSession on new tape columns (`fields` of buildInserted): the session's first row, the totals before it,
 * and Σ tick × size, high and low from it (cancelled trades left out of those three). Same loops, same order.
 */
export function* sessionFigures(f, sessionStart) {
  const from = sessionStart ? lowerBound(f.time, f.length, sessionStart) : 0;
  let volume = 0, buy = 0, sell = 0, work = 0;
  for (let i = 0; i < from; i++) { volume += f.size[i]; if (f.side[i] > 0) buy += f.size[i]; else if (f.side[i] < 0) sell += f.size[i]; if (++work === CHUNK) { work = 0; yield 'session'; } }
  let pv = 0, high = null, low = null;
  for (let i = from; i < f.length; i++) {
    if (++work === CHUNK) { work = 0; yield 'session'; }
    if (f.flags[i] & FLAG.CANCELLED) continue;
    const tick = f.tick[i]; pv += tick * f.size[i];
    if (high == null || tick > high) high = tick;
    if (low == null || tick < low) low = tick;
  }
  return { sessionIndex: from, sessionBase: { volume, buy, sell }, pv, sessionHigh: high, sessionLow: low };
}
