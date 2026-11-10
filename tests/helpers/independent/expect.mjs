// Independent expected values for final acceptance (archive/process-2026-11/ACCEPTANCE.md), from the documented definitions only
// (docs/STUDIES.md, docs/CHART.md, docs/LIVE_PROTOCOL.md). Imports nothing from server/ or src/.
// Input: trade rows from ./recording.mjs tapeFrom ({ t, price, size, side }, side 1 buy / −1 sell / 0 none).

/** Wall-clock parts of µs time `us` in a time zone (default Chicago, the CME exchange zone). */
export function zoneParts(us, zone = 'America/Chicago') {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' });
  const p = Object.fromEntries(f.formatToParts(new Date(us / 1000)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: p.weekday };
}
/** µs of a wall-clock time in `zone` (DST from the time-zone database). */
export function zoneTime({ y, m, d, h = 0, mi = 0, s = 0 }, zone = 'America/Chicago') {
  let guess = Date.UTC(y, m - 1, d, h, mi, s);
  for (let k = 0; k < 3; k++) { const p = zoneParts(guess * 1000, zone); const shown = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s); guess += Date.UTC(y, m - 1, d, h, mi, s) - shown; }
  return guess * 1000;
}
const addDays = ({ y, m, d }, n) => { const x = new Date(Date.UTC(y, m - 1, d + n)); return { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1, d: x.getUTCDate() }; };

/** CME session (ETH) start for time `us`: the latest 17:00 Chicago at or before it. */
export function sessionStartUs(us, { openHour = 17, zone = 'America/Chicago' } = {}) {
  const p = zoneParts(us, zone); let open = zoneTime({ ...p, h: openHour, mi: 0, s: 0 }, zone);
  if (open > us) open = zoneTime({ ...addDays(p, -1), h: openHour, mi: 0, s: 0 }, zone);
  return open;
}
/** RTH window [open, close) of the trading date of a session that opened at `sessionUs` (CME equity: 08:30–15:00 Chicago). */
export function rthWindow(sessionUs, { from = [8, 30], to = [15, 0], zone = 'America/Chicago' } = {}) {
  const day = addDays(zoneParts(sessionUs, zone), 1);
  return { fromUs: zoneTime({ ...day, h: from[0], mi: from[1] }, zone), toUs: zoneTime({ ...day, h: to[0], mi: to[1] }, zone) };
}

export const toTick = (price, tickSize) => Math.round(price / tickSize);

/**
 * Weekly trading hours by instrument key ('CME:ESZ6'), transcribed from docs/SESSIONS.md (the session table and its groups): the
 * session `open` → `close` (local time; open after close = it opens the evening before), daily `breaks`, and RTH. Holidays and
 * early closes (the calendar table) are not modelled: an ordinary weekday's hours.
 */
const GRAINS = ['ZC', 'ZS', 'ZW', 'ZM', 'ZL', 'KE', 'ZO', 'ZR', 'XC', 'XK', 'XW'];
const HOURS = {
  CME: { zone: 'America/Chicago', open: [17, 0], close: [16, 0], rth: [[8, 30], [15, 0]] },
  NYMEX: { zone: 'America/Chicago', open: [17, 0], close: [16, 0], rth: [[8, 0], [13, 30]] },
  COMEX: { zone: 'America/Chicago', open: [17, 0], close: [16, 0], rth: [[7, 20], [12, 30]] },
  GRAINS: { zone: 'America/Chicago', open: [19, 0], close: [13, 20], breaks: [[[7, 45], [8, 30]]], rth: [[8, 30], [13, 20]] },
  EUREX: { zone: 'Europe/Berlin', open: [1, 10], close: [22, 0], rth: [[9, 0], [17, 30]] },
  US: { zone: 'America/New_York', open: [4, 0], close: [20, 0], rth: [[9, 30], [16, 0]] },
};
export function tradingHoursOf(key) {
  const [ex, sym = ''] = String(key).split(':'), root = sym.replace(/[FGHJKMNQUVXZ]\d{1,2}$/, '');
  return ex === 'CBOT' && GRAINS.includes(root) ? HOURS.GRAINS : HOURS[ex] || HOURS.CME;
}
/**
 * Where µs `us` falls in instrument `key`'s weekly hours: 'rth' (regular hours), 'overnight' (inside the session before the RTH
 * open — CME 17:00 → 08:30 CT, docs/SESSIONS.md preset segments Asia / London), 'post' (inside the session after the RTH close
 * to the session close — CME equity index 15:00–16:00 CT, the Globex "Post" segment; US stocks post-market) or 'closed' (the
 * daily maintenance / settlement window after the close — CME 16:00–17:00 CT —, a daily break, the weekend).
 */
export function tradingPhase(key, us) {
  const h = tradingHoursOf(key), p = zoneParts(us, h.zone), m = p.h * 60 + p.mi, mm = ([a, b]) => a * 60 + b;
  const open = mm(h.open), close = mm(h.close), wd = p.wd, weekday = !['Sat', 'Sun'].includes(wd);
  if (open > close) { // opens the evening before: Sunday's open to Friday's close, closed between close and open each day
    if (wd === 'Sat' || (wd === 'Fri' && m >= close) || (wd === 'Sun' && m < open) || (m >= close && m < open)) return 'closed';
  } else if (!weekday || m < open || m >= close) return 'closed';
  if ((h.breaks || []).some(([a, b]) => m >= mm(a) && m < mm(b))) return 'closed';
  if (!weekday) return 'overnight'; // Sunday evening's open (evening exchanges): before Monday's RTH
  return m >= mm(h.rth[0]) && m < mm(h.rth[1]) ? 'rth' : m >= mm(h.rth[1]) && (open > close ? m < close : true) ? 'post' : 'overnight';
}

/** Session totals of the rows with t ≥ startUs. VWAP over every print (all sides). */
export function sessionTotals(rows, startUs, tickSize) {
  const s = { volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, high: null, low: null, open: null, last: null, pv: 0, vwap: null, largest: 0 };
  for (const r of rows) {
    if (r.t < startUs) continue;
    s.volume += r.size; s.trades++; s.pv += r.price * r.size; s.largest = Math.max(s.largest, r.size);
    if (r.side > 0) s.buy += r.size; else if (r.side < 0) s.sell += r.size; else s.unknown += r.size;
    if (s.open == null) s.open = r.price; s.last = r.price;
    if (s.high == null || r.price > s.high) s.high = r.price; if (s.low == null || r.price < s.low) s.low = r.price;
  }
  s.delta = s.buy - s.sell;
  s.vwap = s.volume ? s.pv / s.volume : null;
  if (tickSize) { s.highTick = s.high == null ? null : toTick(s.high, tickSize); s.lowTick = s.low == null ? null : toTick(s.low, tickSize); }
  return s;
}

/**
 * Time bars of `periodSec` from the rows with t ≥ fromUs (bar = floor(t / period); empty periods have no bar), with the
 * statistics-grid values of docs/STUDIES.md#bar-statistics: volume, buy, sell, unknown, delta, trades, aggressive orders
 * (runs of consecutive prints with the same time and side), delta high / low (running delta after each print), OHLC and
 * per-price [sell, buy, none] cells (ticks).
 */
export function timeBars(rows, periodSec, { fromUs = -Infinity, toUs = Infinity, tickSize = 1 } = {}) {
  const P = periodSec * 1e6, bars = [];
  let bar = null, prev = null;
  for (const r of rows) {
    if (r.t < fromUs || r.t >= toUs) continue;
    const start = Math.floor(r.t / P) * P;
    if (!bar || bar.start !== start) { bar = { start, open: r.price, high: r.price, low: r.price, close: r.price, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, orders: 0, run: 0, maxDelta: null, minDelta: null, cells: new Map() }; bars.push(bar); prev = null; }
    bar.close = r.price; bar.high = Math.max(bar.high, r.price); bar.low = Math.min(bar.low, r.price);
    bar.volume += r.size; bar.trades++;
    if (r.side > 0) bar.buy += r.size; else if (r.side < 0) bar.sell += r.size; else bar.unknown += r.size;
    if (!prev || prev.t !== r.t || prev.side !== r.side) bar.orders++;
    prev = r;
    bar.run = bar.buy - bar.sell;
    bar.maxDelta = bar.maxDelta == null ? bar.run : Math.max(bar.maxDelta, bar.run);
    bar.minDelta = bar.minDelta == null ? bar.run : Math.min(bar.minDelta, bar.run);
    const k = toTick(r.price, tickSize), c = bar.cells.get(k) || [0, 0, 0];
    if (r.side < 0) c[0] += r.size; else if (r.side > 0) c[1] += r.size; else c[2] += r.size;
    bar.cells.set(k, c);
  }
  for (const b of bars) { b.delta = b.buy - b.sell; delete b.run; }
  return bars;
}

/** Bars that close on the crossing trade without splitting it (docs/CHART.md#bars): volume (size) or trade-count bars. */
export function thresholdBars(rows, kind, threshold, { fromUs = -Infinity } = {}) {
  const bars = []; let bar = null;
  for (const r of rows) {
    if (r.t < fromUs) continue;
    if (!bar) { bar = { start: r.t, open: r.price, high: r.price, low: r.price, close: r.price, volume: 0, trades: 0 }; bars.push(bar); }
    bar.close = r.price; bar.high = Math.max(bar.high, r.price); bar.low = Math.min(bar.low, r.price); bar.volume += r.size; bar.trades++;
    if ((kind === 'volume' ? bar.volume : bar.trades) >= threshold) bar = null;
  }
  return bars;
}

/**
 * Volume profile POC and value area (docs/STUDIES.md: lower-price POC ties; the value area grows from the POC by pairs —
 * the next two rows above against the next two below, the larger pair added, the upper pair on equal sums, a single row
 * at an edge counts as the pair, an untraded price inside the range counts 0 — until it holds `pct` % of the total).
 * `counts`: Map tick → amount. Returns { poc, vah, val, total, inside }.
 */
export function valueArea(counts, pct = 70, pocTie = 'low') {
  const ticks = [...counts.keys()].filter(k => counts.get(k) > 0).sort((a, b) => a - b);
  if (!ticks.length) return { poc: null, vah: null, val: null, total: 0, inside: 0 };
  const lo = ticks[0], hi = ticks[ticks.length - 1], at = k => counts.get(k) || 0;
  let total = 0; for (const k of ticks) total += at(k);
  let max = -1; for (const k of ticks) max = Math.max(max, at(k));
  const tied = ticks.filter(k => at(k) === max);
  let poc = tied[0];
  if (pocTie === 'middle') { const mid = (lo + hi) / 2; poc = tied.reduce((b, k) => Math.abs(k - mid) < Math.abs(b - mid) ? k : b, tied[0]); }
  let up = poc, down = poc, inside = at(poc); const target = total * pct / 100;
  while (inside < target && (up < hi || down > lo)) {
    const a1 = up + 1 <= hi ? up + 1 : null, a2 = up + 2 <= hi ? up + 2 : null, b1 = down - 1 >= lo ? down - 1 : null, b2 = down - 2 >= lo ? down - 2 : null;
    const above = a1 == null ? -1 : at(a1) + (a2 == null ? 0 : at(a2)), below = b1 == null ? -1 : at(b1) + (b2 == null ? 0 : at(b2));
    if (above >= below) { inside += above; up = a2 ?? a1; } else { inside += below; down = b2 ?? b1; }
  }
  return { poc, vah: up, val: down, total, inside, tied: tied.length };
}

/** Session volume profile (ticks → volume) of rows with fromUs ≤ t < toUs. */
export function volumeProfile(rows, tickSize, { fromUs = -Infinity, toUs = Infinity } = {}) {
  const m = new Map(); for (const r of rows) { if (r.t < fromUs || r.t >= toUs) continue; const k = toTick(r.price, tickSize); m.set(k, (m.get(k) || 0) + r.size); } return m;
}

/** TPO profile (observed prices) of [fromUs, toUs) with periods of `periodSec` from fromUs: { periods, rows: Map tick → count, tpos }. */
export function tpoProfile(rows, tickSize, { fromUs, toUs = Infinity, periodSec = 1800 }) {
  const P = periodSec * 1e6, seen = new Map(), periods = new Set();
  for (const r of rows) {
    if (r.t < fromUs || r.t >= toUs) continue;
    const k = Math.floor((r.t - fromUs) / P), tick = toTick(r.price, tickSize); periods.add(k);
    if (!seen.has(tick)) seen.set(tick, new Set()); seen.get(tick).add(k);
  }
  const counts = new Map([...seen].map(([t, s]) => [t, s.size]));
  let tpos = 0; for (const v of counts.values()) tpos += v;
  return { periods: periods.size, prices: counts.size, tpos, counts, byTick: new Map([...seen].map(([t, s]) => [t, [...s].sort((a, b) => a - b)])) }; // byTick: the period indices at each price
}

/** Initial balance: high / low of rows in [rthOpen, rthOpen + minutes). */
export function initialBalance(rows, rthOpenUs, minutes = 60) {
  let high = null, low = null; const end = rthOpenUs + minutes * 60e6;
  for (const r of rows) { if (r.t < rthOpenUs || r.t >= end) continue; if (high == null || r.price > high) high = r.price; if (low == null || r.price < low) low = r.price; }
  return { high, low, complete: rows.length ? rows[rows.length - 1].t >= end : false };
}

/** Order-independent digest of trade rows (time, tick, size, side): counts and an additive checksum (rows can tie in time). */
export function tapeDigest(rows, tickSize, { fromIndex = 0 } = {}) {
  let n = 0, volume = 0, buy = 0, sell = 0, sumT = 0n, sumP = 0n, mix = 0n;
  for (let i = fromIndex; i < rows.length; i++) {
    const r = rows[i], t = BigInt(Math.round(r.t)), k = BigInt(toTick(r.price, tickSize)), s = BigInt(r.size), d = BigInt(r.side);
    n++; volume += r.size; if (r.side > 0) buy += r.size; else if (r.side < 0) sell += r.size;
    sumT += t; sumP += k * s; mix += (t % 1000003n) * (k % 10007n + 1n) * (s + 3n) * (d + 2n);
  }
  return { n, volume, buy, sell, sumT: String(sumT), sumP: String(sumP), mix: String(mix) };
}
