// Initial Balance (PROJECT F09.06): the high, low and range of a configurable opening window, anchored explicitly to
// the ETH session open or the RTH (regular hours) open, with a developing / completed / incomplete status. Pure
// functions over the chart's bars and the tape they were built from, so they are testable and identical wherever
// they run.
//
// Rules (our implementation; docs/STUDIES.md#initial-balance):
//  * Window: [open, open + N minutes), N 1–240. ETH: the open of the trading session of the newest observation.
//    RTH: the regular-hours open (desk session table) of the newest observation's trading day; before that day's RTH
//    open, the previous trading day's RTH window (the newest one that has begun). An RTH window never runs past the
//    RTH close (it is cut there, and said so). On desk pages the exchange calendar is in the session rules (src/core/calendar.mjs):
//    an early close cuts the RTH window; a holiday is not a trade date. Without it (tests), the fixed session table applies.
//  * Prices: only executions inside the window. Tape trades are placed by their own time (a bar crossing a window
//    boundary contributes only its trades inside). A history bar wholly inside the window gives its high/low (the
//    source's traded extremes for those minutes; "inside" judged by its first and last source rows, not its bucket).
//    A history bar whose source rows span a window boundary cannot be split: it is
//    left out and the result is INCOMPLETE — never a guessed price at the boundary.
//  * Coverage origin: the earliest loaded observation — the first trade of a tape-built bar, or the start of the first
//    source row of a history bar — never a chart bucket's start (a 60-minute bucket starting at 08:00 does not show
//    that data was loaded from 08:00). Unknown (a tape bar without its tape): its last observation, conservatively.
//  * Occurrence times: a tape trade's own time is exact. A history row only shows that its high / low traded within
//    the row's interval: that interval is reported (the first source row that reached it), never an exact time.
//  * Status:
//      completed  — the loaded data covers the window start and contains an observation at or after the window end,
//                   and nothing in the window had to be left out;
//      developing — as above, but the data ends before the window end (the newest data is inside the window);
//      incomplete — the loaded data starts after the window start, or a history bar spanning a window boundary was
//                   left out (also while still developing).
//    The window is always one that has begun by the newest observation (ETH: its own session; RTH: see above).
//  * Range extensions (ibExtensions; optional, off by default): levels at IBH + m × range above and IBL − m × range below
//    for each chosen multiple m (up to 8 multiples, each > 0 and ≤ 10, at most two decimals). They are computed only from
//    this result's high, low and range — there is no second opening-range calculation — and inherit its status:
//    completed = final; developing = provisional (they move while the range develops); incomplete = from an incomplete
//    IB (may be wrong; drawn and labelled so). No levels without a range yet, or when the range is 0 ticks.
//    Tick rounding: the exact level is IBH + m·range ticks (fractional for e.g. 0.5 × an odd range); the drawn level is
//    the nearest tick, an exact half rounded away from the IB (up above IBH, down below IBL). The exact value is kept
//    and a rounded level says so.
//  * Minutes inside the window without any trade or history bar are disclosed (information: an absent minute cannot
//    tell no trading from data that was not recorded or loaded); they do not change the status.

import type { Bar } from './bars';
import type { Tape } from '../core/tape.mjs';
import { FLAG } from '../core/tape.mjs';
import { sessionStart, rthWindow } from '../core/session.mjs';
import { lastObservationUs } from './tpo';

export const IB_VERSION = 1;
export const IB_MIN_MINUTES = 1, IB_MAX_MINUTES = 240;
export type IbAnchor = 'rth' | 'eth';
/** Saved with a chart study. The key is 'session' (not 'anchor': chart studies reserve 'anchor' for a typed anchor time). */
export type IbSettings = { session: IbAnchor; minutes: number; extend: boolean; color: string;
  /** Range extensions above IBH / below IBL (off by default) and their multiples of the IB range, as typed ("1, 2"). */
  extensions: boolean; multiples: string;
  /** What extensions are measured from (DEFINITIONS #ib-references): the IB edges (built), the IB midpoint, the opposite edge or the window's open. Absent: edges. */
  extRef?: IbExtRef };
export type IbExtRef = 'edges' | 'mid' | 'opposite' | 'open';
export const IB_EXT_REFS: [IbExtRef, string][] = [['edges', 'IB high / low (IBH + m·R, IBL − m·R)'], ['mid', 'IB midpoint (MID ± m·R)'], ['opposite', 'Opposite edge (IBL + m·R, IBH − m·R)'], ['open', 'The window\'s open (OPEN ± m·R)']];
export const IB_DEFAULT_MULTIPLES = '1, 2', IB_MAX_EXTENSIONS = 8, IB_MAX_MULTIPLE = 10;
export const defaultIbSettings = (): IbSettings => ({ session: 'rth', minutes: 60, extend: true, color: '', extensions: false, multiples: IB_DEFAULT_MULTIPLES });

/**
 * Extension multiples from text ("0.5, 1, 1.5, 2"; commas, semicolons or spaces): each > 0, ≤ 10, at most two decimals;
 * at most 8 after removing duplicates; sorted. Anything else is an error (never guessed: the caller uses the default).
 */
export function parseIbMultiples(text: unknown): { multiples: number[]; error: string | null } {
  const parts = String(text ?? '').split(/[\s,;]+/).filter(Boolean);
  const bad = (why: string) => ({ multiples: [] as number[], error: 'Initial Balance extension multiples ' + JSON.stringify(String(text ?? '')) + ': ' + why });
  if (!parts.length) return bad('none given');
  const out = new Set<number>();
  for (const p of parts) {
    const m = Number(p);
    if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(p) || !(m > 0) || m > IB_MAX_MULTIPLE) return bad(JSON.stringify(p) + ' is not a number above 0 and at most ' + IB_MAX_MULTIPLE + ' with up to two decimals');
    out.add(m);
  }
  if (out.size > IB_MAX_EXTENSIONS) return bad('more than ' + IB_MAX_EXTENSIONS + ' multiples');
  return { multiples: [...out].sort((a, b) => a - b), error: null };
}

/** Settings as saved with a chart study: anything malformed is reported and replaced by the default (never guessed). */
export function readIbSettings(x: any): { settings: IbSettings; problems: string[] } {
  const s = defaultIbSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  if (x.session === 'rth' || x.session === 'eth') s.session = x.session; else if (x.session !== undefined) problems.push('unknown Initial Balance session ' + JSON.stringify(x.session) + ': RTH used');
  if (x.minutes !== undefined) { const m = Number(x.minutes); if (Number.isInteger(m) && m >= IB_MIN_MINUTES && m <= IB_MAX_MINUTES) s.minutes = m; else problems.push('Initial Balance window must be a whole number of minutes ' + IB_MIN_MINUTES + '–' + IB_MAX_MINUTES + ': 60 used'); }
  if (x.extend !== undefined) s.extend = Boolean(x.extend);
  if (typeof x.color === 'string') s.color = x.color;
  // Range extensions (added later: absent in older saved charts → off, "1, 2", silently).
  if (x.extensions !== undefined) s.extensions = Boolean(x.extensions);
  if (x.extRef !== undefined) { if (IB_EXT_REFS.some(([k]) => k === x.extRef)) s.extRef = x.extRef; else problems.push('unknown Initial Balance extension reference ' + JSON.stringify(x.extRef) + ': the IB edges used'); }
  if (x.multiples !== undefined && String(x.multiples).trim() !== '') { const m = parseIbMultiples(x.multiples); if (m.error) problems.push(m.error + ': ' + IB_DEFAULT_MULTIPLES + ' used'); else s.multiples = String(x.multiples); }
  return { settings: s, problems };
}

export type IbStatus = 'completed' | 'developing' | 'incomplete';
export type IbNote = { level: 'info' | 'warn'; text: string };
export type IbTime = { kind: 'exact'; us: number } | { kind: 'interval'; fromUs: number; toUs: number; source: 'history row' | 'bar' };
export type IbResult = {
  anchor: IbAnchor; minutes: number; status: IbStatus;
  /** Window [startUs, endUs) (endUs may be cut at the RTH close). */
  startUs: number; endUs: number;
  /** Highest / lowest traded tick inside the window (null: no price inside it yet). */
  high: number | null; low: number | null;
  /** When each was first reached: an exact tape-trade time, or a source interval (history) where the exact time is unknown. */
  highAt: IbTime | null; lowAt: IbTime | null;
  /** Exact first-reach times only (tape trades); null when only an interval is known. */
  highUs: number | null; lowUs: number | null;
  /** Earliest loaded observation used for the coverage check (µs), and how it is known. */
  loadedFromUs: number; loadedFrom: 'trade' | 'history row' | 'caller' | 'bar (no tape: conservative)';
  /** high − low in ticks (null without prices). */
  range: number | null;
  /** Newest observation in the data, and minutes inside the window (so far) without a trade or history bar. */
  dataEndUs: number; emptyMinutes: number; minutesSoFar: number;
  notes: IbNote[];
};
export type IbOptions = {
  exchange: string; anchor: IbAnchor; minutes: number;
  tape?: Tape | null;
  /** The earliest loaded observation (µs), when the caller knows it better than the bars (default: derived from bars[0]). */
  loadedFromUs?: number;
  clock?: (us: number) => string;
};

/** The window for the newest observation at `atUs` (µs). */
export function ibWindow(exchange: string, anchor: IbAnchor, minutes: number, atUs: number): { startUs: number; endUs: number; cut: boolean } {
  const ms = Math.floor(atUs / 1000), len = minutes * 60e6;
  if (anchor === 'eth') { const s = sessionStart(exchange, ms) * 1000; return { startUs: s, endUs: s + len, cut: false }; }
  let [open, close] = rthWindow(exchange, ms);
  // Before this trading day's RTH open: the newest RTH window that has begun is the previous trading day's.
  if (open * 1000 > atUs) [open, close] = rthWindow(exchange, sessionStart(exchange, ms) - 1);
  const s = open * 1000, e = Math.min(s + len, close * 1000);
  return { startUs: s, endUs: e, cut: s + len > close * 1000 };
}

/** The Initial Balance of the newest data in `bars` (any bar type; the chart's bars). */
export function computeIb(bars: Bar[], o: IbOptions): IbResult | null {
  const last = bars[bars.length - 1]; if (!last) return null;
  const minutes = o.minutes, clock = o.clock || ((us: number) => new Date(us / 1000).toISOString().slice(11, 16));
  let dataEndUs = -Infinity; for (const b of bars) { const t = lastObservationUs(b); if (t > dataEndUs) dataEndUs = t; }
  const w = ibWindow(o.exchange, o.anchor, minutes, dataEndUs), W0 = w.startUs, W1 = w.endUs;
  const notes: IbNote[] = [];
  let high: number | null = null, low: number | null = null, highAt: IbTime | null = null, lowAt: IbTime | null = null, leftOut = 0;
  const leftAt: number[] = [], covered = new Set<number>(), minuteOf = (t: number) => Math.floor((t - W0) / 60e6);
  const see = (tick: number, hiTick: number, atLow: IbTime, atHigh: IbTime) => {
    if (high === null || hiTick > high) { high = hiTick; highAt = atHigh; }
    if (low === null || tick < low) { low = tick; lowAt = atLow; }
  };
  // Coverage origin: the earliest loaded observation (not a bucket start).
  const b0 = bars[0], t0 = o.tape;
  let loadedFromUs: number, loadedFrom: IbResult['loadedFrom'];
  if (o.loadedFromUs !== undefined) { loadedFromUs = o.loadedFromUs; loadedFrom = 'caller'; }
  else if (b0.history) { loadedFromUs = b0.sourceStart ?? b0.start; loadedFrom = 'history row'; }
  else {
    let first: number | null = null;
    if (b0.first >= 0 && t0) for (let i = b0.first; i <= b0.last && i < t0.length; i++) if (!(t0.flags[i] & FLAG.CANCELLED)) { first = t0.time[i]; break; }
    if (first !== null) { loadedFromUs = first; loadedFrom = 'trade'; } else { loadedFromUs = lastObservationUs(b0); loadedFrom = 'bar (no tape: conservative)'; }
  }
  for (const bar of bars) {
    if (lastObservationUs(bar) < W0 || bar.start >= W1) continue;
    if (bar.first >= 0 && o.tape) {
      // Tape-built bar: each trade by its own time; only trades inside the window.
      const t = o.tape;
      for (let i = bar.first; i <= bar.last && i < t.length; i++) {
        if (t.flags[i] & FLAG.CANCELLED) continue;
        const at = t.time[i]; if (at < W0 || at >= W1) continue;
        const exact: IbTime = { kind: 'exact', us: at };
        see(t.tick[i], t.tick[i], exact, exact); covered.add(minuteOf(at));
      }
    } else if (bar.history || !o.tape) {
      // Rows without times inside them: usable only when the whole bar is inside the window.
      // A history bar's data runs from its first source row (not its bucket start) to its last row's end.
      const end = bar.history ? bar.end : Math.max(bar.start, bar.end) + 1, from = bar.history ? bar.sourceStart ?? bar.start : bar.start;
      if (from >= W0 && end <= W1) {
        // The source row that first reached each extreme (history), or the bar's span: an interval, never an exact time.
        const span = (row: [number, number] | null): IbTime => row ? { kind: 'interval', fromUs: row[0], toUs: row[1], source: 'history row' } : { kind: 'interval', fromUs: from, toUs: end, source: 'bar' };
        if (Number.isFinite(bar.low) && Number.isFinite(bar.high) && (bar.volume > 0 || bar.trades > 0)) see(bar.low, bar.high, span(bar.lowRow), span(bar.highRow));
        for (let m = minuteOf(from); m < minuteOf(end - 1) + 1; m++) covered.add(m);
      } else { leftOut++; if (leftAt.length < 3) leftAt.push(from); }
    }
  }
  const startCovered = loadedFromUs <= W0;
  const ended = dataEndUs >= W1;
  const status: IbStatus = (!startCovered || leftOut) ? 'incomplete' : ended ? 'completed' : 'developing';
  const minutesSoFar = Math.max(0, Math.min(minuteOf(W1 - 1), minuteOf(dataEndUs)) + 1);
  // Minutes before the loaded data starts are covered by the data-start note (not loaded), not counted here.
  const firstM = startCovered ? 0 : Math.max(0, minuteOf(loadedFromUs)), counted = Math.max(0, minutesSoFar - firstM);
  let emptyMinutes = 0; for (let m = firstM; m < minutesSoFar; m++) if (!covered.has(m)) emptyMinutes++;
    if (w.cut) notes.push({ level: 'info', text: 'the window is cut at the RTH close (' + clock(W1) + ')' });
  if (!startCovered) notes.push({ level: 'warn', text: 'the loaded data starts at ' + clock(loadedFromUs) + (loadedFrom === 'trade' ? ' (first loaded trade)' : loadedFrom === 'history row' ? ' (first loaded history row)' : loadedFrom === 'caller' ? '' : ' (no trade times available: taken conservatively)') + ', after the window start ' + clock(W0) + ': the opening range may be missing prices (incomplete)' });
  const hA = highAt as IbTime | null, lA = lowAt as IbTime | null;
  const intervals = ([['high', hA], ['low', lA]] as [string, IbTime | null][]).filter((x): x is [string, Extract<IbTime, { kind: 'interval' }>] => x[1]?.kind === 'interval');
  if (intervals.length) notes.push({ level: 'info', text: 'from history, only the source interval is known for the ' + intervals.map(x => x[0]).join(' and ') + ' (' + [...new Set(intervals.map(([, x]) => clock(x.fromUs) + '–' + clock(x.toUs) + (x.source === 'history row' ? ' history minute' : ' bar')))].join(', ') + '), not the exact time' });
  if (leftOut) notes.push({ level: 'warn', text: leftOut + ' history bar(s) span a window boundary and are left out (no times inside them to split by), e.g. ' + leftAt.map(clock).join(', ') + ': incomplete — choose a chart bar size that fits the window' });
  if (!ended) notes.push({ level: 'info', text: 'the window is still developing: the newest data (' + clock(dataEndUs) + ') is before its end (' + clock(W1) + ')' });
  if (high === null) notes.push({ level: 'warn', text: 'no trade inside the window in the loaded data' });
  if (emptyMinutes) notes.push({ level: 'info', text: emptyMinutes + ' of ' + counted + ' minute(s) of the window' + (ended ? '' : ' so far') + (firstM ? ' after the data start' : '') + ' have no trade (no trades recorded or loaded there)' });
  const exactUs = (x: IbTime | null) => x && x.kind === 'exact' ? x.us : null;
  return { anchor: o.anchor, minutes, status, startUs: W0, endUs: W1, high, low, highAt: hA, lowAt: lA, highUs: exactUs(hA), lowUs: exactUs(lA), loadedFromUs, loadedFrom, range: high !== null && low !== null ? high - low : null, dataEndUs, emptyMinutes, minutesSoFar, notes };
}

/** A plain, JSON-safe digest (tests, causal checks, the chart's inspection hook). */
export function ibDigest(r: IbResult | null) {
  return r && { anchor: r.anchor, minutes: r.minutes, status: r.status, startUs: r.startUs, endUs: r.endUs, high: r.high, low: r.low, highUs: r.highUs, lowUs: r.lowUs, highAt: r.highAt, lowAt: r.lowAt, loadedFromUs: r.loadedFromUs, loadedFrom: r.loadedFrom, range: r.range, emptyMinutes: r.emptyMinutes, minutesSoFar: r.minutesSoFar, notes: r.notes.map(n => n.level + ': ' + n.text) };
}

export type IbExtension = {
  side: 'up' | 'down'; multiple: number;
  /** The reference it is measured from and its label ("IBH+1×", "MID−0.5×", "IBL+2×", "OPEN+1×"). */
  ref?: IbExtRef; name?: string;
  /** Exact level in ticks (IBH + m·range or IBL − m·range; may be fractional) and the drawn tick (rounding policy in the header). */
  exactTicks: number; tick: number; rounded: boolean;
};
/**
 * Range extensions of an Initial Balance result (rules in the header): only from its high / low / range, with its status.
 * Integer arithmetic in hundredths of a tick (multiples have at most two decimals), so no floating-point drift.
 */
export function ibExtensions(r: IbResult | null, multiples: number[], o: { ref?: IbExtRef; openTick?: number | null } = {}): { levels: IbExtension[]; status: IbStatus | null; note: string | null } {
  if (!r || r.high === null || r.low === null || r.range === null) return { levels: [], status: r?.status ?? null, note: 'no extensions: no Initial Balance range yet' };
  if (r.range === 0) return { levels: [], status: r.status, note: 'no extensions: the Initial Balance range is 0 ticks' };
  const ref = o.ref ?? 'edges';
  if (ref === 'open' && o.openTick == null) return { levels: [], status: r.status, note: 'no extensions: the window\'s open is not known (no trade or bar at its start)' };
  // References in hundredths of a tick: above / below (the edges: IBH / IBL; the midpoint: (IBH + IBL) / 2 both ways;
  // the opposite edge: IBL above, IBH below; the open both ways).
  const [upRef, dnRef] = ref === 'mid' ? [(r.high + r.low) * 50, (r.high + r.low) * 50] : ref === 'opposite' ? [r.low * 100, r.high * 100] : ref === 'open' ? [o.openTick! * 100, o.openTick! * 100] : [r.high * 100, r.low * 100];
  const tag = { edges: ['IBH+', 'IBL−'], mid: ['MID+', 'MID−'], opposite: ['IBL+', 'IBH−'], open: ['OPEN+', 'OPEN−'] }[ref];
  const levels: IbExtension[] = [];
  for (const m of multiples) {
    const d = Math.round(m * 100) * r.range; // hundredths of a tick
    const up = upRef + d, dn = dnRef - d;
    // Nearest tick; an exact half goes away from the IB (up for levels above, down for levels below).
    const upTick = Math.floor((up + 50) / 100), dnTick = Math.ceil((dn - 50) / 100);
    levels.push({ side: 'up', multiple: m, exactTicks: up / 100, tick: upTick, rounded: upTick * 100 !== up, ref, name: tag[0] + m + '×' });
    levels.push({ side: 'down', multiple: m, exactTicks: dn / 100, tick: dnTick, rounded: dnTick * 100 !== dn, ref, name: tag[1] + m + '×' });
  }
  const note = r.status === 'developing' ? 'extensions are provisional: they move while the Initial Balance range develops'
    : r.status === 'incomplete' ? 'extensions come from an incomplete Initial Balance and may be wrong' : null;
  return { levels, status: r.status, note };
}
/**
 * The exact (unrounded) price of an extension level as a decimal string — never rounded to the instrument's display
 * precision. exactTicks has at most two decimals of a tick (multiples have at most two decimals), so the price is
 * hundredths × tick size / 100, computed in integers: e.g. 6E 22004.5 × 0.00005 = "1.100225"; ZN 6404.5 / 64 = "100.0703125".
 */
export function ibExactPrice(exactTicks: number, tickSize: number): string {
  let d = 0; while (d < 15 && Number(tickSize.toFixed(d)) !== tickSize) d++; // decimals of the tick size (0.015625 → 6)
  const hundredths = BigInt(Math.round(exactTicks * 100)), units = BigInt(Math.round(tickSize * 10 ** d));
  const v = hundredths * units, neg = v < 0n, digits = (neg ? -v : v).toString().padStart(d + 3, '0'), scale = d + 2;
  const text = (digits.slice(0, -scale) + '.' + digits.slice(-scale)).replace(/0+$/, '').replace(/\.$/, '');
  return (neg ? '-' : '') + text;
}
/** JSON-safe digest of extensions (tests, causal checks, the inspection hook). */
export const ibExtensionsDigest = (x: ReturnType<typeof ibExtensions>) => ({ status: x.status, note: x.note, levels: x.levels.map(l => [l.side, l.multiple, l.exactTicks, l.tick, l.rounded]) });
