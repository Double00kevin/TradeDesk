// Seek index for recorded segments: where raw-deflate decoding can restart inside a segment file, so a replay resuming
// from a checkpoint (openAt) skips the lines it has already applied without decompressing and parsing them.
//
// The recorder flushes each segment's gzip stream every 5 s with Node's default flush kind, a full flush: the deflate
// state is reset and an empty stored block (00 00 FF FF) ends the output. Decoding with inflateRaw can start right after
// any such point and reproduces the rest of the file exactly (P3a spike, Oct 16: 6,411 points in the Oct 12 hour-16
// segments of 12 instruments, every one validated). The index lists those points with the decompressed offset and the
// number of lines before each.
//
// Indexes are a disposable cache: they live under <runtime>/live-store-derived/ (never in a recording folder), are used
// only while the segment's size and modification time still match, and are only ever built for a segment explicitly
// (buildSeekIndex). The reader never builds one; without a valid index a segment is read as before.

import { readFile, writeFile, rename, unlink, mkdir, stat, open } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { Transform } from 'node:stream';
import { join, dirname, basename } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createInflateRaw, createGunzip, inflateRaw, constants } from 'node:zlib';
import { StringDecoder } from 'node:string_decoder';
import { parseRecord, segmentRecords, newReport, RECOVERY_VERSION } from './recovery.mjs';

// 2: points carry the gzip member they are in (Oct 16: recordings made before the segment format can hold several members
// in one file — a desk restart appended one — and a raw-deflate stream started inside one member stops at its end).
export const SEEK_INDEX_VERSION = 2;
const inflateRawInfo = (input) => new Promise((resolve, reject) => inflateRaw(input, { finishFlush: constants.Z_SYNC_FLUSH, info: true },
  (e, r) => (e ? reject(e) : resolve({ buffer: r.buffer, used: r.engine.bytesWritten })))); // used: compressed bytes consumed
const FLUSH_MARK = Buffer.from([0, 0, 0xff, 0xff]);
const PROBE = 64 * 1024; // compressed bytes decoded from a candidate to confirm decoding can start there
const PREFIX_READ = 4 << 20; // bytes per read of the prefix a resume hashes for the read trace (segmentFromIndex)
const RESUME_READ = 1 << 20, RESUME_CHUNK = 1 << 18; // a resume's reads and inflate output chunks after its restart point (segmentFromIndex)
const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');

/** The derived root for a recording root, or null when the root is not a desk store (<runtime>/live-store). */
export function derivedRoot(root) { return basename(root) === 'live-store' ? join(dirname(root), 'live-store-derived') : null; }
/** Where a segment's seek index lives (null when the store has no derived root). */
export function seekIndexPath(root, day, source, key, name) {
  const d = derivedRoot(root); return d ? join(d, day, source, safe(key), name + '.seek.json') : null;
}
/** Offset where the deflate data of a gzip member starting at `at` begins (RFC 1952 header), or null. */
function gzipHeaderLength(buf, at = 0) {
  if (buf.length < at + 18 || buf[at] !== 0x1f || buf[at + 1] !== 0x8b || buf[at + 2] !== 8) return null;
  const flg = buf[at + 3]; let p = at + 10;
  if (flg & 4) p += 2 + buf.readUInt16LE(p);
  if (flg & 8) { while (p < buf.length && buf[p++] !== 0); }
  if (flg & 16) { while (p < buf.length && buf[p++] !== 0); }
  if (flg & 2) p += 2;
  return p < buf.length ? p : null;
}
const lineCount = b => { let n = 0; for (let i = b.indexOf(10); i >= 0; i = b.indexOf(10, i + 1)) n++; return n; };

/**
 * Find and validate the restart points of one segment file, member by member. Each gzip member's start is a restart point.
 * Inside a member, a candidate (just after 00 00 FF FF) is accepted when the stream from the previous accepted point up to
 * it decodes cleanly within the member and ends at a line end (the recorder only ever flushes whole lines), and decoding
 * can start at the candidate itself. When the decoded stream ends before the next candidate, the member ended there: the
 * next member starts after its 8-byte trailer. Finally the decoded pieces, end to end, must hash to the same SHA-256 as the
 * whole decompressed file; otherwise no index is produced. Decoding runs on the zlib threadpool, one piece at a time.
 * Points are [compressedOffset, uncompressedOffset, linesBefore, deflateEnd, memberEnd]: decoding from the point is raw
 * deflate up to deflateEnd, then whole gzip members from memberEnd. Returns { index, reason }.
 */
export async function buildSeekIndex(file, { expectedFullSha256 = null } = {}) {
  const st = await stat(file), buf = await readFile(file);
  let p = gzipHeaderLength(buf, 0); if (p == null) return { index: null, reason: 'not a gzip segment' };
  const candidates = [];
  for (let i = buf.indexOf(FLUSH_MARK, p); i >= 0; i = buf.indexOf(FLUSH_MARK, i + 4)) candidates.push(i + 4);
  const pieces = createHash('sha256'), points = [], members = [];
  let u = 0, lines = 0, ci = 0, memberStart = 0;
  const accept = piece => { pieces.update(piece); u += piece.length; lines += lineCount(piece); };
  const pending = [[p, 0, 0]]; // points of the current member (their member end is known when it ends)
  while (true) {
    while (ci < candidates.length && candidates[ci] <= p) ci++;
    const c = ci < candidates.length ? candidates[ci] : buf.length;
    let piece, used;
    try { ({ buffer: piece, used } = await inflateRawInfo(buf.subarray(p, c))); } catch { if (c === buf.length) return { index: null, reason: 'segment does not decode to its end' }; ci++; continue; }
    if (used >= c - p && c < buf.length) { // still inside the member: is c a restart point?
      ci++;
      if (!piece.length || piece[piece.length - 1] !== 10) continue;
      try { const probe = await inflateRawInfo(buf.subarray(c, Math.min(buf.length, c + PROBE))); if (!probe.buffer.length) continue; } catch { continue; }
      accept(piece); pending.push([c, u, lines]); p = c;
      continue;
    }
    // The member ended inside [p, c): the rest of it is this piece; its trailer (8 bytes) follows.
    accept(piece);
    const deflateEnd = p + used, memberEnd = deflateEnd + 8;
    for (const x of pending.splice(0)) points.push([x[0], x[1], x[2], deflateEnd, memberEnd]);
    members.push([memberStart, memberEnd]);
    if (memberEnd >= buf.length) break;
    const next = gzipHeaderLength(buf, memberEnd);
    if (next == null) return { index: null, reason: 'data after a gzip member is not another member' };
    memberStart = memberEnd; p = next; pending.push([p, u, lines]);
  }
  const piecesSha = pieces.digest('hex');
  const fullSha = expectedFullSha256 ?? await fullDecompressedSha(buf);
  if (piecesSha !== fullSha) return { index: null, reason: 'restart points do not reproduce the segment' };
  return { index: { version: SEEK_INDEX_VERSION, source: { name: basename(file), bytes: st.size, mtimeMs: st.mtimeMs, sha256: await sha256Chunked(buf) },
    members, uncompressedBytes: u, lines, points }, reason: null };
}
/** SHA-256 of a large buffer in 8 MB slices, yielding between them (a whole segment at once held the desk's event loop over 100 ms). */
async function sha256Chunked(buf) {
  const h = createHash('sha256');
  for (let i = 0; i < buf.length; i += 8 << 20) { h.update(buf.subarray(i, i + (8 << 20))); await new Promise(r => setImmediate(r)); }
  return h.digest('hex');
}
async function fullDecompressedSha(buf) {
  const h = createHash('sha256'), g = createGunzip({ finishFlush: constants.Z_SYNC_FLUSH });
  const done = new Promise((resolve, reject) => { g.on('data', c => h.update(c)); g.on('end', resolve); g.on('error', reject); });
  g.end(buf); await done.catch(() => null); return h.digest('hex');
}
/** Build and save the index of one recorded segment (atomic write). Returns { written, reason, points }. */
export async function writeSeekIndex(root, day, source, key, name, file = join(root, day, source, safe(key), name)) {
  const path = seekIndexPath(root, day, source, key, name); if (!path) return { written: false, reason: 'no derived root' };
  const { index, reason } = await buildSeekIndex(file);
  if (!index) return { written: false, reason };
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify(index)); await rename(temp, path); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
  return { written: true, reason: null, points: index.points.length };
}
/** The saved index of a segment while it still describes the file (size, mtime, and the line count the recorder's own index has). */
export async function readSeekIndex(root, day, source, key, name, file, expectedLines) {
  const path = seekIndexPath(root, day, source, key, name); if (!path) return null;
  try {
    const [ix, st] = await Promise.all([readFile(path, 'utf8').then(JSON.parse), stat(file)]);
    if (ix.version !== SEEK_INDEX_VERSION || ix.source?.bytes !== st.size || ix.source?.mtimeMs !== st.mtimeMs || ix.lines !== expectedLines || !Array.isArray(ix.points) || !ix.points.length) return null;
    return ix;
  } catch { return null; }
}
/** The last restart point at or before line `skip` ([compressedOffset, uncompressedOffset, linesBefore, deflateEnd, memberEnd]). */
export function pointFor(index, skip) {
  let lo = 0, hi = index.points.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (index.points[mid][2] <= skip) lo = mid; else hi = mid - 1; }
  return index.points[lo];
}
/**
 * Lines of one segment after its first `skip` lines, in batches, decoding from the restart point at or before the skip:
 * raw deflate to the end of that point's gzip member, then any later members whole. The lines between the point and the
 * skip are dropped unparsed. `tap` (a ReadTrace segment) receives every byte of the file from its start, in order — the
 * bytes before the point are read and hashed, not decoded — so a checkpoint's read identity is the same as after a full read.
 */
export async function* segmentFromIndex(file, index, skip, batch = 4096, tap = null) {
  const [at, , linesBefore, deflateEnd, memberEnd] = pointFor(index, skip);
  let drop = skip - linesBefore;
  // (in 4 MiB reads: the default 64 KiB made a resume deep into a large segment hundreds of dependent reads, each waiting an
  // event-loop iteration — slow while the desk is busy, as at a start; perf/reopen-desk. The same bytes, in order.)
  if (tap && at > 0) for await (const c of createReadStream(file, { start: 0, end: at - 1, highWaterMark: PREFIX_READ })) tap.data(c);
  const decoder = new StringDecoder('utf8'); let rest = '', out = [];
  const parse = text => { if (!text) return; const r = parseRecord(text); if (r) out.push(r); }; // not a record: skipped, as readSegmentBatches does (recovery.mjs)
  const take = chunk => {
    const parts = (rest + decoder.write(chunk)).split('\n'); rest = parts.pop();
    let k = 0; if (drop > 0) { k = Math.min(drop, parts.length); drop -= k; }
    for (; k < parts.length; k++) parse(parts[k]);
  };
  const size = index.source.bytes;
  // 1. raw deflate from the point to the end of its member (the 8-byte trailer is read for the trace, not decoded)
  let fed = 0;
  const limit = new Transform({ transform(c, _e, done) { tap?.data(c); const n = Math.max(0, Math.min(c.length, deflateEnd - at - fed)); fed += c.length; done(null, n ? c.subarray(0, n) : undefined); } });
  // (1 MiB reads and 256 KiB inflate output chunks: with the defaults, 64 KiB / 16 KiB, a resume's first batch — the lines
  // from the restart point to the position, then a batch — was ~100 dependent steps, each an event-loop iteration, which
  // the desk's first minutes after a start made seconds; perf/reopen-desk2. The same bytes and lines.)
  const first = createReadStream(file, { start: at, end: memberEnd - 1, highWaterMark: RESUME_READ }), inflate = createInflateRaw({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: RESUME_CHUNK });
  first.on('error', e => inflate.destroy(e)); limit.on('error', e => inflate.destroy(e));
  first.pipe(limit).pipe(inflate);
  inflate.on('close', () => first.destroy()); // a reader that stops early still closes the file (Windows keeps open files locked)
  for await (const chunk of inflate) { take(chunk); if (out.length >= batch) { yield out; out = []; } }
  // 2. any later members, whole
  if (memberEnd < size) {
    const second = createReadStream(file, { start: memberEnd, highWaterMark: RESUME_READ }), gunzip = createGunzip({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: RESUME_CHUNK });
    second.on('error', e => gunzip.destroy(e));
    if (tap) second.on('data', c => tap.data(c));
    second.pipe(gunzip);
    gunzip.on('close', () => second.destroy());
    for await (const chunk of gunzip) { take(chunk); if (out.length >= batch) { yield out; out = []; } }
  }
  tap?.end();
  if (drop <= 0) parse(rest + decoder.end());
  if (out.length) yield out;
}

// ---- piece seek index: damaged segments (F15.06 hub2; docs/LIVE_PROTOCOL.md#recording-recovery) ---------------------------
// A segment the hour index calls damaged is read piece by piece (recovery.mjs). Its restart points are the reader's own
// states after a whole piece or member (no partial line pending), recorded during one full read from the start: starting
// the same reader in such a state gives exactly the records a read from the start gives after that point (the reader's
// next steps depend only on that state and the file's bytes). Built only from a full read, and checked once by reading
// again from the first point in the second half of the file: the records from there must hash the same; else no index.
export const PIECE_INDEX_VERSION = 1;
/** Where a damaged segment's piece index lives (beside its seek index; null when the store has no derived root). */
export function pieceIndexPath(root, day, source, key, name) {
  const d = derivedRoot(root); return d ? join(d, day, source, safe(key), name + '.pieces.json') : null;
}
const recordHash = () => { const h = createHash('sha256'); return { add: rs => { for (const r of rs) h.update(JSON.stringify(r) + '\n'); }, hex: () => h.digest('hex') }; };
const pointStart = x => ({ lines: x[0], state: { pos: x[1], p: x[2], memberStart: x[3], limit: x[4], crc: x[5], length: x[6], whole: x[7] === 1 } });
/**
 * Restart points of a segment read piece by piece: { index, reason }. index.points: [lines, pos, p, memberStart, limit,
 * crc, length, whole(0/1)] — `lines` records come before the point. `expectedLines`: the hour index's record count.
 */
export async function buildPieceIndex(file, { expectedLines = null } = {}) {
  const st = await stat(file), points = [];
  let lines = 0, check = null, checkHash = null;
  const fh = await open(file, 'r');
  try {
    const onPoint = ({ lines: n, state: s }) => {
      points.push([n, s.pos, s.p, s.memberStart, s.limit, s.crc, s.length, s.whole ? 1 : 0]);
      if (!check && (s.p ?? s.pos) >= st.size / 2) { check = points[points.length - 1]; checkHash = recordHash(); }
    };
    for await (const b of segmentRecords(fh, { onPoint })) {
      lines += b.length;
      if (checkHash) { const k = lines - b.length; if (lines > check[0]) checkHash.add(k >= check[0] ? b : b.slice(check[0] - k)); }
    }
  } finally { await fh.close().catch(() => {}); }
  if (expectedLines != null && lines !== expectedLines) return { index: null, reason: 'record count differs from the hour index' };
  if (!points.length) return { index: null, reason: 'no restart point' };
  if (check) {
    const again = recordHash(), fh2 = await open(file, 'r');
    try { for await (const b of segmentRecords(fh2, { start: pointStart(check) })) again.add(b); } finally { await fh2.close().catch(() => {}); }
    if (again.hex() !== checkHash.hex()) return { index: null, reason: 'a restart point does not reproduce the records after it' };
  }
  return { index: { version: PIECE_INDEX_VERSION, kind: 'pieces', recovery: RECOVERY_VERSION, source: { name: basename(file), bytes: st.size, mtimeMs: st.mtimeMs }, lines, points }, reason: null };
}
/** Build and save the piece index of one damaged segment (atomic write). Returns { written, reason, points }. */
export async function writePieceIndex(root, day, source, key, name, file = join(root, day, source, safe(key), name), expectedLines = null) {
  const path = pieceIndexPath(root, day, source, key, name); if (!path) return { written: false, reason: 'no derived root' };
  const { index, reason } = await buildPieceIndex(file, { expectedLines });
  if (!index) return { written: false, reason };
  await mkdir(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify(index)); await rename(temp, path); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
  return { written: true, reason: null, points: index.points.length };
}
/** The saved piece index while it still describes the file (size, mtime, recovery rules, the hour index's record count). */
export async function readPieceIndex(root, day, source, key, name, file, expectedLines) {
  const path = pieceIndexPath(root, day, source, key, name); if (!path) return null;
  try {
    const [ix, st] = await Promise.all([readFile(path, 'utf8').then(JSON.parse), stat(file)]);
    if (ix.version !== PIECE_INDEX_VERSION || ix.kind !== 'pieces' || ix.recovery !== RECOVERY_VERSION || ix.source?.bytes !== st.size || ix.source?.mtimeMs !== st.mtimeMs || ix.lines !== expectedLines || !Array.isArray(ix.points) || !ix.points.length) return null;
    return ix;
  } catch { return null; }
}
/**
 * Records of a damaged segment after its first `skip`, in batches, starting the piece reader at the last restart point
 * at or before the skip (none: from the start); the records between the point and the skip are dropped. `tap` receives
 * every byte of the file from its start (the piece reader hashes them all first, as a read from the start does).
 * `stats` (optional) gets { fromLines }: the records before the point used (not decoded).
 */
export async function* segmentFromPieces(file, index, skip, batch = 4096, tap = null, stats = null) {
  let best = null; for (const x of index.points) { if (x[0] <= skip) best = x; else break; }
  const start = best ? pointStart(best) : null;
  if (stats) stats.fromLines = start ? start.lines : 0;
  let drop = skip - (start ? start.lines : 0);
  const fh = await open(file, 'r');
  try {
    for await (const b of segmentRecords(fh, { batch, tap, report: newReport(), start })) {
      if (drop >= b.length) { drop -= b.length; continue; }
      const kept = drop > 0 ? b.slice(drop) : b; drop = 0;
      yield kept;
    }
  } finally { await fh.close().catch(() => {}); }
}
