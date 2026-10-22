// Pattern Builder rule inputs added in step 7b (rules: docs/PATTERN.md): confirmed vs provisional study outputs, footprint and
// bar-statistics inputs (step 3), order-flow signal / MBO-derived inputs (step 6c), liquidity added / removed (step 6c, heat
// columns), option-pane inputs (step 8b) and session / calendar windows (step 10b). Pure functions over the bars and the
// inputs a caller hands in (src/core/pattern.mjs evaluateRule's ctx); shared by the browser (Pattern Builder, backtests) and
// the desk server (pattern and study alerts). Every value at bar k uses data known by the end of bar k; unknown is null.

import { footprintCells, barStats } from './barcalc.mjs';
import { imbalances } from './orderflow.mjs';
import { finishProfile } from './profile.mjs';
import { signalEvidence } from './signal-models.mjs';
import { FlowTracker } from './heat-flow.mjs';
import { sessionCalendar, plainSessionStart, sessionKey } from './session.mjs';
import { readDefinition, segmentWindows, SESSION_PRESETS, parseHHMM } from './calendar-sessions.mjs';

const nulls = n => new Array(n).fill(null);
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

// ---- 1. confirmed and provisional outputs (docs/PATTERN.md#confirmation; DEFINITIONS C4) ----------------------------------

/**
 * Study outputs that can be provisional: 'always', or the name of the study's own confirmation output (provisional on the
 * bars where it is 0). Everything else is confirmed at its bar's completion.
 */
export const PROVISIONAL = {
  zigzag: { extreme: 'always' }, swing: { provHigh: 'always', provLow: 'always' }, volswing: { leg: 'always' },
  tdswing: { provHigh: 'always', provLow: 'always' }, tdvolswing: { legVolume: 'always', legDelta: 'always' },
  tdsessimb: { ratio: 'always', buyRows: 'always', sellRows: 'always', stackedBuy: 'always', stackedSell: 'always', unsided: 'always' },
  tdconfluence: { price: 'confirmed', score: 'confirmed', count: 'confirmed' },
};
/** 'always' | '<confirmation output>' | null for a study output. @param {string} study @param {string} out */
export function provisionalOf(study, out) { return own(PROVISIONAL, study) && own(PROVISIONAL[study], out) ? PROVISIONAL[study][out] : null; }

// ---- 3. footprint inputs (docs/PATTERN.md#footprint) ---------------------------------------------------------------------

/** Footprint outputs: name → [label, unit]. */
export const FP_OUTPUTS = {
  buyImb: ['Buy imbalance rows', 'count'], sellImb: ['Sell imbalance rows', 'count'], stackedBuy: ['Stacked buy imbalances (runs)', 'count'], stackedSell: ['Stacked sell imbalances (runs)', 'count'],
  domBuy: ['Rows where buy > sell', 'count'], domSell: ['Rows where sell > buy', 'count'], volume: ['Contracts in the cells (after the size filter)', 'volume'], delta: ['Delta in the cells (after the size filter)', 'volume'],
  poc: ['Point of control of the drawn rows', 'level'],
};
/** Footprint settings: [min, max, default, whole] numbers, or choices. */
export const FP_PARAMS = { rows: [1, 1000, 1, true], minSize: [0, 1e7, 0, true], ratio: [1.1, 20, 3, false], minVolume: [0, 1e7, 5, false], stack: [2, 20, 3, true] };
export const FP_CHOICES = { unit: ['print', 'order'], compare: ['diagonal', 'horizontal'], zero: ['minimum', 'skip', 'any'] };
/** Every footprint setting with defaults filled in. */
export function fpSettings(p = {}) {
  const out = {}; for (const [k, s] of Object.entries(FP_PARAMS)) out[k] = p[k] ?? s[2];
  for (const [k, c] of Object.entries(FP_CHOICES)) out[k] = p[k] ?? c[0];
  return out;
}
/** Problems with footprint settings (messages; [] when valid). */
export function checkFpParams(p) {
  const errors = []; if (p === undefined) return errors;
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['footprint settings must be an object'];
  for (const [k, v] of Object.entries(p)) {
    if (own(FP_PARAMS, k)) { const [min, max, , whole] = FP_PARAMS[k]; if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) errors.push(k + ' must be a number ' + min + '–' + max); else if (whole && !Number.isInteger(v)) errors.push(k + ' must be a whole number'); }
    else if (own(FP_CHOICES, k)) { if (!FP_CHOICES[k].includes(v)) errors.push(k + ' must be one of ' + FP_CHOICES[k].join(', ')); }
    else errors.push('unknown setting ' + k);
  }
  return errors;
}
/** Whether a bar's footprint is missing or incomplete (history bar without a full volume profile). */
const fpIncomplete = b => Boolean(b.fpMissing) || !(b.fp instanceof Map) || (b.volume > 0 && b.fp.size === 0);
/**
 * One footprint output of a bar (null when unknown): the chart's cells (core/barcalc footprintCells: rows, size filter), the
 * imbalance rule (core/orderflow imbalances with the comparison and zero policy), dominance per row and the rows' POC.
 */
export function fpValue(bar, f, p, tape) {
  if (!bar || !bar.trades || fpIncomplete(bar)) return null;
  const s = fpSettings(p), cells = footprintCells(bar, s.rows, { minSize: s.minSize, unit: s.unit, tape: tape || null });
  if (cells.filter === 'unavailable') return null; // size filter on a bar without trade sizes, or without the tape
  const rows = cells.rows, sides = !bar.noAggressor;
  switch (f) {
    case 'volume': return cells.shown.volume;
    case 'poc': { if (!rows.size) return null; let total = 0; for (const r of rows.values()) total += r[0] + r[1] + r[2]; return total > 0 ? finishProfile(rows, total).poc : null; }
  }
  if (!sides) return null; // imbalances, dominance and delta need aggressor sides
  if (f === 'delta') { let d = 0; for (const r of rows.values()) d += r[1] - r[0]; return d; }
  if (f === 'domBuy' || f === 'domSell') { let k = 0; for (const r of rows.values()) if (f === 'domBuy' ? r[1] > r[0] : r[0] > r[1]) k++; return k; }
  const imb = imbalances(rows, s.ratio, s.minVolume, Math.max(1, s.rows), s.stack, { compare: s.compare, zero: s.zero });
  switch (f) {
    case 'buyImb': return imb.buy.size; case 'sellImb': return imb.sell.size;
    case 'stackedBuy': return imb.stackedBuy.length; case 'stackedSell': return imb.stackedSell.length;
  }
  return null;
}

// ---- 4. bar statistics (docs/PATTERN.md#statistics) ----------------------------------------------------------------------

/** Statistics outputs: name → [label, unit]. */
export const STAT_OUTPUTS = {
  unknown: ['No-side volume', 'volume'], duration: ['Duration (s)', 'none'], volRate: ['Volume per second', 'none'], tradeRate: ['Trades per second', 'none'],
  avgTrade: ['Average trade size', 'none'], avgOrder: ['Average order size', 'none'], buySell: ['Buy ÷ sell', 'none'],
  cotHigh: ['COT from the high (contracts)', 'volume'], cotLow: ['COT from the low (contracts)', 'volume'], cotHighPct: ['COT % from the high', 'none'], cotLowPct: ['COT % from the low', 'none'],
  sessionVolume: ['Session volume so far', 'volume'], sessionDelta: ['Session delta so far', 'volume'],
};
/**
 * Statistics series (one output) over the bars. Session rows: totals of the bars of the bar's session (sessionOf of its start)
 * up to it; delta unknown from a bar without sides to the session's end; the run's first session unknown unless its first bar
 * starts at the session open (sessionOf gives the session start in ms).
 */
export function statSeries(bars, f, p = {}, { tape = null, sessionOf = () => 0 } = {}) {
  const n = bars.length;
  if (f === 'sessionVolume' || f === 'sessionDelta') {
    const out = nulls(n); let seg, vol = 0, delta = 0, sidesOk = true, partial = false;
    for (let i = 0; i < n; i++) {
      const b = bars[i], s = sessionOf(b.start);
      if (i === 0 || s !== seg) { seg = s; vol = 0; delta = 0; sidesOk = true; partial = i === 0 && !(typeof s === 'number' && b.start <= s * 1000); }
      vol += b.volume || 0; if (b.noAggressor) sidesOk = false; else delta += b.buy - b.sell;
      out[i] = partial ? null : f === 'sessionVolume' ? vol : sidesOk ? delta : null;
    }
    return out;
  }
  return bars.map(b => { if (!b.trades) return null; const st = barStats(b, b.first >= 0 ? tape : undefined, { cotFrom: p.cotFrom === 'last' ? 'last' : 'first' }); const v = st[f]; return v === undefined ? null : v; });
}

// ---- 5. order-flow signal / MBO-derived inputs (docs/PATTERN.md#mbo) ------------------------------------------------------

export const MBO_OUTPUTS = {
  iceberg: ['Iceberg contracts booked in the bar (+ bid, − ask)', 'volume', 'mbo'], icebergCum: ['Session iceberg total', 'volume', 'mbo'],
  stop: ['Stop-run contracts in the bar (+ buy, − sell; inferred)', 'volume', null], stopCum: ['Session stop-run total (inferred)', 'volume', null],
  count: ['Signals in the bar (kind, evidence, minimum size)', 'count', null],
};
export const MBO_KINDS = ['any', 'iceberg', 'sweep', 'absorption', 'stopRun'];
export const MBO_BASES = ['any', 'native', 'unclassified', 'inferred', 'order-id', 'time-side'];
export const MBO_REASON = 'unavailable: needs market-by-order data with passive order ids on trades (this market has no MBO book)';
/** Whether an `mbo` part needs market-by-order data. */
export function mboNeedsBook(node) { const p = node?.p || {}; return node?.f === 'iceberg' || node?.f === 'icebergCum' || (node?.f === 'count' && (p.kind === 'iceberg' || p.basis === 'native' || p.basis === 'unclassified')); }
const signalKind = sg => sg.kind === 'sweep' && sg.detail?.stopRun ? 'stopRun' : sg.kind;
/** A signal's size as known just before `end`: the last recorded change before it; null inside a history gap. */
export function sizeKnownAt(sg, end) {
  if (!sg.hist?.length) return (sg.at ?? sg.time) < end ? sg.size : null;
  if (sg.histGap && end > sg.histGap[0] && end <= sg.histGap[1]) return null;
  let v = null; for (const [t, sz] of sg.hist) { if (t < end) v = sz; else break; } return v;
}
/**
 * Per-bar values of an `mbo` part. ends[i]: bar i's exclusive end (µs; null = unknown). An increase known at time a is
 * booked in the first bar whose end is after a (never before it was known); increases known before the first bar or at or
 * after the last end are not used. Totals reset at sessionOf(bar start); the run's first session is unknown unless its first
 * bar starts at the session open. A booking inside a size-history gap makes the bar (and the session total from there)
 * unknown. mbo false: iceberg values are null (MBO_REASON).
 */
export function mboSeries(bars, signals, f, p = {}, { ends, sessionOf = () => 0, mbo = false, cover = null } = {}) {
  const n = bars.length, out = nulls(n);
  if (!n) return out;
  const node = { f, p }, byTime = mboNeedsBook(node) && Array.isArray(cover); // MBO availability split by time (DEFINITIONS R6)
  if (mboNeedsBook(node) && !mbo && !byTime) return out;
  if (f === 'count') {
    const kind = p.kind ?? 'any', basis = p.basis ?? 'any', min = p.minSize ?? 0;
    const list = signals.filter(sg => (kind === 'any' || signalKind(sg) === kind) && (basis === 'any' || signalEvidence(sg).basis === basis));
    for (let i = 0; i < n; i++) {
      const end = ends[i]; if (end == null) continue;
      let c = 0, unknown = false;
      for (const sg of list) {
        if (sg.time < bars[i].start || sg.time >= end || (sg.at ?? sg.time) >= end) continue;
        const size = sizeKnownAt(sg, end); if (size == null) unknown = true; else if (size >= min) c++;
      }
      out[i] = unknown || (byTime && cover[i] !== true) ? null : c;
    }
    return out;
  }
  const ice = f === 'iceberg' || f === 'icebergCum', cum = f === 'icebergCum' || f === 'stopCum';
  const inc = new Array(n).fill(0), gap = new Array(n).fill(false);
  const first = bars[0].start, last = ends[n - 1];
  const bucketOf = a => { if (a < first) return -1; let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; const e = ends[m]; if (e != null && e <= a) lo = m + 1; else hi = m; } return lo < n && ends[lo] != null ? lo : -1; };
  for (const sg of signals) {
    const isIce = sg.kind === 'iceberg', isStop = sg.kind === 'sweep' && sg.detail?.stopRun;
    if (ice ? !isIce : !isStop) continue;
    const sign = sg.side > 0 ? 1 : -1, hist = Array.isArray(sg.hist) && sg.hist.length ? sg.hist : [[sg.at ?? sg.time, sg.size]];
    let counted = 0;
    for (const [t, size] of hist) {
      const d = size - counted; counted = size;
      if (!d || (last != null && t >= last)) continue;
      const k = bucketOf(t); if (k < 0) continue;
      inc[k] += sign * d;
      if (sg.histGap && t >= sg.histGap[0] && t <= sg.histGap[1]) gap[k] = true;
    }
  }
  let seg, run = 0, broken = false, partial = false;
  for (let i = 0; i < n; i++) {
    if (ends[i] == null) { broken = true; continue; }
    const s = sessionOf(bars[i].start);
    if (i === 0 || s !== seg) { seg = s; run = 0; broken = false; partial = i === 0 && !(typeof s === 'number' && bars[i].start <= s * 1000); }
    const covered = !byTime || cover[i] === true;
    if (gap[i] || !covered) broken = true;
    run += inc[i];
    out[i] = cum ? (partial || broken ? null : run) : gap[i] || !covered ? null : inc[i];
  }
  return out;
}

/**
 * MBO coverage per bar from the heat columns (DEFINITIONS R6): the desk engine (v11+) records on every column whether the
 * market-by-order book was in use when it was sampled (its MBP range `m`). true: every column with time in [start, end)
 * carries it (no column inside: the latest column before the start, when within 5 s); false: none does; null: partly, or
 * unknown (no column). Returns null without columns: the caller then uses the market's state.
 */
export function mboCoverage(bars, ends, heat) {
  const cols = heat?.columns; if (!cols || !cols.length) return null;
  const n = bars.length, out = nulls(n); let j = 0;
  for (let i = 0; i < n; i++) {
    const start = bars[i].start / 1000, end = ends[i] == null ? null : ends[i] / 1000; if (end == null) continue;
    while (j < cols.length && cols[j].t < start) j++;
    let yes = 0, no = 0; for (let k = j; k < cols.length && cols[k].t < end; k++) { if (cols[k].m) yes++; else no++; }
    if (!yes && !no) { const prev = cols[j - 1]; out[i] = prev && start - prev.t <= 5000 ? Boolean(prev.m) : null; }
    else out[i] = no === 0 ? true : yes === 0 ? false : null;
  }
  return out;
}

// ---- 6. liquidity added / removed (docs/PATTERN.md#liquidity) ------------------------------------------------------------

export const LIQ_OUTPUTS = { added: 'Liquidity added', removed: 'Liquidity removed', net: 'Net (added − removed)', executed: 'Removed by executions', unknown: 'Removed, unknown cause' };
export const LIQ_REASON = 'unavailable: needs depth (heat columns); this market has no order book data';
/**
 * Flow steps of the heat columns, kept per depth so repeated evaluations only add new columns and attribute new steps
 * (the desk server keeps one per alert). `heat` { columns, base } (lifetime index of columns[0]); `tape` with lowerBound.
 */
export class LiqSteps {
  constructor(depth) { this.depth = depth; this.tracker = new FlowTracker({ depthTicks: depth }); this.out = []; this.done = 0; this.revision = null; }
  reset() { this.tracker = new FlowTracker({ depthTicks: this.depth }); this.out = []; this.done = 0; }
  steps(heat, tape, revision = null) {
    if (revision !== this.revision) { this.reset(); this.revision = revision; } // the tape was revised (correction, history insert): attribute again
    if (!this.tracker.addColumns(heat.columns, heat.base)) { this.reset(); this.tracker.addColumns(heat.columns, heat.base); } // trimmed past what was applied
    const steps = this.tracker.steps;
    if (this.done < steps.length) { this.out.push(...this.tracker.evaluate(tape, 'both', steps[this.done].t0)); this.done = steps.length; } // only the new steps (t0 strictly increases)
    return this.out;
  }
}
/** Per-bar sums of flow steps: a step counts in the bar whose [start, end) holds its end time; a gap or no step → null. */
export function liqSeries(bars, steps, f, ends) {
  const n = bars.length, acc = new Array(n).fill(null);
  let k = 0;
  for (const s of steps) {
    const us = s.t * 1000;
    while (k < n && ends[k] != null && ends[k] <= us) k++;
    if (k >= n || us < bars[k].start || ends[k] == null) continue;
    const b = acc[k] || (acc[k] = { added: 0, removed: 0, net: 0, executed: 0, unknown: 0, gap: false });
    if (s.gap) { b.gap = true; continue; }
    b.added += s.added; b.removed += s.removed; b.net += s.added - s.removed; b.executed += s.executed; b.unknown += s.unknown;
  }
  return acc.map(b => b == null || b.gap ? null : b[f]);
}

// ---- 7. option panes (docs/PATTERN.md#options) ---------------------------------------------------------------------------

export const OPT_OUTPUTS = { callVolume: 'Call volume', putVolume: 'Put volume', callOi: 'Call open interest', putOi: 'Put open interest', summary: 'Option Summary (classic net ÷ gross GEX)', gex: 'Summary GEX (classic, $ per 1 %)' };
/** The chart's option pane each output reads, and which of its values (a / b). */
export const OPT_PANE = { callVolume: ['opt:volume', 'a'], putVolume: ['opt:volume', 'b'], callOi: ['opt:oi', 'a'], putOi: ['opt:oi', 'b'], summary: ['opt:summary', 'a'], gex: ['opt:gex', 'a'] };
export const OPT_REPLAY_REASON = 'unavailable: no option series on this replay — option series come only from chains TradeDesk captured on the replay day at or before its position (none captured, or still loading; a chart with an option pane loads it for Pattern Builder)';
export const OPT_NONE_REASON = 'unavailable: no option series loaded for this market (open the gamma panel or an option pane)';
/** Regime band of the Summary oscillator: |net ÷ gross| below it is neutral. */
export const SUMMARY_REGIME_BAND = 0.1;
/**
 * Per-bar values of an option pane from the gamma result's series (server: one sample per chain, t in ms; bars: start in µs)
 * — the chart pane's rule (F14.07 / E32 / E33). A sample belongs to the bar whose [start, next start) holds it — never to an
 * earlier bar. With `ends` (rules), a sample at or after bar i's end is not bar i's (a rule never reads the forming bar's
 * samples). volume: sums of the call / put increments (null when no sample with an increment); oi / summary / gex: the bar's
 * last sample. Bars with no sample are null (a gap, never 0).
 */
export function optionPaneValues(series, bars, study, band = SUMMARY_REGIME_BAND, ends = null) {
  const n = bars.length, out = { a: nulls(n), b: nulls(n), regime: nulls(n), samples: 0 };
  if (!series || !Array.isArray(series.rows) || !n) return out;
  const f = name => series.fields.indexOf(name), it = f('t');
  let i = 0;
  for (const row of series.rows) {
    const us = row[it] * 1000; if (!(us >= bars[0].start)) continue;
    while (i + 1 < n && bars[i + 1].start <= us) i++;
    if (ends && (ends[i] == null || us >= ends[i])) continue;
    out.samples++;
    if (study === 'opt:volume') {
      const cv = row[f('cv')], pv = row[f('pv')];
      if (cv != null) out.a[i] = (out.a[i] ?? 0) + cv; if (pv != null) out.b[i] = (out.b[i] ?? 0) + pv;
    } else if (study === 'opt:oi') { out.a[i] = row[f('coi')]; out.b[i] = row[f('poi')]; }
    else if (study === 'opt:gex') { out.a[i] = row[f('net')]; }
    else if (study === 'opt:summary') {
      const net = row[f('net')], gross = row[f('gross')];
      const r = net != null && gross != null && gross > 0 ? net / gross : null;
      out.a[i] = r; out.regime[i] = r == null ? null : r >= band ? 'positive' : r <= -band ? 'negative' : 'neutral';
    }
  }
  return out;
}
/** Per-bar values of an `opt` part. */
export function optSeries(series, bars, f, ends) { const [pane, part] = OPT_PANE[f]; return optionPaneValues(series, bars, pane, SUMMARY_REGIME_BAND, ends)[part]; }

// ---- 8. session and calendar windows (docs/PATTERN.md#windows) -----------------------------------------------------------

export const WHEN_KINDS = { rth: 'In regular trading hours', overnight: 'In the session, outside regular hours', window: 'Inside a time window', segment: 'Inside a session segment (preset)', weekday: 'On these weekdays (trade date)', earlyClose: 'On an early-close trade date', holidayHalt: 'In a session with a holiday halt' };
export const TIME_OUTPUTS = { sinceOpen: 'Minutes since the session open', toClose: 'Minutes to the session close', sinceRthOpen: 'Minutes since the RTH open', toRthClose: 'Minutes to the RTH close', barOfSession: 'Bar number in the session (1 = first)' };
export const CAL_REASON = 'unavailable: no exchange calendar (session windows need one)';
/** Problems with a `when` part's settings. */
export function checkWhen(n) {
  const e = [], p = n.p || {};
  if (!own(WHEN_KINDS, n.w)) return ['window kind must be one of ' + Object.keys(WHEN_KINDS).join(', ')];
  if (n.w === 'window') {
    if (parseHHMM(p.from) == null || parseHHMM(p.to) == null) e.push('from and to must be HH:MM');
    else if (p.from === p.to) e.push('from and to must differ');
    if (p.zone !== undefined) { try { new Intl.DateTimeFormat('en-US', { timeZone: p.zone }).format(0); } catch { e.push('unknown time zone ' + p.zone); } }
  } else if (n.w === 'segment') {
    if (!own(SESSION_PRESETS, p.preset)) e.push('preset must be one of ' + Object.keys(SESSION_PRESETS).join(', '));
    else if (!SESSION_PRESETS[p.preset].segments.some(s => s.name === p.name)) e.push('segment must be one of ' + SESSION_PRESETS[p.preset].segments.map(s => s.name).join(', '));
  } else if (n.w === 'weekday') {
    if (!Array.isArray(p.days) || !p.days.length || p.days.some(d => !Number.isInteger(d) || d < 1 || d > 5)) e.push('days must be weekdays 1 (Monday) to 5 (Friday)');
  }
  return e;
}
/**
 * Session facts per bar start from the exchange calendar (memoised per minute and trade date): { start (session open ms),
 * date, schedule (Calendar.daySchedule), covered }. null without a calendar.
 */
export class SessionClock {
  constructor(exchange, root = null, calendar = sessionCalendar()) {
    this.exchange = exchange || 'CME'; this.root = root || null; this.cal = calendar || null;
    this.g = this.cal ? this.cal.groupFor(this.exchange, this.root) : null; this.byMinute = new Map(); this.byDate = new Map(); this.defs = new Map();
  }
  /** Trade date of the session containing ms (calendar rules). */
  dateOf(ms) { return this.at(ms)?.date ?? null; }
  at(ms) {
    if (!this.cal) return null;
    const minute = Math.floor(ms / 60000); let x = this.byMinute.get(minute);
    if (!x) {
      const gid = this.g?.id;
      const sk = sessionKey(this.exchange, this.root); // grains / YM: their own session group (docs/SESSIONS.md#groups)
      const start = gid ? this.cal.startFor(gid, sk, ms) : this.cal.sessionStart(sk, ms, plainSessionStart(sk, ms));
      const date = gid ? this.cal.dateFor(gid, sk, start) : this.cal.tradingDate(sk, start);
      x = { start, date, schedule: this.day(date) }; this.byMinute.set(minute, x);
      if (this.byMinute.size > 20000) this.byMinute.clear();
    }
    return x;
  }
  day(date) { let d = this.byDate.get(date); if (!d) this.byDate.set(date, d = this.cal.daySchedule(this.exchange, this.root, date)); return d; }
  /** Windows of a one-segment or preset definition on a trade date. */
  windows(key, raw, date) {
    let d = this.defs.get(key); if (!d) this.defs.set(key, d = { def: readDefinition(raw, this.exchange).def, dates: new Map() });
    if (!d.def) return [];
    let w = d.dates.get(date); if (!w) d.dates.set(date, w = segmentWindows(d.def, this.exchange, this.root, date, this.cal).segments);
    return w;
  }
}
/** A `when` part at a bar start (ms): true / false, or null when no calendar. */
export function whenAt(clock, n, ms) {
  const x = clock.at(ms); if (!x) return null;
  const sch = x.schedule, p = n.p || {};
  const inSession = sch.open != null && sch.close != null && ms >= sch.open && ms < sch.close && !(sch.halts || []).some(h => h.from != null && ms >= h.from && ms < h.to);
  const rth = sch.rth && ms >= sch.rth[0] && ms < sch.rth[1];
  switch (n.w) {
    case 'rth': return Boolean(inSession && rth);
    case 'overnight': return Boolean(inSession && !rth);
    case 'earlyClose': return sch.status === 'early close';
    case 'holidayHalt': return (sch.halts || []).length > 0;
    case 'weekday': { const wd = new Date(Date.parse(x.date + 'T12:00:00Z')).getUTCDay(); return p.days.includes(wd); }
    case 'window': case 'segment': {
      const raw = n.w === 'window' ? { name: 'Rule window', zone: p.zone, segments: [{ name: 'window', from: p.from, to: p.to }] } : SESSION_PRESETS[p.preset];
      const key = n.w === 'window' ? 'w|' + p.from + '|' + p.to + '|' + (p.zone || '') : 's|' + p.preset;
      const segs = clock.windows(key, raw, x.date).filter(s => n.w === 'window' || s.name === p.name);
      return segs.some(s => ms >= s.start && ms < s.end);
    }
  }
  return null;
}
/** A `time` part at a bar start (ms), in minutes; null without a calendar or outside what the schedule knows. */
export function timeAt(clock, f, ms) {
  const x = clock.at(ms); if (!x) return null;
  const sch = x.schedule, m = v => v == null ? null : (v) / 60000;
  switch (f) {
    case 'sinceOpen': return m(ms - x.start);
    case 'toClose': return sch.close == null ? null : m(sch.close - ms);
    case 'sinceRthOpen': return sch.rth ? m(ms - sch.rth[0]) : null;
    case 'toRthClose': return sch.rth ? m(sch.rth[1] - ms) : null;
  }
  return null;
}
