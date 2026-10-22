// Auction prints left out of the chart's footprint and volume profiles (residuals-final item 5, F18.02; rules in
// docs/SESSIONS.md#auction-prints and docs/DEFINITIONS.md#residuals-final). No feed marks auctions: TradeDesk's own rule
// (src/core/auctions.mjs) names them — a print with no aggressor side within 1 s after an auction the exchange calendar
// schedules. 'include' (the default) leaves every result exactly as before. 'exclude' takes each such print out of its bar's
// footprint rows (no-side column), volume and trade count; candles (open / high / low / close) are unchanged. Pure.
import type { Bar } from '../bars';
import { auctionPrintsCached } from '../../core/auctions.mjs';
import { auctionMaskedTape } from '../../core/ownflow.mjs';

export type AuctionSetting = 'include' | 'exclude';
export const readAuctionSetting = (x: unknown): AuctionSetting => x === 'exclude' ? 'exclude' : 'include';

/**
 * The bars with the auction prints of `rows` (tape indices) taken out: bars holding none are the same objects; each bar
 * holding some is a copy (same prototype, its own footprint rows). History bars (no tape rows) are unchanged.
 */
export function barsWithoutAuctions(bars: Bar[], tape: { tick: ArrayLike<number>; size: ArrayLike<number> }, rows: Iterable<number>): { bars: Bar[]; prints: number; volume: number } {
  const sorted = [...rows].sort((a, b) => a - b); if (!sorted.length) return { bars, prints: 0, volume: 0 };
  let prints = 0, volume = 0;
  const lower = (x: number) => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; } return lo; };
  const out = bars.map(bar => {
    if (!(bar.first >= 0) || !(bar.last >= bar.first)) return bar;
    let k = lower(bar.first); if (k >= sorted.length || sorted[k] > bar.last) return bar;
    const copy: Bar = Object.assign(Object.create(Object.getPrototypeOf(bar)), bar);
    copy.fp = new Map([...bar.fp].map(([t, r]) => [t, [r[0], r[1], r[2]]]));
    for (; k < sorted.length && sorted[k] <= bar.last; k++) {
      const i = sorted[k], tick = tape.tick[i], size = tape.size[i], row = copy.fp.get(tick);
      if (!row) continue;
      row[2] = Math.max(0, row[2] - size); if (row[0] + row[1] + row[2] === 0) copy.fp.delete(tick);
      copy.volume -= size; copy.trades -= 1; prints++; volume += size;
    }
    return copy;
  });
  return { bars: out, prints, volume };
}

/** The auction scanner of a store's tape (null without a tape); `available` false without an exchange calendar. */
export const auctionScanner = (tape: any, exchange: string, root: string | null) => tape ? auctionPrintsCached(tape, exchange, root) : null;
/** The auction-masked tape (auction prints flagged cancelled; core/ownflow.mjs) for the footprint size filter's tape path. */
export const maskedTape = (tape: any, scanner: any) => scanner ? auctionMaskedTape(tape, scanner) : tape;
