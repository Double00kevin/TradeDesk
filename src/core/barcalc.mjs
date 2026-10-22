// Per-bar footprint cells and bar statistics, shared by the chart (src/desk/footprint.ts footprintCells, src/desk/studies.ts
// barStats delegate here), Pattern Builder rules, backtests and the desk server's pattern alerts — one implementation, so a
// rule reads exactly what the chart shows (docs/PATTERN.md#footprint, #statistics; rules: docs/STUDIES.md#footprint and
// #bar-statistics). Moved unchanged from those files in step 7b. Pure functions of a bar (and, for the size filter and COT,
// the tape it was built from); bars from the browser's BarBuilder and from the server's TimeBarBuilder / CountBarBuilder
// both work (the server's bars have no `delta` getter: buy − sell is used).

import { FLAG } from './tape.mjs';
import { aggressiveOrders } from './orderflow.mjs';

const rowOf = (t, n) => Math.floor(t / n) * n;
const addTo = (rows, key, size, side) => {
  let r = rows.get(key); if (!r) rows.set(key, r = [0, 0, 0]);
  if (side > 0) r[1] += size; else if (side < 0) r[0] += size; else r[2] += size;
};

/**
 * The footprint cells of one bar for row size n and the size filter (docs/STUDIES.md#footprint): rows (row start tick →
 * [sell, buy, no side]), filter 'off' | 'applied' | 'unavailable', shown / total contracts and units, priced contracts.
 * @param {any} bar @param {number} rowTicks @param {{ minSize?: number, unit?: 'print' | 'order', tape?: any }} [o]
 */
export function footprintCells(bar, rowTicks, o = {}) {
  const n = Math.max(1, Math.floor(rowTicks)), rows = new Map(), min = o.minSize ?? 0;
  if (!(min > 0)) {
    let priced = 0;
    for (const [t, r] of bar.fp) { const key = rowOf(t, n); let row = rows.get(key); if (!row) rows.set(key, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; priced += r[0] + r[1] + r[2]; }
    return { rows, filter: 'off', shown: { volume: priced, units: bar.trades }, total: { volume: bar.volume, units: bar.trades }, priced };
  }
  const tape = o.tape;
  if (bar.history || bar.first < 0 || !tape) return { rows, filter: 'unavailable', shown: { volume: 0, units: 0 }, total: { volume: bar.volume, units: null }, priced: 0 };
  let shownVol = 0, shownUnits = 0, units = 0, priced = 0;
  const end = Math.min(bar.last, tape.length - 1);
  if (o.unit === 'order') {
    let from = bar.first;
    aggressiveOrders(tape, bar.first, end + 1, (_time, _side, size, _prints, _lo, _hi, _last, j) => {
      units++; priced += size;
      if (size >= min) { shownUnits++; for (let i = from; i < j; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) { addTo(rows, rowOf(tape.tick[i], n), tape.size[i], tape.side[i]); shownVol += tape.size[i]; } }
      from = j;
    });
  } else {
    for (let i = bar.first; i <= end; i++) {
      if (tape.flags[i] & FLAG.CANCELLED) continue;
      const size = tape.size[i]; units++; priced += size;
      if (size >= min) { shownUnits++; shownVol += size; addTo(rows, rowOf(tape.tick[i], n), size, tape.side[i]); }
    }
  }
  return { rows, filter: 'applied', shown: { volume: shownVol, units: shownUnits }, total: { volume: bar.volume, units }, priced };
}

/**
 * Per-bar statistics (docs/STUDIES.md#bar-statistics). COT (Close Of Trade) = net delta of the prints from the anchor print
 * through the bar's last print; the anchor is the print that first made the bar's high / low (cotFrom 'first') or the last
 * print at it ('last'). COT % = COT ÷ the volume of those prints × 100. Cancelled prints are skipped. Unknown is null.
 * @param {any} bar @param {any} [tape] @param {{ cotFrom?: 'first' | 'last' }} [o]
 */
export function barStats(bar, tape, o = {}) {
  const sides = !bar.noAggressor, ratio = (a, b) => a === null || b === null || !(b > 0) ? null : a / b;
  let cotHigh = null, cotLow = null, cotHighPct = null, cotLowPct = null;
  if (tape && !bar.history && bar.first >= 0 && bar.last >= bar.first) {
    const end = Math.min(bar.last, tape.length - 1), last = o.cotFrom === 'last';
    let hiAt = -1, loAt = -1;
    for (let i = bar.first; i <= end; i++) {
      if (tape.flags[i] & FLAG.CANCELLED) continue;
      if (hiAt < 0 || tape.tick[i] > tape.tick[hiAt] || (last && tape.tick[i] === tape.tick[hiAt])) hiAt = i;
      if (loAt < 0 || tape.tick[i] < tape.tick[loAt] || (last && tape.tick[i] === tape.tick[loAt])) loAt = i;
    }
    if (hiAt >= 0) {
      const cot = from => { let d = 0, v = 0; for (let i = from; i <= end; i++) { if (tape.flags[i] & FLAG.CANCELLED) continue; d += tape.side[i] * tape.size[i]; v += tape.size[i]; } return [d, v]; };
      const [dh, vh] = cot(hiAt), [dl, vl] = cot(loAt);
      cotHigh = dh; cotLow = dl; cotHighPct = vh > 0 ? dh / vh * 100 : null; cotLowPct = vl > 0 ? dl / vl * 100 : null;
    }
  }
  const delta0 = bar.buy - bar.sell;
  const buy = sides ? bar.buy : null, sell = sides ? bar.sell : null, delta = sides ? delta0 : null;
  const orders = bar.history || bar.first < 0 ? null : bar.orders, duration = bar.trades > 0 ? (bar.end - bar.start) / 1e6 : null;
  const path = !bar.history && sides && bar.trades > 0; // the running delta after each print is known
  return { volume: bar.volume, buy, sell, unknown: sides ? bar.volume - bar.buy - bar.sell : null, delta, deltaPct: delta === null || !(bar.volume > 0) ? null : delta / bar.volume * 100,
    trades: bar.trades, orders, duration, volRate: ratio(bar.volume, duration), tradeRate: ratio(bar.trades, duration), avgTrade: ratio(bar.volume, bar.trades), avgOrder: ratio(bar.volume, orders),
    buySell: ratio(buy, sell), maxDelta: path && bar.deltaMax !== -Infinity ? bar.deltaMax : null, minDelta: path && bar.deltaMin !== Infinity ? bar.deltaMin : null, cotHigh, cotLow, cotHighPct, cotLowPct };
}
