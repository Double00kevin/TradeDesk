// Volume-profile layouts on the chart (PROJECT F09.04): the newest session's profile, each recent session's profile at
// its own bars, or one composite of the last N sessions — drawn as total volume, bid (sell-aggressor), ask
// (buy-aggressor), bid/ask stacked or delta. Pure functions over the session profiles levels.ts builds, so every layout
// shares one calculation and one coverage report.
//
// Rules (our implementation; docs/STUDIES.md#profile-layouts):
//  * Sessions come from sessionLevels (levels.ts): the chart's reset segments (ETH session, or overnight / regular /
//    post-close with the RTH split); each trade belongs to the session of its own time (a tape-built bar crossing a
//    boundary is split trade by trade; a history bar crossing one is left out and reported). Volume without price detail
//    is in no price row and is reported. Every profile's POC and value area use the desk's one definition (finishProfile).
//  * Layouts: latest = the newest session; multiple = each of the last N sessions (1–50), drawn at its own bars;
//    composite = the last N sessions combined into one profile (their price rows summed — the same rows the sessions
//    hold, so the composite equals the composite panel's result for the same sessions on one-minute bars), drawn from
//    its first to its last bar. Fewer sessions loaded than N: the ones loaded are used and the shortfall is stated.
//  * Variants (display only; POC and value area always come from the total volume, every side included):
//    volume (sell + buy + unknown side), bid (sell-aggressor volume), ask (buy-aggressor volume), bid/ask (sell, buy and
//    unknown stacked in one bar) and delta (buy − sell). Volume without an aggressor side (history without sides) is in
//    the total and in bid/ask as "unknown", never in bid, ask or delta — stated when present.
//  * Display rows may group n ticks (composite.ts groupRows, the panel's grouping); POC / value area stay at tick level.
//  * Scopes beyond the last N sessions (our implementation):
//    - dates: the sessions of chosen trading dates (each, or combined) — with the RTH split a date's overnight, regular
//      and post-close segments; a date not in the loaded data is stated.
//    - ranges: typed exchange-time ranges [from, to) (the composite panel's parseRange); each trade counts by its own time
//      (sessionLevels with the range as its segment: a tape-built bar crossing an edge is split trade by trade, a history
//      bar crossing one is left out and reported). Each range on its own, or all combined as their union (a trade in two
//      overlapping ranges counts once; the overlap is stated). Coverage: before / after the loaded data, partly loaded.
//    - visible: the chart's visible bars (whole bars; studies.ts profile, as the visible-range overlay), recomputed on scroll.
//    - swings: legs between the Zig Zag study's confirmed swings (studylib zigzag, the same definition charts and rules
//      use): a leg holds the bars after one swing bar up to and including the next swing bar (whole bars); the newest
//      leg, after the last confirmed swing, is still developing. The last N legs are drawn.
//  * Placement: from the profile's first bar to the right (default), ending at its last bar (growing left), at the
//    chart's right edge, or in the chart's fixed profile column (the VP-LAY column beside the price axis).
//  * Ratio / imbalance variants (display only): ratio = the larger aggressor side ÷ the smaller per display row, drawn
//    toward the larger side up to a cap (rowRatio); imbalances = the footprint's diagonal rule (core/orderflow.mjs
//    imbalances, the same function) on the display rows (rowImbalances). Unknown-side volume is in neither.
//  * Levels on every layout (layoutLevels): each drawn profile's POC / VAH / VAL; naked POC (and VAH / VAL) of each
//    complete profile until the first trade at the price after the profile's end (levels.ts firstTouch — the profile
//    levels' touch rule; the end per scope is the profile's `boundary`); volume nodes (levels.ts volumeNodes) per profile.

import { finishProfile, profile as barsVolumeProfile, type Profile } from './studies';
import { groupRows, parseRange, MAX_RANGES } from './composite';
import { sessionLevels, contributions, firstTouch, timeBoundary, sessionBoundary, barBoundary, volumeNodes, type SessionProfile, type NakedKind, type VolumeNode, type TouchBoundary } from './levels';
import { imbalances } from '../core/orderflow.mjs';
import { swingLegs, legStats, legLabel, reversalOf } from '../core/ownstudies.mjs';
import type { Bar } from './bars';
import type { Tape } from '../core/tape.mjs';
import { lastObservationUs } from './tpo';
import { footprintCells } from './footprint';

export const LAYOUTS_VERSION = 1;
export type ProfileLayout = 'latest' | 'multiple' | 'composite' | 'dates' | 'ranges' | 'visible' | 'swings';
export type ProfileVariant = 'volume' | 'bid' | 'ask' | 'bidask' | 'delta' | 'ratio' | 'imbalance';
export type Placement = 'start' | 'end' | 'right' | 'column';
export type LayoutSettings = { layout: ProfileLayout; sessions: number; variant: ProfileVariant; scale: 'each' | 'common'; width: number; rowTicks: number; vaPercent: number; pocVa: boolean; color: string;
  /** dates: trading dates (YYYY-MM-DD, comma-separated); ranges: "from → to" pairs (exchange time), semicolon-separated; combine them into one profile. */
  dates: string; ranges: string; combine: boolean;
  /** swings: the Zig Zag reversal (ticks) that confirms a swing; placement of every profile. */
  reversal: number; placement: Placement;
  /** swings (E04, step 11b): reversal mode — ticks (`reversal`), percent of the swing's price (`revPercent`, 0.1) or a multiple of ATR(14) at the swing bar (`revAtr`, 3). Absent: ticks (older saved studies). */
  revMode?: 'ticks' | 'percent' | 'atr'; revPercent?: number; revAtr?: number;
  /** Developing (per-bar) POC / VAH / VAL on the scope (visible bars, swing legs: whole bars; sessions and chosen dates: the session's own, as profile levels). Absent: off. */
  developing?: boolean;
  /** ratio: the length at which a ratio bar is full; imbalances: ratio, minimum volume and stacked rows (the footprint rule's inputs). */
  ratioCap: number; imbRatio: number; imbMin: number; imbStack: number;
  /** Levels on every drawn profile: naked POC (and VAH / VAL), levels already traded again shown, volume nodes with their smoothing / prominence. */
  naked: boolean; nakedVa: boolean; touched: boolean; nodes: boolean; smooth: number; minPct: number };
export const defaultLayoutSettings = (): LayoutSettings => ({ layout: 'multiple', sessions: 5, variant: 'volume', scale: 'each', width: 0.6, rowTicks: 1, vaPercent: 70, pocVa: true, color: '', dates: '', ranges: '', combine: false, reversal: 20, placement: 'start',
  ratioCap: 4, imbRatio: 3, imbMin: 5, imbStack: 3, naked: false, nakedVa: false, touched: false, nodes: false, smooth: 2, minPct: 10 });
const LAYOUTS = ['latest', 'multiple', 'composite', 'dates', 'ranges', 'visible', 'swings'], VARIANTS = ['volume', 'bid', 'ask', 'bidask', 'delta', 'ratio', 'imbalance'], PLACEMENTS = ['start', 'end', 'right', 'column'];
export const MAX_DATES = 50;
/** Settings from a saved study: anything malformed is reported and replaced by the default (never guessed). */
export function readLayoutSettings(x: any): { settings: LayoutSettings; problems: string[] } {
  const s = defaultLayoutSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  if (x.layout !== undefined) { if (LAYOUTS.includes(x.layout)) s.layout = x.layout; else problems.push('session profiles: unknown layout ' + JSON.stringify(x.layout) + ': ' + s.layout + ' used'); }
  if (x.variant !== undefined) { if (VARIANTS.includes(x.variant)) s.variant = x.variant; else problems.push('session profiles: unknown variant ' + JSON.stringify(x.variant) + ': volume used'); }
  if (x.scale !== undefined) { if (x.scale === 'each' || x.scale === 'common') s.scale = x.scale; else problems.push('session profiles: unknown scale ' + JSON.stringify(x.scale) + ': each used'); }
  const int = (k: 'sessions' | 'rowTicks' | 'vaPercent', lo: number, hi: number, what: string) => { if (x[k] === undefined) return; const n = Number(x[k]); if (Number.isInteger(n) && n >= lo && n <= hi) s[k] = n; else problems.push('session profiles: ' + what + ' must be a whole number ' + lo + '–' + hi + ': ' + s[k] + ' used'); };
  int('sessions', 1, 50, 'sessions'); int('rowTicks', 1, 100, 'row size'); int('vaPercent', 50, 95, 'value area');
  if (x.width !== undefined) { const w = Number(x.width); if (Number.isFinite(w) && w >= 0.1 && w <= 1) s.width = w; else problems.push('session profiles: width must be 0.1–1 of the session: 0.6 used'); }
  if (x.pocVa !== undefined) { if (typeof x.pocVa === 'boolean') s.pocVa = x.pocVa; else problems.push('session profiles: POC / value-area lines must be on or off: on used'); }
  if (x.color !== undefined) { if (typeof x.color === 'string' && (x.color === '' || /^#[0-9a-f]{6}$/i.test(x.color))) s.color = x.color; else problems.push('session profiles: unknown color: theme default used'); }
  // Scopes and placement (added later: absent in older saved studies → the defaults, silently). Date / range text is kept as typed and
  // checked when used (problems are stated with the profile).
  for (const k of ['dates', 'ranges'] as const) if (x[k] !== undefined) { if (typeof x[k] === 'string') s[k] = x[k].trim(); else problems.push('session profiles: ' + k + ' must be text: cleared'); }
  if (x.combine !== undefined) { if (typeof x.combine === 'boolean') s.combine = x.combine; else problems.push('session profiles: combine must be on or off: off used'); }
  if (x.reversal !== undefined) { const n = Number(x.reversal); if (Number.isInteger(n) && n >= 1 && n <= 100000) s.reversal = n; else problems.push('session profiles: swing reversal must be a whole number of ticks 1–100000: 20 used'); }
  if (x.revMode !== undefined) { if (['ticks', 'percent', 'atr'].includes(x.revMode)) s.revMode = x.revMode; else problems.push('session profiles: unknown swing reversal mode ' + JSON.stringify(x.revMode) + ': ticks used'); }
  if (x.revPercent !== undefined) { const n = Number(x.revPercent); if (Number.isFinite(n) && n >= 0.01 && n <= 50) s.revPercent = n; else problems.push('session profiles: swing reversal percent must be 0.01–50: 0.1 used'); }
  if (x.revAtr !== undefined) { const n = Number(x.revAtr); if (Number.isFinite(n) && n >= 0.1 && n <= 100) s.revAtr = n; else problems.push('session profiles: swing reversal ATR multiple must be 0.1–100: 3 used'); }
  if (x.placement !== undefined) { if (PLACEMENTS.includes(x.placement)) s.placement = x.placement; else problems.push('session profiles: unknown placement ' + JSON.stringify(x.placement) + ': start used'); }
  // Ratio / imbalance inputs and levels (added later: absent in older saved studies → the defaults, silently).
  const num = (k: 'ratioCap' | 'imbRatio' | 'imbMin' | 'imbStack' | 'smooth' | 'minPct', lo: number, hi: number, whole: boolean, what: string) => {
    if (x[k] === undefined) return; const n = Number(x[k]);
    if (Number.isFinite(n) && n >= lo && n <= hi && (!whole || Number.isInteger(n))) s[k] = n; else problems.push('session profiles: ' + what + ' must be ' + (whole ? 'a whole number ' : '') + lo + '–' + hi + ': ' + s[k] + ' used'); };
  num('ratioCap', 1.5, 20, false, 'ratio scale cap'); num('imbRatio', 1.1, 20, false, 'imbalance ratio'); num('imbMin', 0, 1e6, true, 'imbalance minimum volume'); num('imbStack', 2, 10, true, 'stacked imbalance rows');
  num('smooth', 0, 20, true, 'node smoothing'); num('minPct', 1, 100, true, 'node prominence');
  for (const k of ['naked', 'nakedVa', 'touched', 'nodes'] as const) if (x[k] !== undefined) { if (typeof x[k] === 'boolean') s[k] = x[k]; else problems.push('session profiles: ' + k + ' must be on or off: off used'); }
  // Developing (per-bar) levels (step-1–4 residuals batch; optional: absent = off, older saved studies unchanged).
  if (x.developing !== undefined) { if (typeof x.developing === 'boolean') s.developing = x.developing; else problems.push('session profiles: developing levels must be on or off: off used'); }
  return { settings: s, problems };
}

/** Trading dates typed as YYYY-MM-DD (comma, semicolon or space separated; each a real calendar date; at most MAX_DATES). */
export function parseDates(text: string): { dates: string[]; problems: string[] } {
  const dates: string[] = [], problems: string[] = [];
  for (const d of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d), ok = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === d;
    if (!ok) problems.push('"' + d + '" is not a date (YYYY-MM-DD): left out');
    else if (!dates.includes(d)) { if (dates.length < MAX_DATES) dates.push(d); else { problems.push('more than ' + MAX_DATES + ' dates: the first ' + MAX_DATES + ' are used'); break; } }
  }
  return { dates, problems };
}
/** Ranges typed as "from → to" (or "from -> to", "from to to"), exchange time YYYY-MM-DD HH:MM[:SS], separated by ";" (at most MAX_RANGES). */
export function parseRanges(text: string, exchange: string): { ranges: { from: string; to: string; fromUs: number; toUs: number }[]; problems: string[] } {
  const ranges: { from: string; to: string; fromUs: number; toUs: number }[] = [], problems: string[] = [];
  for (const part of String(text ?? '').split(';').map(x => x.trim()).filter(Boolean)) {
    const m = part.split(/\s*(?:→|->|\bto\b)\s*/);
    if (m.length !== 2) { problems.push('"' + part + '" is not "from → to": left out'); continue; }
    const r = parseRange({ from: m[0], to: m[1] }, exchange);
    if (r.error) { problems.push('"' + part + '": ' + r.error + ': left out'); continue; }
    if (ranges.length >= MAX_RANGES) { problems.push('more than ' + MAX_RANGES + ' ranges: the first ' + MAX_RANGES + ' are used'); break; }
    ranges.push({ from: m[0], to: m[1], fromUs: r.fromUs!, toUs: r.toUs! });
  }
  return { ranges, problems };
}

export type LayoutNote = { level: 'info' | 'warn'; text: string };
export type DrawnProfile = {
  /** The sessions it holds (keys), oldest first; its first and last bar index (where it is drawn). */
  keys: number[]; startUs: number; first: number; last: number;
  profile: Profile;
  /** Volume per side over its price rows (unknown = no aggressor side), and volume left out (no price / unsplittable bars). */
  sell: number; buy: number; unknown: number; noPriceVolume: number; unsplit: number;
  /** Still developing (holds the newest session), and whether its oldest session is only partly loaded. */
  developing: boolean; partial: boolean;
  notes: LayoutNote[];
  /** Where the profile ends, for its naked levels: after its last session (reset key), at a time (a range's end), or after its last bar. */
  boundary: { kind: 'session'; key: number } | { kind: 'time'; us: number } | { kind: 'bars' };
  /** Typed ranges: the bars sessionLevels split (from index i0), the ranges' segment rule and the segment keys inside them (developingKeys). */
  devScope?: { i0: number; i1: number; segmentOf: (us: number) => number; keys: number[] };
  /** Swing legs (E04): the leg's start and end swing (null while developing), each with the bar that confirmed it, and the leg's statistics. */
  swing?: { from: SwingPoint; to: SwingPoint | null; stats: ReturnType<typeof legStats> };
};
export type SwingPoint = { index: number; price: number; kind: 'high' | 'low'; confirmedAt: number };
const sides = (p: Profile) => { let sell = 0, buy = 0, unknown = 0; for (const r of p.rows.values()) { sell += r[0]; buy += r[1]; unknown += r[2]; } return { sell, buy, unknown }; };

/** The profiles a layout draws (rules in the header), oldest first, with their coverage notes. */
export function profileLayout(sessions: SessionProfile[], s: LayoutSettings, label: (startUs: number) => string = us => String(us)): { profiles: DrawnProfile[]; notes: LayoutNote[] } {
  const notes: LayoutNote[] = [], va = s.vaPercent / 100;
  if (!sessions.length) return { profiles: [], notes };
  const n = s.layout === 'latest' ? 1 : Math.max(1, Math.min(50, s.sessions)), chosen = sessions.slice(-n);
  if (s.layout !== 'latest' && chosen.length < n) notes.push({ level: 'info', text: 'only ' + chosen.length + ' of the ' + n + ' sessions asked for are in the loaded data — load more history days for the rest' });
  const describe = (x: SessionProfile, out: LayoutNote[]) => {
    const name = label(x.startUs);
    if (x.partial) out.push({ level: 'warn', text: name + ': the loaded data starts after this session\'s open — its profile may be missing its start (load more history days)' });
    if (x.noPrice) out.push({ level: 'warn', text: name + ': ' + x.noPrice + ' bar(s) traded ' + x.unlocated + ' contracts without price detail: not placed at any price' });
    if (x.unsplit) out.push({ level: 'warn', text: name + ': ' + x.unsplit + ' bar(s) span a session boundary without trade times to split by and are left out — choose a bar size that aligns with the session open' });
    if (!x.complete) out.push({ level: 'info', text: name + ': still developing' });
  };
  const fromSessions = (list: SessionProfile[]): DrawnProfile => {
    const own: LayoutNote[] = []; list.forEach(x => describe(x, own));
    let p: Profile;
    if (list.length === 1) p = list[0].profile;
    else {
      // The composite: the sessions' own price rows summed (each session's rows already hold its trades, split at boundaries).
      const rows = new Map<number, [number, number, number]>(); let total = 0;
      for (const x of list) for (const [t, r] of x.profile.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
      p = finishProfile(rows, total, va);
    }
    const sd = sides(p);
    if (sd.unknown > 0 && s.variant !== 'volume') own.push({ level: 'info', text: unknownText(sd.unknown, s.variant) });
    return { keys: list.map(x => x.key), startUs: list[0].startUs, first: list[0].first, last: list[list.length - 1].last, profile: p, ...sd,
      noPriceVolume: list.reduce((a, x) => a + x.unlocated, 0), unsplit: list.reduce((a, x) => a + x.unsplit, 0),
      developing: list.some(x => !x.complete), partial: list[0].partial, notes: own, boundary: { kind: 'session', key: list[list.length - 1].key } };
  };
  const profiles = s.layout === 'composite' ? [fromSessions(chosen)] : chosen.map(x => fromSessions([x]));
  if (s.layout === 'composite') notes.push({ level: 'info', text: 'composite of ' + chosen.length + ' session(s): ' + chosen.map(x => label(x.startUs)).join(', ') });
  if (s.rowTicks > 1) notes.push({ level: 'info', text: 'drawn in rows of ' + s.rowTicks + ' ticks; POC and value area are at tick level' });
  return { profiles, notes };
}

/** A drawn profile of whole bars [first, last] (studies.ts profile — the visible-range overlay's function). */
export function barsProfile(bars: Bar[], first: number, last: number, va: number, developing: boolean, notes: LayoutNote[] = []): DrawnProfile {
  const own = bars.slice(first, last + 1), p = barsVolumeProfile(own, va), sd = sides(p);
  let noPriceVolume = 0, noPrice = 0; for (const b of own) { let v = 0; for (const r of b.fp.values()) v += r[0] + r[1] + r[2]; if (b.volume > v) { noPrice++; noPriceVolume += b.volume - v; } }
  if (noPrice) notes.push({ level: 'warn', text: noPrice + ' bar(s) traded ' + noPriceVolume + ' contracts without price detail: not placed at any price' });
  return { keys: [], startUs: own[0]?.start ?? 0, first, last, profile: p, ...sd, noPriceVolume, unsplit: 0, developing, partial: false, notes, boundary: { kind: 'bars' } };
}
/** The note for volume without an aggressor side under a side variant (it is in the total, never in a side, delta, ratio or imbalance). */
const unknownText = (n: number, v: ProfileVariant) => n + ' contracts have no aggressor side: in the total' + (v === 'bidask' || v === 'imbalance' ? ' and shown as unknown' : '') + ', not in '
  + ({ bidask: 'bid or ask', imbalance: 'bid, ask or any imbalance', ratio: 'any ratio', delta: 'delta', bid: 'bid', ask: 'ask', volume: '' } as Record<ProfileVariant, string>)[v];
const unknownNote = (d: DrawnProfile, v: ProfileVariant) => { if (d.unknown > 0 && v !== 'volume') d.notes.push({ level: 'info', text: unknownText(d.unknown, v) }); };

/** Chosen trading dates (rules in the header): the sessions whose trading date is listed, each or combined. */
export function datesLayout(sessions: SessionProfile[], s: LayoutSettings, dateOf: (startUs: number) => string, label: (startUs: number) => string = us => String(us)) {
  const { dates, problems } = parseDates(s.dates), notes: LayoutNote[] = problems.map(text => ({ level: 'warn' as const, text: 'dates: ' + text }));
  if (!dates.length) { notes.push({ level: 'warn', text: 'no trading dates chosen (Settings: dates, e.g. 2026-10-06, 2026-10-08)' }); return { profiles: [] as DrawnProfile[], notes }; }
  const chosen = sessions.filter(x => dates.includes(dateOf(x.startUs))), found = new Set(chosen.map(x => dateOf(x.startUs)));
  const missing = dates.filter(d => !found.has(d));
  if (missing.length) notes.push({ level: 'warn', text: 'not in the loaded data: ' + missing.join(', ') + ' (load more history days, or no session that day)' });
  if (!chosen.length) return { profiles: [] as DrawnProfile[], notes };
  // At most 50 sessions (the last-N layouts' limit); with the RTH split a date has up to three segments, so 50 dates can exceed it.
  if (chosen.length > 50) notes.push({ level: 'warn', text: 'dates: ' + chosen.length + ' sessions chosen (with the RTH split a date has up to three): only the newest 50 are used, from ' + label(chosen[chosen.length - 50].startUs) });
  // The same session profiles and composite rule as the last-N layouts.
  const r = profileLayout(chosen, { ...s, layout: s.combine ? 'composite' : 'multiple', sessions: Math.min(50, chosen.length) }, label);
  return { profiles: r.profiles, notes: [...notes, ...r.notes.filter(n => !n.text.startsWith('only '))] };
}

/**
 * Typed ranges (rules in the header): each range's profile from the trades inside [from, to), or (combine) their union.
 * sessionLevels does the splitting with a segment per interval of the (merged) ranges — inside interval j is segment 2j+1,
 * the time before it 2j — so segments only grow with time and a bar crossing any range edge is split by trade time (tape)
 * or left out and reported, exactly as at a session boundary.
 */
export function rangesLayout(bars: Bar[], s: LayoutSettings, o: { exchange: string; tape?: Tape | null; loadedFromUs: number; fmt: (us: number) => string }) {
  const { ranges, problems } = parseRanges(s.ranges, o.exchange), notes: LayoutNote[] = problems.map(text => ({ level: 'warn' as const, text: 'ranges: ' + text }));
  if (!ranges.length) { notes.push({ level: 'warn', text: 'no range typed (Settings: ranges, e.g. 2026-10-06 08:30 → 2026-10-06 10:00)' }); return { profiles: [] as DrawnProfile[], notes }; }
  const va = s.vaPercent / 100, lastUs = bars.length ? lastObservationUs(bars[bars.length - 1]) : -Infinity;
  const profiles: DrawnProfile[] = [];
  for (const g of s.combine ? [ranges] : ranges.map(r => [r])) {
    // Merge into disjoint intervals (a trade in two overlapping ranges counts once).
    const iv: [number, number][] = [];
    for (const r of [...g].sort((x, y) => x.fromUs - y.fromUs)) { const l = iv[iv.length - 1]; if (l && r.fromUs <= l[1]) { if (r.fromUs < l[1]) overlapNote(notes); l[1] = Math.max(l[1], r.toUs); } else iv.push([r.fromUs, r.toUs]); }
    const segmentOf = (t: number) => { let lo = 0, hi = iv.length; while (lo < hi) { const m = (lo + hi) >> 1; if (t >= iv[m][1]) lo = m + 1; else hi = m; } return lo < iv.length && t >= iv[lo][0] ? 2 * lo + 1 : 2 * lo; };
    // Only the bars that can hold trades inside: from the last bar starting before the first interval (it may cross into it) to the
    // last bar starting before the end (indices shifted back after).
    let i0 = lowerBound(bars, iv[0][0]); while (i0 > 0 && lastObservationUs(bars[i0 - 1]) >= iv[0][0]) i0--;
    const i1 = lowerBound(bars, iv[iv.length - 1][1]), part = bars.slice(i0, i1);
    const ss = sessionLevels(part, { segmentOf, keyUs: 1, tape: o.tape, valueArea: va, loadedFromUs: o.loadedFromUs, developing: false }).sessions.map(q => ({ ...q, first: q.first + i0, last: q.last + i0 }));
    // A segment holding only left-out bars has no profile.
    const inside = ss.filter(q => q.key % 2 === 1 && (q.profile.rows.size > 0 || q.noPrice > 0)), own: LayoutNote[] = [], name = g.map(r => o.fmt(r.fromUs) + ' → ' + o.fmt(r.toUs)).join(' + ');
    for (const r of g) {
      const one = g.length > 1 ? o.fmt(r.fromUs) + ' → ' + o.fmt(r.toUs) : name;
      if (r.toUs <= o.loadedFromUs) own.push({ level: 'warn', text: one + ': entirely before the loaded data — load more history days' });
      else if (r.fromUs < o.loadedFromUs) own.push({ level: 'warn', text: one + ': the loaded data starts at ' + o.fmt(o.loadedFromUs) + ', inside the range — its start is missing' });
      if (r.fromUs > lastUs) own.push({ level: 'info', text: one + ': not reached yet by the loaded data' });
      else if (lastUs < r.toUs) own.push({ level: 'info', text: one + ': still open — the loaded data ends inside it' });
    }
    const from = iv[0][0], to = iv[iv.length - 1][1], unsplit = ss.reduce((x, q) => x + q.unsplit, 0);
    if (unsplit) own.push({ level: 'warn', text: name + ': ' + unsplit + ' bar(s) span a range edge without trade times to split by and are left out — choose a smaller bar size' });
    if (!inside.length) { own.push({ level: 'info', text: name + ': no trades inside' }); notes.push(...own); continue; }
    const noPrice = inside.reduce((x, q) => x + q.noPrice, 0), unlocated = inside.reduce((x, q) => x + q.unlocated, 0);
    if (noPrice) own.push({ level: 'warn', text: name + ': ' + noPrice + ' bar(s) traded ' + unlocated + ' contracts without price detail: not placed at any price' });
    let p: Profile;
    if (inside.length === 1) p = inside[0].profile;
    else { const rows = new Map<number, [number, number, number]>(); let total = 0; for (const x of inside) for (const [t, r] of x.profile.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; } p = finishProfile(rows, total, va); }
    const d: DrawnProfile = { keys: [], startUs: from, first: inside[0].first, last: inside[inside.length - 1].last, profile: p, ...sides(p), noPriceVolume: unlocated, unsplit,
      developing: lastUs < to, partial: from < o.loadedFromUs, notes: own, boundary: { kind: 'time', us: to }, devScope: { i0, i1, segmentOf, keys: inside.map(q => q.key) } };
    unknownNote(d, s.variant); profiles.push(d);
  }
  return { profiles, notes };
}
/** First index whose bar starts at or after us (bars are in start order). */
const lowerBound = (bars: Bar[], us: number) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].start < us) lo = m + 1; else hi = m; } return lo; };
const overlapNote = (notes: LayoutNote[]) => { if (!notes.some(n => n.text.startsWith('ranges overlap'))) notes.push({ level: 'info', text: 'ranges overlap: a trade inside two of them counts once' }); };

/**
 * Swing-scoped profiles (rules in the header; E04, docs/STUDIES.md#e04): legs between the Zig Zag study's confirmed swings, the
 * last N (the newest developing). Reversal by ticks, percent of the swing's price or a multiple of ATR(14) at the swing bar.
 * Each leg states its swings with the bar (and time) that confirmed them, and its statistics (volume, delta, duration, ticks
 * travelled — the Volume Swing study's legStats). Whole bars: the swing bar's volume belongs to the leg it ends; a bar's
 * trades are not split at the extreme.
 */
export function swingsLayout(bars: Bar[], s: LayoutSettings, o: { fmt?: (us: number) => string } = {}) {
  const mode = s.revMode ?? 'ticks', fmt = o.fmt ?? ((us: number) => new Date(us / 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
  const what = mode === 'percent' ? (s.revPercent ?? 0.1) + ' % of the swing price' : mode === 'atr' ? (s.revAtr ?? 3) + ' × ATR(14) at the swing bar' : s.reversal + ' ticks';
  const notes: LayoutNote[] = [{ level: 'info', text: 'swing legs from the Zig Zag study\'s confirmed swings (reversal ' + what + '): a leg holds the bars after one swing bar up to and including the next; whole bars' }];
  if (!bars.length) return { profiles: [] as DrawnProfile[], notes };
  const rev = reversalOf(bars, mode, mode === 'percent' ? (s.revPercent ?? 0.1) : mode === 'atr' ? (s.revAtr ?? 3) : s.reversal, 14) as any;
  const { pivots, legs } = swingLegs(bars, rev) as { pivots: SwingPoint[]; legs: { a: number; b: number; from: SwingPoint; to: SwingPoint | null; developing: boolean }[] };
  if (!pivots.length) { notes.push({ level: 'info', text: 'no swing confirmed yet at this reversal' }); return { profiles: [] as DrawnProfile[], notes }; }
  notes.push({ level: 'info', text: 'whole bars: the swing bar\'s volume belongs to the leg it ends; a bar\'s trades are not split at the extreme' });
  const va = s.vaPercent / 100, chosen = legs.slice(-Math.max(1, Math.min(50, s.sessions)));
  const sw = (q: SwingPoint) => 'swing ' + q.kind + ' ' + q.price + 't at ' + fmt(bars[q.index].start) + ', confirmed by the bar of ' + fmt(bars[q.confirmedAt].start);
  const profiles = chosen.map(l => {
    const stats = legStats(bars, l), own: LayoutNote[] = [{ level: 'info', text: 'leg from ' + sw(l.from) + (l.to ? ' to ' + sw(l.to) : ' (end not confirmed yet)') + ' · ' + legLabel(stats) }];
    if (l.developing) own.push({ level: 'info', text: 'the newest leg is still developing (its end is not a confirmed swing)' }, { level: 'info', text: 'provisional: when its end swing is confirmed, the bars after that swing bar move to the next leg' });
    const d = barsProfile(bars, l.a, l.b, va, l.developing, own); d.swing = { from: l.from, to: l.to, stats }; unknownNote(d, s.variant); return d;
  });
  return { profiles, notes };
}

export type VariantRow = { lo: number; hi: number; sell: number; buy: number; unknown: number; total: number; delta: number; poc: boolean; inValue: boolean };
/** A profile's display rows (rows of n ticks; composite.ts groupRows), highest first, with what each variant draws. */
export function variantRows(p: Profile, rowTicks = 1): VariantRow[] {
  return groupRows(p, Math.max(1, rowTicks)).map(b => ({ ...b, total: b.sell + b.buy + b.unknown, delta: b.buy - b.sell }));
}
/** The length a variant gives a row (delta: signed). */
export const variantValue = (r: VariantRow, v: ProfileVariant) => v === 'bid' ? r.sell : v === 'ask' ? r.buy : v === 'delta' ? r.delta : r.total;
/** The largest |value| a variant draws over some profiles' rows (the scale). */
export function variantMax(rows: VariantRow[][], v: ProfileVariant): number {
  // Scan rows instead of spreading them into Math.max: many sessions can exceed the engine's argument limit.
  let max = 0;
  for (const profile of rows) for (const row of profile) max = Math.max(max, Math.abs(variantValue(row, v)));
  return max;
}

/**
 * A display row's aggressor ratio (rule in the header; docs/STUDIES.md "Ratio"): the larger side ÷ the smaller, toward the
 * larger side; one-sided rows have no finite ratio (Infinity) and draw full; equal sides ratio 1 (nothing drawn); no side
 * at all: null. len = the share of the half width drawn: min(1, (ratio − 1) ÷ (cap − 1)).
 */
export function rowRatio(r: { sell: number; buy: number }, cap = 4): { side: 'ask' | 'bid' | null; ratio: number | null; len: number } {
  const { sell, buy } = r;
  if (sell <= 0 && buy <= 0) return { side: null, ratio: null, len: 0 };
  if (sell <= 0) return { side: 'ask', ratio: Infinity, len: 1 };
  if (buy <= 0) return { side: 'bid', ratio: Infinity, len: 1 };
  const ratio = Math.max(buy, sell) / Math.min(buy, sell), side = buy > sell ? 'ask' : sell > buy ? 'bid' : null;
  return { side, ratio, len: side ? Math.min(1, (ratio - 1) / (Math.max(1.5, cap) - 1)) : 0 };
}
/**
 * Diagonal imbalances on a profile's display rows (rule in the header): the footprint's own function (core/orderflow.mjs
 * imbalances) over rows keyed by their low tick, one display row apart (step = row size). Returns the rows (by low tick).
 */
export function rowImbalances(rows: VariantRow[], rowTicks = 1, ratio = 3, minVolume = 5, stack = 3) {
  const fp = new Map<number, number[]>(); for (const r of rows) fp.set(r.lo, [r.sell, r.buy, r.unknown]);
  return imbalances(fp, ratio, minVolume, Math.max(1, rowTicks), stack) as { buy: Set<number>; sell: Set<number>; stackedBuy: [number, number][]; stackedSell: [number, number][] };
}

export type ProfileNaked = { kind: NakedKind; tick: number; touchedAt: number | null; byRange: boolean };
export type ProfileLevels = { naked: ProfileNaked[]; nodes: VolumeNode[] };
/**
 * Levels on every drawn profile (rules in the header; docs/STUDIES.md "Levels on every layout"): naked POC (and VAH / VAL)
 * of each complete profile until the first later trade at the price after its end (levels.ts firstTouch, the profile
 * levels' touch rule), and its volume nodes (levels.ts volumeNodes). Developing profiles have no naked levels.
 */
export function layoutLevels(bars: Bar[], profiles: DrawnProfile[], o: { kinds?: NakedKind[]; naked?: boolean; nodes?: { smooth: number; minPct: number } | null; tape?: Tape | null; segmentOf: (us: number) => number }) {
  const kinds = o.kinds ?? ['poc'], notes: LayoutNote[] = []; let unknown = 0, byRange = 0;
  const out: ProfileLevels[] = profiles.map(d => {
    const naked: ProfileNaked[] = [];
    if (o.naked && !d.developing) {
      const b: TouchBoundary = d.boundary.kind === 'session' ? sessionBoundary(d.boundary.key, o.segmentOf) : d.boundary.kind === 'time' ? timeBoundary(d.boundary.us) : barBoundary(d.last);
      for (const kind of kinds) {
        const tick = d.profile[kind]; if (tick === null) continue;
        const t = firstTouch(bars, tick, d.last, b, o.tape); unknown += t.unknown; if (t.byRange) byRange++;
        naked.push({ kind, tick, touchedAt: t.at, byRange: t.byRange });
      }
    }
    return { naked, nodes: o.nodes ? volumeNodes(d.profile, o.nodes).nodes : [] };
  });
  if (unknown) notes.push({ level: 'info', text: unknown + ' check(s) against a history bar crossing a profile\'s end could not tell before from after: such a bar is not counted as revisiting a level' });
  if (byRange) notes.push({ level: 'info', text: byRange + ' level(s) counted as traded again by a history bar\'s low–high range (its source sent no price detail for all of its volume): the exact price may not have traded' });
  if (o.naked && profiles.length && profiles.every(d => d.developing)) notes.push({ level: 'info', text: 'naked levels: no complete profile yet (a developing profile has none)' });
  return { levels: out, notes };
}

/** Comparable digest (tests, inspection hook). */
export const layoutDigest = (r: ReturnType<typeof profileLayout>, rowTicks = 1) => ({
  profiles: r.profiles.map(d => ({ keys: d.keys, first: d.first, last: d.last, poc: d.profile.poc, val: d.profile.val, vah: d.profile.vah, total: d.profile.total, sell: d.sell, buy: d.buy, unknown: d.unknown,
    noPriceVolume: d.noPriceVolume, unsplit: d.unsplit, developing: d.developing, partial: d.partial, rows: variantRows(d.profile, rowTicks).map(x => [x.lo, x.hi, x.sell, x.buy, x.unknown]), notes: d.notes.map(n => n.level + ': ' + n.text) })),
  notes: r.notes.map(n => n.level + ': ' + n.text),
});

/**
 * Developing (per-bar) POC / VAH / VAL of a whole-bar profile (the visible-bars and swing-leg scopes, F09.04 / F09.05; rules in
 * docs/STUDIES.md "Developing levels on profile scopes"): at bar i (first ≤ i ≤ last), the desk's one profile definition
 * (finishProfile, `va`) over the profile's bars first..i — exactly the profile it had when bar i was its newest bar, nothing
 * later. Index k of each array is bar first + k. Bars without price detail add nothing (their volume is stated by the profile).
 */
export function developingWholeBars(bars: Bar[], first: number, last: number, va: number): { poc: (number | null)[]; vah: (number | null)[]; val: (number | null)[] } {
  const rows = new Map<number, [number, number, number]>(), out = { poc: [] as (number | null)[], vah: [] as (number | null)[], val: [] as (number | null)[] }; let total = 0;
  for (let i = first; i <= last && i < bars.length; i++) {
    for (const [t, r] of bars[i].fp) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
    const p = finishProfile(rows, total, va); out.poc.push(p.poc); out.vah.push(p.vah); out.val.push(p.val);
  }
  return out;
}


/**
 * Developing POC / VAH / VAL of a profile made of several reset segments — a composite of sessions, combined dates, a typed
 * range or the union of combined ranges (docs/DEFINITIONS.md#developing-composite, TradeDesk's definition): at bar i
 * (first ≤ i ≤ last) the desk's one profile definition (finishProfile, `va`) over every trade of the member segments (`keys`)
 * up to the end of bar i — earlier member sessions whole, the current one so far, split by trade time at boundaries and range
 * edges exactly as the profile is (levels.ts contributions); a bar crossing a boundary without trade times adds nothing (as
 * in the profile). At the last bar it equals the profile's POC / VAH / VAL. Index k of each array is bar first + k.
 */
export function developingKeys(bars: Bar[], o: { segmentOf: (us: number) => number; keyUs?: number; tape?: Tape | null }, keys: number[], first: number, last: number, va: number) {
  const member = new Set(keys), rows = new Map<number, [number, number, number]>(), out = { poc: [] as (number | null)[], vah: [] as (number | null)[], val: [] as (number | null)[] };
  const byBar = new Map<number, Map<number, [number, number, number]>[]>();
  for (const c of contributions(bars.slice(0, last + 1), o)) if (member.has(c.key) && !c.unsplit) { let l = byBar.get(c.i); if (!l) byBar.set(c.i, l = []); l.push(c.rows); }
  let total = 0;
  for (let i = 0; i <= last; i++) {
    for (const r0 of byBar.get(i) || []) for (const [t, r] of r0) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
    if (i < first) continue;
    if (total > 0) { const p = finishProfile(rows, total, va); out.poc.push(p.poc); out.vah.push(p.vah); out.val.push(p.val); } else { out.poc.push(null); out.vah.push(null); out.val.push(null); }
  }
  return out;
}

/**
 * A whole-bar profile under the footprint's size filter (F09.02 for other studies; DEFINITIONS #size-filter-studies,
 * TradeDesk's definition): each bar's rows are its footprint cells at one tick with the filter (footprint.ts footprintCells
 * — only prints, or aggressive orders, of at least `minSize`), POC / value area by the desk's one definition over those
 * rows. A bar without trade sizes (history) cannot be filtered: it is left out (never counted unfiltered) and counted in
 * `unfiltered`. Also the shown and total contracts. minSize 0: the plain profile (filter off).
 */
export function sizeFilteredProfile(bars: Bar[], a: number, b: number, o: { minSize: number; unit: 'print' | 'order'; tape?: Tape | null; va?: number }) {
  const va = o.va ?? 0.7, rows = new Map<number, [number, number, number]>(); let total = 0, shown = 0, all = 0, unfiltered = 0;
  for (let i = Math.max(0, a); i <= b && i < bars.length; i++) {
    const bar = bars[i]; all += bar.volume;
    if (!(o.minSize > 0)) { for (const [t, r] of bar.fp) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; } continue; }
    const c = footprintCells(bar, 1, { minSize: o.minSize, unit: o.unit, tape: o.tape });
    if (c.filter === 'unavailable') { if (bar.volume > 0) unfiltered++; continue; }
    for (const [t, r] of c.rows) { let row = rows.get(t); if (!row) rows.set(t, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; total += r[0] + r[1] + r[2]; }
  }
  shown = total;
  return { profile: finishProfile(rows, total, va), shown, all, unfiltered, filtered: o.minSize > 0 };
}
