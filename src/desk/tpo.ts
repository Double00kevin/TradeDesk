// TPO / market profile periods (PROJECT F09.06): configurable period length, letter or block display and saved
// settings for the chart's TPO column. Pure functions over the chart's bars (and, where a bar spans two periods,
// the store tape it was built from), so they are testable and identical wherever they run.
//
// Rules (our implementation; docs/STUDIES.md#tpo-periods):
//  * Session: the ETH trading session of the newest observation (the last trade, or the end of the last history row),
//    not of the newest bar's start: a bar that crosses the session open is part of it, and only its trades from the
//    open on count (each by its own time); a history bar crossing the open is left out and reported. Nothing from the
//    previous session enters the profile.
//  * Periods are fixed-length brackets counted from the session open (the chart's ETH trading-session start):
//    period k covers [open + k·P, open + (k+1)·P). A period's identity is its index k from the open (with its
//    start time), so a period without a bar keeps its letter: the next period's letter is skipped, never reused.
//  * Observed (default; DASHBOARD_DESIGN TPO contract): a price counts once for a period when an execution at that
//    price is in the data for that period — a trade in the tape, or a price row of a history minute's
//    volume-at-price profile. Prices between them that did not trade are NOT filled in.
//  * Range-filled (separately named "TPO≈", an approximation): every price between a period's lowest and highest
//    observed price counts, traded there or not.
//  * A bar wholly inside one period gives its prices to that period. A tape-built bar that spans two periods (a
//    coarse or non-time bar) is split by its trades' own times. A bar without trade times inside it (a history
//    bar) that spans two periods cannot be split: it is left out and reported, never assigned to a guessed period.
//  * Volume without price detail (a history minute whose source sent no profile, or only part of it) adds no
//    price in observed mode (in TPO≈ that bar's low–high range is used). The prices the source did locate are kept;
//    the bar is reported with how many of its contracts have no price.
//  * Letters A–Z then a–z (52). From the 53rd period on, letters repeat as a second (third …) cycle: the cycle is
//    kept with each period, drawn in a different colour and stated in the notes — never silently wrapped.
//  * TPO counts time opportunities at a price, not traded volume: no volume enters a count.
//  * Value area (tpoValueArea): from TPO counts only, starting at the TPO POC (definition above), grown two price rows
//    at a time — compare the next two rows above with the next two below by their TPO counts, add the larger pair; on
//    equal sums add the upper pair; at the profile edge the remaining single row counts as the pair; a price inside
//    the range with no TPO counts 0 — until the rows inside hold at least the chosen share (50–95 %, default 70 %) of
//    all TPOs. The same stepping rule as the desk's volume value area (studies.ts finishProfile), applied to periods.
//  * Session filter (tpoSessionProfile; setting "Session"): ETH (default) = the whole trading session, periods from the
//    session open, exactly as above. RTH = regular hours only: the window [RTH open, RTH close) of the desk's exchange
//    session table (src/core/session.mjs rthWindow; the same table and rule as the Initial Balance study), chosen from the
//    newest observation — that trading day's RTH once it has opened, otherwise the previous trading day's (complete) RTH.
//    Periods are counted from the RTH open (A = the first period after it). Trades count by their own time: before the
//    open or at / after the close they are not in the profile; a tape-built bar crossing the open or close is split trade
//    by trade; a history bar spanning the open or close cannot be split and is left out and reported. Everything else
//    (observed / TPO≈, unknown price detail, letters, POC, value area, split columns) is unchanged and applies to the
//    window shown. No holiday / early-close calendar: the fixed session table is used (stated in the notes).
//  * Profile scope (tpoScopeProfile; setting "Profile"): current (default; exactly the session filter above), previous
//    (the session or RTH window before the current one), multiple (the last N, each its own profile side by side),
//    composite (the last N combined into one profile) or custom (a typed exchange-time range [from, to)). Every scope is
//    built from the same session windows (ETH sessions, or RTH windows from the session table), each computed exactly
//    like the current one: periods from that window's open, trades by their own time, bars crossing a boundary split by
//    trade time or left out and reported, coverage notes per session. A custom range keeps period identity relative to
//    each session's (or RTH) open and is clipped to the range: trades before "from" or from "to" on are not counted.
//    Composite and custom profiles count a price once per period of each session (a TPO is a (session, period) pair);
//    letters restart in each session and the hover names the session. POC and value area use the same rules on the
//    profile shown (multiple: each session's own; the chart lines use the newest). A session the loaded data does not
//    reach is reported (load more history days), never filled.
//  * TPO levels (tpoLevels; setting "Single prints, tails and poor extremes"): on the profile shown (one session, each
//    side-by-side session, or a composite), by TPO counts per price from its low to its high. A single-print run is a
//    maximal run of consecutive prices each counted by exactly one TPO, at least the chosen number of prices long (1–20,
//    default 2). A run that reaches the profile's high is a selling tail, one that reaches its low a buying tail; the rest
//    are single prints. A price inside the range with no TPO (observed mode: not traded) breaks a run and is counted
//    separately (TPO≈ has none). A poor high / low: the extreme price is counted by two or more TPOs. On a profile that
//    may still be in progress these are provisional (stated).
//  * Period splitting (tpoSplit; display only): the same result shown as one column per period, from the first to the
//    last period with a bar, each with exactly the prices that period counts in the combined profile (so split and
//    combined hold the same TPOs, and POC / value area always come from the combined profile). A period without a bar
//    in between keeps its own empty column (its letter skipped, never reused); a period whose bar(s) traded without any
//    located price keeps its column with its prices and range unknown (never a range from zero or OHLC in observed mode).
//    Letters, cycles, observed / TPO≈ and the
//    coverage notes are those of the combined result. When more columns exist than fit, the newest are shown and the
//    number of earlier columns not shown is stated (tpoSplitWindow); nothing is merged or dropped from the data. The view
//    scrolls by an offset counted from the newest column (newer columns not shown are stated too).
//  * Custom window (session 'custom', tpoCustomWindow): a daily HH:MM–HH:MM exchange-time window per trading date of the
//    session table ([d from, d to), or from the calendar day before when from > to); otherwise exactly the RTH rule.
//  * Excess / ledges (tpoLevels): an extreme is excess when a tail reaches it, poor with two or more TPOs, else neither; a
//    ledge is a run of ≥ L equal TPO counts c ≥ 2 with a smaller count just above or below inside the profile.
//  * Naked TPO POCs (tpoNakedPocs): each of the newest N complete windows' TPO POC until a trade at it at or after the
//    window's end (levels.ts firstTouch). IB on the TPO (tpoIb): the price range of the first n periods of one window.

import type { Bar } from './bars';
import type { Tape } from '../core/tape.mjs';
import { FLAG } from '../core/tape.mjs';
import { rthWindow, sessionStart, tradingDate, sessionFor, localToUtc, sessionCalendar } from '../core/session.mjs';
import { parseAnchor } from '../core/vwap.mjs';
import { firstTouch, timeBoundary } from './levels';

export const TPO_VERSION = 1;
export const TPO_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
export const TPO_MIN_PERIOD = 1, TPO_MAX_PERIOD = 240;
export type TpoDisplay = 'letters' | 'blocks';
export type TpoSource = 'observed' | 'range';
/** The settings a chart keeps for its TPO column (with the workspace and chart templates). */
export type TpoVaShow = 'column' | 'lines' | 'off';
export const TPO_VA_MIN = 50, TPO_VA_MAX = 95;
/** The TPO column's width range (pixels; kept with the chart's profile columns). */
export const TPO_MIN_WIDTH = 60, TPO_MAX_WIDTH = 800;
/** Combined profile (one row of letters per price), each period in its own column, or split columns beside the combined profile. */
export type TpoLayout = 'combined' | 'split' | 'both';
/** Whole trading session (ETH, from the session open), regular hours only (RTH, from the RTH open) or a custom daily window. */
export type TpoSession = 'eth' | 'rth' | 'custom';
/** Which sessions the profile covers (rules in the header). */
export type TpoScope = 'current' | 'previous' | 'multiple' | 'composite' | 'custom' | 'dates';
export const TPO_MIN_SESSIONS = 2, TPO_MAX_SESSIONS = 20, TPO_MAX_PIECES = 30;
/** Composite / custom profiles: a TPO key is session index × TPO_KEY_BASE + period index (tpoKeyInfo decodes it). */
export const TPO_KEY_BASE = 100000;
/** Shortest single-print run marked (prices). */
export const TPO_MIN_SINGLE = 1, TPO_MAX_SINGLE = 20;
export type TpoSettings = { version: number; periodMinutes: number; display: TpoDisplay; source: TpoSource;
  /** Value area share of all TPOs (whole percent 50–95) and where VAH/VAL are shown: in the column, also as chart lines, or not. */
  vaPercent: number; vaShow: TpoVaShow;
  /** Combined, split by period, or both side by side (display only: every calculation uses the combined profile). */
  layout: TpoLayout;
  /** The profile's window: the whole session (ETH) or regular hours only (RTH); applies to every view and value. */
  session: TpoSession;
  /** Profile scope; the number of sessions for multiple / composite (2–20); the custom range (exchange time, YYYY-MM-DD HH:MM). */
  scope: TpoScope; sessions: number; customFrom: string; customTo: string;
  /** Scope 'dates' (chart residuals batch): chosen trading dates (YYYY-MM-DD, comma-separated; at most TPO_MAX_SESSIONS), each side by side or combined. Absent: none. */
  dates?: string; datesCombine?: boolean;
  /** Mark single prints, tails and poor highs / lows (tpoLevels), and the shortest run of single prints marked (prices). */
  levels: boolean; singleMin: number;
  /** Custom daily window (session 'custom'): from / to as HH:MM exchange time (tpoCustomWindow). */
  windowFrom: string; windowTo: string;
  /** Shortest ledge (prices, tpoLevels); naked TPO POCs of the earlier windows checked (tpoNakedPocs); IB on the TPO over the first IB periods (tpoIb). */
  ledgeMin: number; nakedPoc: boolean; nakedMax: number; ib: boolean; ibPeriods: number;
  /** Also naked TPO VAH / VAL of the same windows (their TPO value area at vaPercent; absent: off — older saved charts unchanged). */
  nakedVa?: boolean };
export const TPO_MIN_LEDGE = 2, TPO_MAX_LEDGE = 20, TPO_MAX_NAKED = 20, TPO_MAX_IB_PERIODS = 8;
export const defaultTpoSettings = (): TpoSettings => ({ version: TPO_VERSION, periodMinutes: 30, display: 'letters', source: 'observed', vaPercent: 70, vaShow: 'column', layout: 'combined', session: 'eth', scope: 'current', sessions: 3, customFrom: '', customTo: '', levels: false, singleMin: 2,
  windowFrom: '08:30', windowTo: '11:30', ledgeMin: 3, nakedPoc: false, nakedMax: 5, ib: false, ibPeriods: 2 });

/** Settings from saved state: anything malformed is reported and replaced by the default (never guessed). */
export function readTpoSettings(x: any): { settings: TpoSettings; problems: string[] } {
  const s = defaultTpoSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  if (x.periodMinutes !== undefined) { const p = Number(x.periodMinutes); if (Number.isInteger(p) && p >= TPO_MIN_PERIOD && p <= TPO_MAX_PERIOD) s.periodMinutes = p; else problems.push('TPO period must be a whole number of minutes ' + TPO_MIN_PERIOD + '–' + TPO_MAX_PERIOD + ': 30 used'); }
  if (x.display === 'letters' || x.display === 'blocks') s.display = x.display; else if (x.display !== undefined) problems.push('unknown TPO display ' + JSON.stringify(x.display) + ': letters used');
  if (x.source === 'observed' || x.source === 'range') s.source = x.source; else if (x.source !== undefined) problems.push('unknown TPO price rule ' + JSON.stringify(x.source) + ': observed used');
  // Value-area settings (added later: absent in older saved charts → the defaults, silently).
  if (x.vaPercent !== undefined) { const v = Number(x.vaPercent); if (Number.isInteger(v) && v >= TPO_VA_MIN && v <= TPO_VA_MAX) s.vaPercent = v; else problems.push('TPO value area must be a whole percent ' + TPO_VA_MIN + '–' + TPO_VA_MAX + ': 70 used'); }
  if (x.vaShow === 'column' || x.vaShow === 'lines' || x.vaShow === 'off') s.vaShow = x.vaShow; else if (x.vaShow !== undefined) problems.push('unknown TPO value-area display ' + JSON.stringify(x.vaShow) + ': column used');
  // Split layout (added later: absent in older saved charts → combined, silently).
  if (x.layout === 'combined' || x.layout === 'split' || x.layout === 'both') s.layout = x.layout; else if (x.layout !== undefined) problems.push('unknown TPO layout ' + JSON.stringify(x.layout) + ': combined used');
  // Session filter (added later: absent in older saved charts → ETH, the whole session, silently).
  if (x.session === 'eth' || x.session === 'rth' || x.session === 'custom') s.session = x.session; else if (x.session !== undefined) problems.push('unknown TPO session ' + JSON.stringify(x.session) + ': ETH (whole session) used');
  // Custom window (added later: absent → 08:30–11:30, silently). A malformed or empty window cannot be used: the session falls back to ETH.
  for (const k of ['windowFrom', 'windowTo'] as const) if (x[k] !== undefined) { const v = String(x[k]).trim(); if (parseClock(v) !== null) s[k] = v; else problems.push('TPO custom window ' + (k === 'windowFrom' ? 'start' : 'end') + ' ' + JSON.stringify(v) + ' is not a time of day (HH:MM): ' + s[k] + ' used'); }
  if (s.session === 'custom' && parseClock(s.windowFrom) === parseClock(s.windowTo)) { problems.push('TPO custom window ' + s.windowFrom + '–' + s.windowTo + ' is empty (start = end; use ETH for a whole session): ETH used'); s.session = 'eth'; }
  // Profile scope (added later: absent in older saved charts → the current session, silently).
  if (['current', 'previous', 'multiple', 'composite', 'custom', 'dates'].includes(x.scope)) s.scope = x.scope; else if (x.scope !== undefined) problems.push('unknown TPO profile scope ' + JSON.stringify(x.scope) + ': current session used');
  if (x.sessions !== undefined) { const n = Number(x.sessions); if (Number.isInteger(n) && n >= TPO_MIN_SESSIONS && n <= TPO_MAX_SESSIONS) s.sessions = n; else problems.push('TPO sessions must be a whole number ' + TPO_MIN_SESSIONS + '–' + TPO_MAX_SESSIONS + ': 3 used'); }
  for (const k of ['customFrom', 'customTo'] as const) if (x[k] !== undefined) {
    const v = String(x[k]).trim(), ok = v === '' || !parseAnchor(v, undefined).error;
    if (ok) s[k] = v; else problems.push('TPO custom range ' + (k === 'customFrom' ? 'start' : 'end') + ' ' + JSON.stringify(v) + ' is not a date and time (YYYY-MM-DD HH:MM): cleared');
  }
  // TPO levels (added later: absent in older saved charts → off, run 2, silently).
  if (x.levels !== undefined) { if (typeof x.levels === 'boolean') s.levels = x.levels; else problems.push('TPO levels setting must be on or off: off used'); }
  if (x.singleMin !== undefined) { const n = Number(x.singleMin); if (Number.isInteger(n) && n >= TPO_MIN_SINGLE && n <= TPO_MAX_SINGLE) s.singleMin = n; else problems.push('TPO single-print run must be a whole number of prices ' + TPO_MIN_SINGLE + '–' + TPO_MAX_SINGLE + ': 2 used'); }
  // Ledges, naked TPO POCs and IB on the TPO (added later: absent → 3 / off 5 / off 2, silently).
  const int = (k: 'ledgeMin' | 'nakedMax' | 'ibPeriods', lo: number, hi: number, what: string) => { if (x[k] === undefined) return; const n = Number(x[k]); if (Number.isInteger(n) && n >= lo && n <= hi) s[k] = n; else problems.push('TPO ' + what + ' must be a whole number ' + lo + '–' + hi + ': ' + s[k] + ' used'); };
  int('ledgeMin', TPO_MIN_LEDGE, TPO_MAX_LEDGE, 'shortest ledge'); int('nakedMax', 1, TPO_MAX_NAKED, 'windows checked for naked POCs'); int('ibPeriods', 1, TPO_MAX_IB_PERIODS, 'IB periods');
  for (const k of ['nakedPoc', 'ib'] as const) if (x[k] !== undefined) { if (typeof x[k] === 'boolean') s[k] = x[k]; else problems.push('TPO ' + (k === 'ib' ? 'initial balance' : 'naked POCs') + ' setting must be on or off: off used'); }
  if (x.dates !== undefined) { if (typeof x.dates === 'string') { const r = parseTpoDates(x.dates); s.dates = r.dates.join(', '); problems.push(...r.problems); } else problems.push('TPO dates must be text: cleared'); }
  if (x.datesCombine !== undefined) { if (typeof x.datesCombine === 'boolean') s.datesCombine = x.datesCombine; else problems.push('TPO dates combined must be on or off: off used'); }
  if (x.nakedVa !== undefined) { if (typeof x.nakedVa === 'boolean') s.nakedVa = x.nakedVa; else problems.push('TPO naked value-area highs / lows must be on or off: off used'); }
  return { settings: s, problems };
}
/** Trading dates typed as YYYY-MM-DD (comma, semicolon or space separated; real calendar dates; at most TPO_MAX_SESSIONS, sorted, unique). */
export function parseTpoDates(text: string): { dates: string[]; problems: string[] } {
  const out = new Set<string>(), problems: string[] = [];
  for (const d of String(text).split(/[\s,;]+/).filter(Boolean)) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d), ok = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === d;
    if (!ok) { problems.push('TPO date ' + JSON.stringify(d) + ' is not a date (YYYY-MM-DD): left out'); continue; }
    out.add(d);
  }
  const dates = [...out].sort();
  if (dates.length > TPO_MAX_SESSIONS) { problems.push('more than ' + TPO_MAX_SESSIONS + ' TPO dates: the newest ' + TPO_MAX_SESSIONS + ' are used'); return { dates: dates.slice(-TPO_MAX_SESSIONS), problems }; }
  return { dates, problems };
}
/** A time of day "HH:MM" (00:00–23:59) → minutes after midnight; null when it is not one. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim()); if (!m) return null;
  const h = Number(m[1]), mi = Number(m[2]); return h <= 23 && mi <= 59 ? h * 60 + mi : null;
}

/** The letter of period k (0 = the first period of the session) and its cycle (0 = first 52 periods). */
export const tpoLetter = (k: number) => ({ letter: TPO_ALPHABET[k % TPO_ALPHABET.length], cycle: Math.floor(k / TPO_ALPHABET.length) });

export type TpoPeriod = { k: number; letter: string; cycle: number; startUs: number; prices: number; bars: number };
export type TpoNote = { level: 'info' | 'warn'; text: string };
export type TpoResult = {
  periodUs: number; anchorUs: number; source: TpoSource;
  /** Periods with at least one placed bar, in order (identity k from the session open). */
  periods: TpoPeriod[];
  /** price (tick) → the periods (k, ascending) that count it; the TPO count is the list's length. */
  rows: Map<number, number[]>;
  /** Most periods; tie: nearest the middle of the profile's range, then the lower price. null when empty. */
  poc: number | null; max: number; high: number | null; low: number | null;
  /** Empty periods between the first and last placed period (their letters are skipped). */
  skipped: number[];
  notes: TpoNote[];
  /** Composite / custom profiles only: keys are session × TPO_KEY_BASE + period; the sessions' opens and labels (tpoKeyInfo). */
  keys?: { sessions: { anchorUs: number; label: string }[] };
};
/** A period key's identity: letter, cycle, start time and (composite / custom) its session's label. */
export function tpoKeyInfo(r: TpoResult, key: number): { k: number; letter: string; cycle: number; startUs: number; session: string | null; s: number } {
  if (!r.keys) return { k: key, ...tpoLetter(key), startUs: r.anchorUs + key * r.periodUs, session: null, s: 0 };
  const s = Math.floor(key / TPO_KEY_BASE), k = key - s * TPO_KEY_BASE, se = r.keys.sessions[s];
  return { k, ...tpoLetter(k), startUs: se.anchorUs + k * r.periodUs, session: se.label, s };
}
export type TpoOptions = {
  periodMinutes: number; anchorUs: number; source?: TpoSource;
  /** The tape the live bars were built from (bar.first..bar.last index it); needed to split a bar spanning two periods. */
  tape?: Tape | null;
  /** Bar length in seconds when the bars are time bars (null/undefined: tick, volume, range, Renko or delta bars). */
  barSeconds?: number | null;
  /**
   * Where the chart's loaded data begins (µs, all sessions): if it is inside this session, earlier data may be missing.
   * tpoSessionProfile passes the first loaded trade or history source row (tpoLoadedFrom), not a bucket start.
   */
  dataStartUs?: number;
  /** Appended to the data-start time in the coverage note (e.g. that it was taken conservatively). */
  dataStartLabel?: string;
  /** This is the newest session in the data: its last period may still be in progress. */
  latest?: boolean;
  /**
   * End (µs, exclusive) of the window (RTH: the RTH close). Observations at or after it are not counted; a tape-built
   * bar reaching it is split by its trades' times; a bar without trade times that spans it is left out and reported.
   * Undefined (ETH): no end inside the session.
   */
  endUs?: number;
  /**
   * Start (µs) of a custom range inside the window: observations before it are not counted (periods stay counted from
   * anchorUs); a tape-built bar reaching across it is split by trade time, a bar without trade times spanning it is left out.
   */
  startUs?: number;
  /** What anchorUs is called in notes ("session open" by default; "RTH open" for the RTH window). */
  openName?: string;
  /** What the window is called in notes ("session" by default; "RTH window"). */
  scopeName?: string;
  /** Formats a time (µs) for notes, e.g. exchange-time HH:MM. */
  clock?: (us: number) => string;
  /** Per-bar memo (contributions of unchanged bars are reused between frames). */
  memo?: WeakMap<Bar, { key: string; c: Contribution }>;
};
type Contribution = { per: Map<number, { ticks: Set<number>; lo: number; hi: number }>; noPrice: boolean; unlocated: number; reported: number; straddle: boolean };

/** The newest observation (µs) a bar holds: its last trade (tape bars) or the end of its last history row (exclusive end − 1). */
export const lastObservationUs = (b: Bar) => b.history ? Math.max(b.start, b.end - 1) : Math.max(b.start, b.end);
/**
 * The bars of the newest session: the session (open, µs) of the newest observation, and every bar with an observation
 * at or after that open — a bar that crosses the open included (computeTpo keeps only its trades from the open on).
 * sessionOpenUs(t) gives the open (µs) of the session containing t. null without bars.
 */
export function newestSessionBars(bars: Bar[], sessionOpenUs: (us: number) => number): { anchorUs: number; bars: Bar[] } | null {
  const last = bars[bars.length - 1]; if (!last) return null;
  const anchorUs = sessionOpenUs(lastObservationUs(last));
  let first = bars.length; while (first > 0 && lastObservationUs(bars[first - 1]) >= anchorUs) first--;
  return { anchorUs, bars: bars.slice(first) };
}

function contribution(bar: Bar, P: number, anchor: number, o: TpoOptions): Contribution {
  const per: Contribution['per'] = new Map(), k = (t: number) => Math.floor((t - anchor) / P);
  const entry = (period: number, lo: number, hi: number) => { let e = per.get(period); if (!e) per.set(period, e = { ticks: new Set(), lo, hi }); if (lo < e.lo) e.lo = lo; if (hi > e.hi) e.hi = hi; return e; };
  const put = (period: number, tick: number) => entry(period, tick, tick).ticks.add(tick);
  const tradedVolume = (r: [number, number, number]) => r[0] + r[1] + r[2];
  let noPrice = false, unlocated = 0, reported = 0, straddle = false;
  // The span the bar's data can come from: a time bar's whole bucket; a history bar's rows; otherwise its first/last trade times.
  const from = bar.start, to = o.barSeconds ? bar.start + o.barSeconds * 1e6 - 1 : bar.history ? Math.max(bar.start, bar.end - 1) : Math.max(bar.start, bar.end);
  const end = o.endUs ?? Infinity; // the window's end (RTH close); none for the whole session
  const begin = o.startUs ?? -Infinity; // a custom range's start inside the window; none otherwise
  if (k(to) < 0 || from >= end || to < begin) return { per, noPrice, unlocated, reported, straddle }; // wholly before the open / range start, or from the window's end on: not this window's data
  if (k(from) === k(to) && to < end && from >= begin) {
    const p = k(from); let any = false, located = 0;
    for (const [tick, r] of bar.fp) if (!bar.history || tradedVolume(r) > 0) { put(p, tick); any = true; located += tradedVolume(r); }
    // Price detail missing in whole or in part (a history minute without a profile, or a profile covering only part of the
    // reported volume): the located prices are kept; the rest is reported, never placed.
    if (bar.history ? bar.fpMissing || bar.volume > located : !any && bar.trades > 0) { noPrice = true; reported = bar.volume; unlocated = Math.max(0, bar.volume - located); }
    // The bar's low–high: used only by the range-filled approximation (a history minute without a profile still has one).
    if (Number.isFinite(bar.low) && Number.isFinite(bar.high) && (bar.volume > 0 || bar.trades > 0)) entry(p, bar.low, bar.high);
  } else if (bar.first >= 0 && o.tape) {
    const t = o.tape;
    // Each trade by its own time; trades before this session's open (a bar crossing the open) belong to the previous session.
    // Trades at or after the window's end (RTH close) are not counted.
    for (let i = bar.first; i <= bar.last && i < t.length; i++) if (!(t.flags[i] & FLAG.CANCELLED) && t.time[i] < end && t.time[i] >= begin) { const p = k(t.time[i]); if (p >= 0) put(p, t.tick[i]); }
  } else straddle = true;
  return { per, noPrice, unlocated, reported, straddle };
}

/**
 * The TPO profile of the session that opens at anchorUs. Pass that session's bars (newestSessionBars): a bar crossing
 * the open is assigned trade by trade and only its trades from the open on count; observations before the open never do.
 */
export function computeTpo(bars: Bar[], o: TpoOptions): TpoResult {
  const P = Math.round(o.periodMinutes * 60e6), anchor = o.anchorUs, source = o.source || 'observed';
  if (!(P > 0)) throw new Error('TPO period must be positive');
  const clock = o.clock || ((us: number) => new Date(us / 1000).toISOString().slice(11, 16));
  const per = new Map<number, { ticks: Set<number>; lo: number; hi: number; bars: number }>();
  let noPrice = 0, unlocated = 0, reported = 0, straddle = 0; const straddleAt: number[] = [];
  for (const bar of bars) {
    const key = P + '|' + anchor + '|' + (o.endUs ?? '') + '|' + (o.startUs ?? '') + '|' + (o.barSeconds || 0) + '|' + bar.trades + '|' + bar.last + '|' + bar.volume + '|' + bar.fp.size + '|' + bar.end;
    let c = o.memo?.get(bar); if (!c || c.key !== key) { c = { key, c: contribution(bar, P, anchor, o) }; o.memo?.set(bar, c); }
    if (c.c.noPrice) { noPrice++; unlocated += c.c.unlocated; reported += c.c.reported; }
    if (c.c.straddle) { straddle++; if (straddleAt.length < 3) straddleAt.push(bar.start); }
    for (const [p, e] of c.c.per) {
      let x = per.get(p); if (!x) per.set(p, x = { ticks: new Set(), lo: e.lo, hi: e.hi, bars: 0 });
      for (const t of e.ticks) x.ticks.add(t); if (e.lo < x.lo) x.lo = e.lo; if (e.hi > x.hi) x.hi = e.hi; x.bars++;
    }
  }
  const ks = [...per.keys()].sort((a, b) => a - b), rows = new Map<number, number[]>(), periods: TpoPeriod[] = [];
  for (const p of ks) {
    const e = per.get(p)!, ticks: number[] = [];
    if (source === 'range') for (let t = e.lo; t <= e.hi; t++) ticks.push(t); else ticks.push(...e.ticks);
    for (const t of ticks) { let r = rows.get(t); if (!r) rows.set(t, r = []); r.push(p); }
    periods.push({ k: p, ...tpoLetter(p), startUs: anchor + p * P, prices: ticks.length, bars: e.bars });
  }
  const { max, high, low, poc } = tpoShape(rows);
  const skipped: number[] = []; if (ks.length) for (let p = ks[0]; p <= ks[ks.length - 1]; p++) if (!per.has(p)) skipped.push(p);

  const openName = o.openName || 'session open', scopeName = o.scopeName || 'session';
  const notes: TpoNote[] = [], name = (p: number) => { const l = tpoLetter(p); return l.letter + (l.cycle ? '(' + (l.cycle + 1) + ')' : '') + ' ' + clock(anchor + p * P); };
  if (source === 'range') notes.push({ level: 'info', text: 'TPO≈ range-filled approximation: every price between each period\'s low and high counts, traded there or not' });
  if (ks.length) {
    const first = ks[0];
    const begin = o.startUs !== undefined && o.startUs > anchor ? o.startUs : null;
    if (begin !== null && !(o.dataStartUs !== undefined && o.dataStartUs > begin)) { const m = Math.round((begin - anchor) / 60e6), after = (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' : '') : '') + (m % 60 || m < 60 ? m % 60 + ' min' : '');
      notes.push({ level: 'info', text: 'the chosen range starts at ' + clock(begin) + ' (' + after + ' after the ' + openName + ' ' + clock(anchor) + '): earlier periods are outside the range' + (first > 0 ? ' — the profile starts at period ' + name(first) : '') }); }
    else if (o.dataStartUs !== undefined && o.dataStartUs > anchor) notes.push({ level: 'warn', text: 'the loaded data starts inside this ' + scopeName + ' (' + clock(o.dataStartUs) + (o.dataStartLabel || '') + ', after the ' + openName + ' ' + clock(anchor) + '): earlier periods may be missing' + (first > 0 ? ' — the profile starts at period ' + name(first) : '') });
    else if (first > 0) notes.push({ level: 'info', text: first + ' period(s) from the ' + openName + ' (' + clock(anchor) + ') to the first bar (period ' + name(first) + ') have no bar (no trades recorded or loaded there)' });
    if (skipped.length) notes.push({ level: 'info', text: skipped.length + ' of ' + (ks[ks.length - 1] - first + 1) + ' period(s) from the first to the last bar have no bar (no trades recorded or loaded there): their letters are skipped, not reused — ' + skipped.slice(0, 6).map(name).join(', ') + (skipped.length > 6 ? ' …' : '') });
    if (ks[ks.length - 1] >= TPO_ALPHABET.length) notes.push({ level: 'info', text: 'more than ' + TPO_ALPHABET.length + ' periods: letters repeat from period ' + name(TPO_ALPHABET.length) + ' on, as cycle 2' + (ks[ks.length - 1] >= 2 * TPO_ALPHABET.length ? '+' : '') + ' (drawn in a second colour)' });
    if (o.latest) notes.push({ level: 'info', text: 'the last period (' + name(ks[ks.length - 1]) + ') may still be in progress' });
  }
  if (noPrice) notes.push({ level: 'warn', text: noPrice + ' bar(s) had traded volume without price detail (' + unlocated + ' of ' + reported + ' contracts in them have no price): ' + (source === 'observed' ? 'only the prices the source located are counted; the rest are not filled from the bar range' : 'their located prices and low–high range are used (TPO≈)') });
  if (straddle) notes.push({ level: 'warn', text: straddle + ' bar(s) span two periods (or the ' + openName + (o.endUs !== undefined ? ' or close' : '') + ') and are left out (no trade times inside them to split by), e.g. ' + straddleAt.map(clock).join(', ') + ': choose a chart bar size that divides the ' + o.periodMinutes + '-minute period' });
  return { periodUs: P, anchorUs: anchor, source, periods, rows, poc, max, high, low, skipped, notes };
}

/** Most TPOs, high, low and the POC (most periods; tie: nearest the middle of the range, then the lower price). */
function tpoShape(rows: Map<number, number[]>) {
  let max = 0, high: number | null = null, low: number | null = null;
  for (const [t, r] of rows) { if (r.length > max) max = r.length; if (high === null || t > high) high = t; if (low === null || t < low) low = t; }
  let poc: number | null = null;
  if (rows.size) { const mid = (high! + low!) / 2; for (const [t, r] of rows) if (r.length === max && (poc === null || Math.abs(t - mid) < Math.abs(poc - mid) || (Math.abs(t - mid) === Math.abs(poc - mid) && t < poc))) poc = t; }
  return { max, high, low, poc };
}

/** The RTH window for the newest observation at atUs (µs): that trading day's once it has opened, else the previous one's. */
export function tpoRthWindow(exchange: string, atUs: number): { startUs: number; endUs: number; previousDay: boolean } {
  const ms = Math.floor(atUs / 1000);
  let [open, close] = rthWindow(exchange, ms), previousDay = false;
  // Before this trading day's RTH open: the newest RTH window that has begun is the previous trading day's (the IB rule).
  if (open * 1000 > atUs) { [open, close] = rthWindow(exchange, sessionStart(exchange, ms) - 1); previousDay = true; }
  return { startUs: open * 1000, endUs: close * 1000, previousDay };
}
/** Calendar date YYYY-MM-DD shifted by whole days. */
const shiftDate = (d: string, days: number) => new Date(Date.parse(d + 'T00:00:00Z') + days * 864e5).toISOString().slice(0, 10);
/**
 * One edge of a custom window: wall-clock HH:MM on calendar date d in the exchange's zone (µs). A wall time the clocks skip
 * that day (spring forward) is the instant they jump to (02:30 → 03:00); one that occurs twice (fall back) its first
 * occurrence. Both are stated in `note`.
 */
function wallEdge(exchange: string, d: string, minutes: number): { us: number; note: string | null } {
  const z = (n: number) => String(n).padStart(2, '0'), text = d + ' ' + z(Math.floor(minutes / 60)) + ':' + z(minutes % 60);
  const a = parseAnchor(text, exchange);
  if (a.us !== null) return { us: a.us, note: a.note ? text + ' occurs twice (clocks fall back): the first occurrence is used' : null };
  // Skipped: the first instant after the gap is the next whole hour's wall time (the US and EU changes skip whole hours at the hour).
  for (let h = Math.floor(minutes / 60) + 1; h <= 23; h++) { const b = parseAnchor(d + ' ' + z(h) + ':00', exchange); if (b.us !== null) return { us: b.us, note: text + ' does not exist (clocks spring forward): ' + z(h) + ':00 is used' }; }
  const [y, m, dd] = d.split('-').map(Number); return { us: localToUtc(y, m, dd, Math.floor(minutes / 60), minutes % 60, sessionFor(exchange).zone) * 1000, note: null };
}
/** The trading date before d (Monday's previous is Friday's): the session table's trading date of the instant before d's session open. */
export function previousTradingDate(exchange: string, d: string): string {
  const noon = wallEdge(exchange, d, 12 * 60).us / 1000;
  return tradingDate(exchange, sessionStart(exchange, noon) - 1);
}
export type TpoCustomWindow = { startUs: number; endUs: number; date: string; previousDay: boolean; notes: string[] };
/** A custom daily window (rules in docs/STUDIES.md "Custom window") for trading date d: [d from, d to), or [(d − 1) from, d to) when from > to. */
export function tpoCustomWindowFor(exchange: string, d: string, fromMin: number, toMin: number): TpoCustomWindow {
  const a = wallEdge(exchange, fromMin < toMin ? d : shiftDate(d, -1), fromMin), b = wallEdge(exchange, d, toMin);
  return cutAtEarlyClose(exchange, { startUs: a.us, endUs: b.us, date: d, previousDay: false, notes: [a.note, b.note].filter(Boolean) as string[] });
}
/** The custom window for the newest observation at atUs: its trading date's once it has begun, otherwise the previous trading date's. */
export function tpoCustomWindow(exchange: string, atUs: number, fromMin: number, toMin: number): TpoCustomWindow {
  const d = tradingDate(exchange, Math.floor(atUs / 1000)), w = tpoCustomWindowFor(exchange, d, fromMin, toMin);
  if (w.startUs <= atUs) return w;
  return { ...tpoCustomWindowFor(exchange, previousTradingDate(exchange, d), fromMin, toMin), previousDay: true };
}
/**
 * How the RTH / custom windows are dated (sessions step 10b): with the exchange calendar installed (desk pages), its version
 * and coverage; without it (tests, the server), the weekday table — the original wording, unchanged.
 */
function calendarPhrase(exchange: string, plain: string): string {
  const cal: any = sessionCalendar(); if (!cal) return plain;
  const g = cal.groupFor(exchange)?.id;
  return g ? 'the ' + cal.label + ': holidays, merged holiday trade dates and early closes applied, covered to ' + cal.groups[g].ends : 'no exchange calendar for ' + exchange + ': the weekday session table';
}
/** A custom window cut at its trade date's early close (calendar installed only), stated in its notes. */
function cutAtEarlyClose(exchange: string, w: TpoCustomWindow): TpoCustomWindow {
  const cal: any = sessionCalendar(); if (!cal) return w;
  const d = cal.daySchedule(exchange, null, w.date);
  if (!d.earlyClose || d.close == null || d.close * 1000 >= w.endUs) return w;
  return { ...w, endUs: Math.max(w.startUs, d.close * 1000), notes: [...w.notes, 'cut at the early close ' + d.earlyClose + (d.name ? ' (' + d.name + ')' : '')] };
}
const clockText = (m: number) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
export type TpoLoadedFrom = 'trade' | 'history row' | 'caller' | 'bar (no tape: conservative)';
export type TpoWindow = { session: TpoSession; startUs: number; endUs: number | null; previousDay: boolean; complete: boolean;
  /** Where the loaded data begins (the coverage origin): the first loaded trade or history source row — never a chart bucket start. */
  loadedFromUs: number; loadedFrom: TpoLoadedFrom;
  /** A custom window's trading date (it may start the calendar day before). */
  date?: string };
/**
 * Where the chart's loaded data begins (the Initial Balance study's coverage rule, at the desk's one-minute history
 * resolution): the minute of the first loaded trade of the first tape-built bar, or the first source row (a minute) of the
 * first history bar — never a chart bucket start, so it is the same at every bar size; without trade times, that bar's last
 * observation (conservative: later, so a possibly missing start is reported rather than hidden). A first trade later
 * inside the session's first minute therefore does not warn (the same result the 1-minute chart always gave).
 */
export function tpoLoadedFrom(bars: Bar[], tape?: Tape | null): { us: number; from: TpoLoadedFrom } {
  const b0 = bars[0];
  if (b0.history) return { us: b0.sourceStart ?? lastObservationUs(b0), from: 'history row' };
  if (b0.first >= 0 && tape) for (let i = b0.first; i <= b0.last && i < tape.length; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) return { us: Math.floor(tape.time[i] / 60e6) * 60e6, from: 'trade' };
  return { us: lastObservationUs(b0), from: 'bar (no tape: conservative)' };
}
type TpoWin = { startUs: number; endUs: number; previousDay: boolean; date?: string; notes?: string[] };
/**
 * The windows of a windowed session filter (RTH or a custom daily window; rules in the header and docs/STUDIES.md): the
 * window of the newest observation, the window before one, what they are called and the first note stating the window.
 */
function windowSpec(session: TpoSession, exchange: string, from: string | undefined, to: string | undefined, clock: (us: number) => string) {
  if (session === 'rth') return {
    at: (us: number): TpoWin => tpoRthWindow(exchange, us), before: (w: TpoWin): TpoWin => ({ ...tpoRthWindow(exchange, w.startUs - 1), previousDay: false }),
    openName: 'RTH open', scopeName: 'RTH window', plural: 'RTH windows', pieces: 'RTH window(s)',
    note: (w: TpoWin) => 'RTH only: ' + clock(w.startUs) + '–' + clock(w.endUs) + ' (' + calendarPhrase(exchange, 'the desk\'s exchange session table; no holiday or early-close calendar') + '); periods from the RTH open; trades before the open or from the close on are not counted',
    previous: ' — today\'s RTH has not opened yet: the previous trading day\'s RTH is shown' };
  const f = parseClock(from ?? '') ?? 0, t = parseClock(to ?? '') ?? 0;
  return {
    at: (us: number): TpoWin => tpoCustomWindow(exchange, us, f, t),
    before: (w: TpoWin): TpoWin => tpoCustomWindowFor(exchange, previousTradingDate(exchange, w.date ?? tradingDate(exchange, Math.floor(w.endUs / 1000) - 1)), f, t),
    openName: 'window open', scopeName: 'custom window', plural: 'custom windows', pieces: 'custom window(s)',
    note: (w: TpoWin) => 'custom window ' + clockText(f) + '–' + clockText(t) + ' exchange time (daily, trading date ' + (w.date ?? '') + (f > t ? ', starting the calendar day before' : '') + '; ' + calendarPhrase(exchange, 'the session table\'s trading dates, no holiday or early-close calendar') + '); periods from the window open; trades before its open or from its end on are not counted' + (w.notes?.length ? ' — ' + w.notes.join('; ') : ''),
    previous: ' — today\'s window has not begun yet: the previous trading date\'s window is shown' };
}
/**
 * The TPO profile of the chart's bars for the chosen session filter (rules in the header): ETH = the newest session from
 * its open (newestSessionBars, unchanged); RTH = the RTH window of the newest observation; custom = the custom daily window
 * of the newest observation. The window is returned with the result; RTH / custom add a note stating it. null without bars.
 */
export function tpoSessionProfile(bars: Bar[], o: Omit<TpoOptions, 'anchorUs' | 'endUs' | 'openName' | 'scopeName' | 'latest' | 'dataStartLabel'> & {
  session: TpoSession; exchange: string; sessionOpenUs: (us: number) => number; windowFrom?: string; windowTo?: string }): { result: TpoResult; window: TpoWindow } | null {
  const last = bars[bars.length - 1]; if (!last) return null;
  const { session, exchange, sessionOpenUs, windowFrom, windowTo, ...rest } = o;
  // Coverage origin: the caller's (dataStartUs), else the first loaded observation — never a chart bucket start, so the
  // "loaded data starts inside" warning does not depend on the bar size.
  const lf = rest.dataStartUs !== undefined ? { us: rest.dataStartUs, from: 'caller' as TpoLoadedFrom } : tpoLoadedFrom(bars, rest.tape);
  const opts = { ...rest, dataStartUs: lf.us, dataStartLabel: lf.from === 'bar (no tape: conservative)' ? ' (no trade times available: taken conservatively)' : '' };
  const loaded = { loadedFromUs: lf.us, loadedFrom: lf.from };
  if (session !== 'rth' && session !== 'custom') {
    const sel = newestSessionBars(bars, sessionOpenUs)!;
    return { result: computeTpo(sel.bars, { ...opts, anchorUs: sel.anchorUs, latest: true }), window: { session: 'eth', startUs: sel.anchorUs, endUs: null, previousDay: false, complete: false, ...loaded } };
  }
  const clock = rest.clock || ((us: number) => new Date(us / 1000).toISOString().slice(11, 16));
  const spec = windowSpec(session, exchange, windowFrom, windowTo, clock);
  let at = -Infinity; for (const b of bars) at = Math.max(at, lastObservationUs(b));
  const w = spec.at(at), complete = at >= w.endUs - 1;
  // Bars with an observation inside [open, close): a bar crossing the open or close is included (split or reported by computeTpo).
  const own = bars.filter(b => lastObservationUs(b) >= w.startUs && b.start < w.endUs);
  const result = computeTpo(own, { ...opts, anchorUs: w.startUs, endUs: w.endUs, openName: spec.openName, scopeName: spec.scopeName, latest: !complete && !w.previousDay });
  result.notes.unshift({ level: 'info', text: spec.note(w) + (w.previousDay ? spec.previous : '') });
  return { result, window: { session, startUs: w.startUs, endUs: w.endUs, previousDay: w.previousDay, complete: complete || w.previousDay, ...loaded, ...(w.date ? { date: w.date } : {}) } };
}

export type TpoUnit = { result: TpoResult; window: TpoWindow; label: string };
export type TpoScoped = {
  scope: TpoScope;
  /** scope 'multiple' scrolled back: how many windows back from the newest the shown ones end (absent: 0). */
  offset?: number;
  /** The profile every value uses: the one profile, or (multiple) the newest session's. */
  result: TpoResult; window: TpoWindow;
  /** The profiles drawn: one, or (multiple) each session's, oldest first. */
  units: TpoUnit[];
};
/**
 * Combine session profiles into one composite profile (rules in the header): a TPO is a (session, period) pair, keyed
 * session × TPO_KEY_BASE + period; POC / high / low by the same rule as one session; each session's notes kept, labelled.
 */
export function tpoCombine(units: TpoUnit[], header: string): TpoResult {
  const rows = new Map<number, number[]>(), periods: TpoPeriod[] = [], skipped: number[] = [];
  // Each session's notes, labelled with its date; a note repeated word for word in several sessions is listed once with all their dates.
  const said = new Map<string, { level: TpoNote['level']; labels: string[] }>();
  units.forEach((u, s) => {
    const r = u.result, enc = (k: number) => s * TPO_KEY_BASE + k;
    for (const [t, ks] of r.rows) { let a = rows.get(t); if (!a) rows.set(t, a = []); for (const k of ks) a.push(enc(k)); }
    for (const p of r.periods) periods.push({ ...p, k: enc(p.k) });
    for (const k of r.skipped) skipped.push(enc(k));
    for (const n of r.notes) { const id = n.level + '|' + n.text, x = said.get(id); if (x) x.labels.push(u.label); else said.set(id, { level: n.level, labels: [u.label] }); }
  });
  const notes: TpoNote[] = [{ level: 'info', text: header }];
  for (const [id, x] of said) notes.push({ level: x.level, text: '[' + x.labels.join(', ') + '] ' + id.slice(id.indexOf('|') + 1) });
  for (const a of rows.values()) a.sort((x, y) => x - y);
  const base = units[0]?.result;
  return { periodUs: base?.periodUs ?? 0, anchorUs: base?.anchorUs ?? 0, source: base?.source ?? 'observed', periods, rows, ...tpoShape(rows), skipped, notes, keys: { sessions: units.map(u => ({ anchorUs: u.result.anchorUs, label: u.label })) } };
}
type ScopeOptions = Parameters<typeof tpoSessionProfile>[1] & { scope?: TpoScope; sessions?: number; customFrom?: string; customTo?: string; dateLabel?: (us: number) => string;
  /** scope 'dates': the chosen trading dates and whether they are combined; scope 'multiple': windows scrolled back from the newest (view state). */
  dates?: string; datesCombine?: boolean; offset?: number };
type WinRef = { startUs: number; endUs: number | null; date?: string; notes?: string[] };
/**
 * The session windows every scope (and the naked TPO POCs) are built from (rules in the header): the current profile, the
 * window before one, and one window computed like the current one (optionally clipped to a range). null without bars.
 */
function tpoWindows(bars: Bar[], o: ScopeOptions) {
  const cur = tpoSessionProfile(bars, o); if (!cur) return null;
  const { scope: _s, sessions: _n, customFrom: _f, customTo: _t, dates: _d, datesCombine: _c, offset: _o, dateLabel, session, exchange, sessionOpenUs, windowFrom, windowTo, ...rest } = o;
  const clock = rest.clock || ((us: number) => new Date(us / 1000).toISOString().slice(11, 16));
  const day = dateLabel || ((us: number) => tradingDate(exchange, Math.floor(us / 1000)));
  const lf = { us: cur.window.loadedFromUs, from: cur.window.loadedFrom };
  const opts = { ...rest, dataStartUs: lf.us, dataStartLabel: lf.from === 'bar (no tape: conservative)' ? ' (no trade times available: taken conservatively)' : '' };
  let at = -Infinity; for (const b of bars) at = Math.max(at, lastObservationUs(b));
  const spec = session === 'rth' || session === 'custom' ? windowSpec(session, exchange, windowFrom, windowTo, clock) : null;
  const openName = spec?.openName ?? 'session open', scopeName = spec?.scopeName ?? 'session';
  // A window's label: its trading date (a custom window's own date: it may start the calendar day before).
  const labelOf = (w: { startUs: number; date?: string }) => w.date ?? day(w.startUs);
  // The window before one: the previous ETH session (ending where this one opens), RTH window or custom window.
  const before = (w: WinRef): WinRef => spec ? spec.before({ startUs: w.startUs, endUs: w.endUs ?? Infinity, previousDay: false, date: w.date }) : { startUs: sessionOpenUs(w.startUs - 1), endUs: w.startUs };
  // One session window [start, end) (optionally clipped to [clipFrom, clipTo)) computed like the current one.
  const unit = (w: WinRef, clipFrom?: number, clipTo?: number): TpoUnit => {
    const lo = Math.max(w.startUs, clipFrom ?? -Infinity), hi = Math.min(w.endUs ?? Infinity, clipTo ?? Infinity);
    const own = bars.filter(b => lastObservationUs(b) >= lo && b.start < hi), complete = at >= hi - 1;
    const result = computeTpo(own, { ...opts, anchorUs: w.startUs, startUs: lo > w.startUs ? lo : undefined, endUs: Number.isFinite(hi) ? hi : undefined, openName, scopeName, latest: !complete && at >= lo });
    if (!result.rows.size) result.notes.push(lf.us >= hi
      ? { level: 'warn', text: 'no data loaded for this ' + scopeName + ': the loaded data starts at ' + clock(lf.us) + ' (trading day ' + day(lf.us) + '), after it ends — load more history days' }
      : { level: 'info', text: 'no bar in this ' + scopeName + ' (no trades recorded or loaded there; ' + (sessionCalendar() ? 'not a holiday in the exchange calendar' : 'the desk has no holiday calendar') + ')' });
    // The current window's note word for word (a composite lists a note shared by its sessions once).
    if (spec) result.notes.unshift({ level: 'info', text: spec.note({ startUs: w.startUs, endUs: w.endUs ?? Infinity, previousDay: false, date: w.date, notes: w.notes }) });
    return { result, label: labelOf(w), window: { session, startUs: lo, endUs: Number.isFinite(hi) ? hi : null, previousDay: false, complete, loadedFromUs: lf.us, loadedFrom: lf.from, ...(w.date ? { date: w.date } : {}) } };
  };
  return { cur, at, lf, spec, openName, scopeName, before, unit, labelOf };
}
/**
 * The TPO profile(s) for the chosen scope (rules in the header). Session windows are walked back from the current one
 * (the session filter's window of the newest observation); each is computed like the current one. null without bars;
 * a custom range that cannot be read falls back to the current session with the problem stated.
 */
export function tpoScopeProfile(bars: Bar[], o: ScopeOptions): TpoScoped | null {
  const k = tpoWindows(bars, o); if (!k) return null;
  const { cur, at, lf, spec, openName, scopeName, before, unit, labelOf } = k;
  const scope = o.scope || 'current', { sessions: nSessions, customFrom, customTo, session, exchange, sessionOpenUs } = o;
  if (scope === 'current') return { scope, result: cur.result, window: cur.window, units: [{ result: cur.result, window: cur.window, label: '' }] };
  const w0: WinRef = { startUs: cur.window.startUs, endUs: cur.window.endUs, date: cur.window.date };
  if (scope === 'previous') { const u = unit(before(w0)); return { scope, result: u.result, window: u.window, units: [u] }; }
  if (scope === 'multiple' || scope === 'composite') {
    const n = Math.min(TPO_MAX_SESSIONS, Math.max(TPO_MIN_SESSIONS, nSessions ?? 3));
    // The newest is the current profile itself (identical to the current scope); then the earlier windows.
    // Side by side, scrolled back (F09.06 residual): the N windows ending `offset` windows before the newest — never before
    // the loaded data (the offset stops at the oldest window that still has data); the values stay the newest shown's.
    let w = w0, off = 0;
    if (scope === 'multiple') for (const want = Math.max(0, Math.floor(o.offset ?? 0)); off < want; off++) { const p = before(w); if ((p.endUs ?? Infinity) <= lf.us) break; w = p; }
    const units: TpoUnit[] = [off ? unit(w) : { result: cur.result, window: cur.window, label: labelOf(w0) }];
    for (let i = 1; i < n; i++) { w = before(w); units.unshift(unit(w)); }
    if (scope === 'multiple') return off ? { scope, result: units[units.length - 1].result, window: units[units.length - 1].window, units, offset: off } : { scope, result: cur.result, window: cur.window, units };
    const result = tpoCombine(units, 'composite of ' + n + ' ' + (spec ? spec.plural : 'sessions') + ' (' + units[0].label + ' – ' + units[n - 1].label + '): a TPO is one period of one session; letters restart in each session');
    const window = { ...cur.window, startUs: units[0].window.startUs, previousDay: false };
    return { scope, result, window, units: [{ result, window, label: '' }] };
  }
  // Chosen trading dates (F09.06 residual): the windows whose trading date is chosen, walked back from the current one to the
  // earliest chosen date or the start of the loaded data; each computed like the current one; side by side or combined.
  if (scope === 'dates') {
    const { dates, problems } = parseTpoDates(o.dates ?? ''), want = new Set(dates), found: TpoUnit[] = [];
    if (!dates.length) { cur.result.notes.unshift({ level: 'warn', text: 'no TPO dates chosen (TPO settings: dates, e.g. 2026-10-06, 2026-10-08): the current ' + scopeName + ' is shown' }); return { scope: 'current', result: cur.result, window: cur.window, units: [{ result: cur.result, window: cur.window, label: '' }] }; }
    let w = w0, guard = 0;
    if (want.has(labelOf(w0))) found.push({ result: cur.result, window: cur.window, label: labelOf(w0) });
    while (guard++ < 400) { w = before(w); const d = labelOf(w); if ((w.endUs ?? Infinity) <= lf.us || d < dates[0]) break; if (want.has(d)) found.unshift(unit(w)); }
    const missing = dates.filter(d => !found.some(u => u.label === d));
    const head = 'chosen dates ' + dates.join(', ') + ': ' + found.length + ' ' + (spec ? spec.pieces : 'session(s)') + (missing.length ? ' — not in the loaded data or no ' + scopeName + ' that day: ' + missing.join(', ') : '');
    if (!found.length) { cur.result.notes.unshift({ level: 'warn', text: head + ': the current one is shown' }); return { scope: 'current', result: cur.result, window: cur.window, units: [{ result: cur.result, window: cur.window, label: '' }] }; }
    for (const p of problems) found[found.length - 1].result.notes.unshift({ level: 'warn', text: p });
    if (!o.datesCombine) { found[found.length - 1].result.notes.unshift({ level: missing.length ? 'warn' : 'info', text: head }); const last = found[found.length - 1]; return { scope, result: last.result, window: last.window, units: found }; }
    const result = found.length === 1 ? found[0].result : tpoCombine(found, head + '; combined: a TPO is one period of one session; letters restart in each session');
    if (found.length === 1) result.notes.unshift({ level: missing.length ? 'warn' : 'info', text: head });
    const window: TpoWindow = { ...found[found.length - 1].window, startUs: found[0].window.startUs, previousDay: false };
    return { scope, result, window, units: [{ result, window, label: '' }] };
  }
  // Custom range [from, to) in exchange time, split into the session windows it overlaps (newest first, at most TPO_MAX_PIECES).
  const f = parseAnchor(customFrom ?? '', exchange), t = parseAnchor(customTo ?? '', exchange);
  const problem = f.error || t.error || (f.us === null || t.us === null ? 'a custom range needs a start and an end (YYYY-MM-DD HH:MM, exchange time)' : f.us >= t.us ? 'the custom range must end after it starts' : null);
  // Not usable: the current window is shown (scope 'current', so every view says so) with the problem stated.
  if (problem) { cur.result.notes.unshift({ level: 'warn', text: 'custom TPO range not used — ' + problem + ': the current ' + scopeName + ' is shown' }); return { scope: 'current', result: cur.result, window: cur.window, units: [{ result: cur.result, window: cur.window, label: '' }] }; }
  const from = f.us!, to = t.us!, pieces: TpoUnit[] = [];
  let w: WinRef = spec ? spec.at(to - 1) : { startUs: sessionOpenUs(to - 1), endUs: to };
  while ((w.endUs ?? Infinity) > from && pieces.length < TPO_MAX_PIECES) {
    if (w.startUs < to && (w.endUs ?? Infinity) > from) pieces.unshift(unit(w, from, to));
    w = before(w);
  }
  const truncated = (w.endUs ?? Infinity) > from;
  const head = 'custom range ' + String(customFrom).trim() + ' – ' + String(customTo).trim() + ' (exchange time' + [f.note, t.note].filter(Boolean).map(n => '; ' + n).join('') + '): ' + pieces.length + ' ' + (spec ? spec.pieces : 'session(s)') + '; periods from each ' + openName + '; trades outside the range are not counted' + (truncated ? ' — only the newest ' + TPO_MAX_PIECES + ' are used' : '');
  if (!pieces.length) { cur.result.notes.unshift({ level: 'warn', text: head + ' — no ' + scopeName + ' falls inside it: the current one is shown' }); return { scope: 'current', result: cur.result, window: cur.window, units: [{ result: cur.result, window: cur.window, label: '' }] }; }
  const result = pieces.length === 1 ? pieces[0].result : tpoCombine(pieces, head);
  if (pieces.length === 1) result.notes.unshift({ level: 'info', text: head });
  const window: TpoWindow = { session, startUs: pieces[0].window.startUs, endUs: pieces[pieces.length - 1].window.endUs, previousDay: false, complete: at >= to - 1, loadedFromUs: lf.us, loadedFrom: lf.from };
  return { scope, result, window, units: [{ result, window, label: '' }] };
}

export type TpoNaked = { label: string; tick: number; endUs: number; touchedAt: number | null; byRange: boolean; partial: boolean; /** absent: the POC (older callers); 'vah' / 'val' with the nakedVa option. */ kind?: 'poc' | 'vah' | 'val' };
/**
 * Naked TPO POCs (rules in docs/STUDIES.md "Naked TPO POCs"): the TPO POC of each of the newest n complete windows of the
 * session filter (the current one only once complete, then the earlier ones as the previous scope computes them) until the
 * first trade at that price at or after the window's end (levels.ts firstTouch). Newest first.
 */
export function tpoNakedPocs(bars: Bar[], o: ScopeOptions & { max?: number; /** also the windows' TPO VAH / VAL at this value-area share (percent) */ vaPercent?: number | null }): { levels: TpoNaked[]; notes: TpoNote[] } {
  const k = tpoWindows(bars, o), levels: TpoNaked[] = [], notes: TpoNote[] = []; if (!k) return { levels, notes };
  const n = Math.max(1, Math.min(TPO_MAX_NAKED, o.max ?? 5)), list: TpoUnit[] = [];
  if (k.cur.window.complete && k.cur.window.endUs !== null) list.push({ ...k.cur, label: k.labelOf({ startUs: k.cur.window.startUs, date: k.cur.window.date }) });
  // Earlier windows, newest first, up to n in all; none before the loaded data (nothing could be there).
  let w: WinRef = { startUs: k.cur.window.startUs, endUs: k.cur.window.endUs, date: k.cur.window.date };
  while (list.length < n) { w = k.before(w); if ((w.endUs ?? Infinity) <= k.lf.us) break; list.push(k.unit(w)); }
  let unknown = 0, byRange = 0; const empty: string[] = [];
  for (const u of list) {
    const r = u.result, end = u.window.endUs;
    if (r.poc === null || end === null) { empty.push(u.label); continue; }
    const t = firstTouch(bars, r.poc, Math.max(0, lowerStart(bars, end) - 1), timeBoundary(end), o.tape);
    unknown += t.unknown; if (t.byRange) byRange++;
    levels.push({ label: u.label, tick: r.poc, endUs: end, touchedAt: t.at, byRange: t.byRange, partial: r.notes.some(x => x.level === 'warn') });
    // Naked TPO VAH / VAL (F09.05 residual): the same window's TPO value area (tpoValueArea) and the same touch rule from its end.
    const va = o.vaPercent ? tpoValueArea(r, o.vaPercent) : null;
    if (va) for (const [kind, tick] of [['vah', va.vah], ['val', va.val]] as ['vah' | 'val', number][]) {
      const q = firstTouch(bars, tick, Math.max(0, lowerStart(bars, end) - 1), timeBoundary(end), o.tape);
      unknown += q.unknown; if (q.byRange) byRange++;
      levels.push({ label: u.label, tick, endUs: end, touchedAt: q.at, byRange: q.byRange, partial: r.notes.some(x => x.level === 'warn'), kind });
    }
  }
  if (empty.length) notes.push({ level: 'info', text: 'naked TPO POCs: no TPO in ' + empty.join(', ') + ' (no bar there): skipped' });
  if (list.length < n) notes.push({ level: 'info', text: 'naked TPO POCs: only ' + list.length + ' of ' + n + ' window(s) checked — the loaded data does not reach earlier ones (load more history days)' });
  if (unknown) notes.push({ level: 'info', text: 'naked TPO POCs: ' + unknown + ' check(s) against a history bar crossing a window\'s end could not tell before from after: not counted as revisiting a level' });
  if (byRange) notes.push({ level: 'info', text: 'naked TPO POCs: ' + byRange + ' counted as traded again by a history bar\'s low–high range (no price detail): the exact price may not have traded' });
  if (levels.some(l => l.partial)) notes.push({ level: 'warn', text: 'naked TPO POCs: a window marked ⚠ has coverage warnings (e.g. the loaded data starts inside it): its POC may differ from the full window\'s' });
  return { levels, notes };
}
/**
 * Naked levels of a TPO composite (DEFINITIONS #tpo-composite-naked, TradeDesk's definition): when the TPO column shows one
 * profile combined from several windows (scope composite, chosen dates combined, or a custom range over several windows)
 * and that profile is complete (its newest window has ended), its TPO POC — and with `vaPercent` its TPO VAH / VAL
 * (tpoValueArea) — stays naked until the first trade at that price at or after the composite's end (levels.ts firstTouch,
 * the naked TPO POCs' rule). A composite that holds the developing window has none (stated); a single window: none here
 * (tpoNakedPocs covers it). Labelled "composite <first date>–<last date>".
 */
export function tpoCompositeNaked(bars: Bar[], scoped: TpoScoped | null, o: { tape?: Tape | null; vaPercent?: number | null }): { levels: TpoNaked[]; notes: TpoNote[] } {
  const levels: TpoNaked[] = [], notes: TpoNote[] = [];
  if (!scoped || scoped.units.length !== 1 || !['composite', 'dates', 'custom'].includes(scoped.scope)) return { levels, notes };
  const r = scoped.result, sessions = r.keys?.sessions ?? []; if (sessions.length < 2) return { levels, notes };
  const end = scoped.window.endUs, day = (x: { label: string }) => x.label;
  const label = 'composite ' + day(sessions[0]) + '–' + day(sessions[sessions.length - 1]);
  if (!scoped.window.complete || end === null) { notes.push({ level: 'info', text: 'naked levels of the TPO ' + label + ': none while it holds the developing window' }); return { levels, notes }; }
  if (r.poc === null) return { levels, notes };
  const partial = r.notes.some(x => x.level === 'warn'), from = Math.max(0, lowerStart(bars, end) - 1);
  const add = (tick: number, kind?: 'vah' | 'val') => { const t = firstTouch(bars, tick, from, timeBoundary(end), o.tape); levels.push({ label, tick, endUs: end, touchedAt: t.at, byRange: t.byRange, partial, ...(kind ? { kind } : {}) }); if (t.unknown) notes.push({ level: 'info', text: 'TPO ' + label + ': a history bar crossing its end could not tell before from after: not counted as revisiting' }); };
  add(r.poc);
  const va = o.vaPercent ? tpoValueArea(r, o.vaPercent) : null; if (va) { add(va.vah, 'vah'); add(va.val, 'val'); }
  return { levels, notes };
}
/** First index whose bar starts at or after us. */
const lowerStart = (bars: Bar[], us: number) => { let lo = 0, hi = bars.length; while (lo < hi) { const m = (lo + hi) >> 1; if (bars[m].start < us) lo = m + 1; else hi = m; } return lo; };

export type TpoIb = { periods: number; high: number; low: number; range: number; status: 'developing' | 'completed' | 'incomplete'; first: string; last: string; notes: TpoNote[] };
/**
 * Initial balance on a TPO profile (rules in docs/STUDIES.md "Initial balance on the TPO"): the highest / lowest price counted
 * by any TPO of periods k < n of one window. null with a reason for a composite or when the IB periods hold no price.
 */
export function tpoIb(u: TpoUnit, n: number, atUs: number): { ib: TpoIb | null; reason: string | null } {
  const r = u.result, periods = Math.max(1, Math.min(TPO_MAX_IB_PERIODS, Math.round(n)));
  if (r.keys) return { ib: null, reason: 'a composite has no single initial balance: not drawn (use last N side by side for each session\'s)' };
  let high: number | null = null, low: number | null = null;
  for (const [t, ks] of r.rows) if (ks.some(k => k < periods)) { if (high === null || t > high) high = t; if (low === null || t < low) low = t; }
  if (high === null || low === null) return { ib: null, reason: 'no price counted in the first ' + periods + ' period(s): no initial balance' };
  const notes: TpoNote[] = [], end = r.anchorUs + periods * r.periodUs;
  const clipped = u.window.startUs > r.anchorUs, warn = r.notes.some(x => x.level === 'warn');
  const status = clipped || warn ? 'incomplete' : !u.window.complete && atUs < end ? 'developing' : 'completed';
  if (clipped) notes.push({ level: 'warn', text: 'the range starts after the window open: the IB periods are cut, the initial balance is incomplete' });
  else if (warn) notes.push({ level: 'warn', text: 'computed from incomplete data (see the coverage warnings): the initial balance may be wrong' });
  if (status === 'developing') notes.push({ level: 'info', text: 'still developing: the IB periods are not over' });
  const name = (k: number) => { const l = tpoLetter(k); return l.letter + (l.cycle ? '(' + (l.cycle + 1) + ')' : ''); };
  return { ib: { periods, high, low, range: high - low, status, first: name(0), last: name(periods - 1), notes }, reason: null };
}

export type TpoRun = { from: number; to: number; kind: 'single' | 'buying tail' | 'selling tail' };
export type TpoExtreme = 'excess' | 'poor' | 'neither';
export type TpoLedge = { from: number; to: number; count: number; drop: 'above' | 'below' | 'both' };
export type TpoLevels = { runs: TpoRun[]; poorHigh: number | null; poorLow: number | null;
  /** Prices inside the profile's range counted by no TPO (observed mode: not traded there); they break runs. */
  untraded: number; provisional: boolean; notes: TpoNote[];
  /** Each extreme's class (excess = a tail reaches it; poor = two or more TPOs at it) and the ledges (docs/STUDIES.md). */
  high: TpoExtreme; low: TpoExtreme; ledges: TpoLedge[] };
/** Single prints, buying / selling tails, poor high / low, excess and ledges of a TPO profile (rules in the header and docs/STUDIES.md). */
export function tpoLevels(r: TpoResult, minRun = 2, provisional = false, ledgeMin = 3): TpoLevels {
  const runs: TpoRun[] = [], notes: TpoNote[] = [];
  if (r.high === null || r.low === null) return { runs, poorHigh: null, poorLow: null, untraded: 0, provisional, notes, high: 'neither', low: 'neither', ledges: [] };
  const n = Math.max(TPO_MIN_SINGLE, Math.min(TPO_MAX_SINGLE, Math.round(minRun))), count = (t: number) => r.rows.get(t)?.length ?? 0;
  let untraded = 0;
  for (let t = r.low; t <= r.high;) {
    if (count(t) === 0) untraded++;
    if (count(t) !== 1) { t++; continue; }
    let e = t; while (e + 1 <= r.high && count(e + 1) === 1) e++;
    if (e - t + 1 >= n) runs.push({ from: t, to: e, kind: e === r.high && t > r.low ? 'selling tail' : t === r.low && e < r.high ? 'buying tail' : 'single' });
    t = e + 1;
  }
  const poorHigh = r.high !== r.low && count(r.high) >= 2 ? r.high : null, poorLow = r.high !== r.low && count(r.low) >= 2 ? r.low : null;
  // Excess: a tail reaches the extreme; poor: two or more TPOs at it; otherwise neither (a one-price profile: neither).
  const high: TpoExtreme = runs.some(x => x.kind === 'selling tail') ? 'excess' : poorHigh !== null ? 'poor' : 'neither';
  const low: TpoExtreme = runs.some(x => x.kind === 'buying tail') ? 'excess' : poorLow !== null ? 'poor' : 'neither';
  // Ledges: maximal runs of ≥ L equal counts c ≥ 2 with a smaller count just above or below inside the profile (0 for no TPO).
  const L = Math.max(TPO_MIN_LEDGE, Math.min(TPO_MAX_LEDGE, Math.round(ledgeMin))), ledges: TpoLedge[] = [];
  for (let t = r.low; t <= r.high;) {
    const c = count(t); let e = t; while (e + 1 <= r.high && count(e + 1) === c) e++;
    if (c >= 2 && e - t + 1 >= L) {
      const below = t > r.low && count(t - 1) < c, above = e < r.high && count(e + 1) < c;
      if (below || above) ledges.push({ from: t, to: e, count: c, drop: below && above ? 'both' : above ? 'above' : 'below' });
    }
    t = e + 1;
  }
  if (untraded) notes.push({ level: 'info', text: untraded + ' price(s) inside the profile have no TPO (not traded there): they break single-print runs and are not counted as single prints' });
  if (provisional && (runs.length || poorHigh !== null || poorLow !== null || ledges.length)) notes.push({ level: 'info', text: 'the profile may still be in progress: single prints, tails' + (ledges.length ? ', poor highs / lows (and so excess) and ledges' : ' and poor highs / lows') + ' are provisional' });
  return { runs, poorHigh, poorLow, untraded, provisional, notes, high, low, ledges };
}

export type TpoValueArea = {
  /** Chosen share (percent) and the TPO counts: all TPOs, inside the value area, and the share inside (percent). */
  pct: number; total: number; inside: number; insidePct: number;
  /** Value area low / high (ticks; inclusive) and the POC it was grown from. */
  val: number; vah: number; poc: number;
  /** Each step: the side added ('up' | 'down'), the rows added and their TPOs, the running total. */
  steps: { side: 'up' | 'down'; from: number; to: number; tpos: number; inside: number }[];
};
/**
 * TPO value area of a computed profile (TPO counts only; rule in the header). null without a profile. The share
 * test is exact integer arithmetic: inside × 100 ≥ pct × total.
 */
export function tpoValueArea(r: TpoResult, pct: number): TpoValueArea | null {
  if (r.poc === null || r.high === null || r.low === null) return null;
  const count = (t: number) => r.rows.get(t)?.length ?? 0;
  let total = 0; for (const ks of r.rows.values()) total += ks.length;
  let hi = r.poc, lo = r.poc, inside = count(r.poc); const steps: TpoValueArea['steps'] = [];
  while (inside * 100 < pct * total && (hi < r.high || lo > r.low)) {
    const upN = Math.min(2, r.high - hi), dnN = Math.min(2, lo - r.low);
    let up = 0, dn = 0; for (let k = 1; k <= upN; k++) up += count(hi + k); for (let k = 1; k <= dnN; k++) dn += count(lo - k);
    // The larger pair; equal sums → the upper pair; an exhausted side never wins.
    if (upN > 0 && (dnN === 0 || up >= dn)) { inside += up; steps.push({ side: 'up', from: hi + 1, to: hi + upN, tpos: up, inside }); hi += upN; }
    else { inside += dn; steps.push({ side: 'down', from: lo - dnN, to: lo - 1, tpos: dn, inside }); lo -= dnN; }
  }
  return { pct, total, inside, insidePct: total ? Math.round(inside * 1000 / total) / 10 : 0, val: lo, vah: hi, poc: r.poc, steps };
}

export type TpoSplitColumn = {
  k: number; letter: string; cycle: number; startUs: number;
  /** No bar in this period (between the first and last period with one): an empty column, its letter skipped. */
  empty: boolean;
  /**
   * A bar in this period but no located price (traded volume without price detail, observed mode): its prices and
   * range are unknown — not an empty period, and never given a range from zero or the bar's OHLC (the combined
   * profile's coverage warning reports those contracts).
   */
  noPrice: boolean;
  /** The prices (ticks, ascending) this period counts in the combined profile; its low / high (null when empty). */
  ticks: number[]; low: number | null; high: number | null;
  /** Composite / custom profiles: the column's session label, and whether it is the first column of a later session. */
  session?: string; sessionStart?: boolean;
};
/**
 * The combined result split into one column per period (rule in the header): every period from the first to the last
 * with a bar, in order, empty ones included. Built from r.rows only, so the columns hold exactly the combined TPOs.
 */
export function tpoSplit(r: TpoResult): TpoSplitColumn[] {
  if (!r.periods.length) return [];
  const by = new Map<number, number[]>();
  for (const [tick, ks] of r.rows) for (const k of ks) { let a = by.get(k); if (!a) by.set(k, a = []); a.push(tick); }
  const placed = new Set(r.periods.map(p => p.k)), cols: TpoSplitColumn[] = [];
  // Per session (one session unless composite / custom): columns from its first to its last period with a bar.
  const groups = new Map<number, number[]>(); for (const p of r.periods) { const s = r.keys ? Math.floor(p.k / TPO_KEY_BASE) : 0; let g = groups.get(s); if (!g) groups.set(s, g = []); g.push(p.k); }
  for (const [s, keys] of groups) {
    for (let key = keys[0]; key <= keys[keys.length - 1]; key++) {
      const ticks = (by.get(key) || []).sort((a, b) => a - b), empty = !placed.has(key), info = tpoKeyInfo(r, key);
      const col: TpoSplitColumn = { k: key, letter: info.letter, cycle: info.cycle, startUs: info.startUs, empty, noPrice: !empty && !ticks.length, ticks, low: ticks.length ? ticks[0] : null, high: ticks.length ? ticks[ticks.length - 1] : null };
      if (r.keys) { col.session = info.session!; col.sessionStart = key === keys[0] && cols.length > 0; }
      cols.push(col);
    }
  }
  return cols;
}
/**
 * Which split columns fit a width (docs/STUDIES.md "scrolling"): n columns of cellW pixels in width pixels, scrolled back
 * by `offset` columns from the newest (0 = follow the newest). When not all fit, each marker ("‹N" earlier, "N›" newer
 * not shown) keeps one cell; the offset is clamped to 0 … n − (fit − 1). Returns the first shown column index, how many
 * are shown, how many earlier (hidden) and newer (later) are not, and the offset used.
 */
export function tpoSplitWindow(n: number, cellW: number, width: number, offset = 0): { from: number; count: number; hidden: number; later: number; offset: number } {
  const fit = Math.max(1, Math.floor(width / Math.max(1, cellW)));
  if (n <= fit) return { from: 0, count: n, hidden: 0, later: 0, offset: 0 };
  const later = Math.max(0, Math.min(Math.round(offset) || 0, n - Math.max(1, fit - 1))), room = Math.max(1, fit - (later ? 1 : 0));
  if (n - later <= room) return { from: 0, count: n - later, hidden: 0, later, offset: later };
  const count = Math.max(1, room - 1), from = n - later - count;
  return { from, count, hidden: from, later, offset: later };
}
/** JSON-safe digest of the split columns (tests, causal checks, the inspection hook). */
export const tpoSplitDigest = (cols: TpoSplitColumn[]) => cols.map(c => [c.k, c.letter, c.cycle, c.startUs, c.empty ? 'empty' : c.noPrice ? 'no price detail' : c.ticks.length, c.low, c.high]);

/** A plain, JSON-safe digest of a result (tests, causal checks, the column's inspection hook). */
export function tpoDigest(r: TpoResult) {
  return { periodUs: r.periodUs, anchorUs: r.anchorUs, source: r.source, poc: r.poc, max: r.max, high: r.high, low: r.low, skipped: r.skipped,
    periods: r.periods.map(p => [p.k, p.letter, p.cycle, p.startUs, p.prices, p.bars]), rows: [...r.rows].sort((a, b) => b[0] - a[0]).map(([t, ks]) => [t, ks.map(k => tpoKeyInfo(r, k).letter).join(''), ks.length]), notes: r.notes.map(n => n.level + ': ' + n.text) };
}
