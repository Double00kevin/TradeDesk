// Order-flow calculations shared by the browser (footprint) and the desk server (alerts).

/**
 * Diagonal footprint imbalances. fp: Map tick → [sellVolume (at bid), buyVolume (at ask), other].
 * Buy imbalance at t: ask volume at t ≥ ratio × bid volume one row below; sell imbalance at
 * t: bid volume at t ≥ ratio × ask volume one row above. A zero opposite cell counts only
 * when the volume alone reaches minVolume × ratio. `stack` consecutive rows form a run.
 * Options (docs/STUDIES.md#footprint; the defaults are the rule above): compare 'diagonal' | 'horizontal' (same price:
 * ask(t) vs bid(t)); zero 'minimum' | 'skip' (a zero opposite is never an imbalance) | 'any' (it counts once the side
 * reaches minVolume). The imbalanced side must always be above 0.
 * @param {Map<number, number[]>} fp
 * @param {{ compare?: 'diagonal' | 'horizontal', zero?: 'minimum' | 'skip' | 'any' }} [opts]
 */
export function imbalances(fp, ratio = 3, minVolume = 5, step = 1, stack = 3, opts = {}) {
  const buy = new Set(), sell = new Set(), same = opts.compare === 'horizontal', zero = opts.zero || 'minimum';
  /** The side's volume v against the opposite volume o. */
  const imb = (v, o) => v > 0 && v >= minVolume && (o > 0 ? v >= ratio * o : zero === 'any' ? true : zero === 'skip' ? false : v >= minVolume * ratio);
  for (const [t, r] of fp) {
    const ask = r[1], bid = r[0];
    const below = same ? bid : fp.get(t - step)?.[0] ?? 0, above = same ? ask : fp.get(t + step)?.[1] ?? 0;
    if (imb(ask, below)) buy.add(t);
    if (imb(bid, above)) sell.add(t);
  }
  /** @param {Set<number>} set @returns {[number, number][]} */
  const stacked = set => {
    const out = [], sorted = [...set].sort((a, b) => a - b); let run = [];
    for (const t of sorted) { if (run.length && t - run[run.length - 1] !== step) { if (run.length >= stack) out.push([run[0], run[run.length - 1]]); run = []; } run.push(t); }
    if (run.length >= stack) out.push([run[0], run[run.length - 1]]);
    return out;
  };
  return { buy, sell, stackedBuy: stacked(buy), stackedSell: stacked(sell) };
}

/**
 * Aggregate prints into aggressive orders: consecutive prints with the same timestamp and
 * aggressor side. Calls fn(time, side, size, prints, lowTick, highTick, lastTick, endIndex)
 * for each completed order in [from, to); the trailing order is completed only when
 * `closeLast` (it may still be printing).
 */
export function aggressiveOrders(tape, from, to, fn, closeLast = true) {
  let i = from;
  while (i < to) {
    if (tape.flags[i] & 8) { i++; continue; } // cancelled trade: not part of any order
    const time = tape.time[i], side = tape.side[i]; let size = 0, prints = 0, lo = tape.tick[i], hi = lo, last = lo, j = i;
    while (j < to && tape.time[j] === time && tape.side[j] === side) { if (tape.flags[j] & 8) { j++; continue; } size += tape.size[j]; prints++; const k = tape.tick[j]; if (k < lo) lo = k; if (k > hi) hi = k; last = k; j++; }
    if (j === to && !closeLast) return i;
    fn(time, side, size, prints, lo, hi, last, j);
    i = j;
  }
  return i;
}
