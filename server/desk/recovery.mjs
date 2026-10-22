// Reading recorded segment files, including ones a crash or power loss cut off or damaged (F15.06, step 7c).
// Rules: docs/LIVE_PROTOCOL.md#recording-recovery (report: docs/handoff/2026-10-22-replay-durability-step7c.md).
//
// - A record is one recorded line that parses as [receiveUs (finite number), "TYPE", ...]. Anything else (the torn
//   last line of a cut-off file, text a damaged block decoded into) is not a record: it is dropped and COUNTED, never
//   passed to a replay.
// - An intact segment (one gunzip stream decodes every byte of it without error) is read exactly as before.
// - Any other segment is read piece by piece: the recorder full-flushes each segment every 5 s (seek-index.mjs), so
//   decoding can restart after every flush mark (00 00 FF FF) with no reference to earlier data. Each piece is
//   decoded on its own, from its own start: a damaged region can then never copy earlier records into the output
//   (one gunzip stream over a damaged file does: on a crash-cut member followed by an appended one, a stream decoded
//   duplicated earlier trades before it failed; tests/desk-recording-recovery.test.mjs).
//   - A file cut off at its end (crash, power loss) is read up to its last complete record; the torn record after it
//     is dropped and counted (`torn`). A run of zero bytes (what a power loss can leave) ends the data before it.
//   - Damage inside the file: the records of the damaged piece decodable before the damage are kept, and reading
//     resumes at the next restart point (a later gzip member, or a flush mark whose decoded start is whole records).
//     The bytes not read are reported (`holes`, `unreadBytes`); what they held is unknown.
// - The original file is only ever read. Every figure is reported (hour index, replay coverage, server.log, status).
// - Deterministic: the same bytes always give the same records (record counts are what a replay's resume skips by).

import { createGunzip, inflateRaw, constants, crc32 } from 'node:zlib';
import { StringDecoder } from 'node:string_decoder';

/** Version of the recovery rules: the hour index of a damaged segment is used only when written by this version. */
export const RECOVERY_VERSION = 1;
const SLICE = 65536; // bytes per read
// An intact segment is read and decompressed in larger pieces (perf/replay-seek-budgets: zlib's 16 KiB output chunks meant a
// threadpool round trip per 16 KiB of text — the reader waited on them for a tenth of a full-day replay). Same bytes, same records.
const INTACT_SLICE = 1 << 20, INTACT_CHUNK = 1 << 18;
const PROBE = 64 * 1024; // compressed bytes decoded to confirm a restart point
const MAX_PIECE = 16 << 20; // a piece longer than this (compressed) is damage, not a 5 s flush interval
const MAX_TRIES = 256; // restart candidates tried per search
const ZERO_RUN = Buffer.alloc(32); // 32 zero bytes: never produced by the recorder's deflate of text; a power-loss fill
const FLUSH_MARK = Buffer.from([0, 0, 0xff, 0xff]);

/** True for a recorded record: [receiveUs, "TYPE", ...]. */
export const isRecord = v => Array.isArray(v) && typeof v[0] === 'number' && Number.isFinite(v[0]) && typeof v[1] === 'string';
/** A recorded line → its record, or null when it is not one. */
export function parseRecord(text) { try { const v = JSON.parse(text); return isRecord(v) ? v : null; } catch { return null; } }

/** Offset where the deflate data of a gzip member starting at `at` begins (RFC 1952 header), or null. */
export function gzipDataStart(buf, at = 0) {
  if (buf.length < at + 10 || buf[at] !== 0x1f || buf[at + 1] !== 0x8b || buf[at + 2] !== 8 || (buf[at + 3] & 0xe0)) return null;
  const flg = buf[at + 3]; let p = at + 10;
  if (flg & 4) { if (p + 2 > buf.length) return null; p += 2 + buf.readUInt16LE(p); }
  if (flg & 8) { while (p < buf.length && buf[p++] !== 0); }
  if (flg & 16) { while (p < buf.length && buf[p++] !== 0); }
  if (flg & 2) p += 2;
  return p <= buf.length ? p : null; // (equal: a header with no data after it yet)
}
/** Raw-inflate a buffer as far as it goes: { out, used } (used: compressed bytes consumed), or null on a data error. */
const inflateAll = input => new Promise(resolve => inflateRaw(input, { finishFlush: constants.Z_SYNC_FLUSH, info: true },
  (e, r) => resolve(e ? null : { out: r.buffer, used: r.engine.bytesWritten })));

async function readAt(fh, position, length) {
  const buf = Buffer.alloc(Math.max(0, length)); let got = 0;
  while (got < buf.length) { const { bytesRead } = await fh.read(buf, got, buf.length - got, position + got); if (!bytesRead) break; got += bytesRead; }
  return buf.subarray(0, got);
}
/**
 * Does raw decoding from `data` give whole records from its first byte? Decided on the first of 1, 4, 16, 64 KiB of input
 * that decodes to at least one whole line, so damage further on does not hide a good restart point (the input is cut
 * there: decoding stops without error).
 */
async function startsWithRecords(fh, data, end) {
  const input = await readAt(fh, data, Math.min(PROBE, end - data));
  for (let n = 1024; ; n <<= 2) {
    const r = await inflateAll(input.subarray(0, Math.min(n, input.length)));
    if (!r) return false;
    const text = r.out.toString('utf8'), last = text.lastIndexOf('\n');
    if (last < 0) { if (n >= input.length) return false; continue; }
    return text.slice(0, last).split('\n').every(l => parseRecord(l) != null);
  }
  return false;
}
/** Start of the first run of ZERO_RUN zero bytes in [from, to), or -1. */
async function zeroRunIn(fh, from, to) {
  for (let base = from; base < to; base += SLICE) {
    const buf = await readAt(fh, base, Math.min(SLICE + ZERO_RUN.length, to - base)), i = buf.indexOf(ZERO_RUN);
    if (i >= 0 && base + i < to) return base + i;
  }
  return -1;
}
/** Flush-mark ends (restart points inside a member) in (from, to], ascending, at most `max`. */
async function flushPoints(fh, from, to, max) {
  const out = [];
  for (let base = from; base < to && out.length < max; base += SLICE) {
    const buf = await readAt(fh, base, Math.min(SLICE + 3, to - base));
    for (let i = buf.indexOf(FLUSH_MARK); i >= 0 && i < SLICE && out.length < max; i = buf.indexOf(FLUSH_MARK, i + 1)) { const c = base + i + 4; if (c > from && c <= to) out.push(c); }
  }
  return out;
}
/**
 * The first restart point at or after `from`: { at, data, kind: 'member' | 'flush' } (`data`: where raw deflate starts),
 * confirmed by decoding whole records from it; null when there is none.
 */
async function nextRestart(fh, size, from) {
  const WINDOW = 1 << 20; let tried = 0;
  for (let base = from; base < size; base += WINDOW) {
    const buf = await readAt(fh, base, Math.min(WINDOW + 4096, size - base)), found = [];
    for (let i = buf.indexOf(0x1f); i >= 0 && i < WINDOW; i = buf.indexOf(0x1f, i + 1)) if (buf[i + 1] === 0x8b && buf[i + 2] === 8) found.push([base + i, 'member']);
    for (let i = buf.indexOf(FLUSH_MARK); i >= 0 && i < WINDOW; i = buf.indexOf(FLUSH_MARK, i + 1)) found.push([base + i + 4, 'flush']);
    found.sort((a, b) => a[0] - b[0]);
    for (const [at, kind] of found) {
      if (at < from || at >= size) continue;
      if (++tried > MAX_TRIES) return null;
      let data = at;
      if (kind === 'member') { const d = gzipDataStart(buf, at - base); if (d == null) continue; data = base + d; }
      if (await startsWithRecords(fh, data, size)) return { at, data, kind };
    }
  }
  return null;
}
/**
 * The next piece from `p` (raw deflate restart point) up to `end`: { kind, out, next }
 * - 'piece': a whole flush interval (ends at a line end, and decoding can restart at `next`);
 * - 'member': the member ended inside; `next` is after its 8-byte trailer;
 * - 'tail': the data ran out (cut off): `out` is everything decodable;
 * - 'bad': no clean piece starts here.
 */
async function nextPiece(fh, p, end) {
  const points = await flushPoints(fh, p, Math.min(end, p + MAX_PIECE), MAX_TRIES);
  for (const c of [...points, end]) {
    if (c - p > MAX_PIECE) break;
    const r = await inflateAll(await readAt(fh, p, c - p));
    if (!r) { if (c < end) continue; break; }
    if (r.used < c - p) return { kind: 'member', out: r.out, next: p + r.used + 8 };
    if (c >= end) return { kind: 'tail', out: r.out, next: end };
    if (r.out.length && r.out[r.out.length - 1] === 10 && await startsWithRecords(fh, c, end)) return { kind: 'piece', out: r.out, next: c };
  }
  return { kind: 'bad', out: null, next: p };
}

const CUT = Symbol('cut');
/**
 * Decoded text of a segment that is not intact, piece by piece (see the rules above), with CUT where the text does
 * not continue (a torn record before it is dropped). Fills report.truncated / holes / unreadBytes / zeroBytes.
 *
 * Restart points (piece seek index, F15.06 hub2; docs/LIVE_PROTOCOL.md#recording-recovery): everything this reader does
 * after a piece is a function of its state (pos, p, memberStart, limit, crc, length, whole) and the file's bytes. `mark`
 * receives that state after each whole piece or member was taken; `start` (such a state) begins the reading there, and
 * the text from it is exactly the text a read from the file's start gives after that point.
 */
async function* recoverText(fh, size, report, start = null, mark = null) {
  let pos = 0, p = null; // pos: where a gzip member is expected; p: raw restart point inside a member
  let memberStart = 0, limit = size, crc = 0, length = 0, whole = false; // the member being read: is it read whole (CRC check)?
  if (start) ({ pos, p, memberStart, limit, crc, length, whole } = start);
  const state = () => ({ pos, p, memberStart, limit, crc, length, whole });
  const hole = async from => { // [from, …) is not read: resume at the next restart point
    const next = await nextRestart(fh, size, from), to = next ? next.at : size;
    const zero = await zeroRunIn(fh, from, to);
    if (zero >= 0) { const buf = await readAt(fh, zero, to - zero); let z = 0; while (z < buf.length && buf[z] === 0) z++; report.zeroBytes += z; }
    report.holes.push({ fromByte: from, toByte: to, resumedAt: next ? next.kind : null }); report.unreadBytes += to - from;
    return next;
  };
  const resume = async next => { // continue at a restart point found by hole()
    if (next.kind === 'member') { p = null; pos = next.at; return; }
    p = next.data; whole = false; limit = await nextMember(fh, size, p);
  };
  const emit = out => { if (whole) { crc = crc32(out, crc); length += out.length; } return out; };
  // A piece is a whole flush interval of whole records. One holding any line that is not a record was decoded from
  // damaged bytes: all of it is dropped (damaged deflate data can decode into copies of earlier records), and counted.
  const sound = (out, from, to) => {
    const text = out.toString('utf8'), lines = text.split('\n'); lines.pop(); // the last (partial) line is judged by the reader
    let records = 0, bad = 0; for (const l of lines) { if (!l) continue; if (parseRecord(l)) records++; else bad++; }
    if (!bad) return true;
    report.dropped.push({ fromByte: from, toByte: to, records, lines: records + bad }); report.droppedRecords += records; report.unparsable += bad; return false;
  };
  while (true) {
    if (p == null) {
      if (pos >= size) return;
      const head = await readAt(fh, pos, 4096), d = gzipDataStart(head, 0);
      if (d == null && size - pos < 10 && head.every((b, i) => b === [0x1f, 0x8b, 8][i] || i >= 3)) { report.truncated = true; return; } // cut off inside a member header
      if (d != null) { p = pos + d; memberStart = pos; crc = 0; length = 0; whole = true; limit = await nextMember(fh, size, p); continue; }
      yield CUT;
      const next = await hole(pos); if (!next) return;
      await resume(next); continue;
    }
    // A run of zero bytes (a power-loss fill) or the start of a later member (a crash-cut member followed by the next
    // run's, recordings before the segment format) ends this member's data: its pieces are decoded up to there.
    const zero = await zeroRunIn(fh, p, Math.min(limit, p + MAX_PIECE)), end = zero >= 0 ? zero : limit;
    const piece = await nextPiece(fh, p, end);
    if (piece.kind === 'piece') { if (sound(piece.out, p, piece.next)) yield emit(piece.out); else { emit(piece.out); yield CUT; } p = piece.next; mark?.(state()); continue; }
    if (piece.kind === 'member') {
      if (sound(piece.out, p, piece.next)) yield emit(piece.out); else { emit(piece.out); yield CUT; }
      p = null; pos = piece.next;
      if (pos > size) report.truncated = true; // the trailer itself cut off
      else if (whole) { const t = await readAt(fh, pos - 8, 8); if (t.readUInt32LE(0) !== crc >>> 0 || t.readUInt32LE(4) !== length >>> 0) report.altered.push({ fromByte: memberStart, toByte: pos }); }
      if (pos <= size) mark?.(state());
      continue;
    }
    if (piece.kind === 'tail') {
      if (sound(piece.out, p, end)) yield piece.out;
      if (end === size) { report.truncated = true; return; } // cut off at the end
      yield CUT;
      if (end === limit) { report.cuts.push({ atByte: end }); p = null; pos = limit; continue; } // cut off; the next member follows
      const next = await hole(end); if (!next) return; // a zero run
      await resume(next); continue;
    }
    // Damage inside this piece: keep what decodes cleanly before the next restart point (input cut there), then resume.
    let from = p;
    const next = await nextRestart(fh, size, p + 1), bound = Math.min(next ? next.at : size, end, p + MAX_PIECE);
    const r = await inflateAll(await readAt(fh, p, bound - p));
    if (r) { if (sound(r.out, p, p + r.used)) yield r.out; from = p + r.used; }
    yield CUT;
    const after = await hole(from); if (!after) return;
    await resume(after);
  }
}
/** Start of the next gzip member after `from` (confirmed by decoding whole records from it), or `size`. */
async function nextMember(fh, size, from) {
  const WINDOW = 1 << 20; let tried = 0;
  for (let base = from; base < size; base += WINDOW) {
    const buf = await readAt(fh, base, Math.min(WINDOW + 4096, size - base));
    for (let i = buf.indexOf(0x1f); i >= 0 && i < WINDOW; i = buf.indexOf(0x1f, i + 1)) {
      if (buf[i + 1] !== 0x8b || buf[i + 2] !== 8 || base + i <= from) continue;
      const d = gzipDataStart(buf, i); if (d == null) continue;
      if (++tried > MAX_TRIES) return size;
      if (await startsWithRecords(fh, base + d, size)) return base + i;
    }
  }
  return size;
}

/** A fresh read report (see segmentRecords). */
export function newReport() { return { truncated: false, cuts: [], altered: [], dropped: [], droppedRecords: 0, holes: [], unreadBytes: 0, zeroBytes: 0, unparsable: 0, torn: 0, recoveredLines: 0, damaged: false, bytes: 0, recovered: false, cutTimes: [] }; }

/**
 * Records of one segment file (an open FileHandle) in batches of up to `batch`.
 * Piece seek index (read piece by piece only): `onPoint({ lines, state })` is called at each restart point — after a
 * whole piece or member, with no partial line or character pending — where `lines` records came before it; `start`
 * (one such point) reads from there: the records are exactly those a read from the start gives after its first
 * `start.lines` (the report then covers only what was read from the point).
 * `intact`: true → one gunzip stream (the file is known to decode cleanly: its hour index says so); should it not, the
 * read stops at the failure and report.damaged is set (the index is out of date). false → piece by piece (recoverText).
 * `report` (newReport()) is final when the iterator ends:
 * - damaged: not a clean gzip file to its end; truncated: cut off at its end; holes / unreadBytes / zeroBytes: not read;
 * - unparsable: lines dropped (not records), of which torn: partial records at a cut or at the end of a cut-off file;
 * - recoveredLines: records after the first region not read.
 * `tap` ({ data(chunk), end() }) receives every byte of the file from its start, once, in order; end() when the whole
 * file was taken into account (not when the reader stopped early).
 */
export async function* segmentRecords(fh, { batch = 4096, tap = null, report = newReport(), intact = false, start = null, onPoint = null, skip = 0 } = {}) {
  const size = (await fh.stat()).size; report.bytes = size;
  let decoder = new StringDecoder('utf8'), rest = '', out = [], resumed = false, lastUs = null, open = null;
  let count = start ? start.lines : 0, clean = true; // records so far; clean: no partial character pending in the decoder
  const keep = r => { out.push(r); count++; if (resumed) report.recoveredLines++; if (open) { open.afterUs = r[0]; open = null; } lastUs = r[0]; };
  const take = text => { if (!text) return; const r = parseRecord(text); if (r) keep(r); else report.unparsable++; };
  const tear = () => { const tail = rest + decoder.end(); rest = ''; decoder = new StringDecoder('utf8'); clean = true; if (tail) { const r = parseRecord(tail); if (r) keep(r); else { report.unparsable++; report.torn++; } } };
  const lines = text => { const parts = (rest + decoder.write(text)).split('\n'); rest = parts.pop(); for (const x of parts) take(x); };
  if (intact) {
    const z = createGunzip({ chunkSize: INTACT_CHUNK }); let readError = null, tapped = 0;
    const feed = (async () => {
      for (let p = 0; p < size; p += INTACT_SLICE) {
        const chunk = await readAt(fh, p, Math.min(INTACT_SLICE, size - p)); if (tap) { tap.data(chunk); tapped += chunk.length; }
        if (z.destroyed) return; // failed meanwhile (a write after that would wait for a drain that never comes)
        if (!z.write(chunk)) await new Promise(r => { const done = () => { z.off('drain', done); z.off('close', done); r(); }; z.on('drain', done); z.on('close', done); });
        if (z.destroyed) return;
      }
      z.end();
    })().catch(e => { readError = e; z.destroy(e); });
    // skip (intact segments whose every line is a record — the caller knows from the hour index): the first `skip` lines are
    // counted in the decoded bytes and dropped without being decoded to text or parsed (a resume inside a segment).
    let failed = false, skipLeft = skip > 0 ? skip : 0;
    try {
      for await (const c of z) {
        let chunk = c;
        if (skipLeft > 0) {
          let p = -1;
          while (skipLeft > 0) { const q = chunk.indexOf(10, p + 1); if (q < 0) break; p = q; skipLeft--; }
          if (skipLeft > 0) continue; // all of it belongs to lines being skipped
          report.skipped = skip; report.skipDone?.(skip); // before any record is passed on
          chunk = chunk.subarray(p + 1);
        }
        lines(chunk); if (out.length >= batch) { yield out; out = []; }
      }
    }
    catch (e) { await feed; if (readError) throw readError; failed = true; void e; } // a read error is not damage
    await feed; if (readError) throw readError;
    if (failed || z.bytesWritten < size || !size) { report.damaged = true; report.truncated = failed || !size; tear(); }
    else take(rest + decoder.end());
    if (tap && tapped >= size) tap.end();
    if (skipLeft > 0) { report.skipped = skip - skipLeft; report.skipDone?.(skip - skipLeft); } // the segment ended first
    if (out.length) yield out;
    return;
  }
  report.recovered = true;
  if (tap) { for (let p = 0; p < size; p += SLICE) tap.data(await readAt(fh, p, Math.min(SLICE, size - p))); tap.end(); } // what the records below depend on
  if (!size) report.truncated = true; // created and never written: cut off before its first flush
  const mark = onPoint && (state => { if (clean && rest === '') onPoint({ lines: count, state }); });
  for await (const piece of recoverText(fh, size, report, start?.state ?? null, mark || null)) {
    if (piece === CUT) { tear(); resumed = true; if (!open && report.cutTimes.length < 50) report.cutTimes.push(open = { beforeUs: lastUs, afterUs: null }); continue; }
    if (piece.length) clean = piece[piece.length - 1] === 10;
    lines(piece);
    if (out.length >= batch) { yield out; out = []; }
  }
  report.damaged = true; // read piece by piece: not a clean gzip file (see segmentRecords' callers)
  if (report.truncated || report.holes.length || report.cuts.length) tear(); else take(rest + decoder.end());
  if (out.length) yield out;
}

/** The recovery figures an hour index keeps for a segment read piece by piece. */
export function recoveryFigures(report) {
  return { recovery: RECOVERY_VERSION, truncated: report.truncated, cuts: report.cuts.slice(0, 50), altered: report.altered.slice(0, 50), dropped: report.dropped.slice(0, 50), droppedRecords: report.droppedRecords, torn: report.torn, unreadBytes: report.unreadBytes, zeroBytes: report.zeroBytes, holes: report.holes.slice(0, 50), recoveredLines: report.recoveredLines,
    // Receive times around each place reading did not continue: the last record before it and the first after it (null: none).
    cutTimes: report.cutTimes.filter(c => c.afterUs != null), endCut: report.truncated || report.holes.some(h => h.resumedAt == null) };
}
