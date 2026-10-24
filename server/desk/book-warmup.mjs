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

//
// The chain (fix/book-warmup-chain; TradeDesk's own rule, docs/LIVE_PROTOCOL.md#book-warmup-chain): the books at the range start
// are those a replay run through from the latest image would hold there. The recording holds images only at desk
// (re)subscriptions and feed-gap rebuilds, so on a desk left running for days most days have no image within 24 h of their
// start, and a scan from an image can mean a whole day of lines (MNQZ6 at 15:10 on 2026-10-23: 124.7 M lines, 180 s). So the
// books are first carried over from the precomputed day keyframes (day-keyframes.mjs): the latest day keyframe before the
// range start of the range's own UTC day or of the instrument's previous recorded day (at most CHAIN_MAX_GAP_DAYS before: a
// weekend or holiday between), from a proven seed, of this engine and these settings, whose own books were warm (its warm-up
// carried a chain or found an image), whose recording is unchanged (its read identity) and whose instrument has the same price
// grid. Its order book and/or price book with BBO become the market's, and the recorded book lines from the keyframe's position
// to the range start are applied to them (warmBookLine). Each day's set is itself built this way, so the books carry across any
// number of days, through every later image as a replay run through does (an order resting across a resubscription keeps its
// first-seen time and largest size). A book no day keyframe supplies comes from the latest image in the window (the v17 scan:
// a replay started at that image); with neither, it starts as before (and the warm-up says why: its note).
//
// Every warm-up notes its outcome in the read identity (ReadTrace.note: { kind: 'warmup', key, fromUs, mbo, mbp, anchor,
// looked, note }): a day keyframe's own entry says whether its books may carry a chain, and a warm-up that found no usable
// day keyframe records what it looked at (`looked`), so its checkpoints and keyframes are refused once a day set appears
// there (verifyWarmups): the replay is then rebuilt with the chain, never left on the cold books it began with.

import { open, readFile, readdir, writeFile, rename, unlink, mkdir, stat } from 'node:fs/promises';
import { createGunzip } from 'node:zlib';
import { join, dirname } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { deserialize } from 'node:v8';
import { hourSegments, hourIndex, readSegmentBatches, readRangeBatches } from './recorder.mjs';
import { derivedRoot } from './seek-index.mjs';
import { BookEvents, BOOK_EVENTS_VERSION } from './book-events.mjs';
import { readKeyframeRaw, keyframeDir, contextHash, DAY_MANIFEST } from './keyframes.mjs';
import { decodeFields } from './checkpoint.mjs';
import { dayRange, dayContext } from './day-keyframes.mjs';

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

// ---- the chain: books carried over from a day keyframe (fix/book-warmup-chain) -------------------------------------------

/** Calendar days before the range's own UTC day within which the instrument's previous recorded day is looked for (weekend, holiday). */
export const CHAIN_MAX_GAP_DAYS = 3;
const DAY_US = 86400e6;
const dayOf = us => new Date(us / 1000).toISOString().slice(0, 10);
const when = us => { const iso = new Date(us / 1000).toISOString(); return iso.slice(0, 10) + ' ' + iso.slice(11, 16) + 'Z'; };
const sha = v => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 32);
const turn = () => new Promise(resolve => setImmediate(resolve));
const provenSeed = (manifest, us) => Boolean(manifest) && (manifest.seedUs === us || manifest.seeds?.[String(us)] === true);
/** A keyframe's own warm-up entry (its books at its range start), from its read identity; null when it has none. */
export const warmupEntry = (identity, key, fromUs) => (identity?.derived || []).find(d => d.kind === 'warmup' && d.key === key && d.fromUs === fromUs) || null;
const withoutDerived = identity => ({ version: identity.version, listings: identity.listings, segments: identity.segments });

/** The days whose sets a chain may start from, newest first: the range's own UTC day (when the range starts after its 00:00) and the instrument's previous recorded day. */
async function chainDays(root, source, key, fromUs) {
  const own = dayOf(fromUs), ownStart = Date.parse(own + 'T00:00:00Z') * 1000, floor = dayOf(ownStart - CHAIN_MAX_GAP_DAYS * DAY_US), out = fromUs > ownStart ? [own] : [];
  const days = (await readdir(root).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < own && d >= floor).sort().reverse();
  for (const d of days) if (await stat(join(root, d, source, safe(key))).then(s => s.isDirectory(), () => false)) { out.push(d); break; }
  return out;
}
/**
 * One day set's candidate: its latest day keyframe before fromUs (manifest times) with its header. `sig` is what a later look
 * must find again for a warm-up that found nothing usable there to stay valid (verifyWarmups).
 */
async function candidateIn(dir, day, ctxHash, fromUs) {
  let manifest = null, atUs = null, header = null, st = null;
  try { const m = JSON.parse(await readFile(join(dir, DAY_MANIFEST), 'utf8')); if (m?.kind === 'day-keyframes') manifest = m; } catch { /* no set */ }
  if (manifest) atUs = (manifest.times || []).filter(t => t < fromUs).sort((a, b) => a - b).at(-1) ?? null;
  if (atUs != null) {
    try {
      st = await stat(join(dir, atUs + '.kfh'));
      const h = deserialize(await readFile(join(dir, atUs + '.kfh')));
      if (h?.position?.atUs === atUs && await stat(join(dir, atUs + '.kf')).then(() => true, () => false)) header = h;
    } catch { header = null; }
  }
  const proven = header ? provenSeed(manifest, header.position.firstUs) : null;
  return { day, ctxHash, manifest, atUs, header, proven, sig: [day, ctxHash, manifest ? 1 : 0, atUs, header ? st.size : null, header ? st.mtimeMs : null, proven] };
}
const setDir = (droot, day, source, key, ctxHash) => join(droot, day, source, safe(key), 'keyframes', ctxHash);

/**
 * The day keyframe a warm-up may carry the books in `need` ({ mbo, mbp }: those without an image in the window) over from.
 * settings ({ includeConditionTrades, heatHalfWindow }) and signals: the replay's (the day sets' contexts, dayContext);
 * verify(identity): null when the recording still holds what the keyframe was built from, else why not.
 * Returns { use: { mbo, mbp }, day, ctx, ctxHash, atUs, header } or { reason, looked, missing } — looked: the sets looked at and
 * what they held (verifyWarmups); missing: the newest day looked at that has no set (the day-keyframe job builds it first).
 */
export async function findChainAnchor(root, source, key, fromUs, { settings, signals, need, verify = null }) {
  const droot = derivedRoot(root); if (!droot) return { reason: 'no derived files', looked: null, missing: null };
  const days = await chainDays(root, source, key, fromUs), seen = [], reasons = [];
  let missing = null;
  for (const day of days) {
    const r = dayRange(day), ctx = dayContext({ source, key, fromUs: r.fromUs, toUs: r.toUs, settings, signals }), ctxHash = contextHash(ctx);
    const c = await candidateIn(setDir(droot, day, source, key, ctxHash), day, ctxHash, fromUs); seen.push(c);
    if (!c.manifest) { reasons.push(day + ': no day keyframes for this engine and settings'); missing ??= day; continue; }
    if (c.atUs == null || !c.header) { reasons.push(day + ': no day keyframe before the range start'); continue; }
    if (!c.proven) { reasons.push(when(c.atUs) + ': not from a proven session seed'); continue; }
    const own = warmupEntry(c.header.identity, key, r.fromUs);
    const use = { mbo: Boolean(need.mbo && own?.mbo), mbp: Boolean(need.mbp && own?.mbp) };
    if (!use.mbo && !use.mbp) { reasons.push(day + ': its day keyframes began without warmed books'); continue; }
    const changed = verify ? await verify(withoutDerived(c.header.identity)) : null;
    if (changed) { reasons.push(when(c.atUs) + ': ' + changed); continue; }
    return { use, day, ctx, ctxHash, atUs: c.atUs, header: c.header };
  }
  if (!days.length) reasons.push('no recorded day of the instrument within ' + CHAIN_MAX_GAP_DAYS + ' days before');
  return { reason: reasons.join('; '), looked: { dirs: seen.map(c => [c.day, c.ctxHash]), sig: sha(seen.map(c => c.sig)) }, missing };
}
/**
 * Null while every warm-up entry of `identity` that found no usable day keyframe would find the same again (the sets it looked
 * at hold what they held), else why not: a set has appeared or changed there, so state built on the cold books is not what a
 * replay from the range start gives now (it is rebuilt by replay, with the chain).
 */
export async function verifyWarmups(root, source, identity) {
  const droot = derivedRoot(root);
  for (const d of identity?.derived || []) {
    if (d.kind !== 'warmup' || !d.looked) continue;
    const sigs = [];
    for (const [day, ctxHash] of d.looked.dirs) sigs.push(droot ? (await candidateIn(setDir(droot, day, source, d.key, ctxHash), day, ctxHash, d.fromUs)).sig : null);
    if (sha(sigs) !== d.looked.sig) return 'day keyframes to carry the books over appeared or changed since (book warm-up chain): rebuilt by replay';
  }
  return null;
}
/**
 * Carry the books anchor a (findChainAnchor) supplies over to the market, then apply the recorded book lines from the anchor's
 * position up to the range start (warmBookLine; the anchor's reads and these join the trace). Returns { lines } or { reason }
 * (the market's books are then as before).
 */
async function carryBooks(market, a, { root, source, key, fromUs, trace, check }) {
  const kf = await readKeyframeRaw(root, a.ctx, a.atUs);
  if (!kf) return { reason: when(a.atUs) + ': its day keyframe could not be read' };
  const steps = decodeFields(kf.raw, a.use.mbo ? ['mbo'] : []); let s; while (!(s = steps.next()).done) await turn();
  const st = s.value; kf.raw = null;
  if (st.inst?.tickSize !== market.inst.tickSize || JSON.stringify(st.inst?.increments ?? null) !== JSON.stringify(market.inst.increments ?? null)) return { reason: when(a.atUs) + ': its instrument has another price grid' };
  const before = { mbo: market.mbo, book: market.book, bbo: market.bbo, wait: market.bookWait, had: 'bookWait' in market };
  if (a.use.mbo) { const ob = st.mbo; ob.onEvent = null; ob.changed = new Set([...ob.bidSize.keys(), ...ob.askSize.keys()]); market.mbo = ob; }
  if (a.use.mbp) {
    const b = st.book; b.changed = new Set([...[...b.bids.keys()].map(t => t * 2), ...[...b.asks.keys()].map(t => t * 2 + 1)]);
    market.book = b; market.bbo = { ...st.bbo };
    if ('bookWait' in st) market.bookWait = st.bookWait ? { ...st.bookWait } : st.bookWait;
  }
  const restore = () => { market.mbo = before.mbo; market.book = before.book; market.bbo = before.bbo; if (before.had) market.bookWait = before.wait; else delete market.bookWait; };
  trace?.inherit(withoutDerived(kf.identity));
  const consumed = kf.position.consumed, progress = { skipped: 0 };
  const it = readRangeBatches(root, source, key, a.ctx.fromUs, Math.max(a.ctx.fromUs + DAY_US - 1, fromUs), 4096, consumed, progress, trace);
  let lines = 0, n = 0, first = true;
  try {
    outer: for await (const batch of it) {
      if (first) { first = false; if (progress.skipped !== consumed) { restore(); return { reason: when(a.atUs) + ': the recording now has fewer messages than its day keyframe' }; } }
      for (const rec of batch) {
        if (rec[0] >= fromUs) break outer;
        if ((++n % 20000) === 0 && check?.()) throw Error('cancelled');
        if (!TYPES[rec[1]]) continue;
        market.warmBookLine(rec.slice(1), a.use.mbp, a.use.mbo); lines++;
      }
    }
    if (first && progress.skipped !== consumed) { restore(); return { reason: when(a.atUs) + ': the recording now has fewer messages than its day keyframe' }; }
  } catch (e) { restore(); throw e; } finally { await it.return?.(); }
  return { lines };
}
// One carry at a time in a thread (a day keyframe's state is decoded to take its books: the instruments of a replay one after another).
let carrying = Promise.resolve();
const oneAtATime = fn => { const run = carrying.then(fn, fn); carrying = run.catch(() => {}); return run; };
/** Whether the range's first recorded lines hold order-book (D) and price-book (Q/QI) lines: a cold book's note is given only for a book the recording has. */
async function booksRecorded(root, source, key, fromUs) {
  const it = readRangeBatches(root, source, key, fromUs, fromUs + 6 * 3600e6, 4096), has = { mbo: false, mbp: false };
  let n = 0;
  try { for await (const batch of it) { for (const r of batch) { if (r[1] === 'D') has.mbo = true; else if (r[1] === 'Q' || r[1] === 'QI') has.mbp = true; } n += batch.length; if ((has.mbo && has.mbp) || n >= 20000) break; } }
  catch { /* no note decided by an unreadable start */ } finally { await it.return?.(); }
  return has;
}

/**
 * The day-keyframe job's look before a day's build from its range start (day-keyframes.mjs): when a book has no image in the
 * window and the chain finds no set on the instrument's previous recorded day, that day (to build first); else null. (A day
 * whose books have images in its window does not wait: it takes the chain when the day before is built, else its images.)
 */
export async function chainWanted(root, source, key, fromUs, chain) {
  const { mbp, mbo } = await findBookImages(root, source, key, fromUs);
  if (mbp && mbo) return null;
  const a = await findChainAnchor(root, source, key, fromUs, { ...chain, need: { mbo: !mbo, mbp: !mbp } });
  return a.use ? null : a.missing;
}

// ---- the warm-up ----------------------------------------------------------------------------------------------------------

/**
 * Warm a fresh replay market's books up to the range start (the rule at the top of this file; docs/LIVE_PROTOCOL.md#replay-book-warmup
 * and #book-warmup-chain): the books a replay run through from the latest image would hold there — from a day keyframe (the
 * chain) whenever one serves, else from the latest image in the 24 h window, else as before (cold).
 * trace: the replay's ReadTrace (the warm-up's reads join the read identity of every checkpoint and keyframe built on it; its
 * outcome is noted there too); check(): polled every 20,000 lines — true stops the warm-up ('cancelled'); chain: { settings,
 * signals, verify } (null: no day keyframe is looked for). Returns { mbo, mbp, lines, ms, chain, note, entry } (mbo/mbp: where
 * that book came from — { us, from: 'chain' | 'image' | 'gap', day? } — or null when it starts as before; note: why a book the
 * recording has could not be warmed up).
 */
export async function warmUpBooks(market, { root, source, key, fromUs, trace = null, lookbackUs = WARMUP_LOOKBACK_US, check = null, chain = null }) {
  const t0 = performance.now();
  const out = { mbo: null, mbp: null, lines: 0, ms: 0, chain: null, note: null };
  const entry = { kind: 'warmup', key, fromUs, mbo: null, mbp: null };
  const listener = market.mbo.onEvent; market.mbo.onEvent = null; // no order event (signals, order feed) from the warm-up
  let why = chain ? null : 'day keyframes are off';
  try {
    // 1. The chain: the books a replay run through from the latest image holds, carried over from a day keyframe.
    if (chain) {
      let a = await findChainAnchor(root, source, key, fromUs, { settings: chain.settings, signals: chain.signals, need: { mbo: true, mbp: true }, verify: chain.verify });
      if (a.use) {
        const r = await oneAtATime(() => carryBooks(market, a, { root, source, key, fromUs, trace, check }));
        if (r.reason) a = { reason: r.reason, looked: null };
        else {
          entry.anchor = { day: a.day, ctx: a.ctxHash, atUs: a.atUs };
          if (a.use.mbo) { entry.mbo = 'chain'; out.mbo = { us: a.atUs, from: 'chain', day: a.day }; }
          if (a.use.mbp) { entry.mbp = 'chain'; out.mbp = { us: a.atUs, from: 'chain', day: a.day }; }
          out.chain = { day: a.day, atUs: a.atUs, books: [a.use.mbo && 'mbo', a.use.mbp && 'mbp'].filter(Boolean), lines: r.lines }; out.lines += r.lines;
          if (!a.use.mbo || !a.use.mbp) why = when(a.atUs) + ': its ' + (a.use.mbo ? 'price' : 'order') + ' book was not warm';
        }
      }
      if (a.reason) { why = a.reason; if (a.looked) entry.looked = a.looked; } // looked: a set appearing there later refuses state built on this warm-up (verifyWarmups)
    }
    // 2. A book the chain did not supply: from the latest image in the window (a replay started at that image), as v17.
    if (!entry.mbo || !entry.mbp) {
      const { mbp: ip, mbo: io, segments } = await findBookImages(root, source, key, fromUs, { lookbackUs });
      const mbp = entry.mbp ? null : ip, mbo = entry.mbo ? null : io;
      if (mbo) { entry.mbo = mbo.code === 'G' ? 'gap' : 'image'; out.mbo = { us: mbo.us, from: entry.mbo }; }
      if (mbp) { entry.mbp = 'image'; out.mbp = { us: mbp.us }; }
      if (mbp || mbo) {
        const pos = x => (x ? x.seg * 2 ** 32 + x.line : Infinity), mbpAt = pos(mbp), mboAt = pos(mbo), startAt = Math.min(mbpAt, mboAt);
        const first = Math.floor(startAt / 2 ** 32);
        let done = false, seen = 0;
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
      }
    }
  } finally { market.mbo.onEvent = listener; }
  // A book recorded in the range that could not be warmed up: the replay says so (status replays[].warmup, the Replay panel).
  if (!entry.mbo || !entry.mbp) {
    const has = await booksRecorded(root, source, key, fromUs), cold = { mbo: !entry.mbo && has.mbo, mbp: !entry.mbp && has.mbp };
    if (cold.mbo || cold.mbp) {
      const which = cold.mbo && cold.mbp ? 'order and price books' : cold.mbo ? 'order book' : 'price book', it = cold.mbo && cold.mbp ? 'them' : 'it';
      out.note = entry.note = which + ': no day keyframe to carry ' + it + ' over' + (why ? ' (' + why + ')' : '') + ' and no image in the ' + Math.round(lookbackUs / 3600e6) + ' h before the range start'
        + ' — ' + [cold.mbo && 'the order book rebuilds until its next image', cold.mbp && 'the price book holds only the levels updated from the range start until its next image'].filter(Boolean).join('; ');
    }
  }
  trace?.note(entry);
  out.entry = entry;
  out.ms = Math.round(performance.now() - t0);
  return out;
}
