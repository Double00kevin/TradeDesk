// Replay book warm-up (fix/replay-mbo-warmup; TradeDesk's own rule, docs/LIVE_PROTOCOL.md#replay-book-warmup).
//
// A replay range that starts mid-session (the Replay panel's whole UTC day starts at 00:00, 19:00 CT) used to start its books
// empty: the first market-by-order message was not an image, so the order book stayed "rebuilding" until the next image —
// none until the desk's next restart — and the market-by-price book held only the levels updated since the range start. A
// live subscription gets both images at once. So a replay market whose range starts after an image recorded within
// WARMUP_LOOKBACK_US warms its books up first: from the latest market-by-order rebuild start and the latest market-by-price
// image before the range start, the recording's book lines up to the range start are applied to the books only (Market.warmBookLine).
// Nothing else changes — no print, tape row, heat column, bar, signal, order event, counter or image mark comes from the
// warm-up — so every output from the range start on is computed from the books a replay started at the image would hold there.
//
// Finding the images cheaply: each recorded segment's book events (book-event codes with their line and receive time) come
// from its hour index (the recorder notes them while writing, scanHour while indexing; recorder.mjs), else from a derived
// sidecar (<derived>/<day>/<source>/<KEY>/<segment>.book.json, keyed by the file's size and time), else from one scan of the
// segment (the text is decoded, only the event lines are parsed), which writes the sidecar. The search walks the segments back
// from the range start and stops at the first image found; the warm-up then reads only from the image's segment on, and
// parses only book lines.

import { open, readFile, writeFile, rename, unlink, mkdir, stat } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { hourSegments, hourIndex, readSegmentBatches } from './recorder.mjs';
import { derivedRoot } from './seek-index.mjs';
import { BookEvents, BOOK_EVENTS_VERSION } from './book-events.mjs';

export { BookEvents, BOOK_EVENTS_VERSION, bookEventCode } from './book-events.mjs';

/** How far back (receive time) a replay's book warm-up looks for an image before its range start: 24 hours. */
export const WARMUP_LOOKBACK_US = 24 * 3600e6;
const SLICE = 1 << 20, CHUNK = 1 << 18;
const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');

// ---- reading segments line by line (intact segments: only the lines asked for are parsed) -------------------------------------

/** The line types a warm-up applies (Market.warmBookLine). */
const TYPES = { D: 1, DE: 1, GAP: 1, QI: 1, Q: 1, BB: 1 };
/**
 * Visit every line of an intact segment in order: fn(buf, start, end, line) for each non-empty line (return true to stop).
 * `tap` (a ReadTrace segment) receives the file's bytes from its start, in order, as they are read.
 */
async function eachLine(file, fn, tap = null) {
  const fh = await open(file, 'r');
  let stop = false, readError = null, tapped = 0, size = 0;
  try {
    size = (await fh.stat()).size;
    const z = createGunzip({ chunkSize: CHUNK });
    const feed = (async () => {
      for (let p = 0; p < size && !stop; p += SLICE) {
        const n = Math.min(SLICE, size - p), buf = Buffer.allocUnsafe(n); let got = 0;
        while (got < n) { const { bytesRead } = await fh.read(buf, got, n - got, p + got); if (!bytesRead) break; got += bytesRead; }
        const chunk = got === n ? buf : buf.subarray(0, got);
        if (tap) { tap.data(chunk); tapped += chunk.length; }
        if (stop || z.destroyed) return;
        if (!z.write(chunk)) await new Promise(r => { const done = () => { z.off('drain', done); z.off('close', done); r(); }; z.on('drain', done); z.on('close', done); });
        if (got < n) break;
      }
      if (!stop && !z.destroyed) z.end();
    })().catch(e => { readError = e; z.destroy(e); });
    let carry = null, line = 0;
    try {
      for await (const c of z) {
        const buf = carry ? Buffer.concat([carry, c]) : c; let s = 0, i;
        while ((i = buf.indexOf(10, s)) >= 0) { if (i > s) { if (fn(buf, s, i, line)) { stop = true; break; } line++; } s = i + 1; }
        if (stop) break;
        carry = s < buf.length ? Buffer.from(buf.subarray(s)) : null;
      }
      if (!stop && carry?.length && fn(carry, 0, carry.length, line)) stop = true;
    } catch (e) { if (!readError) readError = e; }
    stop = true; z.destroy(); await feed;
    if (readError) throw readError;
  } finally { await fh.close().catch(() => {}); }
  if (tap && tapped >= size) tap.end();
}
/** The receive time and type of a recorded line in buf[s, e) — [<digits>,"<TYPE>", … — or null when it does not look like one. */
function head(buf, s, e) {
  if (buf[s] !== 91) return null; // [
  let p = s + 1, us = 0;
  while (p < e && buf[p] >= 48 && buf[p] <= 57) { us = us * 10 + (buf[p] - 48); p++; }
  if (p === s + 1 || buf[p] !== 44 || buf[p + 1] !== 34) return null; // ,"
  const q = buf.indexOf(34, p + 2); if (q < 0 || q > e) return null;
  return { us, type: buf.latin1Slice(p + 2, q), typeEnd: q };
}
/** Parse a recorded line (null when it is not a record). */
function record(buf, s, e) {
  try { const v = JSON.parse(buf.toString('utf8', s, e)); return Array.isArray(v) && typeof v[0] === 'number' && typeof v[1] === 'string' ? v : null; } catch { return null; }
}
/** Is the D line in buf[s, e) (type ending at typeEnd) an image entry (op I)? [us,"D","KEY","I",… */
function isImageEntry(buf, typeEnd, e) {
  const k = typeEnd + 2; if (buf[k] !== 34) return false; // ,"KEY"
  const ke = buf.indexOf(34, k + 1); if (ke < 0 || ke > e) return false;
  return buf[ke + 1] === 44 && buf[ke + 2] === 34 && buf[ke + 3] === 73 && buf[ke + 4] === 34; // ,"I"
}
/** Is the segment read as plain text (its hour index: intact, every line a record)? Otherwise the recovery reader is used. */
const plain = idx => !idx.damaged && !idx.unparsable;

/** The book events of one segment found by reading it (no index or sidecar has them). */
async function scanEvents(file, idx) {
  const ev = new BookEvents();
  if (plain(idx)) {
    await eachLine(file, (buf, s, e, line) => {
      const h = head(buf, s, e);
      if (!h) { const r = record(buf, s, e); if (r) ev.add(r, 1, r[0], line); return false; }
      const t = h.type;
      if (t === 'D') { if (ev.wantI && isImageEntry(buf, h.typeEnd, e)) ev.add(['D', null, 'I'], 0, h.us, line); return false; }
      if (t === 'DE' || t === 'GAP' || t === 'INC' || t === 'HTO' || t === 'QI') { const r = record(buf, s, e); if (r) ev.add(r, 1, r[0], line); }
      return false;
    });
  } else {
    let line = 0;
    for await (const batch of readSegmentBatches(file)) for (const r of batch) ev.add(r, 1, r[0], line++);
  }
  return ev.events;
}
/** Where a segment's book-event sidecar lives (null: the store has no derived root). */
export function bookEventsPath(root, day, source, key, name) { const d = derivedRoot(root); return d ? join(d, day, source, safe(key), name + '.book.json') : null; }
/** A segment's book events: from its hour index, its sidecar, or a scan (which writes the sidecar). */
export async function segmentBookEvents(root, day, source, key, seg, idx) {
  if (idx.bookVersion === BOOK_EVENTS_VERSION && Array.isArray(idx.book) && !idx.bookOverflow) return idx.book;
  const path = bookEventsPath(root, day, source, key, seg.name);
  if (path) {
    try {
      const [x, st] = await Promise.all([readFile(path, 'utf8').then(JSON.parse), stat(seg.file)]);
      if (x.version === BOOK_EVENTS_VERSION && x.size === st.size && x.mtimeMs === st.mtimeMs && x.lines === idx.lines && Array.isArray(x.events)) return x.events;
    } catch { /* no usable sidecar */ }
  }
  const st0 = await stat(seg.file), events = await scanEvents(seg.file, idx), st1 = await stat(seg.file).catch(() => null);
  if (path && st1 && st1.size === st0.size && st1.mtimeMs === st0.mtimeMs && st1.size === idx.size) { // unchanged while read (a segment still being recorded is not kept)
    const temp = path + '.' + randomUUID() + '.tmp';
    try { await mkdir(dirname(path), { recursive: true }); await writeFile(temp, JSON.stringify({ version: BOOK_EVENTS_VERSION, size: st0.size, mtimeMs: st0.mtimeMs, lines: idx.lines, events })); await rename(temp, path); }
    catch { await unlink(temp).catch(() => {}); }
  }
  return events;
}

// ---- where the books' images are ----------------------------------------------------------------------------------------

/**
 * The latest book images before `fromUs` (receive time) within `lookbackUs`, from the instrument's segments (walked back from
 * the range start, segment by segment, until both are found or the window ends):
 * - mbp: the latest applied market-by-price image (QI) — the price book is replaced there;
 * - mbo: the latest market-by-order rebuild start — an image's first entry (D op I) that follows a rebuild end (DE), a fresh
 *   subscription (INC, HTO subscribe / reconnect) or a feed gap, or a feed gap itself (GAP: the rebuild begins there). An image
 *   entry with no such event before it in the window (its image began earlier) does not count.
 * Returns { mbp, mbo, segments } — mbp/mbo { seg (index into segments), line, us, code } or null; segments in recorded order
 * ({ hourUs, day, name, part, file, idx, names (the hour's listing) }), from the earliest one walked to the last before fromUs.
 */
export async function findBookImages(root, source, key, fromUs, { lookbackUs = WARMUP_LOOKBACK_US } = {}) {
  const floorUs = fromUs - lookbackUs, collected = []; // newest first while walking
  let mbp = null, mbo = null;
  for (let h = Math.floor((fromUs - 1) / 3600e6) * 3600e6; h >= Math.floor(floorUs / 3600e6) * 3600e6 && !(mbp && mbo); h -= 3600e6) {
    const iso = new Date(h / 1000).toISOString(), day = iso.slice(0, 10);
    const segs = await hourSegments(root, day, source, key, Number(iso.slice(11, 13)));
    const names = segs.map(x => x.name);
    for (const seg of segs.slice().reverse()) {
      const idx = await hourIndex(seg.file); if (!idx?.lines || !(idx.firstUs < fromUs)) continue;
      const events = (await segmentBookEvents(root, day, source, key, seg, idx)).filter(x => x[1] < fromUs);
      collected.push({ hourUs: h, day, name: seg.name, part: seg.part, file: seg.file, idx, names, events });
      if (!mbp) for (let k = events.length - 1; k >= 0; k--) { const x = events[k]; if (x[2] === 'Q' && x[1] >= floorUs) { mbp = { at: collected.length - 1, line: x[0], us: x[1], code: 'Q' }; break; } }
      if (!mbo) mbo = latestRebuild(collected, floorUs);
      if (mbp && mbo) break;
    }
  }
  const segments = collected.reverse(), last = segments.length - 1;
  const at = x => x && { seg: last - x.at, line: x.line, us: x.us, code: x.code };
  return { mbp: at(mbp), mbo: at(mbo), segments };
}
/** The latest market-by-order rebuild start in the walked segments (newest first), not before floorUs; null when none. */
function latestRebuild(newestFirst, floorUs) {
  let state = 'unknown', best = null;
  for (let a = newestFirst.length - 1; a >= 0; a--) {
    for (const [line, us, code] of newestFirst[a].events) {
      if (code === 'Q') continue;
      if (code === 'I') { if (state === 'out' && us >= floorUs) best = { at: a, line, us, code }; state = 'in'; }
      else if (code === 'G') { if (us >= floorUs) best = { at: a, line, us, code }; state = 'in'; }
      else state = 'out'; // E, S
    }
  }
  return best;
}

// ---- the warm-up ----------------------------------------------------------------------------------------------------------

/**
 * Warm a fresh replay market's books up to the range start (the rule at the top of this file; docs/LIVE_PROTOCOL.md#replay-book-warmup).
 * trace: the replay's ReadTrace (the warm-up's reads join the read identity of every checkpoint and keyframe built on it);
 * check(): polled every 20,000 lines — true stops the warm-up ('cancelled'). Returns { mbo, mbp, lines, ms } (mbo/mbp: the
 * image's receive time and kind, or null when none was found: that book starts as before).
 */
export async function warmUpBooks(market, { root, source, key, fromUs, trace = null, lookbackUs = WARMUP_LOOKBACK_US, check = null }) {
  const t0 = performance.now();
  const { mbp, mbo, segments } = await findBookImages(root, source, key, fromUs, { lookbackUs });
  const out = { mbo: mbo ? { us: mbo.us, from: mbo.code === 'G' ? 'gap' : 'image' } : null, mbp: mbp ? { us: mbp.us } : null, lines: 0, ms: 0 };
  if (!mbp && !mbo) { out.ms = Math.round(performance.now() - t0); return out; }
  const pos = x => (x ? x.seg * 2 ** 32 + x.line : Infinity), mbpAt = pos(mbp), mboAt = pos(mbo), startAt = Math.min(mbpAt, mboAt);
  const first = Math.floor(startAt / 2 ** 32);
  const listener = market.mbo.onEvent; market.mbo.onEvent = null; // no order event (signals, order feed) from the warm-up
  let done = false, seen = 0;
  try {
    const listed = new Set();
    for (let k = first; k < segments.length && !done; k++) {
      const seg = segments[k], base = k * 2 ** 32;
      if (!listed.has(seg.hourUs)) { listed.add(seg.hourUs); trace?.listing(key, seg.hourUs, seg.names); }
      const tap = trace?.segment(key, seg.hourUs, seg.name, seg.part) ?? null;
      const take = (us, line, msg) => {
        if (us >= fromUs) { done = true; return true; }
        if (!TYPES[msg[0]]) return false;
        const p = base + line;
        market.warmBookLine(msg, p >= mbpAt, p >= mboAt); out.lines++;
        return false;
      };
      if (plain(seg.idx)) {
        await eachLine(seg.file, (buf, s, e, line) => {
          if (base + line < startAt) return false;
          if ((++seen % 20000) === 0 && check?.()) throw Error('cancelled');
          const h = head(buf, s, e);
          if (h && h.us >= fromUs) { done = true; return true; }
          if (h && !TYPES[h.type]) return false;
          const r = record(buf, s, e); if (!r) return false;
          return take(r[0], line, r.slice(1));
        }, tap);
      } else {
        let line = 0;
        outer: for await (const batch of readSegmentBatches(seg.file, 4096, tap)) {
          for (const r of batch) {
            const l = line++; if (base + l < startAt) continue;
            if ((++seen % 20000) === 0 && check?.()) throw Error('cancelled');
            if (take(r[0], l, r.slice(1))) break outer;
          }
        }
      }
    }
  } finally { market.mbo.onEvent = listener; }
  out.ms = Math.round(performance.now() - t0);
  return out;
}
