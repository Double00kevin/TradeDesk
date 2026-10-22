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

// ---- Incremental big-trade bubbles (perf/live-render) ------------------------------------------------------------------

/**
 * The k-th smallest (0-based) of the first n values of a Float64Array, reordered in place: the value a numeric ascending
 * sort puts at index k (Hoare quickselect, median-of-three pivot). Values must not be NaN.
 * @param {Float64Array} a @param {number} n @param {number} k
 */
export function selectKth(a, n, k) {
  let lo = 0, hi = n - 1;
  while (hi > lo) {
    const mid = (lo + hi) >> 1, x = a[lo], y = a[mid], z = a[hi];
    const pivot = x < y ? (y < z ? y : x < z ? z : x) : (x < z ? x : y < z ? z : y);
    let i = lo, j = hi;
    while (i <= j) {
      while (a[i] < pivot) i++;
      while (a[j] > pivot) j--;
      if (i <= j) { const t = a[i]; a[i] = a[j]; a[j] = t; i++; j--; }
    }
    if (k <= j) hi = j; else if (k >= i) lo = i; else return a[k];
  }
  return a[k];
}

/** The comparison the string keys of orderKey / groupPrints make ('i<id>:<side>', 't<µs>:<side>', '<bucket>:<session>'). */
const sameVal = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' ? (a !== a && b !== b) : String(a) === String(b));

/**
 * Big-trade bubbles kept from one call to the next (the chart asks on every frame). update() returns exactly what
 * bigTradeBubbles(tape, fromUs, settings, { sessionOf }) returns for the tape as it is now (to = tape.length, default data
 * clock) — tests/desk-perf-live-render.test.mjs compares the two on random and live-like sequences — at a cost that does
 * not grow with the tape:
 *  - a group that can no longer change (closed — a later group exists — and not provisional at the data clock; provisional
 *    status only ends as the clock moves on) is "committed" once, its quantity counted in its minute's histogram; only the
 *    open tail (normally the last group) is grouped again on each call;
 *  - the auto threshold of a minute M reads only the committed groups of earlier minutes (placement times never decrease,
 *    so all of them precede M's groups): it is computed once per minute and session, from the minutes' value histograms;
 *  - a later fromUs (the view moved right) drops the groups placed before the new scan start instead of starting over, when
 *    no group straddles the new scan start (else everything is computed again);
 *  - 'order' grouping reads aggressor order ids, which the browser keeps for the newest TAPE_META_KEEP prints only: when
 *    older prints lose theirs (oldest first), their groups are grouped again; a changed grouping rule is relabelled, and a
 *    changed split updates the histograms, the thresholds whose trailing window holds those minutes, and the bubbles of the
 *    minutes whose threshold (or sample size) changed.
 * Assumed of the tape (the browser MarketStore): rows are only appended; placement times never decrease; late source times
 * and source fields arrive with their rows; source fields are dropped oldest first. A replaced tape or notes Map, a shorter
 * tape, or a decreasing data clock or placement starts again from scratch; anything else unexpected falls back to
 * bigTradeBubbles itself. `sessionOf` must be a pure function (the same answer for the same argument), as the chart's is.
 */
export class BigTradeTracker {
  constructor() { this.st = null; this.result = null; this.stats = { calls: 0, rebuilds: 0, retargets: 0, relabels: 0, resplits: 0, fallbacks: 0 }; }
  /**
   * @param {any} tape @param {number} fromUs @param {any} settings
   * @param {{ sessionOf?: ((ms: number) => number) | null, key?: string }} [opts] key: what else the caller's sessionOf depends on
   */
  update(tape, fromUs, settings, { sessionOf = null, key = '' } = {}) {
    this.stats.calls++;
    const s = readBubbleSettings(settings), fullKey = JSON.stringify(s) + '|' + key;
    let st = this.st;
    const fresh = !st || st.key !== fullKey || st.tape !== tape || st.lateMap !== tape.lateSource || st.metaMap !== tape.meta || st.sessionOf !== sessionOf || tape.length < st.to || fromUs < st.fromUs;
    if (!fresh && tape.length === st.to && fromUs === st.fromUs && (s.group !== 'order' || metaFirst(tape) === st.metaFirst) && this.result) return this.result;
    let ok = !fresh && !st.broken;
    if (ok && fromUs > st.fromUs) { ok = retarget(st, fromUs); if (ok) this.stats.retargets++; }
    if (ok && s.group === 'order') { const r = evictions(st); if (r === 'relabel') this.stats.relabels++; else if (r === 'resplit') this.stats.resplits++; ok = r !== 'rebuild'; }
    if (ok) ok = extend(st);
    if (!ok) {
      this.stats.rebuilds++;
      st = this.st = newState(tape, fromUs, s, fullKey, sessionOf);
      if (!extend(st)) st.broken = true;
    }
    if (st.broken) { // an assumption above does not hold for this tape: the from-scratch function, until it is replaced
      this.stats.fallbacks++; st.to = tape.length; st.fromUs = fromUs; st.metaFirst = metaFirst(tape);
      return this.result = bigTradeBubbles(tape, fromUs, settings, { sessionOf });
    }
    return this.result = resultOf(st);
  }
}

/** First key of the source-fields Map (insertion order: the oldest print kept), Infinity when empty. */
function metaFirst(tape) { const m = tape.meta; if (!m || !m.size) return Infinity; return m.keys().next().value; }

function newState(tape, fromUs, s, key, sessionOf) {
  const auto = s.threshold === 'auto', scanFromUs = auto ? Math.floor(fromUs / MIN_US) * MIN_US - s.autoMinutes * MIN_US : fromUs;
  const fromRow = lowerBoundTime(tape, scanFromUs);
  return {
    tape, key, s, auto, sessionOf, lateMap: tape.lateSource, metaMap: tape.meta, broken: false,
    fromUs, scanFromUs, fromRow, to: fromRow, clock: -Infinity, metaFirst: metaFirst(tape),
    // Committed groups: first / last row, placement, grouping rule (0 none, 1 'id', 2 'time'), quantity (NaN: none), session,
    // and what each adds to the result (0 nothing, 1 warming up, 2 judged against a threshold).
    F: [], L: [], P: [], B: [], Q: [], S: [], O: [],
    tailStart: fromRow, skipC: 0, skipF: 0, // committed rows are [fromRow, tailStart)
    buckets: new Map(), // minute → Map(session → Map(quantity → count)) of committed groups
    thr: new Map(),     // minute → Map(session → { thr, n, raw, lt, le }) (final thresholds)
    bubbles: [], warmCount: 0, lastElig: null, // bubbles and warming-up count of committed groups; lastElig { place, thr } (thresholdNow)
    tailOut: null, sessArg: NaN, sessVal: 0, merged: new Map(),
  };
}

function sessionAt(st, ms) {
  if (ms === st.sessArg) return st.sessVal;
  st.sessArg = ms; st.sessVal = st.sessionOf(ms); return st.sessVal;
}
const sessionOfGroup = (st, g) => st.sessionOf ? sessionAt(st, g.time / 1000) : null;
const minuteOf = place => Math.floor(place / MIN_US) * MIN_US;

/**
 * groupPrints over rows [from, to) — the same rules and group objects, without string keys — plus the skipped counts
 * before each group's first row (cumC / cumF, counted from `from`). kKind / kA / kB: the key of the last group (joinsKey).
 */
function groupRange(st, from, to) {
  const tape = st.tape, s = st.s, group = s.group, W = s.windowMs * 1000, execMin = s.execMin, execMax = s.execMax, meta = tape.meta, late = tape.lateSource;
  const time = tape.time, ticks = tape.tick, sizes = tape.size, sides = tape.side, flagsA = tape.flags;
  const groups = [], cumC = [], cumF = [];
  let skipC = 0, skipF = 0, g = null, pv = 0, kKind = 0, kA = null, kB = null, lastKind = 0, lastA = null, lastB = null;
  const close = () => { if (g) { g.tick = Math.round(pv / g.volume); groups.push(g); } g = null; kKind = 0; };
  for (let i = Math.max(0, from), end = Math.min(to, tape.length); i < end; i++) {
    const f = flagsA[i];
    if (f & CXL) { skipC++; continue; }
    const size = sizes[i];
    if ((execMin > 0 && size < execMin) || (execMax > 0 && size > execMax)) { skipF++; continue; }
    const ls = late.size ? late.get(i) : undefined, src = ls ?? time[i], side = sides[i], tick = ticks[i];
    // key kind: 0 none (raw, or an order print without a side) · 1 aggressor id (a id, b side) · 2 source time (a µs, b side) · 3 window (a bucket, b session)
    let kind = 0, a = null, b = null;
    if (group === 'order') {
      if (side) { const mv = meta && meta.size ? meta.get(i) : undefined, id = (mv && mv[0]) || ''; if (id) { kind = 1; a = typeof id === 'string' ? id : String(id); } else { kind = 2; a = src; } b = side; }
    } else if (group !== 'raw') { kind = 3; a = Math.floor(src / W); b = st.sessionOf ? sessionAt(st, src / 1000) : 0; }
    if (kind === 0 || kind !== kKind || !sameVal(a, kA) || !sameVal(b, kB)) close();
    if (!g) {
      g = { first: i, last: i, time: src, place: time[i], tick, lo: tick, hi: tick, buy: 0, sell: 0, unknown: 0, volume: 0, prints: 0, side, flags: 0, late: 0, corrected: 0, uncertain: 0, grouping: group === 'order' ? (kind === 1 ? 'id' : kind === 2 ? 'time' : null) : null };
      pv = 0; kKind = kind; kA = a; kB = b; cumC.push(skipC); cumF.push(skipF);
    }
    g.last = i; g.prints++; g.volume += size; pv += size * tick; g.flags |= f;
    if (side > 0) g.buy += size; else if (side < 0) g.sell += size; else g.unknown += size;
    if (side !== g.side) g.side = 0;
    if (tick < g.lo) g.lo = tick; if (tick > g.hi) g.hi = tick;
    if (f & FLAG.LATE) g.late++; if (f & FLAG.CORRECTED) g.corrected++; if (f & FLAG.UNCERTAIN) g.uncertain++;
    lastKind = kind; lastA = a; lastB = b;
    if (kind === 0) close();
  }
  close();
  return { groups, cumC, cumF, skipC, skipF, kKind: lastKind, kA: lastA, kB: lastB };
}

/** Whether row i would join a group whose key is (kind, a, b) (false for a skipped row or a print that never groups). */
function joinsKey(st, i, kind, a, b) {
  const tape = st.tape, s = st.s;
  if (kind === 0 || i >= tape.length || (tape.flags[i] & CXL)) return false;
  const size = tape.size[i]; if ((s.execMin > 0 && size < s.execMin) || (s.execMax > 0 && size > s.execMax)) return false;
  const src = sourceTime(tape, i), side = tape.side[i];
  if (s.group === 'order') { if (!side) return false; const id = aggressorId(tape, i); return id ? kind === 1 && sameVal(String(id), a) && sameVal(side, b) : kind === 2 && sameVal(src, a) && sameVal(side, b); }
  if (s.group === 'raw') return false;
  return kind === 3 && sameVal(Math.floor(src / (s.windowMs * 1000)), a) && sameVal(st.sessionOf ? sessionAt(st, src / 1000) : 0, b);
}

/** bigTradeBubbles' provisional rule at the data clock (same expression). */
function provisionalAt(st, g, clock, to) {
  const s = st.s;
  return s.group === 'window' ? Math.floor(g.time / (s.windowMs * 1000)) * s.windowMs * 1000 + s.windowMs * 1000 > clock : s.group === 'order' && sourceTime(st.tape, g.last) >= clock && g.last === to - 1;
}

function bucketAdd(st, minute, session, q, sign) {
  let b = st.buckets.get(minute); if (!b) st.buckets.set(minute, b = new Map());
  let h = b.get(session); if (!h) b.set(session, h = new Map());
  const c = (h.get(q) || 0) + sign; if (c > 0) h.set(q, c); else h.delete(q);
}

/**
 * bigTradeBubbles' thresholdFor (the same trailing minutes and session rule; nearest rank of the merged histograms): the
 * committed groups plus `extra` ([minute, q, session] of uncommitted, non-provisional groups). raw: the percentile value,
 * lt / le: how many values are below / at most it.
 */
function computeEntry(st, minute, session, extra) {
  const s = st.s, merged = st.merged; merged.clear(); let n = 0;
  for (let m = minute - s.autoMinutes * MIN_US; m < minute; m += MIN_US) {
    const b = st.buckets.get(m);
    if (b) for (const [sess, h] of b) if (session == null || sess === session) for (const [v, c] of h) { merged.set(v, (merged.get(v) || 0) + c); n += c; }
    if (extra) for (const e of extra) if (e[0] === m && (session == null || e[2] === session)) { merged.set(e[1], (merged.get(e[1]) || 0) + 1); n++; }
  }
  if (n < s.autoMinSample) return { thr: null, n, raw: null, lt: 0, le: 0 };
  const k = Math.max(0, Math.ceil(s.autoPct / 100 * n) - 1), keys = Float64Array.from(merged.keys()).sort();
  let cum = 0;
  for (const v of keys) { const c = merged.get(v); if (cum + c > k) return { thr: Math.max(s.autoFloor, v), n, raw: v, lt: cum, le: cum + c }; cum += c; }
  return { thr: null, n, raw: null, lt: 0, le: 0 }; // not reached
}
/** The threshold of a minute whose earlier minutes are all committed (final: kept). */
function finalThreshold(st, minute, session) {
  let bySess = st.thr.get(minute); if (!bySess) st.thr.set(minute, bySess = new Map());
  let v = bySess.get(session); if (!v) bySess.set(session, v = computeEntry(st, minute, session, null));
  return v;
}
/** Whether thresholdFor's loop for minute M reads minute m. */
function readsMinute(st, M, m) { for (let x = M - st.s.autoMinutes * MIN_US; x < M; x += MIN_US) if (x === m) return true; return false; }

function bubbleOf(st, g, q, thr, basis, prov) {
  const dir = st.s.mode === 'delta' ? Math.sign(g.buy - g.sell) : g.side;
  return { ...g, q, threshold: thr, basis, provisional: prov, dir };
}
/** The group object of committed group i (its rows grouped again: one group). */
function groupAt(st, i) { return groupRange(st, st.F[i], st.L[i] + 1).groups[0]; }

/** The threshold committed group i is judged against: undefined (not shown: placed before fromUs, or no quantity), null (warming up) or a number. */
function thresholdAt(st, i) {
  const place = st.P[i], q = st.Q[i];
  if (place < st.fromUs || q !== q) return undefined;
  return st.auto ? finalThreshold(st, minuteOf(place), st.S[i]).thr : st.s.threshold;
}
/** Committed group i's output code (0 / 1 warming up / 2 judged) and its bubble, if it is one (g: its group object, if at hand). */
function outputOf(st, i, g) {
  const s = st.s, place = st.P[i], q = st.Q[i];
  if (place < st.fromUs || q !== q) return { code: 0, thr: null, bubble: null };
  let thr = s.threshold, basis = 'manual';
  if (st.auto) { const v = finalThreshold(st, minuteOf(place), st.S[i]); thr = v.thr; basis = { pct: s.autoPct, n: v.n, minutes: s.autoMinutes }; }
  if (thr == null) return { code: 1, thr, bubble: null };
  if (q < thr || (s.visualMax > 0 && q > s.visualMax)) return { code: 2, thr, bubble: null };
  return { code: 2, thr, bubble: bubbleOf(st, g || groupAt(st, i), q, thr, basis, false) };
}

/** Commit a closed, final group (bigTradeBubbles' loop body for it): appended to the lists, counted in its minute's histogram. */
function commit(st, g) {
  const i = st.F.length, q = bubbleQuantity(g, st.s.mode), session = sessionOfGroup(st, g);
  st.F.push(g.first); st.L.push(g.last); st.P.push(g.place); st.B.push(g.grouping === 'id' ? 1 : g.grouping === 'time' ? 2 : 0); st.Q.push(q == null ? NaN : q); st.S.push(session); st.O.push(0);
  if (st.auto && q != null) bucketAdd(st, minuteOf(g.place), session, q, 1);
  const o = outputOf(st, i, g);
  st.O[i] = o.code;
  if (o.code === 1) st.warmCount++;
  else if (o.code === 2) { st.lastElig = { place: g.place, thr: o.thr }; if (o.bubble) st.bubbles.push(o.bubble); }
}

/** Group the rows added since the last call, commit what can no longer change, and evaluate the open tail. */
function extend(st) {
  const tape = st.tape, to = tape.length, clock = to > 0 ? tape.time[to - 1] : 0;
  if (clock < st.clock) return false;
  // A scan start past the data (the view ahead of the newest print): rows appended since may still be placed before it.
  const fromRow = lowerBoundTime(tape, st.scanFromUs);
  if (fromRow !== st.fromRow) {
    if (fromRow < st.fromRow || (st.F.length && st.F[0] < fromRow)) return false;
    if (st.tailStart <= fromRow) { st.tailStart = fromRow; st.skipC = 0; st.skipF = 0; }
    else { const [c, f] = skippedIn(st, st.fromRow, fromRow); st.skipC -= c; st.skipF -= f; }
    st.fromRow = fromRow;
  }
  const t = groupRange(st, st.tailStart, to), gs = t.groups;
  let lastPlace = st.P.length ? st.P[st.P.length - 1] : -Infinity, k = 0;
  while (k < gs.length - 1 && !provisionalAt(st, gs[k], clock, to)) {
    if (gs[k].place < lastPlace) return false;
    lastPlace = gs[k].place; commit(st, gs[k]); k++;
  }
  if (k > 0) { st.skipC += t.cumC[k]; st.skipF += t.cumF[k]; st.tailStart = gs[k].first; }
  // The tail: what bigTradeBubbles computes for these groups now (not kept).
  const s = st.s, out = { bubbles: [], warm: 0, lastThr: undefined, skipC: t.skipC - (k > 0 ? t.cumC[k] : 0), skipF: t.skipF - (k > 0 ? t.cumF[k] : 0) };
  const extra = []; let firstMinute = null;
  for (let j = k; j < gs.length; j++) {
    const g = gs[j];
    if (g.place < lastPlace) return false;
    lastPlace = g.place;
    const prov = provisionalAt(st, g, clock, to), q = bubbleQuantity(g, s.mode), minute = minuteOf(g.place), session = sessionOfGroup(st, g);
    if (firstMinute == null) firstMinute = minute;
    const shown = g.place >= st.fromUs && q != null;
    let thr = s.threshold, basis = 'manual';
    // Every group of the minutes before the tail's first minute is committed: that minute's threshold is final.
    if (st.auto && shown) { const v = minute === firstMinute ? finalThreshold(st, minute, session) : computeEntry(st, minute, session, extra); thr = v.thr; basis = { pct: s.autoPct, n: v.n, minutes: s.autoMinutes }; }
    if (!prov && q != null) extra.push([minute, q, session]);
    if (!shown) continue;
    if (thr == null) { out.warm++; continue; }
    out.lastThr = thr;
    if (q < thr || (s.visualMax > 0 && q > s.visualMax)) continue;
    out.bubbles.push(bubbleOf(st, g, q, thr, basis, prov));
  }
  st.tailOut = out; st.to = to; st.clock = clock;
  return true;
}

/** Skipped rows (cancelled, outside the execution filter) in [a, b). */
function skippedIn(st, a, b) {
  const tape = st.tape, s = st.s; let c = 0, f = 0;
  for (let i = a; i < b; i++) { if (tape.flags[i] & CXL) { c++; continue; } const size = tape.size[i]; if ((s.execMin > 0 && size < s.execMin) || (s.execMax > 0 && size > s.execMax)) f++; }
  return [c, f];
}
const firstAtLeast = (arr, v) => { let lo = 0, hi = arr.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; } return lo; };
const firstBy = (list, field, v) => { let lo = 0, hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][field] < v) lo = mid + 1; else hi = mid; } return lo; };

/** A later fromUs: the state bigTradeBubbles would have for it, made from this one (false: a group straddles the new scan start). */
function retarget(st, fromUs) {
  const s = st.s, scanFromUs = st.auto ? Math.floor(fromUs / MIN_US) * MIN_US - s.autoMinutes * MIN_US : fromUs;
  const fromRow = lowerBoundTime(st.tape, scanFromUs);
  if (fromRow < st.fromRow) return false;
  const j = firstAtLeast(st.F, fromRow), n = st.F.length;
  if (j > 0 && st.L[j - 1] >= fromRow) return false; // a committed group straddles the new start
  if (j === n) {
    // Every committed group is before the new start: the tail is grouped from the new start (or its own, later, start).
    if (st.tailStart <= fromRow) { st.tailStart = fromRow; st.skipC = 0; st.skipF = 0; }
    else { const [c, f] = skippedIn(st, fromRow, st.tailStart); st.skipC = c; st.skipF = f; }
  } else { const [c, f] = skippedIn(st, st.fromRow, fromRow); st.skipC -= c; st.skipF -= f; }
  for (let i = 0; i < j; i++) if (st.O[i] === 1) st.warmCount--;
  for (const a of [st.F, st.L, st.P, st.B, st.Q, st.S, st.O]) a.splice(0, j);
  // Groups placed before the new fromUs are no longer shown.
  for (let i = 0, end = firstAtLeast(st.P, fromUs); i < end; i++) { if (st.O[i] === 1) st.warmCount--; st.O[i] = 0; }
  for (const m of st.buckets.keys()) if (m < scanFromUs) st.buckets.delete(m);
  for (const m of st.thr.keys()) if (m < fromUs) st.thr.delete(m);
  st.bubbles = st.bubbles.slice(firstBy(st.bubbles, 'place', fromUs));
  if (st.lastElig && st.lastElig.place < fromUs) st.lastElig = null;
  st.fromUs = fromUs; st.scanFromUs = scanFromUs; st.fromRow = fromRow;
  return true;
}

/**
 * Source fields dropped since the last call (oldest first): the committed 'id' groups among those rows are grouped again.
 * Returns 'none' | 'relabel' (only grouping rules changed) | 'resplit' (groups changed; thresholds and bubbles updated) | 'rebuild'.
 */
function evictions(st) {
  const mf = metaFirst(st.tape);
  if (mf === st.metaFirst) return 'none';
  if (mf < st.metaFirst) return 'rebuild';
  const a = st.metaFirst, b = mf, F = st.F, L = st.L, B = st.B, n = F.length;
  st.metaFirst = mf;
  let jA = -1, jZ = -1;
  for (let j = firstAtLeast(L, a); j < n && F[j] < b; j++) if (B[j] === 1) { if (jA < 0) jA = j; jZ = j; }
  if (jA < 0) return 'none';
  // The boundary before group jA − 1 is unchanged (neither side lost an id), so grouping starts afresh there. The groups after
  // the regrouped rows must still start a group of their own: while the next one would join the last regrouped group (an
  // id-less print right after prints that just lost their id), it is grouped again with them.
  const jS = Math.max(0, jA - 1);
  let jEnd = jZ, endRow = jEnd + 1 < n ? F[jEnd + 1] : st.tailStart, r = groupRange(st, F[jS], endRow);
  while (r.groups.length && joinsKey(st, firstGroupRow(st, endRow), r.kKind, r.kA, r.kB)) {
    if (jEnd + 1 >= n) return 'rebuild'; // it would join the open tail
    jEnd++; endRow = jEnd + 1 < n ? F[jEnd + 1] : st.tailStart; r = groupRange(st, F[jS], endRow);
  }
  const gs = r.groups;
  if (!gs.length) return 'rebuild';
  let same = gs.length === jEnd - jS + 1;
  for (let k = 0; same && k < gs.length; k++) same = gs[k].first === F[jS + k] && gs[k].last === L[jS + k];
  if (same) {
    let changed = false;
    for (let k = 0; k < gs.length; k++) {
      const g = gs[k], j = jS + k, basis = g.grouping === 'id' ? 1 : g.grouping === 'time' ? 2 : 0;
      if (basis === B[j]) continue;
      B[j] = basis; changed = true;
      const at = firstBy(st.bubbles, 'first', g.first);
      if (at < st.bubbles.length && st.bubbles[at].first === g.first) st.bubbles[at] = { ...st.bubbles[at], grouping: g.grouping };
    }
    return changed ? 'relabel' : 'none';
  }
  resplit(st, jS, jEnd, gs);
  return 'resplit';
}
/** The first row at or after i that is not skipped (where a group would start), or i. */
function firstGroupRow(st, i) {
  const tape = st.tape, s = st.s;
  for (let r = i; r < tape.length; r++) { if (tape.flags[r] & CXL) continue; const size = tape.size[r]; if ((s.execMin > 0 && size < s.execMin) || (s.execMax > 0 && size > s.execMax)) continue; return r; }
  return i;
}

/**
 * Committed groups jS…jZ replaced by `gs` (the same rows grouped again). Histograms updated; every kept threshold whose
 * trailing window reads a changed minute is updated (by counts when its percentile value cannot have moved, else
 * computed again); bubbles of minutes whose threshold changed are evaluated again, and those whose sample size changed get
 * their new basis; the replaced groups' own outputs are evaluated again.
 */
function resplit(st, jS, jZ, gs) {
  const s = st.s, changes = [];
  for (let j = jS; j <= jZ; j++) if (st.Q[j] === st.Q[j]) changes.push([minuteOf(st.P[j]), st.Q[j], st.S[j], -1]);
  const oldRowLo = st.F[jS], oldRowHi = st.L[jZ];
  for (let j = jS; j <= jZ; j++) if (st.O[j] === 1) st.warmCount--;
  if (st.auto) for (const [m, q, sess] of changes) bucketAdd(st, m, sess, q, -1);
  // One splice per list (the replaced groups are old: most of each list follows them).
  const nF = [], nL = [], nP = [], nB = [], nQ = [], nS = [], nO = [];
  for (const g of gs) {
    const q = bubbleQuantity(g, s.mode), session = sessionOfGroup(st, g);
    nF.push(g.first); nL.push(g.last); nP.push(g.place); nB.push(g.grouping === 'id' ? 1 : g.grouping === 'time' ? 2 : 0); nQ.push(q == null ? NaN : q); nS.push(session); nO.push(0);
    if (st.auto && q != null) bucketAdd(st, minuteOf(g.place), session, q, 1);
  }
  const cut = jZ - jS + 1;
  st.F.splice(jS, cut, ...nF); st.L.splice(jS, cut, ...nL); st.P.splice(jS, cut, ...nP); st.B.splice(jS, cut, ...nB); st.Q.splice(jS, cut, ...nQ); st.S.splice(jS, cut, ...nS); st.O.splice(jS, cut, ...nO);
  for (let k = 0; k < gs.length; k++) { const j = jS + k; if (st.Q[j] === st.Q[j]) changes.push([minuteOf(st.P[j]), st.Q[j], st.S[j], 1]); }
  const full = new Set(), basisOnly = new Map(); // minute → sessions whose sample size changed
  if (st.auto) {
    for (const [M, bySess] of st.thr) for (const [sess, e] of bySess) {
      let dn = 0, dlt = 0, dle = 0, hit = false;
      for (const [m, q, cs, sign] of changes) {
        if (!(sess == null || cs === sess) || !readsMinute(st, M, m)) continue;
        hit = true; dn += sign; if (e.raw != null) { if (q < e.raw) dlt += sign; if (q <= e.raw) dle += sign; }
      }
      if (!hit || !dn && !dlt && !dle) continue;
      const n2 = e.n + dn, k2 = Math.max(0, Math.ceil(s.autoPct / 100 * n2) - 1);
      let next;
      if (e.raw == null ? n2 < s.autoMinSample : n2 >= s.autoMinSample && e.lt + dlt <= k2 && k2 < e.le + dle) next = { thr: e.thr, n: n2, raw: e.raw, lt: e.lt + dlt, le: e.le + dle };
      else next = computeEntry(st, M, sess, null);
      bySess.set(sess, next);
      if (next.thr !== e.thr) full.add(M);
      else if (next.n !== e.n) { let set = basisOnly.get(M); if (!set) basisOnly.set(M, set = []); set.push(sess); }
    }
  }
  // Outputs evaluated again: the replaced rows, and every committed group of a minute whose threshold changed.
  const ranges = [[firstAtLeast(st.F, oldRowLo), firstAtLeast(st.F, oldRowHi + 1)]];
  for (const M of full) ranges.push([firstAtLeast(st.P, M), firstAtLeast(st.P, M + MIN_US)]);
  const objs = new Map(gs.map((g, k) => [jS + k, g]));
  for (const [i0, i1] of ranges) reevaluate(st, i0, i1, objs);
  for (const [M, sessions] of basisOnly) {
    if (full.has(M)) continue;
    for (let at = firstBy(st.bubbles, 'place', M); at < st.bubbles.length && st.bubbles[at].place < M + MIN_US; at++) {
      const bub = st.bubbles[at], sess = sessionOfGroup(st, bub);
      if (!sessions.some(x => x === sess || (x == null && sess == null))) continue;
      const v = finalThreshold(st, M, sess);
      st.bubbles[at] = { ...bub, basis: { pct: s.autoPct, n: v.n, minutes: s.autoMinutes } };
    }
  }
  // The last committed group judged against a threshold (thresholdNow), looked for from the newest back.
  st.lastElig = null;
  for (let i = st.F.length - 1; i >= 0 && st.P[i] >= st.fromUs; i--) if (st.O[i] === 2) { st.lastElig = { place: st.P[i], thr: thresholdAt(st, i) }; break; }
}
/** Outputs of committed groups [i0, i1) evaluated again (bubbles, output codes). */
function reevaluate(st, i0, i1, objs) {
  if (i0 >= i1) return;
  const nb = [];
  for (let i = i0; i < i1; i++) {
    const o = outputOf(st, i, objs.get(i));
    if (st.O[i] === 1) st.warmCount--; if (o.code === 1) st.warmCount++;
    st.O[i] = o.code; if (o.bubble) nb.push(o.bubble);
  }
  const b0 = firstBy(st.bubbles, 'first', st.F[i0]), b1 = firstBy(st.bubbles, 'first', st.L[i1 - 1] + 1);
  st.bubbles.splice(b0, b1 - b0, ...nb);
}

function resultOf(st) {
  const s = st.s, t = st.tailOut, bubbles = t.bubbles.length ? st.bubbles.concat(t.bubbles) : st.bubbles.slice();
  const groupedBy = { id: 0, time: 0 };
  for (const b of bubbles) if (b.grouping) groupedBy[b.grouping]++;
  const thresholdNow = st.auto ? (t.lastThr !== undefined ? t.lastThr : st.lastElig ? st.lastElig.thr : null) : s.threshold;
  return { bubbles, status: { warmingUp: st.warmCount + t.warm, skipped: { cancelled: st.skipC + t.skipC, filtered: st.skipF + t.skipF }, thresholdNow, auto: st.auto, group: s.group, mode: s.mode, groupedBy } };
}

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
  // A sample whose window ends before the newest print's time is final (prints are appended at or after that time): kept
  // on the index per unit and window (the Time & Sales header asks on every print; 7,200 samples over 30 minutes).
  // Slots by the sample's time (a ring of 16,384: 68 minutes of 250 ms samples; a slot holds its time, so a reused one is
  // never read for another sample).
  const newest = index.n ? t.time[index.n - 1] : -Infinity, mk = unit + ':' + windowUs + ':' + stepUs;
  let memo = index.memo?.get(mk); if (!memo) (index.memo ??= new Map()).set(mk, memo = { at: new Float64Array(16384).fill(NaN), v: new Float64Array(16384) });
  for (let at = last; at >= earliest + windowUs; at -= stepUs) {
    const slot = ((Math.floor(at / stepUs) % 16384) + 16384) % 16384;
    let v;
    if (at < newest && memo.at[slot] === at) v = memo.v[slot];
    else { v = index.count(unit, at - windowUs, at) * (1e6 / windowUs); if (at < newest) { memo.at[slot] = at; memo.v[slot] = v; } }
    vals.push(v);
  }
  const warmingUp = vals.length * stepUs < minSpanUs;
  let p95 = null;
  if (!warmingUp) { const buf = Float64Array.from(vals); p95 = vals.length ? selectKth(buf, vals.length, Math.max(0, Math.ceil(95 / 100 * vals.length) - 1)) : null; } // = nearestRank(vals, 95)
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
