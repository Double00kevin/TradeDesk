// Auction prints on a tape (F18.02 auction inclusion/exclusion; rules in docs/SESSIONS.md#auction-prints). No feed carries an
// auction flag, so TradeDesk identifies them by its own rule (calendar.mjs isAuctionPrint): a print with no aggressor side
// whose time is within [auction, auction + tolerance) of an auction the exchange calendar schedules for that print's trade
// date. Studies and statistics include them by default (results unchanged); excluding them is a setting. Without an
// installed calendar no auction is scheduled, so nothing is identified (stated). Not a replay-engine source.

import { FLAG } from './tape.mjs';
import { sessionCalendar, sessionKey, tradingDate } from './session.mjs';
import { isAuctionPrint } from './calendar.mjs';

export const AUCTION_TOLERANCE_MS = 1000;
export const AUCTION_RULE_TEXT = 'auction prints by TradeDesk\'s rule: no aggressor side within 1 s after a scheduled auction of the exchange calendar (the feed carries no auction flag)';

/**
 * The auction prints of one tape, found incrementally (scan() continues from the last row it saw while the tape object is
 * the same). Cancelled prints are never auction prints (they count for nothing anyway).
 */
export class AuctionPrints {
  /** @param {{ exchange: string, root?: string|null, cal?: any, toleranceMs?: number }} o */
  constructor({ exchange, root = null, cal = sessionCalendar(), toleranceMs = AUCTION_TOLERANCE_MS }) {
    this.exchange = exchange || 'CME'; this.root = root || null; this.cal = cal || null; this.toleranceMs = toleranceMs;
    this.key = sessionKey(this.exchange, this.root); this.tape = null; this.next = 0; this.rows = new Set(); this.byDate = new Map();
    this.available = !!this.cal;
  }
  /** Scheduled auctions of a trade date (cached). */
  auctionsOn(date) { let a = this.byDate.get(date); if (!a) this.byDate.set(date, a = this.cal ? this.cal.auctions(this.exchange, this.root, date) : []); return a; }
  /** Scan the tape's rows not seen yet (a new tape object starts over). */
  scan(tape) {
    if (tape !== this.tape) { this.tape = tape; this.next = 0; this.rows = new Set(); }
    if (!tape || !this.cal) { this.next = tape?.length ?? 0; return this; }
    let lastMinute = NaN, date = '';
    for (let i = this.next; i < tape.length; i++) {
      if (tape.side[i] !== 0 || (tape.flags[i] & FLAG.CANCELLED)) continue;
      const ms = tape.time[i] / 1000, minute = Math.floor(ms / 60000);
      if (minute !== lastMinute) { lastMinute = minute; date = tradingDate(this.key, ms); }
      if (isAuctionPrint(ms, 0, this.auctionsOn(date), this.toleranceMs)) this.rows.add(i);
    }
    this.next = tape.length;
    return this;
  }
  has(i) { return this.rows.has(i); }
  /** Auction prints and their contracts among tape rows [from, to] (inclusive). */
  count(from = 0, to = (this.tape?.length ?? 0) - 1) { let prints = 0, volume = 0; for (const i of this.rows) if (i >= from && i <= to) { prints++; volume += this.tape.size[i]; } return { prints, volume }; }
}

/** The auction prints of a tape for an instrument (one scan). */
export const auctionPrints = (tape, o) => new AuctionPrints(o).scan(tape);

const cache = new WeakMap();
/**
 * A scanner kept per tape object and instrument (desk panels redraw often; only new rows are scanned).
 * @param {any} tape @param {string} exchange @param {string|null} [root] @param {any} [cal] @returns {AuctionPrints|null}
 */
export function auctionPrintsCached(tape, exchange, root = null, cal = sessionCalendar()) {
  if (!tape) return null;
  let byKey = cache.get(tape); if (!byKey) cache.set(tape, byKey = new Map());
  const k = exchange + ':' + (root || ''); let a = byKey.get(k);
  if (!a || a.cal !== (cal || null)) byKey.set(k, a = new AuctionPrints({ exchange, root, cal }));
  return a.scan(tape);
}

/**
 * The exclusion a study setting asks for: null for 'include' (the default — the study is computed exactly as before), else
 * the scanner (has(i) = leave tape row i out).
 * @param {string|undefined} setting 'include' | 'exclude' @param {any} tape @param {string|null} exchange @param {any} [market]
 */
export function auctionExclusion(setting, tape, exchange, market = null) {
  if (setting !== 'exclude' || !tape) return null;
  return auctionPrintsCached(tape, exchange || market?.inst?.exchange || 'CME', market?.inst?.root || null);
}

/**
 * Session totals of tape rows [from, end) as the desk store counts them (cancelled prints skipped), optionally without the
 * rows `skip` marks. Returns the totals, the volume profile (tick → [sell, buy, no aggressor]) and how many prints/contracts
 * were left out.
 * @param {any} tape @param {number} from @param {{ has: (i: number) => boolean }|null} [skip]
 */
export function sessionTotals(tape, from, skip = null) {
  const s = { volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null, low: null, open: null, excludedPrints: 0, excludedVolume: 0 };
  const profile = new Map();
  for (let i = from; i < tape.length; i++) {
    if (tape.flags[i] & FLAG.CANCELLED) continue;
    const tick = tape.tick[i], size = tape.size[i];
    if (skip && skip.has(i)) { s.excludedPrints++; s.excludedVolume += size; continue; }
    let row = profile.get(tick); if (!row) profile.set(tick, row = [0, 0, 0]);
    if (tape.side[i] > 0) { row[1] += size; s.buy += size; } else if (tape.side[i] < 0) { row[0] += size; s.sell += size; } else { row[2] += size; s.unknown += size; }
    s.volume += size; s.trades++; s.pv += tick * size; if (size > s.largest) s.largest = size;
    if (s.open === null) s.open = tick; if (s.high === null || tick > s.high) s.high = tick; if (s.low === null || tick < s.low) s.low = tick;
  }
  return { totals: s, profile };
}
