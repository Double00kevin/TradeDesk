// Durable recording of every live market message for replay and backtesting.
//
// Layout: <root>/<YYYY-MM-DD UTC>/<source>/<EXCHANGE_SYMBOL>/<HH>.ndjson.gz, then
// <HH>.p001.ndjson.gz, <HH>.p002.ndjson.gz, … for each later recording segment of the same hour.
// Each line is the bridge message prefixed with the server receive time in µs:
//   [receiveUs, "T", "CME:ESZ6", ...]
// A segment file is created new (exclusively) by one recorder run and never appended to by another:
// a desk restarted inside an hour writes the next part, so a file cut off by a crash is never extended
// (a gzip reader cannot get past an unfinished member, Oct 12) and no recording is rewritten. An hour
// is read part by part in part order; each part is read on its own, so a damaged part does not hide
// later parts.
// Retention follows the TTD-V2 model: prune whole days older than `retentionDays`
// and, if the store exceeds `maxBytes`, oldest days first (never the current day).

import { createGzip, createGunzip } from 'node:zlib';
import { mkdir, readdir, rm, stat, readFile, writeFile, rename, unlink, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { readSeekIndex, segmentFromIndex } from './seek-index.mjs';
import { pruneDerived } from './keyframes.mjs';

const KEY_INDEX = { HTE: 2, BARE: 2, VAP: 2, INC: 2 };

/** Instrument key carried by a bridge message, or null for non-market messages. */
export function messageKey(m) {
  const i = KEY_INDEX[m[0]] ?? 1;
  const v = m[i];
  return typeof v === 'string' && v.includes(':') ? v : null;
}
const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');

/** Recording segment file names: part 0 is <HH>.ndjson.gz, part n is <HH>.p<nnn>.ndjson.gz. */
const SEGMENT = /^(\d{2})(?:\.p(\d{3,}))?\.ndjson\.gz$/;
export function segmentName(hour, part = 0) { const hh = String(hour).padStart(2, '0'); return part ? hh + '.p' + String(part).padStart(3, '0') + '.ndjson.gz' : hh + '.ndjson.gz'; }
/** { hour, part } of a segment file name, or null for any other file. */
export function parseSegment(name) { const m = SEGMENT.exec(name); return m ? { hour: Number(m[1]), part: m[2] ? Number(m[2]) : 0 } : null; }
/** Segment files of a folder as [{ name, hour, part }] in recorded order (hour, then part number). */
export function orderSegments(names) {
  return names.map(name => ({ name, ...parseSegment(name) })).filter(x => x.hour != null).sort((a, b) => a.hour - b.hour || a.part - b.part);
}
/** Segment files of one recorded hour, in part order: [{ file, name, part }]. Empty when the hour was not recorded. */
export async function hourSegments(root, day, source, key, hour) {
  const dir = join(root, day, source, safe(key));
  const names = await retrying(() => readdir(dir)).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
  return orderSegments(names).filter(x => x.hour === Number(hour)).map(x => ({ file: join(dir, x.name), name: x.name, part: x.part }));
}

// File errors that can be momentary on Windows (another process — antivirus, indexer, backup —
// holding the file, or a handle limit): retried a few times before they are reported.
const TRANSIENT = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE', 'EAGAIN']);
/** Run fn, retrying transient file errors (up to `tries` attempts, 25 ms × attempt apart); other errors at once. */
export async function retrying(fn, tries = 6) {
  for (let k = 1; ; k++) {
    try { return await fn(); } catch (e) {
      if (k >= tries || !TRANSIENT.has(e?.code)) throw e;
      ioRetries.set(e.code, (ioRetries.get(e.code) || 0) + 1);
      await new Promise(r => setTimeout(r, 25 * k));
    }
  }
}
/** Count of retried momentary file errors by code since start (diagnostics). */
export const ioRetries = new Map();
/** Open a file for reading as a stream, retrying transient open errors. ENOENT → null. Read errors are kept apart from gzip damage. */
async function openRead(file, tap = null) {
  let fh; try { fh = await retrying(() => open(file, 'r')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const input = fh.createReadStream(), gunzip = createGunzip(), state = { readError: null };
  input.on('error', e => { state.readError = e; gunzip.destroy(e); });
  if (tap) { input.on('data', c => tap.data(c)); input.on('end', () => tap.end()); } // the exact bytes this reader consumed (see ReadTrace)
  input.pipe(gunzip);
  gunzip.on('close', () => input.destroy()); // a reader that stops early still closes the file (Windows keeps open files locked)
  return { gunzip, state };
}

export class Recorder {
  constructor(root, { retentionDays = 30, maxBytes = 50 * 1024 ** 3, enabled = true } = {}) {
    this.root = root; this.retentionDays = retentionDays; this.maxBytes = maxBytes; this.enabled = enabled;
    this.streams = new Map(); // `${source}|${key}` -> {hour, gzip, file}
    this.lines = 0; this.failures = 0; this.errors = []; this.bytesIn = 0; this.lastPrune = 0; this.closing = new Set();
    this.indexOnClose = true;
  }
  /** Count a failed write and keep its details (the last 20): operation, file, error code. */
  fail(op, file, e) {
    this.failures++;
    this.errors.push({ time: Date.now(), op, file, code: e?.code ?? null, message: String(e?.message ?? e) });
    if (this.errors.length > 20) this.errors.shift();
  }
  /** Record one message from `source` (e.g. 'rithmic', 'sim'). */
  write(source, message, receiveUs = Date.now() * 1000) {
    if (!this.enabled) return;
    const key = messageKey(message); if (!key) return;
    if (message[0] === 'BAR' || message[0] === 'BARE' || message[0] === 'VAP') return; // request/response history is cached separately
    const id = source + '|' + key, date = new Date(receiveUs / 1000), hour = date.toISOString().slice(0, 13);
    let s = this.streams.get(id);
    if (!s || s.hour !== hour) {
      if (s) this.closing.add(this.finish(s));
      const dir = join(this.root, hour.slice(0, 10), source, safe(key)), hh = Number(hour.slice(11, 13));
      const gzip = createGzip({ level: 3 });
      // Index figures are counted as lines are written (no re-reading); the segment file is always new.
      s = { hour, gzip, file: join(dir, segmentName(hh)), out: null, index: { lines: 0, firstUs: null, lastUs: null, gaps: [], quiet: [], damaged: false, unparsable: 0 }, fresh: false };
      gzip.on('error', e => this.fail('compress', s.file, e));
      // The file opens once its directory exists; gzip buffers until then. The segment is the next
      // part after every segment already in the folder for this hour, created exclusively (an existing
      // name is never opened for writing: the next number is tried). Transient errors (a file held by
      // another process on Windows) are retried; a failure is counted with its details — never silent.
      s.ready = (async () => {
        try {
          await retrying(() => mkdir(dir, { recursive: true }));
          const names = await retrying(() => readdir(dir));
          let part = Math.max(-1, ...orderSegments(names).filter(x => x.hour === hh).map(x => x.part)) + 1, fh = null;
          for (let tries = 0; !fh; tries++) {
            s.file = join(dir, segmentName(hh, part));
            try { fh = await retrying(() => this.createSegment(s.file)); }
            catch (e) { if (e.code !== 'EEXIST' || tries >= 100) throw e; part++; } // created meanwhile by another writer: the next part
          }
          s.fresh = true; s.part = part;
          s.out = fh.createWriteStream();
          s.out.on('error', e => this.fail('write', s.file, e));
          gzip.pipe(s.out);
        } catch (e) { this.fail('open', s.file, e); }
      })();
      this.streams.set(id, s);
    }
    const text = '[' + receiveUs + ',' + JSON.stringify(message).slice(1) + '\n';
    this.bytesIn += text.length; this.lines++;
    const ix = s.index;
    if (ix.lastUs != null && receiveUs - ix.lastUs >= QUIET_US) ix.quiet.push({ fromUs: ix.lastUs, toUs: receiveUs });
    if (ix.firstUs == null) ix.firstUs = receiveUs;
    ix.lastUs = ix.lastUs == null ? receiveUs : Math.max(ix.lastUs, receiveUs); ix.lines++;
    if (message[0] === 'GAP' && ix.gaps.length < 1000) ix.gaps.push(receiveUs);
    // Batch writes into the compressor: one zlib call per ~64 KiB instead of per line.
    s.pending = (s.pending || '') + text;
    if (s.pending.length >= 65536) { s.gzip.write(s.pending); s.pending = ''; }
  }
  /** Create a new segment file; refuses an existing name (EEXIST). Separate so tests can simulate a refusing disk. */
  createSegment(file) { return open(file, 'wx'); }
  /** Flush compressed data to disk (periodically and on shutdown). */
  async flush() {
    await Promise.all([...this.streams.values()].map(s => { if (s.pending) { s.gzip.write(s.pending); s.pending = ''; } return s.ready.then(() => new Promise(r => s.gzip.flush(r))); }));
  }
  /** End one gzip member and wait until its bytes reach the file. */
  async finish(s) {
    if (s.pending) { s.gzip.write(s.pending); s.pending = ''; }
    await s.ready;
    await new Promise(resolve => { if (!s.out) return resolve(); s.out.once('finish', resolve); s.out.once('error', resolve); s.gzip.end(); });
    // The hour's index is written when its file is closed (from the counts kept while writing;
    // rebuilt later by a scan if the file changes or was not new).
    if (s.out && s.fresh && this.indexOnClose) await writeHourIndex(s.file, s.index).catch(e => this.fail('index', s.file, e));
  }
  async close() {
    const all = [...this.streams.values()].map(s => this.finish(s));
    this.streams.clear();
    await Promise.all([...all, ...this.closing]); this.closing.clear();
  }
  /** Days, sources and instruments available for replay. */
  async catalog() {
    const out = [];
    let days = []; try { days = (await readdir(this.root)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return out; }
    for (const day of days) for (const source of await readdir(join(this.root, day)).catch(() => [])) {
      for (const inst of await readdir(join(this.root, day, source)).catch(() => [])) {
        const segments = orderSegments(await readdir(join(this.root, day, source, inst)).catch(() => []));
        let bytes = 0; for (const x of segments) bytes += (await stat(join(this.root, day, source, inst, x.name))).size;
        out.push({ day, source, instrument: inst.replace('_', ':'), hours: [...new Set(segments.map(x => x.name.slice(0, 2)))], segments: segments.length, bytes });
      }
    }
    return out;
  }
  /** Apply retention: whole days beyond the horizon, then oldest days over the size cap. */
  async prune(now = Date.now()) {
    this.lastPrune = now;
    let days = []; try { days = (await readdir(this.root)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return { removed: [] }; }
    const today = new Date(now).toISOString().slice(0, 10), removed = [];
    const horizon = new Date(now - this.retentionDays * 86400e3).toISOString().slice(0, 10);
    for (const day of days) if (day < horizon && day !== today) { await rm(join(this.root, day), { recursive: true, force: true }); removed.push(day); }
    const kept = days.filter(d => !removed.includes(d));
    const sizes = new Map();
    for (const day of kept) sizes.set(day, await dirSize(join(this.root, day)));
    let total = [...sizes.values()].reduce((a, b) => a + b, 0);
    for (const day of kept) {
      if (total <= this.maxBytes || day === today) break;
      await rm(join(this.root, day), { recursive: true, force: true }); removed.push(day); total -= sizes.get(day);
    }
    await pruneDerived(this.root, days.filter(d => !removed.includes(d))).catch(() => {}); // seek indexes and keyframes go with their recording days
    return { removed, totalBytes: total };
  }
}

async function dirSize(path) {
  let total = 0;
  for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
    const child = join(path, entry.name);
    total += entry.isDirectory() ? await dirSize(child) : (await stat(child)).size;
  }
  return total;
}

/**
 * Recorded lines [receiveUs, ...message] for one instrument/day, in batches (arrays) of up to
 * `batch` lines — one await per batch instead of per line, which is what makes fast replay fast.
 * A gzip member torn by a crash ends that file early; a torn final line is skipped.
 */
export async function* readRecordedBatches(root, day, source, key, fromHour = 0, toHour = 23, batch = 4096) {
  const dir = join(root, day, source, safe(key));
  const names = await retrying(() => readdir(dir)).catch(e => { if (e.code === 'ENOENT') return []; throw e; }); // nothing recorded vs. unreadable
  for (const x of orderSegments(names)) if (x.hour >= fromHour && x.hour <= toHour) yield* readSegmentBatches(join(dir, x.name), batch);
}
/** Lines of one segment file in batches; a torn gzip member ends this file early (its readable prefix is kept), a torn final line is skipped. */
export async function* readSegmentBatches(file, batch = 4096, tap = null) {
  const opened = await openRead(file, tap); if (!opened) return; // removed since listed (retention)
  const { gunzip, state } = opened;
  let rest = '', out = []; const decoder = new StringDecoder('utf8'); // a UTF-8 character may span chunks
  const parse = text => { if (!text) return; try { out.push(JSON.parse(text)); } catch { /* torn line */ } };
  try {
    for await (const chunk of gunzip) {
      const parts = (rest + decoder.write(chunk)).split('\n'); rest = parts.pop();
      for (const text of parts) parse(text);
      if (out.length >= batch) { yield out; out = []; }
    }
  } catch (e) { if (state.readError) throw state.readError; /* else a truncated member: keep what was readable */ void e; }
  parse(rest + decoder.end());
  if (out.length) yield out;
}
/** Async iterator over recorded lines [receiveUs, ...message] for one instrument/day. */
export async function* readRecorded(root, day, source, key, fromHour = 0, toHour = 23) {
  for await (const lines of readRecordedBatches(root, day, source, key, fromHour, toHour)) yield* lines;
}

/** Path of one recorded hour file. */
export function hourFile(root, day, source, key, hour) { return join(root, day, source, safe(key), String(hour).padStart(2, '0') + '.ndjson.gz'); }
/** UTC hour starts (µs) in [fromUs, toUs]. */
function hourStarts(fromUs, toUs) {
  const out = [], step = 3600e6; for (let h = Math.floor(fromUs / step) * step; h <= toUs; h += step) out.push(h); return out;
}
/**
 * What the recording holds for one instrument in [fromUs, toUs], from the segment indexes:
 * - present: hour starts with at least one segment file; missing: runs of hours with no file between
 *   the first and last recorded hour (the recorder was not running);
 * - absent: nothing recorded for this instrument in the range at all;
 * - firstUs/lastUs: first and last recorded message inside the range; before/after: the parts
 *   of the requested range before the first / after the last message;
 * - quiet: stretches of at least 2 minutes inside the range with no message at all (a feed or
 *   recorder outage, or simply no activity — e.g. a daily trading halt), across segments and hours;
 * - gaps: receive times of GAP messages (the data source reported lost data);
 * - damaged: segment files with lines that could not be read (a crash mid-write): hour, part, file;
 * - uncertain: for each segment cut off (a crash), the part of the selected range inside the interval from
 *   the recording's actual last readable message before the cut (lostFromUs) to the actual first message
 *   after it (resumedUs) — found from the segments' own receipts, up to a day either side of the range,
 *   not from the range edges. fromUs/toUs are that interval clipped to the range; startsBeforeRange /
 *   endsAfterRange say it was clipped; lostFromUs/resumedUs are null when nothing was found (no recording
 *   before / after within a day). An interval outside the range is not reported. Whatever was received
 *   in that interval and not written is unknown: no count or exact stop time is claimed.
 * - unreadable: segment files that exist but could not be read at all (I/O error), with the error.
 */
export async function rangeCoverage(root, source, key, fromUs, toUs) {
  const present = [], quiet = [], gaps = [], damaged = [], unreadable = [], uncertain = [];
  let firstUs = null, lastUs = null, prevLast = null, prevHour = null;
  const addQuiet = (a, b) => { const from = Math.max(a, fromUs), to = Math.min(b, toUs); if (to - from >= QUIET_US) quiet.push({ fromUs: from, toUs: to }); };
  for (const h of hourStarts(fromUs, toUs)) {
    const iso = new Date(h / 1000).toISOString(), hh = Number(iso.slice(11, 13));
    let segments;
    try { segments = await hourSegments(root, iso.slice(0, 10), source, key, hh); }
    catch (e) { unreadable.push({ hourUs: h, part: null, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; } // folder exists but could not be listed
    let counted = false;
    const whole = h >= fromUs && h + 3600e6 - 1 <= toUs;
    for (const seg of segments) {
      let idx;
      try { idx = await hourIndex(seg.file); }
      catch (e) { unreadable.push({ hourUs: h, part: seg.part, file: seg.name, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; } // exists but could not be read: neither present nor missing
      if (!idx) continue; // removed since listed
      if (!counted) { present.push(h); counted = true; }
      let first = idx.firstUs, last = idx.lastUs;
      if (idx.lines && !whole) { // a segment cut by the range edge: find its first/last line inside the range
        first = null; last = null;
        try { for await (const lines of readSegmentBatches(seg.file)) for (const l of lines) if (l[0] >= fromUs && l[0] <= toUs) { if (first == null) first = l[0]; last = last == null ? l[0] : Math.max(last, l[0]); } }
        catch (e) { unreadable.push({ hourUs: h, part: seg.part, file: seg.name, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; }
      }
      const hasLines = idx.lines > 0 && first != null;
      if (hasLines) {
        if (prevLast != null && (prevHour === h || prevHour === h - 3600e6)) addQuiet(prevLast, first); // between segments, within or across an hour
        for (const q of idx.quiet) addQuiet(q.fromUs, q.toUs);
        for (const g of idx.gaps) if (g >= fromUs && g <= toUs) gaps.push(g);
        if (firstUs == null) firstUs = first;
        lastUs = lastUs == null ? last : Math.max(lastUs, last);
        prevLast = last; prevHour = h;
      }
      if (idx.damaged || idx.unparsable) damaged.push({ hourUs: h, part: seg.part, file: seg.name, unreadableLines: idx.unparsable, truncated: idx.damaged });
    }
  }
  uncertain.push(...await cutIntervals(root, source, key, fromUs, toUs));
  // Missing = hours between the first and last recorded hour that have no file (the edges of a
  // range before the first or after the last recording are reported as before/after instead).
  const missing = [];
  const have = new Set([...present, ...unreadable.map(u => u.hourUs)]); // an unreadable hour exists: it is not missing
  if (have.size) {
    for (const h of hourStarts(Math.min(...have), Math.max(...have))) {
      if (have.has(h)) continue;
      const lastRun = missing[missing.length - 1];
      if (lastRun && lastRun.toUs === h) lastRun.toUs = h + 3600e6; else missing.push({ fromUs: h, toUs: h + 3600e6 });
    }
  }
  const absent = firstUs == null && !unreadable.length; // an unreadable hour is not "nothing recorded"
  return { present, missing, absent, firstUs, lastUs,
    before: !absent && firstUs > fromUs ? { fromUs, toUs: firstUs } : null,
    after: !absent && lastUs < toUs ? { fromUs: lastUs, toUs } : null,
    quiet: quiet.sort((a, b) => a.fromUs - b.fromUs), gaps, damaged, uncertain, unreadable };
}
/**
 * Intervals after cut-off segments that overlap [fromUs, toUs] (see rangeCoverage.uncertain). The boundaries
 * come from every segment's own index (whole-segment first/last receipt) over the range and a day either side,
 * in recorded order; segments that cannot be read are left out of the search (they are reported as unreadable).
 */
async function cutIntervals(root, source, key, fromUs, toUs) {
  const DAY = 86400e6, timeline = [], out = [];
  for (const h of hourStarts(fromUs - DAY, toUs + DAY)) {
    const iso = new Date(h / 1000).toISOString();
    let segments; try { segments = await hourSegments(root, iso.slice(0, 10), source, key, Number(iso.slice(11, 13))); } catch { continue; }
    for (const seg of segments) {
      let idx; try { idx = await hourIndex(seg.file); } catch { continue; }
      if (idx) timeline.push({ hourUs: h, part: seg.part, file: seg.name, lines: idx.lines, firstUs: idx.firstUs, lastUs: idx.lastUs, cut: idx.damaged });
    }
  }
  for (const [k, seg] of timeline.entries()) {
    if (!seg.cut) continue;
    let lostFromUs = seg.lines ? seg.lastUs : null, resumedUs = null;
    for (let i = k - 1; lostFromUs == null && i >= 0; i--) if (timeline[i].lines) lostFromUs = timeline[i].lastUs;
    for (let i = k + 1; resumedUs == null && i < timeline.length; i++) if (timeline[i].lines) resumedUs = timeline[i].firstUs;
    const lo = Math.max(lostFromUs ?? -Infinity, fromUs), hi = Math.min(resumedUs ?? Infinity, toUs);
    if (!(lo < hi)) continue; // the interval is outside the selected range
    out.push({ hourUs: seg.hourUs, part: seg.part, file: seg.file, fromUs: lo, toUs: hi, lostFromUs, resumedUs,
      startsBeforeRange: lostFromUs == null || lostFromUs < fromUs, endsAfterRange: resumedUs == null || resumedUs > toUs });
  }
  return out;
}
/**
 * Recorded lines [receiveUs, ...message] for one instrument across days, in recorded order (hour,
 * then segment part, then line), restricted to receive times in [fromUs, toUs], in batches. Lines
 * before fromUs are skipped (callers that need state from earlier start the range earlier).
 *
 * `skip`: leave out the first `skip` lines of the range (resuming a checkpoint). Whole segment
 * files inside the range are skipped by their index without being read. `progress.skipped`
 * reports how many were actually skipped (fewer when the recording is shorter).
 */
export async function* readRangeBatches(root, source, key, fromUs, toUs, batch = 4096, skip = 0, progress = { skipped: 0 }, trace = null) {
  for (const h of hourStarts(fromUs, toUs)) {
    const iso = new Date(h / 1000).toISOString(), hh = Number(iso.slice(11, 13));
    const whole = h >= fromUs && h + 3600e6 - 1 <= toUs;
    const segments = await hourSegments(root, iso.slice(0, 10), source, key, hh);
    trace?.listing(key, h, segments.map(x => x.name));
    for (const seg of segments) {
      if (skip > 0 && whole) {
        const idx = await hourIndex(seg.file);
        if (!idx) continue;
        if (idx.lines <= skip) { skip -= idx.lines; progress.skipped += idx.lines; continue; } // not read: its identity comes from the checkpoint resumed (trace.inherited)
        // The skip ends inside this segment: with a saved seek index that still describes the file, decoding starts at the
        // last restart point before the skip and the lines up to it are dropped unparsed (seek-index.mjs). Otherwise the
        // segment is read line by line below, as before.
        if (!idx.damaged && !idx.unparsable) {
          const ix = await readSeekIndex(root, iso.slice(0, 10), source, key, seg.name, seg.file, idx.lines);
          if (ix) {
            const n = skip; skip = 0; progress.skipped += n; progress.indexed = (progress.indexed || 0) + 1;
            yield* segmentFromIndex(seg.file, ix, n, batch, trace?.segment(key, h, seg.name, seg.part));
            continue;
          }
        }
      }
      for await (const lines of readSegmentBatches(seg.file, batch, trace?.segment(key, h, seg.name, seg.part))) {
        // (no early return on > toUs: a wall-clock step back can follow a later line)
        let kept = whole ? lines : lines.filter(l => l[0] >= fromUs && l[0] <= toUs);
        if (skip > 0) { const n = Math.min(skip, kept.length); kept = kept.slice(n); skip -= n; progress.skipped += n; }
        if (kept.length) yield kept;
      }
    }
  }
}
/**
 * What a replay's readers actually read from the recording: every hour's segment listing as seen, and for each
 * segment the number of bytes consumed from disk with the SHA-256 of exactly those bytes (complete: the end of the
 * file was reached). Replay state built from these reads depends on nothing else in the recording, so a checkpoint
 * of that state carries a snapshot of the trace (plus what the checkpoint it resumed from carried: `inherited`),
 * and is used again only while verifyReadIdentity finds the same bytes (GPT FIX5 review: a hash taken when the
 * checkpoint was written blessed state built from earlier bytes).
 */
export class ReadTrace {
  constructor(inherited = null) { this.inherited = inherited; this.listings = []; this.reads = []; }
  listing(key, hourUs, names) { this.listings.push({ key, hourUs, names: [...names] }); }
  segment(key, hourUs, name, part) {
    const e = { key, hourUs, name, part, bytes: 0, hash: createHash('sha256'), complete: false }; this.reads.push(e);
    return { data: c => { e.hash.update(c); e.bytes += c.length; }, end: () => { e.complete = true; } };
  }
  /** An immutable copy (taken together with the state it describes). */
  snapshot() {
    const seen = new Set(), listings = [], segments = [];
    const add = (list, item, key) => { if (!seen.has(key)) { seen.add(key); list.push(item); } };
    for (const l of [...(this.inherited?.listings || []), ...this.listings]) add(listings, { key: l.key, hourUs: l.hourUs, names: [...l.names] }, 'L' + JSON.stringify([l.key, l.hourUs, l.names]));
    const reads = [...(this.inherited?.segments || []), ...this.reads.map(e => ({ key: e.key, hourUs: e.hourUs, name: e.name, part: e.part, bytes: e.bytes, sha256: e.hash.copy().digest('hex'), complete: e.complete }))];
    for (const x of reads) add(segments, { ...x }, 'S' + JSON.stringify([x.key, x.hourUs, x.name, x.bytes, x.sha256, x.complete]));
    return { version: 1, listings, segments };
  }
}
/** SHA-256 of the first `size` bytes of a file, or null when the file is shorter or cannot be read. */
export async function prefixHash(file, size) {
  const hash = createHash('sha256'); let read = 0;
  try { if (size > 0) for await (const chunk of createReadStream(file, { start: 0, end: size - 1 })) { hash.update(chunk); read += chunk.length; } } catch { return null; }
  return read === size ? hash.digest('hex') : null;
}
/**
 * Null when the recording still holds exactly what a ReadTrace snapshot says was read, otherwise why not:
 * every listed hour has the same segment names, every read segment's first `bytes` hash to the recorded value,
 * and a segment read to its end has not grown unless nothing after it was read for that instrument (it may still
 * be recording; anything it gains comes after every message already applied).
 */
export async function verifyReadIdentity(root, source, identity, cache = null) {
  if (!identity || identity.version !== 1) return 'checkpoint has no recording fingerprints (older format): rebuilt by replay';
  const changed = 'recording changed since the checkpoint', dirOf = (key, hourUs) => join(root, new Date(hourUs / 1000).toISOString().slice(0, 10), source, safe(key));
  for (const l of identity.listings) {
    const iso = new Date(l.hourUs / 1000).toISOString();
    const now = await hourSegments(root, iso.slice(0, 10), source, l.key, Number(iso.slice(11, 13))).catch(() => null);
    if (!now || now.length !== l.names.length || now.some((x, i) => x.name !== l.names[i])) return changed;
  }
  const order = x => x.hourUs + x.part, lastRead = new Map(); // part numbers are far below an hour in µs
  for (const x of identity.segments) if (x.bytes > 0) lastRead.set(x.key, Math.max(lastRead.get(x.key) ?? -Infinity, order(x)));
  for (const x of identity.segments) {
    const file = join(dirOf(x.key, x.hourUs), x.name), st = await stat(file).catch(() => null);
    if (!st || st.size < x.bytes) return changed;
    if (x.complete && st.size > x.bytes && order(x) < (lastRead.get(x.key) ?? -Infinity)) return changed; // grew before data already applied
    // cache (optional): prefixes already verified while the file kept the same size and modification time
    const ck = file + '|' + x.bytes, hit = cache?.get(ck);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.sha256 === x.sha256) continue;
    if (await prefixHash(file, x.bytes) !== x.sha256) return changed;
    cache?.set(ck, { size: st.size, mtimeMs: st.mtimeMs, sha256: x.sha256 });
  }
  return null;
}
/** Line-at-a-time view of readRangeBatches. */
export async function* readRange(root, source, key, fromUs, toUs) {
  for await (const lines of readRangeBatches(root, source, key, fromUs, toUs)) yield* lines;
}

// ---- segment index --------------------------------------------------------------------------------
// Every recorded segment file can have a small sidecar index (<HH>.idx.json, <HH>.p001.idx.json, …): line count, first/last
// receive time, recorded GAP messages, stretches with no messages at all, and whether the file is
// damaged. It is written when the recorder closes an hour, and built on first use for older
// files. An index is used only while the file's size and modification time still match it.

export const INDEX_VERSION = 1, QUIET_US = 120e6; // a stretch of ≥ 2 minutes without any message is reported


/** Scan one hour file: { lines, firstUs, lastUs, gaps: [µs of GAP messages], quiet: [{fromUs,toUs}], damaged, unparsable }. */
export async function scanHour(file) {
  const out = { lines: 0, firstUs: null, lastUs: null, gaps: [], quiet: [], damaged: false, unparsable: 0 };
  const opened = await openRead(file); if (!opened) return null;
  const { gunzip, state } = opened;
  const decoder = new StringDecoder('utf8'); let rest = '';
  const line = text => {
    if (!text) return;
    // Counted exactly as the reader counts: a line that does not parse is skipped by both.
    let m; try { m = JSON.parse(text); } catch { out.unparsable++; return; }
    const t = m[0];
    if (out.lastUs != null && t - out.lastUs >= QUIET_US) out.quiet.push({ fromUs: out.lastUs, toUs: t });
    if (out.firstUs == null) out.firstUs = t;
    out.lastUs = out.lastUs == null ? t : Math.max(out.lastUs, t); out.lines++;
    if (m[1] === 'GAP' && out.gaps.length < 1000) out.gaps.push(t);
  };
  try {
    for await (const chunk of gunzip) { const parts = (rest + decoder.write(chunk)).split('\n'); rest = parts.pop(); for (const p of parts) line(p); }
  } catch (e) { if (state.readError) throw state.readError; void e; out.damaged = true; } // a read error is not damage
  line(rest + decoder.end());
  return out;
}

/** Save an index for a closed hour file, stamped with the file's current size and time. */
export async function writeHourIndex(file, figures) {
  const st = await retrying(() => stat(file)), side = file.replace(/\.ndjson\.gz$/, '.idx.json'), temp = side + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify({ version: INDEX_VERSION, size: st.size, mtimeMs: st.mtimeMs, ...figures })); await retrying(() => rename(temp, side)); }
  catch (e) { await unlink(temp).catch(() => {}); throw e; }
}
/** The index for one hour file (from its sidecar when still valid, otherwise scanned and saved). Null when the file does not exist. */
export async function hourIndex(file, { write = true } = {}) {
  // Only "no such file" means the hour was not recorded; any other error (after retries) is thrown,
  // so an unreadable hour is never reported as unrecorded.
  const st = await retrying(() => stat(file)).catch(e => { if (e.code === 'ENOENT') return null; throw e; }); if (!st) return null;
  const side = file.replace(/\.ndjson\.gz$/, '.idx.json');
  try {
    const idx = JSON.parse(await readFile(side, 'utf8'));
    if (idx.version === INDEX_VERSION && idx.size === st.size && idx.mtimeMs === st.mtimeMs) return idx;
  } catch { /* missing or unreadable sidecar: rebuild */ }
  const scanned = await scanHour(file); if (!scanned) return null; // removed since the stat (retention)
  const idx = { version: INDEX_VERSION, size: st.size, mtimeMs: st.mtimeMs, ...scanned };
  if (write) {
    const after = await stat(file).catch(() => null);
    if (after && after.size === st.size && after.mtimeMs === st.mtimeMs) { // still the same file: keep the index
      const temp = side + '.' + randomUUID() + '.tmp';
      try { await writeFile(temp, JSON.stringify(idx)); await retrying(() => rename(temp, side)); } catch { await unlink(temp).catch(() => {}); } // the index is a cache: rebuilt next time
    }
  }
  return idx;
}
