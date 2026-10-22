// Bar indicators shared by the browser (charts, backtest) and the desk server (pattern alerts),
// so a rule gives the same answer in both places. Pure functions over bars:
// { start, open, high, low, close, volume, buy, sell, trades, deltaMax, deltaMin, fp, history,
//   noAggressor, fpMissing } with prices in ticks; fp: Map tick → [sellVolume (at bid), buyVolume (at ask), other].

/** Simple moving average; null until `length` values. */
export function sma(values, length) {
  const out = new Array(values.length).fill(null); let sum = 0;
  for (let i = 0; i < values.length; i++) { sum += values[i]; if (i >= length) sum -= values[i - length]; if (i >= length - 1) out[i] = sum / length; }
  return out;
}

/** Exponential moving average (seeded with the first value; reported from the `length`-th value on). */
export function ema(values, length) {
  const out = new Array(values.length).fill(null), k = 2 / (length + 1); let prev = null;
  for (let i = 0; i < values.length; i++) { prev = prev === null ? values[i] : values[i] * k + prev * (1 - k); if (i >= length - 1) out[i] = prev; }
  return out;
}

/**
 * Session-anchored VWAP of the footprint volume, with standard-deviation bands. A bar that
 * traded but has no footprint (history without a volume profile) leaves the session's VWAP
 * unknown from that bar to the session's end: it is null, never a value computed without that
 * volume. The next session starts complete again. `skip` (with the bars' `tape`): tape rows to leave out (auction prints
 * when a setting excludes them, src/core/auctions.mjs) — each is taken back out of its bar's footprint sums.
 */
export function vwap(bars, sessionOf, bands = [1, 2], tape = null, skip = null) {
  const mid = [], upper = bands.map(() => []), lower = bands.map(() => []), segment = [];
  let session = NaN, pv = 0, v = 0, p2v = 0, missing = false;
  for (const bar of bars) {
    const s = sessionOf(bar.start);
    if (s !== session) { session = s; pv = 0; v = 0; p2v = 0; missing = false; }
    segment.push(s);
    if (bar.fpMissing || (bar.volume > 0 && !bar.fp.size)) missing = true; // some of the bar's volume has no price
    for (const [t, r] of bar.fp) { const q = r[0] + r[1] + r[2]; pv += t * q; v += q; p2v += t * t * q; }
    if (skip && tape && bar.first >= 0 && bar.last >= 0) for (let i = bar.first; i <= bar.last; i++) if (skip.has(i)) { const t = tape.tick[i], q = tape.size[i]; pv -= t * q; v -= q; p2v -= t * t * q; }
    if (!v || missing) { mid.push(null); bands.forEach((_, j) => { upper[j].push(null); lower[j].push(null); }); continue; }
    const m = pv / v, sd = Math.sqrt(Math.max(0, p2v / v - m * m));
    mid.push(m); bands.forEach((b, j) => { upper[j].push(m + b * sd); lower[j].push(m - b * sd); });
  }
  return { mid, upper, lower, segment };
}

/**
 * vwap() kept between calls (a chart recomputes its studies on every print, and only the newest bar changes): the sums
 * after all but the last bar are kept and the run resumes there when those bars are the same objects with the same
 * start, volume, trades, footprint size and rows; otherwise it starts over. The same operations in the same order, so
 * the same numbers as vwap() (tests/desk-perf-live-render.test.mjs).
 */
export class VwapKeeper {
  constructor() { this.m = null; this.stats = { calls: 0, resumed: 0 }; }
  /** @param {any[]} bars @param {(start: number) => number} sessionOf @param {number[]} [bands] @param {any} [tape] @param {Set<number> | null} [skip] @param {string} [key] what sessionOf depends on */
  update(bars, sessionOf, bands = [1, 2], tape = null, skip = null, key = '') {
    this.stats.calls++;
    const k = key + '|' + bands.join(',') + '|' + (skip ? skip.size : -1), m = this.m;
    let from = 0, st = { session: NaN, pv: 0, v: 0, p2v: 0, missing: false };
    if (m && m.key === k && m.sessionOf === sessionOf && m.tape === tape && m.skip === skip && bars.length > m.n) {
      let ok = true;
      for (let i = 0; i < m.n && ok; i++) ok = bars[i] === m.objs[i] && sameSig(bars[i], m.sigs, i);
      if (ok) { from = m.n; st = { ...m.st }; this.stats.resumed++; }
    }
    // The returned arrays are new on every call (the kept prefix copied once) and never changed afterwards.
    const mid = from ? m.out.mid.slice(0, from) : [], upper = bands.map((_, j) => from ? m.out.upper[j].slice(0, from) : []), lower = bands.map((_, j) => from ? m.out.lower[j].slice(0, from) : []), segment = from ? m.out.segment.slice(0, from) : [];
    const keep = Math.max(0, bars.length - 1), objs = from ? m.objs : [], sigs = from ? m.sigs : [];
    if (from) { objs.length = from; sigs.length = 7 * from; } // the kept lists are this keeper's own (never returned)
    let kept = from ? m.st : null;
    for (let i = from; i < bars.length; i++) {
      if (i === keep) kept = { ...st };
      const bar = bars[i], s = sessionOf(bar.start);
      if (s !== st.session) { st.session = s; st.pv = 0; st.v = 0; st.p2v = 0; st.missing = false; }
      segment.push(s);
      if (bar.fpMissing || (bar.volume > 0 && !bar.fp.size)) st.missing = true;
      for (const [t, r] of bar.fp) { const q = r[0] + r[1] + r[2]; st.pv += t * q; st.v += q; st.p2v += t * t * q; }
      if (skip && tape && bar.first >= 0 && bar.last >= 0) for (let j = bar.first; j <= bar.last; j++) if (skip.has(j)) { const t = tape.tick[j], q = tape.size[j]; st.pv -= t * q; st.v -= q; st.p2v -= t * t * q; }
      if (i < keep) { objs.push(bar); pushSig(bar, sigs); }
      if (!st.v || st.missing) { mid.push(null); bands.forEach((_, j) => { upper[j].push(null); lower[j].push(null); }); continue; }
      const mm = st.pv / st.v, sd = Math.sqrt(Math.max(0, st.p2v / st.v - mm * mm));
      mid.push(mm); bands.forEach((b, j) => { upper[j].push(mm + b * sd); lower[j].push(mm - b * sd); });
    }
    if (kept == null) kept = { ...st }; // no bars
    const out = { mid, upper, lower, segment };
    this.m = { key: k, sessionOf, tape, skip, n: keep, objs, sigs, st: kept, out };
    return out;
  }
}
/** What vwap() reads of a bar (a bar changed in place changes some of these): 7 numbers per bar. */
function pushSig(b, out) { out.push(b.start, b.volume, b.trades, b.first, b.last, b.fp ? b.fp.size : -1, b.fpMissing ? 1 : 0); }
function sameSig(b, sigs, i) { const o = 7 * i; return sigs[o] === b.start && sigs[o + 1] === b.volume && sigs[o + 2] === b.trades && sigs[o + 3] === b.first && sigs[o + 4] === b.last && sigs[o + 5] === (b.fp ? b.fp.size : -1) && sigs[o + 6] === (b.fpMissing ? 1 : 0); }

/**
 * Cumulative delta candles (reset each session when sessionOf is given). After a bar whose
 * aggressor sides are unknown (history without them) the session's cumulative delta is unknown:
 * those entries are null, never a total that silently treats the bar's delta as 0.
 */
export function cvd(bars, sessionOf) {
  const out = [];
  let total = 0, session = NaN, unknown = false;
  for (const bar of bars) {
    if (sessionOf) { const s = sessionOf(bar.start); if (s !== session) { session = s; total = 0; unknown = false; } }
    if (bar.noAggressor) unknown = true;
    if (unknown) { out.push(null); continue; }
    const open = total; total += bar.buy - bar.sell;
    out.push({ open, close: total, high: open + Math.max(0, bar.deltaMax === -Infinity ? 0 : bar.deltaMax), low: open + Math.min(0, bar.deltaMin === Infinity ? 0 : bar.deltaMin) });
  }
  return out;
}

/** Unfinished auction: both sides traded at the bar's extreme (bid & ask volume at the high, or at the low). */
export function unfinished(bar) {
  const hi = bar.fp.get(bar.high), lo = bar.fp.get(bar.low);
  return { high: Boolean(hi && hi[0] > 0 && hi[1] > 0), low: Boolean(lo && lo[0] > 0 && lo[1] > 0) };
}

/** Highest / lowest of the last `length` values (including the current one); null until `length` values. */
export function highest(values, length) {
  const out = new Array(values.length).fill(null);
  for (let i = length - 1; i < values.length; i++) { let m = -Infinity; for (let k = i - length + 1; k <= i; k++) if (values[k] > m) m = values[k]; out[i] = m; }
  return out;
}
export function lowest(values, length) {
  const out = new Array(values.length).fill(null);
  for (let i = length - 1; i < values.length; i++) { let m = Infinity; for (let k = i - length + 1; k <= i; k++) if (values[k] < m) m = values[k]; out[i] = m; }
  return out;
}

/** Point of control: the tick with the most volume (ties: the first such tick in footprint order); null without a footprint. */
export function poc(bar) {
  let best = null, max = -1;
  for (const [t, r] of bar.fp) { const v = r[0] + r[1] + r[2]; if (v > max) { max = v; best = t; } }
  return best;
}
