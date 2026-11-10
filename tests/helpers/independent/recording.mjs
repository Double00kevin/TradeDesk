// Independent reader of TradeDesk recordings (runtime/live-store) for final acceptance (archive/process-2026-11/ACCEPTANCE.md).
//
// Written from the documented format (docs/LIVE_PROTOCOL.md "Bridge lines", "Recorder and replay", "Five different times")
// and NOT from the desk's reader: it imports nothing from server/ or src/. It is the EXPECTED side of every automated
// check: what the desk displays is compared with what this reader and ./expect.mjs derive from the raw files.
//
// Layout: <store>/<YYYY-MM-DD of receive time, UTC>/<source>/<KEY with ':' → '_'>/<HH>.ndjson.gz, then <HH>.p001.ndjson.gz …
// Each line is one JSON array [receiveUs, TYPE, …fields of the bridge line]. Segments of one hour are read in part order;
// a segment that does not decode to its end is read up to its last complete line and the rest is reported (never guessed).
import { readdir, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pushAll } from './arrays.mjs';

const SEGMENT = /^(\d{2})(?:\.p(\d{3}))?\.ndjson\.gz$/;
/**
 * A recording folder's market key, read from the folder format itself: the first _ stands for the colon. In a US or FX folder the other _ stand for
 * a slash (US_BRK_B is US:BRK/B, FX_EUR_USD is FX:EUR/USD), and a leading _ stays (US__SPX is US:_SPX).
 */
export function folderKey(folder) {
  const i = folder.indexOf('_'); if (i < 0) return folder;
  const exchange = folder.slice(0, i), symbol = folder.slice(i + 1);
  return exchange + ':' + ((exchange === 'US' || exchange === 'FX') && symbol[0] !== '_' ? symbol.split('_').join('/') : symbol);
}
export const folderOf = key => String(key).replace(/[^A-Za-z0-9._-]/g, '_');

/** Segment names of a folder in recorded order (hour, then part). */
export function segmentOrder(names) {
  return names.map(name => { const m = SEGMENT.exec(name); return m ? { name, hour: Number(m[1]), part: m[2] ? Number(m[2]) : 0 } : null; })
    .filter(Boolean).sort((a, b) => a.hour - b.hour || a.part - b.part);
}

/**
 * Decode one gzip segment (all members), line by line (a busy hour can exceed the largest string a JS engine holds, so the
 * text is never joined). Returns { lines, complete, error, torn }: with `onLine` each complete line is passed to it and
 * `lines` is empty; without it the lines are collected. On a decode error the lines decoded before it are kept; a partial
 * last line is dropped and counted (`torn`).
 */
export async function decodeSegment(bytes, onLine = null) { return decodeFrom(Readable.from([bytes]), onLine); }
/** decodeSegment of a segment file, streamed from disk (the compressed file is never held whole either). */
export async function decodeSegmentFile(path, onLine = null) { return decodeFrom(createReadStream(path), onLine); }
async function decodeFrom(input, onLine) {
  const lines = [], emit = onLine || (l => lines.push(l));
  let error = null, rest = Buffer.alloc(0);
  await new Promise((resolve, reject) => {
    const z = createGunzip();
    z.on('data', c => {
      let buf = rest.length ? Buffer.concat([rest, c]) : c, from = 0, nl;
      while ((nl = buf.indexOf(10, from)) >= 0) { if (nl > from) emit(buf.toString('utf8', from, nl)); from = nl + 1; }
      rest = buf.subarray(from);
    });
    z.on('error', e => { error = e.message; input.destroy?.(); resolve(); });
    z.on('end', resolve);
    input.on('error', reject); // the file itself cannot be read: an error, as readFile's was
    input.pipe(z);
  });
  const torn = rest.length ? 1 : 0;
  return { lines, complete: !error && !torn, error, torn };
}
/** Days (UTC folders) a receive-time range touches, one either side for safety. */
function daysFor(fromUs, toUs) {
  const out = [], first = Math.floor(fromUs / 86400e6) - 1, last = Math.floor(toUs / 86400e6) + 1;
  for (let d = first; d <= last; d++) out.push(new Date(d * 86400e3).toISOString().slice(0, 10));
  return out;
}

/**
 * Every record of one instrument with fromUs ≤ receiveUs ≤ toUs, in recorded order: [receiveUs, TYPE, …]; with `types`,
 * only records of those types (others are counted, not parsed). `report` gets segment, line and damage counts.
 */
export async function readRecords(store, opts) {
  const out = [], report = await forEachRecord(store, opts, r => { out.push(r); });
  return { records: out, report };
}
/**
 * readRecords without holding the records: each record (same selection, same order) is passed to `onRecord` as it is decoded,
 * segment files are streamed from disk. Returns the report. For a live day (millions of book / MBO / BBO lines) this keeps the
 * harness's memory at one segment's decode buffers plus whatever `onRecord` keeps.
 */
export async function forEachRecord(store, { source, key, fromUs, toUs, types = null }, onRecord) {
  const want = types ? new Set(types) : null, TYPE = /^\[\s*-?[\d.e+]+\s*,\s*"([A-Z]+)"/;
  const report = { segments: 0, lines: 0, unparsable: 0, damaged: [], torn: 0 };
  for (const day of daysFor(fromUs, toUs)) {
    const dir = join(store, day, source, folderOf(key));
    let names; try { names = await readdir(dir); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    for (const seg of segmentOrder(names)) {
      const hourStart = Date.parse(day + 'T' + String(seg.hour).padStart(2, '0') + ':00:00Z') * 1000;
      if (hourStart > toUs || hourStart + 3600e6 <= fromUs) continue;
      const d = await decodeSegmentFile(join(dir, seg.name), line => {
        if (want) { const m = TYPE.exec(line); if (m && !want.has(m[1])) { report.lines++; return; } } // a type not asked for: counted, not parsed
        let r; try { r = JSON.parse(line); } catch { report.unparsable++; return; }
        if (!Array.isArray(r) || typeof r[0] !== 'number' || typeof r[1] !== 'string') { report.unparsable++; return; }
        report.lines++;
        if (r[0] < fromUs || r[0] > toUs) return;
        onRecord(r);
      });
      report.segments++; report.torn += d.torn;
      if (!d.complete) report.damaged.push({ file: day + '/' + seg.name, error: d.error, torn: d.torn });
    }
  }
  return report;
}

/** Instruments recorded for a UTC day and source: ['CME:ESZ6', …] (folder names back to keys). */
export async function recordedKeys(store, day, source, { busiestFirst = false } = {}) {
  let names = []; try { names = await readdir(join(store, day, source)); } catch { return []; }
  if (!busiestFirst) return names.map(folderKey).sort();
  // Busiest first (recorded bytes that day), so a default run picks instruments with data rather than idle aliases.
  const sized = [];
  for (const n of names) { let bytes = 0; try { for (const f of await readdir(join(store, day, source, n))) { if (SEGMENT.test(f)) bytes += (await stat(join(store, day, source, n, f))).size; } } catch {} sized.push({ key: folderKey(n), bytes }); }
  return sized.sort((a, b) => b.bytes - a.bytes || (a.key < b.key ? -1 : 1)).map(x => x.key);
}

const SIDE = { B: 1, S: -1 };
/**
 * Indices of `sizes` summing exactly to `target`, or null — the same bounded search as the desk's planHistory (≤ 64 rows,
 * target ≤ 200,000; the first subset found by ascending partial sums), written here again so the reader stays independent of
 * src/core/tape.mjs while choosing the same rows (docs/LIVE_PROTOCOL.md back-fill merge, DEFINITIONS #history-partly-held).
 */
function subsetSum(sizes, target) {
  if (sizes.length > 64 || target > 200000) return null;
  const from = new Map([[0, -1]]), via = new Map();
  for (let j = 0; j < sizes.length; j++) {
    for (const [sum] of [...from]) { const next = sum + sizes[j]; if (next <= target && !from.has(next)) { from.set(next, sum); via.set(next, j); } }
    if (from.has(target)) break;
  }
  if (!from.has(target)) return null;
  const pick = []; for (let sum = target; sum > 0; sum = from.get(sum)) pick.push(via.get(sum));
  return pick.reverse();
}
/**
 * The trade tape a desk replay holds at clock `untilUs` (records with receiveUs ≤ untilUs), from the documented rules:
 * - live prints: `T`/`TC` with cb ≠ I, a price and size > 0; bar time = source time (receive time when absent); a print
 *   whose time is earlier than the tape's previous row is placed at that row's time (late print, own time kept);
 * - history back-fill: rows (`T` cb H, field 13 = request id) of an HTO window, merged when its HTE/HTF arrives: per
 *   (time, price, side) group up to the time of the first live print after the window opened, only the quantity the tape
 *   does not hold (live prints and rows an earlier window inserted alike) is inserted — a group the tape does not hold is inserted whole; rows equal to unmatched tape prints are
 *   dropped first; a remainder that is not exactly the missing quantity is ambiguous (counted): the first subset of it with
 *   exactly the missing quantity is inserted (the desk's bounded search), nothing when none has it.
 *   History order: a window whose rows run newest first (more descending than ascending time steps; with no direction to see,
 *   a `rithmic` recording — Rithmic sends newest first) is reversed to exchange order before merging; inserted rows of one
 *   time keep that order.
 * Returns { rows: [{ t, srcT, price, size, side, cond, hist }], ambiguous, lastReceiveUs, corrections }.
 */
export function tapeFrom(records, untilUs = Infinity, { source = null } = {}) {
  const tape = new TapeBuilder({ source });
  for (const r of records) { if (r[0] > untilUs) break; tape.push(r); }
  return tape.result();
}
/**
 * The tapeFrom rules applied one record at a time (records in recorded order, the caller stops at its cut-off), so a caller
 * can stream a recording and read the tape at several cut-offs in one pass without holding the records. `rows` is the tape
 * so far (live array; do not change it).
 */
export class TapeBuilder {
  constructor({ source = null } = {}) { this.source = source; this.rows = []; this.windows = new Map(); this.ambiguous = 0; this.corrections = 0; this.lastReceiveUs = null; }
  result() { return { rows: this.rows, ambiguous: this.ambiguous, lastReceiveUs: this.lastReceiveUs, corrections: this.corrections }; }
  merge(id) {
    const rows = this.rows, source = this.source;
    const w = this.windows.get(id); if (!w || w.done) return; w.done = true;
    const wrows = w.rows; w.rows = null; // a merged window takes no more rows: release them
    const limit = w.firstLive ?? Infinity; // this window's own cut-off (a request id can be reused by a later window)
    const groups = new Map(), heldBy = new Map(), add = [];
    let down = 0, up = 0;
    for (let i = 1; i < wrows.length; i++) { if (wrows[i].t < wrows[i - 1].t) down++; else if (wrows[i].t > wrows[i - 1].t) up++; }
    const ordered = down > up || (down === up && source === 'rithmic') ? [...wrows].reverse() : wrows;
    ordered.forEach((h, k) => { h.ord = k; });
    for (const h of ordered) { if (h.t > limit) continue; const g = h.t + '|' + h.price + '|' + h.side; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(h); }
    // Held = every print the tape holds, live or inserted by an earlier window (a re-subscribe or a desk restart asks for
    // the same history again: its rows are already on the tape and are not trades the tape lacks).
    for (const r of rows) { const g = r.srcT + '|' + r.price + '|' + r.side; if (groups.has(g)) { if (!heldBy.has(g)) heldBy.set(g, []); heldBy.get(g).push(r.size); } }
    for (const [g, hist] of groups) {
      const held = heldBy.get(g) || [];
      const histQty = hist.reduce((a, r) => a + r.size, 0), heldQty = held.reduce((a, b) => a + b, 0);
      if (!held.length) { pushAll(add, hist); continue; }
      if (histQty <= heldQty) continue;
      // Rows equal to the tape's prints are dropped first (for each held print in tape order, the first remaining row of its
      // size); the rest go in when they make exactly the missing quantity; otherwise the group is ambiguous and the first
      // subset (bounded search, the desk's) making exactly the missing quantity goes in, or nothing when none does.
      const rest = [...hist];
      for (const size of held) { const k = rest.findIndex(h => h.size === size); if (k >= 0) rest.splice(k, 1); }
      const missing = histQty - heldQty, restQty = rest.reduce((a, r) => a + r.size, 0);
      if (restQty === missing) pushAll(add, rest);
      else { this.ambiguous++; const pick = subsetSum(rest.map(r => r.size), missing); if (pick) pushAll(add, pick.sort((a, b) => a - b).map(j => rest[j])); }
    }
    if (!add.length) return;
    // One merge in time order: an inserted row goes after tape rows with the same or an earlier time (in the window's exchange order).
    const ins = [...add].sort((a, b) => a.t - b.t || a.ord - b.ord).map(({ ord, ...h }) => h);
    const merged = []; let j = 0;
    for (const r of rows) { while (j < ins.length && ins[j].t < r.t) merged.push(ins[j++]); merged.push(r); }
    while (j < ins.length) merged.push(ins[j++]);
    this.rows = merged;
  }
  /** One record (the caller has checked its cut-off). */
  push(r) {
    this.lastReceiveUs = r[0];
    const type = r[1];
    if (type === 'HTO') { this.windows.set(r[5], { rows: [], done: false, firstLive: null }); return; }
    if (type === 'HTE') { this.merge(r[2]); return; }
    if (type === 'HTF') { this.merge(r[3]); return; }
    if (type === 'TX' || type === 'TR') { this.corrections++; return; }
    if (type !== 'T' && type !== 'TC') return;
    const cb = r[3], src = r[4], price = r[5], size = r[6];
    if (cb === 'I' || price == null || !(size > 0)) return;
    const time = src > 0 ? src : r[11], side = SIDE[r[7]] || 0, cond = type === 'TC' || (r[10] || '') !== '';
    if (cb === 'H') { const w = this.windows.get(r[14]); if (w && !w.done) w.rows.push({ t: time, srcT: time, price, size, side, cond, hist: true }); return; }
    for (const w of this.windows.values()) if (!w.done && w.firstLive == null) w.firstLive = time; // first live print after this window opened
    const rows = this.rows, prev = rows.length ? rows[rows.length - 1].t : -Infinity;
    rows.push({ t: Math.max(time, prev), srcT: time, price, size, side, cond, hist: false });
  }
}

/** Best bid/offer at the cutoff from BB lines (price null = side empty). */
export function bboFrom(records, untilUs = Infinity) {
  const bbo = { bid: null, bidSize: 0, ask: null, askSize: 0, time: null };
  for (const r of records) {
    if (r[0] > untilUs) break;
    if (r[1] !== 'BB') continue;
    if (r[3] === 'B') { bbo.bid = r[4]; bbo.bidSize = r[4] == null ? 0 : r[5]; } else { bbo.ask = r[4]; bbo.askSize = r[4] == null ? 0 : r[5]; }
    bbo.time = r[8];
  }
  return bbo;
}
