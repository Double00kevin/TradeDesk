// Composite volume profiles (PROJECT F09.04 / E03): one profile over user-selected sessions (or session
// segments) and custom time ranges of one market. Pure functions over one-minute bars (session tape bars and,
// for live/simulated markets, minute history with its volume-at-price profile), so they are testable and
// identical wherever they run. POC and value area come from the desk's one profile definition (studies.ts
// finishProfile via profile()); buy-aggressor, sell-aggressor and unknown-side volume stay separate per price.
//
// Rules (our implementation; docs/STUDIES.md#composite-profiles):
//  * A selection is a set of session keys (segment start, ms — ETH: the trading day; RTH: overnight / regular /
//    post-close segments) and custom ranges [from, to) in µs. A bar is in a range when its start is inside it
//    (ranges apply to whole one-minute bars). The composite is the UNION of the selected bars: a bar chosen by
//    two selections counts once, and the overlap is reported.
//  * Volume without price detail (a history minute whose source sent no profile, or only part of it) cannot be
//    placed at a price: it is left out of the profile and reported, never spread or guessed.
//  * History bars without aggressor sides: their volume is in the profile as unknown side.
//  * Missing coverage is reported per selection: selected but not in the loaded data; starts before / ends after
//    the loaded data; a session that may be cut by the start of the loaded data or still in progress; bars with
//    volume but no price detail; bars without aggressor sides; minutes without a bar inside a range, and inside a
//    session between its first and last loaded bar (disclosed as "no trades recorded or loaded", never filled).

import type { Bar } from './bars';
import { profile, type Profile } from './studies';
import { segmentStart, tradingDate, rthWindow } from '../core/session.mjs';
import { parseAnchor, anchorText } from '../core/vwap.mjs';

export const COMPOSITE_VERSION = 1;
export const MAX_RANGES = 20, MAX_SESSIONS = 400;
export type SessionMode = 'eth' | 'rth';
export type CompositeRange = { from: string; to: string };
/** The settings a composite panel keeps (with the workspace). */
export type CompositeSettings = { version: number; mode: SessionMode; sessions: number[]; ranges: CompositeRange[]; valueArea: number; rowTicks: number; days: number };
export const defaultSettings = (): CompositeSettings => ({ version: COMPOSITE_VERSION, mode: 'eth', sessions: [], ranges: [], valueArea: 0.7, rowTicks: 1, days: 3 });

/** Settings from saved state: anything malformed is dropped with a reason (never guessed into a different selection). */
export function readSettings(x: any): { settings: CompositeSettings; problems: string[] } {
  const s = defaultSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  if (x.mode === 'eth' || x.mode === 'rth') s.mode = x.mode; else if (x.mode !== undefined) problems.push('unknown session mode ' + JSON.stringify(x.mode) + ': ETH used');
  if (Array.isArray(x.sessions)) { const keep = x.sessions.filter((k: any) => Number.isInteger(k) && k > 0); if (keep.length !== x.sessions.length) problems.push((x.sessions.length - keep.length) + ' saved session(s) not understood: dropped'); s.sessions = [...new Set<number>(keep)].sort((a, b) => a - b).slice(0, MAX_SESSIONS); }
  if (Array.isArray(x.ranges)) { const keep = x.ranges.filter((r: any) => r && typeof r.from === 'string' && typeof r.to === 'string').map((r: any) => ({ from: r.from.trim(), to: r.to.trim() })); if (keep.length !== x.ranges.length) problems.push((x.ranges.length - keep.length) + ' saved range(s) not understood: dropped'); s.ranges = keep.slice(0, MAX_RANGES); }
  const va = Number(x.valueArea); if (x.valueArea !== undefined) { if (Number.isFinite(va) && va >= 0.5 && va <= 0.95) s.valueArea = va; else problems.push('value area must be 50–95 %: 70 % used'); }
  const rt = Number(x.rowTicks); if (x.rowTicks !== undefined) { if (Number.isInteger(rt) && rt >= 1 && rt <= 1000) s.rowTicks = rt; else problems.push('ticks per row must be a whole number 1–1000: 1 used'); }
  const d = Number(x.days); if (x.days !== undefined) { if (Number.isInteger(d) && d >= 0 && d <= 60) s.days = d; else problems.push('history days must be 0–60: 3 used'); }
  return { settings: s, problems };
}

/** A custom range typed in exchange time ("YYYY-MM-DD HH:MM[:SS]", the same form as anchors) → µs, or why not. */
export function parseRange(r: CompositeRange, exchange: string): { fromUs: number | null; toUs: number | null; error: string | null } {
  const a = parseAnchor(r.from, exchange), b = parseAnchor(r.to, exchange);
  const error = a.empty || b.empty ? 'a range needs both a start and an end' : a.error || b.error || (a.us! >= b.us! ? 'the end must be after the start' : null);
  return { fromUs: error ? null : a.us, toUs: error ? null : b.us, error };
}

export type SessionInfo = { key: number; label: string; firstUs: number; lastEndUs: number; bars: number[]; volume: number; noPrice: number; noPriceVolume: number; noSides: number };
const minute = 60e6;
const priced = (b: Bar) => { let v = 0; for (const r of b.fp.values()) v += r[0] + r[1] + r[2]; return v; };
/** The end (µs, exclusive) of a one-minute bar: start + 1 minute (bars are one-minute bars). */
const barEnd = (b: Bar) => b.start + minute;

/** The sessions (or segments) present in the bars, oldest first, with what each holds. */
export function sessionsOf(bars: Bar[], exchange: string, mode: SessionMode = 'eth'): SessionInfo[] {
  const out = new Map<number, SessionInfo>();
  bars.forEach((b, i) => {
    const key = segmentStart(exchange, b.start / 1000, mode);
    let s = out.get(key);
    if (!s) out.set(key, s = { key, label: sessionLabel(key, exchange, mode), firstUs: b.start, lastEndUs: barEnd(b), bars: [], volume: 0, noPrice: 0, noPriceVolume: 0, noSides: 0 });
    s.bars.push(i); s.volume += b.volume; s.lastEndUs = Math.max(s.lastEndUs, barEnd(b)); s.firstUs = Math.min(s.firstUs, b.start);
    const missing = b.volume - priced(b); if (missing > 0) { s.noPrice++; s.noPriceVolume += missing; }
    if (b.noAggressor) s.noSides++;
  });
  return [...out.values()].sort((a, b) => a.key - b.key);
}
/** "2026-10-13 (trading day)" for ETH; "2026-10-13 regular hours" / "overnight" / "after close" for RTH segments. */
export function sessionLabel(key: number, exchange: string, mode: SessionMode) {
  const day = tradingDate(exchange, key + 1);
  if (mode !== 'rth') return day + ' (trading day)';
  const [open, close] = rthWindow(exchange, key + 1);
  return day + (key === open ? ' regular hours' : key === close ? ' after close' : ' overnight');
}

export type CoverageNote = { level: 'missing' | 'partial' | 'info'; text: string };
export type SelectionReport = { kind: 'session' | 'range'; label: string; fromUs: number | null; toUs: number | null; bars: number; volume: number; alreadyIncluded: number; notes: CoverageNote[] };
export type Composite = {
  profile: Profile; included: number[]; selections: SelectionReport[];
  totals: { sell: number; buy: number; unknown: number; total: number; barsVolume: number; noPriceVolume: number };
  data: { firstUs: number | null; lastEndUs: number | null; bars: number };
};

/**
 * The composite of the selected sessions and ranges over `bars` (one-minute bars, oldest first). `exchange`
 * gives session boundaries and the time zone of typed ranges. Nothing is selected: an empty profile.
 */
export function composite(bars: Bar[], settings: CompositeSettings, exchange: string): Composite {
  const sessions = sessionsOf(bars, exchange, settings.mode), byKey = new Map(sessions.map(s => [s.key, s]));
  const firstUs = bars.length ? bars[0].start : null, lastEndUs = bars.length ? Math.max(...bars.map(barEnd)) : null;
  const taken = new Set<number>(), selections: SelectionReport[] = [];
  const fmt = (us: number) => anchorText(us, exchange);
  const sideNotes = (idx: number[], notes: CoverageNote[]) => {
    let noPrice = 0, noPriceVolume = 0, noSides = 0;
    for (const i of idx) { const m = bars[i].volume - priced(bars[i]); if (m > 0) { noPrice++; noPriceVolume += m; } if (bars[i].noAggressor) noSides++; }
    if (noPrice) notes.push({ level: 'missing', text: noPrice + ' minute(s) traded ' + noPriceVolume + ' contracts without price detail: left out of the profile (not placed at any price)' });
    if (noSides) notes.push({ level: 'partial', text: noSides + ' minute(s) without aggressor sides: their volume is in the profile as unknown side' });
  };
  const add = (idx: number[]) => { let dup = 0; for (const i of idx) { if (taken.has(i)) dup++; else taken.add(i); } return dup; };
  for (const key of settings.sessions) {
    const s = byKey.get(key), label = s ? s.label : sessionLabel(key, exchange, settings.mode);
    if (!s) { selections.push({ kind: 'session', label, fromUs: key * 1000, toUs: null, bars: 0, volume: 0, alreadyIncluded: 0, notes: [{ level: 'missing', text: 'selected, but not in the loaded data (load more history days, or it is outside this market\'s data)' }] }); continue; }
    const notes: CoverageNote[] = [];
    if (firstUs !== null && s.bars[0] === 0 && key * 1000 < firstUs) notes.push({ level: 'partial', text: 'the loaded data starts at ' + fmt(firstUs) + ', after this session began (' + fmt(key * 1000) + '): its start may be missing' });
    if (lastEndUs !== null && s.bars[s.bars.length - 1] === bars.length - 1) notes.push({ level: 'partial', text: 'the loaded data ends at ' + fmt(lastEndUs) + ' inside this session: later trading is not included (Load again to refresh)' });
    // Minutes between the session's first and last loaded bar without a bar: disclosed, not filled (an absent bar
    // cannot tell no trading from data that was not recorded or loaded). Before its first / after its last loaded
    // bar only the data-start / data-end notes above apply (no session calendar is assumed).
    const span = Math.round((s.lastEndUs - s.firstUs) / minute), quietIn = span - s.bars.length;
    if (quietIn > 0) notes.push({ level: 'info', text: quietIn + ' of ' + span + ' minute(s) from its first to its last loaded bar have no bar (no trades recorded or loaded there)' });
    sideNotes(s.bars, notes);
    const dup = add(s.bars);
    if (dup) notes.push({ level: 'info', text: dup + ' minute(s) were already included by an earlier selection: counted once' });
    selections.push({ kind: 'session', label, fromUs: s.firstUs, toUs: s.lastEndUs, bars: s.bars.length, volume: s.volume, alreadyIncluded: dup, notes });
  }
  for (const r of settings.ranges) {
    const p = parseRange(r, exchange), label = r.from + ' → ' + r.to;
    if (p.error) { selections.push({ kind: 'range', label, fromUs: null, toUs: null, bars: 0, volume: 0, alreadyIncluded: 0, notes: [{ level: 'missing', text: 'not used: ' + p.error }] }); continue; }
    const from = p.fromUs!, to = p.toUs!, idx: number[] = [];
    bars.forEach((b, i) => { if (b.start >= from && b.start < to) idx.push(i); });
    const notes: CoverageNote[] = [];
    if (firstUs === null || lastEndUs === null || to <= firstUs || from >= lastEndUs) notes.push({ level: 'missing', text: 'entirely outside the loaded data' + (firstUs === null ? '' : ' (' + fmt(firstUs) + ' to ' + fmt(lastEndUs!) + ')') });
    else {
      if (from < firstUs) notes.push({ level: 'missing', text: 'from ' + fmt(from) + ' to ' + fmt(firstUs) + ' is before the loaded data: not covered' });
      if (to > lastEndUs) notes.push({ level: 'missing', text: 'from ' + fmt(lastEndUs) + ' to ' + fmt(to) + ' is after the loaded data: not covered' });
      const lo = Math.max(from, firstUs), hi = Math.min(to, lastEndUs), span = Math.ceil((hi - Math.floor(lo / minute) * minute) / minute), quiet = span - idx.length;
      if (quiet > 0) notes.push({ level: 'info', text: quiet + ' of ' + span + ' minute(s) inside the loaded data have no bar (no trades recorded or loaded there)' });
    }
    if (Math.floor(from / minute) * minute !== from || Math.floor(to / minute) * minute !== to) notes.push({ level: 'info', text: 'ranges apply to whole one-minute bars: a bar is included when it starts inside the range' });
    sideNotes(idx, notes);
    const dup = add(idx);
    if (dup) notes.push({ level: 'info', text: dup + ' minute(s) were already included by an earlier selection: counted once' });
    selections.push({ kind: 'range', label, fromUs: from, toUs: to, bars: idx.length, volume: idx.reduce((a, i) => a + bars[i].volume, 0), alreadyIncluded: dup, notes });
  }
  const included = [...taken].sort((a, b) => a - b), chosen = included.map(i => bars[i]);
  const p = profile(chosen, settings.valueArea);
  let sell = 0, buy = 0, unknown = 0; for (const r of p.rows.values()) { sell += r[0]; buy += r[1]; unknown += r[2]; }
  const barsVolume = chosen.reduce((a, b) => a + b.volume, 0), noPriceVolume = chosen.reduce((a, b) => a + Math.max(0, b.volume - priced(b)), 0);
  return { profile: p, included, selections, totals: { sell, buy, unknown, total: p.total, barsVolume, noPriceVolume }, data: { firstUs, lastEndUs, bars: bars.length } };
}

/** Display rows of `n` ticks (bins [k·n, k·n + n − 1], aligned to multiples of n): grouping is for drawing only; POC/VA stay at tick level. */
export function groupRows(p: Profile, n: number) {
  const bins = new Map<number, { lo: number; hi: number; sell: number; buy: number; unknown: number; poc: boolean; inValue: boolean }>();
  for (const [t, r] of p.rows) {
    const lo = Math.floor(t / n) * n; let b = bins.get(lo);
    if (!b) bins.set(lo, b = { lo, hi: lo + n - 1, sell: 0, buy: 0, unknown: 0, poc: false, inValue: false });
    b.sell += r[0]; b.buy += r[1]; b.unknown += r[2];
    if (t === p.poc) b.poc = true; if (p.val !== null && t >= p.val && t <= p.vah!) b.inValue = true;
  }
  return [...bins.values()].sort((a, b) => b.lo - a.lo);
}

/** The composite as CSV: one row per price (tick level), highest first, with sides, total, POC and value-area flags. */
export function compositeCsv(c: Composite, price: (tick: number) => string) {
  const rows = [...c.profile.rows.entries()].sort((a, b) => b[0] - a[0]);
  const lines = [['price', 'sell_aggressor', 'buy_aggressor', 'unknown_side', 'total', 'poc', 'value_area'].join(','),
    ...rows.map(([t, r]) => [price(t), r[0], r[1], r[2], r[0] + r[1] + r[2], t === c.profile.poc ? 1 : 0, c.profile.val !== null && t >= c.profile.val && t <= c.profile.vah! ? 1 : 0].join(','))];
  return lines.join('\r\n') + '\r\n';
}
