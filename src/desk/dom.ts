// DOM ladder calculations (docs/DOM.md, DOM_VERSION 2 — TradeDesk's own rules): spread and coverage, book source and
// minimum-order filter, traded/profile accumulation, instrument context, navigation, book state and the DOM catalog
// variants (signals, big trades, CVD, delta bars, book speed, spread). Pure functions and small incremental caches over
// the store's state, so the panel, tests and the replay no-future-data check all use the same code.

import { FLAG, type Tape } from '../core/tape.mjs';
import { sessionStart, segmentStart, tradingDate, sessionFor, sessionCalendar } from '../core/session.mjs';
import { groupPrints } from '../core/tapeflow.mjs';
import { formatTick } from '../core/instrument.mjs';
import { bigTrades } from './studies';
import { bandTickCount } from '../core/reference.mjs';
import { SCHWAB_BOOK_LABEL, SCHWAB_BOOK_VENUES } from '../core/capabilities.mjs';

export const DOM_VERSION = 2; // 2: Big Trades grouped by aggressor order id (tapeflow orderKey), treasury change in 32nds (feat/residuals-tape-dom2)

/** Traded quantity at one price: [sold (seller aggressor, hit the bid), bought (buyer aggressor), no side reported, size of the latest print]. */
export type TradedRow = [number, number, number, number];

/** Add prints [from, to) to `rows`: cancelled prints and price-only (size 0) prints count for nothing. Returns the last counted tick. */
function addPrints(tape: Tape, from: number, to: number, rows: Map<number, TradedRow>, lastTick: number | null) {
  for (let i = from; i < to; i++) {
    const size = tape.size[i]; if (!(size > 0) || (tape.flags[i] & FLAG.CANCELLED)) continue;
    const k = tape.tick[i]; let r = rows.get(k); if (!r) rows.set(k, r = [0, 0, 0, 0]);
    if (tape.side[i] > 0) r[1] += size; else if (tape.side[i] < 0) r[0] += size; else r[2] += size;
    r[3] = size; lastTick = k;
  }
  return lastTick;
}
/** Traded quantity per price over prints with time ≥ fromUs (a fresh calculation; the reference for the incremental cache). */
export function tradedRows(tape: Tape, fromUs: number, to = tape.length) {
  const rows = new Map<number, TradedRow>(); const lastTick = addPrints(tape, tape.lowerBound(fromUs), to, rows, null); return { rows, lastTick };
}
/** Incremental tradedRows: rebuilt whenever `key` (store resets, start time) changes or the tape shrank; otherwise only new prints are added. */
export class TradedSince {
  key = ''; index = 0; rows = new Map<number, TradedRow>(); lastTick: number | null = null;
  update(tape: Tape, fromUs: number, key: string) {
    const k = key + '|' + fromUs;
    if (k !== this.key || this.index > tape.length) { this.key = k; this.index = tape.lowerBound(fromUs); this.rows = new Map(); this.lastTick = null; }
    this.lastTick = addPrints(tape, this.index, tape.length, this.rows, this.lastTick); this.index = tape.length;
    return this.rows;
  }
}

// ---- F11.01 spread and coverage -------------------------------------------------------------------------------------

export type Bbo = { bid: number | null; ask: number | null };
const priceText = (ticks: number, tickSize: number) => String(+(ticks * tickSize).toFixed(10));
/** Inside spread from the BBO in ticks and price units; locked / crossed / one-sided named; mismatch when the book's own best levels differ. */
export function spreadInfo(bbo: Bbo, tickSize: number, bookBest: Bbo = { bid: null, ask: null }, inst: any = null) {
  const mismatch = (bookBest.bid != null && bbo.bid != null && bookBest.bid !== bbo.bid) || (bookBest.ask != null && bbo.ask != null && bookBest.ask !== bbo.ask);
  if (bbo.bid == null || bbo.ask == null) return { ticks: null, price: null, state: bbo.bid == null && bbo.ask == null ? 'none' : 'one-sided', text: bbo.bid == null && bbo.ask == null ? '—' : 'one-sided', mismatch };
  // `inst` given (F17.02): the spread in band ticks of the instrument's tick table (one band: the same); the price is the grid's.
  const grid = bbo.ask - bbo.bid, ticks = inst ? bandTickCount({ ...inst, tickSize }, bbo.bid, bbo.ask) ?? grid : grid, price = +(grid * tickSize).toFixed(10);
  const state = grid > 0 ? 'normal' : grid === 0 ? 'locked' : 'crossed';
  const text = (state === 'normal' ? '' : state + ' ') + ticks + (Math.abs(ticks) === 1 ? ' tick' : ' ticks') + ' (' + priceText(grid, tickSize) + ')';
  return { ticks, price, state, text, mismatch };
}

export type BookChoice = 'auto' | 'mbp' | 'mbo';
/** Which book a DOM uses: MBP inside the published depth, MBO beyond it (auto); MBP only; MBO only (falls back to MBP, stated, while MBO is not ready). */
export function bookSource(choice: BookChoice, mboState: string) {
  if (choice === 'mbp') return { choice, mbp: true, mbo: false, fallback: '' };
  if (choice === 'mbo') return mboState === 'ready' ? { choice, mbp: false, mbo: true, fallback: '' } : { choice, mbp: true, mbo: false, fallback: 'MBO ' + mboState + ' — showing MBP' };
  return { choice, mbp: true, mbo: mboState === 'ready', fallback: '' };
}
export type BookMaps = { bids: Map<number, number>; asks: Map<number, number>; bidsN: Map<number, number>; asksN: Map<number, number>; mboBid: Map<number, number>; mboAsk: Map<number, number>; mboBidN: Map<number, number>; mboAskN: Map<number, number> };
export type Source = ReturnType<typeof bookSource>;
/** Published MBP range: lowest bid level and highest ask level (null when a side has none). */
export function mbpRange(b: BookMaps) {
  let lowBid: number | null = null, highAsk: number | null = null, bestBid: number | null = null, bestAsk: number | null = null;
  for (const k of b.bids.keys()) { if (lowBid == null || k < lowBid) lowBid = k; if (bestBid == null || k > bestBid) bestBid = k; }
  for (const k of b.asks.keys()) { if (highAsk == null || k > highAsk) highAsk = k; if (bestAsk == null || k < bestAsk) bestAsk = k; }
  return { lowBid, highAsk, bestBid, bestAsk };
}
/**
 * Resting size and order count at a price on one side (0 bid, 1 ask). covered = the row's value is known (an empty
 * covered row is a real zero); an uncovered row has no value. from = which book answered.
 */
export function levelAt(side: 0 | 1, k: number, b: BookMaps, src: Source, range: { lowBid: number | null; highAsk: number | null }) {
  const size = side ? b.asks : b.bids, n = side ? b.asksN : b.bidsN, mSize = side ? b.mboAsk : b.mboBid, mN = side ? b.mboAskN : b.mboBidN;
  if (!src.mbp) return { size: mSize.get(k) || 0, orders: mN.get(k) || 0, covered: true, from: 'mbo' as const };
  const edge = side ? range.highAsk : range.lowBid, inside = edge != null && (side ? k <= edge : k >= edge);
  if (inside) return { size: size.get(k) || 0, orders: n.get(k) || 0, covered: true, from: 'mbp' as const };
  if (src.mbo) return { size: mSize.get(k) || 0, orders: mN.get(k) || 0, covered: true, from: 'mbo' as const };
  return { size: 0, orders: 0, covered: false, from: null };
}
/**
 * What a Schwab market's MBP is, for the coverage line: live (the hub sent the image's venues) the combined-books sentence,
 * naming the one exchange in the image when only one is; without venues (a replay, or no image yet) the recording's own book.
 */
export function schwabBookText(venues: Record<string, number> | null | undefined, replay = false): string {
  if (venues === undefined || venues === null) return replay ? 'Schwab book as recorded: exchange snapshots (NYSE and/or Nasdaq), not the whole market' : SCHWAB_BOOK_LABEL + ' · no image on this connection yet';
  const names = Object.keys(venues).map(c => (SCHWAB_BOOK_VENUES as Record<string, string>)[c] || c);
  return SCHWAB_BOOK_LABEL + (names.length === 1 ? ' · only ' + names[0] + ' in the latest image' : names.length === 0 ? ' · no exchange in the latest image' : '');
}
/** Coverage line: venue and source, tick size, MBP levels per side with their range, MBO levels beyond it; on a Schwab market what its MBP is (`venues`: the hub's image venues, undefined when none). */
export function coverage(b: BookMaps, src: Source, inst: { exchange: string; tickSize: number }, source: string, fmt: (k: number) => string, venues?: Record<string, number> | null, replay = false) {
  const r = mbpRange(b); let beyond = 0;
  if (src.mbp && src.mbo) { for (const k of b.mboBid.keys()) if (r.lowBid == null || k < r.lowBid) beyond++; for (const k of b.mboAsk.keys()) if (r.highAsk == null || k > r.highAsk) beyond++; }
  const parts = [inst.exchange + ' via ' + (source || 'unknown source'), 'tick ' + inst.tickSize];
  if (src.mbp) parts.push('MBP ' + b.bids.size + '×' + b.asks.size + ' levels' + (r.lowBid != null || r.highAsk != null ? ' (' + (r.lowBid != null ? fmt(r.lowBid) : '—') + '–' + (r.highAsk != null ? fmt(r.highAsk) : '—') + ')' : ''));
  parts.push(!src.mbo ? (src.mbp ? 'beyond: not covered' : '') : src.mbp ? 'MBO beyond ' + beyond + ' levels' : 'MBO ' + (b.mboBid.size + b.mboAsk.size) + ' levels (implied excluded)');
  if (source === 'schwab' && inst.exchange === 'US' && src.mbp) parts.push(schwabBookText(venues, replay)); // what this MBP is: exchanges' displayed books, never the whole market
  if (src.fallback) parts.push(src.fallback);
  return { ...r, mbpBid: b.bids.size, mbpAsk: b.asks.size, mboBeyond: beyond, text: parts.filter(Boolean).join(' · ') };
}

// ---- F11.02 minimum order size ---------------------------------------------------------------------------------------

/** Σ size and count of individual orders with size ≥ min; orders whose size the source did not supply (≤ 0) are counted apart and left out of the sum. */
export function filterOrders(orders: { size: number }[], min: number) {
  let size = 0, count = 0, unknown = 0;
  for (const o of orders) { if (!(o.size > 0)) unknown++; else if (o.size >= min) { size += o.size; count++; } }
  return { size, count, unknown, partial: unknown > 0, text: count + (unknown ? '+?' + unknown : '') };
}

// ---- F11.04 profiles -------------------------------------------------------------------------------------------------

export type ProfileKind = 'volume' | 'delta' | 'bid' | 'ask' | 'bidask';
export type ProfileScope = 'session' | 'rth' | 'reset';
export type ProfileSpec = { id: string; kind: ProfileKind; scope: ProfileScope; resetUs: number };
export const PROFILE_KINDS: ProfileKind[] = ['volume', 'delta', 'bid', 'ask', 'bidask'];
export const PROFILE_SCOPES: ProfileScope[] = ['session', 'rth', 'reset'];
/** Saved profile list, cleaned (at most 4, known kinds/scopes, finite reset times, unique ids). */
export function cleanProfiles(x: unknown): ProfileSpec[] {
  const out: ProfileSpec[] = [];
  for (const p of Array.isArray(x) ? x : []) {
    if (!p || typeof p !== 'object' || out.length >= 4) continue;
    const id = typeof p.id === 'string' && /^p\d{1,3}$/.test(p.id) && !out.some(q => q.id === p.id) ? p.id : 'p' + (out.length + 1);
    out.push({ id, kind: PROFILE_KINDS.includes(p.kind) ? p.kind : 'volume', scope: PROFILE_SCOPES.includes(p.scope) ? p.scope : 'session', resetUs: Number.isFinite(p.resetUs) && p.resetUs > 0 ? p.resetUs : 0 });
  }
  return out;
}
/**
 * The DOM's data clock (µs; docs/DOM.md) for profile / traded / CVD resets, the RTH profile and staleness. A replay market:
 * the later of the store's replay position (`replayAt`, stamped on every message the window applied — at most one flush
 * behind for a busy market) and the hub's replay status clock (sent once a second, so up to a second of wall time behind,
 * more at speed; but the only clock that moves for a quiet market the hub sends nothing for). Both are positions the replay
 * has reached, so neither is future data. A live market: the wall clock.
 */
export function domClockUs(marketId: string | null | undefined, replayAtUs: number | null | undefined, statusClockUs: number | null | undefined, wallMs: number) {
  if (!marketId || !marketId.startsWith('replay-')) return wallMs * 1000;
  const a = Number.isFinite(replayAtUs) ? replayAtUs as number : null, b = Number.isFinite(statusClockUs) ? statusClockUs as number : null;
  return a == null ? b ?? wallMs * 1000 : b == null ? a : Math.max(a, b);
}
/** Where a profile starts (µs): its session, the RTH segment containing the data clock, or its own reset (the session start before the first reset). */
export function profileFromUs(p: ProfileSpec, sessionStartUs: number, exchange: string, nowUs: number) {
  if (p.scope === 'reset') return p.resetUs > 0 ? p.resetUs : sessionStartUs;
  if (p.scope === 'rth') return Math.max(sessionStartUs, segmentStart(exchange, Math.max(nowUs, sessionStartUs) / 1000, 'rth') * 1000);
  return sessionStartUs;
}
/** A profile cell's value: volume (every side), delta (buy − sell, unknown left out), bid (sell aggressor), ask (buy aggressor), bid/ask pair. */
export function profileValue(kind: ProfileKind, r: TradedRow | undefined) {
  if (!r) return null;
  switch (kind) {
    case 'volume': return { value: r[0] + r[1] + r[2], unknown: r[2] };
    case 'delta': return { value: r[1] - r[0], unknown: r[2] };
    case 'bid': return { value: r[0], unknown: r[2] };
    case 'ask': return { value: r[1], unknown: r[2] };
    case 'bidask': return { value: r[0] + r[1], bid: r[0], ask: r[1], unknown: r[2] };
  }
}
export const profileLabel = (p: ProfileSpec) => ({ volume: 'Vol', delta: 'Δ', bid: 'Bid V', ask: 'Ask V', bidask: 'B/A' } as Record<string, string>)[p.kind] + ' ' + ({ session: 'sess', rth: 'RTH', reset: 'reset' } as Record<string, string>)[p.scope];

// ---- F11.05 instrument context ---------------------------------------------------------------------------------------

/** A settlement date from the feed ("YYYYMMDD" or "YYYY-MM-DD") as YYYY-MM-DD, else null. */
export function parseSettleDate(s: unknown): string | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(String(s ?? '').trim()); return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}
export type Ref = { tick: number; label: string; source: string; timeUs: number | null };
/**
 * Prior close and open references with their source and reference time (docs/DOM.md F11.05). Prior close: a settlement
 * dated before the current trading date; else the last trade of the immediately previous session in the loaded tape.
 * Open: the provider's current-session open; else the session's first trade in the loaded data.
 */
export function instrumentContext(x: { exchange: string; tape: Tape; sessionStartUs: number; stats: any; session: { open: number | null; volume: number; trades: number; unknown: number } }) {
  const ex = x.exchange, st = x.stats || {}, today = x.sessionStartUs ? tradingDate(ex, x.sessionStartUs / 1000) : null;
  let prior: Ref | null = null, priorNote = '';
  if (st.settle != null) {
    const d = parseSettleDate(st.settleDate);
    if (d && today && d < today) prior = { tick: st.settle, label: 'prior settlement ' + d, source: 'settlement', timeUs: null };
    else priorNote = d ? 'settlement dated ' + d + ' is not before the trading date ' + today + ' — not used' : 'settlement without a date — not used';
  }
  if (!prior && x.sessionStartUs) {
    const prevStart = sessionStart(ex, x.sessionStartUs / 1000 - 1), t = x.tape;
    for (let i = t.lowerBound(x.sessionStartUs) - 1; i >= 0; i--) {
      if (t.flags[i] & FLAG.CANCELLED) continue;
      if (sessionStart(ex, t.time[i] / 1000) === prevStart) prior = { tick: t.tick[i], label: 'last trade of the previous session', source: 'tape', timeUs: t.time[i] };
      break;
    }
    if (!prior) priorNote = (priorNote ? priorNote + '; ' : '') + 'prior close not available (no dated settlement, no previous-session trades loaded)';
  }
  let open: Ref | null = null;
  if (st.open != null) open = { tick: st.open, label: 'session open (provider)', source: 'provider', timeUs: null };
  else if (x.session.open != null) open = { tick: x.session.open, label: 'first trade of the session (loaded data)', source: 'tape', timeUs: null };
  return { prior, priorNote, open, openNote: open ? '' : 'open not available (no provider open, no trade this session)', tradingDate: today, limits: 'price limits: not supplied by the feed',
    volume: x.session.volume, trades: x.session.trades, unknown: x.session.unknown, exchangeVolume: st.exchangeVolume ?? null };
}
export type ChangeUnit = 'ticks' | 'price' | 'percent';
/** A row's change from a reference: ticks (band ticks when an instrument with a tick table is given, F17.02; "?" off the band grid), price units (treasuries in 32nds) or percent of the reference price (null when the reference is ≤ 0). The last argument is the instrument's display notation (string) or the instrument itself. */
export function changeFrom(k: number, ref: number, unit: ChangeUnit, tickSize: number, decimals: number, x: any = ''): string | null {
  const inst = x && typeof x === 'object' ? x : null, display: string = inst ? (inst.display ?? '') : (x || '');
  const d = k - ref, sign = d > 0 ? '+' : d < 0 ? '−' : '';
  if (unit === 'ticks') { const n = inst ? bandTickCount({ ...inst, tickSize }, ref, k) : d; return d === 0 ? '0' : n == null ? '?' : sign + Math.abs(n); }
  // Treasuries (display 'treasury'): price units in 32nds, the instrument's own notation (DEFINITIONS #td-treasury-change): 3/64 = +0'01.5.
  if (unit === 'price' && display === 'treasury') return d === 0 ? '0' : sign + formatTick({ tickSize, display, priceDecimals: decimals }, Math.abs(d));
  if (unit === 'price') return d === 0 ? '0' : sign + (Math.abs(d) * tickSize).toFixed(decimals);
  if (ref <= 0) return null;
  return d === 0 ? '0.00%' : sign + (Math.abs(d) / ref * 100).toFixed(2) + '%';
}

// ---- F11.06 navigation and book state --------------------------------------------------------------------------------

/** Ladder navigation (docs/DEFINITIONS.md F11.06): follow by default; recentre when the last price leaves the middle half of the rows. */
export class DomNav {
  center: number | null = null; follow = true;
  /** The top row's price for `rows` rows, recentring when following. */
  place(last: number, rows: number) {
    if (this.center === null) this.center = last;
    else if (this.follow) { const top = this.center + Math.floor(rows / 2), i = top - last, q = Math.floor(rows / 4); if (i < q || i >= rows - q) this.center = last; }
    return this.center + Math.floor(rows / 2);
  }
  /** Wheel or drag: move the view by n rows (positive = higher prices) and stop following. */
  scroll(n: number) { if (this.center === null || !n) return; this.center += n; this.follow = false; }
  /** C, double-click, Center, or an instrument change: follow again and recentre at the next draw. */
  recenter() { this.follow = true; this.center = null; }
}

/**
 * Session length (minutes from the session open) per exchange family; the market is open inside it. With the exchange
 * calendar installed (desk pages), its market state instead (holidays, holiday halts, early closes), reused per second.
 */
const SESSION_MINUTES: Record<string, number> = { EUREX: 20 * 60 + 50, US: 16 * 60, FX: 24 * 60 };
const openCache = new Map<string, [number, boolean]>();
export function marketOpen(exchange: string, ms: number) {
  const cal: any = sessionCalendar();
  if (cal && cal.groupFor(exchange)) { const sec = Math.floor(ms / 1000), hit = openCache.get(exchange); if (hit && hit[0] === sec) return hit[1]; const open = cal.marketState(exchange, null, ms).state === 'open'; openCache.set(exchange, [sec, open]); return open; }
  const start = sessionStart(exchange, ms), len = SESSION_MINUTES[exchange] ?? (sessionFor(exchange).openHour >= 12 ? 23 * 60 : 16 * 60);
  return ms >= start && ms < start + len * 60000;
}
export const STALE_US = 5e6;
export type BookHealth = { state: 'empty' | 'live' | 'rebuilding' | 'stale'; text: string; grey: boolean; ageUs: number | null };
/** Book state for the footer (docs/DOM.md F11.06). */
export function bookHealth(s: { bookState: string; mboState: string; desync: boolean; rebuilding: string | null; bookAtUs: number | null }, useMbo: boolean, nowUs: number, open: boolean, emptyText = 'book empty'): BookHealth {
  const ageUs = s.bookAtUs == null ? null : Math.max(0, nowUs - s.bookAtUs);
  if (s.desync) return { state: 'rebuilding', text: 'rebuilding — update out of sequence, waiting for snapshot', grey: true, ageUs };
  if (s.rebuilding) return { state: 'rebuilding', text: 'rebuilding — ' + s.rebuilding, grey: true, ageUs };
  if (useMbo && s.mboState === 'rebuilding') return { state: 'rebuilding', text: 'rebuilding — order book (MBO)', grey: true, ageUs };
  if (s.bookState !== 'ready' && !useMbo) return { state: 'empty', text: emptyText, grey: false, ageUs };
  if (open && ageUs != null && ageUs > STALE_US) return { state: 'stale', text: 'stale — no book update for ' + Math.floor(ageUs / 1e6) + ' s', grey: false, ageUs };
  return { state: 'live', text: 'book ' + (useMbo ? 'ready + MBO' : 'ready'), grey: false, ageUs };
}

// ---- DOM catalog variants --------------------------------------------------------------------------------------------

export type SignalLike = { kind: string; time: number; tick: number; side: number; size: number; detail?: any };
export type SignalMarks = { A: number; S: number; W: number; I: number };
/** Signals per row in (now − lookback, now]: A absorption, S stop run, W other sweep, I iceberg (kinds: subset of 'ASWI'). */
export function signalRows(signals: Iterable<SignalLike>, nowUs: number, lookbackUs: number, kinds = 'ASWI') {
  const out = new Map<number, SignalMarks>();
  for (const x of signals) {
    if (!(x.time > nowUs - lookbackUs && x.time <= nowUs)) continue;
    const m = x.kind === 'absorption' ? 'A' : x.kind === 'iceberg' ? 'I' : x.kind === 'sweep' ? (x.detail?.stopRun ? 'S' : 'W') : null;
    if (!m || !kinds.includes(m)) continue;
    let r = out.get(x.tick); if (!r) out.set(x.tick, r = { A: 0, S: 0, W: 0, I: 0 }); r[m as keyof SignalMarks]++;
  }
  return out;
}
export const signalText = (r: SignalMarks) => (['A', 'S', 'W', 'I'] as const).filter(k => r[k]).map(k => k + (r[k] > 1 ? r[k] : '')).join(' ');

export type BigRow = { buy: number; sell: number; unknown: number; largest: number; largestSide: number };
/** How many big trades each grouping rule made: aggressor order id, or the exchange time + side fallback. */
export type Grouping = { id: number; time: number };
type Group = { tick: number; volume: number; side: number; grouping: string | null; first: number };
function addBig(rows: Map<number, BigRow>, list: Group[], min: number, by: Grouping) {
  for (const o of list) { if (o.volume < min) continue; let r = rows.get(o.tick); if (!r) rows.set(o.tick, r = { buy: 0, sell: 0, unknown: 0, largest: 0, largestSide: 0 });
    if (o.side > 0) r.buy++; else if (o.side < 0) r.sell++; else r.unknown++; if (o.grouping === 'id') by.id++; else if (o.grouping === 'time') by.time++;
    if (o.volume > r.largest) { r.largest = o.volume; r.largestSide = o.side; } }
}
const orderGroups = (tape: Tape, from: number, to: number) => groupPrints(tape, from, to, { group: 'order' }).groups as Group[];
/**
 * Big trades per row: aggressive orders of ≥ min contracts with time ≥ fromUs at their volume-weighted price, grouped by the
 * tape rule (core/tapeflow.mjs orderKey: aggressor order id where the print carries one, else the same source time and
 * side; a print without a side is a trade of its own, never an order). `grouping` (optional) receives how many were
 * grouped by each rule.
 */
export function bigTradeRows(tape: Tape, fromUs: number, min: number, to = tape.length, grouping: Grouping = { id: 0, time: 0 }) {
  const rows = new Map<number, BigRow>(); addBig(rows, orderGroups(tape, tape.lowerBound(fromUs), to), Math.max(1, min), grouping); return rows;
}
/** Incremental bigTradeRows: every order before the newest one is final and kept; the newest order (it may still grow) is recomputed each update. */
export class BigTradesSince {
  key = ''; done = 0; rows = new Map<number, BigRow>(); by: Grouping = { id: 0, time: 0 };
  /** The grouping counts of the last update's rows. */
  grouping: Grouping = { id: 0, time: 0 };
  update(tape: Tape, fromUs: number, min: number, key: string) {
    const k = key + '|' + fromUs + '|' + min, n = tape.length, m = Math.max(1, min);
    if (k !== this.key || this.done > n) { this.key = k; this.done = tape.lowerBound(fromUs); this.rows = new Map(); this.by = { id: 0, time: 0 }; }
    const groups = orderGroups(tape, this.done, n), open = groups.length ? groups[groups.length - 1] : null;
    if (groups.length > 1) { addBig(this.rows, groups.slice(0, -1), m, this.by); this.done = open!.first; }
    const out = new Map([...this.rows].map(([t, r]) => [t, { ...r }])); this.grouping = { ...this.by }; if (open) addBig(out, [open], m, this.grouping); return out;
  }
}
/** Which grouping rule the big trades used, as text ('' when there are none). */
export function groupingText(g: Grouping | null) {
  if (!g || g.id + g.time === 0) return '';
  return g.id && g.time ? 'grouped by aggressor id ' + g.id + ', by time + side ' + g.time : g.id ? 'grouped by aggressor id' : 'grouped by time + side (no aggressor ids)';
}

/** Per-bucket buy / sell / unknown over prints with time ≥ fromUs, buckets aligned to multiples of bucketUs (UTC epoch). */
export class FlowBuckets {
  key = ''; index = 0; buckets = new Map<number, [number, number, number]>();
  update(tape: Tape, fromUs: number, bucketUs: number, key: string) {
    const k = key + '|' + fromUs + '|' + bucketUs;
    if (k !== this.key || this.index > tape.length) { this.key = k; this.index = tape.lowerBound(fromUs); this.buckets = new Map(); }
    for (let i = this.index; i < tape.length; i++) {
      const size = tape.size[i]; if (!(size > 0) || (tape.flags[i] & FLAG.CANCELLED)) continue;
      const b = Math.floor(tape.time[i] / bucketUs); let r = this.buckets.get(b); if (!r) this.buckets.set(b, r = [0, 0, 0]);
      if (tape.side[i] > 0) r[1] += size; else if (tape.side[i] < 0) r[0] += size; else r[2] += size;
    }
    this.index = tape.length; return this.buckets;
  }
}
/** Delta bars: the last `count` buckets up to the one holding nowUs: delta (buy − sell, unknown apart) per bucket; null before fromUs. */
export function deltaBars(buckets: Map<number, [number, number, number]>, fromUs: number, nowUs: number, bucketUs: number, count: number) {
  const last = Math.floor(nowUs / bucketUs), out: { start: number; delta: number | null; unknown: number }[] = [];
  for (let b = last - count + 1; b <= last; b++) { const r = buckets.get(b), before = (b + 1) * bucketUs <= fromUs; out.push({ start: b * bucketUs, delta: before ? null : r ? r[1] - r[0] : 0, unknown: r ? r[2] : 0 }); }
  return out;
}
/** CVD: cumulative buy − sell from fromUs at the end of each of the last `count` buckets up to nowUs (null before fromUs); unknown total apart. */
export function cvdSeries(buckets: Map<number, [number, number, number]>, fromUs: number, nowUs: number, bucketUs: number, count: number) {
  const last = Math.floor(nowUs / bucketUs), first = last - count + 1;
  let cum = 0, unknown = 0; const keys = [...buckets.keys()].sort((a, b) => a - b);
  for (const b of keys) if (b < first) { const r = buckets.get(b)!; cum += r[1] - r[0]; unknown += r[2]; }
  const points: (number | null)[] = [];
  for (let b = first; b <= last; b++) { const r = buckets.get(b); if (r) { cum += r[1] - r[0]; unknown += r[2]; } points.push((b + 1) * bucketUs <= fromUs ? null : cum); }
  return { value: cum, unknown, points };
}

export type HeatCol = { t: number; e?: number; s?: number | null };
/** Book speed (updates/s) of the heat columns in (now − window, now], moving mean over `smooth` columns of one run; a gap of > 2 columns breaks the run (null point). */
export function bookSpeedSeries(fine: HeatCol[], nowMs: number, windowMs: number, smooth: number, resMs: number) {
  const points: (number | null)[] = [], times: number[] = []; let run: number[] = [], prev: number | null = null, gaps = 0;
  for (const c of fine) {
    if (c.t > nowMs) break; if (c.t <= nowMs - windowMs) continue; // gaps are judged between columns inside the window
    if (prev != null && c.t - prev > 2 * resMs) { run = []; points.push(null); times.push(prev + resMs); gaps++; }
    prev = c.t;
    if (c.e == null) { run = []; points.push(null); times.push(c.t); continue; }
    run.push(c.e); if (run.length > Math.max(1, smooth)) run.shift();
    points.push(run.reduce((a, b) => a + b, 0) / run.length); times.push(c.t);
  }
  const current = points.length ? points[points.length - 1] : null;
  return { points, times, current, gaps };
}
/** Inside spread in ticks per heat column in (now − window, now]; one-sided samples are gaps; min / max / mean of the known samples. */
export function spreadSeries(fine: HeatCol[], nowMs: number, windowMs: number) {
  const points: (number | null)[] = []; let min: number | null = null, max: number | null = null, sum = 0, n = 0;
  for (const c of fine) {
    if (c.t > nowMs) break; if (c.t <= nowMs - windowMs) continue;
    const s = c.s == null ? null : c.s; points.push(s);
    if (s != null) { min = min == null ? s : Math.min(min, s); max = max == null ? s : Math.max(max, s); sum += s; n++; }
  }
  return { points, current: points.length ? points[points.length - 1] : null, min, max, mean: n ? sum / n : null };
}

/**
 * F17.03 (DEFINITIONS #dom-disabled-reasons): the capability-matrix features (core/capabilities.mjs FEATURES) a DOM's columns,
 * strips and filters use, each with the column / strip ids that need it (for the ⊘ header marks).
 */
const DOM_COLUMN_FEATURES: Record<string, string[]> = {
  bid: ['dom'], ask: ['dom'], orders: ['dom'], pullstack: ['dom'], td: ['dom'],
  sellTraded: ['tape'], buyTraded: ['tape'], noSideTraded: ['tape'], lastSize: ['tape'], volume: ['tape'], bigTrades: ['tape'],
  delta: ['delta'], sessImb: ['delta'], vswing: ['delta'], important: ['profile'],
};
const DOM_STRIP_FEATURES: Record<string, string[]> = { deepDelta: ['delta'], deltaBar: ['delta'], cvd: ['delta'], bookSpeed: ['dom'], spread: ['spread'], iceStop: ['mbo'] };
export function domFeaturesInUse(columns: string[], strips: string[], o: { sigKinds?: string; minOrder?: number } = {}): Map<string, string[]> {
  const out = new Map<string, string[]>(), add = (f: string, by: string) => { const a = out.get(f); if (a) { if (!a.includes(by)) a.push(by); } else out.set(f, [by]); };
  for (const c of columns) {
    for (const f of DOM_COLUMN_FEATURES[c] || []) add(f, c);
    if (c === 'signals') { const k = o.sigKinds ?? 'ASWI'; if (k.includes('I')) add('iceberg', c); if (k.includes('W') || k.includes('S')) add('sweep', c); if (k.includes('A')) add('absorption', c); }
  }
  for (const s of strips) for (const f of DOM_STRIP_FEATURES[s] || []) add(f, s);
  if ((o.minOrder ?? 0) > 0) add('mbo', 'minOrder');
  return out;
}
/** Features in use that the matrix disables or limits, with featureState's reason and what uses them (none without a matrix). */
export function domFeatureStates(matrix: any, inUse: Map<string, string[]>, featureState: (m: any, f: string) => { state: string; reason: string }) {
  if (!matrix) return [];
  return [...inUse].map(([feature, by]) => ({ feature, by, ...featureState(matrix, feature) })).filter(x => x.state !== 'enabled');
}
