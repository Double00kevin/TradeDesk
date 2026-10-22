// Market state of a desk market (F18.02; rules in docs/SESSIONS.md#market-state): the exchange calendar's schedule at the
// store's own clock (the replay position for a replay, now for a live market — never later data), with the exchange's
// market mode (Rithmic MM) when the store has one. Shared by the status bar, Session stats and the Sessions panel.
import { deskCalendar } from './calendar-install';
import type { MarketStore } from './store';

export type DeskMarketState = ReturnType<typeof deskCalendar.marketState>;
/** The store's clock (ms): the replay position, or now. */
export const storeClockMs = (s: MarketStore) => s.replayAt ? Math.floor(s.replayAt.clockUs / 1000) : Date.now();
export function marketStateOf(s: MarketStore): DeskMarketState | null {
  const inst: any = s.inst; if (!inst?.exchange) return null;
  const ms = storeClockMs(s), mode = s.stats?.marketMode;
  return deskCalendar.marketState(inst.exchange, inst.root || null, ms, mode ? { mode, atMs: ms } : null);
}
export const STATE_CLASS: Record<string, string> = { open: 'ok', 'pre-open': 'warn', halted: 'bad', closed: 'off', unknown: 'off' };
/** Short text: "open · regular", "closed — Thanksgiving Day holiday halt …". */
export function stateText(st: DeskMarketState): string {
  return st.state + (st.phase ? ' · ' + st.phase : '') + (st.state !== 'open' && st.reason ? ' — ' + st.reason : '');
}
export function stateTitle(st: DeskMarketState): string {
  return [stateText(st), 'trade date ' + st.tradeDate + ' · source: ' + st.source, ...st.notes].join('\n');
}
