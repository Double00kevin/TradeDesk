// Market-maker detail of the latest market-by-price image per live market: the Schwab books' per-level maker lists ('QI'
// level field 5 — [venue, id, size, quoteTimeUs] rows — and image field 6, the venues in the image; docs/LIVE_PROTOCOL.md#schwab-books).
// Display detail for the DOM ladder and the snapshot API, kept beside the Market rather than in it: the replay engine's
// fingerprinted sources (market.mjs, book.mjs) are unchanged, so no keyframe is invalidated and every replay result stays
// the same. Live markets only (DeskService.applyLine); a replay market shows the merged sizes and counts, not the names.

export class BookMakers {
  constructor() { this.entries = new Map(); } // market id → { bids: Map tick → makers, asks, venues, timeUs, dirty, empty }
  /** A 'QI' line applied to `market`: keep its maker detail (ticked on the market's grid), or clear it when the image carries none. */
  note(market, line) {
    const venues = line[6] && typeof line[6] === 'object' && !Array.isArray(line[6]) ? { ...line[6] } : null; // the venues in the image, kept even when no level lists a maker (a thin name, an empty image)
    if (!venues && !hasDetail(line)) { this.clear(market.id); return; }
    const side = rows => { const out = new Map(); for (const r of rows || []) if (r?.[0] != null && Array.isArray(r[4]) && r[4].length) out.set(market.tick(r[0]), r[4]); return out; };
    this.entries.set(market.id, { bids: side(line[4]), asks: side(line[5]), venues, timeUs: line[3] || 0, dirty: true, empty: false });
  }
  /** The market's detail ({ bids, asks, venues, timeUs }) or null when it has none. */
  get(id) { const e = this.entries.get(id); return e && !e.empty ? e : null; }
  /** The market's detail is gone (an image without it, its source ended): the next flush clears the windows. */
  clear(id) { if (this.entries.has(id)) this.entries.set(id, { bids: new Map(), asks: new Map(), venues: null, timeUs: 0, dirty: true, empty: true }); }
  /** The market is removed. */
  forget(id) { this.entries.delete(id); }
  /** Client payload: { bids: [[tick, makers]], asks, venues, timeUs }, or null when the market has none. */
  payload(id) { const e = this.entries.get(id); return e && !e.empty ? { bids: [...e.bids], asks: [...e.asks], venues: e.venues, timeUs: e.timeUs } : null; }
  /** The payload when the detail changed since the last take (null when it was cleared), else undefined. */
  take(id) { const e = this.entries.get(id); if (!e?.dirty) return undefined; e.dirty = false; if (e.empty) { this.entries.delete(id); return null; } return this.payload(id); }
}
/** Whether a 'QI' line carries maker rows on any level (level field 5). */
export const hasDetail = line => [line[4], line[5]].some(rows => Array.isArray(rows) && rows.some(r => Array.isArray(r?.[4]) && r[4].length > 0));
