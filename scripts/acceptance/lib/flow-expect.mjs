// Independent expected values for the acceptance/flow suite (scripts/acceptance/checks/flow.mjs): DOM, tape, heatmap,
// MBO and order-flow rows (docs/ACCEPTANCE.md F10–F13, E rows). Written from the documented rules — docs/LIVE_PROTOCOL.md
// (bridge lines), docs/TAPE.md, docs/DOM.md, docs/HEATMAP.md, docs/DEFINITIONS.md — and imports nothing from server/ or
// src/. The recording is read by ./recording.mjs (segment order, gzip members) and streamed here line by line, so a full
// day of market-by-order lines never has to be held in memory.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { segmentOrder, decodeSegment, folderOf } from './recording.mjs';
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
 * The two books from the documented lines (docs/LIVE_PROTOCOL.md, docs/DOM.md, docs/handoff/2026-10-22-server-residuals.md):
 * - market by price: `QI` (rp 0 or rows) replaces the book; `Q` sets a level (size 0 removes); after a `GAP` level updates
 *   are dropped until the next `QI`;
 * - market by order: `D` ops I image (only while rebuilding; an order a live update touched during the rebuild keeps the
 *   live update), N new, C change, X delete; size −1 = not supplied (previous size kept); the first `D` starts a rebuild,
 *   `DE` ends it (rp ≠ 0: error); a `GAP` starts a new rebuild;
 * - `BB` best bid / offer (price null = side empty).
 * Each order keeps the largest size it displayed (`peak`, iceberg evidence).
 */
export class Books {
  constructor(tickSize) {
    this.tick = p => toTick(p, tickSize);
    this.bids = new Map(); this.asks = new Map(); this.bidN = new Map(); this.askN = new Map(); this.mbpReady = false; this.wait = false;
    this.orders = new Map(); this.mboState = 'empty'; this.touched = new Set(); this.peaks = new Map();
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
        if (r[11] !== 'I') this.updates++; // an update, not a line of a rebuild image
        if (op === 'I') {
          if (this.mboState !== 'rebuilding' || this.touched.has(id)) return;
          this.orders.set(id, { side, tick, size: Math.max(size, 0) });
          this.peaks.set(id, Math.max(this.peaks.get(id) || 0, size));
          return;
        }
        if (this.mboState === 'rebuilding') this.touched.add(id);
        const prev = this.orders.get(id);
        if (op === 'X') { this.orders.delete(id); return; }
        if (size < 0) size = prev ? prev.size : 0;
        this.orders.set(id, { side, tick, size });
        this.peaks.set(id, Math.max(this.peaks.get(id) || 0, size));
        return;
      }
      case 'DE': this.mboState = r[3] === 0 || r[3] == null ? 'ready' : 'error'; this.touched.clear(); return;
    }
  }
  rebuild() { this.orders = new Map(); this.touched.clear(); this.mboState = 'rebuilding'; }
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
 * pct) and fewer than minSample references → warming up (no bubble). Returns { count, warming, thresholds: Map minute → value }.
 */
export function rawBubbles(rows, fromUs, { threshold = 'auto', mode = 'volume', pct = 99.5, minutes = 30, minSample = 100, floor = 10, sessionOf: sessionAt }) {
  // q per print: volume / split = contracts; delta = |buy − sell| = contracts of a print with a side, none without one.
  const qOf = r => mode === 'delta' ? (r.side ? r.size : null) : r.size;
  let count = 0, warming = 0; const thresholds = new Map(), sorted = rows; // tape rows are in placement order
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
      thresholds.set(M, q.length < minSample ? null : Math.max(floor, nearestRank(q, pct)));
    }
    const th = thresholds.get(M);
    if (th == null) warming++; else if (q >= th) count++;
  }
  return { count, warming, thresholds };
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
