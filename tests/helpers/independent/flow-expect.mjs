// Independent expected values for the acceptance/flow suite (archive/process-2026-11/acceptance-robot/scripts/checks/flow.mjs): DOM, tape, heatmap,
// MBO and order-flow rows (archive/process-2026-11/ACCEPTANCE.md F10–F13, E rows). Written from the documented rules — docs/LIVE_PROTOCOL.md
// (bridge lines), docs/TAPE.md, docs/DOM.md, docs/HEATMAP.md, docs/DEFINITIONS.md — and imports nothing from server/ or
// src/. The recording is read by ./recording.mjs (segment order, gzip members) and streamed here line by line, so a full
// day of market-by-order lines never has to be held in memory.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { segmentOrder, decodeSegment, decodeSegmentFile, folderOf } from './recording.mjs';
import { toTick } from './expect.mjs';

const TYPE = /^\[\s*-?[\d.e+]+\s*,\s*"([A-Z]+)"/;
const daysFor = (fromUs, toUs) => { const out = []; for (let d = Math.floor(fromUs / 86400e6) - 1; d <= Math.floor(toUs / 86400e6) + 1; d++) out.push(new Date(d * 86400e3).toISOString().slice(0, 10)); return out; };

/**
 * Stream every record [receiveUs, TYPE, …] of one instrument with fromUs ≤ receiveUs ≤ toUs, in recorded order, to `fn`
 * (only `types` when given). Returns { segments, records, damaged[] }.
 */
export async function streamRecords(store, { source, key, fromUs, toUs, types = null }, fn) {
  const want = types ? new Set(types) : null, out = { segments: 0, records: 0, damaged: [] };
  for (const day of daysFor(fromUs, toUs)) {
    const dir = join(store, day, source, folderOf(key));
    let names; try { names = await readdir(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const seg of segmentOrder(names)) {
      const hourStart = Date.parse(day + 'T' + String(seg.hour).padStart(2, '0') + ':00:00Z') * 1000;
      if (hourStart > toUs || hourStart + 3600e6 <= fromUs) continue;
      const d = await decodeSegment(await readFile(join(dir, seg.name)), line => {
        if (want) { const m = TYPE.exec(line); if (m && !want.has(m[1])) return; }
        let r; try { r = JSON.parse(line); } catch { return; }
        if (!Array.isArray(r) || typeof r[0] !== 'number' || r[0] < fromUs || r[0] > toUs) return;
        out.records++; fn(r);
      });
      out.segments++; if (!d.complete) out.damaged.push({ file: day + '/' + seg.name, error: d.error, torn: d.torn });
    }
  }
  return out;
}

/**
 * The replay book warm-up (docs/LIVE_PROTOCOL.md#replay-book-warmup and #book-warmup-chain), from the documented definition: a
 * replay market holds, at its range start, the books a replay run through from the latest image would hold there — any number
 * of days back, as far as the instrument is recorded (the desk gets them from its day keyframes; here they are streamed from
 * the recording itself, which may take long for a busy day but holds only the books in memory). The market-by-price image: the
 * latest applied QI (rows or rp 0) before the range start. The market-by-order rebuild start: the latest first image entry
 * (D op I) after a DE, an INC or an HTO subscribe / reconnect, or a GAP itself (an image entry with none of these before it in
 * what is recorded does not count). Streams fn(record, mbp, mbo) for every QI / Q / BB / D / DE / GAP record from the earlier
 * of the two up to the first record received at or after `fromUs` (mbp / mbo: the record is at or after that book's image).
 * Returns { mbp, mbo } (receive µs or null). `lookbackUs` limits the search (the v17 desk rule was 24 h; default: none).
 */
export async function streamWarmup(store, { source, key, fromUs, lookbackUs = Infinity }, fn) {
  const floor = fromUs - lookbackUs, segs = [], lastDay = new Date(Math.floor((fromUs - 1) / 86400e6) * 86400e3).toISOString().slice(0, 10);
  const firstDay = Number.isFinite(floor) ? new Date(Math.floor(floor / 86400e6) * 86400e3).toISOString().slice(0, 10) : '';
  const days = (await readdir(store).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= firstDay && d <= lastDay).sort(); // every recorded day up to the range start
  for (const day of days) {
    const dir = join(store, day, source, folderOf(key));
    let names; try { names = await readdir(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const seg of segmentOrder(names)) {
      const hourStart = Date.parse(day + 'T' + String(seg.hour).padStart(2, '0') + ':00:00Z') * 1000;
      if ((Number.isFinite(floor) && hourStart + 3600e6 <= Math.floor(floor / 3600e6) * 3600e6) || hourStart >= fromUs) continue;
      segs.push(join(dir, seg.name));
    }
  }
  // Each segment's lines that matter for where images are: [line, receiveUs, kind] (kind I: an image entry).
  const KINDS = /^\[(\d+),"(D|DE|GAP|INC|HTO|QI)",/, IMAGE = /^\[\d+,"D","[^"]*","I",/;
  const marks = async file => {
    const out = []; let n = 0;
    await decodeSegmentFile(file, line => {
      const i = n++, m = KINDS.exec(line); if (!m) return;
      const us = Number(m[1]); if (us >= fromUs) return;
      if (m[2] === 'D') { if (IMAGE.test(line)) out.push([i, us, 'I']); return; }
      const r = JSON.parse(line);
      if (m[2] === 'HTO') { if (r[3] === 'subscribe' || r[3] === 'reconnect') out.push([i, us, 'S']); return; }
      if (m[2] === 'QI') { if (r[3] === 0 || (r[5] || []).some(x => x[0] != null) || (r[6] || []).some(x => x[0] != null)) out.push([i, us, 'Q']); return; }
      out.push([i, us, m[2] === 'DE' ? 'E' : m[2] === 'GAP' ? 'G' : 'S']);
    });
    return out;
  };
  const seen = new Map(); let mbp = null, mbo = null;
  for (let k = segs.length - 1; k >= 0 && !(mbp && mbo); k--) {
    seen.set(k, await marks(segs[k]));
    if (!mbp) { const q = seen.get(k).filter(x => x[2] === 'Q' && x[1] >= floor).at(-1); if (q) mbp = [k, q[0], q[1]]; }
    if (!mbo) { // forward over what was read, the state unknown at its start
      let state = null, best = null;
      for (let j = k; j < segs.length; j++) for (const [i, us, c] of seen.get(j) || []) {
        if (c === 'Q') continue;
        if (c === 'I') { if (state === 'out' && us >= floor) best = [j, i, us]; state = 'in'; }
        else if (c === 'G') { if (us >= floor) best = [j, i, us]; state = 'in'; }
        else state = 'out';
      }
      mbo = best;
    }
  }
  if (!mbp && !mbo) return { mbp: null, mbo: null };
  const after = (p, j, i) => p != null && (j > p[0] || (j === p[0] && i >= p[1]));
  const first = Math.min(mbp ? mbp[0] : Infinity, mbo ? mbo[0] : Infinity), BOOK = /^\[(\d+),"(QI|Q|BB|D|DE|GAP)",/;
  let done = false;
  for (let j = first; j < segs.length && !done; j++) {
    let n = 0;
    await decodeSegmentFile(segs[j], line => {
      const i = n++; if (done) return;
      const m = /^\[(\d+),/.exec(line); if (m && Number(m[1]) >= fromUs) { done = true; return; }
      const b = BOOK.exec(line); if (!b) return;
      const p = after(mbp, j, i), o = after(mbo, j, i); if (!p && !o) return;
      fn(JSON.parse(line), p, o);
    });
  }
  return { mbp: mbp ? mbp[2] : null, mbo: mbo ? mbo[2] : null };
}

/**
 * The two books from the documented lines (docs/LIVE_PROTOCOL.md, docs/DOM.md, docs/handoff/2026-10-22-server-residuals.md):
 * - market by price: `QI` (rp 0 or rows) replaces the book; `Q` sets a level (size 0 removes); after a `GAP` level updates
 *   are dropped until the next `QI`;
 * - market by order: `D` ops I image (only while rebuilding; an order a live update touched during the rebuild keeps the
 *   live update), N new, C change, X delete; size −1 = not supplied (previous size kept); the first `D` starts a rebuild,
 *   `DE` ends it (rp ≠ 0: error); a `GAP` starts a new rebuild;
 * - `BB` best bid / offer (price null = side empty).
 * While rebuilding, an image entry is skipped for an order a live update touched (TradeDesk's rule, docs/LIVE_PROTOCOL.md,
 * re-derived here): a resting order was touched unless its entry came from an image entry; an order no longer resting was
 * touched when it was deleted within 60 s of the book's clock (source time) and among the last 262,144 deletions — memory
 * bounded by the book, not the session (a full MBO day overflowed a Set / Map of every id: looks day scan, October 24).
 */
export class Books {
  constructor(tickSize) {
    this.tick = p => toTick(p, tickSize);
    this.bids = new Map(); this.asks = new Map(); this.bidN = new Map(); this.askN = new Map(); this.mbpReady = false; this.wait = false;
    this.orders = new Map(); this.mboState = 'empty'; this.clock = 0; this.forgetTouched();
    this.bbo = { bid: null, bidSize: 0, ask: null, askSize: 0 };
    this.updates = 0;
  }
  apply(r) {
    switch (r[1]) {
      case 'QI': {
        const bids = (r[5] || []).filter(x => x[0] != null), asks = (r[6] || []).filter(x => x[0] != null);
        if (r[3] === 0 || bids.length || asks.length) {
          this.bids.clear(); this.asks.clear(); this.bidN.clear(); this.askN.clear();
          for (const [p, s, n] of bids) if (s > 0) { this.bids.set(this.tick(p), s); this.bidN.set(this.tick(p), n || 0); }
          for (const [p, s, n] of asks) if (s > 0) { this.asks.set(this.tick(p), s); this.askN.set(this.tick(p), n || 0); }
          this.mbpReady = true; this.wait = false;
        }
        return;
      }
      case 'Q': {
        if (r[4] == null) return;
        this.updates++; // a book update (heat column `e`), counted even while the book waits for its image
        if (this.wait) return;
        const t = this.tick(r[4]), [lv, n] = r[3] === 'A' ? [this.asks, this.askN] : [this.bids, this.bidN];
        if (r[5] > 0) { lv.set(t, r[5]); n.set(t, r[6] || 0); } else { lv.delete(t); n.delete(t); }
        this.mbpReady = true; return;
      }
      case 'GAP': this.wait = true; if (this.mboState !== 'empty') this.rebuild(); return;
      case 'BB': {
        const bid = r[3] === 'B';
        if (r[4] == null) { if (bid) { this.bbo.bid = null; this.bbo.bidSize = 0; } else { this.bbo.ask = null; this.bbo.askSize = 0; } return; }
        if (bid) { this.bbo.bid = this.tick(r[4]); this.bbo.bidSize = r[5]; } else { this.bbo.ask = this.tick(r[4]); this.bbo.askSize = r[5]; }
        return;
      }
      case 'D': {
        const op = r[3];
        // An image (op I) replaces the order book whenever it comes: after a feed gap, a (re)subscription or a desk restart
        // (the 2026-10-12 recording restarts at 16:12 with a new image and no GAP: a crossed, stale book otherwise).
        if (this.mboState === 'empty' || (op === 'I' && this.mboState === 'ready')) this.rebuild();
        const side = r[4] === 'A' ? 1 : 0, tick = r[5] == null ? 0 : this.tick(r[5]), id = r[7];
        let size = r[6];
        if (r[10] > this.clock) this.clock = r[10]; // the book's clock: the line's source time
        if (r[11] !== 'I') this.updates++; // an update, not a line of a rebuild image
        if (op === 'I') {
          if (this.mboState !== 'rebuilding' || this.wasTouched(id)) return;
          this.orders.set(id, { side, tick, size: Math.max(size, 0) }); this.imageIds.add(id);
          return;
        }
        if (this.mboState === 'rebuilding') this.touch(id, op === 'X');
        const prev = this.orders.get(id);
        if (op === 'X') { this.orders.delete(id); return; }
        if (size < 0) size = prev ? prev.size : 0;
        this.orders.set(id, { side, tick, size });
        return;
      }
      case 'DE': this.mboState = r[3] === 0 || r[3] == null ? 'ready' : 'error'; this.forgetTouched(); return;
    }
  }
  rebuild() { this.orders = new Map(); this.forgetTouched(); this.mboState = 'rebuilding'; }
  /** Touched while rebuilding (the rule in the class comment). */
  wasTouched(id) {
    if (this.orders.has(id)) return !this.imageIds.has(id);
    const at = this.deletedAt.get(id);
    return at !== undefined && at >= this.clock - 60e6;
  }
  touch(id, deleted) {
    this.imageIds.delete(id);
    if (!deleted) return;
    const t = this.clock, q = this.delQ; this.deletedAt.set(id, t); q.push(id, t);
    let h = this.delHead;
    while (h < q.length && (q[h + 1] < t - 60e6 || this.deletedAt.size > 262144)) { if (this.deletedAt.get(q[h]) === q[h + 1]) this.deletedAt.delete(q[h]); h += 2; }
    if (h > 8192 && h * 2 > q.length) { q.splice(0, h); h = 0; }
    this.delHead = h;
  }
  forgetTouched() { this.imageIds = new Set(); this.deletedAt = new Map(); this.delQ = []; this.delHead = 0; }
  /** A warm-up record (streamWarmup): the price book and BBO when mbp, the order book when mbo; no update is counted. */
  warm(r, mbp, mbo) {
    const n = this.updates;
    if (r[1] === 'GAP') { if (mbp) this.wait = true; if (mbo && this.mboState !== 'empty') this.rebuild(); }
    else if (r[1] === 'QI' || r[1] === 'Q' || r[1] === 'BB' ? mbp : mbo) this.apply(r);
    this.updates = n;
  }
  bestBid() { let b = null; for (const t of this.bids.keys()) if (b == null || t > b) b = t; return b; }
  bestAsk() { let a = null; for (const t of this.asks.keys()) if (a == null || t < a) a = t; return a; }
  /** MBO level totals: side 0 bid, 1 ask → Map tick → { size, count, sizes[] }. */
  mboLevels(side) {
    const out = new Map();
    for (const o of this.orders.values()) { if (o.side !== side) continue; let l = out.get(o.tick); if (!l) out.set(o.tick, l = { size: 0, count: 0, sizes: [] }); l.size += o.size; l.count++; l.sizes.push(o.size); }
    return out;
  }
  /** The market-by-price range [deepest bid, deepest ask] (docs/DOM.md coverage). */
  mbpRange() { let lo = null, hi = null; for (const t of this.bids.keys()) if (lo == null || t < lo) lo = t; for (const t of this.asks.keys()) if (hi == null || t > hi) hi = t; return { lo, hi }; }
  /**
   * A heat sample (docs/HEATMAP.md#data): MBP sizes inside the MBP range [lowest bid, highest ask], MBO level totals beyond it
   * when the order book is ready (MBO kept within `near` ticks of the best prices). { bids, asks (MBP maps), bestBid, bestAsk,
   * range, level(tick) → [bid, ask] }.
   */
  mbpCopy(near = 100) {
    const bids = new Map(this.bids), asks = new Map(this.asks), range = this.mbpRange(), ready = this.mboState === 'ready';
    // MBO totals kept only within `near` ticks of the best prices (a sample is compared there; keeps 12 min of 250 ms samples small).
    const bb = this.bestBid(), ba = this.bestAsk(), lo = (bb ?? ba ?? 0) - near, hi = (ba ?? bb ?? 0) + near;
    const cut = m => { for (const k of [...m.keys()]) if (k < lo || k > hi) m.delete(k); return m; };
    const mb = ready ? cut(this.mboLevels(0)) : null, ma = ready ? cut(this.mboLevels(1)) : null;
    const inside = k => range.lo != null && range.hi != null ? k >= range.lo && k <= range.hi : true;
    return { bids, asks, bestBid: this.bestBid(), bestAsk: this.bestAsk(), range, mbo: ready,
      level: k => inside(k) ? [bids.get(k) || 0, asks.get(k) || 0] : ready ? [mb.get(k)?.size || 0, ma.get(k)?.size || 0] : [0, 0] };
  }
}

/**
 * Replay the books of one instrument to `untilUs` and take MBP samples at the heat grid times `sampleMs` (each = the book
 * after every line received at or before that time: docs/LIVE_PROTOCOL.md replay grid). Returns { books, samples: Map ms → mbpCopy }.
 */
export async function booksAt(store, { source, key, fromUs, untilUs, tickSize, sampleMs = [], countMs = [] }) {
  const books = new Books(tickSize), samples = new Map(), counts = new Map(), times = [...new Set(sampleMs)].sort((a, b) => a - b), ctimes = [...new Set(countMs)].sort((a, b) => a - b); let k = 0, c = 0;
  books.warmup = await streamWarmup(store, { source, key, fromUs }, (r, p, o) => books.warm(r, p, o)); // the books at the range start (docs/LIVE_PROTOCOL.md#replay-book-warmup)
  const report = await streamRecords(store, { source, key, fromUs, toUs: untilUs, types: ['QI', 'Q', 'GAP', 'BB', 'D', 'DE'] }, r => {
    while (k < times.length && times[k] * 1000 < r[0]) samples.set(times[k++], books.mbpCopy());
    while (c < ctimes.length && ctimes[c] * 1000 < r[0]) counts.set(ctimes[c++], books.updates);
    books.apply(r);
  });
  while (k < times.length && times[k] * 1000 <= untilUs) samples.set(times[k++], books.mbpCopy());
  while (c < ctimes.length && ctimes[c] * 1000 <= untilUs) counts.set(ctimes[c++], books.updates);
  return { books, samples, counts, report };
}

/**
 * Book updates per second as the heat columns carry them (docs/HEATMAP.md#data `e`): a 250 ms column holds the MBP + MBO
 * updates since the previous one per second (rounded); a 2 s column the rounded mean of the 250 ms values it covers.
 * counts: Map ms → cumulative updates (booksAt countMs at every 250 ms grid time). Returns Map coarse ms → e.
 */
export function coarseUpdateRates(coarseMs, counts) {
  const fine = t => { const a = counts.get(t - 250), b = counts.get(t); return a == null || b == null ? null : Math.round((b - a) * 1000 / 250); }, out = new Map();
  for (const t of coarseMs) { let sum = 0, n = 0; for (let g = t - 1750; g <= t; g += 250) { const e = fine(g); if (e != null) { sum += e; n++; } } out.set(t, n ? Math.round(sum / n) : 0); }
  return out;
}

/** Display of a size as the DOM / tape draw it (12345 → "12.3K"); used only to compare text cells. */
export function sizeText(v) {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(2) + 'B'; if (a >= 1e6) return (v / 1e6).toFixed(2) + 'M'; if (a >= 1e4) return (v / 1e3).toFixed(1) + 'K';
  return String(v);
}

/** Raw Time & Sales rows, newest first (docs/TAPE.md#time-and-sales): size ≥ minSize (and ≤ maxSize when set), `skip` matching rows skipped. */
export function rawTapeRows(rows, { minSize = 0, maxSize = 0, skip = 0, count = 50 } = {}) {
  const out = []; let matched = 0;
  for (let i = rows.length - 1; i >= 0 && out.length < count; i--) {
    const r = rows[i]; if (r.size < minSize || (maxSize && r.size > maxSize)) continue;
    if (matched++ < skip) continue;
    out.push(r);
  }
  return out;
}

/** Instant tape speed (docs/TAPE.md#speed): units with placement time in (now − 1 s, now], now = the newest placement time. */
export function instantSpeed(rows, unit = 'prints') {
  if (!rows.length) return null;
  const now = rows[rows.length - 1].t; let v = 0;
  for (let i = rows.length - 1; i >= 0 && rows[i].t > now - 1e6; i--) v += unit === 'contracts' ? rows[i].size : 1;
  return { now, value: v };
}

/**
 * Burst context of the instant speed (docs/TAPE.md#speed): the instant value at every multiple of 250 ms of data time from the
 * newest one back over the trailing 30 minutes, never before the session start or the first print held (a sample needs 1 s
 * after that); p95 = nearest rank; fewer than 10 minutes of samples → warming up (null).
 */
export function speedP95(rows, unit, sessionStartUs, { spanUs = 30 * 60e6, minSpanUs = 10 * 60e6 } = {}) {
  if (!rows.length) return null;
  const now = rows[rows.length - 1].t, earliest = Math.max(sessionStartUs, rows[0].t, now - spanUs), times = rows.map(r => r.t);
  const cum = [0]; for (const r of rows) cum.push(cum[cum.length - 1] + (unit === 'contracts' ? r.size : 1));
  const upto = x => { let lo = 0, hi = times.length; while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] <= x) lo = m + 1; else hi = m; } return lo; }; // rows with t ≤ x
  const vals = []; for (let at = Math.floor(now / 250e3) * 250e3; at >= earliest + 1e6; at -= 250e3) vals.push(cum[upto(at)] - cum[upto(at - 1e6)]);
  return vals.length * 250e3 < minSpanUs ? { p95: null, samples: vals.length, warmingUp: true } : { p95: nearestRank(vals, 95), samples: vals.length, warmingUp: false };
}

/** Nearest-rank percentile (p in %) of numbers. */
export function nearestRank(xs, p) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]; }

/**
 * Big-trade bubbles with one bubble per print (docs/TAPE.md#bubbles, grouping "raw", mode volume / delta / split, no execution filter):
 * prints placed at or after `fromUs`; manual threshold q ≥ n, or automatic (C8): for a print placed in minute M the
 * reference set is every print placed in minutes [M − minutes, M) of the same session, threshold = max(floor, nearest-rank
 * pct) and fewer than minSample references → warming up (no bubble). Returns { count, warming, thresholds: Map minute → value,
 * refs: Map minute → number of reference prints }.
 */
export function rawBubbles(rows, fromUs, { threshold = 'auto', mode = 'volume', pct = 99.5, minutes = 30, minSample = 100, floor = 10, sessionOf: sessionAt }) {
  // q per print: volume / split = contracts; delta = |buy − sell| = contracts of a print with a side, none without one.
  const qOf = r => mode === 'delta' ? (r.side ? r.size : null) : r.size;
  let count = 0, warming = 0; const thresholds = new Map(), refs = new Map(), sorted = rows; // tape rows are in placement order
  const memo = new Map(), sessionOf = t => { const m = Math.floor(t / 60e6); let s = memo.get(m); if (s === undefined) memo.set(m, s = sessionAt(m * 60e6)); return s; }; // sessions start on a minute
  const minuteOf = t => Math.floor(t / 60e6) * 60e6;
  let lo = 0;
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]; if (r.t < fromUs) continue;
    const q = qOf(r); if (q == null) continue;
    if (threshold !== 'auto') { if (q >= threshold) count++; continue; }
    const M = minuteOf(r.t);
    if (!thresholds.has(M)) {
      const from = M - minutes * 60e6, session = sessionOf(r.t), q = [];
      while (lo < sorted.length && sorted[lo].t < from) lo++;
      for (let j = lo; j < sorted.length && sorted[j].t < M; j++) { const x = qOf(sorted[j]); if (x != null && sessionOf(sorted[j].t) === session) q.push(x); }
      thresholds.set(M, q.length < minSample ? null : Math.max(floor, nearestRank(q, pct))); refs.set(M, q.length);
    }
    const th = thresholds.get(M);
    if (th == null) warming++; else if (q >= th) count++;
  }
  return { count, warming, thresholds, refs };
}

/**
 * Sweeps, stop runs and absorption from the live prints (the hub detectors' documented rules: docs/HEATMAP.md#evidence,
 * docs/TAPE.md#signals, server/desk/signals.mjs header; docs/LIVE_PROTOCOL.md for the lines). Non-condition live prints only.
 * - One aggressive order = consecutive prints with the same key (aggressor order id, else the same placement time and side;
 *   a print without a side closes the order and joins none); an order whose last line is followed, at a replay flush (each
 *   50 ms of receive time), by more than 25 ms without a line of it is closed.
 * - Sweep = an order over ≥ `levels` distinct prices; stop run = a buy sweep reaching ≥ stopRunTicks above the session high
 *   held on the tape before it (sell: below the low; live prints and back-filled history merged by then; session from the
 *   17:00 CT open).
 * - Absorption: aggressive volume into one level (price and aggressor side) since the level's flow started; a flow ends when
 *   a later print trades through it (buy above an ask level, sell below a bid level: the signal is marked broken) or 10 s
 *   after it started; the signal fires when the flow reaches max(25, 4 × the 99th percentile (nearest rank, sizes capped at
 *   4095) of the closed aggressive orders' sizes so far) and grows with the flow. Side = the absorbing (passive) side.
 * `records`: T / TC / HTO / HTE / HTF records in order. Returns { sweeps: [{ time, side, from, to, levels, size, prints,
 * stopRun, grouping }], absorptions: [{ time, tick, side, size, prints, threshold, broken }] }.
 */
export function signalsFrom(records, { tickSize, sessionStartOf, levels = 3, stopRunTicks = 1, untilUs = Infinity, windowUs = 10e6, floor = 25, factor = 4 }) {
  const out = [], abs = [], windows = new Map(), held = [], flows = new Map(), hist = new Map(); let histN = 0;
  let group = null, lastPlace = -Infinity, high = null, low = null, session = null;
  const memo = new Map(), sessionOf = t => { const m = Math.floor(t / 60e6); let s = memo.get(m); if (s === undefined) memo.set(m, s = sessionStartOf(m * 60e6)); return s; }; // sessions start on a minute
  const idleClose = us => (Math.floor((us + 25e3) / 50e3) + 1) * 50e3;
  const p99 = () => { if (!histN) return 0; const need = Math.ceil(histN * 0.99); let seen = 0; for (const k of [...hist.keys()].sort((x, y) => x - y)) { seen += hist.get(k); if (seen >= need) return k; } return 4095; };
  const finish = () => { const g = group; group = null; if (!g) return;
    if (g.size > 0) { const b = Math.min(4095, g.size); hist.set(b, (hist.get(b) || 0) + 1); histN++; }
    if (g.ticks.size < levels) return; const up = g.side > 0;
    out.push({ time: g.time, side: g.side, from: g.first, to: g.last, levels: g.ticks.size, size: g.size, prints: g.prints, grouping: g.key[0] === 'a' ? 'order-id' : 'time-side',
      stopRun: up ? (g.high != null && g.hi >= g.high + stopRunTicks) : (g.low != null && g.lo <= g.low - stopRunTicks) }); };
  // Every price the tape holds (live prints and merged history); the session extremes are those of the current session's rows.
  const see = (t, tick) => { held.push([t, tick]); if (session == null || sessionOf(t) !== session) return; if (high == null || tick > high) high = tick; if (low == null || tick < low) low = tick; };
  const establish = s => { session = s; high = null; low = null; for (const [t, tick] of held) if (sessionOf(t) === s) { if (high == null || tick > high) high = tick; if (low == null || tick < low) low = tick; } };
  for (const r of records) {
    if (r[0] > untilUs) break;
    if (group && idleClose(group.arrived) <= Math.floor(r[0] / 50e3) * 50e3) finish();
    const type = r[1];
    if (type === 'HTO') { windows.set(r[5], { rows: [], firstLive: null }); continue; }
    if (type === 'HTE' || type === 'HTF') { const w = windows.get(type === 'HTE' ? r[2] : r[3]); if (w && !w.done) { w.done = true; for (const h of w.rows) if (w.firstLive == null || h.t <= w.firstLive) see(h.t, h.tick); } continue; }
    if (type !== 'T' && type !== 'TC') continue;
    const cb = r[3], price = r[5], size = r[6];
    if (cb === 'I' || price == null || !(size > 0)) continue;
    const src = r[4] > 0 ? r[4] : r[11], tick = toTick(price, tickSize), side = r[7] === 'B' ? 1 : r[7] === 'S' ? -1 : 0, cond = type === 'TC' || (r[10] || '') !== '';
    if (cb === 'H') { const w = windows.get(r[14]); if (w && !w.done) w.rows.push({ t: src, tick }); continue; }
    for (const w of windows.values()) if (!w.done && w.firstLive == null) w.firstLive = src;
    const place = Math.max(src, lastPlace); lastPlace = place;
    const s = sessionOf(place); if (s !== session) establish(s);
    if (!cond) {
      const agg = r[8] == null ? '' : String(r[8]), key = agg ? 'a' + agg : side ? 't' + place + ':' + side : '';
      if (group && group.key !== key) finish();
      if (key) {
        if (!group) group = { key, time: place, side, first: tick, last: tick, lo: tick, hi: tick, size: 0, prints: 0, ticks: new Set(), high, low, arrived: r[0] };
        group.size += size; group.prints++; group.last = tick; group.ticks.add(tick); group.lo = Math.min(group.lo, tick); group.hi = Math.max(group.hi, tick); group.arrived = r[0];
      }
      if (side) {
        for (const [k, f] of flows) {
          const broke = side > 0 ? (f.side > 0 && tick > f.tick) : (f.side < 0 && tick < f.tick), stale = place - f.start > windowUs;
          if (broke || stale) { if (broke && f.signal) f.signal.broken = true; flows.delete(k); }
        }
        const k = tick * 2 + (side > 0 ? 1 : 0); let f = flows.get(k);
        if (!f) flows.set(k, f = { tick, side, start: place, volume: 0, prints: 0, signal: null });
        f.volume += size; f.prints++;
        const th = Math.max(floor, factor * p99());
        if (!f.signal && f.volume >= th) abs.push(f.signal = { time: place, tick, side: -side, size: f.volume, prints: f.prints, threshold: th, broken: false });
        else if (f.signal) { f.signal.size = f.volume; f.signal.prints = f.prints; }
      }
    }
    see(place, tick);
  }
  return { sweeps: out, absorptions: abs };
}
/** The sweeps of signalsFrom. */
export const sweepsFrom = (records, o) => signalsFrom(records, o).sweeps;

/**
 * Native iceberg evidence for the passive order ids `ids` (docs/HEATMAP.md#evidence), streamed from the recording: fills =
 * Σ size of live, non-condition prints with a known side naming the order as passive; peak = the largest size the order
 * displayed in the market-by-order lines before each fill. Returns Map id → { filled, peak, overfill } at `untilUs`.
 */
export async function icebergEvidence(store, { source, key, fromUs, untilUs }, ids) {
  const want = new Set([...ids].map(String)), peaks = new Map(), out = new Map();
  const peak = r => { const id = String(r[7]), size = r[6]; if (want.has(id) && r[3] !== 'X' && size > 0) peaks.set(id, Math.max(peaks.get(id) || 0, size)); };
  await streamWarmup(store, { source, key, fromUs }, (r, _p, o) => { if (o && r[1] === 'D') peak(r); }); // sizes shown before the range start, in the warmed-up order book
  await streamRecords(store, { source, key, fromUs, toUs: untilUs, types: ['D', 'T', 'TC'] }, r => {
    if (r[1] === 'D') { const id = String(r[7]), size = r[6]; if (want.has(id) && r[3] !== 'X' && size > 0) peaks.set(id, Math.max(peaks.get(id) || 0, size)); return; }
    if (r[3] === 'I' || r[3] === 'H' || r[5] == null || !(r[6] > 0)) return;
    const cond = r[1] === 'TC' || (r[10] || '') !== '', side = r[7] === 'B' || r[7] === 'S', pid = r[9] == null ? '' : String(r[9]);
    if (cond || !side || !want.has(pid)) return;
    let e = out.get(pid); if (!e) out.set(pid, e = { filled: 0, peak: 0, overfill: false });
    e.filled += r[6]; e.peak = Math.max(e.peak, peaks.get(pid) || 0); if (e.peak > 0 && e.filled > e.peak) e.overfill = true;
  });
  return out;
}

/**
 * Deep Delta size ranges (docs/STUDIES.md / DEFINITIONS Deep Delta, unit "volume" = each print): per time bar of `seconds`
 * (from the session open), for each range [min, max) (0 = no bound) the buy − sell volume of the prints whose size is in
 * the range; prints without a side are left out of delta and counted as unknown; the shadow is the running delta's high
 * and low inside the bar in tape order, starting at 0. Returns bars [{ start, ranges: [{ delta, max, min, unknown }] }].
 */
export function deepDeltaBars(rows, seconds, ranges, { fromUs = -Infinity } = {}) {
  const P = seconds * 1e6, bars = []; let bar = null;
  for (const r of rows) {
    if (r.t < fromUs) continue;
    const start = Math.floor(r.t / P) * P;
    if (!bar || bar.start !== start) { bar = { start, ranges: ranges.map(() => ({ delta: 0, unknown: 0, max: 0, min: 0 })) }; bars.push(bar); }
    ranges.forEach((g, k) => {
      if (!g.enabled || r.size < g.min || (g.max && r.size >= g.max)) return;
      const x = bar.ranges[k];
      if (r.side > 0) x.delta += r.size; else if (r.side < 0) x.delta -= r.size; else { x.unknown += r.size; return; }
      x.max = Math.max(x.max, x.delta); x.min = Math.min(x.min, x.delta);
    });
  }
  return bars;
}

/**
 * Liquidity added / removed (docs/HEATMAP.md#flow, F12.03) between consecutive heat samples `samples` ([[ms, sample]…] in
 * time order, sample.level(tick) → [bid, ask] as the heat columns hold them): at the D levels down from the previous
 * sample's best bid and up from its best ask, a size increase is added and a decrease removed; a removal at a bid price is
 * linked to sell-aggressor prints at that price placed in (t0, t1] (ask: buy-aggressor prints), up to the removed size
 * ("removed by executions"), the rest is unknown cause; an interval longer than gapMs, or ending a run of samples without
 * book updates (`rates` Map ms → e = 0) of at least staleMs, counts nothing (gap).
 * Returns [{ t0, t1, gap, added, removed, executed, unknown }].
 */
export function liquidityFlowSteps(samples, rows, { depth = 10, gapMs = 5000, staleMs = 5000, rates = null } = {}) {
  const out = []; let staleFrom = null;
  const best = s => { let bb = null, ba = null; for (const [t, b] of s.bids) if (b > 0 && (bb == null || t > bb)) bb = t; for (const [t, a] of s.asks) if (a > 0 && (ba == null || t < ba)) ba = t; return { bb, ba }; };
  let i0 = 0;
  for (let j = 1; j < samples.length; j++) {
    const [t0, p] = samples[j - 1], [t1, c] = samples[j];
    // C7 gaps: samples more than gapMs apart, or no book update (e = 0) for staleMs (from the sample before the first quiet one).
    let gap = t1 - t0 > gapMs;
    if (rates) { if (rates.get(t1) === 0) { if (staleFrom == null) staleFrom = t0; if (t1 - staleFrom >= staleMs) gap = true; } else staleFrom = null; }
    if (gap) { out.push({ t0, t1, gap: true, added: 0, removed: 0, executed: 0, unknown: 0 }); continue; }
    while (i0 < rows.length && rows[i0].t <= t0 * 1000) i0++;
    const sold = new Map(), bought = new Map();
    for (let i = i0; i < rows.length && rows[i].t <= t1 * 1000; i++) { const r = rows[i], m = r.side < 0 ? sold : r.side > 0 ? bought : null; if (m) m.set(r.tick, (m.get(r.tick) || 0) + r.size); }
    const { bb, ba } = best(p); let added = 0, removed = 0, executed = 0;
    if (bb != null) for (let k = 0; k < depth; k++) { const t = bb - k, d = c.level(t)[0] - p.level(t)[0]; if (d > 0) added += d; else if (d < 0) { removed -= d; executed += Math.min(-d, sold.get(t) || 0); } }
    if (ba != null) for (let k = 0; k < depth; k++) { const t = ba + k, d = c.level(t)[1] - p.level(t)[1]; if (d > 0) added += d; else if (d < 0) { removed -= d; executed += Math.min(-d, bought.get(t) || 0); } }
    out.push({ t0, t1, gap: false, added, removed, executed, unknown: removed - executed });
  }
  return out;
}

// ---- acceptance/flow2 (archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#acceptance-flow2): DOM catalog strips and columns, VWAP periods, signals ----------

/**
 * Tape rows ({ t, srcT, price, size, side, hist } from ./recording.mjs tapeFrom) with `tick` and the aggressor order id
 * `agg` of each live print, taken from the recorded `T` / `TC` lines in order (history rows carry none). The browser keeps
 * ids only for its newest `keep` **live prints** (docs/DEFINITIONS.md#td-order-grouping; TAPE_META_KEEP 50,000: the hub
 * keeps the source fields of every live print — its receive time is always supplied — and back-fill rows have none, so
 * history rows never use up the 50,000): older live prints get ''. Before October 23 this counted the newest `keep` rows,
 * history rows included, which on the desk's 2026-10-12 recording (back-fill inside the newest 50,000 rows) dropped the
 * ids of 1,921 prints the desk still groups by id (FL-DOM-CVD orders filter −2426 expected vs −2407 shown).
 * `lines` may also be just the ids in recorded order (strings; see aggressorIdsOf).
 * Returns { rows, live, ids } (live = live rows matched, ids = live prints in the lines; equal when the zip is exact).
 */
export function withAggressorIds(rows, lines, tickSize, keep = 50000) {
  const ids = lines.length && typeof lines[0] === 'string' ? lines : aggressorIdsOf(lines);
  let j = 0; const n = rows.length, out = new Array(n);
  for (let i = 0; i < n; i++) { const r = rows[i], agg = r.hist ? '' : (ids[j++] ?? ''); out[i] = { ...r, tick: toTick(r.price, tickSize), agg }; }
  for (let i = n - 1, left = keep; i >= 0; i--) { if (out[i].hist) continue; if (left > 0) left--; else out[i].agg = ''; }
  return { rows: out, live: j, ids: ids.length };
}
/** The aggressor order id of each live print of recorded `T` / `TC` lines, in recorded order ('' when the line has none). */
export function aggressorIdsOf(lines) {
  const ids = [];
  for (const r of lines) { if (r[1] !== 'T' && r[1] !== 'TC') continue; const cb = r[3]; if (cb === 'I' || cb === 'H' || r[5] == null || !(r[6] > 0)) continue; ids.push(r[8] == null ? '' : String(r[8])); }
  return ids;
}

/** First index of rows (placement order) with t ≥ us. */
export function lowerIndex(rows, us) { let lo = 0, hi = rows.length; while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m].t < us) lo = m + 1; else hi = m; } return lo; }

/**
 * Aggressive orders (DEFINITIONS R1): consecutive rows with a known side and the same key — 'i' + aggressor id + side when
 * the row carries an id, else 't' + source time + side; a row without a side is a group of its own (never an order).
 * Each: { first, place (placement µs of its first row), side, volume, buy, sell, unknown, prints, tick (volume-weighted
 * price rounded to the nearest tick, halves up), grouping 'id' | 'time' | null }. rows need `tick` and `agg`.
 */
export function aggressiveOrders(rows, from = 0, to = rows.length) {
  const out = []; let g = null, key = null;
  const close = () => { if (g) { g.tick = Math.round(g.pv / g.volume); delete g.pv; out.push(g); } g = null; key = null; };
  for (let i = Math.max(0, from); i < Math.min(to, rows.length); i++) {
    const r = rows[i], k = r.side ? (r.agg ? 'i' + r.agg + ':' + r.side : 't' + r.srcT + ':' + r.side) : null;
    if (k === null || k !== key) close();
    if (!g) { g = { first: i, place: r.t, side: r.side, volume: 0, buy: 0, sell: 0, unknown: 0, prints: 0, pv: 0, grouping: k == null ? null : k[0] === 'i' ? 'id' : 'time' }; key = k; }
    g.volume += r.size; g.pv += r.size * r.tick; g.prints++;
    if (r.side > 0) g.buy += r.size; else if (r.side < 0) g.sell += r.size; else g.unknown += r.size;
    if (k === null) close();
  }
  close(); return out;
}

/**
 * DOM Big Trades column (docs/DOM.md catalog): aggressive orders placed from the first row with t ≥ fromUs, of at least
 * max(1, min) contracts, per tick of their volume-weighted price: { buy, sell, unknown (counts), largest, largestSide }
 * (the first order of the largest size keeps it). Returns { rows: Map tick → row, grouping: { id, time } }.
 */
export function bigTradeRowsExp(rows, fromUs, min) {
  const out = new Map(), grouping = { id: 0, time: 0 }, m = Math.max(1, min);
  for (const o of aggressiveOrders(rows, lowerIndex(rows, fromUs))) {
    if (o.volume < m) continue;
    let r = out.get(o.tick); if (!r) out.set(o.tick, r = { buy: 0, sell: 0, unknown: 0, largest: 0, largestSide: 0 });
    if (o.side > 0) r.buy++; else if (o.side < 0) r.sell++; else r.unknown++;
    if (o.grouping === 'id') grouping.id++; else if (o.grouping === 'time') grouping.time++;
    if (o.volume > r.largest) { r.largest = o.volume; r.largestSide = o.side; }
  }
  return { rows: out, grouping };
}

/**
 * DOM Delta Bar strip (docs/DOM.md): buckets of `seconds` aligned to multiples of the period (epoch), rows with
 * t ≥ fromUs (the session start); the last `count` buckets up to the one holding nowUs: [start, delta (buy − sell; null for
 * a bucket that ends at or before fromUs), no-side volume].
 */
export function deltaBarsExp(rows, fromUs, nowUs, seconds, count) {
  const B = seconds * 1e6, m = new Map();
  for (let i = lowerIndex(rows, fromUs); i < rows.length; i++) { const r = rows[i]; const b = Math.floor(r.t / B); let x = m.get(b); if (!x) m.set(b, x = [0, 0, 0]); if (r.side > 0) x[1] += r.size; else if (r.side < 0) x[0] += r.size; else x[2] += r.size; }
  const last = Math.floor(nowUs / B), out = [];
  for (let b = last - count + 1; b <= last; b++) { const x = m.get(b); out.push([b * B, (b + 1) * B <= fromUs ? null : x ? x[1] - x[0] : 0, x ? x[2] : 0]); }
  return out;
}

/**
 * DOM CVD strip with its size filter (DEFINITIONS R7 and archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#acceptance-flow2): unit 'print' (each print) or 'order' (each
 * aggressive order of aggressiveOrders, booked at its first row's placement time); a print / order counts when its size
 * is in [min, max] (0 = no bound, both ends inclusive; no-side prints are filtered the same way and go to "(?n)").
 * Cumulative buy − sell from fromUs; points = the cumulative value at the end of each of the last `count` buckets of
 * `seconds` up to nowUs (null for a bucket ending at or before fromUs). Returns { value, unknown, points }.
 */
export function cvdExp(rows, fromUs, nowUs, seconds, count, { unit = 'print', min = 0, max = 0 } = {}) {
  const B = seconds * 1e6, m = new Map(), ok = q => q > 0 && (!min || q >= min) && (!max || q <= max);
  const add = (place, side, q) => { const b = Math.floor(place / B); let x = m.get(b); if (!x) m.set(b, x = [0, 0, 0]); if (side > 0) x[1] += q; else if (side < 0) x[0] += q; else x[2] += q; };
  const i0 = lowerIndex(rows, fromUs);
  if (unit === 'order') { for (const o of aggressiveOrders(rows, i0)) if (ok(o.volume)) add(o.place, o.side, o.volume); }
  else for (let i = i0; i < rows.length; i++) { const r = rows[i]; if (ok(r.size)) add(r.t, r.side, r.size); }
  const last = Math.floor(nowUs / B), first = last - count + 1; let cum = 0, unknown = 0;
  for (const b of [...m.keys()].sort((a, c) => a - c)) if (b < first) { const x = m.get(b); cum += x[1] - x[0]; unknown += x[2]; }
  const points = [];
  for (let b = first; b <= last; b++) { const x = m.get(b); if (x) { cum += x[1] - x[0]; unknown += x[2]; } points.push((b + 1) * B <= fromUs ? null : cum); }
  return { value: cum, unknown, points };
}

/**
 * DOM Book Speed strip (docs/DOM.md, DEFINITIONS R8): columns (times ms, oldest first; e = updates/s of each, null = no
 * count) in (now − window, now]; a break of more than two columns (> 2 × resMs) restarts the moving mean over `smooth`
 * columns (null point); current = the newest point. Coverage: expected = window ÷ res columns, covered = columns with a
 * count, gaps, startsAt (first column later than the window start + 2 columns), text "coverage N% of W s[, g gap(s)]".
 */
export function bookSpeedExp(cols, nowMs, windowMs, smooth, resMs = 250) {
  const points = []; let run = [], prev = null, gaps = 0, covered = 0, firstT = null;
  for (const c of cols) {
    if (c.t > nowMs) break; if (c.t <= nowMs - windowMs) continue;
    if (firstT == null) firstT = c.t;
    if (prev != null && c.t - prev > 2 * resMs) { run = []; points.push(null); gaps++; }
    prev = c.t;
    if (c.e == null) { run = []; points.push(null); continue; }
    covered++; run.push(c.e); if (run.length > Math.max(1, smooth)) run.shift();
    points.push(run.reduce((a, b) => a + b, 0) / run.length);
  }
  const expected = Math.max(1, Math.round(windowMs / resMs)), pct = Math.min(100, covered / expected * 100);
  const text = covered ? 'coverage ' + Math.round(pct) + '% of ' + Math.round(windowMs / 1000) + ' s' + (gaps ? ', ' + gaps + ' gap' + (gaps > 1 ? 's' : '') : '') : 'no book columns in the window';
  return { points, current: points.length ? points[points.length - 1] : null, gaps, coverage: { expected, covered, gaps, startsAt: firstT != null && firstT - (nowMs - windowMs) > 2 * resMs ? firstT : null, text } };
}

/**
 * DOM Spread strip (DEFINITIONS R9): the spread (ticks; null = one-sided) of each column (times ms) in (now − window, now];
 * a break of > 2 columns inserts a gap point after which the smoothing restarts; smoothing none / EMA (α = 2 ÷ (n + 1),
 * seeded with the first value; a null sample does not advance it) / SMA (last n values since the restart, null until n).
 * Returns { points (smoothed), raw, current (the smoothed value of the newest sample since the last gap), last (newest raw),
 * min, max, mean (raw samples), gaps }.
 */
export function spreadStripExp(cols, nowMs, windowMs, { kind = 'none', n = 4 } = {}, resMs = 250) {
  const raw = [], gap = []; let prev = null, min = null, max = null, sum = 0, cnt = 0;
  for (const c of cols) {
    if (c.t > nowMs) break; if (c.t <= nowMs - windowMs) continue;
    if (prev != null && c.t - prev > 2 * resMs) { raw.push(null); gap.push(true); }
    prev = c.t; raw.push(c.s ?? null); gap.push(false);
    if (c.s != null) { min = min == null ? c.s : Math.min(min, c.s); max = max == null ? c.s : Math.max(max, c.s); sum += c.s; cnt++; }
  }
  const points = []; let e = null, win = [];
  for (let i = 0; i < raw.length; i++) {
    if (gap[i]) { e = null; win = []; points.push(null); continue; }
    const v = raw[i]; if (v == null) { points.push(null); continue; }
    if (kind === 'ema') { e = e == null ? v : e + 2 / (n + 1) * (v - e); points.push(e); }
    else if (kind === 'sma') { win.push(v); if (win.length > n) win.shift(); points.push(win.length < n ? null : win.reduce((a, b) => a + b, 0) / n); }
    else points.push(v);
  }
  let current = null; for (let i = points.length - 1; i >= 0; i--) { if (gap[i]) break; if (raw[i] != null) { current = points[i]; break; } }
  return { points, raw, current, last: raw.length ? raw[raw.length - 1] : null, min, max, mean: cnt ? sum / cnt : null, gaps: gap.filter(Boolean).length };
}

/**
 * E19 ledger on the DOM strip's buckets (DEFINITIONS #td-dom-ice-stop, #td-cumulative-ice-stop): every iceberg and stop-run
 * signal known by nowUs books each size increase of its size history (`hist` [[at, size]], else [[at ?? time, size]])
 * at its own time, signed (iceberg: side > 0 +; stop run: buy +); only increments in or after the bucket holding fromUs
 * (the session start) and at or before nowUs count. Returns, for the last `count` buckets up to the one holding nowUs,
 * { starts, ice (cumulative; null without MBO), stop, iceNow, stopNow }.
 */
export function iceStopExp(signals, fromUs, nowUs, seconds, count, mbo) {
  const B = seconds * 1e6, inc = [], from = Math.floor(fromUs / B);
  for (const s of signals) {
    if ((s.at ?? s.time) > nowUs) continue;
    const ice = s.kind === 'iceberg', stop = s.kind === 'sweep' && s.detail?.stopRun; if (!ice && !stop) continue;
    let counted = 0;
    for (const [t, size] of (s.hist?.length ? s.hist : [[s.at ?? s.time, s.size]])) { if (t > nowUs) break; const d = size - counted; counted = size; if (d && Math.floor(t / B) >= from) inc.push([Math.floor(t / B), ice ? 'i' : 's', (s.side > 0 ? 1 : -1) * d]); }
  }
  const last = Math.floor(nowUs / B), shownFrom = Math.max(from, last - count + 1), starts = [], ice = [], stop = [];
  for (let b = shownFrom; b <= last; b++) { let a = 0, c = 0; for (const [k, w, d] of inc) if (k <= b) { if (w === 'i') a += d; else c += d; } starts.push(b * B); ice.push(mbo ? a : null); stop.push(c); }
  return { starts, ice, stop, iceNow: ice.length ? ice[ice.length - 1] : null, stopNow: stop.length ? stop[stop.length - 1] : 0 };
}

/**
 * DOM POC Dynamic (DEFINITIONS R3): developing POC / VAH / VAL of the rows placed at or after fromUs (valueArea of
 * ./expect.mjs: lower-price ties, pairs rule, `pct` %) and the path: at the end of each minute holding a print, once a later
 * print or the data clock (nowUs) has passed it, the POC of every print placed before that end — kept when it differs from
 * the previous entry ({ at, from, to }). Returns { poc, vah, val, total, path }.
 */
export function pocDynamicExp(rows, fromUs, nowUs, pct, valueAreaOf) {
  const prof = new Map(), path = []; let total = 0, minute = null, last = null;
  const close = at => { const p = valueAreaOf(prof, pct).poc; if (p != null && p !== last) { path.push({ at, from: last, to: p }); last = p; } };
  for (let i = lowerIndex(rows, fromUs); i < rows.length; i++) {
    const r = rows[i]; if (!(r.size > 0)) continue; const m = Math.floor(r.t / 60e6);
    if (minute != null && m > minute) close((minute + 1) * 60e6);
    minute = m; prof.set(r.tick, (prof.get(r.tick) || 0) + r.size); total += r.size;
  }
  const cur = valueAreaOf(prof, pct);
  if (minute != null && nowUs >= (minute + 1) * 60e6 && cur.poc != null && cur.poc !== last) path.push({ at: (minute + 1) * 60e6, from: last, to: cur.poc });
  return { poc: cur.poc, vah: cur.vah, val: cur.val, total, path };
}

/**
 * DOM Session Imbalance (DEFINITIONS #session-imbalance, R4): per-price session rows [sold, bought, no side] of rows with
 * t ≥ fromUs; diagonal rule: buy imbalance at k when bought(k) ≥ min and bought(k) ≥ ratio × sold(k − 1) with sold(k − 1) > 0
 * (zero opposite skipped); sell at k when sold(k) ≥ min and sold(k) ≥ ratio × bought(k + 1) > 0; stacked = runs of ≥ stack
 * consecutive ticks; ratio = (bought − sold) ÷ (bought + sold) of the session; unknown = no-side contracts.
 */
export function sessionImbalanceExp(rows, fromUs, { ratio = 3, min = 50, stack = 3 } = {}) {
  const m = new Map(); let ask = 0, bid = 0, unknown = 0;
  for (let i = lowerIndex(rows, fromUs); i < rows.length; i++) { const r = rows[i]; let x = m.get(r.tick); if (!x) m.set(r.tick, x = [0, 0, 0]); if (r.side > 0) { x[1] += r.size; ask += r.size; } else if (r.side < 0) { x[0] += r.size; bid += r.size; } else { x[2] += r.size; unknown += r.size; } }
  const buy = [], sell = [];
  for (const [k, [s, b]] of m) {
    const below = m.get(k - 1)?.[0] ?? 0, above = m.get(k + 1)?.[1] ?? 0;
    if (b >= min && below > 0 && b >= ratio * below) buy.push(k);
    if (s >= min && above > 0 && s >= ratio * above) sell.push(k);
  }
  buy.sort((a, c) => a - c); sell.sort((a, c) => a - c);
  const runs = ks => { const out = []; let a = null, p = null; for (const k of ks) { if (p !== null && k === p + 1) { p = k; continue; } if (a !== null && p - a + 1 >= stack) out.push([a, p]); a = p = k; } if (a !== null && p - a + 1 >= stack) out.push([a, p]); return out; };
  return { buy, sell, stackedBuy: runs(buy), stackedSell: runs(sell), ratio: ask + bid > 0 ? (ask - bid) / (ask + bid) : null, unknown };
}

/** Time bars of `seconds` (epoch-aligned) of rows with t ≥ fromUs: [{ start, high, low (ticks), volume, buy, sell, unknown }]. */
export function tickBars(rows, fromUs, seconds) {
  const P = seconds * 1e6, out = []; let bar = null;
  for (let i = lowerIndex(rows, fromUs); i < rows.length; i++) {
    const r = rows[i], start = Math.floor(r.t / P) * P;
    if (!bar || bar.start !== start) out.push(bar = { start, high: r.tick, low: r.tick, volume: 0, buy: 0, sell: 0, unknown: 0 });
    bar.high = Math.max(bar.high, r.tick); bar.low = Math.min(bar.low, r.tick); bar.volume += r.size;
    if (r.side > 0) bar.buy += r.size; else if (r.side < 0) bar.sell += r.size; else bar.unknown += r.size;
  }
  return out;
}

/**
 * Zig Zag swings (docs/STUDIES.md zigzag, DEFINITIONS E04 and archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#acceptance-flow2; whole bars, ticks). Before the first swing
 * the highest high and lowest low since the first bar are tracked; once they lie on different bars and are ≥ reversal
 * apart, the extreme that came first is the first swing (confirmed at this bar). Then a bar that makes a new extreme of the
 * leg only extends it; otherwise a swing high is confirmed when the bar's low is ≤ the leg high − reversal (the new leg's
 * low starts at this bar), a swing low when its high is ≥ the leg low + reversal. Returns { swings: [{ kind, index, tick,
 * confirmedAt }], dir (+1 rising leg, −1 falling, 0 none), hi, hiIndex, lo, loIndex }.
 */
export function zigzagSwings(bars, reversal) {
  const swings = []; let dir = 0, hi = -Infinity, hiI = -1, lo = Infinity, loI = -1;
  bars.forEach((b, i) => {
    if (dir === 0) {
      if (b.high > hi) { hi = b.high; hiI = i; } if (b.low < lo) { lo = b.low; loI = i; }
      if (hiI !== loI && hi - lo >= reversal) { if (hiI < loI) { swings.push({ kind: 'high', index: hiI, tick: hi, confirmedAt: i }); dir = -1; } else { swings.push({ kind: 'low', index: loI, tick: lo, confirmedAt: i }); dir = 1; } }
    } else if (dir > 0) {
      if (b.high > hi) { hi = b.high; hiI = i; }
      else if (hi - b.low >= reversal) { swings.push({ kind: 'high', index: hiI, tick: hi, confirmedAt: i }); dir = -1; lo = b.low; loI = i; }
    } else {
      if (b.low < lo) { lo = b.low; loI = i; }
      else if (b.high - lo >= reversal) { swings.push({ kind: 'low', index: loI, tick: lo, confirmedAt: i }); dir = 1; hi = b.high; hiI = i; }
    }
  });
  return { swings, dir, hi, hiIndex: hiI, lo, loIndex: loI };
}

/**
 * DOM Volume Swing column (DEFINITIONS R5, #volume-swing): legs between consecutive confirmed swings (bars after one swing
 * bar up to and including the next), marked at the ending swing's tick 'H <volume>' / 'L <volume>'; the developing leg (bars
 * after the last swing bar) at its extreme so far, lower case 'h <volume>…' / 'l <volume>…'; the last `keep` marks.
 * Returns [{ tick, kind, confirmed, text }].
 */
export function volumeSwingExp(bars, reversal, keep = 4) {
  const z = zigzagSwings(bars, reversal), marks = [], vol = (a, b) => { let v = 0; for (let i = a; i <= b; i++) v += bars[i].volume; return v; };
  for (let j = 1; j < z.swings.length; j++) { const s = z.swings[j]; marks.push({ tick: s.tick, kind: s.kind, confirmed: true, text: (s.kind === 'high' ? 'H ' : 'L ') + vol(z.swings[j - 1].index + 1, s.index) }); }
  if (z.swings.length) {
    const s = z.swings.at(-1), up = s.kind === 'low', from = s.index + 1;
    if (from < bars.length) marks.push({ tick: up ? z.hi : z.lo, kind: up ? 'high' : 'low', confirmed: false, text: (up ? 'h ' : 'l ') + vol(from, bars.length - 1) + '…' });
  }
  return { marks: marks.slice(-keep), swings: z.swings };
}

/**
 * DOM VWAP column (docs/STUDIES.md#vwap; DEFINITIONS archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#acceptance-flow2): mid and envelopes in ticks over the rows the period
 * selects at the data clock: session (t ≥ session start), rth (t ≥ the start of the RTH segment holding now: overnight,
 * regular hours, post-close), week / month (trading date — the day after the session's 17:00 open — in now's Monday–Sunday
 * week / calendar month), anchored (t ≥ anchorUs), seconds / minutes (t in (tLast − W, tLast], tLast = newest row), orders
 * (the rows of the last N runs of consecutive prints with the same placement time and side; fewer than N → null).
 * σ = √(Σq·k²/Σq − mid²); envelopes mid ± b·σ (sd) or mid × (1 ± b/100) (percent). Returns { mid, upper[], lower[], rows } or null.
 */
export function vwapPeriodExp(rows, { mode, value = 30, anchorUs = null, envelope = 'sd', bands = [], nowUs, sessionStartOf, rthSegmentStartOf, tradingDateOf }) {
  let pick = [];
  if (!rows.length) return null;
  if (mode === 'session') { const s = sessionStartOf(nowUs); pick = rows.filter(r => r.t >= s); }
  else if (mode === 'rth') { const s = rthSegmentStartOf(nowUs); pick = rows.filter(r => r.t >= s); }
  else if (mode === 'week' || mode === 'month') {
    const key = d => { if (mode === 'month') return d.slice(0, 7); const x = new Date(d + 'T00:00:00Z'), wd = (x.getUTCDay() + 6) % 7; return new Date(x.getTime() - wd * 86400e3).toISOString().slice(0, 10); };
    const want = key(tradingDateOf(nowUs)); pick = rows.filter(r => key(tradingDateOf(r.t)) === want);
  } else if (mode === 'anchored') pick = anchorUs == null ? [] : rows.filter(r => r.t >= anchorUs);
  else if (mode === 'seconds' || mode === 'minutes') { const W = value * (mode === 'minutes' ? 60e6 : 1e6), tl = rows[rows.length - 1].t; pick = rows.filter(r => r.t > tl - W && r.t <= tl); }
  else if (mode === 'orders') {
    const runs = []; let prev = null;
    for (const r of rows) { if (!prev || prev.t !== r.t || prev.side !== r.side) runs.push([]); runs[runs.length - 1].push(r); prev = r; }
    if (runs.length < value) return null; pick = runs.slice(-value).flat();
  }
  let q = 0, qk = 0, qk2 = 0; for (const r of pick) { q += r.size; qk += r.size * r.tick; qk2 += r.size * r.tick * r.tick; }
  if (!q) return null;
  const mid = qk / q, sigma = Math.sqrt(Math.max(0, qk2 / q - mid * mid));
  const on = bands.filter(b => b > 0), off = b => envelope === 'percent' ? mid * b / 100 : b * sigma;
  return { mid, sigma, upper: on.map(b => mid + off(b)), lower: on.map(b => mid - off(b)), rows: pick.length };
}

/**
 * DOM Signals column (docs/DOM.md catalog; DEFINITIONS archive/process-2026-11/DEFINITIONS_ACCEPTANCE_RULES.md#acceptance-flow2): marks per tick for signals with time in
 * (now − lookback, now]: A absorption (at its level), S stop-run sweep / W other sweep (at the sweep's last price), I iceberg
 * (at its level). list: [{ kind: 'A'|'S'|'W'|'I', time, tick }]. Returns Map tick → text ('A', 'A2 W', …: kinds in the
 * order A S W I, a count after the letter when > 1).
 */
export function signalMarksExp(list, nowUs, lookbackUs) {
  const m = new Map();
  for (const x of list) { if (!(x.time > nowUs - lookbackUs && x.time <= nowUs)) continue; let r = m.get(x.tick); if (!r) m.set(x.tick, r = { A: 0, S: 0, W: 0, I: 0 }); r[x.kind]++; }
  return new Map([...m].map(([k, r]) => [k, ['A', 'S', 'W', 'I'].filter(c => r[c]).map(c => c + (r[c] > 1 ? r[c] : '')).join(' ')]));
}

/** Burst state of the instant speed (docs/TAPE.md#speed): BURST when the value is > 0 and ≥ a known p95. */
export const burstOf = (value, p95) => value != null && value > 0 && p95 != null && value >= p95;
