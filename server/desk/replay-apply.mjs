// How a recorded line changes a replay market: one function for the desk's replay sessions (DeskService.replayLine) and for
// the instruments replayed in worker threads (replay-worker.mjs), so both apply exactly the same rules (perf/replay-seek-budgets).
import { MERGE_PIECES_FROM } from './market.mjs';

/** Reference data fields of a REF row (bridge order). */
export function refFields(r) {
  return { exchange: r[0], symbol: r[1], description: r[2], product: r[3], type: r[4], expiration: r[5], expirationTime: r[6], currency: r[7],
    pointValue: r[8], underlying: r[9], putCall: r[10], strike: r[11], tradable: r[12], tradingExchange: r[13], tradingSymbol: r[14] };
}

/**
 * Give a new market what the desk has kept about its instrument (DeskService.rememberReference), before any price: the market stores prices as tick
 * counts, and a replay of a later day, or of a range that starts after the subscription, never sees the lines that said the tick.
 * @param {{ inc?: any[][], ref?: any[] } | null | undefined} kept
 */
export function seedInstrument(market, kept) {
  if (kept?.inc?.length) market.setIncrements(kept.inc);
  if (kept?.ref) market.setReference({ ...refFields(kept.ref), tick: market.inst.tickSize });
}

/**
 * Apply one recorded message (without its receive time) to a replay market. `resnapshot(market)`: watching windows need a
 * fresh snapshot (a history insert shifts tape positions, a correction changes rows clients already hold). Returns a promise
 * while a large history merge runs in pieces (the replay waits for it), else undefined.
 */
export function applyReplayLine(market, line, resnapshot) {
  // History windows: a recorded HTO opens one where live did. Older recordings have no HTO: the
  // window is inferred at the last fresh subscription (INC) or data-loss recovery (GAP) before the
  // history rows (Market.historyPoint; the window opens when its rows arrive). HTE merges what the tape lacks.
  // Book images: a recorded GAP makes the market wait for its new image exactly as live (Market.apply). A recorded
  // subscription (HTO) does not: the source sends the image first after a subscription, and a replay range that starts
  // after it (no image in range) keeps building the book from updates, as before.
  if (line[0] === 'HTO') { market.historyMarker(line[4]); return; }
  // A large merge runs in pieces (Market.mergeHistoryAsync; same result): the returned promise holds the replay until it is done.
  if (line[0] === 'HTE') { if (market.mergeSize(line[1]) >= MERGE_PIECES_FROM) return market.mergeHistoryAsync(line[1], line[3]).then(() => resnapshot(market)); market.mergeHistory(line[1], line[3]); resnapshot(market); return; }
  if (line[0] === 'HTF') { if (market.mergeSize(line[2]) >= MERGE_PIECES_FROM) return market.mergeHistoryAsync(line[2], 'abandoned').then(() => resnapshot(market)); market.abandonHistory(line[2]); resnapshot(market); return; }
  if (line[0] === 'GAP') market.historyPoint();
  if (line[0] === 'TX' || line[0] === 'TR') { market.apply(line); resnapshot(market); return; }
  if (line[0] === 'REF') { const ref = refFields(line[3] || []); if (line[2] === 0 && ref.symbol === market.inst.symbol) market.setReference({ ...ref, tick: market.inst.tickSize }); return; }
  if (line[0] === 'INC') { market.historyPoint(); const rows = (line[4] || []).filter(r => r[4] > 0); if (rows.length) market.setIncrements(rows); return; }
  market.apply(line);
}
