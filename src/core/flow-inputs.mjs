// Step 11a own flow studies and TD Regime (E20) as Pattern Builder rule / alert inputs (docs/DEFINITIONS.md#r1-flow-inputs,
// #r2-regime-input). The values come from the same incremental trackers the chart uses (src/core/ownflow.mjs →
// flowstudies.mjs / bookstudies.mjs; regime.mjs), mapped onto the rule's bars by each bar's **end** (exclusive): a value at
// bar k uses only samples and events before bar k's end — never the forming bar, never an empty period between two time
// bars (the chart maps by the next bar's start). TD Regime is replayed per bar: the tracker sees only the heat columns
// before each bar's end and the tape cut there.
//
// `market` is an object with the desk market store's fields (src/desk/store.ts; src/core/ownflow.mjs header): tape, fine /
// fineBase, coarse / coarseBase, signals, mboState, inst, resets. The browser hands a Run's frozen copy; the desk server an
// adapter over its Market (serverFlowMarket). Pure otherwise.

import { paceOf, sprintOf, instantOf, wallOf, reloadOf, scanOf, trackerOf, tapeHasSides } from './ownflow.mjs';
import { stopSpotter } from './flowstudies.mjs';
import { nearestRank } from './tapeflow.mjs';
import { RegimeTracker, REGIME_CLASSES } from './regime.mjs';
import { studyParams } from './studylib.mjs';
import { anchorToUs } from './vwap.mjs';

export const FLOW_INPUTS_VERSION = 1;
const nulls = n => new Array(n).fill(null);
const NEWEST = 'is the tracker\'s newest value only (not kept per bar), so it cannot be a rule or alert input';
/** Outputs that cannot be rule inputs: study → output → reason (DEFINITIONS R1). */
export const FLOW_REFUSED = { tdwall: { bidThr: 'Bid wall threshold ' + NEWEST, askThr: 'Ask wall threshold ' + NEWEST }, tdreload: { threshold: 'Pull threshold ' + NEWEST } };
/** Why a flow study output cannot be a rule input, or null. */
export function flowRefusal(study, out) { const r = FLOW_REFUSED[study]; return r && Object.prototype.hasOwnProperty.call(r, out) ? r[out] : null; }
const BOOK = new Set(['tdwall', 'tdreload', 'tdscan', 'tdtracker']);
/** 'book' (heat columns + tape) or 'tape' (tape, signals). */
export const flowBasis = study => BOOK.has(study) ? 'book' : 'tape';
export const FLOW_NO_MARKET = 'unavailable: no market data handed to the rule (flow studies read the market\'s tape, heat columns and signals)';
/** Why a flow study cannot be computed on this market (C2), or null. */
export function flowUnavailable(market, study) {
  if (!market || !market.tape) return FLOW_NO_MARKET;
  if (BOOK.has(study)) {
    const cols = study === 'tdtracker' ? null : market.fine;
    if (study !== 'tdtracker' && (!cols || !cols.length)) return 'unavailable: needs market depth (book heat columns) — none received for this market';
    return null;
  }
  if (study === 'tdicestop') return null; // signals only
  if (tapeHasSides(market) === false) return 'unavailable: needs tape with aggressor sides (this market\'s tape has no aggressor sides — Level 1 data)';
  return null;
}
/** A flow study's data basis in words (a Run's flags, the alert log). */
export const flowBasisNote = study => BOOK.has(study)
  ? 'TD book-study inputs (' + study + ') are MBP-inferred from the heat columns (displayed sizes, not order events); bars before the first heat column held are unknown (DEFINITIONS R1).'
  : 'TD tape-study inputs (' + study + ') use the tape\'s aggressor sides as supplied; bars without recorded prints (history) are unknown (DEFINITIONS R1).';

// ---- mapping onto bars by their ends -----------------------------------------------------------------------------------

/** Per bar: the last non-null value at time (µs, ascending) in [start, end); `pick` 'max' keeps the highest instead. */
export function lastInBars(bars, ends, times, values, pick = 'last') {
  const n = bars.length, out = nulls(n); let j = 0;
  for (let i = 0; i < n; i++) {
    const end = ends[i]; if (end == null) continue;
    while (j < times.length && times[j] < bars[i].start) j++;
    let v = null; while (j < times.length && times[j] < end) { const x = values[j]; if (x != null) v = pick === 'max' ? (v == null ? x : Math.max(v, x)) : x; j++; }
    out[i] = v;
  }
  return out;
}
/** Index of the bar whose [start, end) holds t, or −1. */
function barOf(bars, ends, t) {
  let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].start <= t) lo = m + 1; else hi = m; }
  const i = lo - 1; return i >= 0 && ends[i] != null && t < ends[i] ? i : -1;
}
/** First bar whose end is after a (the bar in which something known at a is first available), or −1. */
function firstEndAfter(bars, ends, a) {
  let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; const e = ends[m]; if (e != null && e <= a) lo = m + 1; else hi = m; }
  return lo < bars.length && ends[lo] != null && a >= bars[0].start ? lo : -1;
}
/** Bars with recorded prints (tape-built, not history). */
const tapeCovered = (bars, tape) => bars.map(b => !b.history && b.first >= 0 && b.first < tape.length);
/** Bars with an applied heat column inside (gated trackers: a column counts only once the tape's newest print is past it). */
function bookCovered(bars, ends, columns, tape, gated) {
  const n = bars.length, out = new Array(n).fill(false); if (!columns || !columns.length) return out;
  const clock = tape && tape.length ? tape.time[tape.length - 1] : -Infinity; let j = 0;
  for (let i = 0; i < n; i++) {
    const end = ends[i]; if (end == null) continue;
    while (j < columns.length && columns[j].t * 1000 < bars[i].start) j++;
    let k = j; while (k < columns.length && columns[k].t * 1000 < end) { if (!gated || clock > columns[k].t * 1000) { out[i] = true; break; } k++; }
  }
  return out;
}
const ms = t => t * 1000;

/**
 * Per-bar values of one flow study output for a rule (DEFINITIONS R1). Throws "unavailable: …" for missing data (the
 * caller turns it into the rule's note and unknown values). p: the study's settings (studyParams fills defaults).
 * @param {string} study @param {string} out @param {any} p @param {any[]} bars @param {(number|null)[]} ends @param {any} market
 * @param {{ sessionOf?: (us: number) => any, exchange?: string, signals?: any[], mboCover?: (boolean|null)[] | null, mbo?: boolean }} [o]
 */
export function flowSeries(study, out, p, bars, ends, market, o = {}) {
  const n = bars.length, why = flowUnavailable(market, study); if (why) throw Error(why);
  const q = studyParams(study, p || {}), tape = market.tape;
  switch (study) {
    case 'tdpace': { const r = paceOf(market, q); return lastInBars(bars, ends, r.t, out === 'I' ? r.I.map((x, j) => x == null ? null : r.P[j] == null ? x : x * (r.P[j] < 0 ? -1 : 1)) : r[out]); }
    case 'tdsprint': { const r = sprintOf(market, q); return lastInBars(bars, ends, r.t, r[out]); }
    case 'tdspeedi': { const s = instantOf(market, q.unit, q.auctions); return out === 'peak' ? lastInBars(bars, ends, s.s, s.v, 'max') : lastInBars(bars, ends, s.s, out === 'instant' ? s.v : s.p95); }
    case 'tdspeed': {
      const idx = instantOf(market, q.unit, q.auctions).idx; idx.update(); const arr = idx[q.unit] || idx.prints, cov = tapeCovered(bars, tape);
      return bars.map((b, i) => { const e = ends[i]; if (e == null || !cov[i] || !(b.last >= b.first) || b.last >= idx.n) return null; const sec = (e - b.start) / 1e6; return sec > 0 ? (arr[b.last + 1] - arr[b.first]) / sec : null; });
    }
    case 'tdstops': {
      const sig = o.signals || (market.signals instanceof Map ? [...market.signals.values()] : market.signals || []);
      const ev = stopSpotter(sig, tape, bars, o.sessionOf || (() => 0), o.exchange || market.inst?.exchange || 'CME', q);
      const cov = tapeCovered(bars, tape), res = bars.map((_, i) => cov[i] && ends[i] != null ? 0 : null), p95 = nulls(n);
      // The size percentile from the session's earlier sweeps **known** by the bar's end (the chart takes every earlier sweep by
      // time; one known only later must not decide a rule's value): recomputed per run as of its booking bar's end.
      const sw = sig.filter(x => x.kind === 'sweep' && x.detail && x.detail.from != null && x.detail.to != null).map(x => ({ t: x.time, at: x.at ?? x.time, size: x.size, ses: (o.sessionOf || (() => 0))(x.time) }));
      for (const e of ev) {
        const i = barOf(bars, ends, e.t); if (i < 0) continue;
        const k = e.at < ends[i] ? i : firstEndAfter(bars, ends, e.at); if (k < 0) continue; // known only after the last bar's end: not used
        const ses = (o.sessionOf || (() => 0))(e.t), E = ends[k], sizes = sw.filter(x => x.ses === ses && x.t < e.t && x.at < E).map(x => x.size);
        const pct = sizes.length >= q.minSweeps ? nearestRank(sizes, q.pct) : null, qualifies = pct != null && e.size >= pct;
        if (out === 'p95') { if (pct != null) p95[k] = pct; continue; }
        if (qualifies && res[k] != null) res[k] += e.side * e.size;
      }
      return out === 'p95' ? p95 : res;
    }
    case 'tdicestop': return iceStopSeries(bars, ends, o.signals || [], out, { reset: q.reset, anchorUs: q.reset === 'anchor' && q.anchor ? anchorToUs(q.anchor, o.exchange || 'CME') : null, sessionOf: o.sessionOf || (() => 0), mboCover: o.mboCover ?? null, mbo: o.mbo !== false });
    case 'tdwall': {
      const r = wallOf(market, q), cov = bookCovered(bars, ends, market.fine, tape, true);
      const conf = r.walls.filter(w => w.conf != null);
      return bars.map((b, i) => { if (!cov[i]) return null; const e = ends[i]; let c = 0; for (const w of conf) if (ms(w.conf) < e && (w.endAt == null || ms(w.endAt) >= b.start)) c++; return c; });
    }
    case 'tdreload': {
      const r = reloadOf(market, { ...q, threshold: q.threshold > 0 ? q.threshold : 'auto' }), cov = bookCovered(bars, ends, market.fine, tape, true);
      const list = out === 'reloads' ? r.reloads.map(x => [ms(x.t), 1]) : r.removals.map(x => [ms(x.t), x.pulled]), res = bars.map((_, i) => cov[i] ? 0 : null);
      for (const [t, v] of list) { const i = barOf(bars, ends, t); if (i >= 0 && res[i] != null) res[i] += v; }
      return res;
    }
    case 'tdscan': { const s = scanOf(market, q), t = s.t.map(ms), pctMode = q.show === 'percent'; return lastInBars(bars, ends, t, out === 'B' ? (pctMode ? s.pB : s.sB) : out === 'A' ? (pctMode ? s.pA : s.sA) : out === 'diff' ? s.sD : s.ratio); }
    case 'tdtracker': {
      const cols = q.columns === '2s' ? market.coarse : market.fine;
      if (!cols || !cols.length) throw Error('unavailable: needs market depth (book heat columns) — none received for this market');
      const s = trackerOf(market, q); return lastInBars(bars, ends, s.t.map(ms), out === 'd' ? s.d : s.depth);
    }
  }
  throw Error('unknown flow study ' + study);
}

/**
 * E19 cumulative iceberg / stop series for rules (the chart's ledger, flowstudies.mjs cumulativeIceStop, booked by known time
 * and bar ends): each size change in the first bar whose end is after the time it became known; corrections (a smaller size,
 * `revisions`, `withdrawn`) at their own time. Iceberg values need MBO (mboCover per bar when the run records it by time).
 */
export function iceStopSeries(bars, ends, signals, out, { reset = 'session', anchorUs = null, sessionOf = () => 0, mboCover = null, mbo = true } = {}) {
  const n = bars.length, ice = out === 'iceCum' || out === 'iceInc', cum = out === 'iceCum' || out === 'stopCum', inc = new Array(n).fill(0);
  if (!n) return [];
  if (ice && !mbo && !mboCover) return nulls(n);
  for (const sig of signals) {
    const isIce = sig.kind === 'iceberg', isStop = sig.kind === 'sweep' && sig.detail?.stopRun;
    if (ice ? !isIce : !isStop) continue;
    const sg = sig.side > 0 ? 1 : -1;
    const steps = (Array.isArray(sig.hist) && sig.hist.length ? sig.hist : [[sig.at ?? sig.time, sig.size]]).map(([at, size]) => [at, size]);
    for (const [at, size] of sig.revisions || []) steps.push([at, size]);
    if (sig.withdrawn != null) steps.push([typeof sig.withdrawn === 'number' ? sig.withdrawn : sig.withdrawn.at, 0]);
    steps.sort((a, b) => a[0] - b[0]);
    let counted = 0;
    for (const [at, size] of steps) { const d = size - counted; counted = size; if (!d) continue; const k = firstEndAfter(bars, ends, at); if (k >= 0) inc[k] += sg * d; }
  }
  const res = nulls(n); let seg, run = 0, broken = false;
  for (let i = 0; i < n; i++) {
    if (ends[i] == null) { broken = true; continue; }
    if (reset === 'anchor' && (anchorUs == null || bars[i].start < anchorUs)) continue;
    const k = reset === 'session' ? sessionOf(bars[i].start) : 0;
    if (i === 0 || k !== seg) { seg = k; run = 0; broken = false; }
    const covered = !ice || !mboCover || mboCover[i] === true;
    if (!covered) broken = true;
    run += inc[i];
    res[i] = cum ? (broken ? null : run) : covered ? inc[i] : null;
  }
  return res;
}

// ---- TD Regime per-bar causal replay (DEFINITIONS R2) --------------------------------------------------------------------

export const REGIME_OUTPUTS = { stressed: 'Regime is Stressed', thin: 'Regime is Thin', active: 'Regime is Active', thick: 'Regime is Thick', normal: 'Regime is Normal', quiet: 'Regime is Quiet',
  d: 'Depth ratio d of the last completed minute', u: 'Book-update ratio u of the last completed minute', v: 'Range ratio v of the last completed minute' };
const CLASS_OF = Object.fromEntries(REGIME_CLASSES.map(c => [c.toLowerCase(), c]));
/** A tape seen up to (not including) time `end` (µs): the same arrays, a shorter length. */
function tapeBefore(tape, end) {
  if (!tape) return null;
  const n = tape.lowerBound(end);
  return { length: n, time: tape.time, tick: tape.tick, size: tape.size, side: tape.side, flags: tape.flags, lowerBound: t => Math.min(n, tape.lowerBound(t)) };
}
/**
 * Keeps one RegimeTracker and the regime known at each bar end it was asked for (ascending ends; a later call continues).
 * The desk server keeps one per alert; a Run makes a fresh one. Rebuilt when the columns were trimmed past what was applied,
 * when an earlier end is asked for, or when `revision` (tape corrections / history inserts) changes.
 */
export class RegimeReplay {
  /** `settings`: RegimeTracker settings — { bands } (gridBands) makes the near depth ±near BAND ticks on a variable-tick instrument. */
  constructor(sessionOfMs = () => 0, settings = {}) { this.sessionOfMs = sessionOfMs; this.settings = settings; this.reset(); this.revision = null; }
  reset() { this.tracker = new RegimeTracker(this.settings || {}, this.sessionOfMs); this.memo = new Map(); this.lastEnd = -Infinity; this.key = null; this.out = null; this.ci = 0; }
  /** Apply the columns with time before E (false when they were trimmed past what was applied). */
  advance(cols, base, E) {
    if (!cols.length) return true;
    if (this.tracker.colIndex < 0 && !this.tracker.addColumns(cols, base, 0)) return false; // sets the start (the first keyframe)
    let k = this.tracker.colIndex - base; if (k < 0) return false;
    const from = k; while (k < cols.length && cols[k].t * 1000 < E) k++;
    return k > from ? this.tracker.addColumns(cols, base, k - from) : true;
  }
  /** The evaluation known at each end: { regime, provisional, last } (null where the end is null). `provisional`: re-evaluate at every end (the forming minute's class). */
  at(ends, heat, tape, revision = null, provisional = false) {
    if (revision !== this.revision) { this.reset(); this.revision = revision; }
    const cols = heat?.columns || [], base = heat?.base ?? 0, res = [];
    for (const E of ends) {
      if (E == null) { res.push(null); continue; }
      if (this.memo.has(E)) { res.push(this.memo.get(E)); continue; }
      if (E < this.lastEnd) { this.reset(); this.revision = revision; }
      // Columns before E only (a column at E is the next bar's data clock).
      if (!this.advance(cols, base, E)) { this.reset(); this.revision = revision; this.advance(cols, base, E); }
      // Re-evaluate only when a minute may have completed (book: the newest column's minute; range-only: the newest print's).
      const book = this.tracker.order.length > 0, cut = tapeBefore(tape, E);
      const clock = book ? this.tracker.lastT : cut && cut.length ? tape.time[cut.length - 1] / 1000 : null;
      // The forming minute's class changes within a minute; a gap revealed within a minute clears the current regime at once (td-regime v2).
      const key = (book ? 'b' : 'r') + ':' + (clock == null ? 'x' : Math.floor(clock / 60000)) + ':' + this.tracker.gapMarks + ':' + (book && !provisional ? '' : (cut?.length ?? 0) + ':' + this.tracker.colIndex);
      if (key !== this.key) { this.out = this.tracker.evaluate(cut); this.key = key; }
      const x = this.out, v = x ? { regime: x.regime, provisional: x.provisional, last: x.last, mode: x.mode } : null; // regime: the CURRENT regime (null after a restart until confirmed again)
      this.memo.set(E, v); this.lastEnd = E; res.push(v);
      if (this.memo.size > 20000) this.memo.clear();
    }
    return res;
  }
}
/** One regime output from the replayed state at a bar end (DEFINITIONS R2). Class outputs: unknown unless a regime is current (confirmed since the last restart). */
export function regimeValue(st, f, prov = false) {
  if (!st) return null;
  const last = st.last;
  if (f === 'd' || f === 'u' || f === 'v') { if (!last || last.status !== 'ok') return null; const v = f === 'd' ? last.d : f === 'u' ? last.uRatio : last.v; return v ?? null; }
  const cls = CLASS_OF[f]; if (!cls) return null;
  if (prov) return st.provisional == null ? null : st.provisional === cls ? 1 : 0;
  if (st.regime == null || !last || last.status === 'no data') return null;
  return st.regime === cls ? 1 : 0;
}

// ---- the desk server's market as a flow-study market ---------------------------------------------------------------------

const adapters = new WeakMap();
/**
 * The fields ownflow.mjs reads, over a desk server Market (server/desk/market.mjs: HeatSeries fine / coarse, signals.list,
 * mbo.state). One adapter per Market object, so the trackers it caches advance incrementally between evaluations.
 */
export function serverFlowMarket(m) {
  let a = adapters.get(m);
  if (!a) {
    a = {
      get tape() { return m.tape; }, get fine() { return m.fine?.columns || []; }, get fineBase() { return m.fine?.base ?? 0; },
      get coarse() { return m.coarse?.columns || []; }, get coarseBase() { return m.coarse?.base ?? 0; },
      get signals() { return m.signals?.list || []; }, get mboState() { return m.mbo?.state ?? 'empty'; }, get inst() { return m.inst; },
      get source() { return m.source || String(m.key || '').split('|')[0]; }, get resets() { return m.insertSeq ?? 0; },
    };
    adapters.set(m, a);
  }
  return a;
}
