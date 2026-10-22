// Tape, big-trade and tape-speed calculations (step 6a: F10.01–F10.03, F10.05, Big Trades). Rules: docs/TAPE.md.
// Shared by the Time & Sales panel, the chart's big-trade bubbles and tests. Pure functions over a Tape (src/core/tape.mjs).
//
// Conventions (docs/DEFINITIONS.md C2, C3, C8 and the F10.05 default):
//  - A print's SOURCE time is its own exchange time: tape.lateSource.get(i) for a late print, else tape.time[i].
//    Its PLACEMENT time (tape.time[i]) is the previous print's time for a late print (its bar coordinate).
//  - Grouping uses source time; windows, speeds and bar coordinates use placement time ("late prints count at
//    their bar coordinate").
//  - An aggressive order (docs/DEFINITIONS.md#td-order-grouping, TAPEFLOW_VERSION 2) = consecutive prints with the same
//    KNOWN aggressor side and the same aggressor order id where the print carries one (tape.meta, the newest 50,000 prints
//    per market); a print without an id falls back to the same source time and side, joining only other id-less prints.
//    Every group says which rule made it (grouping 'id' | 'time'). Prints without an aggressor side are never an aggressive
//    order: each stays a print of its own.
//  - Cancelled prints count for nothing (they are listed struck through only in raw view); corrected prints count at
//    their corrected values.
//  - "auto" thresholds come only from data before the bubble's minute (trailing window, same session), never later.

import { FLAG } from './tape.mjs';

export const TAPEFLOW_VERSION = 2;
const CXL = FLAG.CANCELLED;
const MIN_US = 60e6;

/** Source time of row i (a late print's own exchange time). */
export const sourceTime = (tape, i) => tape.lateSource.get(i) ?? tape.time[i];

/** A print's aggressor order id ('' when the feed supplied none, or the print is older than the source fields kept). */
export const aggressorId = (tape, i) => (tape.meta && tape.meta.get(i)?.[0]) || '';
/** A print's passive (resting) order id, or ''. */
export const passiveId = (tape, i) => (tape.meta && tape.meta.get(i)?.[1]) || '';
/**
 * The aggressive-order key of print i (DEFINITIONS #td-order-grouping): 'i<id>:<side>' when it carries an aggressor order
 * id, else 't<source µs>:<side>' (fallback); null for a print without an aggressor side (never an order). Consecutive
 * prints with one key are one order; an id key and a time key never match, so a print without an id never joins an
 * id-linked order (partial ids are kept apart, not guessed).
 */
export function orderKey(tape, i) {
  const side = tape.side[i]; if (!side) return null;
  const id = aggressorId(tape, i);
  return id ? 'i' + id + ':' + side : 't' + sourceTime(tape, i) + ':' + side;
}
/** Which rule an order key used: 'id' (aggressor order id) or 'time' (same source time and side). */
export const keyBasis = key => key == null ? null : key[0] === 'i' ? 'id' : 'time';

/** Grouping windows allowed for 'window' grouping (ms): each divides a minute, so windows never cross a minute or session start. */
export const WINDOW_CHOICES_MS = [10, 25, 50, 100, 250, 500, 1000];

export function defaultBubbleSettings() {
  return {
    enabled: false,
    /** 'raw' each print · 'order' aggressive orders · 'window' all prints in a fixed source-time window. */
    group: 'order', windowMs: 100,
    /** 'volume' size = contracts, colour = side · 'delta' size = |buy − sell|, colour = sign · 'split' size = contracts, drawn split buy/sell/unknown. */
    mode: 'volume',
    /** Execution-size filter: prints outside [execMin, execMax] are left out before grouping (0 = no bound). */
    execMin: 0, execMax: 0,
    /** Big-trade threshold: a number, or 'auto' (trailing percentile). */
    threshold: 'auto', autoPct: 99.5, autoMinutes: 30, autoMinSample: 100, autoFloor: 10,
    /** Visual-size filter: hide bubbles whose quantity is above this (0 = no upper bound). */
    visualMax: 0,
    /** Marker style. scaling: 'sqrt' (area ∝ quantity), 'linear' (radius ∝ quantity), 'log'. */
    scaling: 'sqrt', scale: 1, minRadius: 3, maxRadius: 40, opacity: 0.35, outline: 1.5, showText: true,
  };
}

/** Settings read from a saved chart (older charts: { enabled, threshold, scale, showText }); out-of-range values fall back. */
export function readBubbleSettings(v = {}) {
  const d = defaultBubbleSettings(), o = { ...d, ...(v || {}) };
  const num = (x, lo, hi, def) => (typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi ? x : def);
  o.group = ['raw', 'order', 'window'].includes(o.group) ? o.group : d.group;
  o.windowMs = WINDOW_CHOICES_MS.includes(o.windowMs) ? o.windowMs : d.windowMs;
  o.mode = ['volume', 'delta', 'split'].includes(o.mode) ? o.mode : d.mode;
  o.execMin = num(o.execMin, 0, 1e9, 0); o.execMax = num(o.execMax, 0, 1e9, 0);
  o.threshold = o.threshold === 'auto' ? 'auto' : num(o.threshold, 1, 1e9, 'auto');
  o.autoPct = num(o.autoPct, 50, 99.99, d.autoPct); o.autoMinutes = num(o.autoMinutes, 1, 480, d.autoMinutes);
  o.autoMinSample = num(o.autoMinSample, 1, 1e6, d.autoMinSample); o.autoFloor = num(o.autoFloor, 0, 1e9, d.autoFloor);
  o.visualMax = num(o.visualMax, 0, 1e9, 0);
  o.scaling = ['sqrt', 'linear', 'log'].includes(o.scaling) ? o.scaling : d.scaling;
  o.scale = num(o.scale, 0.1, 10, 1); o.minRadius = num(o.minRadius, 1, 100, d.minRadius); o.maxRadius = num(o.maxRadius, o.minRadius, 200, Math.max(o.minRadius, d.maxRadius));
  o.opacity = num(o.opacity, 0, 1, d.opacity); o.outline = num(o.outline, 0, 10, d.outline); o.showText = o.showText !== false; o.enabled = Boolean(o.enabled);
  return o;
}

/** Nearest-rank percentile (p in (0, 100]) of numbers: the smallest value with at least p % of values ≤ it. */
export function nearestRank(values, p) {
  if (!values.length) return null;
  const a = Float64Array.from(values).sort();
  return a[Math.max(0, Math.ceil(p / 100 * a.length) - 1)];
}

/**
 * Group prints in tape rows [from, to) (placement order). Returns groups in tape order:
 * { first, last (row indices), time (source µs of the first print), place (placement µs of the first print),
 *   tick (volume-weighted, rounded), lo, hi, buy, sell, unknown, volume, prints, side (1 / −1 / 0 mixed or unknown),
 *   flags (OR of the rows' flags), late, corrected, uncertain, grouping ('id' | 'time' for an order — which rule made it; null otherwise) }.
 * group 'raw': one group per print; 'order': consecutive prints with one orderKey (aggressor order id, else source time,
 * with a known side); 'window': consecutive prints
 * whose source time falls in the same windowMs bucket (aligned to the epoch, so inside one minute) and the same session
 * (sessionOf(sourceMs) when given). Cancelled prints and prints outside [execMin, execMax] are left out (counted in
 * `skipped`: { cancelled, filtered }).
 * @param {any} tape @param {number} from @param {number} to
 * @param {{ group?: string, windowMs?: number, execMin?: number, execMax?: number, sessionOf?: ((ms: number) => number) | null }} [opts]
 */
export function groupPrints(tape, from, to, { group = 'order', windowMs = 100, execMin = 0, execMax = 0, sessionOf = null } = {}) {
  const out = [], skipped = { cancelled: 0, filtered: 0 }, W = windowMs * 1000;
  let g = null, gKey = null;
  const close = () => { if (g) { g.tick = Math.round(g.pv / g.volume); delete g.pv; out.push(g); } g = null; gKey = null; };
  for (let i = Math.max(0, from); i < Math.min(to, tape.length); i++) {
    const f = tape.flags[i];
    if (f & CXL) { skipped.cancelled++; continue; }
    const size = tape.size[i];
    if ((execMin > 0 && size < execMin) || (execMax > 0 && size > execMax)) { skipped.filtered++; continue; }
    const src = sourceTime(tape, i), side = tape.side[i], tick = tape.tick[i];
    let key;
    if (group === 'raw') key = null;
    else if (group === 'order') key = orderKey(tape, i);
    else { const b = Math.floor(src / W); key = b + ':' + (sessionOf ? sessionOf(src / 1000) : 0); }
    if (key === null || key !== gKey) close();
    if (!g) { g = { first: i, last: i, time: src, place: tape.time[i], tick, lo: tick, hi: tick, buy: 0, sell: 0, unknown: 0, volume: 0, prints: 0, side, flags: 0, late: 0, corrected: 0, uncertain: 0, pv: 0, grouping: group === 'order' ? keyBasis(key) : null }; gKey = key; }
    g.last = i; g.prints++; g.volume += size; g.pv += size * tick; g.flags |= f;
    if (side > 0) g.buy += size; else if (side < 0) g.sell += size; else g.unknown += size;
    if (side !== g.side) g.side = 0;
    if (tick < g.lo) g.lo = tick; if (tick > g.hi) g.hi = tick;
    if (f & FLAG.LATE) g.late++; if (f & FLAG.CORRECTED) g.corrected++; if (f & FLAG.UNCERTAIN) g.uncertain++;
    if (key === null) close();
  }
  close();
  return { groups: out, skipped };
}

/** A group's measured quantity in a bubble mode: volume / split → contracts; delta → |buy − sell| (null when no side is known). */
export function bubbleQuantity(g, mode) {
  if (mode === 'delta') return g.buy + g.sell > 0 ? Math.abs(g.buy - g.sell) : null;
  return g.volume;
}

/** Radius (px) of a bubble of quantity q against its threshold: base 6 px at the threshold, by scaling, clamped. Viewport-independent. */
export function bubbleRadius(q, threshold, s) {
  const x = q / Math.max(1, threshold);
  const f = s.scaling === 'linear' ? x : s.scaling === 'log' ? 1 + Math.log(Math.max(1, x)) : Math.sqrt(x);
  return Math.max(s.minRadius, Math.min(s.maxRadius, 6 * s.scale * f));
}

/**
 * Big-trade bubbles for prints placed at or after `fromUs` (placement time), using rows through `to` (default tape end).
 * The scan starts at the minute boundary `autoMinutes` before fromUs's minute, so every bubble's auto threshold sees the
 * same trailing window whatever the viewport. Options: bubble settings (readBubbleSettings) plus sessionOf(ms) (session
 * start ms; reference windows never reach before the bubble's session start) and dataClockUs (largest source time
 * applied; default the last row's placement time).
 * Returns { bubbles, status } where bubble = group + { q, threshold, basis: 'manual' | { pct, n, minutes }, provisional,
 * dir (1 / −1 / 0 colour side) } and status = { warmingUp (groups not judged for lack of sample), skipped, thresholdNow,
 * groupedBy: { id, time } (bubbles whose order was grouped by aggressor order id / by the time + side fallback) }.
 * A group is provisional while it can still grow: order/raw groups at the data clock's source time, window groups
 * whose window has not ended at the data clock.
 * @param {any} tape @param {number} fromUs @param {any} settings
 * @param {{ sessionOf?: ((ms: number) => number) | null, to?: number, dataClockUs?: number | null }} [opts]
 */
export function bigTradeBubbles(tape, fromUs, settings, { sessionOf = null, to = tape.length, dataClockUs = null } = {}) {
  const s = readBubbleSettings(settings), auto = s.threshold === 'auto';
  const startMinute = Math.floor(fromUs / MIN_US) * MIN_US, scanFromUs = auto ? startMinute - s.autoMinutes * MIN_US : fromUs;
  const from = lowerBoundTime(tape, scanFromUs);
  const { groups, skipped } = groupPrints(tape, from, to, { group: s.group, windowMs: s.windowMs, execMin: s.execMin, execMax: s.execMax, sessionOf });
  const clock = dataClockUs ?? (to > 0 ? tape.time[to - 1] : 0);
  const provisional = g => s.group === 'window' ? Math.floor(g.time / (s.windowMs * 1000)) * s.windowMs * 1000 + s.windowMs * 1000 > clock : s.group === 'order' && sourceTime(tape, g.last) >= clock && g.last === to - 1; // an id-linked order's prints may span times: its newest print decides
  const bubbles = []; let warmingUp = 0, thresholdNow = auto ? null : s.threshold;
  // Which grouping rule made the bubbles' groups (DEFINITIONS #td-order-grouping): aggressor order ids or the time + side fallback.
  const groupedBy = { id: 0, time: 0 };
  // Auto: completed groups' quantities in minute buckets (by the group's placement minute).
  const buckets = new Map(); let refMinute = null, refThreshold = null, refN = 0;
  const thresholdFor = (minute, session) => {
    const key = minute + ':' + session;
    if (key === refMinute) return refThreshold;
    const vals = [];
    for (let m = minute - s.autoMinutes * MIN_US; m < minute; m += MIN_US) {
      const b = buckets.get(m); if (!b) continue;
      for (const [q, sess] of b) if (session == null || sess === session) vals.push(q);
    }
    refMinute = key; refN = vals.length;
    refThreshold = vals.length >= s.autoMinSample ? Math.max(s.autoFloor, nearestRank(vals, s.autoPct)) : null;
    return refThreshold;
  };
  for (const g of groups) {
    const q = bubbleQuantity(g, s.mode), minute = Math.floor(g.place / MIN_US) * MIN_US, session = sessionOf ? sessionOf(g.time / 1000) : null;
    const prov = provisional(g);
    let thr = s.threshold, basis = 'manual';
    if (auto) { thr = thresholdFor(minute, session); basis = { pct: s.autoPct, n: refN, minutes: s.autoMinutes }; }
    if (!prov && q != null) { let b = buckets.get(minute); if (!b) buckets.set(minute, b = []); b.push([q, session]); }
    if (g.place < fromUs || q == null) continue;
    if (thr == null) { warmingUp++; continue; }
    if (auto) thresholdNow = thr;
    if (q < thr || (s.visualMax > 0 && q > s.visualMax)) continue;
    const dir = s.mode === 'delta' ? Math.sign(g.buy - g.sell) : g.side;
    bubbles.push({ ...g, q, threshold: thr, basis, provisional: prov, dir });
    if (g.grouping) groupedBy[g.grouping]++;
  }
  return { bubbles, status: { warmingUp, skipped, thresholdNow, auto, group: s.group, mode: s.mode, groupedBy } };
}

/** Index of the first row with placement time ≥ t. */
export function lowerBoundTime(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tape.time[mid] < t) lo = mid + 1; else hi = mid; } return lo; }

/**
 * Big trades per price (a DOM column / price-ladder tool): bubbles summed by tick into { buy, sell, unknown, count }.
 * Split by the prints' own sides (a 'window' bubble can hold both). Pure; the DOM panel's wiring is outside step 6a.
 */
export function bigTradesByPrice(bubbles) {
  const m = new Map();
  for (const b of bubbles) { let r = m.get(b.tick); if (!r) m.set(b.tick, r = { buy: 0, sell: 0, unknown: 0, count: 0 }); r.buy += b.buy; r.sell += b.sell; r.unknown += b.unknown; r.count++; }
  return m;
}

// ---- Time & Sales rows ---------------------------------------------------------------------------------------------

/**
 * Rows for the Time & Sales view, newest first, from rows before `end` (exclusive; a paused view keeps its end).
 * opts: group 'raw' | 'order'; minSize, maxSize (0 = none) on the row's size; sides { buy, sell, unknown };
 * condition (show condition trades), history (show back-filled rows); count rows wanted after skipping `skip`
 * matching rows. Raw rows include cancelled prints (struck through) unless hideCancelled; order rows never do.
 * Returns { rows, scanned (rows looked at), more (true when older rows remain) }. A row is
 * { first, last, time (source µs), place (placement µs), tick, lo, hi, size, prints, side, flags, cancelled,
 *   corrected, uncertain, late, history, condition, original ([time, tick, size, side, flags] of a corrected print),
 *   meta (the newest print's source fields), grouping ('id' | 'time' for an order row, else null) }.
 * Order rows follow orderKey: the aggressor order id where the print carries one, else the same source time and side.
 * @param {any} tape @param {number} end @param {{ group?: string, minSize?: number, maxSize?: number, sides?: { buy?: boolean, sell?: boolean, unknown?: boolean }, condition?: boolean, history?: boolean, hideCancelled?: boolean, count?: number, skip?: number }} [opts]
 */
export function tapeRows(tape, end, { group = 'order', minSize = 0, maxSize = 0, sides = { buy: true, sell: true, unknown: true }, condition = true, history = true, hideCancelled = false, count = 50, skip = 0 } = {}) {
  const rows = []; let i = Math.min(end, tape.length) - 1, matched = 0, scanned = 0;
  while (i >= 0 && rows.length < count) {
    const f = tape.flags[i], cancelled = (f & CXL) !== 0;
    if (cancelled && (group !== 'raw' || hideCancelled)) { i--; scanned++; continue; }
    const src = sourceTime(tape, i), side = tape.side[i];
    const r = { first: i, last: i, time: src, place: tape.time[i], tick: tape.tick[i], lo: tape.tick[i], hi: tape.tick[i], size: cancelled ? (tape.originals.get(i)?.[2] ?? 0) : tape.size[i], prints: 1, side, flags: f,
      cancelled, corrected: (f & FLAG.CORRECTED) !== 0, uncertain: (f & FLAG.UNCERTAIN) !== 0, late: (f & FLAG.LATE) !== 0, history: (f & FLAG.HISTORY) !== 0, condition: (f & FLAG.CONDITION) !== 0, original: tape.originals.get(i) || null, meta: tape.meta?.get(i) || null,
      /** 'id' / 'time': which grouping rule made this order row (DEFINITIONS #td-order-grouping); null for a raw row or a print without a side. */
      grouping: null };
    let j = i - 1;
    const key = group === 'order' && !cancelled ? orderKey(tape, i) : null;
    if (key) {
      r.grouping = keyBasis(key);
      while (j >= 0) {
        const fj = tape.flags[j];
        if (fj & CXL) { j--; continue; }
        if (orderKey(tape, j) !== key) break;
        r.first = j; r.size += tape.size[j]; r.prints++; r.flags |= fj; r.place = tape.time[j];
        const k = tape.tick[j]; if (k < r.lo) r.lo = k; if (k > r.hi) r.hi = k;
        r.corrected ||= (fj & FLAG.CORRECTED) !== 0; r.uncertain ||= (fj & FLAG.UNCERTAIN) !== 0; r.late ||= (fj & FLAG.LATE) !== 0; r.history ||= (fj & FLAG.HISTORY) !== 0; r.condition ||= (fj & FLAG.CONDITION) !== 0;
        j--;
      }
      r.tick = side > 0 ? r.hi : r.lo; // the order's last (furthest) price
      r.original = null;
    }
    scanned += i - j; i = j;
    const sideOk = side > 0 ? sides.buy !== false : side < 0 ? sides.sell !== false : sides.unknown !== false;
    const sizeOk = r.cancelled ? true : (r.size >= minSize && (!maxSize || r.size <= maxSize));
    if (!sideOk || !sizeOk || (!condition && r.condition) || (!history && r.history)) continue;
    if (matched++ < skip) continue;
    rows.push(r);
  }
  return { rows, scanned, more: i >= 0 };
}

/**
 * A print's source fields as detail text (row.meta = tape.meta entry: [aggressorOrderId, passiveOrderId, receiveUs, condition];
 * a grouped row shows its newest print's). Absent: not supplied by the feed, or older than the last TAPE_META_KEEP prints kept.
 * @param {any} meta @param {(us: number) => string} [timeText]
 */
export function metaText(meta, timeText = us => String(us)) {
  if (!meta) return 'order ids / receive time: not supplied (or older than the prints kept)';
  const [a, p, r, c] = meta;
  return ['aggressor order ' + (a || '—'), 'passive order ' + (p || '—'), 'received ' + (r != null ? timeText(r) : '—'), ...(c ? ['condition "' + c + '"'] : [])].join(' · ');
}
/**
 * TD execution structure of one aggressive order (DEFINITIONS #td-execution-structure; F10.05 classification) over tape
 * rows [first, last] (cancelled prints skipped): class 'single' (one print), 'block' (several prints at one price) or
 * 'sweep' (prints at ≥ 2 prices); levels = prices traded; passive = distinct passive order ids (null when any print lacks
 * one — then passiveKnown counts the prints that had one); largestPassive = the most contracts filled from one passive
 * order in this order (null without passive ids). TradeDesk's structural classes, not F10.04's four order-linked classes.
 * @param {any} tape @param {number} first @param {number} last
 */
export function orderStructure(tape, first, last) {
  const byPassive = new Map(), prices = new Set(); let prints = 0, withPassive = 0, size = 0;
  for (let i = first; i <= last; i++) {
    if (tape.flags[i] & CXL) continue;
    prints++; size += tape.size[i]; prices.add(tape.tick[i]);
    const p = passiveId(tape, i); if (p) { withPassive++; byPassive.set(p, (byPassive.get(p) || 0) + tape.size[i]); }
  }
  const cls = prints <= 1 ? 'single' : prices.size > 1 ? 'sweep' : 'block';
  return { cls, prints, size, levels: prices.size, passive: prints && withPassive === prints ? byPassive.size : null, passiveKnown: withPassive,
    largestPassive: byPassive.size ? Math.max(...byPassive.values()) : null };
}
/** A row's grouping and structure as detail text: "order by aggressor id · sweep, 2 levels, 2 passive orders (largest 6)". */
export function structureText(row, st) {
  if (!row.grouping) return row.side ? 'single print (raw view)' : 'no aggressor side: a print of its own, never an order';
  const how = row.grouping === 'id' ? 'order by aggressor id' : 'order by exchange time + side (no aggressor id)';
  const passive = st.passive != null ? st.passive + ' passive order' + (st.passive === 1 ? '' : 's') + (st.largestPassive != null && st.passive > 1 ? ' (largest ' + st.largestPassive + ')' : '')
    : st.passiveKnown ? 'passive ids on ' + st.passiveKnown + ' of ' + st.prints + ' prints' : 'passive ids not supplied';
  return how + ' · ' + st.cls + (st.levels > 1 ? ', ' + st.levels + ' levels' : '') + ', ' + passive;
}
/** The flags of a tape row as short labels: HIST back-filled, COND condition trade, LATE, CXL cancelled, COR corrected, ? uncertain. */
export function rowNotes(r) {
  const n = [];
  if (r.cancelled) n.push('CXL'); if (r.corrected) n.push('COR'); if (r.uncertain) n.push('?'); if (r.late) n.push('LATE'); if (r.condition) n.push('COND'); if (r.history) n.push('HIST');
  return n;
}

// ---- Tape speed (F10.05; docs/DEFINITIONS.md#speed-of-tape) ----------------------------------------------------------

/**
 * Prefix counts over a tape for speed windows, appended incrementally. Units: prints (non-cancelled rows), contracts
 * (their sizes, corrected values) and aggressive orders (first print of each order by orderKey — aggressor order id, else
 * source time and side; prints without a side are not orders).
 * Rebuild (new SpeedIndex) when the tape object changes (snapshot, correction resnapshot, history insert).
 */
export class SpeedIndex {
  constructor(tape) { this.tape = tape; this.n = 0; this.prints = new Float64Array(1024); this.contracts = new Float64Array(1024); this.orders = new Float64Array(1024); this.lastKey = null; }
  update() {
    const t = this.tape;
    if (t.length + 1 > this.prints.length) for (const k of ['prints', 'contracts', 'orders']) { const a = new Float64Array(Math.max(t.length + 1, this[k].length * 2)); a.set(this[k].subarray(0, this.n + 1)); this[k] = a; }
    for (let i = this.n; i < t.length; i++) {
      const c = (t.flags[i] & CXL) !== 0, side = t.side[i];
      let order = 0;
      if (!c && side) { const key = orderKey(t, i); if (key !== this.lastKey) order = 1; this.lastKey = key; }
      else if (!c) this.lastKey = null;
      this.prints[i + 1] = this.prints[i] + (c ? 0 : 1); this.contracts[i + 1] = this.contracts[i] + (c ? 0 : t.size[i]); this.orders[i + 1] = this.orders[i] + order;
    }
    this.n = t.length; return this;
  }
  /** Units with placement time in (a, b]. */
  count(unit, a, b) { const arr = this[unit] || this.prints; return arr[upperBoundTime(this.tape, b, this.n)] - arr[upperBoundTime(this.tape, a, this.n)]; }
}
function upperBoundTime(tape, t, n) { let lo = 0, hi = n; while (lo < hi) { const mid = (lo + hi) >> 1; if (tape.time[mid] <= t) lo = mid + 1; else hi = mid; } return lo; }

/**
 * Instant tape speed at data clock `nowUs`: units in (now − 1 s, now] per second, and burst context — the p95 (nearest
 * rank) of instant values sampled every 250 ms over the trailing 30 minutes (same session: samples ≥ sessionStartUs;
 * never before the tape's first row). Fewer than 10 minutes of samples → warming up (burst null).
 * Returns { value, p95, burst (value ≥ p95 and > 0), samples, warmingUp }.
 * @param {SpeedIndex} index @param {string} unit @param {number} nowUs
 * @param {{ sessionStartUs?: number, windowUs?: number, stepUs?: number, spanUs?: number, minSpanUs?: number }} [opts]
 */
export function instantSpeed(index, unit, nowUs, { sessionStartUs = -Infinity, windowUs = 1e6, stepUs = 250e3, spanUs = 30 * MIN_US, minSpanUs = 10 * MIN_US } = {}) {
  index.update();
  const value = index.count(unit, nowUs - windowUs, nowUs) * (1e6 / windowUs);
  const t = index.tape, earliest = Math.max(sessionStartUs, t.length ? t.time[0] : nowUs, nowUs - spanUs);
  const last = Math.floor(nowUs / stepUs) * stepUs, vals = [];
  for (let at = last; at >= earliest + windowUs; at -= stepUs) vals.push(index.count(unit, at - windowUs, at) * (1e6 / windowUs));
  const warmingUp = vals.length * stepUs < minSpanUs;
  const p95 = warmingUp ? null : nearestRank(vals, 95);
  return { value, p95, burst: p95 == null ? null : value > 0 && value >= p95, samples: vals.length, warmingUp };
}

// ---- Signal display controls (E17 absorption, E18 stop runs; docs/TAPE.md#signals) ------------------------------------

export function defaultSignalFilters() {
  return {
    /** E17 absorption display controls (detection parameters are the server engine's, fixed; see docs/TAPE.md#signals). */
    absorption: { minSize: 0, minPrints: 0, minMultiple: 0, broken: 'faded' },
    /** E18: plain sweeps and inferred stop runs are controlled separately (Stop Spotter controls). */
    sweep: { minSize: 0, minLevels: 3 },
    stopRun: { show: true, minSize: 0, minLevels: 3 },
  };
}
export function readSignalFilters(v = {}) {
  const d = defaultSignalFilters(), num = (x, def) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : def);
  const a = { ...d.absorption, ...(v?.absorption || {}) }, sw = { ...d.sweep, ...(v?.sweep || {}) }, st = { ...d.stopRun, ...(v?.stopRun || {}) };
  return {
    absorption: { minSize: num(a.minSize, 0), minPrints: num(a.minPrints, 0), minMultiple: num(a.minMultiple, 0), broken: ['show', 'faded', 'hide'].includes(a.broken) ? a.broken : 'faded' },
    sweep: { minSize: num(sw.minSize, 0), minLevels: Math.max(3, num(sw.minLevels, 3)) },
    stopRun: { show: st.show !== false, minSize: num(st.minSize, 0), minLevels: Math.max(3, num(st.minLevels, 3)) },
  };
}
/**
 * Whether a server signal passes the display controls. `cfg` = chart signals config ({ iceberg, sweep, absorption,
 * minSize } + filters). Returns false (hidden) or { faded } for a shown one. Plain sweeps follow cfg.sweep; sweeps
 * flagged stopRun follow the separate stop-run controls (shown even when plain sweeps are off).
 */
export function signalShown(sig, cfg, filters) {
  const f = readSignalFilters(filters), d = sig.detail || {};
  if (sig.size < (cfg.minSize || 0)) return false;
  if (sig.kind === 'iceberg') return cfg.iceberg ? { faded: false } : false;
  if (sig.kind === 'sweep') {
    if (d.stopRun) return f.stopRun.show && sig.size >= f.stopRun.minSize && (d.levels ?? 0) >= f.stopRun.minLevels ? { faded: false } : false;
    return cfg.sweep && sig.size >= f.sweep.minSize && (d.levels ?? 0) >= f.sweep.minLevels ? { faded: false } : false;
  }
  if (sig.kind === 'absorption') {
    if (!cfg.absorption) return false;
    const a = f.absorption;
    if (sig.size < a.minSize || (d.prints ?? 0) < a.minPrints) return false;
    if (a.minMultiple > 0 && !(d.threshold > 0 && sig.size >= a.minMultiple * d.threshold)) return false;
    if (d.broken && a.broken === 'hide') return false;
    return { faded: Boolean(d.broken) && a.broken === 'faded' };
  }
  return false;
}
