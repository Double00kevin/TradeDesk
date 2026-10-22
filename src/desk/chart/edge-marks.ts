// Session Imbalance marks on the session profile column's edge (DEFINITIONS #session-imbalance "Drawn": marks on the session
// profile edge; the price-pane zones are the study's own `_zones`). The rows and the rule are the study's
// (core/ownstudies.mjs sessionImbalances): the newest reset segment's cumulative per-price bid / ask aggressor volume of the
// bars with sides and price rows (others left out and counted), the footprint's diagonal rule (core/orderflow.mjs imbalances)
// with the study's ratio, minimum, stack and zero rule. Pure: tested against the study's own zones.
import { imbalances } from '../../core/orderflow.mjs';
import { sidesOf } from '../../core/ownstudies.mjs';

export type SessionImbalanceEdge = { segment: number | null; first: number; buy: number[]; sell: number[]; stackedBuy: [number, number][]; stackedSell: [number, number][]; ratio: number | null; unsided: number; developing: boolean };

const traded = (b: any) => b.trades !== 0 && b.volume > 0;
const hasRows = (b: any) => b.fp instanceof Map && b.fp.size > 0 && !b.fpMissing;

/** The newest segment's session imbalances (bars up to the newest; `p` = the study's ratio / minVolume / stack / zero). */
export function sessionImbalanceEdge(bars: any[], p: { ratio?: number; minVolume?: number; stack?: number; zero?: string }, segmentOf: (us: number) => number): SessionImbalanceEdge {
  const n = bars.length; if (!n) return { segment: null, first: -1, buy: [], sell: [], stackedBuy: [], stackedSell: [], ratio: null, unsided: 0, developing: false };
  const key = segmentOf(bars[n - 1].start); let first = n - 1;
  while (first > 0 && segmentOf(bars[first - 1].start) === key) first--;
  const rows = new Map<number, [number, number, number]>(); let ask = 0, bid = 0, unsided = 0;
  for (let i = first; i < n; i++) {
    const b = bars[i]; if (!traded(b)) continue;
    if (!sidesOf(b) || !hasRows(b)) { unsided++; continue; }
    for (const [t, r] of b.fp) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; bid += r[0]; ask += r[1]; }
  }
  const imb = imbalances(rows, p.ratio ?? 3, p.minVolume ?? 50, 1, p.stack ?? 3, { zero: (p.zero ?? 'skip') as any });
  return { segment: key, first, buy: [...imb.buy].sort((a, b) => a - b), sell: [...imb.sell].sort((a, b) => a - b), stackedBuy: imb.stackedBuy, stackedSell: imb.stackedSell,
    ratio: ask + bid > 0 ? (ask - bid) / (ask + bid) : null, unsided, developing: true };
}
