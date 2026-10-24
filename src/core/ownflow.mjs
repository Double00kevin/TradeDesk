// Step 11a own flow studies as chart / DOM studies: per-market incremental trackers (src/core/flowstudies.mjs,
// src/core/bookstudies.mjs) cached per market store and mapped onto a chart's bars. Registered in ownstudies.mjs
// (OWN_FLOW_STUDIES, chart types 'lib:<id>'); the DOM reads the same cached trackers. docs/STUDIES.md#own-flow-studies.
//
// `market` is the desk's market store (or any object with its fields): tape, fine / fineBase (250 ms heat columns),
// coarse / coarseBase (2 s columns, whole session), signals (Map or array), mboState, inst { exchange, tickSize, source },
// resets. Without a market (rules, offline evaluation) every output is null and `_status` says why (C2); with a market
// that lacks the data a study needs, the study throws "unavailable: needs …" so the chart shows the reason.
// Each cached tracker is advanced from where it stopped; a reset of the store, a non-append change of the tape or a new
// gap rebuilds it. The bar mapping is redone per call (cheap): a value per bar is the last evaluated sample in the bar.

import { PaceTracker, SprintTracker, InstantSeries, tapeSpeedBars, stopSpotter, cumulativeIceStop, originalView, reconcileCorrections, barAt, FLOW_STUDIES_VERSION } from './flowstudies.mjs';
import { WallTracker, ReloadTracker, LiquidityScan, LiquidityTracker } from './bookstudies.mjs';
import { heatGaps } from './regime.mjs';
import { sessionStart, sessionKey } from './session.mjs';
import { studyParams } from './studylib.mjs';
import { instantSpeed } from './tapeflow.mjs';
import { gridBands } from './instrument.mjs';
import { auctionPrintsCached } from './auctions.mjs';
import { FLAG } from './tape.mjs';

export const OWN_FLOW_VERSION = 1;
const nulls = n => new Array(n).fill(null);
const cache = new WeakMap();
/** A cached object for (market, key); rebuilt when the store was reset (snapshot, seek, rebind) or `stamp` changed. */
function cached(market, key, stamp, make) {
  let e = cache.get(market); if (!e || e.resets !== market.resets) { e = { resets: market.resets, map: new Map() }; cache.set(market, e); }
  let x = e.map.get(key); if (!x || x.stamp !== stamp) { x = { stamp, value: make() }; e.map.set(key, x); }
  return x.value;
}
const exchangeOf = m => m?.inst?.exchange || 'CME';
/** Session start (ms) of a time in µs, by the exchange's session table. */
export const sessionMsOf = market => { const ex = sessionKey(exchangeOf(market), market?.inst?.root || market?.inst?.symbol || null); return us => sessionStart(ex, us / 1000); };
/** Whether the tape carries aggressor sides (Level 1 stock / ETF data has none: flow studies are unavailable there, C2). */
export function tapeHasSides(market) {
  const t = market?.tape; if (!t || !t.length) return null;
  if (String(market.inst?.source || market.source || '').toLowerCase().includes('schwab')) return false;
  return cached(market, 'sides', t.length > 4096 ? 'big' : t.length, () => { for (let i = 0; i < t.length; i++) if (t.side[i]) return true; return false; });
}
/** Gaps (C7) as the heat columns show them: [fromMs, toMs] from the 2 s columns (no samples > 5 s, stale book ≥ 5 s). */
export function marketGaps(market) {
  const c = market?.coarse; if (!c || !c.length) return [];
  return cached(market, 'gaps', c.length + ':' + market.coarseBase, () => heatGaps(c, { images: true }).map(g => [g.from, g.to]));
}
const needTape = (market, what) => {
  if (!market) return 'no market (rules / offline evaluation)';
  const s = tapeHasSides(market);
  if (s === false) return 'unavailable: needs ' + what + ' (this market\'s tape has no aggressor sides — Level 1 data)';
  return null;
};
const needBook = market => !market ? 'no market (rules / offline evaluation)' : !market.fine || !market.fine.length ? 'unavailable: needs market depth (book heat columns) — none received for this market' : null;
const fail = msg => { throw Error(msg); };
const empty = (bars, keys, status) => ({ ...Object.fromEntries(keys.map(k => [k, nulls(bars.length)])), _status: status });

/** Values per bar from a time series (times µs ascending): the last sample with bar.start ≤ t < next bar's start. */
export function perBar(bars, times, values) {
  const n = bars.length, out = nulls(n); let j = 0;
  for (let i = 0; i < n; i++) {
    const end = i + 1 < n ? bars[i + 1].start : Infinity;
    while (j < times.length && times[j] < bars[i].start) j++;
    let last = null; while (j < times.length && times[j] < end) { if (values[j] != null) last = values[j]; j++; }
    out[i] = last;
  }
  return out;
}

// ---- auction prints (residuals-final item 5, F18.02; docs/SESSIONS.md#auction-prints) -------------------------------------

const views = new WeakMap(); // scanner → masked tape view
/**
 * A tape view without the auction prints `scanner` (src/core/auctions.mjs) identified: the same rows at the same indices,
 * each auction print flagged cancelled, which every tape reader already counts as nothing (bars, footprint, trackers). The
 * view is one object per scanner, advanced in place (its flags copy grows with the tape; a correction or a shorter tape
 * copies again), so incremental trackers keep resuming. Rows other than auction prints are unchanged.
 */
/** lowerBound on the masked view (the tape's own: first row with time ≥ t), for readers that seek by time (DOM accumulators). */
function viewLowerBound(t) { let lo = 0, hi = this.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (this.time[mid] < t) lo = mid + 1; else hi = mid; } return lo; }
export function auctionMaskedTape(tape, scanner) {
  if (!tape || !scanner) return tape;
  scanner.scan(tape);
  let v = views.get(scanner);
  if (!v || v.source !== tape) { v = { source: tape, length: 0, n: 0, corr: -1, flags: new Uint8Array(0) }; views.set(scanner, v); }
  const len = tape.length, corr = tape.originals ? tape.originals.size : 0;
  if (corr !== v.corr || len < v.n) { v.n = 0; v.corr = corr; }
  if (v.flags.length < len) { const next = new Uint8Array(Math.max(1024, Math.ceil(len * 1.5))); next.set(v.flags.subarray(0, v.n)); v.flags = next; }
  if (len > v.n) v.flags.set(tape.flags.subarray(v.n, len), v.n);
  for (const i of scanner.rows) if (i < len) v.flags[i] |= FLAG.CANCELLED;
  v.n = len; v.length = len;
  Object.assign(v, { time: tape.time, tick: tape.tick, size: tape.size, side: tape.side, originals: tape.originals, lateSource: tape.lateSource, meta: tape.meta , lowerBound: viewLowerBound });
  return v;
}
/** The tape a study with an `auctions` setting reads: the market's tape, or (exclude) its auction-masked view. */
export function studyTape(market, auctions) {
  const t = market?.tape; if (auctions !== 'exclude' || !t) return t;
  return auctionMaskedTape(t, auctionPrintsCached(t, exchangeOf(market), market?.inst?.root || null));
}
const auctionNote = (p, market) => p.auctions === 'exclude' ? ' · auction prints excluded (' + (auctionPrintsCached(market.tape, exchangeOf(market), market?.inst?.root || null)?.available ? auctionPrintsCached(market.tape, exchangeOf(market), market?.inst?.root || null).rows.size + ' found by TradeDesk\'s rule' : 'no exchange calendar: none identified') + ')' : '';
const trackerParams = p => { const q = { ...p }; delete q.auctions; return q; };

// ---- tape trackers (cached) -----------------------------------------------------------------------------------------

// `p.auctions` 'exclude' (residuals-final item 5): the trackers read the auction-masked tape; 'include' / absent: the tape, exactly as before.
export function paceOf(market, p) {
  const gaps = marketGaps(market), key = 'pace:' + JSON.stringify(p), q = trackerParams(p), tape = studyTape(market, p.auctions);
  const tr = cached(market, key, gaps.length, () => new PaceTracker({ ...q, bands: gridBands(market.inst) }, sessionMsOf(market), gaps));
  tr.update(tape);
  const r = tr.result(), ov = originalView(tape);
  if (ov) r.events = cached(market, key + ':orig', tape.length + ':' + tape.originals.size, () => reconcileCorrections(r.events, new PaceTracker({ ...q, bands: gridBands(market.inst) }, sessionMsOf(market), gaps).update(ov).result().events, (a, b) => a.d === b.d && a.level === b.level && Math.abs((a.I ?? 0) - (b.I ?? 0)) < 1e-9));
  return r;
}
export function sprintOf(market, p) {
  const gaps = marketGaps(market), key = 'sprint:' + JSON.stringify(p), q = trackerParams(p), tape = studyTape(market, p.auctions);
  const tr = cached(market, key, gaps.length, () => new SprintTracker(q, sessionMsOf(market), gaps));
  tr.update(tape);
  const r = tr.result(), ov = originalView(tape);
  if (ov) r.events = cached(market, key + ':orig', tape.length + ':' + tape.originals.size, () => reconcileCorrections(r.events, new SprintTracker(q, sessionMsOf(market), gaps).update(ov).result().events, (a, b) => a.d === b.d && a.V === b.V && a.D === b.D));
  return r;
}
export function instantOf(market, unit, auctions = 'include') {
  const tr = cached(market, 'instant:' + unit + (auctions === 'exclude' ? ':xa' : ''), 0, () => new InstantSeries(unit, sessionMsOf(market)));
  return tr.update(studyTape(market, auctions));
}
/** Gap options for the book trackers; `bands`: a variable-tick instrument's grid bands (tick-distance parameters in band ticks, hub2 item 7). */
const gapOpts = market => ({ sessionOf: sessionMsOf(market), bands: gridBands(market?.inst) });
/**
 * The per-order feed (hub2 item 1) for a market with an order book: asked for on demand (MarketStore.wantOrders; the hub covers
 * from that moment) and returned when present. Wall's MBO pull rule, Reload's "refresh" and the Scan's minimum age use it.
 */
export function ordersOf(market, need = false) {
  if (!market) return null;
  if ((need || market.mboState === 'ready') && typeof market.wantOrders === 'function') market.wantOrders();
  return market.orders || null;
}
/** Status text: where the order feed covers. */
export const orderBasis = (o, what) => o && o.through > o.from ? what + ': MBO from ' + new Date(o.from / 1000).toISOString().slice(11, 19) + ' UTC (order feed), MBP-inferred before' : what + ': MBP-inferred (no per-order feed here)';
export function wallOf(market, p) { return cached(market, 'wall:' + JSON.stringify(p), 0, () => new WallTracker(p, gapOpts(market))).update(market.fine, market.fineBase, market.tape, ordersOf(market)).result(market.tape); }
export function reloadOf(market, p) { return cached(market, 'reload:' + JSON.stringify(p), 0, () => new ReloadTracker(p, gapOpts(market), sessionMsOf(market))).update(market.fine, market.fineBase, market.tape, ordersOf(market)).result(market.tape); }
export function scanOf(market, p) { return cached(market, 'scan:' + JSON.stringify(p), 0, () => new LiquidityScan(p, gapOpts(market))).update(market.fine, market.fineBase, p.minAge > 0 ? ordersOf(market, true) : null); }
/** Liquidity Tracker on the 250 ms columns held (default, as defined) or the 2 s columns of the whole session. */
export function trackerOf(market, p) {
  const cols = p.columns === '2s' ? 'coarse' : 'fine', q = { ...p }; delete q.columns;
  return cached(market, 'tracker:' + cols + JSON.stringify(q), 0, () => new LiquidityTracker(q, gapOpts(market))).update(market[cols], market[cols + 'Base']);
}

// ---- chart studies --------------------------------------------------------------------------------------------------

const ms = t => t * 1000; // heat column ms → µs
const markAt = (bars, us, extra) => { const i = barAt(bars, us); return i < 0 ? null : { index: i, known: i, ...extra }; };
const pct = x => (x * 100).toFixed(0) + '%';

/**
 * TD Pace & Pressure on the chart: signed intensity (I × sign P) histogram, pressure, rate and baseline per bar. Marks
 * (DEFINITIONS#td-pace "Drawn"): acceleration ▲ under the bar (buying) / ▼ over it (selling); slowdown ◇ (`glyph`
 * 'diamond') and exhaustion ✕ ('cross') on the side the acceleration pushed — the glyph itself says which event it is.
 */
export function tdPaceStudy({ bars, p, market }) {
  const keys = ['I', 'P', 'r', 'b']; const why = needTape(market, 'tape with aggressor sides'); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const r = paceOf(market, p), Is = r.I.map((x, j) => x == null ? null : r.P[j] == null ? x : x * (r.P[j] < 0 ? -1 : 1));
  const out = { I: perBar(bars, r.t, Is), P: perBar(bars, r.t, r.P), r: perBar(bars, r.t, r.r), b: perBar(bars, r.t, r.b) };
  const marks = [], zones = [];
  for (const e of r.events) {
    const st = e.status ? ' · ' + e.status : '';
    const m = e.kind === 'accel' ? markAt(bars, e.t, { tick: e.extreme ?? e.level, kind: e.d > 0 ? 'low' : 'high', confirmed: e.status !== 'withdrawn (correction)', label: (e.d > 0 ? '▲' : '▼') + ' pace ' + e.I.toFixed(1) + '× (b ' + e.b.toFixed(1) + '/s, P ' + e.P.toFixed(2) + ')' + st })
      : markAt(bars, e.t, { tick: null, kind: e.d > 0 ? 'high' : 'low', glyph: e.kind === 'slowdown' ? 'diamond' : 'cross', confirmed: true, label: (e.kind === 'slowdown' ? '◇ slowdown ' : '✕ exhaustion ') + e.I.toFixed(2) + '×' + st });
    if (m) { if (m.tick == null) { const b = bars[m.index]; m.tick = e.d > 0 ? b.high : b.low; } marks.push(m); }
  }
  for (const l of r.levels) {
    const from = barAt(bars, l.t); if (from < 0) continue;
    const to = l.end == null ? null : Math.max(from, barAt(bars, l.end));
    zones.push({ from, to, top: l.tick, bottom: l.tick, kind: l.d > 0 ? 'bull' : 'bear', filled: l.end != null, known: from, label: (l.absorption ? 'absorption ' : 'pressure ') + (l.d > 0 ? 'buy' : 'sell') + (l.end ? ' · ' + l.reason : '') });
  }
  return { ...out, _marks: marks, _zones: zones, _status: 'TD Pace v' + FLOW_STUDIES_VERSION + ' · tape (aggressor sides as supplied) · baseline ' + (r.warming ? 'warming up' : 'ready') + auctionNote(p, market) };
}
/** Volume/Delta Sprint: 10 s volume and delta per bar (last sample), markers at sprints. */
export function tdSprintStudy({ bars, p, market }) {
  const keys = ['V', 'D', 'medV', 'medD']; const why = needTape(market, 'tape with aggressor sides'); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const r = sprintOf(market, p), marks = [];
  for (const e of r.events) { const m = markAt(bars, e.t, { tick: null, kind: e.kind === 'volume' ? 'low' : e.d > 0 ? 'low' : 'high', confirmed: e.status !== 'withdrawn (correction)', label: (e.kind === 'volume' ? '⚡ vol ' + e.V + ' (med ' + e.med + ')' : '⚡ Δ ' + (e.D > 0 ? '+' : '') + e.D + ' (med |Δ| ' + e.med + ')') + (e.status ? ' · ' + e.status : '') }); if (m) { const b = bars[m.index]; m.tick = m.kind === 'high' ? b.high : b.low; marks.push(m); } }
  return { V: perBar(bars, r.t, r.V), D: perBar(bars, r.t, r.D), medV: perBar(bars, r.t, r.medV), medD: perBar(bars, r.t, r.medD), _marks: marks, _status: 'Sprint v' + FLOW_STUDIES_VERSION + auctionNote(p, market) };
}
/** Speed of Tape (TradeDesk definition): units ÷ bar seconds. */
export function tdSpeedStudy({ bars, p, market, spec }) {
  const why = needTape(market, 'the tape'); if (why && why.startsWith('no market')) return empty(bars, ['speed'], why);
  if (why) fail(why);
  const periodUs = spec && spec.kind === 'time' ? spec.seconds * 1e6 : null;
  return { speed: tapeSpeedBars(bars, studyTape(market, p.auctions), p.unit, periodUs, instantOf(market, p.unit, p.auctions).idx), _status: 'units per second of the bar' + (periodUs ? ' (time bars: the period)' : ' (bar start to the next bar\'s start; forming bar: to its last print)') + auctionNote(p, market) };
}
/** Speed of Tape (Instant): the 250 ms samples per bar — value at the bar's last sample, its p95, the bar's peak and burst. */
export function tdSpeedInstantStudy({ bars, p, market }) {
  const keys = ['instant', 'p95', 'peak']; const why = needTape(market, 'the tape'); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const s = instantOf(market, p.unit, p.auctions), peak = nulls(bars.length), hot = new Array(bars.length).fill(false);
  for (let j = 0, i = -1; j < s.s.length; j++) { if (i + 1 < bars.length && s.s[j] >= bars[i + 1].start) i = barAt(bars, s.s[j]); if (i < 0) continue; peak[i] = Math.max(peak[i] ?? 0, s.v[j]); if (s.burst[j]) hot[i] = true; }
  const instant = perBar(bars, s.s, s.v), p95 = perBar(bars, s.s, s.p95);
  const paneMarks = []; hot.forEach((h, i) => { if (h) paneMarks.push({ index: i, known: i, value: peak[i], kind: 'bull', label: '' }); });
  return { instant, p95, peak, _paneMarks: paneMarks, _status: 'burst = a sample ≥ the trailing 30-min p95 (warming up below 10 min)' + auctionNote(p, market) };
}
/** Stop Spotter: qualified sweeps through a stop pool, with outcome; per-bar signed size of qualified runs. */
export function tdStopStudy({ bars, p, market, sessionOf }) {
  const keys = ['runs', 'p95']; const why = needTape(market, 'tape with aggressor sides and the hub\'s sweeps'); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const sig = market.signals instanceof Map ? [...market.signals.values()] : market.signals || [];
  const ev = stopSpotter(sig, market.tape, bars, sessionOf ? (us => sessionOf(us)) : sessionMsOf(market), exchangeOf(market), { ...p, bands: gridBands(market.inst) });
  const runs = nulls(bars.length), p95 = nulls(bars.length), marks = [];
  for (const e of ev) {
    const i = barAt(bars, e.t); if (i < 0) continue;
    p95[i] = e.p95;
    if (!e.qualifies && !p.showAll) continue;
    if (e.qualifies) runs[i] = (runs[i] ?? 0) + e.side * e.size;
    const k = barAt(bars, e.at);
    marks.push({ index: i, known: Math.max(i, k), tick: e.tick, kind: e.side > 0 ? 'low' : 'high', confirmed: e.qualifies, label: (e.side > 0 ? '↑' : '↓') + ' probable stop run · ' + e.pool + ' · ' + e.size + (e.p95 != null ? ' ≥ p95 ' + e.p95 : ' (warming up)') + (e.outcome ? ' · ' + e.outcome : '') + (e.status ? ' · ' + e.status : e.qualifies ? '' : ' (below p95)') });
  }
  return { runs, p95, _marks: marks, _status: 'inferred from sweeps through stop pools — never a claim of stop-order origin' };
}
/** E19 cumulative iceberg / stop series per bar with correction rebooking. */
export function tdIceStopStudy({ bars, p, market, segmentOf, sessionOf }) {
  const keys = ['iceCum', 'stopCum', 'iceInc', 'stopInc'];
  if (!market) return empty(bars, keys, 'no market (rules / offline evaluation)');
  const sig = market.signals instanceof Map ? [...market.signals.values()] : market.signals || [];
  const r = cumulativeIceStop(sig, bars, { segmentOf: segmentOf || sessionOf || (() => 0), reset: p.reset, anchorUs: p.anchorUs ?? null, mboAvailable: market.mboState === 'ready' });
  const paneMarks = []; r.revised.forEach((x, i) => { if (x) paneMarks.push({ index: i, known: i, value: r.stopCum[i] ?? r.iceCum[i] ?? 0, kind: 'bear', label: 'revised (correction)' }); });
  return { iceCum: r.iceCum, stopCum: r.stopCum, iceInc: p.increments ? r.iceInc : nulls(bars.length), stopInc: p.increments ? r.stopInc : nulls(bars.length), _paneMarks: paneMarks, _status: r.iceberg + ' · ' + r.stop };
}
/** TD Wall: bands from confirmation to the end (candidates provisional), thresholds and active wall count per bar. */
export function tdWallStudy({ bars, p, market }) {
  const keys = ['bidThr', 'askThr', 'active']; const why = needBook(market); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const r = wallOf(market, p), zones = [], active = nulls(bars.length);
  for (const w of r.walls) {
    const from = barAt(bars, ms(w.conf ?? w.first)); if (from < 0) continue;
    const to = w.endAt == null ? null : Math.max(from, barAt(bars, ms(w.endAt)));
    // weight: peak ÷ threshold — the chart draws the band's thickness by it (DEFINITIONS E10 "thickness by peak size").
    zones.push({ from, to, top: w.tick, bottom: w.tick, kind: w.side ? 'bear' : 'bull', filled: w.state === 'candidate' || w.end != null, known: from, weight: w.thr > 0 ? w.peak / w.thr : null,
      label: (w.state === 'candidate' ? 'wall candidate ' : (w.side ? 'ask' : 'bid') + ' wall ') + w.peak + ' · absorbed ' + (w.absorbed == null ? '—' : pct(w.absorbed)) + (w.unknown ? ' (?' + w.unknown + ')' : '') + (w.end ? ' · ' + w.end + (w.end === 'pulled' && w.pullBasis ? ' (' + w.pullBasis + ')' : '') : '') + (w.revised ? ' · revised (correction)' : '') + ' · thr ' + w.thr });
    if (w.conf != null) for (let i = from; i <= (to ?? bars.length - 1); i++) active[i] = (active[i] ?? 0) + 1;
  }
  const bidThr = nulls(bars.length), askThr = nulls(bars.length); if (bars.length) { bidThr[bars.length - 1] = r.thr[0]; askThr[bars.length - 1] = r.thr[1]; }
  return { bidThr, askThr, active, _zones: zones, _status: orderBasis(market.orders, 'pull rule') + ' · walls from displayed sizes · 250 ms columns held' };
}
/** TD Reload: bands, and per bar the reloads and pulled contracts. */
export function tdReloadStudy({ bars, p, market }) {
  const keys = ['reloads', 'pulled', 'threshold']; const why = needBook(market); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const q = { ...p, threshold: p.threshold > 0 ? p.threshold : 'auto' }, r = reloadOf(market, q), reloads = nulls(bars.length), pulled = nulls(bars.length), zones = [];
  for (const x of r.reloads) { const i = barAt(bars, ms(x.t)); if (i >= 0) reloads[i] = (reloads[i] ?? 0) + 1; }
  for (const x of r.removals) { const i = barAt(bars, ms(x.t)); if (i >= 0) pulled[i] = (pulled[i] ?? 0) + x.pulled; }
  for (const b of r.bands) {
    const from = barAt(bars, ms(b.from)); if (from < 0) continue;
    zones.push({ from, to: b.endAt == null ? null : Math.max(from, barAt(bars, ms(b.endAt))), top: b.tick, bottom: b.tick, kind: b.side ? 'bear' : 'bull', filled: b.end != null, known: from, label: 'reload ×' + b.reloads + (b.refresh ? ' (refresh ' + b.refresh + ')' : '') + ' · pulled ' + b.pulled + ' / consumed ' + b.consumed + (b.end ? ' · ' + b.end : '') + (b.revised ? ' · revised (correction)' : '') });
  }
  const threshold = nulls(bars.length); if (bars.length) threshold[bars.length - 1] = r.threshold;
  return { reloads, pulled, threshold, _zones: zones, _status: orderBasis(market.orders, 'refresh (same-id re-adds)') + ' · pulled = removed − traded at the level in that second · threshold ' + (r.warming ? 'warming up' : r.threshold) };
}
/** TD Liquidity Scan: smoothed bid / ask (or % of reference) and the smoothed difference per bar. */
export function tdScanStudy({ bars, p, market }) {
  const keys = ['B', 'A', 'diff', 'ratio']; const why = needBook(market); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const s = scanOf(market, p), t = s.t.map(ms), pctMode = p.show === 'percent';
  return { B: perBar(bars, t, pctMode ? s.pB : s.sB), A: perBar(bars, t, pctMode ? s.pA : s.sA), diff: perBar(bars, t, s.sD), ratio: perBar(bars, t, s.ratio), _status: (p.minAge > 0 ? 'orders resting ≥ ' + p.minAge + ' s (order feed; unknown where it does not cover) · ' : 'MBP (displayed sizes); ') + (p.reference === 'last' ? '% of the previous sample' : '% of the peak since the last reset') };
}
/** TD Liquidity Tracker: depth ratio d per bar; thin / thick events. */
export function tdTrackerStudy({ bars, p, market }) {
  const keys = ['d', 'depth']; const why = needBook(market); if (why) return why.startsWith('no market') ? empty(bars, keys, why) : fail(why);
  const s = trackerOf(market, p), t = s.t.map(ms), d = perBar(bars, t, s.d);
  const paneMarks = s.events.map(e => { const i = barAt(bars, ms(e.t)); return i < 0 ? null : { index: i, known: i, value: e.d, kind: e.kind === 'thin' ? 'bear' : 'bull', label: e.kind }; }).filter(Boolean);
  return { d, depth: perBar(bars, t, s.depth), _paneMarks: paneMarks, _status: 'depth within ±' + p.near + ' ticks of mid ÷ trailing ' + p.trailing + '-min median (' + (p.columns === '2s' ? '2 s columns, whole session' : '250 ms columns held') + ')' };
}


// ---- DOM summary ----------------------------------------------------------------------------------------------------

/**
 * What the DOM shows of the 11a studies at data clock `nowUs`, from the same cached trackers as a chart with default
 * settings: per price row the active TD Wall (W confirmed, w candidate), TD Reload band (reload count) and TD Pace level
 * (P pressure, A absorption); and the header line: Liquidity Tracker d, Liquidity Scan smoothed bid / ask, instant tape
 * speed with its p95 and burst, and a Sprint within the last `flashSec` seconds. Each part is null with a reason in
 * `notes` when its data is missing (C2).
 */
export function domFlow(market, nowUs, { flashSec = 3 } = {}) {
  const rows = new Map(), notes = [], row = k => { let r = rows.get(k); if (!r) rows.set(k, r = { wall: null, wallSide: null, reload: null, pace: null }); return r; };
  /** @type {{ rows: Map<number, { wall: string | null, wallSide: number | null, reload: number | null, pace: string | null }>, tracker: any, scan: any, speed: any, sprint: any, notes: string[] }} */
  const out = { rows, tracker: null, scan: null, speed: null, sprint: null, notes };
  if (!market || !market.tape) return out;
  const sides = tapeHasSides(market) !== false, book = !!(market.fine && market.fine.length);
  if (book) {
    for (const w of wallOf(market, studyParams('tdwall')).walls) if (w.end == null) { const r = row(w.tick); r.wall = w.state === 'confirmed' ? 'W' : r.wall || 'w'; r.wallSide = w.side; }
    const rp = studyParams('tdreload'); for (const b of reloadOf(market, { ...rp, threshold: rp.threshold > 0 ? rp.threshold : 'auto' }).bands) if (b.end == null) row(b.tick).reload = b.reloads;
    const tr = trackerOf(market, studyParams('tdtracker')), i = tr.t.length - 1;
    out.tracker = i < 0 ? null : { d: tr.d[i], depth: tr.depth[i], event: tr.events.length ? tr.events[tr.events.length - 1] : null };
    const sc = scanOf(market, studyParams('tdscan')), j = sc.t.length - 1;
    out.scan = j < 0 ? null : { B: sc.sB[j], A: sc.sA[j], ratio: sc.ratio[j] };
  } else notes.push('Wall, Reload, Liquidity Scan and Tracker: unavailable — needs market depth');
  if (sides && market.tape.length) {
    for (const l of paceOf(market, studyParams('tdpace')).levels) if (l.end == null) row(l.tick).pace = l.absorption ? 'A' : 'P';
    const ev = sprintOf(market, studyParams('tdsprint')).events, e = ev[ev.length - 1];
    if (e && nowUs - e.t <= flashSec * 1e6 && e.status !== 'withdrawn (correction)') out.sprint = e;
    const s = instantSpeed(instantOf(market, 'prints').idx, 'prints', nowUs, { sessionStartUs: sessionMsOf(market)(nowUs) * 1000 });
    out.speed = s;
  } else notes.push('Pace, Sprint and speed: unavailable — needs tape with aggressor sides');
  return out;
}
