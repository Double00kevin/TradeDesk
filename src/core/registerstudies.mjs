// Register studies whose controls remained (batch feat/residuals-platform2): TradeDesk's own definitions in
// docs/DEFINITIONS.md#residuals-platform2 — Important Levels, Absolute Levels, Delta % Highlight, Ratio Highlight, Bar POC,
// Delta Bar / CVD variants, Imbalance Tracker, Unfinished Auction, Market Statistics, On Candle Stats, Overlay Chart,
// Annotations Overlay, Text on Chart and E05 Profile Values. No vendor formula or equivalence is claimed.
//
// Same shape and conventions as the own studies (src/core/ownstudies.mjs): pure functions of the bars (prices in ticks), the
// value at bar i uses bars ≤ i only, unknown is null (never 0), the newest bar given is forming (its marks are provisional).
// studyDef / computeStudy and the chart's 'lib:<id>' study types resolve these ids (src/core/studylib.mjs). Each entry
// declares `units` per output ('level' outputs are drawn on the price scale; counts / ratios are not). `_zones` / `_marks`
// are drawn by the chart's library-study drawing (lines / boxes / labelled marks), nothing study-specific in chart.ts.

import { imbalances } from './orderflow.mjs';
import { rthWindow, tradingDate } from './session.mjs';
import { parseAnchor } from './vwap.mjs';

export const REGISTER_STUDIES_VERSION = 1; // DEFINITIONS #residuals-platform2; a change to a calculation bumps it

const nulls = n => new Array(n).fill(null);
const P = (min, max, def, int = false) => [min, max, def, int ? 'int' : undefined];
const O = (options, def) => ({ options, default: def });
/** A free-text setting; `check` returns an error message or null. */
const T = (def, check) => ({ text: 'free', default: def, check });
const traded = b => b.trades !== 0 && b.volume > 0;
const hasRows = b => b.fp instanceof Map && b.fp.size > 0 && !b.fpMissing;
const sided = b => !b.noAggressor && typeof b.buy === 'number' && typeof b.sell === 'number';
const toTick = (price, tickSize) => Math.round(price / (tickSize || 1));
/** Decimals of the tick size (0.25 → 2, 1 → 0), for labels. */
const decimalsOf = tickSize => { const s = String(tickSize || 1); return s.includes('e-') ? Number(s.split('e-')[1]) : (s.split('.')[1] || '').length; };
const priceText = (tick, tickSize) => (tick * (tickSize || 1)).toFixed(decimalsOf(tickSize));
const weekKey = (exchange, startUs) => { const [y, m, d] = tradingDate(exchange || 'CME', startUs / 1000).split('-').map(Number); return Math.floor((Date.UTC(y, m - 1, d) / 864e5 - 4) / 7); };

// ---- shared profile rules (DEFINITIONS R1–R5) -------------------------------------------------------------------------

/** Add a bar's price rows to a profile (tick → volume, every side); false when the bar has none (R1: left out, counted). */
function addRows(profile, b) { if (!hasRows(b)) return false; for (const [t, r] of b.fp) profile.set(t, (profile.get(t) || 0) + r[0] + r[1] + (r[2] || 0)); return true; }
/**
 * Values of one profile (tick → volume): POC by the tie rule (R3), value area (R2), nodes (R4), high / low / mid.
 * Null when the profile is empty. Rows are every tick from the profile's low to its high (absent ticks hold 0).
 * @param {Map<number, number>} profile
 * @param {{ va?: number, tie?: 'low' | 'high' | 'center', smooth?: number, minPct?: number }} [o]
 */
export function profileValues(profile, o = {}) {
  let low = Infinity, high = -Infinity, total = 0;
  for (const [t, v] of profile) if (v > 0) { if (t < low) low = t; if (t > high) high = t; total += v; }
  if (!(total > 0)) return null;
  const n = high - low + 1, v = new Array(n).fill(0); for (const [t, x] of profile) if (t >= low && t <= high) v[t - low] += x;
  const mid = (low + high) / 2, max = Math.max(...v), tie = o.tie || 'low';
  let poc = -1;
  for (let k = 0; k < n; k++) {
    if (v[k] !== max) continue;
    if (poc < 0) { poc = k; continue; }
    if (tie === 'high') poc = k;
    else if (tie === 'center' && Math.abs(low + k - mid) < Math.abs(low + poc - mid)) poc = k;
  }
  // R2 value area: grow from the POC by the larger of the next two rows above / below (tie: above).
  const target = (o.va ?? 70) / 100 * total; let lo = poc, hi = poc, inside = v[poc];
  while (inside < target && (lo > 0 || hi < n - 1)) {
    const up = [hi + 1, hi + 2].filter(k => k < n), dn = [lo - 1, lo - 2].filter(k => k >= 0);
    const su = up.reduce((s, k) => s + v[k], 0), sd = dn.reduce((s, k) => s + v[k], 0);
    if (up.length && (!dn.length || su >= sd)) { hi = up[up.length - 1]; inside += su; } else { lo = dn[dn.length - 1]; inside += sd; }
  }
  // R4 nodes on smoothed rows.
  const s = Math.max(0, Math.floor(o.smooth || 0)), sm = v.map((_, k) => { let sum = 0, c = 0; for (let j = k - s; j <= k + s; j++) if (j >= 0 && j < n) { sum += v[j]; c++; } return sum / c; });
  const peak = k => (k === 0 || sm[k] > sm[k - 1]) && (k === n - 1 || sm[k] > sm[k + 1]) && n > 1;
  let hvn = -1;
  for (let k = 0; k < n; k++) {
    if (k === poc || !peak(k) || sm[k] < (o.minPct ?? 10) / 100 * sm[poc]) continue;
    if (hvn < 0 || sm[k] > sm[hvn] || (sm[k] === sm[hvn] && Math.abs(k - poc) < Math.abs(hvn - poc))) hvn = k;
  }
  let lvn = -1;
  if (hvn >= 0) for (let k = Math.min(poc, hvn) + 1; k < Math.max(poc, hvn); k++) if (lvn < 0 || sm[k] < sm[lvn] || (sm[k] === sm[lvn] && Math.abs(k - poc) < Math.abs(lvn - poc))) lvn = k;
  return { poc: low + poc, vah: low + hi, val: low + lo, inside, total, hvn: hvn >= 0 ? low + hvn : null, lvn: lvn >= 0 ? low + lvn : null, high, low, mid };
}

/** Group bars into consecutive sessions by key: [{ key, from, to }] (bar index ranges, inclusive). */
function sessionsOf(bars, keyOf) {
  const out = []; let cur = null;
  bars.forEach((b, i) => { const k = keyOf(b.start); if (!cur || k !== cur.key) out.push(cur = { key: k, from: i, to: i }); else cur.to = i; });
  return out;
}

/** "price [label]" entries separated by ";" (or new lines): [{ price, label }] or an error. */
export function parseLevelList(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/[;\n]/)) {
    const x = raw.trim(); if (!x) continue;
    const m = /^(-?\d+(?:\.\d+)?)(?:\s+(.{1,60}))?$/.exec(x);
    if (!m) return { levels: [], error: '"' + x + '" is not "price [label]"' };
    out.push({ price: Number(m[1]), label: (m[2] || '').trim() });
  }
  if (out.length > 50) return { levels: [], error: 'at most 50 levels' };
  return { levels: out, error: null };
}
/** "YYYY-MM-DD HH:MM | price | text" entries separated by ";": [{ us, price, text }] or an error (exchange time). */
export function parseNotes(text, exchange = 'CME') {
  const out = [];
  for (const raw of String(text ?? '').split(/[;\n]/)) {
    const x = raw.trim(); if (!x) continue;
    const parts = x.split('|').map(s => s.trim());
    if (parts.length !== 3) return { notes: [], error: '"' + x + '" is not "YYYY-MM-DD HH:MM | price | text"' };
    const a = parseAnchor(parts[0], exchange || 'CME');
    if (a.error || a.us == null) return { notes: [], error: a.error || 'no time in "' + x + '"' };
    if (!/^-?\d+(?:\.\d+)?$/.test(parts[1])) return { notes: [], error: '"' + parts[1] + '" is not a price' };
    out.push({ us: a.us, price: Number(parts[1]), text: parts[2].slice(0, 80) });
  }
  if (out.length > 100) return { notes: [], error: 'at most 100 notes' };
  return { notes: out, error: null };
}
const checkLevels = v => parseLevelList(v).error;
const checkNotes = v => parseNotes(v, 'CME').error; // time format only (the exchange zone does not change validity)
const checkPlain = v => v.length > 80 ? 'at most 80 characters' : null;

// ---- Important Levels -------------------------------------------------------------------------------------------------

/** Important Levels (DEFINITIONS #important-levels). */
export function importantLevels(bars, p, sessionOf, tickSize, exchange) {
  const n = bars.length, keys = ['pdh', 'pdl', 'pdc', 'ppoc', 'pvah', 'pval', 'open', 'high', 'low', 'onh', 'onl'];
  const out = Object.fromEntries(keys.map(k => [k, nulls(n)]));
  let prior = null; // { high, low, close, profile }
  for (const s of sessionsOf(bars, sessionOf)) {
    const rthOpen = (() => { const b = bars[s.from]; try { return rthWindow(exchange || 'CME', b.start / 1000)[0] * 1000; } catch { return Infinity; } })();
    let open = null, hi = null, lo = null, close = null, onh = null, onl = null; const profile = new Map();
    // Touch bars (R5) of the prior and overnight levels inside this session, found causally as the bars arrive.
    const touched = {};
    const pv = prior?.profile.size ? profileValues(prior.profile, { va: p.vaPercent }) : null;
    const priorLv = prior ? { pdh: prior.high, pdl: prior.low, pdc: prior.close, ppoc: pv?.poc ?? null, pvah: pv?.vah ?? null, pval: pv?.val ?? null } : {};
    for (let i = s.from; i <= s.to; i++) {
      const b = bars[i];
      if (traded(b)) {
        if (open === null) open = b.open; hi = hi === null ? b.high : Math.max(hi, b.high); lo = lo === null ? b.low : Math.min(lo, b.low); close = b.close; addRows(profile, b);
        if (b.start < rthOpen) { onh = onh === null ? b.high : Math.max(onh, b.high); onl = onl === null ? b.low : Math.min(onl, b.low); }
      }
      const hide = (k, value, from = s.from) => {
        if (value == null) return null;
        if (!p.touched) return value;
        if (touched[k] === undefined && i >= from && traded(b) && b.low <= value && value <= b.high) touched[k] = i;
        return touched[k] !== undefined && i > touched[k] ? null : value;
      };
      if (p.prior && prior) for (const k of ['pdh', 'pdl', 'pdc']) out[k][i] = hide(k, priorLv[k]);
      if (p.profile && prior) for (const k of ['ppoc', 'pvah', 'pval']) out[k][i] = hide(k, priorLv[k]);
      if (p.open) out.open[i] = open;
      if (p.current) { out.high[i] = hi; out.low[i] = lo; }
      // Overnight levels: developing before the RTH open; after it they are fixed (and can then be touched).
      if (p.overnight && onh !== null) { const after = b.start >= rthOpen; out.onh[i] = after ? hide('onh', onh, i) : onh; out.onl[i] = after ? hide('onl', onl, i) : onl; }
    }
    if (close !== null) prior = { high: hi, low: lo, close, profile };
  }
  const { levels } = parseLevelList(p.custom);
  if (levels.length && n) out._zones = levels.map(l => { const t = toTick(l.price, tickSize); return { from: 0, to: null, top: t, bottom: t, kind: 'bull', filled: false, known: 0, label: (l.label ? l.label + ' ' : '') + priceText(t, tickSize) }; });
  return out;
}

// ---- Absolute Levels --------------------------------------------------------------------------------------------------

/** Absolute Levels (DEFINITIONS #absolute-levels). */
export function absoluteLevels(bars, p, tickSize) {
  const n = bars.length, out = { below: nulls(n), above: nulls(n), loadedHigh: nulls(n), loadedLow: nulls(n) };
  const G = p.step > 0 ? Math.max(1, toTick(p.step, tickSize)) : 100;
  let hi = null, lo = null, last = null;
  bars.forEach((b, i) => {
    if (!traded(b)) return;
    last = b.close; const below = Math.floor(b.close / G) * G;
    out.below[i] = below; out.above[i] = below + G;
    hi = hi === null ? b.high : Math.max(hi, b.high); lo = lo === null ? b.low : Math.min(lo, b.low);
    if (p.extremes) { out.loadedHigh[i] = hi; out.loadedLow[i] = lo; }
  });
  const zones = [];
  if (last !== null) {
    const below = Math.floor(last / G) * G, M = Math.max(1, p.major | 0), N = Math.max(1, p.count | 0);
    const grid = []; for (let k = N - 1; k >= 0; k--) grid.push(below - k * G); for (let k = 0; k < N; k++) grid.push(below + G + k * G);
    for (const t of grid) { const idx = Math.round(t / G), major = idx % M === 0; zones.push({ from: 0, to: null, top: t, bottom: t, kind: t > last ? 'bear' : 'bull', filled: !major, known: 0, label: priceText(t, tickSize) + (major ? ' (major)' : ''), major }); }
  }
  for (const l of parseLevelList(p.custom).levels) { const t = toTick(l.price, tickSize); zones.push({ from: 0, to: null, top: t, bottom: t, kind: 'bull', filled: false, known: 0, label: (l.label ? l.label + ' ' : '') + priceText(t, tickSize) }); }
  if (n) out._zones = zones;
  return out;
}

// ---- Delta % Highlight ------------------------------------------------------------------------------------------------

/** Delta % Highlight (DEFINITIONS #delta-pct-highlight). */
export function deltaPctHighlight(bars, p) {
  const n = bars.length, pct = nulls(n), marks = [];
  bars.forEach((b, i) => {
    if (!traded(b) || !sided(b)) return;
    const x = (b.buy - b.sell) / b.volume * 100; pct[i] = x;
    if (Math.abs(x) < p.threshold || b.volume < p.minVolume || x === 0) return;
    if ((p.side === 'buy' && x < 0) || (p.side === 'sell' && x > 0)) return;
    marks.push({ index: i, tick: x > 0 ? b.low : b.high, kind: x > 0 ? 'low' : 'high', confirmed: i < n - 1, known: i, label: p.labels ? (x > 0 ? '+' : '') + Math.round(x) + '%' : '' });
  });
  return { pct, _marks: marks };
}

// ---- Ratio Highlight --------------------------------------------------------------------------------------------------

/** Ratio Highlight (DEFINITIONS #ratio-highlight). */
export function ratioHighlight(bars, p) {
  const n = bars.length, top = nulls(n), bottom = nulls(n), marks = [];
  const ratio = (a, d) => d >= Math.max(p.minVolume, 1e-12) ? a / d : null;
  const mark = (i, kind, tick, r) => {
    const what = p.thin > 0 && r <= p.thin ? 'thin' : p.heavy > 0 && r >= p.heavy ? 'heavy' : null;
    if (what) marks.push({ index: i, tick, kind, confirmed: i < n - 1, known: i, label: what + ' ' + r.toFixed(2) });
  };
  bars.forEach((b, i) => {
    if (!traded(b) || !sided(b) || !hasRows(b)) return;
    const t = ratio(b.fp.get(b.high)?.[1] ?? 0, b.fp.get(b.high - 1)?.[1] ?? 0), u = ratio(b.fp.get(b.low)?.[0] ?? 0, b.fp.get(b.low + 1)?.[0] ?? 0);
    top[i] = t; bottom[i] = u;
    if (t !== null) mark(i, 'high', b.high, t);
    if (u !== null) mark(i, 'low', b.low, u);
  });
  return { top, bottom, _marks: marks };
}

// ---- Bar POC ----------------------------------------------------------------------------------------------------------

/** One bar's POC by basis and tie rule (DEFINITIONS #bar-poc); null without price rows. */
export function barPoc(b, basis = 'volume', tie = 'low') {
  if (!hasRows(b)) return null;
  const score = r => basis === 'bid' ? r[0] : basis === 'ask' ? r[1] : basis === 'delta' ? Math.abs(r[1] - r[0]) : r[0] + r[1] + (r[2] || 0);
  let best = null, bestScore = -Infinity;
  for (const t of [...b.fp.keys()].sort((x, y) => x - y)) {
    const sc = score(b.fp.get(t));
    if (sc > bestScore) { best = t; bestScore = sc; continue; }
    if (sc === bestScore && (tie === 'high' || (tie === 'close' && Math.abs(t - b.close) < Math.abs(best - b.close)))) best = t;
  }
  return bestScore > 0 ? best : null;
}
export function barPocs(bars, p) {
  const n = bars.length, poc = nulls(n), marks = [], zones = [];
  bars.forEach((b, i) => {
    if (!traded(b)) return;
    const t = barPoc(b, p.basis, p.tie); poc[i] = t; if (t === null) return;
    if (p.marks) { const r = b.fp.get(t); marks.push({ index: i, tick: t, kind: r[1] >= r[0] ? 'low' : 'high', confirmed: i < n - 1, known: i, label: '' }); }
    if (p.naked) {
      let to = null; for (let j = i + 1; j < n; j++) if (traded(bars[j]) && bars[j].low <= t && t <= bars[j].high) { to = j; break; }
      zones.push({ from: i, to, top: t, bottom: t, kind: 'bull', filled: to !== null, known: i, label: '' });
    }
  });
  const out = { poc, _marks: marks };
  if (p.naked) out._zones = zones.slice(-p.keep);
  return out;
}

// ---- Delta Bar / CVD variants -----------------------------------------------------------------------------------------

/** Delta Bar / CVD variants (DEFINITIONS #delta-cvd-variants). */
export function deltaVariants(bars, p, sessionOf, segmentOf, exchange) {
  const n = bars.length, close = nulls(n), high = nulls(n), low = nulls(n);
  const keyOf = p.reset === 'session' ? sessionOf : p.reset === 'none' ? () => 0 : p.reset === 'week' ? us => weekKey(exchange, us) : (segmentOf || sessionOf);
  let total = 0, key, unknown = false;
  bars.forEach((b, i) => {
    const mx = Number.isFinite(b.deltaMax) ? b.deltaMax : null, mn = Number.isFinite(b.deltaMin) ? b.deltaMin : null;
    if (p.mode === 'delta') { if (!sided(b)) return; close[i] = b.buy - b.sell; high[i] = mx ?? close[i]; low[i] = mn ?? close[i]; return; }
    const k = keyOf(b.start); if (i === 0 || k !== key) { key = k; total = 0; unknown = false; }
    if (!sided(b)) unknown = true;
    if (unknown) return;
    const open = total; total += b.buy - b.sell;
    close[i] = total; high[i] = open + Math.max(0, mx ?? 0); low[i] = open + Math.min(0, mn ?? 0);
  });
  const none = nulls(n);
  return { hist: p.style === 'histogram' ? close : none, line: p.style === 'histogram' ? none : close, high: p.style === 'band' ? high : none, low: p.style === 'band' ? low : none, _close: close, _high: high, _low: low };
}

// ---- trackers: Imbalance Tracker, Unfinished Auction ------------------------------------------------------------------

/** End of a tracked level / zone: reset (next session), revisited / repaired, or expired; null while open. */
function trackEnd(bars, from, p, segmentOf, hit) {
  const seg = p.endAtReset ? segmentOf(bars[from].start) : null;
  for (let j = from + 1; j < bars.length; j++) {
    if (p.endAtReset && segmentOf(bars[j].start) !== seg) return { to: j, why: 'reset' };
    if (traded(bars[j]) && hit(bars[j])) return { to: j, why: 'hit' };
    if (p.expire > 0 && j - from >= p.expire) return { to: j, why: 'expired' };
  }
  return { to: null, why: null };
}
/** Open items at each bar (made at ≤ i, not ended at ≤ i). */
function openCounts(n, items, filter = () => true) { const c = new Array(n).fill(0); for (const z of items) if (filter(z)) for (let i = z.from; i < (z.to ?? n); i++) c[i]++; return c; }

/** Imbalance Tracker (DEFINITIONS #imbalance-tracker). */
export function imbalanceTracker(bars, p, segmentOf) {
  const n = bars.length, zones = [];
  bars.forEach((b, i) => {
    if (!traded(b) || !hasRows(b)) return;
    const imb = imbalances(b.fp, p.ratio, p.minVolume, 1, p.stack, { compare: p.compare, zero: p.zero });
    if (p.side !== 'sell') for (const [lo, hi] of imb.stackedBuy) zones.push({ from: i, lo, hi, side: 1 });
    if (p.side !== 'buy') for (const [lo, hi] of imb.stackedSell) zones.push({ from: i, lo, hi, side: -1 });
  });
  for (const z of zones) Object.assign(z, trackEnd(bars, z.from, p, segmentOf, x => x.low <= z.hi && x.high >= z.lo));
  const open = openCounts(n, zones);
  const drawn = zones.filter(z => p.showFilled || z.to === null).slice(-p.keep).map(z => ({ from: z.from, to: z.to, top: z.hi, bottom: z.lo, kind: z.side > 0 ? 'bull' : 'bear', filled: z.to !== null, known: z.from,
    label: (z.side > 0 ? 'buy' : 'sell') + ' imb ' + (z.hi - z.lo + 1) + ' rows' + (z.why === 'expired' ? ' (expired)' : z.why === 'reset' ? ' (session end)' : z.why === 'hit' ? ' (revisited)' : '') }));
  return { open, _zones: drawn, _items: zones };
}

/** Unfinished Auction (DEFINITIONS #unfinished-auction). */
export function unfinishedAuctions(bars, p, segmentOf) {
  const n = bars.length, items = [], V = Math.max(1, p.minVolume);
  bars.forEach((b, i) => {
    if (!traded(b) || !hasRows(b)) return;
    const hi = b.fp.get(b.high), lo = b.fp.get(b.low);
    if (p.side !== 'low' && hi && hi[0] >= V && hi[1] >= V) items.push({ from: i, tick: b.high, side: 1 });
    if (p.side !== 'high' && lo && lo[0] >= V && lo[1] >= V) items.push({ from: i, tick: b.low, side: -1 });
  });
  for (const l of items) Object.assign(l, trackEnd(bars, l.from, p, segmentOf, x => l.side > 0 ? x.high > l.tick : x.low < l.tick));
  const drawn = items.filter(l => p.showFilled || l.to === null).slice(-p.keep).map(l => ({ from: l.from, to: l.to, top: l.tick, bottom: l.tick, kind: l.side > 0 ? 'bear' : 'bull', filled: l.to !== null, known: l.from,
    label: 'unfinished ' + (l.side > 0 ? 'high' : 'low') + (l.why === 'hit' ? ' (repaired)' : l.why === 'expired' ? ' (expired)' : l.why === 'reset' ? ' (session end)' : '') }));
  return { openHighs: openCounts(n, items, l => l.side > 0), openLows: openCounts(n, items, l => l.side < 0), _zones: drawn, _items: items };
}

// ---- Market Statistics ------------------------------------------------------------------------------------------------

export const MSTAT_OPTIONS = ['volume', 'delta', 'deltaPct', 'buySell', 'volRate', 'tradeRate', 'avgTrade'];
/** Market Statistics (DEFINITIONS #market-statistics): every statistic per bar, plus the chosen one as `value`. */
export function marketStatistics(bars, p, sessionOf, segmentOf) {
  const n = bars.length, stats = Object.fromEntries([...MSTAT_OPTIONS, 'unknownPct', 'noRows'].map(k => [k, nulls(n)]));
  const keyOf = p.reset === 'session' ? sessionOf : p.reset === 'none' ? () => 0 : (segmentOf || sessionOf);
  let first = 0, key;
  bars.forEach((b, i) => {
    if (p.reset !== 'bars') { const k = keyOf(b.start); if (i === 0 || k !== key) { key = k; first = i; } }
    else first = Math.max(0, i - p.bars + 1);
    let vol = 0, buy = 0, sell = 0, unk = 0, trades = 0, noRows = 0, sidesKnown = true, start = null, end = null;
    for (let j = first; j <= i; j++) {
      const x = bars[j]; if (start === null) start = x.start;
      if (!traded(x)) continue;
      vol += x.volume; trades += x.trades; end = x.end ?? x.start;
      if (sided(x)) { buy += x.buy; sell += x.sell; unk += x.volume - x.buy - x.sell; } else { sidesKnown = false; unk += x.volume; }
      if (!hasRows(x)) noRows++;
    }
    const minutes = end !== null && start !== null ? (end - start) / 60e6 : 0;
    stats.volume[i] = vol; stats.noRows[i] = noRows; stats.unknownPct[i] = vol > 0 ? unk / vol * 100 : null;
    stats.delta[i] = sidesKnown && vol > 0 ? buy - sell : null; stats.deltaPct[i] = sidesKnown && vol > 0 ? (buy - sell) / vol * 100 : null;
    stats.buySell[i] = sidesKnown && sell > 0 ? buy / sell : null;
    stats.volRate[i] = minutes > 0 ? vol / minutes : null; stats.tradeRate[i] = minutes > 0 ? trades / minutes : null; stats.avgTrade[i] = trades > 0 ? vol / trades : null;
  });
  return { value: stats[p.stat], unknownPct: p.quality ? stats.unknownPct : nulls(n), noRows: p.quality ? stats.noRows : nulls(n), _stats: stats };
}

// ---- On Candle Stats --------------------------------------------------------------------------------------------------

export const CANDLE_STATS = ['none', 'volume', 'delta', 'deltaPct', 'trades', 'buy', 'sell', 'duration'];
const kfmt = (x, signed = false) => { const s = signed && x > 0 ? '+' : ''; return Math.abs(x) >= 1000 ? s + (x / 1000).toFixed(1) + 'k' : s + String(Math.round(x * 100) / 100); };
/** One statistic of a bar as text ("V 1.2k", "Δ +60", "Δ% +4.9"); "—" when unknown. */
export function candleStatText(b, stat) {
  const sides = sided(b), d = sides ? b.buy - b.sell : null;
  switch (stat) {
    case 'volume': return 'V ' + kfmt(b.volume);
    case 'delta': return 'Δ ' + (d === null ? '—' : kfmt(d, true));
    case 'deltaPct': return 'Δ% ' + (d === null || !(b.volume > 0) ? '—' : (d > 0 ? '+' : '') + (d / b.volume * 100).toFixed(1));
    case 'trades': return 'T ' + kfmt(b.trades);
    case 'buy': return 'B ' + (sides ? kfmt(b.buy) : '—');
    case 'sell': return 'S ' + (sides ? kfmt(b.sell) : '—');
    case 'duration': return 'D ' + (b.end != null ? ((b.end - b.start) / 1e6).toFixed(1) + 's' : '—');
  }
  return '';
}
export function candleStats(bars, p) {
  const n = bars.length, shown = nulls(n), marks = [];
  bars.forEach((b, i) => {
    if (!traded(b)) return;
    const on = b.volume >= p.minVolume && i % p.every === 0; shown[i] = on ? 1 : 0; if (!on) return;
    const label = [p.s1, p.s2, p.s3].filter(s => s && s !== 'none').map(s => candleStatText(b, s)).join(' · ');
    if (label) marks.push({ index: i, tick: p.position === 'below' ? b.low : b.high, kind: p.position === 'below' ? 'low' : 'high', confirmed: i < n - 1, known: i, label });
  });
  return { shown, _marks: marks };
}

// ---- Overlay Chart ----------------------------------------------------------------------------------------------------

/** Overlay Chart (DEFINITIONS #overlay-chart): the higher period's OHLC so far, its midpoint and the previous period's high / low. */
export function overlayChart(bars, p, sessionOf) {
  const n = bars.length, keys = ['open', 'high', 'low', 'close', 'mid', 'prevHigh', 'prevLow'], out = Object.fromEntries(keys.map(k => [k, nulls(n)]));
  const P = p.minutes * 60e3; let key = null, o = null, h = null, l = null, c = null, ph = null, pl = null;
  bars.forEach((b, i) => {
    const s = Number(sessionOf(b.start)), base = Number.isFinite(s) ? s : 0, k = base + ':' + Math.floor((b.start / 1000 - base) / P);
    if (k !== key) { if (key !== null && h !== null) { ph = h; pl = l; } key = k; o = h = l = c = null; }
    if (traded(b)) { if (o === null) o = b.open; h = h === null ? b.high : Math.max(h, b.high); l = l === null ? b.low : Math.min(l, b.low); c = b.close; }
    if (o !== null) { out.open[i] = o; out.high[i] = h; out.low[i] = l; out.close[i] = c; out.mid[i] = (h + l) / 2; }
    out.prevHigh[i] = ph; out.prevLow[i] = pl;
  });
  return out;
}

// ---- Annotations Overlay, Text on Chart -------------------------------------------------------------------------------

/** The bar a time falls in (the last bar starting at or before it), or −1 before the first bar. */
function barAt(bars, us) {
  let lo = 0, hi = bars.length - 1, at = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].start <= us) { at = m; lo = m + 1; } else hi = m - 1; }
  return at;
}
/**
 * Annotations Overlay (DEFINITIONS #annotations-overlay). A note is placed at the bar its time falls in and is known from that
 * bar once its last print has reached the note's time, else from the next bar (a note ahead of the data is not shown yet;
 * causal). `count` = notes known by each bar; `outside` = notes before the loaded bars. The scope limits what is drawn only.
 */
export function annotations(bars, p, sessionOf, tickSize, exchange) {
  const n = bars.length, count = new Array(n).fill(0), { notes } = parseNotes(p.notes, exchange || 'CME'), marks = [];
  const newest = n ? sessionOf(bars[n - 1].start) : null; let outside = 0;
  for (const x of notes) {
    const i = barAt(bars, x.us);
    if (i < 0) { outside++; continue; }
    const known = (bars[i].end ?? bars[i].start) >= x.us ? i : i + 1;
    for (let j = known; j < n; j++) count[j]++;
    if (p.scope === 'session' && sessionOf(bars[i].start) !== newest) continue;
    marks.push({ index: i, tick: toTick(x.price, tickSize), kind: 'high', confirmed: true, known, label: x.text });
  }
  return { count, outside: new Array(n).fill(outside), _marks: marks };
}
/** Text on Chart (DEFINITIONS #text-on-chart). */
export function textOnChart(bars, p, sessionOf, tickSize) {
  const n = bars.length, shown = nulls(n); let lastIdx = -1;
  for (let i = n - 1; i >= 0; i--) if (traded(bars[i])) { lastIdx = i; break; }
  if (lastIdx < 0) return { shown };
  let at = lastIdx;
  if (p.at === 'session') { const k = sessionOf(bars[lastIdx].start); for (let i = lastIdx; i >= 0 && sessionOf(bars[i].start) === k; i--) at = i; }
  const tick = p.price > 0 ? toTick(p.price, tickSize) : bars[lastIdx].close;
  for (let i = 0; i < n; i++) shown[i] = 1;
  const label = String(p.text || '').slice(0, 80);
  if (p.line) return { shown, _zones: [{ from: at, to: null, top: tick, bottom: tick, kind: 'bull', filled: false, known: at, label }], _text: { index: at, tick, label } };
  return { shown, _marks: [{ index: at, tick, kind: 'high', confirmed: true, known: at, label }], _text: { index: at, tick, label } };
}

// ---- E05 Profile Values -----------------------------------------------------------------------------------------------

export const PROFILE_VALUE_KEYS = ['poc', 'vah', 'val', 'hvn', 'lvn', 'high', 'low', 'mid'];
/** E05 Profile Values (DEFINITIONS #profile-values). */
export function profileValueSeries(bars, p, segmentOf) {
  const n = bars.length, out = Object.fromEntries(PROFILE_VALUE_KEYS.map(k => [k, nulls(n)]));
  const opts = { va: p.vaPercent, tie: p.tie, smooth: p.smooth, minPct: p.minPct };
  let prior = null, partial = 0;
  for (const s of sessionsOf(bars, segmentOf)) {
    const profile = new Map(); let developing = null;
    for (let i = s.from; i <= s.to; i++) {
      const b = bars[i];
      if (traded(b)) { if (addRows(profile, b)) developing = profileValues(profile, opts); else partial++; }
      const v = p.basis === 'prior' ? prior : developing;
      if (v) for (const k of PROFILE_VALUE_KEYS) if (p[k]) out[k][i] = v[k];
    }
    if (developing) prior = developing;
  }
  out._partial = partial;
  return out;
}

// ---- registry ---------------------------------------------------------------------------------------------------------

const LV = keys => Object.fromEntries(keys.map(k => [k, 'level']));
const ON = P(0, 1, 1, true), OFF = P(0, 1, 0, true);
const RESET = O(['chart', 'session', 'none', 'week'], 'chart');
export const REGISTER_STUDIES = {
  tdimportant: { label: 'Important Levels — prior session, open, current, overnight, prior POC / value area, typed levels (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['pdh', 'PDH (prior high)'], ['pdl', 'PDL (prior low)'], ['pdc', 'PDC (prior close)'], ['ppoc', 'Prior POC'], ['pvah', 'Prior VAH'], ['pval', 'Prior VAL'], ['open', 'Session open'], ['high', 'Session high (developing)'], ['low', 'Session low (developing)'], ['onh', 'ONH (overnight high)'], ['onl', 'ONL (overnight low)']],
    units: LV(['pdh', 'pdl', 'pdc', 'ppoc', 'pvah', 'pval', 'open', 'high', 'low', 'onh', 'onl']),
    params: { prior: ON, profile: ON, open: ON, current: OFF, overnight: OFF, touched: OFF, vaPercent: P(50, 95, 70, true), custom: T('', checkLevels) },
    warmup: () => 0, compute: ({ bars, p, sessionOf, tickSize, exchange }) => importantLevels(bars, p, sessionOf, tickSize, exchange) },
  tdabsolute: { label: 'Absolute Levels — round-number grid, typed prices, loaded extremes (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['below', 'Grid level at or below'], ['above', 'Grid level above'], ['loadedHigh', 'Loaded high'], ['loadedLow', 'Loaded low']], units: LV(['below', 'above', 'loadedHigh', 'loadedLow']),
    params: { step: P(0, 1e6, 0), major: P(1, 100, 4, true), count: P(1, 50, 5, true), extremes: ON, custom: T('', checkLevels) },
    warmup: () => 0, compute: ({ bars, p, tickSize }) => absoluteLevels(bars, p, tickSize) },
  tddeltapct: { label: 'Delta % Highlight — bars whose delta share passes a threshold (TradeDesk definition)', place: 'pane', input: 'bars', formingMarks: true, priceMarks: true, histogram: ['pct'], levels: [0],
    outputs: [['pct', 'Delta % of volume']], units: { pct: 'none' },
    params: { threshold: P(0, 100, 25), minVolume: P(0, 1e9, 0, true), side: O(['both', 'buy', 'sell'], 'both'), labels: ON },
    warmup: () => 0, compute: ({ bars, p }) => deltaPctHighlight(bars, p) },
  tdratio: { label: 'Ratio Highlight — volume at the bar extreme against the next row in (TradeDesk definition)', place: 'pane', input: 'bars', formingMarks: true, priceMarks: true, levels: [1],
    outputs: [['top', 'Top ratio (ask at high ÷ one tick below)'], ['bottom', 'Bottom ratio (bid at low ÷ one tick above)']], units: { top: 'none', bottom: 'none' },
    params: { minVolume: P(0, 1e9, 1, true), thin: P(0, 10, 0.3), heavy: P(0, 1000, 3) },
    warmup: () => 0, compute: ({ bars, p }) => ratioHighlight(bars, p) },
  tdbarpoc: { label: 'Bar POC — per-bar point of control by volume, bid, ask or delta, naked POCs (TradeDesk definition)', place: 'overlay', input: 'bars', formingMarks: true,
    outputs: [['poc', 'Bar POC']], units: { poc: 'level' },
    params: { basis: O(['volume', 'bid', 'ask', 'delta'], 'volume'), tie: O(['low', 'high', 'close'], 'low'), marks: OFF, naked: OFF, keep: P(1, 500, 20, true) },
    warmup: () => 0, compute: ({ bars, p }) => barPocs(bars, p) },
  tdcvd: { label: 'Delta Bar / CVD — per-bar or cumulative delta with reset and style variants (TradeDesk definition)', place: 'pane', input: 'bars', levels: [0],
    outputs: [['hist', 'Close (histogram)'], ['line', 'Close (line)'], ['high', 'High (band)'], ['low', 'Low (band)']], units: { hist: 'volume', line: 'volume', high: 'volume', low: 'volume' },
    params: { mode: O(['cvd', 'delta'], 'cvd'), reset: RESET, style: O(['histogram', 'line', 'band'], 'histogram') },
    warmup: () => 0, compute: ({ bars, p, sessionOf, segmentOf, exchange }) => deltaVariants(bars, p, sessionOf, segmentOf, exchange) },
  tdimbtrack: { label: 'Imbalance Tracker — stacked-imbalance zones with side, expiry and reset filters (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['open', 'Open zones']], units: { open: 'count' },
    params: { ratio: P(1.1, 20, 3), minVolume: P(0, 1e7, 5, true), stack: P(2, 20, 3, true), compare: O(['diagonal', 'horizontal'], 'diagonal'), zero: O(['minimum', 'skip', 'any'], 'minimum'), side: O(['both', 'buy', 'sell'], 'both'),
      endAtReset: OFF, expire: P(0, 5000, 0, true), keep: P(1, 1000, 50, true), showFilled: ON },
    warmup: () => 0, compute: ({ bars, p, segmentOf, sessionOf }) => imbalanceTracker(bars, p, segmentOf || sessionOf) },
  tdunfinished: { label: 'Unfinished Auction — bar highs / lows traded on both sides, until repaired (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['openHighs', 'Open unfinished highs'], ['openLows', 'Open unfinished lows']], units: { openHighs: 'count', openLows: 'count' },
    params: { minVolume: P(1, 1e7, 1, true), side: O(['both', 'high', 'low'], 'both'), endAtReset: OFF, expire: P(0, 5000, 0, true), keep: P(1, 1000, 50, true), showFilled: OFF },
    warmup: () => 0, compute: ({ bars, p, segmentOf, sessionOf }) => unfinishedAuctions(bars, p, segmentOf || sessionOf) },
  tdmstats: { label: 'Market Statistics — cumulative rates and ratios with reset and data-quality outputs (TradeDesk definition)', place: 'pane', input: 'bars',
    outputs: [['value', 'Chosen statistic'], ['unknownPct', 'Volume without a side (%)'], ['noRows', 'Bars without price rows']], units: { value: 'none', unknownPct: 'none', noRows: 'count' },
    params: { stat: O(MSTAT_OPTIONS, 'volume'), reset: O(['chart', 'session', 'none', 'bars'], 'chart'), bars: P(1, 5000, 20, true), quality: OFF },
    warmup: () => 0, compute: ({ bars, p, sessionOf, segmentOf }) => marketStatistics(bars, p, sessionOf, segmentOf) },
  tdcandlestats: { label: 'On Candle Stats — chosen bar statistics written at each candle (TradeDesk definition)', place: 'overlay', input: 'bars', formingMarks: true,
    outputs: [['shown', 'Labelled (1) or not (0)']], units: { shown: 'none' },
    params: { s1: O(CANDLE_STATS.slice(1), 'volume'), s2: O(CANDLE_STATS, 'delta'), s3: O(CANDLE_STATS, 'none'), position: O(['above', 'below'], 'above'), minVolume: P(0, 1e9, 0, true), every: P(1, 100, 1, true) },
    warmup: () => 0, compute: ({ bars, p }) => candleStats(bars, p) },
  tdoverlay: { label: 'Overlay Chart — a higher period\'s open / high / low / close over the bars (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['open', 'Period open'], ['high', 'Period high'], ['low', 'Period low'], ['close', 'Period close'], ['mid', 'Period midpoint'], ['prevHigh', 'Previous period high'], ['prevLow', 'Previous period low']],
    units: LV(['open', 'high', 'low', 'close', 'mid', 'prevHigh', 'prevLow']),
    params: { minutes: P(1, 1440, 60, true) },
    warmup: () => 0, compute: ({ bars, p, sessionOf }) => overlayChart(bars, p, sessionOf) },
  tdnotes: { label: 'Annotations Overlay — its own list of time / price notes (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['count', 'Notes reached so far'], ['outside', 'Notes before the loaded bars']], units: { count: 'count', outside: 'count' },
    params: { notes: T('', checkNotes), scope: O(['all', 'session'], 'all') },
    warmup: () => 0, compute: ({ bars, p, sessionOf, tickSize, exchange }) => annotations(bars, p, sessionOf, tickSize, exchange) },
  tdtext: { label: 'Text on Chart — a text pinned to a price (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['shown', 'Shown']], units: { shown: 'none' },
    params: { text: T('Text', checkPlain), price: P(0, 1e9, 0), at: O(['latest', 'session'], 'latest'), line: OFF },
    warmup: () => 0, compute: ({ bars, p, sessionOf, tickSize }) => textOnChart(bars, p, sessionOf, tickSize) },
  tdprofvals: { label: 'Profile Values (E05) — POC, VAH / VAL, HVN / LVN, high / low / mid without the histogram (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['poc', 'POC'], ['vah', 'VAH'], ['val', 'VAL'], ['hvn', 'HVN'], ['lvn', 'LVN'], ['high', 'Profile high'], ['low', 'Profile low'], ['mid', 'Profile midpoint']], units: LV(PROFILE_VALUE_KEYS),
    params: { basis: O(['current', 'prior'], 'current'), tie: O(['low', 'high', 'center'], 'low'), vaPercent: P(50, 95, 70, true), smooth: P(0, 20, 0, true), minPct: P(1, 100, 10, true),
      poc: ON, vah: ON, val: ON, hvn: OFF, lvn: OFF, high: OFF, low: OFF, mid: OFF },
    warmup: () => 0, compute: ({ bars, p, segmentOf, sessionOf }) => profileValueSeries(bars, p, segmentOf || sessionOf) },
};
