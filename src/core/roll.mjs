// Contract roll calendar, roll rules and continuous series (sessions step 10b: PROJECT F18.03 rollover, the batch's
// "F18.04 contract roll calendar", F07.03 roll transforms; rules in docs/SESSIONS.md#rolls). Pure; not a replay-engine
// source. A continuous series is a labelled view built from actual-contract bars: it never replaces an actual contract's
// depth, tape or footprint, every bar keeps its contract, and each roll records its reference prices and adjustment.

import { MONTHS, parseFutureSymbol } from './instrument.mjs';
import { SERIES, RULE_TEXT, estimateLastTradeDate } from './reference.mjs';
import { shiftDate } from './calendar.mjs';

const pad = n => String(n).padStart(2, '0');
const weekday = d => new Date(Date.parse(d + 'T12:00:00Z')).getUTCDay();
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Business-day test for a product: weekdays that the exchange calendar does not mark closed or merged (a merged holiday is
 * not a trade date). Without a calendar: weekdays (stated by callers). Dates the calendar does not cover are weekdays.
 */
/** @param {any} cal @param {string} exchange @param {string} root @returns {(d: string) => boolean} */
export function businessDayTest(cal, exchange, root) {
  const g = cal?.groupFor(exchange, root)?.id;
  return d => { const w = weekday(d); if (w === 0 || w === 6) return false; const e = g ? cal.entry(g, d) : null; return !(e && (e.status === 'closed' || e.status === 'merged')); };
}
/** n business days from d (n < 0 backwards; d itself not counted). */
export function addBusinessDays(d, n, isBd) { let c = d, k = 0; const step = n < 0 ? -1 : 1; while (k < Math.abs(n)) { c = shiftDate(c, step); if (isBd(c)) k++; } return c; }
const nextOrSameBd = (d, isBd) => { let c = d; for (let i = 0; i < 10 && !isBd(c); i++) c = shiftDate(c, 1); return c; };
const prevOrSameBd = (d, isBd) => { let c = d; for (let i = 0; i < 10 && !isBd(c); i++) c = shiftDate(c, -1); return c; };

/**
 * TradeDesk's default roll rule per product family (labelled TradeDesk's own; the user can change it):
 * equity index: 8 calendar days before the last trading day (CME's equity "roll date", the Thursday of the week before
 * the expiry week); rates, metals, grains (physical delivery with a first notice day before expiry): 2 business days
 * before the estimated first notice day; energy, FX, crypto and others: 5 business days before the last trading day.
 */
/** @param {string} root @returns {any} */
export function defaultRollRule(root) {
  const rule = SERIES[root]?.rule;
  if (rule === 'third-friday' && root !== 'FGBL') return { kind: 'date', days: 8, unit: 'calendar', from: 'expiry' };
  if (['last-bd', 'treasury-7bd', 'third-last-bd', 'bd-before-15th'].includes(rule)) return { kind: 'date', days: 2, unit: 'business', from: 'first-notice' };
  return { kind: 'date', days: 5, unit: 'business', from: 'expiry' };
}
export function ruleText(r) {
  if (r.kind === 'volume' || r.kind === 'oi') return 'when the next contract\'s daily ' + (r.kind === 'oi' ? 'open interest' : 'volume') + ' exceeds the current one\'s on ' + (r.confirm || 1) + ' completed trade date(s) in a row; effective the next trade date (forced at the last trading day)';
  return r.days + ' ' + (r.unit === 'calendar' ? 'calendar' : 'business') + ' day(s) before the ' + (r.from === 'first-notice' ? 'estimated first notice day (last business day of the month before the contract month)' : 'last trading day') + (r.unit === 'calendar' ? ' (a non-business day moves to the next business day)' : '');
}

/** The product's listed contracts on its cycle from (year, month) on, n of them: { symbol, year, month, code }. */
export function cycleContracts(root, fromYear, fromMonth, n) {
  const cyc = SERIES[root]?.cycle; if (!cyc) return [];
  const out = []; let y = fromYear, m = fromMonth;
  for (let k = 0; out.length < n && k < 240; k++) { const code = MONTHS[m - 1]; if (cyc.includes(code)) out.push({ symbol: root + code + String(y).slice(-1), symbol2: root + code + String(y).slice(-2), year: y, month: m, code }); if (++m > 12) { m = 1; y++; } }
  return out;
}

/**
 * The roll calendar of a product (date rules): for each contract from `from` (YYYY-MM-DD) on, its last trading day
 * (estimated: the built-in rule on the calendar's business days), the anchor (expiry or first notice) and the roll date —
 * the trade date from which the next contract is the series. Each row says its basis.
 */
/** @param {string} root @param {string} exchange @param {{ from: string, count?: number, rule?: any, cal?: any }} opts @returns {{ rows: any[], rule: any, notes: string[] }} */
export function rollCalendar(root, exchange, { from, count = 6, rule = null, cal = null }) {
  const r = rule || defaultRollRule(root), isBd = businessDayTest(cal, exchange, root), notes = [];
  if (!SERIES[root]) return { rows: [], rule: r, notes: ['no contract series for ' + root + ': no roll calendar'] };
  if (r.kind !== 'date') return { rows: [], rule: r, notes: ['a ' + r.kind + ' rule needs daily ' + (r.kind === 'oi' ? 'open interest' : 'volume') + ' of both contracts (rollByActivity)'] };
  const g = cal?.groupFor(exchange, root)?.id;
  notes.push(cal && g ? 'business days from the ' + cal.label + ' (' + cal.groups[g].label + ', covered to ' + cal.groups[g].ends + '); later dates use weekdays' : 'no exchange calendar: business days are weekdays (holidays not known)');
  notes.push('last trading days are estimates from the built-in rules (' + RULE_TEXT[SERIES[root].rule] + '); reference data wins on the desk');
  const [fy, fm] = from.split('-').map(Number), list = cycleContracts(root, fy, fm, count + 2), rows = [];
  for (let i = 0; i < list.length - 1 && rows.length < count; i++) {
    const c = list[i], next = list[i + 1];
    const expiry = estimateLastTradeDate(root, c.year, c.month, isBd);
    let anchor = expiry, anchorName = 'last trading day';
    if (r.from === 'first-notice') { const py = c.month === 1 ? c.year - 1 : c.year, pm = c.month === 1 ? 12 : c.month - 1; anchor = prevOrSameBd(py + '-' + pad(pm) + '-' + pad(lastDayOf(py, pm)), isBd); anchorName = 'first notice day (est.)'; }
    const rollDate = r.unit === 'calendar' ? nextOrSameBd(shiftDate(anchor, -r.days), isBd) : addBusinessDays(anchor, -r.days, isBd);
    if (expiry < from) continue;
    const covered = !g ? false : cal.covered(g, rollDate) === 'covered' && cal.covered(g, expiry) === 'covered';
    rows.push({ from: c.symbol, to: next.symbol, fromLabel: c.code + c.year, expiry, anchor, anchorName, rollDate, rule: ruleText(r), calendarCovered: covered });
  }
  return { rows, rule: r, notes };
}

/**
 * Activity (volume or open interest) rule over completed daily rows [{ date, contract, volume, oi }] for an ordered list of
 * contracts (front first). Rolls from current to next once next > current on `confirm` consecutive dates that both have
 * data; effective the trade date after the deciding date (that date's data is complete only after its close — no future
 * data). A date missing either contract's value is skipped and listed. At the current contract's last trading day the roll
 * is forced (stated). Returns { rolls: [{ from, to, decidedOn, effective, reason }], skipped }.
 */
/** @param {any[]} rows @param {string[]} contracts @param {{ field?: string, confirm?: number, expiries?: Record<string, string>, nextTradeDate: (d: string) => string }} opts */
export function rollByActivity(rows, contracts, { field = 'volume', confirm = 1, expiries = {}, nextTradeDate }) {
  const key = field === 'oi' ? 'oi' : 'volume', byDate = new Map();
  for (const r of rows) { if (!byDate.has(r.date)) byDate.set(r.date, new Map()); byDate.get(r.date).set(r.contract, r); }
  const dates = [...byDate.keys()].sort(), rolls = [], skipped = [];
  let i = 0, streak = 0;
  for (const d of dates) {
    if (i >= contracts.length - 1) break;
    const cur = contracts[i], nxt = contracts[i + 1], a = byDate.get(d).get(cur)?.[key], b = byDate.get(d).get(nxt)?.[key];
    if (expiries[cur] && d >= expiries[cur]) { rolls.push({ from: cur, to: nxt, decidedOn: d, effective: nextTradeDate(d), reason: 'forced: ' + cur + ' reached its last trading day ' + expiries[cur] + ' before the ' + key + ' crossover' }); i++; streak = 0; continue; }
    if (!Number.isFinite(a) || !Number.isFinite(b)) { skipped.push(d + ': ' + (Number.isFinite(a) ? nxt : cur) + ' has no ' + key); continue; }
    streak = b > a ? streak + 1 : 0;
    if (streak >= confirm) { rolls.push({ from: cur, to: nxt, decidedOn: d, effective: nextTradeDate(d), reason: nxt + ' ' + key + ' ' + b + ' > ' + cur + ' ' + a + (confirm > 1 ? ' (' + confirm + ' dates in a row)' : '') }); i++; streak = 0; }
  }
  return { rolls, skipped };
}

export const CONTINUOUS_MODES = { unadjusted: 'unadjusted (actual prices; gaps at the rolls)', back: 'back-adjusted (difference)', ratio: 'ratio-adjusted (proportional)' };

/**
 * A continuous series from actual-contract bars. bars: { contract: [{ t, o, h, l, c, v }] } (t ms, ascending);
 * rolls: [{ from, to, at }] ascending, `at` = the switch instant (the session open of the roll date). Contract k's bars
 * cover [roll k−1 at, roll k at). Each roll's reference: the last bar time before `at` that both contracts have (its two
 * closes): diff = to − from, ratio = to ÷ from. Back-adjusted bars before a roll add every later roll's diff; ratio-adjusted
 * multiply by every later ratio; the newest contract keeps actual prices. A roll with no common bar cannot be adjusted:
 * back/ratio are refused (error), unadjusted still works. Volume is never adjusted. Bars after `untilMs` are left out.
 */
/** @param {{ root?: string, bars: Record<string, any[]>, rolls: any[], mode?: string, tickSize?: number|null, untilMs?: number }} o @returns {any} */
export function buildContinuous({ root, bars, rolls, mode = 'unadjusted', tickSize = null, untilMs = Infinity }) {
  if (!CONTINUOUS_MODES[mode]) return { error: 'unknown mode ' + mode };
  const order = rolls.length ? [rolls[0].from, ...rolls.map(r => r.to)] : Object.keys(bars).slice(0, 1);
  const notes = [], adjustments = [];
  for (let k = 1; k < rolls.length; k++) if (rolls[k].from !== rolls[k - 1].to || rolls[k].at <= rolls[k - 1].at) return { error: 'rolls must chain (each from = the previous to) in time order' };
  for (const r of rolls) {
    const A = bars[r.from] || [], B = new Map((bars[r.to] || []).filter(b => b.t < r.at).map(b => [b.t, b]));
    let ref = null; for (let j = A.length - 1; j >= 0; j--) if (A[j].t < r.at && B.has(A[j].t)) { ref = { t: A[j].t, fromClose: A[j].c, toClose: B.get(A[j].t).c }; break; }
    if (!ref) { adjustments.push({ ...r, ref: null, diff: null, ratio: null }); notes.push('roll ' + r.from + ' → ' + r.to + ': no bar both contracts have before the roll — no adjustment can be computed'); continue; }
    adjustments.push({ ...r, ref, diff: ref.toClose - ref.fromClose, ratio: ref.toClose / ref.fromClose });
  }
  if (mode !== 'unadjusted' && adjustments.some(a => a.diff == null)) return { error: CONTINUOUS_MODES[mode] + ' refused: ' + notes.join('; '), adjustments, notes };
  const out = [];
  order.forEach((c, k) => {
    const lo = k === 0 ? -Infinity : rolls[k - 1].at, hi = k < rolls.length ? rolls[k].at : Infinity;
    let add = 0, mul = 1; for (let j = k; j < adjustments.length; j++) { add += adjustments[j].diff ?? 0; mul *= adjustments[j].ratio ?? 1; }
    const f = mode === 'back' ? x => x + add : mode === 'ratio' ? x => x * mul : x => x;
    for (const b of bars[c] || []) if (b.t >= lo && b.t < hi && b.t <= untilMs) out.push({ t: b.t, o: f(b.o), h: f(b.h), l: f(b.l), c: f(b.c), v: b.v, contract: c, adjusted: mode !== 'unadjusted' && k < adjustments.length });
  });
  if (mode === 'ratio' && tickSize) notes.push('ratio-adjusted prices are not on the ' + tickSize + ' tick grid (not rounded)');
  if (mode !== 'unadjusted') notes.push('prices before the newest roll are transformed; the newest contract (' + order[order.length - 1] + ') shows actual prices');
  notes.push('a continuous series is a chart/statistics view only — depth, tape and footprint always come from an actual contract');
  const label = (root || '') + ' continuous · ' + CONTINUOUS_MODES[mode] + ' · ' + rolls.length + ' roll(s): ' + (rolls.map(r => r.from + '→' + r.to).join(', ') || 'none');
  return { bars: out, adjustments, notes, label, mode, contracts: order };
}

/**
 * F07.03 roll transform of drawing points (ticks of the source contract) onto the next contract: 'back' adds the roll
 * difference (price) — it must be on the tick grid; 'ratio' multiplies the price and rounds to the nearest tick (stated);
 * 'none' keeps the prices. Returns { points, note } or { error }. The original drawings are not changed.
 */
/** @param {{ time: number, tick: number }[]} points @param {{ mode: string, diff?: number|null, ratio?: number|null, tickSize: number }} o @returns {{ points: any[], note: string } | { error: string }} */
export function rollTransformPoints(points, { mode, diff = null, ratio = null, tickSize }) {
  if (mode === 'none') return { points: points.map(p => ({ ...p })), note: 'same prices (no roll adjustment)' };
  if (mode === 'back') {
    if (!Number.isFinite(diff)) return { error: 'no roll difference' };
    const d = diff / tickSize; if (Math.abs(d - Math.round(d)) > 1e-6) return { error: 'roll difference ' + diff + ' is not on the tick grid (' + tickSize + ')' };
    return { points: points.map(p => ({ ...p, tick: p.tick + Math.round(d) })), note: 'shifted by the roll difference ' + (diff >= 0 ? '+' : '') + diff + ' (' + Math.round(d) + ' ticks)' };
  }
  if (mode === 'ratio') {
    if (!(ratio > 0)) return { error: 'no roll ratio' };
    let rounded = 0; const pts = points.map(p => { const t = p.tick * ratio, r = Math.round(t); if (Math.abs(t - r) > 1e-9) rounded++; return { ...p, tick: r }; });
    return { points: pts, note: 'scaled by the roll ratio ' + ratio.toFixed(6) + (rounded ? '; ' + rounded + ' point(s) rounded to the nearest tick' : '') };
  }
  return { error: 'unknown roll transform ' + mode };
}
/** The root of a futures symbol (null for non-futures), for "same product, other contract" checks. */
export const rootOf = symbol => parseFutureSymbol(String(symbol || '').toUpperCase())?.root ?? null;
