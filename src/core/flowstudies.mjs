// TradeDesk's own order-flow studies on the tape and the hub's signals (step 11a; docs/DEFINITIONS.md#flow, TD_DEFS 1).
// TradeDesk's own definitions, written from public descriptions: no vendor formula, parameter set or equivalence is
// claimed. Documented in docs/STUDIES.md#own-flow-studies.
//
//   F08.06 / E08  TD Pace & Pressure           PaceTracker
//   —             Volume/Delta Sprint          SprintTracker
//   F10.05        Speed of Tape (bars)         tapeSpeedBars;  Speed of Tape (Instant): InstantSeries
//   —             Stop Spotter                 stopSpotter
//   E19           cumulative iceberg / stop    cumulativeIceStop (with correction rebooking)
//
// Conventions (DEFINITIONS C1–C10): windows use the tape's placement time (a late print counts at its bar coordinate,
// F10.05); evaluation "each second" happens on the data clock — second t is evaluated once the newest print's time is
// past t, so every print at or before t is already in the tape and the value never changes afterwards (C3, C5). Cancelled
// prints count for nothing; unknown aggressor side stays in volumes and rates and is left out of every directional
// quantity (C2). Rolling windows and baselines restart at each session start and at gaps (C7): a window that reaches
// into a gap or across a session start is not computed. Automatic baselines use only earlier samples (C8).
// Pure: no DOM, no wall clock. Incremental trackers equal a fresh run over the same data (tested); a non-append change
// of the tape (history inserted, a correction) rebuilds them.

import { bandOffset, bandTicks } from './instrument.mjs';
import { FLAG } from './tape.mjs';
import { SpeedIndex, nearestRank } from './tapeflow.mjs';
import { swingPoints } from './studylib.mjs';
import { rthWindow } from './session.mjs';

export const FLOW_STUDIES_VERSION = 1; // TD_DEFS 1; a change to a calculation here bumps it
const CXL = FLAG.CANCELLED;
const SEC = 1e6, MIN = 60e6;
const sign = x => (x > 0 ? 1 : x < 0 ? -1 : 0);

// ---- shared helpers -------------------------------------------------------------------------------------------------

/**
 * Order statistics of a multiset of non-negative integers (counts, contracts, displayed sizes) with add / remove in
 * O(log V): a Fenwick tree over the values, doubled as needed. Values are rounded; above 2^22 they are clamped (no
 * futures quantity in a window reaches that). median() = mean of the two middle values for an even count.
 */
export class RollingQuantile {
  constructor(cap = 1024) { let s = 1; while (s < cap) s <<= 1; this.size = s; this.tree = new Int32Array(s + 1); this.counts = new Int32Array(s); this.n = 0; }
  static key(v) { const k = Math.round(v); return k < 0 ? 0 : k >= 1 << 22 ? (1 << 22) - 1 : k; }
  grow(k) {
    if (k < this.size) return;
    let s = this.size; while (s <= k) s <<= 1;
    const counts = new Int32Array(s); counts.set(this.counts); this.counts = counts; this.size = s; this.tree = new Int32Array(s + 1);
    for (let i = 0; i < s; i++) if (counts[i]) for (let j = i + 1; j <= s; j += j & -j) this.tree[j] += counts[i];
  }
  add(v, c = 1) { const k = RollingQuantile.key(v); this.grow(k); this.counts[k] += c; for (let j = k + 1; j <= this.size; j += j & -j) this.tree[j] += c; this.n += c; }
  remove(v) { this.add(v, -1); }
  /** k-th smallest (1-based). */
  kth(k) {
    let pos = 0, step = this.size;
    while (step) { if (pos + step <= this.size && this.tree[pos + step] < k) { pos += step; k -= this.tree[pos]; } step >>= 1; }
    return pos;
  }
  median() { if (!this.n) return null; return this.n % 2 ? this.kth((this.n + 1) / 2) : (this.kth(this.n / 2) + this.kth(this.n / 2 + 1)) / 2; }
  /** Nearest-rank percentile (the smallest value with at least p % of values ≤ it), as tapeflow.nearestRank. */
  rank(p) { return this.n ? this.kth(Math.max(1, Math.ceil(p / 100 * this.n))) : null; }
  clear() { this.tree.fill(0); this.counts.fill(0); this.n = 0; }
}

/** Index of the last bar with start ≤ us (bars in time order), −1 before the first bar. */
export function barAt(bars, us) {
  let lo = 0, hi = bars.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (bars[mid].start <= us) lo = mid + 1; else hi = mid; }
  return lo - 1;
}
/**
 * Whether a tape changed other than by appending since `seen` (history inserted, a trade corrected or cancelled, a
 * new tape object): incremental trackers rebuild then. Returns the new fingerprint.
 */
export function tapeFingerprint(tape) {
  const n = tape.length;
  return { tape, n, last: n ? tape.time[n - 1] + ':' + tape.tick[n - 1] + ':' + tape.size[n - 1] + ':' + tape.flags[n - 1] : '', corr: tape.originals ? tape.originals.size : 0 };
}
export function appendOnly(seen, tape) {
  if (!seen || seen.tape !== tape || tape.length < seen.n || (tape.originals ? tape.originals.size : 0) !== seen.corr) return false;
  if (!seen.n) return true;
  const i = seen.n - 1;
  return tape.time[i] + ':' + tape.tick[i] + ':' + tape.size[i] + ':' + tape.flags[i] === seen.last;
}
/**
 * The tape as originally observed (DEFINITIONS C6): rows changed by a correction carry their first observation again
 * (a cancelled print counts again). Used to tell which confirmed events a correction revised or withdrew. A plain
 * object with the Tape's arrays; `null` when nothing was corrected.
 */
export function originalView(tape) {
  if (!tape.originals || !tape.originals.size) return null;
  const v = { length: tape.length, time: tape.time, tick: Int32Array.from(tape.tick.subarray(0, tape.length)), size: Int32Array.from(tape.size.subarray(0, tape.length)),
    side: Int8Array.from(tape.side.subarray(0, tape.length)), flags: Uint8Array.from(tape.flags.subarray(0, tape.length)), originals: new Map(), lateSource: tape.lateSource };
  for (const [i, o] of tape.originals) if (i < tape.length) { v.tick[i] = o[1]; v.size[i] = o[2]; v.side[i] = o[3]; v.flags[i] = o[4] & ~(FLAG.CANCELLED | FLAG.CORRECTED); }
  return v;
}
/**
 * Mark events changed by corrections (C6): `current` from the corrected tape, `original` from originalView. An event
 * of the original run missing now is kept as "withdrawn (correction)"; one whose values differ is "revised
 * (correction)". Events match by kind and time; `same(a, b)` compares their values.
 */
export function reconcileCorrections(current, original, same) {
  if (!original) return current;
  const key = e => e.kind + '@' + e.t, now = new Map(current.map(e => [key(e), e])), out = current.map(e => ({ ...e }));
  const byKey = new Map(out.map(e => [key(e), e]));
  for (const o of original) {
    const c = byKey.get(key(o));
    if (!c) out.push({ ...o, status: 'withdrawn (correction)' });
    else if (!same(o, now.get(key(o)))) c.status = 'revised (correction)';
  }
  return out.sort((a, b) => a.t - b.t || (a.kind < b.kind ? -1 : 1));
}

/**
 * Per-second evaluation over a tape on the data clock (shared by TD Pace and the Sprint). Second t (µs, whole seconds)
 * is evaluated when the newest print's placement time is past t; the window is (t − W, t] (placement time). A window
 * is valid only when it lies wholly after the latest restart: the session start (`sessionOf(us)` → session start in
 * ms) and the end of any gap that reaches into it (`gaps`: [fromMs, toMs] intervals, sorted). `onRestart(t, reason)`
 * fires once per restart, `onRow(i, t)` for each print entering the window, `onSecond(t, w)` with the window sums.
 */
class SecondLoop {
  constructor(windowUs, sessionOf, gaps) {
    this.W = windowUs; this.sessionOf = sessionOf; this.gaps = gaps || [];
    this.lo = 0; this.hi = 0; this.next = null; this.session = undefined; this.restartAt = -Infinity; this.gi = 0; this.gapSeen = -1;
    this.sum = { vol: 0, buy: 0, sell: 0, unk: 0, prints: 0 };
  }
  row(tape, i, s) {
    if (tape.flags[i] & CXL) return;
    const q = tape.size[i], side = tape.side[i];
    this.sum.vol += s * q; this.sum.prints += s; if (side > 0) this.sum.buy += s * q; else if (side < 0) this.sum.sell += s * q; else this.sum.unk += s * q;
  }
  run(tape, cb) {
    const n = tape.length; if (!n) return;
    const clock = tape.time[n - 1];
    if (this.next == null) this.next = (Math.floor(tape.time[0] / SEC) + 1) * SEC;
    while (this.next < clock) {
      const t = this.next;
      while (this.hi < n && tape.time[this.hi] <= t) { this.row(tape, this.hi, 1); if (cb.onRow && !(tape.flags[this.hi] & CXL)) cb.onRow(this.hi, t); this.hi++; }
      while (this.lo < this.hi && tape.time[this.lo] <= t - this.W) { this.row(tape, this.lo, -1); this.lo++; }
      const ses = this.sessionOf(t);
      if (ses !== this.session) { const first = this.session === undefined; this.session = ses; const at = Number.isFinite(ses) ? ses * 1000 : t - SEC; this.restartAt = Math.max(this.restartAt, Math.min(at, t - SEC)); if (!first) cb.onRestart?.(t, 'session'); }
      while (this.gi < this.gaps.length && this.gaps[this.gi][1] * 1000 <= t - this.W) this.gi++;
      for (let g = this.gi; g < this.gaps.length && this.gaps[g][0] * 1000 < t; g++) {
        if (this.gaps[g][1] * 1000 > t - this.W) { this.restartAt = Math.max(this.restartAt, this.gaps[g][1] * 1000); if (g > this.gapSeen) { this.gapSeen = g; cb.onRestart?.(t, 'gap'); } }
      }
      cb.onSecond(t, t - this.W >= this.restartAt ? this.sum : null);
      this.next += SEC;
    }
  }
}

// ---- F08.06 / E08 TD Pace & Pressure --------------------------------------------------------------------------------

export const PACE_DEFAULTS = Object.freeze({ window: 10, baseline: 30, baselineMin: 10, accel: 2.0, rise: 1.5, slow: 0.75, follow: 60, ext: 1, absTicks: 2, minPressure: 0.3, breakTicks: 2, expiry: 60 });
/**
 * TD Pace & Pressure (DEFINITIONS #td-pace). Per evaluated second t: rate r = volume in (t − W, t] ÷ W (unknown side
 * included); baseline b = median of r over (t − B, t − W] (at least baselineMin minutes of samples since the last
 * restart); intensity I = r ÷ b; pressure P = (buy − sell) ÷ (buy + sell) (null when no side is known).
 * Acceleration in direction d = sign(P) when I ≥ accel, r ≥ rise × r(t − W) and |P| ≥ minPressure; one per episode
 * (re-armed after I < accel at every second of a full W). Slowdown: the first t within the follow window with I ≤ slow.
 * Exhaustion: a slowdown where price never went ≥ ext ticks beyond the acceleration window's extreme in direction d.
 * Pressure level: the price with the most d-side aggressive volume in the acceleration window (ties: nearest the
 * window's last trade, then the lower price); an absorption level when the window's advance in d ≤ absTicks. A level
 * ends broken (a print ≥ breakTicks beyond it in d), expired (after `expiry` minutes), at the session end or at a gap.
 * All events are confirmed at the second they are evaluated (no provisional state).
 */
export class PaceTracker {
  constructor(o = {}, sessionOf = () => 0, gaps = []) {
    this.o = { ...PACE_DEFAULTS, ...o }; this.sessionOf = sessionOf; this.gaps = gaps; this.reset();
  }
  reset() {
    const o = this.o;
    this.loop = new SecondLoop(o.window * SEC, this.sessionOf, this.gaps); this.seen = null;
    this.t = []; this.r = []; this.I = []; this.P = []; this.b = [];
    this.events = []; this.levels = []; this.active = [];
    this.restartLocal();
  }
  restartLocal() {
    this.hist = []; this.addIdx = 0; this.remIdx = 0; this.rq = new RollingQuantile(); this.volAt = new Map();
    this.armed = true; this.below = 0; this.pending = null;
  }
  endLevels(t, reason) { for (const l of this.active) { l.end = t; l.reason = reason; } this.active = []; }
  update(tape) {
    if (!appendOnly(this.seen, tape)) { this.reset(); }
    this.tape = tape;
    this.loop.run(tape, {
      onRestart: (t, why) => { this.restartLocal(); this.endLevels(t, why === 'gap' ? 'gap' : 'session end'); },
      onRow: (i, t) => this.onRow(i, t),
      onSecond: (t, w) => this.onSecond(t, w),
    });
    this.seen = tapeFingerprint(tape);
    return this;
  }
  onRow(i, t) {
    const tick = this.tape.tick[i], o = this.o;
    for (const l of this.active) if (l.d > 0 ? tick >= l.tick + o.breakTicks : tick <= l.tick - o.breakTicks) { l.end = t; l.reason = 'broken'; }
    this.active = this.active.filter(l => l.end == null);
    const p = this.pending; if (p) { if (p.d > 0) p.beyond = Math.max(p.beyond, tick); else p.beyond = Math.min(p.beyond, tick); }
  }
  onSecond(t, w) {
    const o = this.o, W = o.window, tape = this.tape;
    for (const l of this.active) if (t - l.t >= o.expiry * MIN) { l.end = t; l.reason = 'expired'; }
    this.active = this.active.filter(l => l.end == null);
    if (!w) return;
    const vol = w.vol, r = vol / W;
    this.hist.push({ t, vol }); this.volAt.set(t, vol); this.volAt.delete(t - (W + 2) * SEC);
    // Baseline samples (t − B, t − W].
    while (this.addIdx < this.hist.length && this.hist[this.addIdx].t <= t - W * SEC) this.rq.add(this.hist[this.addIdx++].vol);
    while (this.remIdx < this.addIdx && this.hist[this.remIdx].t <= t - o.baseline * MIN) this.rq.remove(this.hist[this.remIdx++].vol);
    if (this.remIdx > 4096) { this.hist = this.hist.slice(this.remIdx); this.addIdx -= this.remIdx; this.remIdx = 0; }
    const med = this.rq.n >= o.baselineMin * 60 ? this.rq.median() : null, b = med == null ? null : med / W;
    const I = b != null && b > 0 ? r / b : null, P = w.buy + w.sell > 0 ? (w.buy - w.sell) / (w.buy + w.sell) : null;
    this.t.push(t); this.r.push(r); this.I.push(I); this.P.push(P); this.b.push(b);
    // Slowdown / exhaustion of the pending acceleration.
    const p = this.pending;
    if (p && t > p.t + o.follow * SEC) this.pending = null;
    else if (p && I != null && I <= o.slow) {
      this.events.push({ kind: 'slowdown', t, d: p.d, I, ref: p.t });
      const moved = p.d > 0 ? p.beyond >= bandOffset(o.bands, p.extreme, o.ext) : p.beyond <= bandOffset(o.bands, p.extreme, -o.ext); // band ticks (o.bands: variable tick; null: ± ext)
      if (!moved) this.events.push({ kind: 'exhaustion', t, d: p.d, I, ref: p.t, extreme: p.extreme });
      this.pending = null;
    }
    // Acceleration.
    const prevVol = this.volAt.get(t - W * SEC);
    if (this.armed && I != null && I >= o.accel && prevVol != null && r >= o.rise * (prevVol / W) && P != null && Math.abs(P) >= o.minPressure) {
      const d = sign(P), ev = this.accelWindow(tape, d);
      const e = { kind: 'accel', t, d, I, r, b, P, ...ev };
      this.events.push(e); this.armed = false; this.below = 0;
      if (ev.level != null) { const l = { t, tick: ev.level, d, absorption: ev.absorption, end: null, reason: null }; this.levels.push(l); this.active.push(l); }
      this.pending = { t, d, extreme: ev.extreme, beyond: ev.extreme };
    } else {
      if (I != null && I < o.accel) this.below++; else this.below = 0;
      if (!this.armed && this.below >= W) this.armed = true;
    }
  }
  /** Prints of the current window: pressure level, first trade, extreme in d and advance. */
  accelWindow(tape, d) {
    const L = this.loop, byTick = new Map(); let first = null, last = null, ext = null;
    for (let i = L.lo; i < L.hi; i++) {
      if (tape.flags[i] & CXL) continue;
      const k = tape.tick[i]; if (first == null) first = k; last = k;
      ext = ext == null ? k : d > 0 ? Math.max(ext, k) : Math.min(ext, k);
      if (sign(tape.side[i]) === d) byTick.set(k, (byTick.get(k) || 0) + tape.size[i]);
    }
    let level = null, best = -1;
    for (const [k, q] of byTick) if (q > best || (q === best && (Math.abs(k - last) < Math.abs(level - last) || (Math.abs(k - last) === Math.abs(level - last) && k < level)))) { level = k; best = q; }
    const advance = first == null ? null : d > 0 ? bandTicks(this.o.bands, first, ext) : bandTicks(this.o.bands, ext, first);
    return { level, levelVolume: best < 0 ? null : best, first, extreme: ext, advance, absorption: advance != null && advance <= this.o.absTicks };
  }
  result() {
    return { t: this.t, r: this.r, I: this.I, P: this.P, b: this.b, events: this.events.slice(), levels: this.levels.map(l => ({ ...l })), warming: !this.t.length || this.I[this.I.length - 1] == null };
  }
}
/** A full TD Pace run (fresh), with correction marks (C6) from the originally observed tape. */
export function paceRun(tape, o, sessionOf, gaps) {
  const r = new PaceTracker(o, sessionOf, gaps).update(tape).result(), ov = originalView(tape);
  if (ov) r.events = reconcileCorrections(r.events, new PaceTracker(o, sessionOf, gaps).update(ov).result().events, (a, b) => a.d === b.d && a.level === b.level && Math.abs((a.I ?? 0) - (b.I ?? 0)) < 1e-9);
  return r;
}

// ---- Volume/Delta Sprint --------------------------------------------------------------------------------------------

export const SPRINT_DEFAULTS = Object.freeze({ window: 10, baseline: 30, baselineMin: 10, mult: 3, rearm: 1 });
/**
 * Volume/Delta Sprint (DEFINITIONS #volume-delta-sprint). Each evaluated second: V = volume in (t − W, t] (unknown side
 * included), Δ = buy − sell. Volume sprint when V ≥ mult × median V of the samples in the trailing `baseline` minutes
 * before t; delta sprint when |Δ| ≥ mult × median |Δ|, in Δ's direction. Each re-arms when its quantity falls below
 * rearm × its median. Minimum baselineMin minutes of samples (TradeDesk's choice, C8); medians restart at session
 * starts and gaps. No rise, slowdown or exhaustion logic (that is TD Pace).
 */
export class SprintTracker {
  constructor(o = {}, sessionOf = () => 0, gaps = []) { this.o = { ...SPRINT_DEFAULTS, ...o }; this.sessionOf = sessionOf; this.gaps = gaps; this.reset(); }
  reset() { this.loop = new SecondLoop(this.o.window * SEC, this.sessionOf, this.gaps); this.seen = null; this.t = []; this.V = []; this.D = []; this.medV = []; this.medD = []; this.events = []; this.restartLocal(); }
  restartLocal() { this.hist = []; this.remIdx = 0; this.rqV = new RollingQuantile(); this.rqD = new RollingQuantile(); this.armV = true; this.armD = true; }
  update(tape) {
    if (!appendOnly(this.seen, tape)) this.reset();
    this.loop.run(tape, { onRestart: () => this.restartLocal(), onSecond: (t, w) => this.onSecond(t, w) });
    this.seen = tapeFingerprint(tape);
    return this;
  }
  onSecond(t, w) {
    const o = this.o; if (!w) return;
    while (this.remIdx < this.hist.length && this.hist[this.remIdx].t <= t - o.baseline * MIN) { const h = this.hist[this.remIdx++]; this.rqV.remove(h.V); this.rqD.remove(Math.abs(h.D)); }
    if (this.remIdx > 4096) { this.hist = this.hist.slice(this.remIdx); this.remIdx = 0; }
    const V = w.vol, D = w.buy - w.sell, ok = this.rqV.n >= o.baselineMin * 60, mV = ok ? this.rqV.median() : null, mD = ok ? this.rqD.median() : null;
    this.t.push(t); this.V.push(V); this.D.push(D); this.medV.push(mV); this.medD.push(mD);
    if (mV != null) {
      if (this.armV && mV > 0 && V >= o.mult * mV) { this.events.push({ kind: 'volume', t, V, med: mV, d: 0 }); this.armV = false; }
      else if (!this.armV && V < o.rearm * mV) this.armV = true;
      if (this.armD && mD > 0 && D !== 0 && Math.abs(D) >= o.mult * mD) { this.events.push({ kind: 'delta', t, D, med: mD, d: sign(D) }); this.armD = false; }
      else if (!this.armD && Math.abs(D) < o.rearm * mD) this.armD = true;
    }
    this.hist.push({ t, V, D }); this.rqV.add(V); this.rqD.add(Math.abs(D)); // a sample is a baseline for later seconds only (C8)
  }
  result() { return { t: this.t, V: this.V, D: this.D, medV: this.medV, medD: this.medD, events: this.events.slice() }; }
}
export function sprintRun(tape, o, sessionOf, gaps) {
  const r = new SprintTracker(o, sessionOf, gaps).update(tape).result(), ov = originalView(tape);
  if (ov) r.events = reconcileCorrections(r.events, new SprintTracker(o, sessionOf, gaps).update(ov).result().events, (a, b) => a.d === b.d && a.V === b.V && a.D === b.D);
  return r;
}

// ---- Speed of Tape (F10.05) -----------------------------------------------------------------------------------------

/**
 * Speed of Tape, TradeDesk definition (DEFINITIONS #speed-of-tape): per bar, units ÷ bar seconds. Units: prints,
 * contracts or aggressive orders (tapeflow SpeedIndex: a cancelled print counts for nothing; an aggressive order is
 * consecutive prints with the same source time and known side — the browser's tape has no aggressor order ids; prints
 * without a side are not orders). Seconds: time bars the period (`periodUs`); other bars from the bar's start to the
 * next bar's start, the forming (last) bar to its last print. Bars without tape rows (history): null.
 */
export function tapeSpeedBars(bars, tape, unit = 'prints', periodUs = null, index = null) {
  const n = bars.length, out = new Array(n).fill(null); if (!tape || !tape.length) return out;
  const idx = index || new SpeedIndex(tape); idx.update();
  const arr = idx[unit] || idx.prints;
  for (let i = 0; i < n; i++) {
    const b = bars[i]; if (!(b.first >= 0) || !(b.last >= b.first) || b.last >= idx.n) continue;
    const units = arr[b.last + 1] - arr[b.first];
    const sec = periodUs ? periodUs / SEC : i + 1 < n ? (bars[i + 1].start - b.start) / SEC : (tape.time[b.last] - b.start) / SEC;
    out[i] = sec > 0 ? units / sec : null;
  }
  return out;
}
export const INSTANT_DEFAULTS = Object.freeze({ windowUs: SEC, stepUs: 250e3, spanUs: 30 * MIN, minSpanUs: 10 * MIN, pct: 95 });
/**
 * Speed of Tape (Instant) as a series: the samples tapeflow.instantSpeed gives at each 250 ms point of the data clock
 * (units in (s − 1 s, s] per second; p95, nearest rank, of the samples in [max(session start, first print, s − 30 min)
 * + 1 s, s]; warming up below 10 minutes of samples; burst when value > 0 and ≥ p95). Sample s is taken once the
 * newest print is past s. Incremental; equals instantSpeed(index, unit, s) at every sample (tested).
 */
export class InstantSeries {
  constructor(unit = 'prints', sessionOf = () => -Infinity, o = {}) { this.unit = unit; this.sessionOf = sessionOf; this.o = { ...INSTANT_DEFAULTS, ...o }; this.seen = null; this.reset(null); }
  reset(tape) { this.idx = tape ? new SpeedIndex(tape) : null; this.s = []; this.v = []; this.p95 = []; this.burst = []; this.q = []; this.qHead = 0; this.rq = new RollingQuantile(); this.next = null; this.lowSeen = -Infinity; }
  update(tape) {
    if (!appendOnly(this.seen, tape) || !this.idx) this.reset(tape);
    const t = tape, o = this.o, n = t.length; this.idx.update(); this.seen = tapeFingerprint(tape);
    if (!n) return this;
    const clock = t.time[n - 1], first = t.time[0];
    if (this.next == null) this.next = Math.floor((first + o.windowUs) / o.stepUs) * o.stepUs;
    while (this.next < clock) {
      const at = this.next; this.next += o.stepUs;
      const ses = this.sessionOf(at), ss = Number.isFinite(ses) ? ses * 1000 : -Infinity, earliest = Math.max(ss, first, at - o.spanUs), low = earliest + o.windowUs;
      if (at < low) continue; // instantSpeed gives no samples before earliest + 1 s
      if (low < this.lowSeen) { this.q = []; this.qHead = 0; this.rq.clear(); } // never: earliest only moves forward
      this.lowSeen = low;
      while (this.qHead < this.q.length && this.q[this.qHead][0] < low) this.rq.remove(this.q[this.qHead++][1]);
      if (this.qHead > 8192) { this.q = this.q.slice(this.qHead); this.qHead = 0; }
      const value = this.idx.count(this.unit, at - o.windowUs, at) * (SEC / o.windowUs);
      this.q.push([at, value]); this.rq.add(value);
      const warming = this.rq.n * o.stepUs < o.minSpanUs, p95 = warming ? null : this.rq.rank(o.pct);
      this.s.push(at); this.v.push(value); this.p95.push(p95); this.burst.push(p95 == null ? null : value > 0 && value >= p95);
    }
    return this;
  }
}

// ---- Stop Spotter ---------------------------------------------------------------------------------------------------

export const STOP_DEFAULTS = Object.freeze({ beyond: 1, near: 2, pct: 95, minSweeps: 20, follow: 30, ibMinutes: 60, swingLeft: 2, swingRight: 2 });
/**
 * Stop Spotter (DEFINITIONS #stop-spotter): the hub's E18 sweeps (one aggressive order through ≥ 3 levels) that run
 * through a likely stop pool. Pools known before the sweep: the session's high / low so far, the previous session's high /
 * low, the regular-hours initial balance high / low (once complete) and the last confirmed Swing Point (fractal
 * left/right) high and low of the chart's bars. A sweep qualifies when its start is within `near` ticks of a pool on the
 * near side and it trades ≥ `beyond` ticks through it, and its size is ≥ the pct-th percentile (nearest rank) of the
 * session's earlier sweep sizes (at least minSweeps of them; C8). Follow-through `follow` seconds later (once the data
 * clock is past it): the last price still beyond the pool → "run continued", else "run reversed". Inferred: never a
 * claim that stop orders were triggered.
 * @param {any[]} signals hub signals ({ kind, time, at, side, size, detail: { from, to, levels } })
 */
export function stopSpotter(signals, tape, bars, sessionOf, exchange = 'CME', o = {}) {
  o = { ...STOP_DEFAULTS, ...o };
  const sweeps = (signals || []).filter(s => s.kind === 'sweep' && s.detail && s.detail.from != null && s.detail.to != null).sort((a, b) => a.time - b.time);
  const n = tape ? tape.length : 0, clock = n ? tape.time[n - 1] : -Infinity, out = [];
  const swings = bars && bars.length ? swingPoints(bars, o.swingLeft, o.swingRight)._marks.filter(m => m.confirmed && m.known + 1 < bars.length).map(m => ({ ...m, at: bars[m.known + 1].start })).sort((a, b) => a.at - b.at) : [];
  let i = 0, ses, hi = null, lo = null, prev = null, sizes = [], si = 0, swH = null, swL = null;
  const ib = new Map();
  const ibOf = us => {
    const [open] = rthWindow(exchange, us / 1000), end = open + o.ibMinutes * 60000;
    if (us < end * 1000) return null;
    let v = ib.get(open);
    if (v === undefined) { v = null; for (let k = lowerBound(tape, open * 1000); k < n && tape.time[k] < end * 1000; k++) { if (tape.flags[k] & CXL) continue; const x = tape.tick[k]; v = v ? { hi: Math.max(v.hi, x), lo: Math.min(v.lo, x) } : { hi: x, lo: x }; } ib.set(open, v); }
    return v;
  };
  for (const sw of sweeps) {
    // Session high / low from the prints before the sweep; the previous session's at a session change.
    while (i < n && tape.time[i] < sw.time) {
      const k = sessionOf(tape.time[i]);
      if (k !== ses) { if (ses !== undefined && hi != null) prev = { hi, lo }; ses = k; hi = lo = null; }
      if (!(tape.flags[i] & CXL)) { const x = tape.tick[i]; hi = hi == null ? x : Math.max(hi, x); lo = lo == null ? x : Math.min(lo, x); }
      i++;
    }
    const k = sessionOf(sw.time);
    if (k !== ses) { if (ses !== undefined && hi != null) prev = { hi, lo }; ses = k; hi = lo = null; sizes = []; }
    if (sizes.ses !== k) { sizes = []; sizes.ses = k; }
    while (si < swings.length && swings[si].at <= sw.time) { const m = swings[si++]; if (m.kind === 'high') swH = m.tick; else swL = m.tick; }
    const up = sw.side > 0, from = sw.detail.from, to = sw.detail.to, pools = [];
    const bt = (a, b) => bandTicks(o.bands, a, b); // band ticks (variable-tick instruments; o.bands null → b − a)
    const add = (name, tick) => { if (tick == null) return; if (up ? tick >= from && bt(from, tick) <= o.near && bt(tick, to) >= o.beyond : tick <= from && bt(tick, from) <= o.near && bt(to, tick) >= o.beyond) pools.push({ name, tick }); };
    if (up) { add('session high', hi); add('previous session high', prev?.hi); add('IB high', ibOf(sw.time)?.hi); add('swing high', swH); }
    else { add('session low', lo); add('previous session low', prev?.lo); add('IB low', ibOf(sw.time)?.lo); add('swing low', swL); }
    const p95 = sizes.length >= o.minSweeps ? nearestRank(sizes, o.pct) : null;
    if (sw.withdrawn == null) sizes.push(sw.size); // a sweep withdrawn by a correction is not a sweep size
    if (!pools.length) continue;
    const qualifies = p95 != null && sw.size >= p95;
    const pool = pools.slice().sort((a, b) => Math.abs(a.tick - from) - Math.abs(b.tick - from))[0];
    // Hub corrections (signals rules v3): a withdrawn sweep stays listed, marked, and never qualifies; a revised one uses its new values.
    const status = sw.withdrawn != null ? 'withdrawn (correction)' : (sw.revisions || []).length ? 'revised (correction)' : null;
    const e = { id: sw.id, t: sw.time, at: sw.at ?? sw.time, side: sw.side, size: sw.size, from, to, levels: sw.detail.levels, pool: pool.name, pools: pools.map(p => p.name), tick: pool.tick, p95, qualifies: qualifies && status !== 'withdrawn (correction)', warming: p95 == null, outcome: null, price: null, status };
    if (e.qualifies) {
      const T = sw.time + o.follow * SEC;
      if (clock >= T) {
        let j = upperBound(tape, T) - 1; while (j >= 0 && (tape.flags[j] & CXL)) j--;
        e.price = j >= 0 ? tape.tick[j] : null;
        e.outcome = e.price == null ? null : (up ? bt(pool.tick, e.price) >= o.beyond : bt(e.price, pool.tick) >= o.beyond) ? 'run continued' : 'run reversed';
      } else e.outcome = 'pending';
    }
    out.push(e);
  }
  return out;
}
function lowerBound(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tape.time[m] < t) lo = m + 1; else hi = m; } return lo; }
function upperBound(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const m = (lo + hi) >> 1; if (tape.time[m] <= t) lo = m + 1; else hi = m; } return lo; }

// ---- E19 cumulative iceberg / stop series ---------------------------------------------------------------------------

/**
 * TD Cumulative Iceberg / Stop series per bar (DEFINITIONS #td-cumulative-ice-stop). A ledger keyed by signal id books
 * each change of a signal's size at the data time it became known (`hist` [at µs, size]) in the bar containing that
 * time — iceberg on the bid (passive buyer) +, on the ask −; buy stop run +, sell stop run −; each signal's quantity
 * counted once however often it grows. A correction that shrinks or withdraws a signal (a smaller size in its history,
 * `revisions` [[at, size]] or `withdrawn` at) books the negative increment at the correction's time and marks that bar
 * "revised (correction)". Reset: 'session' (segmentOf of the bar), 'none', or 'anchor' (from anchorUs; earlier bars
 * null). `mboAvailable` false: the iceberg series is null (needs market-by-order data with passive order ids).
 */
export function cumulativeIceStop(signals, bars, { segmentOf = () => 0, reset = 'session', anchorUs = null, mboAvailable = true } = {}) {
  const n = bars.length, iceInc = new Array(n).fill(0), stopInc = new Array(n).fill(0), revised = new Array(n).fill(false), notes = [];
  let before = 0;
  for (const sig of signals || []) {
    const ice = sig.kind === 'iceberg', stop = sig.kind === 'sweep' && sig.detail?.stopRun;
    if (!ice && !stop) continue;
    const sg = sig.side > 0 ? 1 : -1;
    const steps = (Array.isArray(sig.hist) && sig.hist.length ? sig.hist : [[sig.at ?? sig.time, sig.size]]).map(([at, size]) => [at, size, false]);
    for (const [at, size] of sig.revisions || []) steps.push([at, size, true]);
    if (sig.withdrawn != null) steps.push([typeof sig.withdrawn === 'number' ? sig.withdrawn : sig.withdrawn.at, 0, true]);
    // A sweep a correction left short of the session extreme is no longer a stop run from then on (hub signals rules v3).
    if (stop && sig.detail.stopRunWithdrawn != null) { const w = sig.detail.stopRunWithdrawn; for (let j = steps.length - 1; j >= 0; j--) if (steps[j][0] >= w) steps.splice(j, 1); steps.push([w, 0, true]); }
    steps.sort((a, b) => a[0] - b[0]);
    let counted = 0;
    for (const [at, size, corr] of steps) {
      const d = size - counted; counted = size; if (!d) continue;
      const b = barAt(bars, at); if (b < 0) { before++; continue; }
      if (ice) iceInc[b] += sg * d; else stopInc[b] += sg * d;
      if (d < 0 || corr) revised[b] = true;
    }
  }
  if (before) notes.push(before + ' increment(s) before the first bar are not drawn');
  const iceCum = new Array(n).fill(null), stopCum = new Array(n).fill(null);
  let seg, ic = 0, sc = 0;
  for (let i = 0; i < n; i++) {
    if (reset === 'anchor' && (anchorUs == null || bars[i].start < anchorUs)) continue;
    const k = reset === 'session' ? segmentOf(bars[i].start) : 0;
    if (k !== seg) { seg = k; ic = 0; sc = 0; }
    ic += iceInc[i]; sc += stopInc[i]; iceCum[i] = mboAvailable ? ic : null; stopCum[i] = sc;
  }
  return { iceInc: mboAvailable ? iceInc : iceInc.map(() => null), stopInc, iceCum, stopCum, revised, notes,
    iceberg: mboAvailable ? 'inferred by TradeDesk detectors, not exchange-confirmed' : 'unavailable: needs market-by-order data with passive order ids', stop: 'inferred stop runs (no stop flag in the feed): not exchange-confirmed' };
}
