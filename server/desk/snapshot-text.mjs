// A market snapshot's message, built in pieces (October 21 startup stall follow-up): after a full-day back-fill a
// snapshot carries the whole tape (1.4 M rows ≈ 18 MB of JSON for a busy MNQ day; 2.4 M ≈ 31 MB), and building and
// sending it in one piece held the hub's event loop for 0.3–0.6 s per market and watching window. The bytes are exactly
// those of JSON.stringify(message) in UTF-8: everything but the tape and the heat column lists is serialized at once, at
// the moment of capture; the tape is encoded in pieces (Tape.encode's delta coding) and the heat lists — finished
// columns, never changed once sampled — a slice at a time, each piece already UTF-8 (sent with WsConnection.sendParts,
// without joining one large string).
//
// The tape is read where it is, not copied: rows below the captured length change only through Tape.amend (a trade
// correction, which always advances market.correctionSeq); appends write beyond it, and a history insert replaces the
// arrays (the captured ones stay as they were). A build that sees correctionSeq move restarts from a fresh capture.

import { randomUUID } from 'node:crypto';

export const SNAPSHOT_PIECES_FROM = 100000; // tape rows + heat columns at or above which a snapshot is built in pieces
const ROWS = 32768, COLUMNS = 2000;
const marker = name => 'td-snapshot-' + name + '-' + randomUUID();

/** Whether `market`'s snapshot is large enough to build in pieces. */
export function largeSnapshot(market) {
  return market.tape.length + market.fine.columns.length + market.coarse.columns.length >= SNAPSHOT_PIECES_FROM;
}

/**
 * Capture `market`'s snapshot message now (`message(parts)` builds it, e.g. DeskService.snapshotMessage) and return a
 * generator that yields between pieces and returns { parts: Buffer[] (the message's UTF-8 bytes, in order), seq }, or
 * null when a trade correction changed captured rows meanwhile (capture again).
 */
export function captureSnapshot(market, message) {
  const tape = market.tape, n = tape.length, seq = market.correctionSeq;
  const cols = { time: tape.time, tick: tape.tick, size: tape.size, side: tape.side, flags: tape.flags };
  const fine = market.fine.since(0), coarse = market.coarse.since(0); // new arrays of finished (unchanging) columns
  const names = { tape: marker('tape'), fine: marker('fine'), coarse: marker('coarse') };
  const head = JSON.stringify(message({ tape: names.tape, fine: names.fine, coarse: names.coarse }));
  const changed = () => market.correctionSeq !== seq;
  return (function* build() {
    const pieces = {};
    pieces.tape = yield* tapePieces(cols, n, changed);
    if (!pieces.tape) return null;
    pieces.fine = yield* columnPieces(fine); pieces.coarse = yield* columnPieces(coarse);
    if (changed()) return null;
    // The head with each marker (a JSON string) replaced by its pieces, in the order the markers appear.
    const at = Object.entries(names).map(([k, name]) => { const quoted = JSON.stringify(name), i = head.indexOf(quoted); if (i < 0) throw Error('snapshot marker missing: ' + k); return [i, quoted.length, k]; }).sort((a, b) => a[0] - b[0]);
    const parts = []; let from = 0;
    for (const [i, length, k] of at) { parts.push(Buffer.from(head.slice(from, i), 'utf8'), ...pieces[k]); from = i + length; }
    parts.push(Buffer.from(head.slice(from), 'utf8'));
    return { parts };
  })();
}
/** Tape.encode(0, n) as JSON, in UTF-8 pieces; null when `changed()` turns true. */
function* tapePieces(c, n, changed) {
  const lists = { times: [], ticks: [], sizes: [], sides: [], flags: [] };
  let prevTime = 0, prevTick = 0;
  for (let from = 0; from < n; from += ROWS) {
    const to = Math.min(n, from + ROWS), m = to - from, times = new Array(m), ticks = new Array(m);
    for (let k = 0; k < m; k++) { const i = from + k; times[k] = num(c.time[i] - prevTime); prevTime = c.time[i]; ticks[k] = num(c.tick[i] - prevTick); prevTick = c.tick[i]; }
    const sep = from ? ',' : '';
    lists.times.push(Buffer.from(sep + times.join(','))); lists.ticks.push(Buffer.from(sep + ticks.join(',')));
    lists.sizes.push(Buffer.from(sep + c.size.subarray(from, to).join(','))); lists.sides.push(Buffer.from(sep + c.side.subarray(from, to).join(','))); lists.flags.push(Buffer.from(sep + c.flags.subarray(from, to).join(',')));
    yield 'snapshot';
    if (changed()) return null;
  }
  const b = text => Buffer.from(text);
  return [b('{"n":' + n + ',"times":['), ...lists.times, b('],"ticks":['), ...lists.ticks, b('],"sizes":['), ...lists.sizes, b('],"sides":['), ...lists.sides, b('],"flags":['), ...lists.flags, b(']}')];
}
/** A JSON array of heat columns, in UTF-8 pieces. */
function* columnPieces(cols) {
  const out = [Buffer.from('[')];
  for (let i = 0; i < cols.length; i += COLUMNS) { out.push(Buffer.from((i ? ',' : '') + JSON.stringify(cols.slice(i, i + COLUMNS)).slice(1, -1), 'utf8')); yield 'snapshot'; }
  out.push(Buffer.from(']'));
  return out;
}
/** A number as JSON writes it (non-finite → null). */
const num = x => (Number.isFinite(x) ? String(x) : 'null');
