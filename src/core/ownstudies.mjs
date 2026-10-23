// TradeDesk's own context / chart studies (step 11b): the definitions written in docs/DEFINITIONS.md (TD_DEFS 1) —
// TradeDesk's own, from public descriptions; no vendor formula or equivalence is claimed. Documented in docs/STUDIES.md#own-studies.
//
// Same shape and conventions as the study library (src/core/studylib.mjs): pure functions of the bars (prices in ticks),
// the value at bar i uses bars ≤ i only, unknown is null (never 0), and computeStudy / the chart's 'lib:<id>' study types
// resolve these ids too. They live in their own registry because their outputs carry units the conventional library's
// unit model does not (volume per tick, counts), and many need aggressor sides, price rows or the exchange session table.
//
// Forming bar (C4): every output at bar i is final once bar i is complete; the newest bar given is treated as forming, so
// an event found on it is drawn provisional (hollow mark, "(forming)" label) and becomes confirmed when a later bar exists.
// Each entry also declares `units` per output: 'level' / 'distance' (ticks; charts show them × tick size), 'volume',
// 'count' or 'none'. `priceMarks`: its zones / marks are drawn on the price pane even when its values are in a lower pane.

import { emaN, zigzagPivots, swingPoints, trueRangeAtr, STUDYLIB } from './studylib.mjs';
import { finishProfile } from './profile.mjs';
import { imbalances } from './orderflow.mjs';
import { rthWindow } from './session.mjs';
import { anchorToUs } from './vwap.mjs';
import { heatGaps } from './regime.mjs';
import { deepDelta } from './deepdelta.mjs';
import { tdPaceStudy, tdSprintStudy, tdSpeedStudy, tdSpeedInstantStudy, tdStopStudy, tdIceStopStudy, tdWallStudy, tdReloadStudy, tdScanStudy, tdTrackerStudy } from './ownflow.mjs';

export const OWN_STUDIES_VERSION = 3; // 3: chart-studies-final (C7 gaps in Auction Gap Tracker, Confluence Identifier, Volume Swing); 2: 2: residuals-chart2 (C6 corrections, C7 gaps, gamma Confluence, Deep Delta divergence, ORP early close); TD_DEFS 1 (docs/DEFINITIONS.md); a change to a calculation bumps it

const nulls = n => new Array(n).fill(null);
const P = (min, max, def, int = false) => [min, max, def, int ? 'int' : undefined];
const O = (options, def) => ({ options, default: def });
/** A bar's aggressor sides, or null when unknown (history without sides; C2). */
export function sidesOf(b) {
  if (!b || b.noAggressor || typeof b.buy !== 'number' || typeof b.sell !== 'number') return null;
  return { buy: b.buy, sell: b.sell, delta: b.buy - b.sell };
}
const traded = b => b.trades !== 0 && b.volume > 0;
/** Whether a bar's volume is fully placed at prices (tape-built, or history with a complete profile). */
const hasRows = b => b.fp instanceof Map && b.fp.size > 0 && !b.fpMissing;
const sign = x => x > 0 ? 1 : x < 0 ? -1 : 0;
/** Quantile by linear interpolation at position (n − 1)·q of the sorted values (DEFINITIONS E11 step 3). */
export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}
/** RTH window [open, close] (µs) of a time, memoised per hour (the time-zone work is per hour, not per bar). */
function rthOf(exchange) {
  const memo = new Map();
  return us => { const k = Math.floor(us / 3600e6); let w = memo.get(k); if (!w) memo.set(k, w = rthWindow(exchange || 'CME', us / 1000).map(x => x * 1000)); return w; };
}

// ---- C7 recording gaps for bar studies (residuals batch 2) ----------------------------------------------------------

/**
 * Which bars follow a recording gap (C7 "a recording gap of > 5 s while the market is open"; DEFINITIONS #c7-bar-studies):
 * the market's 2 s heat columns more than 5 s apart ("no samples": nothing recorded, or the source stopped) inside one
 * trading session (the break between sessions is not a gap). flags[i] is true when such a gap overlaps the time from bar
 * i − 1's last observation to bar i's (bar i is the first bar after the gap, or holds it). Without a market (rules,
 * offline) or heat columns: null — no gap is known, and the studies compute as before.
 */
export function barGapFlags(bars, market, sessionOf = () => 0) {
  const c = market?.coarse; if (!c || !c.length || !bars.length) return null;
  const gaps = heatGaps(c, { gapMs: 5000, staleMs: Infinity }).filter(g => g.kind === 'no samples' && g.to - g.from > 5000 && sessionOf(g.from * 1000) === sessionOf(g.to * 1000));
  if (!gaps.length) return null;
  const lastObs = b => Math.max(b.start, b.end || 0), flags = new Array(bars.length).fill(false);
  let g = 0;
  for (let i = 0; i < bars.length; i++) {
    const lo = i ? lastObs(bars[i - 1]) / 1000 : -Infinity, hi = lastObs(bars[i]) / 1000;
    while (g < gaps.length && gaps[g].to <= lo) g++;
    for (let k = g; k < gaps.length && gaps[k].from < hi; k++) if (gaps[k].to > lo) { flags[i] = true; break; }
  }
  return flags;
}
/** Whether any bar in (from, to] follows a gap (a window over bars from..to spans one). */
const spansGap = (flags, from, to) => { if (!flags) return false; for (let k = Math.max(0, from + 1); k <= to; k++) if (flags[k]) return true; return false; };

// ---- E09 TD Effort zones ------------------------------------------------------------------------------------------

/**
 * TD Effort (DEFINITIONS #td-effort): effort E = volume ÷ max(1, |close − open| ticks); z = E ÷ mean E of the previous N
 * bars (null while one of them is missing or the mean is 0); direction = sign(delta) when |delta| ÷ (buy + sell) ≥ share
 * (unknown sides: none); a zone when z ≥ zMin with a direction — the bar's 70 % value area (finishProfile), or its low–high
 * without price rows (labelled). Zones are made from completed bars only (the newest bar shows z only); a buy zone ends
 * when a completed bar closes below its low, a sell zone above its high; the newest `keep` zones are kept.
 */
export function effortZones(bars, p, gaps = null) {
  const n = bars.length, effort = nulls(n), z = nulls(n), dir = nulls(n);
  bars.forEach((b, i) => { if (traded(b)) effort[i] = b.volume / Math.max(1, Math.abs(b.close - b.open)); });
  for (let i = p.length; i < n; i++) {
    if (effort[i] == null) continue;
    if (spansGap(gaps, i - p.length, i)) continue; // C7: the window (previous N bars and this one) spans a recording gap — not computed until it lies wholly after it
    let s = 0, ok = true; for (let k = i - p.length; k < i; k++) { if (effort[k] == null) { ok = false; break; } s += effort[k]; }
    if (ok && s > 0) z[i] = effort[i] / (s / p.length);
  }
  bars.forEach((b, i) => { const sd = sidesOf(b); if (!sd || !traded(b)) return; const tot = sd.buy + sd.sell; dir[i] = tot > 0 && Math.abs(sd.delta) / tot >= p.share ? sign(sd.delta) : 0; });
  let zones = [];
  for (let i = 0; i < n - 1; i++) { // completed bars only (bar n − 1 is forming)
    const b = bars[i];
    if (traded(b)) for (const zn of zones) if (zn.to == null && zn.from < i && (zn.kind === 'bull' ? b.close < zn.bottom : b.close > zn.top)) { zn.to = i; zn.filled = true; zn.label += ' · ended'; }
    if (z[i] != null && z[i] >= p.zMin && dir[i]) {
      let bottom = b.low, top = b.high, label = (dir[i] > 0 ? 'buy' : 'sell') + ' effort z ' + z[i].toFixed(1);
      if (hasRows(b)) { let tot = 0; for (const r of b.fp.values()) tot += r[0] + r[1] + r[2]; const va = finishProfile(b.fp, tot, 0.7); bottom = va.val; top = va.vah; }
      else label += ' (bar range: no price rows)';
      zones.push({ from: i, to: null, top, bottom, kind: dir[i] > 0 ? 'bull' : 'bear', filled: false, known: i, label, z: z[i] });
      if (zones.length > p.keep) zones = zones.slice(-p.keep);
    }
  }
  return { effort, z, avg: emaN(effort, p.avgLength), dir, _zones: zones };
}

// ---- E11 TD Opening Range Projections ----------------------------------------------------------------------------

/**
 * TD Opening Range Projections (DEFINITIONS #td-orp): per trading date's regular hours (the exchange session table), the
 * opening range [open, open + minutes) from the bars starting in it; levels H + q·R and L − q·R (q: quantiles of the
 * earlier usable sessions' up / down extensions ÷ their R), rounded to the tick, from the bar that completes the range to
 * the session's close. Usable earlier sessions: ended before today's open, a bar in the range's first tenth, R > 0, a bar
 * at or after the range end, and covering ≥ 80 % of the regular hours. Fewer than minSessions: "insufficient history".
 */
export function openingRangeProjections(bars, p, exchange) {
  const n = bars.length, M = p.minutes * 60e6, rth = rthOf(exchange), qs = [p.q1, p.q2, p.q3].map(x => x / 100);
  const keys = ['orHigh', 'orLow', 'up1', 'up2', 'up3', 'dn1', 'dn2', 'dn3', 'pAbove', 'pBelow', 'pBoth', 'sessions'], out = Object.fromEntries(keys.map(k => [k, nulls(n)]));
  const sessions = [], zones = [], notes = []; let cur = null;
  const usable = s => s.hasStart && s.H != null && s.H > s.L && s.done && s.lastEnd - s.open >= 0.8 * (s.close - s.open);
  bars.forEach((b, i) => {
    if (!traded(b)) return;
    const [open, close] = rth(b.start); if (b.start < open || b.start >= close) return;
    if (!cur || cur.open !== open) { cur = { open, close, orEnd: open + M, H: null, L: null, hasStart: false, done: false, after: null, afterLo: null, lastEnd: b.start, first: i, levels: null }; sessions.push(cur); }
    cur.lastEnd = Math.max(cur.lastEnd, b.start, b.end > b.start ? b.end : b.start);
    if (b.start < cur.orEnd) {
      if (b.start < cur.open + M / 10) cur.hasStart = true;
      cur.H = cur.H == null ? b.high : Math.max(cur.H, b.high); cur.L = cur.L == null ? b.low : Math.min(cur.L, b.low);
      return;
    }
    if (!cur.done && cur.H != null) {
      cur.done = true;
      // Today's levels from the earlier sessions that ended before today's open (never later ones).
      // Early-close sessions (DEFINITIONS #orp-early-close): shorter regular hours than the longest session seen (the exchange
      // calendar clips an early close) — left out of the calibration by default (their extensions are not comparable), counted.
      const regular = Math.max(...sessions.map(s => s.close - s.open)), early = s => s.close - s.open < regular;
      const pool = sessions.filter(s => s !== cur && s.close <= cur.open && usable(s)), skippedEarly = p.earlyClose === 'include' ? 0 : pool.filter(early).length;
      const prior = (p.earlyClose === 'include' ? pool : pool.filter(s => !early(s))).slice(-p.sessions);
      if (skippedEarly) notes.push(skippedEarly + ' early-close session(s) left out of the calibration before the session opening ' + new Date(cur.open / 1000).toISOString());
      if (early(cur)) notes.push('the session opening ' + new Date(cur.open / 1000).toISOString() + ' closes early (' + new Date(cur.close / 1000).toISOString().slice(11, 16) + ' UTC): levels end at its close');
      const ups = prior.map(s => Math.max(0, s.after - s.H) / (s.H - s.L)).sort((a, b) => a - b), dns = prior.map(s => Math.max(0, s.L - s.afterLo) / (s.H - s.L)).sort((a, b) => a - b);
      const R = cur.H - cur.L;
      cur.levels = { n: prior.length, ok: prior.length >= p.minSessions, up: qs.map(q => quantile(ups, q)), dn: qs.map(q => quantile(dns, q)),
        above: prior.filter(s => s.after > s.H).length / (prior.length || 1), below: prior.filter(s => s.afterLo < s.L).length / (prior.length || 1), both: prior.filter(s => s.after > s.H && s.afterLo < s.L).length / (prior.length || 1), R };
      const lv = cur.levels, fmt = x => (x >= 0 ? '+' : '') + x.toFixed(2) + 'R';
      zones.push({ from: cur.first, to: null, top: cur.H, bottom: cur.L, kind: 'or', filled: false, known: i, sessionOpen: cur.open,
        label: 'OR ' + p.minutes + 'm' + (lv.ok ? ' · ↑' + lv.up.map(fmt).join('/') + ' ↓' + lv.dn.map(x => fmt(-x)).join('/') + ' (' + [p.q1, p.q2, p.q3].join('/') + ' %) · broke ↑' + Math.round(lv.above * 100) + '% ↓' + Math.round(lv.below * 100) + '% both ' + Math.round(lv.both * 100) + '% (n ' + lv.n + ')' : ' · insufficient history (' + lv.n + ' of ' + p.minSessions + ' sessions)') });
      if (!lv.ok) notes.push('insufficient history on the session opening ' + new Date(cur.open / 1000).toISOString() + ': ' + lv.n + ' usable earlier sessions, ' + p.minSessions + ' needed');
    }
    cur.after = cur.after == null ? b.high : Math.max(cur.after, b.high); cur.afterLo = cur.afterLo == null ? b.low : Math.min(cur.afterLo, b.low);
    const z = zones[zones.length - 1]; if (z && z.sessionOpen === cur.open) z.to = i;
    const lv = cur.levels; if (!lv) return;
    out.orHigh[i] = cur.H; out.orLow[i] = cur.L; out.sessions[i] = lv.n;
    if (!lv.ok) return;
    lv.up.forEach((q, k) => { out['up' + (k + 1)][i] = Math.round(cur.H + q * lv.R); }); lv.dn.forEach((q, k) => { out['dn' + (k + 1)][i] = Math.round(cur.L - q * lv.R); });
    out.pAbove[i] = lv.above * 100; out.pBelow[i] = lv.below * 100; out.pBoth[i] = lv.both * 100;
  });
  return { ...out, _zones: zones, _notes: notes };
}

// ---- Auction Gap Tracker ------------------------------------------------------------------------------------------

/**
 * Auction Gap Tracker (DEFINITIONS #auction-gap-tracker): gap = this session's open − the previous session's close (RTH:
 * regular hours by the session table; ETH: the chart's sessions), tracked when |gap| ≥ minTicks. Fill % = how much of the
 * gap the lowest low (gap up) / highest high (gap down) since the open has retraced, 0–100, only rising; filled when price
 * trades at the previous close. Ends filled or at the session's end ("unfilled"). histFill: the share of the last
 * `history` earlier sessions' gaps of the same direction and at least this size that filled the same session.
 * C7 (DEFINITIONS #c7-final): `gaps` (barGapFlags) — a session whose open bar follows a recording gap has no known open
 * (not tracked); a recording gap while a tracked gap is still unfilled ends the tracking "recording gap: fill unknown"
 * (fill % and filled null to the session's end) and the session is left out of the statistics. A fill before it stays.
 */
export function auctionGaps(bars, p, sessionOf, exchange, gaps = null) {
  const n = bars.length, keys = ['gap', 'prevClose', 'open', 'fillPct', 'filled', 'histFill'], out = Object.fromEntries(keys.map(k => [k, nulls(n)]));
  const rth = rthOf(exchange), zones = [], done = []; let cur = null, prevClose = null;
  bars.forEach((b, i) => {
    if (!traded(b)) return;
    let key;
    if (p.basis === 'rth') { const [o, c] = rth(b.start); if (b.start < o || b.start >= c) return; key = o; } else key = sessionOf(b.start);
    if (!cur || cur.key !== key) {
      if (cur) { prevClose = cur.close; if (cur.tracked && cur.gapAt == null) { done.push({ gap: cur.gap, filled: cur.filledAt != null }); if (cur.zone && cur.filledAt == null) cur.zone.label += ' · unfilled'; } }
      const openGap = !!gaps?.[i]; // C7: the session's open bar follows a recording gap — its open is not known
      cur = { key, open: b.open, close: b.close, prior: prevClose, gap: prevClose == null || openGap ? null : b.open - prevClose, tracked: false, ext: b.open, filledAt: null, zone: null, hist: null, gapAt: null };
      cur.tracked = cur.gap != null && Math.abs(cur.gap) >= p.minTicks && cur.gap !== 0;
      if (cur.tracked) {
        const same = done.slice(-p.history).filter(g => sign(g.gap) === sign(cur.gap) && Math.abs(g.gap) >= Math.abs(cur.gap));
        cur.hist = same.length ? same.filter(g => g.filled).length / same.length * 100 : null;
        cur.zone = { from: i, to: i, top: Math.max(cur.open, cur.prior), bottom: Math.min(cur.open, cur.prior), kind: cur.gap > 0 ? 'up' : 'down', filled: false, known: i, label: '' };
        zones.push(cur.zone);
      }
    }
    cur.close = b.close;
    if (cur.gap == null) return;
    out.gap[i] = cur.gap; out.prevClose[i] = cur.prior; out.open[i] = cur.open;
    if (!cur.tracked) return;
    const up = cur.gap > 0;
    if (cur.filledAt == null && cur.gapAt == null && gaps?.[i]) { cur.gapAt = i; cur.zone.to = i; cur.zone.label = 'gap ' + (up ? '+' : '') + cur.gap + 't · recording gap: fill unknown'; } // C7
    if (cur.gapAt != null) { out.histFill[i] = null; return; } // fill % and filled unknown to the session's end
    if (cur.filledAt == null) {
      cur.ext = up ? Math.min(cur.ext, b.low) : Math.max(cur.ext, b.high);
      if (up ? b.low <= cur.prior : b.high >= cur.prior) cur.filledAt = i;
    }
    const pct = cur.filledAt != null ? 100 : Math.max(0, Math.min(100, (up ? cur.open - cur.ext : cur.ext - cur.open) / Math.abs(cur.gap) * 100));
    out.fillPct[i] = pct; out.filled[i] = cur.filledAt != null ? 1 : 0; out.histFill[i] = cur.hist;
    cur.zone.to = cur.filledAt ?? i; cur.zone.filled = cur.filledAt != null;
    cur.zone.label = 'gap ' + (up ? '+' : '') + cur.gap + 't · ' + (cur.filledAt != null ? 'filled' : Math.round(pct) + '% filled') + (cur.hist != null ? ' · past fill ' + Math.round(cur.hist) + '%' : '');
  });
  return { ...out, _zones: zones };
}

// ---- Confluence Identifier ----------------------------------------------------------------------------------------

/**
 * Greedy clusters (DEFINITIONS #confluence-identifier): levels sorted by price; from the lowest unassigned level take every
 * level ≤ start + tolerance; score = distinct source types; kept when score ≥ minTypes. Price = mean of the members
 * rounded to the tick; confirmed when every member is final (a developing value such as VWAP makes it provisional).
 * @param {{ price: number, type: string, final?: boolean, name?: string }[]} levels prices in ticks
 */
export function confluenceClusters(levels, tolerance = 4, minTypes = 3) {
  const sorted = levels.filter(l => Number.isFinite(l.price)).slice().sort((a, b) => a.price - b.price || a.type.localeCompare(b.type)), out = [];
  for (let k = 0; k < sorted.length;) {
    const start = sorted[k].price, members = [];
    while (k < sorted.length && sorted[k].price <= start + tolerance) members.push(sorted[k++]);
    const types = new Set(members.map(m => m.type));
    if (types.size >= minTypes) out.push({ price: Math.round(members.reduce((s, m) => s + m.price, 0) / members.length), lo: members[0].price, hi: members[members.length - 1].price, score: types.size, members, confirmed: members.every(m => m.final !== false) });
  }
  return out;
}
/**
 * Levels known at each bar (sources of the Confluence Identifier, each optional): previous session high / low / close and
 * POC / VAH / VAL; naked POCs of up to 5 earlier sessions (until traded again); this trading date's RTH initial balance
 * (developing until its end); session VWAP and developing POC from price rows (developing); opening-range projections.
 */
function confluenceLevels(bars, p, sessionOf, exchange, gamma = null, gaps = null) {
  const n = bars.length, at = new Array(n), rth = rthOf(exchange);
  const orp = p.orp ? openingRangeProjections(bars, { minutes: 30, sessions: 60, minSessions: 20, q1: 50, q2: 75, q3: 90 }, exchange) : null;
  let key, prev = null, cur = null, prevEntry = null; const done = []; // completed sessions' POCs: naked until a later bar trades at them
  const profileOf = s => s.rowsOk && s.rows.size ? finishProfile(s.rows, s.total, 0.7) : null;
  bars.forEach((b, i) => {
    const k = sessionOf(b.start);
    if (i === 0 || k !== key) {
      if (cur && cur.high != null) { const pr = profileOf(cur); prev = { ...cur, prof: pr }; prevEntry = pr ? { tick: pr.poc, touched: false } : null; if (prevEntry) done.push(prevEntry); }
      key = k; cur = { high: null, low: null, close: null, rows: new Map(), total: 0, rowsOk: true, pv: 0, v: 0, ib: null, gapped: false, ibGapOpen: null };
    }
    if (gaps?.[i]) { // C7 (DEFINITIONS #c7-final): prints during a recording gap are unknown
      const [o] = rth(b.start), inIb = b.start >= o && b.start < o + p.ibMinutes * 60e6;
      cur.rowsOk = false; cur.gapped = true; // VWAP and developing POC left out to the session's end; as the previous session: its high / low and profile levels left out
      if (cur.ib && !cur.ib.final) cur.ib.gapped = true; else if (inIb) cur.ibGapOpen = o; // an initial balance holding the gap is left out
      for (const d of done) d.unknown = true; // whether earlier naked POCs were traded during the gap is unknown: dropped
    }
    if (traded(b)) {
      cur.high = cur.high == null ? b.high : Math.max(cur.high, b.high); cur.low = cur.low == null ? b.low : Math.min(cur.low, b.low); cur.close = b.close;
      if (hasRows(b)) for (const [t, r] of b.fp) { let row = cur.rows.get(t); if (!row) cur.rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; const v = r[0] + r[1] + r[2]; cur.total += v; cur.pv += t * v; cur.v += v; }
      else cur.rowsOk = false;
      const [o] = rth(b.start), ibEnd = o + p.ibMinutes * 60e6;
      if (b.start >= o && b.start < ibEnd) { if (!cur.ib || cur.ib.open !== o) cur.ib = { open: o, high: b.high, low: b.low, final: false, gapped: cur.ibGapOpen === o }; else { cur.ib.high = Math.max(cur.ib.high, b.high); cur.ib.low = Math.min(cur.ib.low, b.low); } }
      else if (cur.ib && cur.ib.open === o && b.start >= ibEnd) cur.ib.final = true;
      for (const d of done) if (!d.touched && b.low <= d.tick && b.high >= d.tick) d.touched = true;
    }
    const naked = done.filter(d => d !== prevEntry && !d.touched && !d.unknown).slice(-5); // sessions before the previous one (it is "prev POC")
    const lv = [];
    if (prev && p.prior) { if (!prev.gapped) lv.push({ price: prev.high, type: 'prevHigh', name: 'prev H' }, { price: prev.low, type: 'prevLow', name: 'prev L' }); lv.push({ price: prev.close, type: 'prevClose', name: 'prev C' }); }
    if (prev?.prof && p.profile) lv.push({ price: prev.prof.poc, type: 'prevPoc', name: 'prev POC' }, { price: prev.prof.vah, type: 'prevVah', name: 'prev VAH' }, { price: prev.prof.val, type: 'prevVal', name: 'prev VAL' });
    if (p.naked) for (const x of naked) lv.push({ price: x.tick, type: 'nakedPoc', name: 'naked POC' });
    if (p.ib && cur.ib && !cur.ib.gapped) lv.push({ price: cur.ib.high, type: 'ibHigh', name: 'IB H', final: cur.ib.final }, { price: cur.ib.low, type: 'ibLow', name: 'IB L', final: cur.ib.final });
    if (p.vwap && cur.rowsOk && cur.v > 0) lv.push({ price: cur.pv / cur.v, type: 'vwap', name: 'VWAP', final: false });
    if (p.dpoc && cur.rowsOk && cur.rows.size) lv.push({ price: finishProfile(cur.rows, cur.total, 0.7).poc, type: 'dpoc', name: 'dev POC', final: false });
    // Gamma levels (call / put walls, zero cross) from the chart's gamma result, known from its capture time (no hindsight).
    if (p.gamma && gamma?.levels?.length && Math.max(b.start, b.end || 0) >= gamma.fromUs) for (const g of gamma.levels) lv.push({ price: g.tick, type: g.type, name: g.name + (gamma.stale ? ' (stale)' : '') });
    if (orp) for (const [o, name] of [['up1', 'ORP↑1'], ['up2', 'ORP↑2'], ['up3', 'ORP↑3'], ['dn1', 'ORP↓1'], ['dn2', 'ORP↓2'], ['dn3', 'ORP↓3']]) if (orp[o][i] != null) lv.push({ price: orp[o][i], type: 'orp', name });
    at[i] = lv;
  });
  return at;
}
export function confluence(bars, p, sessionOf, exchange, gamma = null, gaps = null) {
  const n = bars.length, price = nulls(n), score = nulls(n), count = nulls(n), confirmed = nulls(n), lv = confluenceLevels(bars, p, sessionOf, exchange, gamma, gaps);
  let last = [];
  bars.forEach((b, i) => {
    const cl = confluenceClusters(lv[i], p.tolerance, p.minTypes); count[i] = cl.length; last = cl;
    if (!cl.length) return;
    const best = cl.slice().sort((x, y) => y.score - x.score || Math.abs(x.price - b.close) - Math.abs(y.price - b.close))[0];
    price[i] = best.price; score[i] = best.score; confirmed[i] = best.confirmed ? 1 : 0;
  });
  // Drawn: the clusters at the newest bar, across the current session.
  let from = n - 1; if (n) { const k = sessionOf(bars[n - 1].start); while (from > 0 && sessionOf(bars[from - 1].start) === k) from--; }
  const zones = last.map(c => ({ from, to: null, top: c.hi, bottom: c.lo, kind: n && c.price <= bars[n - 1].close ? 'bull' : 'bear', filled: !c.confirmed, known: n - 1,
    label: '×' + c.score + ' ' + c.members.map(m => m.name || m.type).join(', ') + (c.confirmed ? '' : ' (provisional)') }));
  return { price, score, count, confirmed, _zones: zones, _levels: n ? lv[n - 1] : [] };
}

// ---- Divergence Detector (TD) -------------------------------------------------------------------------------------

/** Session cumulative delta at each bar; null from a bar without sides to the session's end (C2). */
export function sessionCvd(bars, sessionOf) {
  const out = nulls(bars.length); let key, acc = 0, ok = true;
  bars.forEach((b, i) => { const k = sessionOf(b.start); if (i === 0 || k !== key) { key = k; acc = 0; ok = true; } const s = sidesOf(b); if (!s) ok = false; else acc += s.delta; out[i] = ok ? acc : null; });
  return out;
}
/**
 * Deep Delta as the Divergence indicator (DEFINITIONS #divergence-detector "alternatives RSI(14) or Deep Delta"; TradeDesk's
 * reading, residuals batch 2): the session-cumulative delta of executions of at least `ddMin` contracts (core/deepdelta.mjs,
 * one size range [ddMin, ∞), each print) — the large-print CVD. A bar without trade sizes (history) or without sides makes
 * it null to the session's end (C2), as the session CVD.
 */
export function sessionDeepDelta(bars, tape, sessionOf, ddMin = 20) {
  const out = nulls(bars.length); if (!tape) return out;
  const r = deepDelta(bars, tape, { mode: 'ranges', input: 'volume', ranges: [{ enabled: true, min: ddMin, max: 0 }] });
  let key, acc = 0, ok = true;
  bars.forEach((b, i) => { const k = sessionOf(b.start); if (i === 0 || k !== key) { key = k; acc = 0; ok = true; } const c = r.series[0][i]; if (!c || b.noAggressor || b.history) ok = false; else acc += c.delta; out[i] = ok ? acc : null; });
  return out;
}
/**
 * Divergence Detector, TradeDesk version (DEFINITIONS #divergence-detector): confirmed Zig Zag swings (reversal in ticks);
 * each swing is compared with the previous swing of its kind at most maxBars earlier. Regular bearish: higher high with a
 * lower indicator (−1); bullish: lower low with a higher indicator (+1); hidden (option): lower high / higher indicator
 * (−2), higher low / lower indicator (+2). The signal is at swing 2's confirmation bar, never earlier.
 */
export function tdDivergences(bars, p, sessionOf, { tape = null, gaps = null } = {}) {
  const n = bars.length, signal = new Array(n).fill(0), marks = [];
  const ind = p.indicator === 'rsi' ? STUDYLIB.rsi.compute({ x: bars.map(b => b.close), p: { length: 14, smoothing: 'wilder' } }).rsi
    : p.indicator === 'deepdelta' ? sessionDeepDelta(bars, tape, sessionOf, p.ddMin) : sessionCvd(bars, sessionOf);
  const piv = zigzagPivots(bars, p.reversal); let prevH = null, prevL = null;
  for (const m of piv) {
    const prev = m.kind === 'high' ? prevH : prevL;
    if (prev && m.index - prev.index <= p.maxBars && ind[m.index] != null && ind[prev.index] != null && !spansGap(gaps, prev.index, m.index)) { // C7: never across a recording gap
      const dp = m.price - prev.price, di = ind[m.index] - ind[prev.index];
      const s = m.kind === 'high' ? (dp > 0 && di < 0 ? -1 : p.hidden && dp < 0 && di > 0 ? -2 : 0) : (dp < 0 && di > 0 ? 1 : p.hidden && dp > 0 && di < 0 ? 2 : 0);
      if (s && m.confirmedAt < n) { signal[m.confirmedAt] = s; marks.push({ index: m.index, tick: m.price, kind: s > 0 ? 'low' : 'high', confirmed: m.confirmedAt < n - 1, known: m.confirmedAt, from: prev.index, label: { 1: 'bull div', 2: 'hidden bull', '-1': 'bear div', '-2': 'hidden bear' }[s] + ' (vs ' + prev.price + 't)' }); }
    }
    if (m.kind === 'high') prevH = m; else prevL = m;
  }
  return { signal, ind, _marks: marks };
}

// ---- FVG Identifier and Gap Detector (TD) -------------------------------------------------------------------------

/**
 * FVG Identifier (DEFINITIONS #fvg-identifier): bullish at bar i when low[i] − high[i−2] ≥ minTicks: zone [high[i−2],
 * low[i]]; bearish when low[i−2] − high[i] ≥ minTicks. Mitigated when a later bar trades to the zone's midpoint; filled
 * when a later bar trades through the whole zone. Outputs: the newest open zone of each side and the open count.
 */
export function tdFairValueGaps(bars, p, gaps = null) {
  const n = bars.length, out = { bullTop: nulls(n), bullBottom: nulls(n), bearTop: nulls(n), bearBottom: nulls(n), count: nulls(n), mitigated: nulls(n) }, zones = []; let open = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (traded(b)) for (const z of open) {
      const mid = (z.top + z.bottom) / 2;
      if (z.kind === 'bull' ? b.low <= z.bottom : b.high >= z.top) { z.to = i; z.filled = true; z.label = 'FVG filled'; }
      else if (!z.mitigated && (z.kind === 'bull' ? b.low <= mid : b.high >= mid)) { z.mitigated = i; z.label = 'FVG 50 % mitigated'; }
    }
    open = open.filter(z => z.to == null);
    if (i >= 2 && traded(b) && traded(bars[i - 2]) && !spansGap(gaps, i - 2, i)) { // C7: no pattern across a recording gap
      const a = bars[i - 2], forming = i === n - 1 ? ' (forming)' : '';
      if (b.low - a.high >= p.minTicks) { const z = { from: i - 1, to: null, top: b.low, bottom: a.high, kind: 'bull', filled: false, mitigated: null, known: i, label: 'FVG' + forming }; zones.push(z); open.push(z); }
      else if (a.low - b.high >= p.minTicks) { const z = { from: i - 1, to: null, top: a.low, bottom: b.high, kind: 'bear', filled: false, mitigated: null, known: i, label: 'FVG' + forming }; zones.push(z); open.push(z); }
    }
    const bull = open.filter(z => z.kind === 'bull').pop(), bear = open.filter(z => z.kind === 'bear').pop();
    out.bullTop[i] = bull?.top ?? null; out.bullBottom[i] = bull?.bottom ?? null; out.bearTop[i] = bear?.top ?? null; out.bearBottom[i] = bear?.bottom ?? null;
    out.count[i] = open.length; out.mitigated[i] = open.filter(z => z.mitigated != null).length;
  }
  return { ...out, _zones: zones };
}
/**
 * Gap Detector, bar to bar (DEFINITIONS #gap-detector): gap up at bar i when low[i] − high[i−1] ≥ minTicks (zone
 * [high[i−1], low[i]]); gap down mirror. A later bar trading into the zone shrinks it to the part not traded; trading
 * through fills it. A gap found on the forming bar is provisional. Outputs: the newest open gap of each side (its
 * remaining part), its remaining share of the original and the open count.
 */
export function barGaps(bars, p, gaps = null) {
  const n = bars.length, out = { upTop: nulls(n), upBottom: nulls(n), dnTop: nulls(n), dnBottom: nulls(n), remaining: nulls(n), count: nulls(n) }, zones = []; let open = [], prev = null, prevI = -1;
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (traded(b)) {
      for (const z of open) {
        if (z.kind === 'up') { if (b.low <= z.bottom) { z.to = i; z.filled = true; } else if (b.low < z.top) z.top = b.low; }
        else { if (b.high >= z.top) { z.to = i; z.filled = true; } else if (b.high > z.bottom) z.bottom = b.high; }
        z.label = z.filled ? 'gap filled' : 'gap ' + Math.round((z.top - z.bottom) / z.size * 100) + '%';
      }
      open = open.filter(z => z.to == null);
      if (prev && !spansGap(gaps, prevI, i)) { // C7: a recording gap is missing data, not a price gap
        const forming = i === n - 1 ? ' (forming)' : '';
        if (b.low - prev.high >= p.minTicks) { const z = { from: i, to: null, top: b.low, bottom: prev.high, size: b.low - prev.high, kind: 'up', filled: false, known: i, label: 'gap 100%' + forming }; zones.push(z); open.push(z); }
        else if (prev.low - b.high >= p.minTicks) { const z = { from: i, to: null, top: prev.low, bottom: b.high, size: prev.low - b.high, kind: 'down', filled: false, known: i, label: 'gap 100%' + forming }; zones.push(z); open.push(z); }
      }
      prev = b; prevI = i;
    }
    const up = open.filter(z => z.kind === 'up').pop(), dn = open.filter(z => z.kind === 'down').pop(), newest = open[open.length - 1];
    out.upTop[i] = up?.top ?? null; out.upBottom[i] = up?.bottom ?? null; out.dnTop[i] = dn?.top ?? null; out.dnBottom[i] = dn?.bottom ?? null;
    out.remaining[i] = newest ? (newest.top - newest.bottom) / newest.size * 100 : null; out.count[i] = open.length;
  }
  return { ...out, _zones: zones };
}

// ---- Session Imbalance --------------------------------------------------------------------------------------------

/**
 * Session Imbalance (DEFINITIONS #session-imbalance): the footprint's diagonal imbalance rule (core/orderflow.mjs
 * `imbalances`) on the session's cumulative per-price rows (bars without sides left out and counted); session delta
 * ratio = (ask − bid) ÷ (ask + bid) of those rows. Developing through the session (zones may appear and disappear),
 * final at its end. `zero`: how an empty opposite row is judged (TradeDesk's session version: skip, so the profile's edge
 * row has no comparison; the footprint's rule names minimum / any).
 */
export function sessionImbalances(bars, p, segmentOf) {
  const n = bars.length, out = { ratio: nulls(n), buyRows: nulls(n), sellRows: nulls(n), stackedBuy: nulls(n), stackedSell: nulls(n), unsided: nulls(n) }, zones = [];
  let key, rows = null, first = 0, ask = 0, bid = 0, unsided = 0, live = [];
  const finish = (last, final) => { for (const z of live) { z.to = last; if (final) z.label = z.label.replace(' (developing)', ''); } };
  bars.forEach((b, i) => {
    const k = segmentOf(b.start);
    if (i === 0 || k !== key) { if (rows) finish(i - 1, true); key = k; rows = new Map(); first = i; ask = bid = 0; unsided = 0; live = []; }
    if (traded(b)) {
      if (!sidesOf(b) || !hasRows(b)) unsided++; // no sides, or volume not placed at prices: left out (counted)
      else for (const [t, r] of b.fp) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; bid += r[0]; ask += r[1]; }
    }
    const imb = imbalances(rows, p.ratio, p.minVolume, 1, p.stack, { zero: p.zero });
    out.ratio[i] = ask + bid > 0 ? (ask - bid) / (ask + bid) : null; out.buyRows[i] = imb.buy.size; out.sellRows[i] = imb.sell.size;
    out.stackedBuy[i] = imb.stackedBuy.length; out.stackedSell[i] = imb.stackedSell.length; out.unsided[i] = unsided;
    // Drawn zones: this session's stacked runs as they are now (developing; replaced each bar), final at the session end.
    for (const z of live) zones.splice(zones.indexOf(z), 1);
    const ratio = out.ratio[i] == null ? '' : ' · ratio ' + out.ratio[i].toFixed(3);
    live = [...imb.stackedBuy.map(([lo, hi]) => ({ lo, hi, kind: 'bull', what: 'session buy imb' })), ...imb.stackedSell.map(([lo, hi]) => ({ lo, hi, kind: 'bear', what: 'session sell imb' }))]
      .map(z => ({ from: first, to: i, top: z.hi, bottom: z.lo, kind: z.kind, filled: false, known: i, label: z.what + ratio + (unsided ? ' · ' + unsided + ' bar(s) without sides left out' : '') + ' (developing)' }));
    zones.push(...live);
  });
  return { ...out, _zones: zones };
}

// ---- Shift Candle -------------------------------------------------------------------------------------------------

/**
 * Shift Candle (DEFINITIONS #shift-candle): the K bars before bar i all close in one direction with delta of the same
 * sign; bar i closes the other way with delta of the other sign, |delta| ≥ mult × the run's mean |delta|, and (option
 * `beyond`) closes beyond the previous bar's high (bullish) / low (bearish). +1 bullish, −1 bearish, 0 none; null when
 * bar i or a run bar has unknown sides (never qualifies, never belongs to a run).
 */
export function shiftCandles(bars, p, gaps = null) {
  const n = bars.length, signal = nulls(n), marks = [], K = p.run;
  const dirOf = b => sign(b.close - b.open);
  for (let i = K; i < n; i++) {
    const b = bars[i], s = sidesOf(b); if (!s || !traded(b)) continue;
    if (spansGap(gaps, i - K, i)) continue; // C7: the run and the shift bar must lie wholly after a recording gap
    let d = null, sum = 0, ok = true;
    for (let k = i - K; k < i; k++) {
      const x = bars[k], sx = sidesOf(x); if (!sx || !traded(x)) { ok = false; break; }
      const dk = dirOf(x); if (d === null) d = dk;
      if (dk === 0 || dk !== d || sign(sx.delta) !== d) { d = 0; }
      sum += Math.abs(sx.delta);
    }
    if (!ok) continue;
    signal[i] = 0;
    if (!d) continue;
    const prev = bars[i - 1];
    if (dirOf(b) === -d && sign(s.delta) === -d && Math.abs(s.delta) >= p.mult * sum / K && (!p.beyond || (d < 0 ? b.close > prev.high : b.close < prev.low))) {
      signal[i] = -d; marks.push({ index: i, tick: d < 0 ? b.low : b.high, kind: d < 0 ? 'low' : 'high', confirmed: i < n - 1, known: i, label: (d < 0 ? 'shift ▲' : 'shift ▼') + (i === n - 1 ? ' (forming)' : '') });
    }
  }
  return { signal, _marks: marks };
}

// ---- Swing legs (E04), Volume Swing ---------------------------------------------------------------------------------

/**
 * Reversal threshold of a Zig Zag swing (E04 item 3): ticks; percent of the swing's price; or mult × ATR(atrLength, Wilder)
 * of the same bars at the swing bar (no swing can be confirmed while that ATR is warming up).
 * @returns {number | ((price: number, index: number) => number)}
 */
export function reversalOf(bars, mode, value, atrLength = 14) {
  if (mode === 'percent') return ext => ext * value / 100;
  if (mode === 'atr') { const atr = trueRangeAtr(bars, atrLength); return (_, at) => atr[at] == null ? Infinity : value * atr[at]; }
  return value;
}
/**
 * Swing legs (E04): legs between confirmed Zig Zag swings — the bars after one swing bar up to and including the next swing
 * bar (whole bars: the swing bar's volume belongs to the leg it ends); the newest leg after the last confirmed swing is
 * developing. Each leg carries its start and end swing (with the bar that confirmed it).
 */
export function swingLegs(bars, rev) {
  const piv = zigzagPivots(bars, rev), legs = [];
  for (let k = 0; k + 1 < piv.length; k++) legs.push({ a: piv[k].index + 1, b: piv[k + 1].index, from: piv[k], to: piv[k + 1], developing: false });
  if (piv.length && piv[piv.length - 1].index + 1 <= bars.length - 1) legs.push({ a: piv[piv.length - 1].index + 1, b: bars.length - 1, from: piv[piv.length - 1], to: null, developing: true });
  return { pivots: piv, legs };
}
/**
 * Statistics of a leg (Volume Swing and the E04 leg label): volume; delta (null when any bar's sides are unknown — then
 * partial, with the known part); duration in seconds from its first bar's start to its last bar's last trade; ticks between
 * its start swing and its end swing (a developing leg: its extreme so far); volume per tick. C7 (DEFINITIONS #c7-final):
 * a leg holding a bar that follows a recording gap (`gaps`, barGapFlags; its first bar included — the gap then lies
 * between the swing bar and it) has unknown volume, delta and volume per tick (`gap` true); duration and travel stay.
 */
export function legStats(bars, leg, gaps = null) {
  let volume = 0, known = 0, partial = false, hi = -Infinity, lo = Infinity, gap = false;
  for (let i = leg.a; i <= leg.b; i++) { const b = bars[i]; if (gaps?.[i]) gap = true; volume += b.volume || 0; const s = sidesOf(b); if (s) known += s.delta; else if (traded(b)) partial = true; if (traded(b)) { hi = Math.max(hi, b.high); lo = Math.min(lo, b.low); } }
  const startUs = bars[leg.a]?.start, last = bars[leg.b], endUs = last ? Math.max(last.start, last.end || 0) : startUs;
  const endPrice = leg.to ? leg.to.price : leg.from.kind === 'low' ? hi : lo;
  const ticks = Number.isFinite(endPrice) ? Math.abs(endPrice - leg.from.price) : null;
  if (gap) return { volume: null, delta: null, knownDelta: null, partial: false, gap: true, seconds: startUs == null ? null : (endUs - startUs) / 1e6, ticks, perTick: null, endPrice: Number.isFinite(endPrice) ? endPrice : null };
  return { volume, delta: partial ? null : known, knownDelta: known, partial, gap: false, seconds: startUs == null ? null : (endUs - startUs) / 1e6, ticks, perTick: ticks ? volume / ticks : null, endPrice: Number.isFinite(endPrice) ? endPrice : null };
}
export const legLabel = st => st.gap ? 'recording gap: V and Δ unknown · ' + (st.seconds == null ? '—' : Math.round(st.seconds) + 's') + ' · ' + (st.ticks ?? '—') + 't' : 'V ' + st.volume + ' · Δ ' + (st.delta == null ? (st.partial ? 'partial ' + (st.knownDelta >= 0 ? '+' : '') + st.knownDelta : '—') : (st.delta >= 0 ? '+' : '') + st.delta) + ' · ' + (st.seconds == null ? '—' : Math.round(st.seconds) + 's') + ' · ' + (st.ticks ?? '—') + 't' + (st.perTick == null ? '' : ' · ' + st.perTick.toFixed(2) + '/t');
/** Volume Swing (DEFINITIONS #volume-swing): per E04 leg; the developing leg provisional. */
export function volumeSwingLegs(bars, p, gaps = null) {
  const n = bars.length, keys = ['legVolume', 'legDelta', 'lastVolume', 'lastDelta', 'lastTicks', 'lastPerTick'], out = Object.fromEntries(keys.map(k => [k, nulls(n)]));
  const { pivots, legs } = swingLegs(bars, reversalOf(bars, p.mode, p.mode === 'ticks' ? p.reversal : p.mode === 'percent' ? p.percent : p.atrMult, p.atrLength));
  // Outputs at bar i from the swings confirmed by bar i only (the leg structure as it was known then).
  let k = 0; const known = [];
  for (let i = 0; i < n; i++) {
    while (k < pivots.length && pivots[k].confirmedAt <= i) known.push(pivots[k++]);
    if (!known.length) continue;
    const lastP = known[known.length - 1];
    if (lastP.index + 1 <= i) { const s = legStats(bars, { a: lastP.index + 1, b: i, from: lastP, to: null }, gaps); out.legVolume[i] = s.volume; out.legDelta[i] = s.delta; }
    if (known.length >= 2) { const s = legStats(bars, { a: known[known.length - 2].index + 1, b: lastP.index, from: known[known.length - 2], to: lastP }, gaps); out.lastVolume[i] = s.volume; out.lastDelta[i] = s.delta; out.lastTicks[i] = s.ticks; out.lastPerTick[i] = s.perTick; }
  }
  const marks = legs.map(l => { const s = legStats(bars, l, gaps), at = l.to ? l.to.index : (l.from.kind === 'low' ? argExt(bars, l.a, l.b, 1) : argExt(bars, l.a, l.b, -1));
    return { index: at, tick: s.endPrice ?? bars[at].close, kind: (l.to ? l.to.kind : l.from.kind === 'low' ? 'high' : 'low'), confirmed: !l.developing, known: l.to ? l.to.confirmedAt : n - 1, label: legLabel(s) + (l.developing ? ' (developing)' : ''), stats: s }; });
  return { ...out, _marks: marks, _legs: legs.map(l => ({ a: l.a, b: l.b, from: l.from, to: l.to, developing: l.developing })) };
}
const argExt = (bars, a, b, s) => { let best = a; for (let i = a; i <= b; i++) if (s > 0 ? bars[i].high > bars[best].high : bars[i].low < bars[best].low) best = i; return best; };

// ---- Imbalance Rejector -------------------------------------------------------------------------------------------

/**
 * Imbalance Rejector (DEFINITIONS #imbalance-rejector): stacked imbalance zones per bar (the footprint rule). A buy zone
 * (support): once a later bar trades into it, the touch bar and the next `within` bars are watched — a close above the
 * zone's high is a rejection (+1 at that bar), a close below its low first is a failure (the zone ends); neither: the watch
 * ends and a later touch starts a new one. Sell zones mirror (−1).
 */
export function imbalanceRejections(bars, p) {
  const n = bars.length, signal = nulls(n), active = nulls(n), zones = [], marks = []; let live = [];
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    if (traded(b)) {
      signal[i] = 0;
      for (const z of live) {
        const up = z.kind === 'bull';
        if (z.watch == null && b.low <= z.top && b.high >= z.bottom) z.watch = 0;
        if (z.watch == null) continue;
        if (up ? b.close < z.bottom : b.close > z.top) { z.to = i; z.filled = true; z.label = 'imbalance zone failed'; z.watch = null; continue; }
        if (up ? b.close > z.top : b.close < z.bottom) { if (signal[i] === 0) signal[i] = up ? 1 : -1; z.rejections++; z.label = 'rejected ×' + z.rejections; marks.push({ index: i, tick: up ? b.low : b.high, kind: up ? 'low' : 'high', confirmed: i < n - 1, known: i, label: 'rejection' + (i === n - 1 ? ' (forming)' : '') }); z.watch = null; continue; }
        if (++z.watch > p.within) z.watch = null;
      }
      live = live.filter(z => z.to == null);
      if (b.fp instanceof Map && b.fp.size && sidesOf(b)) {
        const imb = imbalances(b.fp, p.ratio, p.minVolume, 1, p.stack);
        for (const [lo, hi] of imb.stackedBuy) { const z = { from: i, to: null, top: hi, bottom: lo, kind: 'bull', filled: false, known: i, label: 'buy imbalance zone', watch: null, rejections: 0 }; zones.push(z); live.push(z); }
        for (const [lo, hi] of imb.stackedSell) { const z = { from: i, to: null, top: hi, bottom: lo, kind: 'bear', filled: false, known: i, label: 'sell imbalance zone', watch: null, rejections: 0 }; zones.push(z); live.push(z); }
        if (live.length > p.keep) { for (const z of live.slice(0, live.length - p.keep)) { z.to = i; z.label += ' (dropped: oldest)'; } live = live.slice(-p.keep); }
      }
    }
    active[i] = live.length;
  }
  return { signal, active, _zones: zones, _marks: marks };
}

// ---- registry -----------------------------------------------------------------------------------------------------

const REV = { mode: O(['ticks', 'percent', 'atr'], 'ticks'), reversal: P(1, 100000, 20, true), percent: P(0.01, 50, 0.1), atrMult: P(0.1, 100, 3), atrLength: P(1, 500, 14, true) };
/** Own-definition studies (same shape as STUDYLIB entries; see the header). */
export const OWN_STUDIES = {
  tdeffort: { label: 'TD Effort zones (TradeDesk definition)', place: 'pane', input: 'bars', priceMarks: true, histogram: ['z'],
    outputs: [['z', 'Effort z (÷ mean of previous N)'], ['avg', 'Effort average (EMA of effort)'], ['effort', 'Effort (volume per tick of body)'], ['dir', 'Direction (+1 buy, −1 sell, 0 none)']],
    units: { z: 'none', avg: 'none', effort: 'none', dir: 'none' }, levels: [1, 2],
    params: { length: P(2, 500, 20, true), zMin: P(0.1, 100, 2), share: P(0, 1, 0.2), avgLength: P(1, 500, 20, true), keep: P(1, 100, 10, true) },
    warmup: p => p.length, compute: ({ bars, p, market, sessionOf }) => effortZones(bars, p, barGapFlags(bars, market, sessionOf)) },
  tdorp: { label: 'TD Opening Range Projections (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['orHigh', 'OR high'], ['orLow', 'OR low'], ['up1', 'Up q1'], ['up2', 'Up q2'], ['up3', 'Up q3'], ['dn1', 'Down q1'], ['dn2', 'Down q2'], ['dn3', 'Down q3'],
      ['pAbove', 'Sessions that broke above (%)'], ['pBelow', 'Sessions that broke below (%)'], ['pBoth', 'Sessions that broke both (%)'], ['sessions', 'Earlier sessions used']],
    units: { orHigh: 'level', orLow: 'level', up1: 'level', up2: 'level', up3: 'level', dn1: 'level', dn2: 'level', dn3: 'level', pAbove: 'none', pBelow: 'none', pBoth: 'none', sessions: 'count' },
    params: { minutes: O(['15', '30', '60'], '30'), sessions: P(1, 250, 60, true), minSessions: P(1, 250, 20, true), q1: P(1, 99, 50), q2: P(1, 99, 75), q3: P(1, 99, 90), earlyClose: O(['skip', 'include'], 'skip') },
    warmup: () => 0, compute: ({ bars, p, exchange }) => openingRangeProjections(bars, { ...p, minutes: Number(p.minutes) }, exchange) },
  tdagap: { label: 'Auction Gap Tracker (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['prevClose', 'Previous close (gap reference)'], ['open', 'Session open'], ['gap', 'Gap (open − previous close)'], ['fillPct', 'Fill %'], ['filled', 'Filled (1) or not (0)'], ['histFill', 'Past same-direction gaps ≥ this size filled (%)']],
    units: { prevClose: 'level', open: 'level', gap: 'distance', fillPct: 'none', filled: 'none', histFill: 'none' },
    params: { basis: O(['rth', 'eth'], 'rth'), minTicks: P(1, 100000, 4, true), history: P(1, 500, 60, true) },
    warmup: () => 0, compute: ({ bars, p, sessionOf, exchange, market }) => auctionGaps(bars, p, sessionOf, exchange, barGapFlags(bars, market, sessionOf)) },
  tdconfluence: { label: 'Confluence Identifier (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['price', 'Strongest confluence (price)'], ['score', 'Its score (distinct source types)'], ['count', 'Confluences'], ['confirmed', 'Confirmed (1) or provisional (0)']],
    units: { price: 'level', score: 'count', count: 'count', confirmed: 'none' },
    params: { tolerance: P(0, 1000, 4, true), minTypes: P(2, 20, 3, true), prior: P(0, 1, 1, true), profile: P(0, 1, 1, true), naked: P(0, 1, 1, true), ib: P(0, 1, 1, true), ibMinutes: P(1, 240, 60, true), vwap: P(0, 1, 1, true), dpoc: P(0, 1, 1, true), orp: P(0, 1, 1, true), gamma: P(0, 1, 1, true) },
    warmup: () => 0, compute: ({ bars, p, sessionOf, exchange, market }) => confluence(bars, p, sessionOf, exchange, market?.confluenceGamma ?? null, barGapFlags(bars, market, sessionOf)) },
  tddiv: { label: 'Divergence Detector — Zig Zag swings vs session CVD, RSI or Deep Delta (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['signal', 'Signal at swing 2 confirmation (+1 bull, −1 bear, ±2 hidden)'], ['ind', 'Indicator (session CVD, RSI or session Deep Delta)']],
    units: { signal: 'none', ind: 'none' },
    params: { reversal: P(1, 100000, 20, true), indicator: O(['cvd', 'rsi', 'deepdelta'], 'cvd'), maxBars: P(2, 5000, 50, true), hidden: P(0, 1, 0, true), ddMin: P(1, 1e6, 20, true) },
    warmup: () => 0, compute: ({ bars, p, sessionOf, tape, market }) => tdDivergences(bars, p, sessionOf, { tape, gaps: barGapFlags(bars, market, sessionOf) }) },
  tdfvg: { label: 'FVG Identifier — with 50 % mitigation (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['bullTop', 'Newest open bullish FVG — top'], ['bullBottom', 'Newest open bullish FVG — bottom'], ['bearTop', 'Newest open bearish FVG — top'], ['bearBottom', 'Newest open bearish FVG — bottom'], ['count', 'Open FVGs'], ['mitigated', 'Open FVGs mitigated 50 %']],
    units: { bullTop: 'level', bullBottom: 'level', bearTop: 'level', bearBottom: 'level', count: 'count', mitigated: 'count' },
    params: { minTicks: P(1, 100000, 1, true) }, warmup: () => 2, compute: ({ bars, p, market, sessionOf }) => tdFairValueGaps(bars, p, barGapFlags(bars, market, sessionOf)) },
  tdgap: { label: 'Gap Detector — bar to bar, remaining part (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['upTop', 'Newest open gap up — top'], ['upBottom', 'Newest open gap up — bottom'], ['dnTop', 'Newest open gap down — top'], ['dnBottom', 'Newest open gap down — bottom'], ['remaining', 'Newest gap remaining (%)'], ['count', 'Open gaps']],
    units: { upTop: 'level', upBottom: 'level', dnTop: 'level', dnBottom: 'level', remaining: 'none', count: 'count' },
    params: { minTicks: P(1, 100000, 1, true) }, warmup: () => 1, compute: ({ bars, p, market, sessionOf }) => barGaps(bars, p, barGapFlags(bars, market, sessionOf)) },
  tdsessimb: { label: 'Session Imbalance (TradeDesk definition)', place: 'pane', input: 'bars', priceMarks: true,
    outputs: [['ratio', 'Session delta ratio (ask − bid) ÷ (ask + bid)'], ['buyRows', 'Buy imbalance rows'], ['sellRows', 'Sell imbalance rows'], ['stackedBuy', 'Stacked buy zones'], ['stackedSell', 'Stacked sell zones'], ['unsided', 'Bars without sides left out']],
    units: { ratio: 'none', buyRows: 'count', sellRows: 'count', stackedBuy: 'count', stackedSell: 'count', unsided: 'count' }, levels: [0],
    params: { ratio: P(1.1, 20, 3), minVolume: P(0, 1e7, 50, true), stack: P(2, 20, 3, true), zero: O(['skip', 'minimum', 'any'], 'skip') },
    warmup: () => 0, compute: ({ bars, p, sessionOf, segmentOf }) => sessionImbalances(bars, p, segmentOf || sessionOf) },
  tdshift: { label: 'Shift Candle (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['signal', 'Shift candle (+1 bullish, −1 bearish)']], units: { signal: 'none' },
    params: { run: P(1, 50, 3, true), mult: P(0, 100, 1.5), beyond: P(0, 1, 1, true) }, warmup: p => p.run, compute: ({ bars, p, market, sessionOf }) => shiftCandles(bars, p, barGapFlags(bars, market, sessionOf)) },
  tdswing: { label: 'Swing Point — fractal 2/2 (TradeDesk definition)', place: 'overlay', input: 'bars', steps: true,
    outputs: [['high', 'Last confirmed swing high'], ['low', 'Last confirmed swing low'], ['provHigh', 'Provisional swing high'], ['provLow', 'Provisional swing low']],
    units: { high: 'level', low: 'level', provHigh: 'level', provLow: 'level' },
    params: { left: P(1, 50, 2, true), right: P(1, 50, 2, true), lines: P(0, 1, 0, true) }, warmup: p => p.left + p.right,
    compute: ({ bars, p }) => {
      const r = swingPoints(bars, p.left, p.right);
      if (p.lines) r._zones = r._marks.filter(m => m.confirmed).map(m => { let to = null; for (let j = m.known + 1; j < bars.length; j++) if (traded(bars[j]) && (m.kind === 'high' ? bars[j].high > m.tick : bars[j].low < m.tick)) { to = j; break; }
        return { from: m.index, to, top: m.tick, bottom: m.tick, kind: m.kind === 'high' ? 'bear' : 'bull', filled: to != null, known: m.known, label: '' }; });
      return r;
    } },
  tdvolswing: { label: 'Volume Swing — volume, delta, duration and travel per Zig Zag leg (TradeDesk definition)', place: 'pane', input: 'bars', priceMarks: true,
    outputs: [['legVolume', 'Developing leg volume (provisional)'], ['legDelta', 'Developing leg delta'], ['lastVolume', 'Last completed leg volume'], ['lastDelta', 'Last completed leg delta'], ['lastTicks', 'Last completed leg travel'], ['lastPerTick', 'Last completed leg volume per tick']],
    units: { legVolume: 'volume', legDelta: 'volume', lastVolume: 'volume', lastDelta: 'volume', lastTicks: 'distance', lastPerTick: 'none' },
    params: REV, warmup: () => 0, compute: ({ bars, p, market, sessionOf }) => volumeSwingLegs(bars, p, barGapFlags(bars, market, sessionOf)) },
  tdimbrej: { label: 'Imbalance Rejector (TradeDesk definition)', place: 'overlay', input: 'bars',
    outputs: [['signal', 'Rejection (+1 at a buy zone, −1 at a sell zone)'], ['active', 'Active zones']], units: { signal: 'none', active: 'count' },
    params: { ratio: P(1.1, 20, 3), minVolume: P(0, 1e7, 5, true), stack: P(2, 20, 3, true), within: P(1, 50, 3, true), keep: P(1, 500, 50, true) },
    warmup: () => 0, compute: ({ bars, p }) => imbalanceRejections(bars, p) },
};

/**
 * Step 11a: own flow studies (DEFINITIONS #flow; src/core/ownflow.mjs), a registry of their own (resolved by studyDef and
 * the chart's 'lib:<id>' types like OWN_STUDIES). They read the desk's market store (tape, heat columns, hub signals)
 * passed by the chart as `market`, not the bars alone: without one (rules, offline) their outputs are null with
 * `_status`, and a market lacking the data they need makes them report "unavailable: needs …" (C2). Never 0 for unknown.
 */
export const OWN_FLOW_STUDIES = {
  tdpace: { label: 'TD Pace & Pressure — tape, aggressor sides as supplied (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, priceMarks: true, histogram: ['I'], levels: [2, 0.75, -0.75, -2],
    outputs: [['I', 'Intensity r ÷ baseline, signed by pressure'], ['P', 'Pressure (buy − sell) ÷ (buy + sell)'], ['r', 'Rate (contracts per second)'], ['b', 'Baseline rate (median)']],
    units: { I: 'none', P: 'none', r: 'none', b: 'none' },
    params: { window: P(2, 120, 10, true), baseline: P(5, 240, 30, true), baselineMin: P(1, 120, 10, true), accel: P(1, 20, 2), rise: P(1, 10, 1.5), slow: P(0.05, 1, 0.75), follow: P(5, 600, 60, true),
      ext: P(0, 50, 1, true), absTicks: P(0, 50, 2, true), minPressure: P(0, 1, 0.3), breakTicks: P(1, 50, 2, true), expiry: P(1, 480, 60, true), auctions: O(['include', 'exclude'], 'include') },
    warmup: () => 0, compute: tdPaceStudy },
  tdsprint: { label: 'Volume/Delta Sprint — 10 s bursts against the trailing median (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, priceMarks: true, histogram: ['D'],
    outputs: [['V', 'Volume over the window'], ['D', 'Delta over the window (buy − sell)'], ['medV', 'Median volume (trailing)'], ['medD', 'Median |delta| (trailing)']],
    units: { V: 'volume', D: 'volume', medV: 'volume', medD: 'volume' },
    params: { window: P(2, 120, 10, true), baseline: P(5, 240, 30, true), baselineMin: P(1, 120, 10, true), mult: P(1, 20, 3), rearm: P(0.1, 10, 1), auctions: O(['include', 'exclude'], 'include') },
    warmup: () => 0, compute: tdSprintStudy },
  tdspeed: { label: 'Speed of Tape — units per second of each bar (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, histogram: ['speed'],
    outputs: [['speed', 'Units per second']], units: { speed: 'none' }, params: { unit: O(['prints', 'contracts', 'orders'], 'prints'), auctions: O(['include', 'exclude'], 'include') },
    warmup: () => 0, compute: tdSpeedStudy },
  tdspeedi: { label: 'Speed of Tape (Instant) — last 1 s at each 250 ms, burst ≥ trailing p95 (TradeDesk definition)', place: 'pane', input: 'bars', flow: true,
    outputs: [['instant', 'Instant speed at the bar\'s last sample'], ['p95', 'Trailing 30-min p95'], ['peak', 'Highest sample in the bar']], units: { instant: 'none', p95: 'none', peak: 'none' },
    params: { unit: O(['prints', 'contracts', 'orders'], 'prints'), auctions: O(['include', 'exclude'], 'include') }, warmup: () => 0, compute: tdSpeedInstantStudy },
  tdstops: { label: 'Stop Spotter — sweeps through stop pools, inferred (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, priceMarks: true, histogram: ['runs'],
    outputs: [['runs', 'Qualified runs (contracts, + buy / − sell)'], ['p95', 'Session sweep-size p95 at the sweep']], units: { runs: 'volume', p95: 'volume' },
    params: { beyond: P(1, 50, 1, true), near: P(0, 50, 2, true), pct: P(50, 99.9, 95), minSweeps: P(1, 1000, 20, true), follow: P(1, 600, 30, true), ibMinutes: P(1, 240, 60, true), swingLeft: P(1, 20, 2, true), swingRight: P(1, 20, 2, true), showAll: P(0, 1, 0, true) },
    warmup: () => 0, compute: tdStopStudy },
  tdicestop: { label: 'TD Cumulative Iceberg / Stop series — inferred, with correction rebooking (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, histogram: ['iceInc', 'stopInc'],
    outputs: [['iceCum', 'Cumulative iceberg (+ bid, − ask)'], ['stopCum', 'Cumulative stop runs (+ buy, − sell)'], ['iceInc', 'Iceberg increment in the bar'], ['stopInc', 'Stop-run increment in the bar']],
    units: { iceCum: 'volume', stopCum: 'volume', iceInc: 'volume', stopInc: 'volume' },
    params: { reset: O(['session', 'none', 'anchor'], 'session'), anchor: { text: 'anchor', default: '' }, increments: P(0, 1, 0, true) },
    warmup: () => 0, compute: a => tdIceStopStudy({ ...a, p: { ...a.p, anchorUs: a.p.reset === 'anchor' && a.p.anchor ? anchorToUs(a.p.anchor, a.exchange || 'CME') : null } }) },
  tdwall: { label: 'TD Wall — MBP-inferred resting walls (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, priceMarks: true,
    outputs: [['active', 'Confirmed walls active'], ['bidThr', 'Bid wall threshold (newest)'], ['askThr', 'Ask wall threshold (newest)']], units: { active: 'count', bidThr: 'volume', askThr: 'volume' },
    params: { k: P(1, 50, 5), floor: P(1, 1e6, 50, true), persist: P(1, 600, 10, true), maxDist: P(1, 200, 10, true), hold: P(1, 100, 4, true), pullShare: P(0.01, 1, 0.25), levels: P(1, 50, 10, true), expire: P(1, 3600, 60, true) },
    warmup: () => 0, compute: tdWallStudy },
  tdreload: { label: 'TD Reload — MBP-inferred removal and reload bands (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, priceMarks: true, histogram: ['pulled'],
    outputs: [['reloads', 'Reloads in the bar'], ['pulled', 'Pulled contracts in the bar'], ['threshold', 'Pull threshold (newest)']], units: { reloads: 'count', pulled: 'volume', threshold: 'volume' },
    params: { range: P(1, 200, 20, true), threshold: P(0, 1e7, 0, true), autoFloor: P(1, 1e6, 20, true), autoMult: P(0.1, 50, 3), autoMinutes: P(1, 120, 5, true), lookback: P(0.25, 10, 1), window: P(0.5, 120, 5), fraction: P(0.05, 2, 0.5),
      bands: P(1, 20, 2, true), bandWindow: P(5, 3600, 60, true), through: P(1, 50, 2, true), trend: P(0, 1, 0, true) },
    warmup: () => 0, compute: tdReloadStudy },
  tdscan: { label: 'TD Liquidity Scan — weighted bid vs ask depth, MBP-inferred (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, histogram: ['diff'],
    outputs: [['B', 'Bid (smoothed, or % of reference)'], ['A', 'Ask (smoothed, or % of reference)'], ['diff', 'Difference B − A (smoothed)'], ['ratio', 'Ratio B ÷ (B + A)']], units: { B: 'none', A: 'none', diff: 'none', ratio: 'none' },
    params: { depth: P(1, 100, 10, true), weighting: O(['linear', 'flat', 'exponential'], 'linear'), halfLife: P(0.5, 100, 5), smoothing: P(1, 200, 8, true), reference: O(['peak', 'last'], 'peak'), show: O(['size', 'percent'], 'size'), minAge: P(0, 3600, 0) },
    warmup: () => 0, compute: tdScanStudy },
  tdtracker: { label: 'TD Liquidity Tracker — near-market depth ÷ its trailing median (TradeDesk definition)', place: 'pane', input: 'bars', flow: true, levels: [0.5, 1, 1.5],
    outputs: [['d', 'Depth ratio d'], ['depth', 'Depth within ±near ticks of mid']], units: { d: 'none', depth: 'volume' },
    params: { near: P(1, 100, 10, true), trailing: P(5, 240, 30, true), minMinutes: P(1, 120, 10, true), thin: P(0.01, 1, 0.5), thick: P(1, 20, 1.5), hold: P(1, 600, 5, true), columns: O(['250ms', '2s'], '250ms') },
    warmup: () => 0, compute: tdTrackerStudy },
};
