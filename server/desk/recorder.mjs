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

import { createGzip } from 'node:zlib';
import { mkdir, readdir, rm, stat, readFile, writeFile, rename, unlink, open } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { readSeekIndex, segmentFromIndex, readPieceIndex, segmentFromPieces } from './seek-index.mjs';
import { pruneDerived } from './keyframes.mjs';
import { segmentRecords, newReport, recoveryFigures, RECOVERY_VERSION } from './recovery.mjs';
import { BookEvents, BOOK_EVENTS_VERSION, INDEX_BOOK_EVENTS_MAX } from './book-events.mjs';
import { reportRecorderFailure } from './recording-errors.mjs';

const KEY_INDEX = { HTE: 2, BARE: 2, VAP: 2, INC: 2 };

/** Instrument key carried by a bridge message, or null for non-market messages. */
export function messageKey(m) {
  const i = KEY_INDEX[m[0]] ?? 1;
  const v = m[i];
  return typeof v === 'string' && v.includes(':') ? v : null;
}
const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');
/**
 * A recording folder's market key: the first _ is the colon. A US symbol or a pair has no _ of its own, so the others are the slash the folder name replaced (US_BRK_B is BRK/B, FX_EUR_USD is EUR/USD). A leading _ stays: replays open US:_SPX from that folder, and refuse a $.
 */
export function recordingKey(folder) {
  const i = folder.indexOf('_'); if (i < 0) return folder;
  const exchange = folder.slice(0, i), symbol = folder.slice(i + 1);
  return exchange + ':' + ((exchange === 'US' || exchange === 'FX') && !symbol.startsWith('_') ? symbol.replace(/_/g, '/') : symbol);
}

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
/** Open a segment file for reading, retrying transient open errors. ENOENT → null. */
async function openSegment(file) {
  try { return await retrying(() => open(file, 'r')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
/**
 * Records of one segment file (recovery.mjs). `intact`: the file is known to decode cleanly (its hour index); otherwise
 * it is read piece by piece: up to its last complete record, past damage, everything dropped counted in `report`.
 */
async function* segmentRead(file, batch, tap, report, intact, skip = 0) {
  const fh = await openSegment(file); if (!fh) return; // removed since listed (retention)
  try { yield* segmentRecords(fh, { batch, tap, report, intact, skip }); } finally { await fh.close().catch(() => {}); } // closed even when the reader stops early (Windows keeps open files locked)
}

export class Recorder {
  constructor(root, { retentionDays = 30, maxBytes = 50 * 1024 ** 3, enabled = true, onSegment = null, onFailure = reportRecorderFailure } = {}) {
    this.root = root; this.retentionDays = retentionDays; this.maxBytes = maxBytes; this.enabled = enabled;
    this.onSegment = onSegment; // called once per segment file created (provenance.mjs writer log; docs/DEFINITIONS.md#recording-provenance)
    this.onFailure = onFailure;
    this.streams = new Map(); // `${source}|${key}` -> {hour, gzip, file}
    this.lines = 0; this.failures = 0; this.errors = []; this.bytesIn = 0; this.lastPrune = 0; this.closing = new Set();
    this.recovered = []; // segments found cut off or damaged by recoverTails (newest last, at most 200)
    this.indexOnClose = true;
  }
  /** Count a failed write and keep its details (the last 20): operation, file, error code. */
  fail(op, file, e) {
    this.failures++;
    const error = { time: Date.now(), op, file, code: e?.code ?? null, message: String(e?.message ?? e) };
    this.errors.push(error);
    if (this.errors.length > 20) this.errors.shift();
    try { this.onFailure?.(error); } catch { reportRecorderFailure(error); }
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
      s = { hour, gzip, file: join(dir, segmentName(hh)), out: null, index: { lines: 0, firstUs: null, lastUs: null, gaps: [], quiet: [], damaged: false, unparsable: 0 }, book: new BookEvents(INDEX_BOOK_EVENTS_MAX), fresh: false };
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
          try { this.onSegment?.({ file: hour.slice(0, 10) + '/' + source + '/' + safe(key) + '/' + segmentName(hh, part), day: hour.slice(0, 10), source, key, hour: hh, part, createdAt: Date.now() }); } catch { /* provenance is never the recorder's failure */ }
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
    ix.lastUs = ix.lastUs == null ? receiveUs : Math.max(ix.lastUs, receiveUs);
    if (message[0] === 'GAP' && ix.gaps.length < 1000) ix.gaps.push(receiveUs);
    s.book.add(message, 0, receiveUs, ix.lines); ix.lines++; // where the books' images are (book-events.mjs: the replay book warm-up finds them here)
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
    if (s.out && s.fresh && this.indexOnClose) await writeHourIndex(s.file, { ...s.index, ...bookFigures(s.book) }).catch(e => this.fail('index', s.file, e));
  }
  async close() {
    const all = [...this.streams.values()].map(s => this.finish(s));
    this.streams.clear();
    await Promise.all([...all, ...this.closing]); this.closing.clear();
  }
  /**
   * Read every segment of the last `days` recording days that has no valid index — what a crash or power loss leaves
   * (the run that wrote it never closed it) — and index it by the recovery rules (recovery.mjs: up to the last complete
   * record, past damage). Each one found not intact is kept in `recovered` and logged; nothing is written to a recording.
   * Segments this recorder is writing are skipped. Returns the reports found by this scan.
   * `turn` (async) is awaited before each file and after each batch of records a scan decodes: the desk passes a turn that
   * waits while a replay seek, open or reopen runs (turns.mjs idleTurn; perf/reopen-desk: a scan of unindexed days shared the
   * event loop, threadpool and disk with the first reopen after a desk start). Same figures, same indexes either way.
   */
  async recoverTails({ days = 7, log = () => {}, now = Date.now(), turn = () => new Promise(r => setImmediate(r)) } = {}) {
    const found = [], since = new Date(now - days * 86400e3).toISOString().slice(0, 10);
    const list = async path => {
      try { return await readdir(path); }
      catch (e) { if (e.code !== 'ENOENT') this.fail('recover-list', path, e); return []; }
    };
    const dayNames = (await list(this.root)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= since).sort();
    for (const day of dayNames) for (const source of await list(join(this.root, day))) {
      for (const inst of await list(join(this.root, day, source))) {
        for (const x of orderSegments(await list(join(this.root, day, source, inst)))) {
          const file = join(this.root, day, source, inst, x.name);
          if ([...this.streams.values()].some(s => s.file === file)) continue; // being written now
          await turn(); // the desk keeps serving between files
          if ([...this.streams.values()].some(s => s.file === file)) continue; // (opened while waiting)
          const info = {}; let idx;
          try { idx = await hourIndex(file, { info, turn }); } catch (e) { this.fail('recover', file, e); continue; }
          if (!idx || !info.scanned || !idx.damaged) continue;
          const item = { time: Date.now(), day, source, key: recordingKey(inst), name: x.name, hour: x.hour, part: x.part, lines: idx.lines, firstUs: idx.firstUs, lastUs: idx.lastUs, bytes: idx.size,
            truncated: Boolean(idx.truncated), torn: idx.torn || 0, unparsable: idx.unparsable || 0, cuts: (idx.cuts || []).length, holes: (idx.holes || []).length, unreadBytes: idx.unreadBytes || 0,
            zeroBytes: idx.zeroBytes || 0, droppedRecords: idx.droppedRecords || 0, recoveredLines: idx.recoveredLines || 0, altered: (idx.altered || []).length };
          found.push(item); this.recovered.push(item); if (this.recovered.length > 200) this.recovered.shift();
          log('[desk] recording recovered: ' + recoveryText(item));
        }
      }
    }
    return found;
  }
  /** Days, sources and instruments available for replay. */
  async catalog() {
    const out = [];
    let days = []; try { days = (await readdir(this.root)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return out; }
    for (const day of days) for (const source of await readdir(join(this.root, day)).catch(() => [])) {
      for (const inst of await readdir(join(this.root, day, source)).catch(() => [])) {
        const segments = orderSegments(await readdir(join(this.root, day, source, inst)).catch(() => []));
        let bytes = 0; for (const x of segments) bytes += (await stat(join(this.root, day, source, inst, x.name))).size;
        out.push({ day, source, instrument: recordingKey(inst), hours: [...new Set(segments.map(x => x.name.slice(0, 2)))], segments: segments.length, bytes });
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

/** A segment's book events for its hour index (book-events.mjs): the list, or only the overflow mark when it ran over. */
function bookFigures(ev) { return ev.overflow ? { bookVersion: BOOK_EVENTS_VERSION, bookOverflow: true } : { bookVersion: BOOK_EVENTS_VERSION, book: ev.events }; }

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
/**
 * Records of one segment file in batches. A file cut off by a crash is read up to its last complete record; reading
 * resumes after damage inside the file; dropped lines are counted (recovery.mjs). `report` receives the figures.
 */
export async function* readSegmentBatches(file, batch = 4096, tap = null, report = newReport()) {
  const idx = await hourIndex(file); if (!idx) return; // removed since listed
  yield* segmentRead(file, batch, tap, report, !idx.damaged);
}
/**
 * How many of a segment's records have a receive time in [fromUs, toUs]: what a replay's reader takes from a segment of a
 * partial hour at its range's edge (readRangeBatches reads such a segment record by record and keeps those). `idx` is the
 * segment's hour index (its size and modification time key the cached count). Used to find which segment a replay
 * position falls inside (DeskService.indexSegmentsFor). Read once per file, size, modification time and range (cached).
 */
export async function linesInRange(file, idx, fromUs, toUs) {
  if (!idx?.lines) return 0;
  const ck = file + '|' + idx.size + '|' + idx.mtimeMs + '|' + fromUs + '|' + toUs, hit = rangeCounts.get(ck);
  if (hit != null) return hit;
  let n = 0;
  for await (const lines of readSegmentBatches(file)) for (const l of lines) if (l[0] >= fromUs && l[0] <= toUs) n++;
  if (rangeCounts.size >= 4096) rangeCounts.clear();
  rangeCounts.set(ck, n);
  return n;
}
const rangeCounts = new Map();
/** Async iterator over recorded lines [receiveUs, ...message] for one instrument/day. */
export async function* readRecorded(root, day, source, key, fromHour = 0, toHour = 23) {
  for await (const lines of readRecordedBatches(root, day, source, key, fromHour, toHour)) yield* lines;
}

/** Path of one recorded hour file. */
export function hourFile(root, day, source, key, hour) { return join(root, day, source, safe(key), String(hour).padStart(2, '0') + '.ndjson.gz'); }
/** Hours whose listings and indexes rangeCoverage / cutIntervals read at once (perf/seek-under-load). */
const COVERAGE_BATCH = 72; // (72: cutIntervals' three days in one batch; perf/reopen-desk — fewer dependent waits, same order of use)
/** First/last receive time inside a range of a segment cut by the range edge, per file size, modification time and range. */
const edgeScans = new Map();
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
 * - recovery: for each damaged segment read by the recovery rules (recovery.mjs), what was read and what was dropped;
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
  const t0 = performance.now(), ck = root + '|' + source + '|' + key + '|' + fromUs + '|' + toUs, early = coverageAhead.get(ck);
  if (early) coverageAhead.delete(ck);
  const out = early && performance.now() - early.at < COVERAGE_AHEAD_MS ? await early.result : await coverageOf(root, source, key, fromUs, toUs);
  for (const w of readWatchers) w.coverage[key] = { ms: Math.round(performance.now() - t0), prefetched: Boolean(early) };
  return out;
}
/**
 * Start the coverage walks of a replay's instruments now, all at once, for the session that opens next (perf/reopen-desk2):
 * ReplaySession.openReaders walks them one instrument after another after its readers' first batches — twelve chains of
 * dependent listings and index reads, each step a whole event-loop iteration while the desk is busy (at a start). Each
 * result is taken by the first rangeCoverage call for that instrument and range within COVERAGE_AHEAD_MS (else computed
 * then, as before); release() drops what was not taken. The same function computes it, a little earlier.
 */
export function prefetchCoverage(root, source, keys, fromUs, toUs) {
  const mine = [];
  for (const key of keys) {
    const ck = root + '|' + source + '|' + key + '|' + fromUs + '|' + toUs;
    if (coverageAhead.has(ck)) continue;
    const result = coverageOf(root, source, key, fromUs, toUs); result.catch(() => {});
    coverageAhead.set(ck, { at: performance.now(), result }); mine.push([ck, result]);
  }
  return { release() { for (const [ck, result] of mine) if (coverageAhead.get(ck)?.result === result) coverageAhead.delete(ck); } };
}
const coverageAhead = new Map(), COVERAGE_AHEAD_MS = 60_000;
async function coverageOf(root, source, key, fromUs, toUs) {
  const present = [], quiet = [], gaps = [], damaged = [], unreadable = [], uncertain = [], recovery = [];
  let firstUs = null, lastUs = null, prevLast = null, prevHour = null;
  const addQuiet = (a, b) => { const from = Math.max(a, fromUs), to = Math.min(b, toUs); if (to - from >= QUIET_US) quiet.push({ fromUs: from, toUs: to }); };
  // The hours' listings and indexes are read COVERAGE_BATCH hours at a time and used below in hour order, as when they were
  // read one after another (perf/seek-under-load: a replay's session open walks twelve instruments' days this way, each
  // listing and index read a step that waited an event-loop iteration behind live work). Same result.
  const starts = hourStarts(fromUs, toUs), read = [];
  for (let i = 0; i < starts.length; i += COVERAGE_BATCH) read.push(...await Promise.all(starts.slice(i, i + COVERAGE_BATCH).map(async h => {
    const iso = new Date(h / 1000).toISOString(), hh = Number(iso.slice(11, 13));
    let segments;
    try { segments = await hourSegments(root, iso.slice(0, 10), source, key, hh); } catch (e) { return { h, error: e }; }
    return { h, segments, idxs: await Promise.all(segments.map(seg => hourIndex(seg.file).then(idx => ({ idx }), error => ({ error })))) };
  })));
  for (const { h, segments, idxs, error } of read) {
    if (error) { const e = error; unreadable.push({ hourUs: h, part: null, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; } // folder exists but could not be listed
    let counted = false;
    const whole = h >= fromUs && h + 3600e6 - 1 <= toUs;
    for (const [k, seg] of segments.entries()) {
      if (idxs[k].error) { const e = idxs[k].error; unreadable.push({ hourUs: h, part: seg.part, file: seg.name, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; } // exists but could not be read: neither present nor missing
      const idx = idxs[k].idx;
      if (!idx) continue; // removed since listed
      if (!counted) { present.push(h); counted = true; }
      let first = idx.firstUs, last = idx.lastUs;
      if (idx.lines && !whole) { // a segment cut by the range edge: find its first/last line inside the range
        // (kept per file size, modification time and range: a range starting inside an hour — the acceptance harness's — read
        // and parsed its whole first hour at every session open: every seek that opens a session, every reopen)
        const ck = seg.file + '|' + idx.size + '|' + idx.mtimeMs + '|' + fromUs + '|' + toUs, hit = edgeScans.get(ck);
        if (hit) ({ first, last } = hit);
        else {
          first = null; last = null;
          try { for await (const lines of readSegmentBatches(seg.file)) for (const l of lines) if (l[0] >= fromUs && l[0] <= toUs) { if (first == null) first = l[0]; last = last == null ? l[0] : Math.max(last, l[0]); } }
          catch (e) { unreadable.push({ hourUs: h, part: seg.part, file: seg.name, code: e.code ?? null, message: String(e.message ?? e) }); prevLast = null; continue; }
          if (Number.isFinite(idx.size) && Number.isFinite(idx.mtimeMs)) { if (edgeScans.size >= 4096) edgeScans.clear(); edgeScans.set(ck, { first, last }); }
        }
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
      if (idx.damaged || idx.unparsable) {
        damaged.push({ hourUs: h, part: seg.part, file: seg.name, unreadableLines: idx.unparsable, truncated: Boolean(idx.recovery ? idx.endCut : idx.damaged) });
        // What the recovery rules read and dropped (recovery.mjs): records read, torn records dropped, cut-off members read
        // past, damaged regions and their unreadable/zero bytes, records dropped with damaged pieces, records read after
        // damage, checksum mismatch.
        if (idx.recovery) recovery.push({ hourUs: h, part: seg.part, file: seg.name, lines: idx.lines, torn: idx.torn || 0, cuts: (idx.cuts || []).length, holes: (idx.holes || []).length,
          unreadBytes: idx.unreadBytes || 0, zeroBytes: idx.zeroBytes || 0, droppedRecords: idx.droppedRecords || 0, recoveredLines: idx.recoveredLines || 0, altered: (idx.altered || []).length > 0 });
      }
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
    quiet: quiet.sort((a, b) => a.fromUs - b.fromUs), gaps, damaged, uncertain, unreadable, recovery };
}
/**
 * Intervals after cut-off segments that overlap [fromUs, toUs] (see rangeCoverage.uncertain). The boundaries
 * come from every segment's own index (whole-segment first/last receipt) over the range and a day either side,
 * in recorded order; segments that cannot be read are left out of the search (they are reported as unreadable).
 */
async function cutIntervals(root, source, key, fromUs, toUs) {
  const DAY = 86400e6, timeline = [], out = [];
  // Read COVERAGE_BATCH hours at a time, used in hour order (as rangeCoverage: the same timeline as one after another).
  const starts = hourStarts(fromUs - DAY, toUs + DAY);
  for (let i = 0; i < starts.length; i += COVERAGE_BATCH) {
    const hours = await Promise.all(starts.slice(i, i + COVERAGE_BATCH).map(async h => {
      const iso = new Date(h / 1000).toISOString();
      let segments; try { segments = await hourSegments(root, iso.slice(0, 10), source, key, Number(iso.slice(11, 13))); } catch { return []; }
      return Promise.all(segments.map(async seg => { let idx; try { idx = await hourIndex(seg.file); } catch { return null; }
        return idx ? { hourUs: h, part: seg.part, file: seg.name, lines: idx.lines, firstUs: idx.firstUs, lastUs: idx.lastUs, cut: idx.recovery ? Boolean(idx.endCut) : idx.damaged, inner: idx.cutTimes || [] } : null; }));
    }));
    for (const list of hours) for (const x of list) if (x) timeline.push(x);
  }
  for (const [k, seg] of timeline.entries()) {
    // Inside a recovered segment: each place reading did not continue (a cut-off member read past, a damaged region).
    for (const c of seg.inner) {
      const lo = Math.max(c.beforeUs ?? -Infinity, fromUs), hi = Math.min(c.afterUs, toUs);
      if (lo < hi) out.push({ hourUs: seg.hourUs, part: seg.part, file: seg.file, fromUs: lo, toUs: hi, lostFromUs: c.beforeUs, resumedUs: c.afterUs, inside: true,
        startsBeforeRange: c.beforeUs == null || c.beforeUs < fromUs, endsAfterRange: c.afterUs > toUs });
    }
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
export function readRangeBatches(root, source, key, fromUs, toUs, batch = 4096, skip = 0, progress = { skipped: 0 }, trace = null) {
  const it = rangeBatches(root, source, key, fromUs, toUs, batch, skip, progress, trace);
  return readWatchers.size ? watchedReader(key, it, progress, [...readWatchers]) : it;
}
/** A reader timed for watchReads: how long until its first batch (or its end), and how it resumed. */
async function* watchedReader(key, it, progress, list) {
  const t0 = performance.now(); let first = true;
  const note = () => { if (!first) return; first = false; const x = { firstMs: Math.round(performance.now() - t0), skipped: progress.skipped, indexed: progress.indexed || 0, counted: progress.counted || 0, partial: progress.partialSegments || 0 }; for (const w of list) w.readers[key] = x; };
  try { for await (const b of it) { note(); yield b; } } finally { note(); }
}
const readWatchers = new Set();
/**
 * Watch the recording reads that start from now (diagnostics: where a replay open's time goes). stop() → { readers:
 * { key: { firstMs, skipped, indexed, counted, partial } } — each reader's time to its first batch and how it resumed —,
 * coverage: { key: { ms, prefetched } } }. Readers and coverage walks of any replay opened meanwhile are included.
 */
export function watchReads() {
  const w = { readers: {}, coverage: {} }; readWatchers.add(w);
  return { stop() { readWatchers.delete(w); return w; } };
}
async function* rangeBatches(root, source, key, fromUs, toUs, batch, skip, progress, trace) {
  // While a resume skips whole hours, the listings and saved indexes of the hours ahead are read SKIP_PREFETCH hours at a
  // time (perf/reopen-desk: one hour after another, a resume into the afternoon was ~50 dependent waits per instrument,
  // each a whole event-loop iteration while the desk was busy at a start). They are used, in hour order as before, only for
  // an hour still being skipped when it is reached; any other hour is listed when it is reached. A segment without a valid
  // saved index is indexed when it is reached, as before (never by the read-ahead).
  const starts = hourStarts(fromUs, toUs), ahead = new Map();
  const readAhead = from => {
    for (const h of starts.slice(from, from + SKIP_PREFETCH)) {
      if (ahead.has(h) || !(h >= fromUs && h + 3600e6 - 1 <= toUs)) continue;
      const iso = new Date(h / 1000).toISOString();
      const got = hourSegments(root, iso.slice(0, 10), source, key, Number(iso.slice(11, 13)))
        .then(async segments => ({ segments, idxs: await Promise.all(segments.map(seg => hourIndex(seg.file, { scan: false }).catch(() => undefined))) }));
      got.catch(() => {}); ahead.set(h, got);
    }
  };
  for (const [hi, h] of starts.entries()) {
    const iso = new Date(h / 1000).toISOString(), hh = Number(iso.slice(11, 13));
    const whole = h >= fromUs && h + 3600e6 - 1 <= toUs;
    let pre = null;
    if (skip > 0 && whole) { if (!ahead.has(h)) readAhead(hi); pre = await ahead.get(h); }
    ahead.delete(h);
    const segments = pre ? pre.segments : await hourSegments(root, iso.slice(0, 10), source, key, hh);
    trace?.listing(key, h, segments.map(x => x.name));
    for (const [k, seg] of segments.entries()) {
      if (skip > 0 && whole) {
        const known = pre?.idxs[k], idx = known !== undefined ? known : await hourIndex(seg.file);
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
          // No seek index: the segment is decoded from its start, but the lines up to the skip are only counted, not
          // decoded to text or parsed (every line of an intact segment without unparsable lines is a record; the hour
          // index says so). perf/replay-seek-budgets: parsing them was most of a resume's time.
          const n = skip, report = newReport(); skip = 0;
          report.skipDone = k => { progress.skipped += k; progress.counted = (progress.counted || 0) + 1; };
          yield* segmentRead(seg.file, batch, trace?.segment(key, h, seg.name, seg.part), report, true, n);
          continue;
        } else if (idx.damaged) {
          // A damaged segment (read piece by piece): its piece index starts the piece reader at its last restart point
          // before the skip (seek-index.mjs, segmentFromPieces); the same records as reading it from its start.
          const px = await readPieceIndex(root, iso.slice(0, 10), source, key, seg.name, seg.file, idx.lines);
          if (px) {
            const n = skip; skip = 0; progress.skipped += n; progress.indexed = (progress.indexed || 0) + 1; progress.pieces = (progress.pieces || 0) + 1;
            yield* segmentFromPieces(seg.file, px, n, batch, trace?.segment(key, h, seg.name, seg.part), progress);
            continue;
          }
        }
      }
      if (skip > 0) progress.partialSegments = (progress.partialSegments || 0) + 1; // a skip through a segment read line by line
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
  constructor(inherited = null) { this.inherited = inherited; this.listings = []; this.reads = []; this.derived = []; }
  listing(key, hourUs, names) { this.listings.push({ key, hourUs, names: [...names] }); }
  /**
   * The state also depends on what `identity` says was read (a day keyframe a book warm-up carried its books over from:
   * book-warmup.mjs): its listings and segments join this trace's (its derived entries do not — the warm-up notes its own).
   */
  inherit(identity) {
    const i = this.inherited || { version: 1, listings: [], segments: [], derived: [] };
    this.inherited = { version: 1, listings: [...i.listings, ...identity.listings], segments: [...i.segments, ...identity.segments], derived: [...(i.derived || [])] };
  }
  /** A derived entry (a book warm-up's outcome, book-warmup.mjs): kept with the identity, checked by verifyWarmups. */
  note(entry) { this.derived.push(entry); }
  /** The derived entries (inherited and own), without a snapshot's copies of the reads. */
  notes() { return [...(this.inherited?.derived || []), ...this.derived]; }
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
    const derived = [];
    for (const d of this.notes()) add(derived, d, 'D' + JSON.stringify(d));
    // A fixed order (instrument, hour, part; a stable sort keeps what one segment's entries were in): readers that open
    // together (ReplaySession.openReaders) record in no particular order.
    const order = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.hourUs - b.hourUs || (a.part ?? 0) - (b.part ?? 0));
    listings.sort(order); segments.sort(order); derived.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : (a.fromUs ?? 0) - (b.fromUs ?? 0)));
    return { version: 1, listings, segments, ...(derived.length ? { derived } : {}) };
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
const VERIFY_BATCH = 128;
export async function verifyReadIdentity(root, source, identity, cache = null) {
  if (!identity || identity.version !== 1) return 'checkpoint has no recording fingerprints (older format): rebuilt by replay';
  const changed = 'recording changed since the checkpoint', dirOf = (key, hourUs) => join(root, new Date(hourUs / 1000).toISOString().slice(0, 10), source, safe(key));
  // Listings and stats a batch at a time (perf/seek-under-load: one after another, a full day of twelve instruments was ~400
  // dependent steps, each waiting a whole event-loop iteration behind live work). Same verdict: every check must pass.
  const batched = async (list, check) => { for (let i = 0; i < list.length; i += VERIFY_BATCH) if ((await Promise.all(list.slice(i, i + VERIFY_BATCH).map(check))).some(ok => !ok)) return false; return true; };
  const listed = await batched(identity.listings, async l => {
    const iso = new Date(l.hourUs / 1000).toISOString();
    const now = await hourSegments(root, iso.slice(0, 10), source, l.key, Number(iso.slice(11, 13))).catch(() => null);
    return !(!now || now.length !== l.names.length || now.some((x, i) => x.name !== l.names[i]));
  });
  if (!listed) return changed;
  const order = x => x.hourUs + x.part, lastRead = new Map(); // part numbers are far below an hour in µs
  for (const x of identity.segments) if (x.bytes > 0) lastRead.set(x.key, Math.max(lastRead.get(x.key) ?? -Infinity, order(x)));
  const hashes = [];
  const statted = await batched(identity.segments, async x => {
    const file = join(dirOf(x.key, x.hourUs), x.name), st = await stat(file).catch(() => null);
    if (!st || st.size < x.bytes) return false;
    if (x.complete && st.size > x.bytes && order(x) < (lastRead.get(x.key) ?? -Infinity)) return false; // grew before data already applied
    // cache (optional): prefixes already verified while the file kept the same size and modification time
    const ck = file + '|' + x.bytes, hit = cache?.get(ck);
    if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs && hit.sha256 === x.sha256) return true;
    hashes.push({ file, x, st, ck });
    return true;
  });
  if (!statted) return changed;
  // The prefixes are hashed a few at a time, off the event loop where Web Crypto is there (perf/replay-seek-budgets: a
  // full day's 600 MB took a second one after another on the main thread). Same verdict: every prefix must match.
  let bad = false, next = 0;
  const one = async () => {
    while (!bad && next < hashes.length) {
      const { file, x, st, ck } = hashes[next++];
      if (await prefixHashOffThread(file, x.bytes) !== x.sha256) { bad = true; return; }
      cache?.set(ck, { size: st.size, mtimeMs: st.mtimeMs, sha256: x.sha256 });
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, hashes.length) }, one));
  return bad ? changed : null;
}
/** prefixHash, read whole and digested on the threadpool (Web Crypto) when available; prefixes over 256 MB are streamed. */
async function prefixHashOffThread(file, size) {
  if (!globalThis.crypto?.subtle || size > 256 * 1024 * 1024) return prefixHash(file, size);
  let fh = null;
  try {
    fh = await open(file, 'r'); const buf = Buffer.allocUnsafe(size); let got = 0;
    while (got < size) { const { bytesRead } = await fh.read(buf, got, size - got, got); if (!bytesRead) break; got += bytesRead; }
    if (got !== size) return null;
    return Buffer.from(await globalThis.crypto.subtle.digest('SHA-256', buf)).toString('hex');
  } catch { return null; } finally { await fh?.close().catch(() => {}); }
}
/** Hours whose listings and saved indexes a resume reads ahead while it skips (readRangeBatches). */
const SKIP_PREFETCH = 24;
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
/** Stamp on hour indexes written by this code: an "intact" index without it is from older code (hourIndex). */
export const INTACT_CHECK = 1;


/**
 * Scan one segment file: { lines, firstUs, lastUs, gaps: [µs of GAP messages], quiet: [{fromUs,toUs}], damaged, unparsable },
 * plus, for a damaged file, its recovery figures (recoveryFigures: truncated, torn, unreadBytes, holes, recoveredLines).
 * Counted exactly as the reader counts (the same decoder): a line that is not a record is skipped by both.
 */
export async function scanHour(file, { turn = null } = {}) {
  const scan = async intact => {
    const out = { lines: 0, firstUs: null, lastUs: null, gaps: [], quiet: [], damaged: false, unparsable: 0 }, report = newReport(), book = new BookEvents(INDEX_BOOK_EVENTS_MAX);
    for await (const records of segmentRead(file, 4096, null, report, intact)) {
      if (turn) await turn(); // (Recorder.recoverTails: background work that waits for foreground operations)
      for (const m of records) {
        const t = m[0];
        if (out.lastUs != null && t - out.lastUs >= QUIET_US) out.quiet.push({ fromUs: out.lastUs, toUs: t });
        if (out.firstUs == null) out.firstUs = t;
        out.lastUs = out.lastUs == null ? t : Math.max(out.lastUs, t);
        if (m[1] === 'GAP' && out.gaps.length < 1000) out.gaps.push(t);
        book.add(m, 1, t, out.lines); out.lines++;
      }
    }
    out.damaged = report.damaged; out.unparsable = report.unparsable; Object.assign(out, bookFigures(book));
    return { out, report };
  };
  // A clean gunzip of the whole file is the intact case; anything else is read piece by piece (the reader's rule too).
  let { out, report } = await scan(true);
  if (!report.bytes && !(await stat(file).then(() => true, () => false))) return null; // removed since listed
  if (report.damaged) ({ out, report } = await scan(false));
  return { ...(report.recovered || out.unparsable ? { ...out, ...recoveryFigures(report) } : out), checked: INTACT_CHECK };
}

/** One line for server.log about a recovered segment (Recorder.recoverTails). */
export function recoveryText(x) {
  const parts = [x.day + ' ' + x.source + ' ' + x.key + ' ' + x.name + ': ' + x.lines + ' records read'];
  if (x.truncated) parts.push('cut off at its end' + (x.torn ? ' (the torn last record dropped)' : ''));
  if (x.cuts) parts.push(x.cuts + ' cut-off member(s) followed by a later one (read on)');
  if (x.holes) parts.push(x.holes + ' damaged region(s), ' + x.unreadBytes + ' bytes not readable' + (x.zeroBytes ? ' (' + x.zeroBytes + ' zero bytes: power-loss fill)' : ''));
  if (x.droppedRecords) parts.push(x.droppedRecords + ' records in damaged pieces dropped');
  if (x.recoveredLines) parts.push(x.recoveredLines + ' records read after the damage');
  if (x.altered) parts.push('checksum mismatch: contents may be altered');
  if (x.unparsable && !x.torn) parts.push(x.unparsable + ' unreadable lines dropped');
  return parts.join('; ');
}
/** The index sidecar of a segment file. Only a segment name has one: anything else would name the file itself (never written over). */
function sidecarOf(file) { return /\.ndjson\.gz$/.test(file) ? file.replace(/\.ndjson\.gz$/, '.idx.json') : null; }
/** Save an index for a closed hour file, stamped with the file's current size and time. */
export async function writeHourIndex(file, figures) {
  const side = sidecarOf(file); if (!side) throw Error('not a recording segment: ' + file);
  const st = await retrying(() => stat(file)), temp = side + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify({ version: INDEX_VERSION, size: st.size, mtimeMs: st.mtimeMs, ...figures, checked: INTACT_CHECK })); await retrying(() => rename(temp, side)); }
  catch (e) { await unlink(temp).catch(() => {}); throw e; }
}
/** The index for one hour file (from its sidecar when still valid, otherwise scanned and saved). Null when the file does not exist. */
export async function hourIndex(file, { write = true, info = null, turn = null, scan = true } = {}) {
  // Only "no such file" means the hour was not recorded; any other error (after retries) is thrown,
  // so an unreadable hour is never reported as unrecorded.
  // The sidecar is read while the file is statted (one wait instead of two: a replay's open walks hundreds of these, each
  // a step behind whatever else the event loop is doing; perf/reopen-desk). It is checked against the stat as before.
  const side = sidecarOf(file);
  const text = side ? readFile(side, 'utf8') : Promise.reject(Error('not a segment')); text.catch(() => {});
  const st = await retrying(() => stat(file)).catch(e => { if (e.code === 'ENOENT') return null; throw e; }); if (!st) return null;
  // Windows can report a directory as size zero; it must not be indexed as an empty recording instead of reported.
  if (!st.isFile()) throw Object.assign(Error('recording segment is not a regular file: ' + file), { code: st.isDirectory() ? 'EISDIR' : 'EINVAL' });
  try {
    const idx = JSON.parse(await text);
    // A damaged segment's figures depend on the recovery rules: an index from older rules is rebuilt (recovery.mjs).
    if (idx.version === INDEX_VERSION && idx.size === st.size && idx.mtimeMs === st.mtimeMs && (!(idx.damaged || idx.unparsable) || idx.recovery === RECOVERY_VERSION)) {
      if (idx.damaged || idx.unparsable || idx.checked === INTACT_CHECK) return idx;
      // An "intact" index without the check stamp was written by older code, whose reader missed bytes after a complete
      // final member. Stale (rescanned once below, then rewritten) when the file ends in a power-loss zero fill (its last
      // 32 bytes are zero); otherwise it is stamped as checked (docs/LIVE_PROTOCOL.md#recording-recovery).
      if (!(await zeroTail(file, st.size))) {
        const stamped = { ...idx, checked: INTACT_CHECK };
        if (write) await saveIndex(file, side, st, stamped);
        return stamped;
      }
      if (info) info.stale = true;
    }
  } catch { /* missing or unreadable sidecar: rebuild */ }
  if (!scan) return undefined; // (scan: false — only a valid sidecar is wanted: undefined when there is none)
  const scanned = await scanHour(file, { turn }); if (!scanned) return null; // removed since the stat (retention)
  if (info) info.scanned = true;
  const idx = { version: INDEX_VERSION, size: st.size, mtimeMs: st.mtimeMs, ...scanned };
  if (write) await saveIndex(file, side, st, idx);
  return idx;
}
/** Write an hour index while the file is still the one it describes (the index is a cache: on failure, rebuilt next time). */
async function saveIndex(file, side, st, idx) {
  const after = await stat(file).catch(() => null);
  if (!after || after.size !== st.size || after.mtimeMs !== st.mtimeMs) return;
  const temp = side + '.' + randomUUID() + '.tmp';
  try { await writeFile(temp, JSON.stringify(idx)); await retrying(() => rename(temp, side)); } catch { await unlink(temp).catch(() => {}); }
}
/** True when a file's last 32 bytes (all of it when shorter) are zero bytes: recovery.mjs's power-loss fill. */
async function zeroTail(file, size) {
  if (!size) return false;
  const n = Math.min(32, size), fh = await open(file, 'r');
  try { const buf = Buffer.alloc(n); const { bytesRead } = await fh.read(buf, 0, n, size - n); return bytesRead === n && buf.every(b => b === 0); }
  finally { await fh.close().catch(() => {}); }
}
