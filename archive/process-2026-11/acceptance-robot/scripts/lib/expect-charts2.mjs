// Independent expected values for the second chart acceptance batch (scripts/acceptance/checks/charts2.mjs), from the
// documented rules only (docs/CHART.md, docs/STUDIES.md, docs/DEFINITIONS.md, docs/SCANNER.md, docs/LIVE_PROTOCOL.md,
// docs/PATTERN.md). Imports nothing from server/ or src/.
// Input: trade rows from ./recording.mjs tapeFrom ({ t, price, size, side }); records [receiveUs, TYPE, …] from readRecords.
import { inflateSync } from 'node:zlib';
import { toTick, zoneParts, zoneTime, sessionStartUs, valueArea, volumeProfile } from './expect.mjs';
import { maxOf, minOf } from './arrays.mjs';

const pad = n => String(n).padStart(2, '0');
const ymd = p => p.y + '-' + pad(p.m) + '-' + pad(p.d);
const addDays = ({ y, m, d }, n) => { const x = new Date(Date.UTC(y, m - 1, d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };

// ---- trading dates and period bars (docs/CHART.md#bars) ----------------------------------------------------------------------
/** Trading date of a trade (CME: the session opening at 17:00 Chicago counts toward the next calendar day). "YYYY-MM-DD". */
export function tradingDateOf(us) { return ymd(addDays(zoneParts(sessionStartUs(us)), 1)); }
/** `fn(us)` memoised per whole minute (sessions and trading dates change only on a minute; the time-zone work is slow per print). */
export function perMinute(fn) { const memo = new Map(); return us => { const m = Math.floor(us / 60e6); let v = memo.get(m); if (v === undefined) memo.set(m, v = fn(m * 60e6)); return v; }; }
/**
 * Day / week / month bars (`{ kind: 'period' }`): trades grouped by trading date; week = Monday–Sunday of trading dates;
 * month = calendar month of trading dates. start = 00:00 Chicago of the period's first calendar day (day: the date; week:
 * its Monday; month: the 1st). Returns bars in ticks: { start, open, high, low, close, volume, buy, sell, trades }.
 */
export function periodBars(rows, tickSize, unit = 'day') {
  const dateOf = perMinute(tradingDateOf), bars = [], keyOf = r => { const [y, m, d] = dateOf(r.t).split('-').map(Number);
    if (unit === 'day') return { y, m, d };
    if (unit === 'month') return { y, m, d: 1 };
    const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay(), back = (wd + 6) % 7; return addDays({ y, m, d }, -back); };
  let b = null, key = '';
  for (const r of rows) {
    const k = keyOf(r), ks = ymd(k), tk = toTick(r.price, tickSize);
    if (!b || ks !== key) { key = ks; b = { start: zoneTime({ ...k, h: 0, mi: 0, s: 0 }), date: ks, open: tk, high: tk, low: tk, close: tk, volume: 0, buy: 0, sell: 0, trades: 0 }; bars.push(b); }
    b.high = Math.max(b.high, tk); b.low = Math.min(b.low, tk); b.close = tk; b.volume += r.size; b.trades++; if (r.side > 0) b.buy += r.size; else if (r.side < 0) b.sell += r.size;
  }
  return bars;
}

// ---- delta bars (F06.02) -------------------------------------------------------------------------------------------------------
/**
 * Absolute-delta bars of N: the threshold is checked before each trade is added — a bar closes once |buy − sell| has
 * reached N and the next trade opens the next bar; a trade is never split; trades without a side do not move delta.
 * overshoot = |delta| − N of a completed bar (≥ 0). Bars in ticks.
 */
export function deltaBars(rows, tickSize, n) {
  const bars = []; let b = null;
  for (const r of rows) {
    const k = toTick(r.price, tickSize);
    if (!b || Math.abs(b.buy - b.sell) >= n) { b = { start: r.t, open: k, high: k, low: k, close: k, volume: 0, buy: 0, sell: 0, trades: 0 }; bars.push(b); }
    b.high = Math.max(b.high, k); b.low = Math.min(b.low, k); b.close = k; b.volume += r.size; b.trades++; if (r.side > 0) b.buy += r.size; else if (r.side < 0) b.sell += r.size;
  }
  for (const x of bars) { x.delta = x.buy - x.sell; x.noSide = x.volume - x.buy - x.sell; x.overshoot = Math.max(0, Math.abs(x.delta) - n); }
  return bars;
}

// ---- rolling VWAP and envelopes (docs/STUDIES.md#vwap) ------------------------------------------------------------------------
/** Rolling VWAP over trades with time in (t − W, t], t = the bar's last trade; σ the volume-weighted population deviation. Ticks. */
export function rollingVwap(rows, tickSize, lastTradeUs, windowUs) {
  let q = 0, pq = 0, p2q = 0;
  for (const r of rows) { if (r.t <= lastTradeUs - windowUs || r.t > lastTradeUs) continue; const k = toTick(r.price, tickSize); q += r.size; pq += k * r.size; p2q += k * k * r.size; }
  if (!q) return null; const v = pq / q; return { vwap: v, sigma: Math.sqrt(Math.max(0, p2q / q - v * v)), volume: q };
}
/** Envelope k of a VWAP: σ bands (vwap ± kσ) or percent bands (vwap × (1 ± k / 100)). */
export const envelope = (w, k, kind = 'sd') => kind === 'percent' ? { upper: w.vwap * (1 + k / 100), lower: w.vwap * (1 - k / 100) } : { upper: w.vwap + k * w.sigma, lower: w.vwap - k * w.sigma };

// ---- sessions: marker, levels, previous close, naked POC, composite (docs/STUDIES.md, docs/CHART.md#markers) --------------
/** RTH window [08:30, 15:00) Chicago of a trading date "YYYY-MM-DD" (CME equity index). */
export function rthOf(date) { const [y, m, d] = date.split('-').map(Number); return { from: zoneTime({ y, m, d, h: 8, mi: 30 }), to: zoneTime({ y, m, d, h: 15, mi: 0 }) }; }
/**
 * Session Marker (docs/STUDIES.md#context-studies, `sessmark` ETH open + RTH open + RTH close): before the first bar of each
 * session after the first bar shown (kind eth, label the trading date), and before the first bar of a session that starts
 * inside (rthOpen, "RTH") or after (rthClose, "RTH close") the trading date's regular hours. bars: [{ start }] in order.
 */
export function sessionMarks(bars, { eth = true, rthOpen = true, rthClose = true } = {}) {
  const out = []; let prevSes = null, prevPart = -1;
  bars.forEach((b, i) => {
    const ses = sessionStartUs(b.start), date = tradingDateOf(b.start), w = rthOf(date), part = b.start < w.from ? 0 : b.start < w.to ? 1 : 2;
    if (i > 0) {
      if (ses !== prevSes && eth) out.push({ index: i, start: b.start, kind: 'eth', label: date });
      if (ses === prevSes && part !== prevPart && part > 0) { const k = part === 1 ? 'rthOpen' : 'rthClose'; if (k === 'rthOpen' ? rthOpen : rthClose) out.push({ index: i, start: b.start, kind: k, label: part === 1 ? 'RTH' : 'RTH close' }); }
    }
    prevSes = ses; prevPart = part;
  });
  return out;
}
/** Session levels: prior session high / low / close (its last trade) and current session open / high / low, in ticks. */
export function sessionLevelsOf(prevRows, curRows, tickSize) {
  const T = r => toTick(r.price, tickSize), out = {};
  if (prevRows.length) Object.assign(out, { PDH: maxOf(prevRows, T), PDL: minOf(prevRows, T), PDC: T(prevRows.at(-1)) });
  if (curRows.length) Object.assign(out, { Open: T(curRows[0]), SH: maxOf(curRows, T), SL: minOf(curRows, T) });
  return out;
}
/**
 * The middle of the widest clear stretch of [top, bottom) once the `bands` [lo, hi] (things drawn over a row: its number's line,
 * outline edges, marks, the last-price line) are taken out; null when no stretch is at least `min` px (pixel probes, LOOK-FP-FORMAT).
 */
export function clearSpan(top, bottom, bands, min = 3) {
  let best = null, from = top;
  for (const [lo, hi] of [...bands, [bottom, bottom]].sort((p, q) => p[0] - q[0])) { const to = Math.min(lo, bottom); if (to > from && (!best || to - from > best[1] - best[0])) best = [from, to]; from = Math.max(from, hi); }
  return best && best[1] - best[0] >= min ? (best[0] + best[1]) / 2 : null;
}
/** Naked POC of the previous session: its POC (70 %, desk POC rule) and the first later trade at exactly that price. */
export function nakedPoc(prevRows, laterRows, tickSize) {
  const va = valueArea(volumeProfile(prevRows, tickSize), 70), touch = laterRows.find(r => toTick(r.price, tickSize) === va.poc) || null;
  return { poc: va.poc, vah: va.vah, val: va.val, touchedAt: touch ? touch.t : null };
}

// ---- TD Pace & Pressure events (docs/DEFINITIONS.md#td-pace, pass rule #td-pace-acceptance) -------------------------------
/**
 * TD Pace & Pressure per evaluated second (DEFINITIONS F08.06 steps 1–6 with the acceptance reading written there):
 * seconds t = every whole second from `restartUs` + W up to the data clock (the newest trade's time); r = volume in
 * (t − W, t] ÷ W; baseline = median (mean of the two middle values for an even count) of the per-second window volumes of
 * the seconds s in (t − B, t − W] since the restart, ÷ W, defined once there are ≥ baselineMin × 60 of them; I = r ÷ b;
 * P = (buy − sell) ÷ (buy + sell) in the window. Events: acceleration, slowdown, exhaustion (definition steps 4–6).
 * rows: trade rows in tape order, all at or after `restartUs`. Returns { seconds: Map t → { r, b, I, P }, events: [] }.
 */
export function paceEvents(rows, tickSize, restartUs, { W = 10, B = 30 * 60, baselineMin = 10, accel = 2, rise = 1.5, slow = 0.75, follow = 60, ext = 1, minPressure = 0.3 } = {}) {
  const S = 1e6, seconds = new Map(), events = [], vols = [];
  if (!rows.length) return { seconds, events };
  const clock = rows.at(-1).t, first = Math.ceil((restartUs + W * S) / S) * S;
  let lo = 0, hi = 0, vol = 0, buy = 0, sell = 0, armed = true, below = 0, pending = null, j = 0, added = 0;
  while (lo < rows.length && rows[lo].t <= first - W * S) lo++; hi = lo;
  const volAt = new Map(), base = []; // base: sorted window volumes of the seconds in (t − B, t − W]
  const ins = v => { let a = 0, z = base.length; while (a < z) { const m = (a + z) >> 1; if (base[m] < v) a = m + 1; else z = m; } base.splice(a, 0, v); };
  const del = v => { let a = 0, z = base.length; while (a < z) { const m = (a + z) >> 1; if (base[m] < v) a = m + 1; else z = m; } base.splice(a, 1); };
  for (let t = first; t <= clock; t += S) {
    // the window (t − W, t]: rows hi..; rows with r.t ≤ t − W leave
    while (hi < rows.length && rows[hi].t <= t) { const r = rows[hi++]; vol += r.size; if (r.side > 0) buy += r.size; else if (r.side < 0) sell += r.size;
      if (pending) { const k = toTick(r.price, tickSize); pending.beyond = pending.d > 0 ? Math.max(pending.beyond, k) : Math.min(pending.beyond, k); } }
    while (lo < hi && rows[lo].t <= t - W * S) { const r = rows[lo++]; vol -= r.size; if (r.side > 0) buy -= r.size; else if (r.side < 0) sell -= r.size; }
    const r = vol / W; vols.push({ t, vol }); volAt.set(t, vol); volAt.delete(t - (W + 2) * S);
    while (added < vols.length && vols[added].t <= t - W * S) ins(vols[added++].vol); // samples in (t − B, t − W]
    while (j < added && vols[j].t <= t - B * S) del(vols[j++].vol);
    const med =base.length >= baselineMin * 60 ? (base.length % 2 ? base[(base.length - 1) / 2] : (base[base.length / 2 - 1] + base[base.length / 2]) / 2) : null;
    const b = med == null ? null : med / W, I = b != null && b > 0 ? r / b : null, P = buy + sell > 0 ? (buy - sell) / (buy + sell) : null;
    seconds.set(t, { r, b, I, P });
    if (pending && t > pending.t + follow * S) pending = null;
    else if (pending && I != null && I <= slow) {
      events.push({ kind: 'slowdown', t, d: pending.d, I, ref: pending.t });
      const moved = pending.d > 0 ? pending.beyond >= pending.extreme + ext : pending.beyond <= pending.extreme - ext;
      if (!moved) events.push({ kind: 'exhaustion', t, d: pending.d, I, ref: pending.t });
      pending = null;
    }
    const prev = volAt.get(t - W * S);
    if (armed && I != null && I >= accel && prev != null && r >= rise * (prev / W) && P != null && Math.abs(P) >= minPressure) {
      const d = Math.sign(P); let extreme = null;
      for (let k = lo; k < hi; k++) { const x = toTick(rows[k].price, tickSize); extreme = extreme == null ? x : d > 0 ? Math.max(extreme, x) : Math.min(extreme, x); }
      events.push({ kind: 'accel', t, d, I, r, b, P, extreme }); armed = false; below = 0; pending = { t, d, extreme, beyond: extreme };
    } else { if (I != null && I < accel) below++; else below = 0; if (!armed && below >= W) armed = true; }
  }
  return { seconds, events };
}

// ---- Deep Delta "Order" unit (docs/STUDIES.md#deep-delta, docs/LIVE_PROTOCOL.md#order-events, DEFINITIONS F08.05 / H7) ------
/**
 * Resting-liquidity change rows from the recorded market-by-order (D) and trade (T / TC) lines after `fromUs` (the feed's
 * coverage start), in recorded order: an add (+size added, size = the order's size), an increase in place (+increase,
 * size = the increase), a decrease or delete (the decrease split into fill — quantity of prints naming the order as passive
 * since its previous decrease, plus prints arriving within 1 s after it — and pull, size = the order's size before it), a
 * price change = delete at the old price and add at the new one. Times are source times made non-decreasing in processing
 * order. `book`: the resting orders at `fromUs` (id → { side, size, price }) taken from the lines before it.
 */
export function orderRows(records, fromRecvUs, untilRecvUs) {
  const b = new OrderRowBuilder(fromRecvUs);
  for (const r of records) { if (r[0] > untilRecvUs) break; b.add(r); }
  return b.result();
}
/** orderRows one record at a time (a recording streamed from its start: only the resting book is kept before the feed began). */
export class OrderRowBuilder {
  constructor(fromRecvUs) { Object.assign(this, { from: fromRecvUs, book: new Map(), rows: [], pend: new Map(), last: new Map(), lastT: 0, image: false }); }
  time(t) { return (this.lastT = Math.max(t || 0, this.lastT)); }
  add(r) {
    const live = r[0] > this.from, { book, rows, pend, last } = this;
    if (r[1] === 'DE') { this.image = false; return; }
    if (r[1] === 'D') {
      const [, , , op, sideCh, price, size, id] = r, side = sideCh === 'B' ? 0 : 1, o = book.get(id);
      if (op === 'I') { if (!this.image) { book.clear(); this.image = true; } book.set(id, { side, price, size }); return; } // a book image (rebuild) replaces the book
      this.image = false; const t = live ? this.time(r[10]) : 0;
      const dec = (prev, amount) => { const p = pend.get(id) || 0, fill = Math.min(amount, p); pend.set(id, p - fill); const row = { t, side: prev.side, price: prev.price, add: 0, pull: amount - fill, fill, size: prev.size }; rows.push(row); last.set(id, row.pull > 0 ? { row, at: t } : null); };
      if (op === 'N') { book.set(id, { side, price, size }); if (live) { rows.push({ t, side, price, add: size, pull: 0, fill: 0, size }); last.set(id, null); } return; }
      if (op === 'X') { if (o) { if (live) dec(o, o.size); book.delete(id); } return; }
      if (op === 'C') {
        if (!o) { book.set(id, { side, price, size }); if (live) rows.push({ t, side, price, add: size, pull: 0, fill: 0, size }); return; }
        if (live) {
          if (o.price !== price) { dec(o, o.size); rows.push({ t, side, price, add: size, pull: 0, fill: 0, size }); last.set(id, null); }
          else if (size < o.size) dec(o, o.size - size);
          else if (size > o.size) rows.push({ t, side, price, add: size - o.size, pull: 0, fill: 0, size: size - o.size, newSize: size });
        }
        book.set(id, { side, price, size });
      }
      return;
    }
    if ((r[1] === 'T' || r[1] === 'TC') && live && r[3] !== 'I' && r[3] !== 'H') {
      const pid = r[9] == null ? '' : String(r[9]), q = r[6]; const t = this.time(r[4]); if (!pid || !(q > 0)) return;
      const l = last.get(pid); let rest = q;
      if (l && l.row.pull > 0 && t - l.at <= 1e6) { const mv = Math.min(rest, l.row.pull); l.row.pull -= mv; l.row.fill += mv; rest -= mv; }
      if (rest > 0 && (book.has(pid) || !last.has(pid))) pend.set(pid, (pend.get(pid) || 0) + rest);
    }
  }
  result() { return { rows: this.rows, clockUs: this.lastT }; }
}
/** Deep Delta Order unit per bar: Σ over rows with t in the bar (t ≤ throughUs) of (bid add − bid pull) − (ask add − ask pull), size range [min, max). */
export function orderDelta(rows, fromUs, toUs, [min, max], { increaseBy = 'added' } = {}) {
  // increaseBy 'added' (the documented rule: an increase in place is filtered by the size added) or 'new' (by the order's new
  // displayed size — a reading reported beside the result when the two differ, to name the cause).
  let d = 0; const inRange = s => s >= min && (!max || s < max);
  for (const x of rows) { if (x.t < fromUs || x.t > toUs) continue; const addSize = increaseBy === 'new' && x.newSize != null ? x.newSize : x.size; const net = (x.add && inRange(addSize) ? x.add : 0) - (x.pull && inRange(x.size) ? x.pull : 0); d += x.side === 0 ? net : -net; }
  return d;
}

// ---- MBO-derived iceberg input (docs/PATTERN.md#mbo) ---------------------------------------------------------------------------
/**
 * Iceberg contracts booked per bar from the signals' size histories: each increase counts once, in the first bar whose end is
 * after the time it became known (+ bid / passive buyer, − ask); increases known at or after the end of the last completed
 * bar are not used; totals per bar; a bar where a change inside a signal's `histGap` is booked is null (unknown). bars: [{ start, end }] (end of a time bar = start + period). Returns numbers (or null after the last completed bar).
 */
export function icebergBooked(signals, bars, lastCompleteEnd) {
  const out = bars.map(b => b.end <= lastCompleteEnd ? 0 : null), unknown = new Set();
  for (const s of signals) {
    if (s.kind !== 'iceberg' || !Array.isArray(s.hist)) continue;
    let prev = 0; const sgn = s.side > 0 ? 1 : s.side < 0 ? -1 : 0, gap = Array.isArray(s.histGap) ? s.histGap : null;
    for (const [known, size] of s.hist) {
      const inc = size - prev; prev = size; if (!inc || known >= lastCompleteEnd) continue;
      const k = bars.findIndex(b => b.end > known); if (k < 0) continue;
      // A size history with a gap (histGap: older changes dropped by the hub) makes the bar where a change inside it is booked
      // unknown (docs/PATTERN.md#mbo "Booking": "A size history with a gap (histGap) makes the bar where it is booked … unknown").
      if (gap && known >= gap[0] && known <= gap[1]) unknown.add(k);
      if (inc > 0 && out[k] != null) out[k] += sgn * inc;
    }
  }
  for (const k of unknown) out[k] = null;
  return out;
}

// ---- footprint numbers (docs/STUDIES.md#footprint "Numbers") -------------------------------------------------------------------
/** Compact count: below 10,000 the whole number; from 10,000 thousands with one decimal (12,345 → 12.3K), from 1,000,000 millions and from 1,000,000,000 billions with two (1,234,567 → 1.23M). */
export function compactCount(v) {
  if (v == null) return null; const a = Math.abs(v);
  return a >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (v / 1e3).toFixed(1) + 'K' : String(v);
}

// ---- correlation viewer captions (docs/SCANNER.md#correlation; overlay scales F17.05) -------------------------------------------
/** Forward-filled last price per interval of the window by time ending at the newest print of the instruments. */
export function sampleWindow(tapes, stepSec, windowSec) {
  const to = Math.max(...tapes.map(rows => rows.at(-1)?.t ?? -Infinity)), step = stepSec * 1e6, from = to - windowSec * 1e6, n = Math.floor((to - from) / step);
  const prices = tapes.map(rows => { const out = new Array(n).fill(null); let before = null; for (const r of rows) { if (r.t < from) { before = r.price; continue; } const b = Math.floor((r.t - from) / step); if (b < n) out[b] = r.price; } let lastP = before; return out.map(v => (v != null ? (lastP = v) : lastP)); });
  const anchor = prices[0].findIndex((_, b) => prices.every(p => p[b] != null));
  return { from, step, n, prices, anchor, anchorUs: anchor < 0 ? null : from + anchor * step };
}

// ---- PNG (F19.06 copied image) -----------------------------------------------------------------------------------------------
/** Decode an 8-bit RGB / RGBA PNG (non-interlaced) into { width, height, rgba: Uint8Array }. */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw Error('not a PNG');
  let p = 8, width = 0, height = 0, depth = 0, type = 0, inter = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('latin1', p + 4, p + 8), data = buf.subarray(p + 8, p + 8 + len); p += 12 + len;
    if (kind === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; type = data[9]; inter = data[12]; }
    else if (kind === 'IDAT') idat.push(data); else if (kind === 'IEND') break;
  }
  if (depth !== 8 || (type !== 6 && type !== 2) || inter) throw Error('unsupported PNG (depth ' + depth + ', type ' + type + ', interlace ' + inter + ')');
  const bpp = type === 6 ? 4 : 3, stride = width * bpp, raw = inflateSync(Buffer.concat(idat)), out = new Uint8Array(width * height * 4), prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      const pr = (() => { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })();
      cur[x] = (line[x] + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pr)) & 255;
    }
    for (let x = 0; x < width; x++) { const o = (y * width + x) * 4; out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2]; out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255; }
    prev.set(cur);
  }
  return { width, height, rgba: out };
}

// ---- colours (pixel probes) -----------------------------------------------------------------------------------------------------
/** "#rrggbb" / "#rgb" / "rgb(a)(…)" → [r, g, b]. */
export function rgbOf(c) {
  const s = String(c).trim(); let m = /^#([0-9a-f]{6})$/i.exec(s); if (m) return [0, 2, 4].map(k => parseInt(m[1].slice(k, k + 2), 16));
  m = /^#([0-9a-f]{3})$/i.exec(s); if (m) return [...m[1]].map(h => parseInt(h + h, 16));
  m = /^rgba?\(([^)]+)\)$/i.exec(s); if (m) return m[1].split(',').slice(0, 3).map(x => Math.round(Number(x)));
  return null;
}
/** Source-over blend of colour `c` at opacity `a` over `under` (8-bit rounding). */
export const blend = (c, a, under) => c.map((v, k) => Math.round(v * a + under[k] * (1 - a)));
/** Whether two colours are within `tol` on every channel. */
export const close = (x, y, tol = 3) => Array.isArray(x) && Array.isArray(y) && x.slice(0, 3).every((v, k) => Math.abs(v - y[k]) <= tol);
