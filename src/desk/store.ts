// Client-side mirror of each watched market, kept exactly in sync with the server via a
// snapshot followed by contiguous 'tick' deltas (trades by index, absolute book levels,
// heat columns by lifetime index). Panels read from these stores.

import { Tape, FLAG, TAPE_META_KEEP } from '../core/tape.mjs';
import { SessionTracker, sessionKey } from '../core/session.mjs';
import { Connection } from './net';
import { OrderMirror } from '../core/orderfeed.mjs';
import { declareSourceCapabilities } from '../core/capabilities.mjs';
import { decodeMakers, type MakerBook } from './makers';
import { KEY_EVERY } from '../core/heatmap.mjs';

export type Inst = { key: string; exchange: string; symbol: string; root: string; description: string; type: string; currency: string; pointValue: number; tickSize: number; priceDecimals: number; display: string; source: string; expiration?: string | null };
/** Heat column: time ms, keyframe flag, rows [tick, bid, ask]…, book updates/s (e), inside spread in ticks (s, null = one side missing). */
export type HeatColumn = { t: number; k: number; r: number[]; e?: number; s?: number | null; m?: [number | null, number | null]; i?: number }; // i: book image (1) / MBO rebuild (2) since the previous column (hub2) // m: MBP range (heatLevelSource, src/core/heatmap.mjs)
/** Server-detected order-flow signal (our implementation, unvalidated): see server/desk/signals.mjs. */
export type Signal = { id: string; kind: 'iceberg' | 'sweep' | 'absorption'; time: number; at?: number; tick: number; side: number; size: number; hist?: [number, number][]; histGap?: [number, number]; detail: any; u: number };
export type AlertRule = { id: string; market: string; kind: string; params: any; enabled: boolean; repeat: 'once' | 'cooldown'; cooldownSec: number; note: string; created: number };
/** Reply to 'gex-chain' (server/desk/gex.mjs chainFor; packed chain format v1, docs/OPTIONS.md §9). */
export type OptionChainReply = { underlying: string | null; chain: any | null; ratio: number | null; ratioBasis: string | null; captures: { date: string; times: number[] }[]; asOf: number | null; note: string; captureError: string | null;
  // Schwab extras (server/desk/gex.mjs chainFor): expiration chain entries and the live LEVELONE_OPTIONS subset.
  expirations?: { date: string; dte: number | null; type: string | null; typeLabel: string; standard: boolean | null; settlement: string | null; roots: string[] }[] | null; expirationsNote?: string;
  live?: { at: number | null; symbols: number; contracts: any[] } | null;
  wide?: { size: string; label: string; days: number; at: number; truncated: boolean } };
export type GexLevel = { kind: string; label: string; source: number; price: number; zeroDte: boolean };
export type GexResult = { market: string; source: 'cme' | 'schwab' | 'none'; status: 'ok' | 'stale' | 'loading' | 'unavailable'; label?: string; reason: string; capturedAt?: number; computedAt?: number; stamp?: string; underlying?: string; spot?: number; ratio?: number; projectedTo?: string; method?: any;
  levels: GexLevel[]; profile: { strike: number; price: number; net: number; call: number; put: number; callOi: number; putOi: number; gross: number }[]; totals?: { call: number; put: number; net: number }; contracts?: number };
export type AlertEvent = { id: string; rule: string; kind: string; market: string; symbol: string; time: number; firedAt: number; tick: number; price: string; message: string; note: string; replay?: boolean; params?: any; detail?: any; repeat?: string; cooldownSec?: number };

export type CorrectionEntry = { seq: number; kind: 'cancel' | 'correct'; tradeId: string; time: number | null; receiveUs: number | null; reason: string; index: number; status: string; price?: number | null; size?: number | null; side?: string };
export type CorrectionSummary = { support: string; total: number; byStatus: Record<string, number>; pending: number; duplicateTradeIds: number; seq: number; log: CorrectionEntry[] };

/** A window's order feed is dropped after this long without a study asking for it. */
export const ORDER_IDLE_MS = 120000;
/**
 * Browser retention (docs/HEATMAP.md#retention, docs/DEFINITIONS.md "Resource budgets"). Fine heat columns: the newest
 * FINE_KEEP_MAX → FINE_KEEP (≈ 30 min of 250 ms columns, as the hub). Coarse heat columns: the whole session, at most
 * COARSE_KEEP (24 h of 2 s columns; trimmed, at a keyframe, once COARSE_TRIM_SLACK more have arrived). Live coarse columns are
 * delta-encoded against the previous coarse column with a keyframe every KEY_EVERY columns, as the hub's own series
 * (src/core/heatmap.mjs): a full book of ±400 ticks in every 2 s column grew the page ≈ 190 MB/h on 12 markets (endurance
 * run, October 23). Signals: the hub's own list length (server/desk/signals.mjs SIGNAL_DEFAULTS.keep), newest kept.
 */
export const FINE_KEEP = 7200, FINE_KEEP_MAX = 8000, COARSE_KEEP = 43200, COARSE_TRIM_SLACK = 1800, SIGNAL_KEEP = 4000;

export class MarketStore {
  inst!: Inst;
  source = '';
  /** Where the aggressor side comes from (DeskService.SIDE_BASIS): exchange-stated | none | synthetic | unknown. */
  sideBasis = 'unknown';
  tape = new Tape(1 << 14);
  bids = new Map<number, number>(); asks = new Map<number, number>();
  /** Market-by-price order counts per level when the feed reports them (0/absent = not reported). */
  bidsN = new Map<number, number>(); asksN = new Map<number, number>();
  /** The maker lists behind the latest book image (Schwab books: hub `makers`), or null on sources without them. */
  makers: MakerBook | null = null;
  mboBid = new Map<number, number>(); mboAsk = new Map<number, number>(); mboBidN = new Map<number, number>(); mboAskN = new Map<number, number>();
  bbo: { bid: number | null; bidSize: number; ask: number | null; askSize: number } = { bid: null, bidSize: 0, ask: null, askSize: 0 };
  stats: any = {};
  bookState = 'empty'; mboState = 'empty'; history = 'none'; sessionStart = 0;
  /** The rp of a refused market-by-price image (no rows) on a live market, else null (server bookImageResult). */
  bookRefused: number | null = null;
  /** The source's latest service error about this instrument (server instrumentAlert; Rithmic "SE"), else null. */
  sourceAlert: { detail: string | null; message: string | null; code: number | null; at: number } | null = null;
  /** Live subscription state from the server (none | requested | subscribed | refused | waiting) and reason; ambiguous back-fill groups. */
  subscription: { state: string; reason: string } = { state: 'none', reason: '' }; historyAmbiguous = 0; historySideConflicts = 0;
  fine: HeatColumn[] = []; fineBase = 0; coarse: HeatColumn[] = []; coarseBase = 0; fineRes = 250; coarseRes = 2000;
  /** The decoded book of the newest coarse column built here (null: the next one is a keyframe) and columns since its keyframe. */
  private coarseState: Map<number, [number, number]> | null = null; private coarseSinceKey = 0;
  /**
   * Current-session traded volume by price: tick → [sellAggressor, buyAggressor, noAggressor].
   * Prints without an aggressor stay in their own column (never attributed to a side).
   * The profile restarts at each new trading session (see SessionTracker).
   */
  profile = new Map<number, [number, number, number]>();
  /** Current-session totals and the tape index where the session starts. */
  session = { index: 0, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null as number | null, low: null as number | null, open: null as number | null };
  profileVersion = 0;
  /**
   * One-minute bar volumes from a source that sends no individual trades (Schwab: minute start µs → volume; hub Market
   * `minuteVolume`). Empty on sources that send trades. The chart's Volume pane draws bar totals from them (volumestudy.mjs).
   */
  minuteVolume = new Map<number, number>();
  private tracker: SessionTracker | null = null;
  signals = new Map<string, Signal>();
  /** Trade-correction counts, recent log and what the source is known to send (server Market.correctionSummary). */
  corrections: CorrectionSummary = { support: 'not supplied', total: 0, byStatus: {}, pending: 0, duplicateTradeIds: 0, seq: 0, log: [] };
  /** Replay markets: the replay position ({ lines applied, clockUs }) the store's state is complete through. */
  replayAt: { lines: number; clockUs: number } | null = null;
  version = 0; resets = 0; tradesVersion = 0; bookVersion = 0; heatVersion = 0; signalsVersion = 0;
  ready = false; gaps = 0;
  /** The source-fields trim's iterator (tick), for the tape.meta Map it was made from. */
  private metaTrim: { map: Map<number, unknown>; keys: IterableIterator<number> } | null = null;
  /**
   * Book state for the DOM (docs/DOM.md F11.06): bookAtUs = data clock of the latest book, order-book or BBO update (live:
   * receipt time; replay: the replay position that carried it); desync = a trade update did not continue the tape (everything
   * after it waits for the next snapshot); rebuilding = the hub reports the price book rebuilding (feed gap or source stop) until its new image (noteBookState).
   */
  bookAtUs: number | null = null; desync = false; rebuilding: string | null = null;
  private sourceGaps: number | null = null; private hubBookStates = false;
  private listeners = new Set<() => void>();
  /**
   * The hub's per-order MBO feed (hub2 item 1; src/core/orderfeed.mjs), present while this window subscribes to it. Studies
   * that need it call wantOrders() (subscribe-on-demand); Stores drops the subscription after ORDER_IDLE_MS without demand.
   */
  orders: OrderMirror | null = null; ordersWanted = 0; ordersVersion = 0;
  /** Set by Stores: ask the hub for this market's order feed. */
  requestOrders: (() => void) | null = null;
  constructor(public id: string) {}
  wantOrders() { this.ordersWanted = Date.now(); if (!this.orders) this.requestOrders?.(); }
  /** An 'orders' message: a window (reset) or final rows. */
  ordersMessage(m: any) {
    if (m.gone) { this.orders = null; this.attachOrders(); this.ordersVersion++; this.changed(); return; }
    if (m.reset || !this.orders) { (this.orders ??= new OrderMirror()).reset(m); }
    else this.orders.append(m.rows || [], m.through);
    this.attachOrders(); this.ordersVersion++; this.changed();
  }
  /** Deep Delta's Order unit reads the feed through the tape (every caller passes store.tape). */
  private attachOrders() { const t: any = this.tape; t.orders = this.orders; t.wantOrders = () => this.wantOrders(); }
  /** Last traded price: the latest print that was not cancelled. */
  get last(): number | null { const t = this.tape; for (let i = t.length - 1; i >= 0; i--) if (!(t.flags[i] & FLAG.CANCELLED)) return t.tick[i]; return null; }
  onChange(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  private changed() { this.version++; for (const fn of this.listeners) fn(); }
  private resetSession(index: number) {
    this.profile.clear();
    this.session = { index, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null, low: null, open: null };
  }
  private addProfile(from: number) {
    const t = this.tape;
    if (from === 0 || !this.tracker) { this.tracker = new SessionTracker(this.inst ? sessionKey(this.inst.exchange || 'CME', this.inst.root || this.inst.symbol) : 'CME'); this.resetSession(0); } // grains / YM: their own session group (docs/SESSIONS.md#groups)
    for (let i = from; i < t.length; i++) {
      if (this.tracker.update(t.time[i] / 1000) || i === 0) {
        if (i > 0) this.resetSession(i);
        this.sessionStart = this.tracker.start! * 1000;
      }
      if (t.flags[i] & FLAG.CANCELLED) continue; // kept for the record; counts for nothing
      const tick = t.tick[i], size = t.size[i], s = this.session;
      let row = this.profile.get(tick); if (!row) this.profile.set(tick, row = [0, 0, 0]);
      if (t.side[i] > 0) { row[1] += size; s.buy += size; } else if (t.side[i] < 0) { row[0] += size; s.sell += size; } else { row[2] += size; s.unknown += size; }
      s.volume += size; s.trades++; s.pv += tick * size; if (size > s.largest) s.largest = size;
      if (s.open === null) s.open = tick; if (s.high === null || tick > s.high) s.high = tick; if (s.low === null || tick < s.low) s.low = tick;
    }
    this.profileVersion++;
  }
  snapshot(m: any) {
    this.inst = m.inst; this.source = m.source; this.sideBasis = m.sideBasis || 'unknown';
    this.tape = new Tape(Math.max(1 << 14, m.tapeLength + 4096)); this.tape.decode(m.tape); this.attachOrders();
    // The original observation of corrected rows and late prints' own source times (shown in the tape; numbers use the corrected values).
    this.tape.originals = new Map(m.tapeNotes?.originals || []); this.tape.lateSource = new Map(m.tapeNotes?.lateSource || []);
    this.tape.meta = new Map(m.tapeNotes?.meta || []); // each print's aggressor/passive order ids, receive time and condition text, where the feed supplies them
    if (m.corrections) this.corrections = m.corrections;
    this.minuteVolume = new Map(m.minuteVolume || []);
    this.profile.clear(); this.addProfile(0);
    this.bids = new Map(m.book.bids.map((r: number[]) => [r[0], r[1]])); this.asks = new Map(m.book.asks.map((r: number[]) => [r[0], r[1]]));
    this.bidsN = new Map(m.book.bids.filter((r: number[]) => r[2] > 0).map((r: number[]) => [r[0], r[2]])); this.asksN = new Map(m.book.asks.filter((r: number[]) => r[2] > 0).map((r: number[]) => [r[0], r[2]]));
    this.makers = decodeMakers(m.makers);
    this.rebuilding = null; this.noteBookState(m.book.state); this.bookRefused = m.bookRefused ?? null; this.sourceAlert = m.sourceAlert ?? null; this.bbo = { ...m.bbo }; this.stats = m.stats || {};
    this.mboBid.clear(); this.mboAsk.clear(); this.mboBidN.clear(); this.mboAskN.clear();
    for (const [t, b, a, bn, an] of m.mbo.levels) { if (b) { this.mboBid.set(t, b); this.mboBidN.set(t, bn); } if (a) { this.mboAsk.set(t, a); this.mboAskN.set(t, an); } }
    this.mboState = m.mbo.state;
    this.fine = m.heat.fine; this.coarse = m.heat.coarse; this.fineRes = m.heat.fineRes; this.coarseRes = m.heat.coarseRes;
    this.fineBase = m.heat.fineEnd - this.fine.length; this.coarseBase = m.heat.coarseEnd - this.coarse.length;
    this.coarseState = null; this.trimHeat(); // the first coarse column built after a snapshot is a keyframe
    this.history = m.history; this.subscription = m.subscription || { state: 'none', reason: '' }; this.historyAmbiguous = m.historyAmbiguous || 0; this.historySideConflicts = m.historySideConflicts || 0; this.sessionStart = this.tape.length ? this.sessionStart : m.sessionStart;
    this.signals = new Map((m.signals || []).map((x: Signal) => [x.id, x])); this.signalsVersion++;
    this.replayAt = m.at || null; // replay availability position of this state (server availability()); null for live markets
    this.bookAtUs = m.at ? m.at.clockUs : Date.now() * 1000; this.desync = false;
    this.ready = true; this.resets++; this.tradesVersion++; this.bookVersion++; this.heatVersion++;
    this.changed();
  }
  tick(m: any) {
    if (!this.ready) return;
    if (m.trades) {
      if (m.from > this.tape.length) { this.gaps++; this.desync = true; this.changed(); return; } // impossible by protocol; snapshot will follow
      const skip = this.tape.length - m.from;
      if (skip <= 0) { const before = this.tape.length; this.tape.decode(m.trades, m.prevTime || 0, m.prevTick || 0); this.addProfile(before); }
      else if (skip < m.trades.n) {
        const incoming = new Tape(m.trades.n); incoming.decode(m.trades, m.prevTime || 0, m.prevTick || 0);
        const before = this.tape.length;
        for (let i = skip; i < incoming.length; i++) this.tape.push(incoming.time[i], incoming.tick[i], incoming.size[i], incoming.side[i], incoming.flags[i]);
        this.addProfile(before);
      }
      this.tradesVersion++;
    }
    if (m.late?.length) for (const [i, t] of m.late) this.tape.lateSource.set(i, t);
    if (m.minutes?.length) for (const [us, v] of m.minutes) this.minuteVolume.set(us, v);
    if (m.meta?.length) {
      const meta = this.tape.meta;
      for (const [i, agg, pass, recv, cond] of m.meta) meta.set(i, [agg, pass, recv, cond]);
      // Oldest first, through one iterator kept across ticks (as the hub's Market.setPrintMeta): a fresh keys().next() per
      // drop rescans the deleted entries at the front of the Map's table. The same entries go, in the same order.
      if (meta.size > TAPE_META_KEEP) { if (this.metaTrim?.map !== meta) this.metaTrim = { map: meta, keys: meta.keys() }; while (meta.size > TAPE_META_KEEP) meta.delete(this.metaTrim.keys.next().value); }
    }
    const bookClock = m.at ? m.at.clockUs : this.replayAt ? this.replayAt.clockUs : Date.now() * 1000;
    if (m.book?.length || m.mbo?.length || m.bbo) this.bookAtUs = bookClock;
    if (m.book?.length) {
      if (!this.hubBookStates) this.rebuilding = null; // an older hub: the first book update after a counted feed gap (approximation)
      for (const [side, tick, size, orders] of m.book) { const map = side ? this.asks : this.bids, counts = side ? this.asksN : this.bidsN; if (size > 0) map.set(tick, size); else map.delete(tick); if (size > 0 && orders > 0) counts.set(tick, orders); else counts.delete(tick); }
      this.bookVersion++;
    }
    if (m.makers !== undefined) { this.makers = decodeMakers(m.makers); this.bookVersion++; } // the image's maker lists (null: cleared); absent = unchanged
    if (m.mbo?.length) {
      for (const [t, b, a, bn, an] of m.mbo) {
        if (b) { this.mboBid.set(t, b); this.mboBidN.set(t, bn); } else { this.mboBid.delete(t); this.mboBidN.delete(t); }
        if (a) { this.mboAsk.set(t, a); this.mboAskN.set(t, an); } else { this.mboAsk.delete(t); this.mboAskN.delete(t); }
      }
      this.bookVersion++;
    }
    if (m.heat?.length) {
      // Append fine columns by lifetime index; drop overlap with the snapshot.
      // Coarse columns are derived client-side at the coarse cadence, each one from the fine
      // columns up to and including the one that triggered it — never from later columns in
      // the same batch (a coarse column must not contain data from after its own time).
      let index = m.heatFrom;
      for (const col of m.heat) {
        if (index >= this.fineBase + this.fine.length) {
          this.fine.push(col);
          const prev = this.coarse[this.coarse.length - 1];
          if (!prev || col.t - prev.t >= this.coarseRes) this.appendCoarse(col.t, this.fine.length - 1);
        }
        index++;
      }
      this.trimHeat();
      this.heatVersion++;
    }
    if (m.signals?.length) {
      for (const x of m.signals as Signal[]) this.signals.set(x.id, x);
      // Newest SIGNAL_KEEP by first arrival (the hub's own list: older ones are no longer updated there, nor in a fresh snapshot).
      if (this.signals.size > SIGNAL_KEEP) { const it = this.signals.keys(); while (this.signals.size > SIGNAL_KEEP) this.signals.delete(it.next().value!); }
      this.signalsVersion++;
    }
    if (m.bbo) { this.bbo = { ...m.bbo }; this.bookVersion++; }
    if (m.stats) this.stats = m.stats;
    if (m.sessionStart && m.sessionStart > this.sessionStart) this.sessionStart = m.sessionStart;
    if (m.bookState) this.noteBookState(m.bookState); if (m.mboState) this.mboState = m.mboState;
    if (m.at) this.replayAt = m.at; // everything this message carried was available at that replay position
    this.changed();
  }
  /**
   * The hub's feed-gap count for this market (1 Hz status). A hub that reports its book state 'rebuilding' (server-residuals)
   * gives the exact start and end of a rebuild (noteBookState) and the count is only kept; with an older hub an increase
   * marks the book rebuilding until the next book update (an approximation).
   */
  noteSourceGaps(n: number) {
    if (!Number.isFinite(n)) return;
    if (!this.hubBookStates && this.sourceGaps != null && n > this.sourceGaps) { this.rebuilding = 'feed gap (' + (n - this.sourceGaps) + ')'; this.changed(); }
    this.sourceGaps = n;
  }
  /**
   * The hub's market-by-price book state: 'rebuilding' from a feed gap (or a source stop) until the new image arrives —
   * the hub drops level updates meanwhile and sends 'ready' with the image's levels, so the rebuild ends exactly there.
   */
  noteBookState(state: string) {
    if (state === 'rebuilding') { this.hubBookStates = true; this.rebuilding = 'waiting for the new book image'; }
    else if (this.rebuilding && state === 'ready') this.rebuilding = null;
    this.bookState = state;
  }
  /** Retention (FINE_KEEP, COARSE_KEEP): oldest columns dropped, always restarting at a keyframe. */
  private trimHeat() {
    if (this.fine.length > FINE_KEEP_MAX) { let cut = this.fine.length - FINE_KEEP; while (cut < this.fine.length && !this.fine[cut].k) cut++; this.fine.splice(0, cut); this.fineBase += cut; }
    if (this.coarse.length > COARSE_KEEP + COARSE_TRIM_SLACK) { let cut = this.coarse.length - COARSE_KEEP; while (cut < this.coarse.length && !this.coarse[cut].k) cut++; this.coarse.splice(0, cut); this.coarseBase += cut; }
  }
  /**
   * Coarse column at time t from fine columns 0..upto (inclusive) only (client-side downsample). Its book is the fine state
   * at `upto`; it is stored as a delta against the previous coarse column built here (levels whose (bid, ask) changed;
   * (0, 0) = gone), a keyframe every KEY_EVERY columns and after a snapshot — the hub's encoding (src/core/heatmap.mjs), so
   * every decoder (HeatCursor, HeatFrames, heat-derived trackers) reads the same book as from a keyframe of it.
   */
  private appendCoarse(t: number, upto: number) {
    // Rebuild the book state from the latest fine keyframe at or before `upto`.
    let k = upto; while (k > 0 && !this.fine[k].k) k--;
    const state = new Map<number, [number, number]>();
    for (let i = k; i <= upto; i++) {
      const c = this.fine[i]; if (c.k) state.clear();
      for (let j = 0; j < c.r.length; j += 3) { if (c.r[j + 1] === 0 && c.r[j + 2] === 0) state.delete(c.r[j]); else state.set(c.r[j], [c.r[j + 1], c.r[j + 2]]); }
    }
    const prevState = this.coarseState, key = !prevState || this.coarseSinceKey >= KEY_EVERY, r: number[] = [];
    if (key) { for (const [tick, [b, a]] of state) r.push(tick, b, a); this.coarseSinceKey = 1; }
    else {
      for (const [tick, [b, a]] of state) { const p = prevState!.get(tick); if (!p || p[0] !== b || p[1] !== a) r.push(tick, b, a); }
      for (const tick of prevState!.keys()) if (!state.has(tick)) r.push(tick, 0, 0);
      this.coarseSinceKey++;
    }
    this.coarseState = state;
    // Book speed for the coarse column: mean of the fine columns it covers.
    let sum = 0, n = 0; const since = t - this.coarseRes;
    for (let i = upto; i >= 0 && this.fine[i].t > since; i--) if (this.fine[i].e != null) { sum += this.fine[i].e!; n++; }
    // Book images / MBO rebuilds (i) in the fine columns since the previous coarse column (exclusive) through this one.
    const prevT = this.coarse.length ? this.coarse[this.coarse.length - 1].t : -Infinity; let img = 0;
    for (let i = upto; i >= 0 && this.fine[i].t > prevT; i--) img |= this.fine[i].i || 0;
    // Spread: the value sampled at time t (the triggering column), not a later one.
    // Level source (MBP range) as sampled with the triggering column, like the spread.
    const m = this.fine[upto]?.m;
    this.coarse.push({ t, k: key ? 1 : 0, r, e: n ? Math.round(sum / n) : 0, s: this.fine[upto]?.s ?? null, ...(m ? { m } : {}), ...(img ? { i: img } : {}) });
  }
  /** Traded volume at price over trades with time >= fromUs: tick → [sell, buy, noAggressor]. */
  recentTraded(fromUs: number) {
    const out = new Map<number, [number, number, number]>(), t = this.tape;
    for (let i = t.lowerBound(fromUs); i < t.length; i++) {
      let row = out.get(t.tick[i]); if (!row) out.set(t.tick[i], row = [0, 0, 0]);
      if (t.side[i] > 0) row[1] += t.size[i]; else if (t.side[i] < 0) row[0] += t.size[i]; else row[2] += t.size[i];
    }
    return out;
  }
}

/** Registry of watched markets with reference counting across panels and windows. */
export class Stores {
  stores = new Map<string, MarketStore>();
  refs = new Map<string, number>();
  status: any = { sources: {}, markets: [] };
  statusListeners = new Set<(s: any) => void>();
  alertRules: AlertRule[] = []; alertLog: AlertEvent[] = [];
  alertListeners = new Set<(event: AlertEvent | null) => void>();
  /** Saved Pattern Builder rules (server patterns.json), kept current by 'patterns' broadcasts. */
  patterns: any[] = []; patternsError: string | null = null; patternListeners = new Set<() => void>();
  gex = new Map<string, GexResult>(); gexRefs = new Map<string, { n: number; mode: string }>(); gexListeners = new Set<(id: string) => void>();
  constructor(public conn: Connection) {
    conn.on(m => {
      if (m.t === 'snapshot') this.get(m.id).snapshot(m);
      else if (m.t === 'tick') this.stores.get(m.id)?.tick(m);
      else if (m.t === 'orders') this.stores.get(m.id)?.ordersMessage(m);
      else if (m.t === 'status' || m.t === 'hello') {
        this.status = m.status;
        for (const [name, src] of Object.entries<any>(m.status?.sources || {})) if (src?.adapter && src.capabilities) declareSourceCapabilities(name, src.capabilities); // adapter sources (docs/ADAPTERS.md#register)
        for (const mk of m.status?.markets || []) if (mk?.counters) this.stores.get(mk.id)?.noteSourceGaps(Number(mk.counters.gaps)); // feed-gap count (the rebuilding state comes with the book state)
        for (const fn of this.statusListeners) fn(m.status);
        if (m.t === 'hello' && m.alerts) { this.alertRules = m.alerts.rules; this.alertLog = m.alerts.log; this.alertsChanged(null); }
      }
      else if (m.t === 'alerts') { this.alertRules = m.rules; this.alertsChanged(null); }
      else if (m.t === 'patterns') { this.patterns = m.rules; this.patternsError = null; for (const fn of this.patternListeners) fn(); }
      else if (m.t === 'gex') { this.gex.set(m.id, m.result); for (const fn of this.gexListeners) fn(m.id); }
      else if (m.t === 'alert') { this.alertLog.push(m.event); if (this.alertLog.length > 300) this.alertLog.shift(); this.alertsChanged(m.event); }
    });
    conn.onState(s => {
      if (s !== 'open') return;
      void (async () => {
        for (const id of this.refs.keys()) await conn.request('watch', { id }).catch(() => {});
        for (const id of this.orderSubs) await conn.request('orders-watch', { id }).catch(() => {}); // a fresh window after a reconnect
        for (const [id, r] of this.gexRefs) void this.requestGex(id, r.mode);
      })();
    });
  }
  get(id: string) {
    let s = this.stores.get(id);
    if (!s) { this.stores.set(id, s = new MarketStore(id)); const st = s; st.requestOrders = () => this.subscribeOrders(st); }
    return s;
  }
  /** Order-feed subscriptions (subscribe-on-demand): market id → true while subscribed. */
  private orderSubs = new Set<string>(); private orderTimer: any = null;
  private subscribeOrders(s: MarketStore) {
    if (this.orderSubs.has(s.id) || !this.refs.has(s.id)) return;
    this.orderSubs.add(s.id);
    void this.conn.request('orders-watch', { id: s.id }).catch(() => { this.orderSubs.delete(s.id); });
    this.orderTimer ??= setInterval(() => this.idleOrders(), 15000);
  }
  /** Drop feeds no study asked for in the last ORDER_IDLE_MS (and those of markets no longer watched). */
  private idleOrders() {
    const now = Date.now();
    for (const id of [...this.orderSubs]) {
      const s = this.stores.get(id);
      if (s && this.refs.has(id) && now - s.ordersWanted < ORDER_IDLE_MS) continue;
      this.orderSubs.delete(id); this.conn.send({ op: 'orders-unwatch', id }); if (s) { s.orders = null; s.ordersVersion++; }
    }
    if (!this.orderSubs.size) { clearInterval(this.orderTimer); this.orderTimer = null; }
  }
  /** Start watching; returns a release function. */
  watch(id: string, options: { depth?: boolean; mbo?: boolean } = {}) {
    const n = (this.refs.get(id) || 0) + 1; this.refs.set(id, n);
    const store = this.get(id);
    if (n === 1) void this.conn.request('watch', { id, ...options }).catch(e => console.warn('watch failed', id, e));
    let released = false;
    return { store, release: () => { if (released) return; released = true; const left = (this.refs.get(id) || 1) - 1; if (left > 0) this.refs.set(id, left); else { this.refs.delete(id); this.conn.send({ op: 'unwatch', id }); } } };
  }
  private async requestGex(id: string, mode: string) {
    try { const r: any = await this.conn.request('gex-watch', { id, mode }, 90000); this.gex.set(id, r.result); for (const fn of this.gexListeners) fn(id); }
    catch (e) { this.gex.set(id, { market: id, source: 'none', status: 'unavailable', reason: (e as Error).message, levels: [], profile: [] }); for (const fn of this.gexListeners) fn(id); }
  }
  /** Keep gamma levels for a market updated; mode 'auto' | 'schwab' | 'cme'. Returns a release function. */
  watchGex(id: string, mode = 'auto') {
    const r = this.gexRefs.get(id);
    if (r) { r.n++; if (r.mode !== mode) { r.mode = mode; void this.requestGex(id, mode); } }
    else { this.gexRefs.set(id, { n: 1, mode }); void this.requestGex(id, mode); }
    let done = false;
    return () => { if (done) return; done = true; const x = this.gexRefs.get(id); if (!x) return; if (--x.n <= 0) { this.gexRefs.delete(id); this.conn.send({ op: 'gex-unwatch', id }); } };
  }
  /** Option chain behind the gamma panel's profiles: at = null → current chain (replay: capture at or before its position); at = ms → stored capture at or before that time. */
  async requestChain(id: string, at: number | null = null, size: string | null = null): Promise<OptionChainReply> { return await this.conn.request('gex-chain', { id, at, ...(size ? { size } : {}) }, 30000) as any; }
  onGex(fn: (id: string) => void) { this.gexListeners.add(fn); return () => { this.gexListeners.delete(fn); }; }
  private alertsChanged(event: AlertEvent | null) { for (const fn of this.alertListeners) fn(event); }
  /** Rule list changes (event null) and fired alerts. */
  onAlerts(fn: (event: AlertEvent | null) => void) { this.alertListeners.add(fn); return () => { this.alertListeners.delete(fn); }; }
  /** Load the saved pattern rules (once per window; later changes arrive as broadcasts). */
  async loadPatterns() {
    try { this.patterns = ((await this.conn.request('pattern-list')) as any).rules || []; this.patternsError = null; }
    catch (e) { this.patterns = []; this.patternsError = (e as Error).message; }
    for (const fn of this.patternListeners) fn();
  }
  onPatterns(fn: () => void) { this.patternListeners.add(fn); return () => { this.patternListeners.delete(fn); }; }
  onStatus(fn: (s: any) => void) { this.statusListeners.add(fn); fn(this.status); return () => { this.statusListeners.delete(fn); }; }
}
