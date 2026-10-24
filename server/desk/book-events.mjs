// Book events of recorded segments (fix/replay-mbo-warmup): where the books' images and rebuilds are, noted per segment by the
// recorder while it writes (its hour index), by scanHour while indexing, or by a scan for the replay book warm-up
// (book-warmup.mjs, docs/LIVE_PROTOCOL.md#replay-book-warmup).

/** Version of the book-event lists (hour index `book`, sidecars). */
export const BOOK_EVENTS_VERSION = 1;
/** Events a recorder's hour index keeps per segment (more: `bookOverflow`, and the sidecar is used instead). */
export const INDEX_BOOK_EVENTS_MAX = 10000;

/**
 * The book-event code of one recorded message (r[o] is its type): 'I' a market-by-order image entry (D op I), 'E' the end of a
 * market-by-order rebuild (DE), 'G' a feed gap (GAP), 'S' a fresh subscription (INC, HTO subscribe / reconnect), 'Q' an applied
 * market-by-price image (QI with rows or rp 0); null otherwise.
 */
export function bookEventCode(r, o = 0) {
  switch (r[o]) {
    case 'D': return r[o + 2] === 'I' ? 'I' : null;
    case 'DE': return 'E';
    case 'GAP': return 'G';
    case 'INC': return 'S';
    case 'HTO': return r[o + 2] === 'subscribe' || r[o + 2] === 'reconnect' ? 'S' : null;
    case 'QI': return r[o + 2] === 0 || (r[o + 4] || []).some(x => x?.[0] != null) || (r[o + 5] || []).some(x => x?.[0] != null) ? 'Q' : null;
    default: return null;
  }
}
/**
 * A segment's book events, in recorded order: [line, receiveUs, code]. Of the image entries only the first after the segment's
 * start or after an E / G / S event is kept (the rest of an image adds nothing to where images start).
 */
export class BookEvents {
  constructor(max = Infinity) { this.events = []; this.wantI = true; this.overflow = false; this.max = max; }
  /** r: a message (o = 0) or a record (o = 1); line: its index in the segment. */
  add(r, o, receiveUs, line) {
    const c = bookEventCode(r, o); if (!c) return;
    if (c === 'I') { if (!this.wantI) return; this.wantI = false; } else if (c !== 'Q') this.wantI = true;
    if (this.events.length >= this.max) { this.overflow = true; return; }
    this.events.push([line, receiveUs, c]);
  }
}
