// Deep Delta (PROJECT F08.05 / E01; definitions in docs/STUDIES.md#deep-delta). Our implementation,
// version DEEPDELTA_VERSION — not a verified copy of any vendor's study.
//
// Per bar, from the trade tape (every print once, cancelled prints excluded, corrected prints at their
// corrected values):
//   classic — delta = buy-aggressor volume − sell-aggressor volume of all prints;
//   ranges  — up to four independently enabled size ranges [min, max) (max 0 = no upper limit; min 0 =
//             no lower limit): each range's delta counts only the execution units whose size falls in
//             it. Ranges are independent filters: overlapping ranges count the same execution in each,
//             and no total over ranges is ever formed (they are not disjoint categories).
// Execution units ('input'):
//   volume    — each print; its size decides the range; it adds ±size;
//   aggregate — an aggressive order: consecutive prints with the same time and side within the bar
//               (as bars count orders); the order's size decides; it adds ±size;
//   trades    — each print; its size decides; it adds ±1 (a count of prints).
//   ('Order' — resting-order quantities — has no specification here: not offered, BLOCKED.)
// Unknown aggressor side: not in the delta (neither buy nor sell); its volume (or count) is kept in
// `unknown` so it is disclosed, never silently dropped.
// Shadow: the running delta inside the bar (in tape order, starting at 0) — its maximum and minimum.
// Bars without tape rows (history bars) are unknown (null), except classic on a history bar whose
// source gave buy/sell volume (then delta = buy − sell; no shadow).
// Threshold markers (all optional, threshold T > 0):
//   twoSided — the running delta reached ≥ +T and ≤ −T in the same bar (one side pushed, was absorbed,
//              and the other side pushed);
//   opposite — the highest enabled range (largest min) and a lower enabled range closed the bar with
//              deltas of opposite sign, each at least T in size.

export const DEEPDELTA_VERSION = 1;
export const DEEPDELTA_INPUTS = ['volume', 'aggregate', 'trades'];
const CANCELLED = 8;

/** Whether an execution unit of this size is in the range [min, max) (min 0: no lower; max 0: no upper). */
export const inRange = (size, r) => size >= (r.min || 0) && (!(r.max > 0) || size < r.max);

/** Ranges as configured: enabled ones only, with their 0-based number kept. */
export function activeRanges(ranges = []) {
  return ranges.map((r, i) => ({ ...r, index: i })).filter(r => r.enabled && r.min >= 0 && r.max >= 0 && (!(r.max > 0) || r.max > (r.min || 0)));
}

/**
 * @param {any[]} bars chart bars (live bars carry first/last tape indices)
 * @param {any} tape
 * @param {{ mode: 'classic' | 'ranges', input: string, ranges?: { enabled: boolean, min: number, max: number }[], threshold?: number }} cfg
 * @returns {{ series: ({ delta: number, max: number | null, min: number | null, unknown: number, buy: number, sell: number } | null)[][], ranges: any[], markers: { twoSided: number[], opposite: number[] }[] }}
 *   series[r][i]: range r (classic: one series) at bar i.
 */
export function deepDelta(bars, tape, cfg, cache) {
  if (!DEEPDELTA_INPUTS.includes(cfg.input)) throw Error('unknown Deep Delta input ' + cfg.input);
  const ranges = cfg.mode === 'ranges' ? activeRanges(cfg.ranges) : [{ enabled: true, min: 0, max: 0, index: 0 }];
  let series = ranges.map(() => []), markers = [], from = 0;
  const T = cfg.threshold > 0 ? cfg.threshold : 0;
  let next = 0; // each tape row once
  // Resume after the completed bars of the previous call while the tape object, settings and those bars are the same
  // (the caller's cache; a snapshot replaces the tape, so corrections and history inserts start over).
  const key = JSON.stringify([cfg.mode, cfg.input, ranges, T]), k = cache?.done ?? 0;
  if (cache && cache.tape === tape && cache.key === key && k > 0 && bars.length > k && bars[0] === cache.first && bars[k - 1] === cache.lastBar && bars[k - 1].last === cache.lastIdx) {
    from = k; next = cache.next; series = cache.series.map(x => x.slice(0, k)); markers = cache.markers.slice(0, k);
  }
  for (let j = from; j < bars.length; j++) {
    const bar = bars[j];
    if (cache && j === bars.length - 1) Object.assign(cache, { tape, key, done: j, first: bars[0], lastBar: bars[j - 1], lastIdx: bars[j - 1]?.last, next, series: series.map(x => x.slice()), markers: markers.slice() });
    const tapeLess = bar.last < 0;
    if (tapeLess) {
      const known = cfg.mode === 'classic' && cfg.input === 'volume' && (bar.history || bar.volume > 0) && !bar.noAggressor && bar.volume > 0;
      ranges.forEach((_, r) => series[r].push(known ? { delta: bar.buy - bar.sell, max: null, min: null, unknown: Math.max(0, bar.volume - bar.buy - bar.sell), buy: bar.buy, sell: bar.sell }
        : bar.volume > 0 || bar.history ? null : { delta: 0, max: 0, min: 0, unknown: 0, buy: 0, sell: 0 })); // an empty brick: nothing traded in it
      markers.push({ twoSided: [], opposite: [] });
      continue;
    }
    // The bar's execution units, in tape order.
    const units = []; // [size, side]
    for (let i = Math.max(next, bar.first < 0 ? next : bar.first); i <= bar.last; i++) {
      if ((tape.flags[i] & CANCELLED) || !(tape.size[i] > 0)) continue;
      const size = tape.size[i], side = tape.side[i];
      if (cfg.input === 'aggregate') {
        const u = units[units.length - 1];
        if (u && u.time === tape.time[i] && u.side === side) { u.size += size; continue; }
        units.push({ size, side, time: tape.time[i] });
      } else units.push({ size, side });
    }
    next = Math.max(next, bar.last + 1);
    const out = ranges.map(r => {
      let d = 0, max = 0, min = 0, unknown = 0, buy = 0, sell = 0;
      for (const u of units) {
        if (!inRange(u.size, r)) continue;
        const q = cfg.input === 'trades' ? 1 : u.size;
        if (u.side > 0) { d += q; buy += q; } else if (u.side < 0) { d -= q; sell += q; } else { unknown += q; continue; }
        if (d > max) max = d; if (d < min) min = d;
      }
      return { delta: d, max, min, unknown, buy, sell };
    });
    out.forEach((x, r) => series[r].push(x));
    const m = { twoSided: [], opposite: [] };
    if (T) {
      out.forEach((x, r) => { if (x.max >= T && x.min <= -T) m.twoSided.push(ranges[r].index); });
      if (ranges.length > 1) {
        let hi = 0; ranges.forEach((r, k) => { if ((r.min || 0) > (ranges[hi].min || 0)) hi = k; });
        const top = out[hi];
        if (Math.abs(top.delta) >= T) out.forEach((x, k) => { if (k !== hi && Math.abs(x.delta) >= T && Math.sign(x.delta) === -Math.sign(top.delta)) m.opposite.push(ranges[k].index); });
        if (m.opposite.length) m.opposite.unshift(ranges[hi].index);
      }
    }
    markers.push(m);
  }
  return { series, ranges, markers };
}
