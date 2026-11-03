// Market-maker lists behind a book image (the Schwab books: server/desk/book-makers.mjs sends them as `makers` with a
// market's snapshot and ticks; docs/LIVE_PROTOCOL.md#schwab-books). Decoding for the store and the DOM ladder's texts;
// pure, so the panel tests read the same words.

import { SCHWAB_BOOK_LABEL, SCHWAB_BOOK_VENUES } from '../core/capabilities.mjs';

/** One market-maker quote behind a book level, as the hub sends it: [venue code (Q Nasdaq, N NYSE), maker id, shares, quote time µs]. */
export type Maker = [string, string, number, number];
/** The maker lists of the latest book image, per side by tick; venues = the venues in the image with their snapshot times (µs). */
export type MakerBook = { bids: Map<number, Maker[]>; asks: Map<number, Maker[]>; venues: Record<string, number> | null; timeUs: number };

/** The hub's makers payload ({ bids: [[tick, makers]], asks, venues, timeUs }, or null) as the store holds it. */
export function decodeMakers(m: any): MakerBook | null {
  if (!m || typeof m !== 'object') return null;
  const side = (rows: any) => new Map<number, Maker[]>((Array.isArray(rows) ? rows : []).filter((r: any) => Array.isArray(r) && Array.isArray(r[1]) && r[1].length).map((r: any) => [Number(r[0]), r[1] as Maker[]]));
  return { bids: side(m.bids), asks: side(m.asks), venues: m.venues && typeof m.venues === 'object' ? m.venues : null, timeUs: Number(m.timeUs) || 0 };
}
/** Cell text for a level's makers: "NSDQ 480 · ARCA 120 +2" — largest first (as sent), at most `max` named, the rest counted. */
export function makersText(list: Maker[] | undefined | null, max = 2): string {
  if (!list?.length) return '';
  const shown = list.slice(0, max).map(m => m[1] + ' ' + m[2]).join(' · ');
  return list.length > max ? shown + ' +' + (list.length - max) : shown;
}
/** The venue's name for a code (Q → Nasdaq book, N → NYSE book, N+Q → both; an unknown code is shown as it is). */
export const venueName = (code: string) => code.split('+').map(c => (SCHWAB_BOOK_VENUES as Record<string, string>)[c] || c).join(' + ');
/** Hover text for a row's makers: the side, price, the shares the listed quotes add up to and their count, the book label, then a line per quote (id, shares, venue, quote time). Schwab's quote time is the time of day in New York, not a date and time: measured against the snapshot times on November 2, 2026. */
export function makersHover(side: 'bid' | 'ask', priceText: string, list: Maker[], label = SCHWAB_BOOK_LABEL): string {
  const t = (us: number) => (us > 0 ? new Date(us / 1000).toISOString().slice(11, 23) + ' New York' : 'no quote time');
  const total = list.reduce((n, m) => n + m[2], 0);
  return side.toUpperCase() + ' ' + priceText + ' — ' + total + ' shares quoted by ' + list.length + ' market maker' + (list.length === 1 ? '' : 's') + ' (' + label + '):\n'
    + list.map(m => '  ' + m[1] + ' ' + m[2] + ' · ' + venueName(m[0]) + ' · ' + t(m[3])).join('\n');
}
