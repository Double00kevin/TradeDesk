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
//   order     — resting liquidity, not executions (version 3; DEFINITIONS F08.05 default, hub2 item 1): per bar the net change of
//               resting orders, (bid added − bid pulled) − (ask added − ask pulled), from the hub's per-order MBO feed
//               (src/core/orderfeed.mjs orderDeltaBars; fills excluded by passive order id); size ranges filter by the order's
//               size. It needs that feed on the tape (`tape.orders`, an OrderMirror the browser store attaches): without it the
//               study is unavailable (tape.wantOrders() asks the hub for it); bars outside the feed's coverage are unknown (null).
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

// Magnitude bands ('bands', version 2 — the other reading of the vendor's "Min and Max delta"): up to four enabled
// bands [min, max) on the size of the bar's whole delta |Δ| (all executions of the unit, as classic). A bar is in every
// band whose interval holds |Δ| (bands may overlap, each its own filter); in a band the bar's values are classic's, out
// of it they are 0 (the bar adds nothing to that band). Markers: two-sided per band; "opposite" is for size ranges only.
// Grouping (`group` N > 1): each value is the sum over the last N bars (a rolling window, causal); running high/low are
// not defined for a sum (null); a window holding an unknown bar is unknown.

import { orderDeltaBars } from './orderfeed.mjs';

export const DEEPDELTA_VERSION = 3; // 2: magnitude bands and bar grouping; 3: the Order unit (per-order MBO feed)
export const DEEPDELTA_INPUTS = ['volume', 'aggregate', 'trades']; // execution units (rules and forms offer these)
/** Every unit the calculation takes: the execution units and 'order' (offered where a form or rule editor lists it). */
export const DEEPDELTA_UNITS = [...DEEPDELTA_INPUTS, 'order'];
export const ORDER_UNIT_REASON = 'unavailable: the Order unit needs the hub\'s per-order market-by-order feed (asked for now; it covers from that moment)';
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
  if (!DEEPDELTA_UNITS.includes(cfg.input)) throw Error('unknown Deep Delta input ' + cfg.input);
  const bandsMode = cfg.mode === 'bands', ranges = cfg.mode === 'ranges' || bandsMode ? activeRanges(cfg.ranges) : [{ enabled: true, min: 0, max: 0, index: 0 }];
  const group = Math.max(1, Math.floor(cfg.group || 1));
  if (group > 1) return groupBars(deepDelta(bars, tape, { ...cfg, group: 1 }, cache), group);
  if (cfg.input === 'order') return orderUnit(bars, tape, cfg, ranges, bandsMode);
  let series = ranges.map(() => []), markers = [], from = 0;
  const T = cfg.threshold > 0 ? cfg.threshold : 0;
  let next = 0; // each tape row once
  // Resume after the completed bars of the previous call while the tape object, settings and those bars are the same
  // (the caller's cache; a snapshot replaces the tape, so corrections and history inserts start over).
  const key = JSON.stringify([cfg.mode, cfg.input, ranges, T]), k = cache?.done ?? 0;
  const inBand = (x, r) => !bandsMode || x === null ? x : inRange(Math.abs(x.delta), r) ? x : { delta: 0, max: 0, min: 0, unknown: 0, buy: 0, sell: 0, out: true };
  if (cache && cache.tape === tape && cache.key === key && k > 0 && bars.length > k && bars[0] === cache.first && bars[k - 1] === cache.lastBar && bars[k - 1].last === cache.lastIdx) {
    from = k; next = cache.next; series = cache.series.map(x => x.slice(0, k)); markers = cache.markers.slice(0, k);
  }
  for (let j = from; j < bars.length; j++) {
    const bar = bars[j];
    if (cache && j === bars.length - 1) Object.assign(cache, { tape, key, done: j, first: bars[0], lastBar: bars[j - 1], lastIdx: bars[j - 1]?.last, next, series: series.map(x => x.slice()), markers: markers.slice() });
    const tapeLess = bar.last < 0;
    if (tapeLess) {
      const known = (cfg.mode === 'classic' || bandsMode) && cfg.input === 'volume' && (bar.history || bar.volume > 0) && !bar.noAggressor && bar.volume > 0;
      ranges.forEach((rg, r) => series[r].push(inBand(known ? { delta: bar.buy - bar.sell, max: null, min: null, unknown: Math.max(0, bar.volume - bar.buy - bar.sell), buy: bar.buy, sell: bar.sell }
        : bar.volume > 0 || bar.history ? null : { delta: 0, max: 0, min: 0, unknown: 0, buy: 0, sell: 0 }, rg))); // an empty brick: nothing traded in it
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
        if (!bandsMode && !inRange(u.size, r)) continue; // bands: every execution (the bar's whole delta), classified below
        const q = cfg.input === 'trades' ? 1 : u.size;
        if (u.side > 0) { d += q; buy += q; } else if (u.side < 0) { d -= q; sell += q; } else { unknown += q; continue; }
        if (d > max) max = d; if (d < min) min = d;
      }
      return inBand({ delta: d, max, min, unknown, buy, sell }, r);
    });
    out.forEach((x, r) => series[r].push(x));
    const m = { twoSided: [], opposite: [] };
    if (T) {
      out.forEach((x, r) => { if (x.max >= T && x.min <= -T) m.twoSided.push(ranges[r].index); });
      if (ranges.length > 1 && !bandsMode) {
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
/** Rolling N-bar sums of a Deep Delta result (see the header): unknown when the window holds an unknown bar or is not full. */
function groupBars(r, n) {
  const series = r.series.map(ser => ser.map((_, i) => {
    if (i < n - 1) return null;
    const out = { delta: 0, max: null, min: null, unknown: 0, buy: 0, sell: 0 };
    for (let k = i - n + 1; k <= i; k++) { const x = ser[k]; if (!x) return null; out.delta += x.delta; out.unknown += x.unknown; out.buy += x.buy; out.sell += x.sell; }
    return out;
  }));
  return { series, ranges: r.ranges, markers: r.markers.map(() => ({ twoSided: [], opposite: [] })) };
}

/** The Order unit (see the header): per range the rows' net liquidity change; markers as for executions. */
function orderUnit(bars, tape, cfg, ranges, bandsMode) {
  const mirror = cfg.orders || (tape && tape.orders); // cfg.orders: a rule's own copy of the feed (Pattern Builder runs, server alerts)
  tape?.wantOrders?.(); // every calculation renews the demand (the store drops a feed nobody asked for in 2 minutes; residuals-final)
  if (!mirror) throw Error(ORDER_UNIT_REASON);
  const T = cfg.threshold > 0 ? cfg.threshold : 0;
  const ends = Array.isArray(cfg.ends) ? cfg.ends : null; // rules (DEFINITIONS B1): explicit bar ends, no forming bar
  const all = bandsMode ? orderDeltaBars(bars, mirror, null, ends) : null;
  const series = ranges.map(r => bandsMode ? all.map(x => x === null ? null : inRange(Math.abs(x.delta), r) ? x : { delta: 0, max: 0, min: 0, unknown: 0, buy: 0, sell: 0, out: true })
    : orderDeltaBars(bars, mirror, cfg.mode === 'ranges' ? r : null, ends));
  const markers = bars.map((_, i) => {
    const m = { twoSided: [], opposite: [] }; if (!T) return m;
    series.forEach((ser, r) => { const x = ser[i]; if (x && x.max >= T && x.min <= -T) m.twoSided.push(ranges[r].index); });
    return m;
  });
  return { series, ranges, markers };
}
