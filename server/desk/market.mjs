// Live state for one instrument: session tape, market-by-price book, market-by-order
// book, best bid/offer, session statistics and liquidity heatmap series. Fed by bridge
// protocol messages (Rithmic, simulator or recorded replay — all speak the same lines).

import { Tape, planHistory, FLAG, TAPE_META_KEEP } from '../../src/core/tape.mjs';
import { PriceBook, OrderBook } from '../../src/core/book.mjs';
import { HeatSeries, KEY_EVERY } from '../../src/core/heatmap.mjs';
import { makeInstrument, splitKey, toTick, decimalsFor, gridBands, bandOffset } from '../../src/core/instrument.mjs';
import { SignalEngine } from './signals.mjs';
import { SessionTracker, sessionStart as sessionOpenAt, sessionKey } from '../../src/core/session.mjs';
import { copyState, registerStateClass, registerFieldPacker, packUniformMap, unpackUniformMap, encodeSteps } from './checkpoint.mjs';
import { HistoryRows, historyOrder, planHistorySteps, buildInserted, sessionFigures } from './history-merge.mjs';
import { fairTurn } from './turns.mjs';
import { serverCalendar } from './exchange-calendar.mjs';

// The engine's session rules follow the checked-in exchange calendar (holidays, merged holiday trade dates, early closes):
// installed into src/core/session.mjs before any market exists (server-residuals batch; docs/handoff/2026-10-22-server-residuals.md#calendar).
serverCalendar();

export const FINE_MS = 250, COARSE_MS = 2000, FINE_KEEP = 4 * 60 * 30; // 30 minutes of 250 ms columns

const SIDE = { B: 1, S: -1 };

/**
 * Sources whose market-by-price book arrives as periodic whole images ('QI', about one a second) and never as level updates
 * ('Q'): Schwab's NYSE and Nasdaq books. On these an image is the book's ordinary update, not a rebuild (Market.apply 'QI').
 * Every other source (Rithmic, the simulator, adapters) sends an image and then level updates: there each image is a rebuild.
 * Another snapshot source is added here.
 */
export const IMAGE_BOOK_SOURCES = new Set(['schwab']);
/** Levels whose size differs between two sides' maps (tick → size): changed, added or removed. */
function changedLevels(before, after) {
  let n = 0;
  for (const [tick, size] of after) if (before.get(tick) !== size) n++;
  for (const tick of before.keys()) if (!after.has(tick)) n++;
  return n;
}

/**
 * How a market is copied for a checkpoint: closures are left out (wire() re-creates them);
 * finished heat columns are shared, not copied (a column is never changed once its sample is
 * taken); a tape's typed arrays are copied up to its length (at least 64), not its capacity.
 */
const CHECKPOINT_COPY = market => ({
  omit: (owner, key) => (owner === market && (key === 'bookView' || key === 'replayClock' || key === 'replayPosition' || key === 'merging' || key === 'mergeQueue' || key === 'mergeProfile' || key === 'metaTrim' || key === 'heatScratch' || key === 'heatPrevScratch')) || (owner === market && key === 'orderFeed') || (owner === market.mbo && key === 'onEvent'),
  shareItems: (owner, key) => (owner instanceof HeatSeries && key === 'columns') || (owner instanceof Tape && key === 'meta'), // tape.meta entries are replaced, never changed
  binaryLength: (owner, key) => owner instanceof Tape || owner instanceof HistoryRows ? Math.max(owner.length, 64) : undefined,
});
/** Market fields encoded as separate parts (Market.encodeSteps). */
const ENCODE_PARTS = ['tape', 'coarse', 'fine', 'signals', 'mbo'];
/** Merges at or above this size (window rows + tape rows) run in pieces when the caller can wait (mergeHistoryAsync). */
export const MERGE_PIECES_FROM = 50000;

/**
 * The engine's price grid from price-increment rows (INC: [firstPrice, firstOp, lastPrice, lastOp, increment, precision]):
 * { tick, increments }. Tick indices are prices ÷ tick, so tick must divide every band's increment: it is the greatest
 * common divisor of the increments (exact on their decimal places). That is the smallest increment whenever every
 * increment is a multiple of it — always for one increment, so fixed-tick instruments keep exactly the value used before.
 * `increments` (the usable rows) is given only when the bands have more than one increment (a variable-tick instrument):
 * it goes on the instrument as `inst.increments`, where the band-aware tick tables (src/core/reference.mjs tickTable) read
 * it, so tick counts and tick values follow the bands while the engine keeps one exact grid. null when no row is usable.
 */
export function priceGrid(rows) {
  const usable = (rows || []).filter(r => Array.isArray(r) && Number(r[4]) > 0);
  if (!usable.length) return null;
  const incs = [...new Set(usable.map(r => Number(r[4])))], min = Math.min(...incs);
  if (incs.length === 1) return { tick: min, increments: null };
  const places = Math.min(10, Math.max(...incs.map(decimalsFor))), scale = 10 ** places;
  const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
  const g = incs.map(t => Math.round(t * scale)).reduce(gcd);
  return { tick: g === Math.round(min * scale) ? min : g / scale, increments: usable.map(r => [r[0] ?? null, r[1] ?? null, r[2] ?? null, r[3] ?? null, Number(r[4]), r[5] ?? null]) };
}

export class Market {
  constructor(key, options = {}) {
    const { exchange, symbol } = splitKey(key);
    this.key = key;
    this.inst = makeInstrument(exchange, symbol, options.ref || {});
    this.tape = new Tape(1 << 16);
    this.book = new PriceBook();
    this.mbo = new OrderBook();
    this.bbo = { bid: null, bidSize: 0, ask: null, askSize: 0, time: 0 };
    this.stats = { open: null, high: null, low: null, close: null, settle: null, settleDate: '', openInterest: null, exchangeVolume: null, marketMode: '', lastTime: 0, sessionStart: 0, notCurrent: [] };
    /**
     * Provider session values with evidence of which trading session they belong to:
     * field → { value, sessionStart (ms, from the value's own provider timestamp) | null when
     * the provider gave no timestamp }. A value is published in `stats` only while its session
     * is the market's current session; otherwise the field is null and listed in
     * stats.notCurrent. Receiving a value never by itself makes it current.
     */
    this.sessionValues = {};
    this.fine = new HeatSeries(FINE_MS, FINE_KEEP, options.heatHalfWindow || 400);
    this.coarse = new HeatSeries(COARSE_MS, Infinity, options.heatHalfWindow || 400);
    this.flushedTrades = 0; this.flushedFine = 0; this.statsDirty = false; this.bboDirty = false;
    this.historyState = 'none'; // none | loading | merged | failed
    this.subscription = { state: 'none', reason: '' }; // live markets: none | requested | subscribed | refused | waiting (see DeskService.subscribe)
    // Open history windows, one per history request: request id → { index, rows (arrival order) }.
    // A window's index is the tape position where it opened (moved by inserts before it).
    this.historyWindows = new Map();
    this.historyCandidate = null; this.sawHistoryMarker = false; this.historyClosed = new Set();
    this.historyAmbiguous = 0; this.historySideConflicts = 0; this.historyDropped = 0; this.historyLast = null; this.historyFailed = false;
    this.depth = options.depth !== false; this.wantMbo = options.mbo !== false;
    this.mboAvailable = null; this.lastTick = null;
    this.counters = { trades: 0, quotes: 0, dbo: 0, gaps: 0 };
    this.includeConditionTrades = options.includeConditionTrades !== false;
    this.sessionStart = 0; this.pv = 0; // Σ tick × size for the session VWAP
    // Session rollover: when a print belongs to a later trading session, the session
    // figures (VWAP, high/low, volume totals) restart at that print. The tape is kept.
    // Keyed by the instrument's session group (CBOT grains / YM have their own hours; hub2): every other root resolves to the bare exchange.
    this.session = new SessionTracker(sessionKey(this.inst.exchange, this.inst.root));
    this.sessionIndex = 0; this.sessionBase = { volume: 0, buy: 0, sell: 0 }; this.sessionChanged = false;
    this.minuteVolume = new Map(); // level-1 sources: minute start µs → volume
    this.insertSeq = 0; this.insertLog = []; // history inserts into the tape (see mergeHistory)
    // Trade corrections (see correction()): source trade id → tape index, the correction log,
    // corrections waiting for a trade not seen yet, and a counter that changes with every applied one.
    this.tradeIds = new Map(); this.corrections = []; this.pendingCorrections = new Map(); this.correctionSeq = 0; this.duplicateTradeIds = 0;
    // Every trade id assignment in tape order (index, id; indices only grow as trades are appended), so a history insert
    // moves only the ids at or after its first position instead of every id of the day (see mergeSteps).
    this.tradeIdIndex = []; this.tradeIdKeys = [];
    this.correctionSupport = 'not supplied'; // set by the desk per source (what the source is known to send)
    this.sideBasis = 'unknown'; // set by the desk per source: exchange-stated | none | synthetic (DeskService.SIDE_BASIS)
    this.newLate = []; // late prints not yet flushed to clients: [index, source µs]
    this.newMeta = []; // prints whose source fields (tape.meta) are not yet flushed to clients: index
    // Order-flow signals (our implementation; see signals.mjs) and book update rate.
    this.signals = new SignalEngine(options.signals || {});
    this.wire();
    this.bookEvents = 0; this.lastSampleMs = 0; this.lastSampleEvents = 0;
  }
  /** Closures that refer to this market. Re-created (never copied) when a checkpoint is restored. */
  wire() {
    // orderFeed (server/desk/order-feed.mjs): per-order events for subscribed browser windows — set by DeskService, never replay state.
    this.mbo.onEvent = (kind, order, previous, time, id) => { this.signals.orderEvent(kind, id, order, previous, time); this.orderFeed?.event(kind, id, order, previous, time); };
    this.bookView = { peak: id => this.mbo.orders.get(id)?.peak || 0, shown: (side, tick) => (side ? this.book.asks : this.book.bids).get(tick) || 0 };
  }
  /** Exact copy of this market's state ({ value, bytes }); closures are left out. */
  checkpoint() {
    return copyState(this, CHECKPOINT_COPY(this));
  }
  /** A working market from a checkpoint (the checkpoint itself stays unchanged, so it can be used again). */
  static restore(state) { const m = copyState(state, CHECKPOINT_COPY(state)).value; m.wire(); m.upgradeState(); return m; }
  /** This market's state encoded for storage or a worker transfer (encodeState with the checkpoint copy's rules: closures left out, tape capacity not copied). */
  encode() { const steps = this.encodeSteps(); let r; do r = steps.next(); while (!r.done); return r.value; }
  /** encode() in parts (tape, heat series, signals, order book, the rest): a generator that yields between them. */
  encodeSteps() { return encodeSteps(this, CHECKPOINT_COPY(this), ENCODE_PARTS); }
  /** A working market from a state that nothing else holds (decoded from a keyframe, a durable checkpoint or a worker): used as it is, not copied. */
  static adopt(state) { if (!(state instanceof Market)) throw Error('Not a market state'); state.wire(); state.upgradeState(); return state; }
  /**
   * A state saved before October 21 (durable replay checkpoints, format 2): history window rows were arrays and trade ids
   * had no tape-order list. Bring them to the current shapes (same values), so the state behaves as a fresh one would.
   */
  upgradeState() {
    for (const w of this.historyWindows?.values() || []) {
      if (Array.isArray(w.rows) && w.rows.every(r => HistoryRows.plain(r[0], r[1], r[2], r[3], r[4]))) { const h = new HistoryRows(Math.max(64, w.rows.length)); for (const r of w.rows) h.push(r[0], r[1], r[2], r[3], r[4]); w.rows = h; }
    }
    if (!this.tradeIdIndex) { const e = [...this.tradeIds].sort((a, b) => a[1] - b[1]); this.tradeIdIndex = e.map(x => x[1]); this.tradeIdKeys = e.map(x => x[0]); }
    if (!this.tape.meta) this.tape.meta = new Map(); // saved before prints kept their source fields (engine v11)
    if (!this.newMeta) this.newMeta = [];
    this.mbo.upgrade(); // saved before the order book's rebuild bookkeeping was bounded (fix/full-day-replay)
  }
  /** Instrument reference data from this market's source (REF): labelled with that source — sim, rithmic or a replay's recorded source. */
  setReference(ref) {
    const increments = this.inst.increments; // variable-tick bands from INC stay with the instrument (priceGrid)
    this.inst = makeInstrument(this.inst.exchange, this.inst.symbol, { ...ref, source: this.source || 'unknown source' });
    if (increments) this.inst.increments = increments;
  }
  /** Price increments (INC rows): the grid tick, and for a variable-tick instrument its bands (priceGrid). Returns true when the instrument changed. */
  setIncrements(rows, priceDecimals = null) {
    const g = priceGrid(rows); if (!g) return false;
    const same = g.tick === this.inst.tickSize && JSON.stringify(g.increments) === JSON.stringify(this.inst.increments ?? null);
    if (same) return false;
    const { increments: _old, ...inst } = this.inst;
    this.inst = { ...inst, tickSize: g.tick, priceDecimals: priceDecimals ?? decimalsFor(g.tick), ...(g.increments ? { increments: g.increments } : {}) };
    return true;
  }
  tick(price) { return toTick(this.inst, price); }
  /** Replay markets: order-flow signals follow recorded receive time (SignalEngine.replayTime). */
  useReplayTime() { this.signals.useReplayTime(); }
  /** Replay: the recorded receive time of the next line, or a heat-grid time (µs). */
  replayTime(receiveUs) { this.signals.replayTime(receiveUs, this.stats.lastTime); }

  // ---- protocol ------------------------------------------------------------------------------
  /** Apply one bridge message (array). Returns true if it changed client-visible state. */
  apply(m) {
    switch (m[0]) {
      case 'T': case 'TC': return this.trade(m);
      case 'TX': case 'TR': return this.correction(m);
      case 'BB': this.bboLine(m); return true;
      case 'Q': {
        if (m[3] == null) return false;
        this.counters.quotes++; this.bookEvents++;
        // A level update before the book's image (after a subscription, a source stop or a feed gap) belongs to a book the
        // desk does not hold: it is counted and dropped; the image replaces the book (docs/handoff/2026-10-22-server-residuals.md#dom).
        if (this.bookWait) { this.counters.droppedBeforeImage = (this.counters.droppedBeforeImage || 0) + 1; return false; }
        this.quoteLine(m);
        return true;
      }
      case 'QI': {
        if (!this.imageBook()) { if (this.quoteImage(m, true)) this.markImage(1); return true; } // image, then level updates: every image is a rebuild
        // A book that arrives as periodic whole images (IMAGE_BOOK_SOURCES): only the first image after a subscription, a source
        // stop or a feed gap (bookWait), or onto a book that held nothing (not ready, or emptied by the source's "book gone"
        // image), is a restart. Every other image is the book's ordinary update: it counts as book activity — one event per
        // level whose size changed since the previous image, at least one — so the heat columns' speed `e` is not 0 while images
        // keep arriving, and no column is marked `i`. A book that stops sends no image: `e` stays 0 and the stale rule applies.
        const restart = this.bookWait != null || this.book.state !== 'ready' || (!this.book.bids.size && !this.book.asks.size);
        const before = restart ? null : [new Map(this.book.bids), new Map(this.book.asks)];
        if (!this.quoteImage(m, true)) return true;
        if (restart) { this.markImage(1); this.bookEvents++; }
        else this.bookEvents += Math.max(1, changedLevels(before[0], this.book.bids) + changedLevels(before[1], this.book.asks));
        return true;
      }
      case 'QE': return false;
      case 'D': {
        this.counters.dbo++; if (m[10] !== 'I') this.bookEvents++;
        this.orderLine(m);
        return true;
      }
      case 'DE': this.orderEnd(m); this.markImage(2); this.orderFeed?.rebuilt(this, this.stats.lastTime || 0); return true;
      case 'HI': return this.sessionValue('high', m[2] == null ? null : this.tick(m[2]), m[3]);
      case 'LO': return this.sessionValue('low', m[2] == null ? null : this.tick(m[2]), m[3]);
      case 'OP': return this.sessionValue('open', m[2] == null ? null : this.tick(m[2]), m[3]);
      case 'CL': return this.sessionValue('close', m[2] == null ? null : this.tick(m[2]), m[3]);
      case 'SP': this.stats.settle = m[2] == null ? null : this.tick(m[2]); this.stats.settleDate = m[4] || ''; this.statsDirty = true; return true;
      case 'OI': if (m[2] >= 0) { this.stats.openInterest = m[2]; this.statsDirty = true; } return true;
      case 'TV': return m[2] >= 0 ? this.sessionValue('exchangeVolume', m[2], m[3]) : false;
      case 'MM': this.stats.marketMode = m[2]; this.statsDirty = true; return true;
      case 'LP': { // level-1 last price (no size/aggressor): price-only print flagged 4
        if (m[2] == null) return false;
        const tick = this.tick(m[2]), last = this.tape.length ? this.tape.time[this.tape.length - 1] : 0;
        if (tick === this.lastTick && m[3] - last < 1e6) return false; // unchanged price within a second
        this.rollSession(Math.max(m[3], last));
        this.tape.push(Math.max(m[3], last), tick, 0, 0, 4);
        this.lastTick = tick; this.stats.lastTime = m[3]; this.counters.trades++;
        if (this.sessionHigh == null || tick > this.sessionHigh) this.sessionHigh = tick;
        if (this.sessionLow == null || tick < this.sessionLow) this.sessionLow = tick;
        return true;
      }
      case 'MB': { // one-minute bar from a level-1 source: volume only (prices come from LP / quotes)
        const volume = m[7] || 0;
        // Sent to the browser too (flush `minutes`, snapshot `minuteVolume`): the chart's Volume pane draws bar totals from them
        // where the tape has no trade sizes (2026-11-16). A repeat of a value already held is not sent again.
        if (this.minuteVolume.get(m[2]) !== volume) (this.newMinutes ||= []).push([m[2], volume]);
        this.minuteVolume.set(m[2], volume);
        this.publishStats(); return true;
      }
      case 'GAP': { // the source shed lines: both books are wrong until their new images (the desk asks for them: DeskService.recover)
        this.counters.gaps++;
        this.awaitBookImage('feed gap', this.stats.lastTime || null);
        if (this.wantMbo && this.mbo.state !== 'empty') this.mbo.beginRebuild(); // the order book's rebuild image (op I) is applied from here; live updates win (OrderBook)
        return true;
      }
    }
    return false;
  }
  // ---- the books' own rules (apply() and the replay warm-up, book-warmup.mjs, share them) ------------------------------------
  /** BB: best bid / offer (price null = that side empty). */
  bboLine(m) {
    const price = m[3]; if (price == null) { if (m[2] === 'B') this.bbo.bid = null; else this.bbo.ask = null; this.bboDirty = true; return; }
    if (m[2] === 'B') { this.bbo.bid = this.tick(price); this.bbo.bidSize = m[4]; } else { this.bbo.ask = this.tick(price); this.bbo.askSize = m[4]; }
    this.bbo.time = m[7]; this.bboDirty = true;
  }
  /** Q (price present, the book not waiting for its image): set one market-by-price level. */
  quoteLine(m) {
    this.book.set(m[2] === 'A' ? 1 : 0, this.tick(m[3]), m[4], m[5]);
    if (this.book.state === 'empty') this.book.state = 'ready';
  }
  /**
   * QI: a market-by-price image replaces the book when it has rows or rp 0 (else it is not an image: the book is kept). Returns
   * true when applied. notice: a book that waited for this image (bookWait) keeps the rebuild's figures (bookRebuilt).
   */
  quoteImage(m, notice) {
    const bids = (m[4] || []).filter(r => r[0] != null).map(r => [this.tick(r[0]), r[1], r[2]]);
    const asks = (m[5] || []).filter(r => r[0] != null).map(r => [this.tick(r[0]), r[1], r[2]]);
    if (!(m[2] === 0 || bids.length || asks.length)) return false;
    this.book.image(bids, asks, m[3]);
    // The exact end of a rebuild: the image (its own source time); the book is 'ready' in the same flush that carries its levels.
    if (this.bookWait) { if (notice) this.bookRebuilt = { reason: this.bookWait.reason, fromUs: this.bookWait.atUs, toUs: m[3] || null, dropped: this.counters.droppedBeforeImage || 0 }; this.bookWait = null; }
    return true;
  }
  /** D: one market-by-order message. */
  orderLine(m) {
    // A market-by-order image (op I) starts a rebuild also when the book is ready: the source sends one after every
    // (re)subscription — a desk restart, a second subscribe window — not only after a feed gap, and the book it replaces is
    // stale (acceptance FL-SIG-ICEBERG, October 22: the 2026-10-12 recording restarted at 16:12 without a GAP; the image was
    // ignored, orders resting since 06:01 stayed, and the image's orders were unknown until their next change).
    if (this.mbo.state === 'empty' || (m[2] === 'I' && this.mbo.state === 'ready')) this.mbo.beginRebuild();
    const tick = m[4] == null ? 0 : this.tick(m[4]);
    this.mbo.apply(m[2], m[6], m[3] === 'A' ? 1 : 0, tick, m[5], m[7] || '', m[9]);
  }
  /** DE: the market-by-order rebuild ends (rp ≠ 0: error). */
  orderEnd(m) { this.mbo.endRebuild(); if (m[2] !== 0) this.mbo.state = 'error'; }
  /**
   * One recorded line of a replay's book warm-up (book-warmup.mjs, docs/LIVE_PROTOCOL.md#replay-book-warmup): only the books
   * change — the market-by-price book and BBO (mbp: the line is at or after the price book's image) and the market-by-order book
   * (mbo: at or after the order book's image). No counter, image mark, rebuild notice, order event or signal (the caller
   * detaches the order book's listener).
   */
  warmBookLine(m, mbp, mbo) {
    switch (m[0]) {
      case 'QI': if (mbp) this.quoteImage(m, false); return;
      case 'Q': if (mbp && m[3] != null && !this.bookWait) this.quoteLine(m); return;
      case 'BB': if (mbp) this.bboLine(m); return;
      case 'D': if (mbo) this.orderLine(m); return;
      case 'DE': if (mbo) this.orderEnd(m); return;
      case 'GAP':
        if (mbp) this.awaitBookImage('feed gap', null);
        if (mbo && this.wantMbo && this.mbo.state !== 'empty') this.mbo.beginRebuild();
        return;
    }
  }
  /**
   * The market-by-price book waits for its next image (QI): level updates (Q) are dropped and counted until it arrives, and
   * a book that was ready shows 'rebuilding'. Called for a feed gap (GAP: live and replay alike, so a replay drops what live
   * dropped) and, live only, for a subscription and a source stop/reconnect (DeskService).
   */
  awaitBookImage(reason, atUs = null) {
    if (!this.depth) return;
    this.bookWait = { reason, atUs };
    if (this.book.state === 'ready') this.book.state = 'rebuilding';
  }
  /**
   * A book image was applied (1: market-by-price image QI; 2: market-by-order rebuild ended, DE): the next heat columns (fine
   * and coarse each) carry `i` (bitmask), so studies restart their book trackers there (DEFINITIONS C7 "new MBP image / MBO
   * rebuild"; hub2 item 3). The flags are market state (kept in checkpoints), so a replay marks the same columns however reached.
   */
  markImage(bit) { this.imageFine = (this.imageFine || 0) | bit; this.imageCoarse = (this.imageCoarse || 0) | bit; }
  /**
   * Whether this market's price book arrives as periodic whole images with no level updates between them (IMAGE_BOOK_SOURCES).
   * Read from `source`, which every path sets before the first line — a live subscription, a replay (its recorded source), a
   * replay worker — and which a saved state carries, so live and replay decide alike.
   */
  imageBook() { return IMAGE_BOOK_SOURCES.has(this.source); }
  /** Store a provider session value with the session its own timestamp places it in. */
  sessionValue(field, value, timeUs) {
    const ms = timeUs > 0 ? timeUs / 1000 : null;
    this.sessionValues[field] = { value, sessionStart: ms == null ? null : sessionOpenAt(sessionKey(this.inst.exchange, this.inst.root), ms) };
    this.publishStats(); return true;
  }
  /** The market's current session start (ms): from prints when seen, else the subscription's session. */
  currentSessionMs() { return this.session.start ?? (this.sessionStart ? this.sessionStart / 1000 : null); }
  /** Rebuild the published session fields from evidence (called on every value and at rollover). */
  publishStats() {
    const current = this.currentSessionMs(), notCurrent = [];
    for (const field of ['open', 'high', 'low', 'close', 'exchangeVolume']) {
      const v = this.sessionValues[field];
      if (!v) { this.stats[field] = null; continue; }
      const isCurrent = v.sessionStart != null && current != null && v.sessionStart === current;
      this.stats[field] = isCurrent ? v.value : null;
      if (!isCurrent && v.value != null) notCurrent.push(field);
    }
    // Level-1 minute volumes (Schwab) count only minutes inside the current session, and only
    // when no current exchange day volume exists.
    if (this.stats.exchangeVolume == null && this.minuteVolume.size && current != null) {
      let total = 0, any = false; for (const [minuteUs, v] of this.minuteVolume) if (minuteUs / 1000 >= current) { total += v; any = true; }
      if (any) { this.stats.exchangeVolume = total; this.stats.exchangeVolumeSource = 'minute bars'; } else this.stats.exchangeVolumeSource = null;
    } else this.stats.exchangeVolumeSource = this.stats.exchangeVolume == null ? null : 'exchange';
    this.stats.sessionStart = current ?? 0; this.stats.notCurrent = notCurrent;
    this.statsDirty = true;
  }
  /** Called with each live print's time (µs) before it is appended. */
  rollSession(timeUs) {
    const established = this.session.start !== null;
    if (!this.session.update(timeUs / 1000)) {
      if (established) return;
      // First print: it establishes the current session (replacing a subscription or replay
      // seed such as replay.firstUs). Re-evaluate provider values received before it, so a
      // same-session open/high/low/volume is published rather than left as not current.
      const start = this.session.start * 1000;
      if (start !== this.sessionStart) { this.sessionStart = start; this.sessionChanged = true; if (this.tape.length) this.recomputeSession(); }
      this.publishStats(); return;
    }
    const t = this.tape;
    this.sessionStart = this.session.start * 1000; this.sessionIndex = t.length;
    this.sessionBase = { volume: t.volume, buy: t.buyVolume, sell: t.sellVolume };
    this.pv = 0; this.sessionHigh = null; this.sessionLow = null; this.sessionChanged = true;
    this.publishStats(); // provider values from the previous session stop being current
  }
  trade(m) {
    const cb = m[2];
    if (cb === 'I') { // image of the last trade: price reference only
      if (m[4] != null) this.lastTick = this.tick(m[4]);
      return false;
    }
    if (m[4] == null || !(m[5] > 0)) return false;
    const condition = m[0] === 'TC' || (m[9] || '') !== '';
    if (condition && !this.includeConditionTrades) return false;
    const time = m[3] > 0 ? m[3] : m[10];
    const tick = this.tick(m[4]), side = SIDE[m[6]] || 0;
    if (cb === 'H') { // a history row joins its own request's window (field 13); rows of no open request are dropped
      let window = this.historyWindowFor(m[13]);
      if (!window && !this.sawHistoryMarker && !this.historyClosed.has(m[13] ?? null)) { // a recording without HTO: inferred window (historyPoint)
        this.openHistoryWindow(this.historyCandidate ?? this.tape.length, m[13] ?? null); window = this.historyWindowFor(m[13]);
      }
      if (window) {
        const historyId = m[14] == null || m[14] === '' ? '' : String(m[14]);
        // The tape holds this print already (live, or an earlier back-fill): the same id is the same print, whatever its corrected values.
        // The row is not added, and the print it names is claimed: the merge does not count that print as held against the window's other
        // rows (a sibling at the same time, price and side would otherwise never be inserted). Ids match only when the held print and the
        // row fall in the same exchange-calendar session (a provider may reuse ids across days): a print
        // of another session with the same id does not claim, and the row is a new print.
        const held = historyId && time > 0 ? this.tradeIds.get(historyId) : undefined;
        if (held != null) { // the session by the exchange calendar (not the market's seed: a replay market is seeded at its first recorded line)
          const sk = sessionKey(this.inst.exchange, this.inst.root || this.inst.symbol), heldUs = this.tape.lateSource.get(held) ?? this.tape.time[held];
          if (sessionOpenAt(sk, heldUs / 1000) === sessionOpenAt(sk, time / 1000)) { this.historyKnownIds = (this.historyKnownIds || 0) + 1; (window.claimed ||= new Set()).add(historyId); return false; }
        }
        const flags = 1 | (condition ? 2 : 0), r = window.rows, at = r.length;
        if (r instanceof HistoryRows && HistoryRows.plain(time, tick, m[5], side, flags)) r.push(time, tick, m[5], side, flags);
        else { if (r instanceof HistoryRows) window.rows = r.toArray(); window.rows.push([time, tick, m[5], side, flags]); } // anything else: the earlier rows (merged by the earlier code)
        // The source's trade id of a history row (the Rithmic bridge sends none) is kept by its row index and registered
        // at the row's tape index when the merge inserts it, so a later correction or cancel of a back-filled print is applied.
        if (historyId) (window.ids ||= new Map()).set(at, historyId);
      } else this.historyDropped++;
      return false;
    }
    // Exchange timestamps can tie or (rarely) arrive slightly out of order; keep the
    // tape non-decreasing by clamping to the previous time (order of arrival preserved).
    const last = this.tape.length ? this.tape.time[this.tape.length - 1] : 0, late = time < last;
    this.rollSession(Math.max(time, last));
    const index = this.tape.push(Math.max(time, last), tick, m[5], side, (condition ? FLAG.CONDITION : 0) | (late ? FLAG.LATE : 0));
    if (late) { this.tape.lateSource.set(index, time); this.newLate.push([index, time]); } // placed at the previous print's time; its own source time is kept
    // The print's own source fields, sent to the browser (aggressor/passive order ids, receive time, condition text; T fields 7–10).
    if (this.setPrintMeta(index, m[7] == null ? '' : String(m[7]), m[8] == null ? '' : String(m[8]), m[10], m[9] == null ? '' : String(m[9]))) this.newMeta.push(index);
    const tradeId = m[14] == null || m[14] === '' ? '' : String(m[14]);
    if (tradeId) {
      if (this.tradeIds.has(tradeId)) this.duplicateTradeIds++; // the newest trade with an id is the one a correction names
      this.tradeIds.set(tradeId, index); this.tradeIdIndex.push(index); this.tradeIdKeys.push(tradeId);
    }
    if (this.orderFeed) { if (m[8] != null && m[8] !== '') this.orderFeed.fill(String(m[8]), m[5], Math.max(time, last)); this.orderFeed.advance(Math.max(time, last)); }
    if (!condition) this.signals.trade(Math.max(time, last), tick, m[5], side, m[7] || '', m[8] || '', this.bookView, { high: this.sessionHigh, low: this.sessionLow }, tradeId);
    this.lastTick = tick; this.stats.lastTime = time; this.counters.trades++; this.pv += tick * m[5];
    if (this.sessionHigh == null || tick > this.sessionHigh) this.sessionHigh = tick;
    if (this.sessionLow == null || tick < this.sessionLow) this.sessionLow = tick;
    if (tradeId && this.pendingCorrections.has(tradeId)) { // corrections that arrived before this trade
      const seqs = this.pendingCorrections.get(tradeId); this.pendingCorrections.delete(tradeId);
      for (const seq of seqs) this.applyCorrection(this.corrections[seq - 1], index, true);
    }
    return true;
  }
  /**
   * tape.setMeta (the newest TAPE_META_KEEP prints' source fields), with its oldest-first trim done through one Map iterator
   * kept across calls. A fresh keys().next() for every trim rescans the deleted entries at the front of the Map's table:
   * 100 s of a 31 M-line twelve-instrument seek (perf/replay-seek-budgets). The same entries are dropped in the same order:
   * everything before the kept iterator's position was returned by it and deleted; new and re-set entries come after it.
   * The iterator is not state (left out of checkpoints, made again for a restored market or a replaced Map).
   */
  setPrintMeta(i, aggressorId, passiveId, receiveUs, condition) {
    if (!this.tape.setMeta(i, aggressorId, passiveId, receiveUs, condition, Infinity)) return false;
    const meta = this.tape.meta;
    if (meta.size > TAPE_META_KEEP) {
      if (this.metaTrim?.map !== meta) this.metaTrim = { map: meta, keys: meta.keys() };
      while (meta.size > TAPE_META_KEEP) meta.delete(this.metaTrim.keys.next().value);
    }
    return true;
  }
  /**
   * A trade cancel (bust) or correction — the desk's own source-independent contract
   * (docs/LIVE_PROTOCOL.md, "Trade corrections"):
   *   ['TX', key, cb, sourceTime, tradeId, reason, receiveTime]
   *   ['TR', key, cb, sourceTime, tradeId, price, size, aggressorSide, reason, receiveTime]
   * The trade is named by the source's trade id (T/TC field 14). The original observation is kept
   * (tape.originals and this log); totals, bars and studies use the corrected values from the moment
   * the correction is applied — in replay, when its receive time is reached, never earlier.
   * A correction for an id not seen yet waits for that trade (status 'unmatched' until then). A
   * correction without a price or a positive whole size cannot be applied: the trade is marked
   * UNCERTAIN (its values may be wrong) and the correction is logged 'incomplete'. An empty
   * aggressor side means unknown, not unchanged.
   */
  correction(m) {
    const cancel = m[0] === 'TX', tradeId = m[4] == null ? '' : String(m[4]);
    const entry = { seq: this.corrections.length + 1, kind: cancel ? 'cancel' : 'correct', tradeId, time: m[3] ?? null, receiveUs: (cancel ? m[6] : m[9]) ?? null, reason: String((cancel ? m[5] : m[8]) || ''), index: -1, status: '' };
    if (!cancel) Object.assign(entry, { price: m[5] ?? null, size: m[6] ?? null, side: m[7] || '' });
    this.corrections.push(entry);
    if (!tradeId) { entry.status = 'no-trade-id'; this.correctionSeq++; return true; }
    const index = this.tradeIds.get(tradeId);
    if (index == null) { entry.status = 'unmatched'; this.pendingCorrections.set(tradeId, [...(this.pendingCorrections.get(tradeId) || []), entry.seq]); this.correctionSeq++; return true; }
    this.applyCorrection(entry, index, false);
    return true;
  }
  applyCorrection(entry, index, late) {
    const t = this.tape, f = t.flags[index]; entry.index = index;
    if (entry.kind === 'cancel') {
      if (f & FLAG.CANCELLED) entry.status = 'duplicate';
      else { t.amend(index, t.tick[index], 0, t.side[index], FLAG.CANCELLED, FLAG.UNCERTAIN); entry.status = late ? 'applied-late' : 'applied'; }
    } else {
      const size = entry.size;
      if (entry.price == null || !(Number.isInteger(size) && size > 0)) { t.amend(index, t.tick[index], t.size[index], t.side[index], FLAG.UNCERTAIN); entry.status = 'incomplete'; }
      else {
        const tick = this.tick(entry.price), side = SIDE[entry.side] || 0;
        if ((f & FLAG.CORRECTED) && !(f & (FLAG.CANCELLED | FLAG.UNCERTAIN)) && t.tick[index] === tick && t.size[index] === size && t.side[index] === side) entry.status = 'duplicate';
        else { t.amend(index, tick, size, side, FLAG.CORRECTED, FLAG.CANCELLED | FLAG.UNCERTAIN); entry.status = late ? 'applied-late' : 'applied'; }
      }
    }
    this.correctionSeq++;
    if (entry.status !== 'duplicate') this.recomputeSession();
    // Order-flow signals built from this print are revised or withdrawn (rules v3; signals.mjs correct()). An incomplete
    // correction (values unknown) leaves them as they are; the print is UNCERTAIN.
    if (entry.status === 'applied' || entry.status === 'applied-late') {
      const revised = entry.kind === 'cancel' ? this.signals.correct(entry.tradeId, true, 0, 0, 0, entry.time || 0)
        : this.signals.correct(entry.tradeId, false, t.tick[index], t.size[index], t.side[index], entry.time || 0);
      if (revised.length) entry.signals = revised.map(x => x.id);
    }
  }
  /** Correction counts and the latest log entries, for clients. */
  correctionSummary() {
    const by = {}; for (const e of this.corrections) by[e.status] = (by[e.status] || 0) + 1;
    return { support: this.correctionSupport, total: this.corrections.length, byStatus: by, pending: this.pendingCorrections.size, duplicateTradeIds: this.duplicateTradeIds, seq: this.correctionSeq, log: this.corrections.slice(-100) };
  }
  /**
   * Open a history window for request `request` at tape position `at` (live: the tape's end when the
   * request is sent; recorded as HTO). Each request has its own window, so a recovery (GAP) while the
   * initial back-fill is still loading neither discards the rows already received nor lets one
   * request's end (HTE) complete another's window.
   */
  openHistoryWindow(at = this.tape.length, request = null) {
    const key = request ?? null;
    this.historyWindows.set(key, { index: at, rows: new HistoryRows(), request: key });
    this.historyClosed.delete(key);
    this.historyState = 'loading'; this.historyCandidate = null;
  }
  /**
   * The open window of request `request`: its own; else one opened without an id (takes any request);
   * for id 0/absent (tests, old lines) the newest open window; else none.
   */
  historyWindowFor(request) {
    const w = this.historyWindows.get(request ?? null) ?? this.historyWindows.get(null);
    if (w) return w;
    if (request == null || request === 0) { let last = null; for (const x of this.historyWindows.values()) last = x; return last; }
    return null;
  }
  /** Replay of a recorded HTO line: open that request's window, and stop inferring windows for this market. */
  historyMarker(request) { this.sawHistoryMarker = true; this.openHistoryWindow(this.tape.length, request ?? null); }
  /**
   * Replay of a recording made before HTO lines existed: a fresh subscription (INC) or a data-loss
   * recovery (GAP) is where live opened a window. Remember the place; a window opens there when that
   * request's history rows arrive (trade, callback H). A subscription whose history never comes leaves no
   * window open, and windows already loading are not disturbed. Request ids restart with a new bridge
   * process, so a new point forgets which ids were finished.
   */
  historyPoint() { if (this.sawHistoryMarker) return; this.historyCandidate = this.tape.length; this.historyClosed.clear(); }
  /** A history request that will not finish (timeout or send failure; recorded as HTF): merge what arrived, as failed. */
  abandonHistory(request) { if (this.historyWindowFor(request)) this.mergeHistory(request, 'abandoned'); }
  /**
   * History request `request` finished (rp = its result code): insert what the tape is missing from
   * that request's rows only (planHistory). The provider sends history newest first, ties included,
   * so rows arriving in descending time order are reversed (exchange order) before merging — see
   * docs/LIVE_PROTOCOL.md. Other open windows keep their own rows and move with the inserts.
   * Returns rows inserted. All at once; mergeHistoryAsync gives the same result in pieces.
   */
  mergeHistory(request = null, rp = 0) {
    const steps = this.mergeSteps(request, rp);
    let r; do r = steps.next(); while (!r.done);
    return r.value;
  }
  /** Size of the merge `request` would run (window rows + tape rows); 0 when it has no window. */
  mergeSize(request = null) { const w = this.historyWindowFor(request); return w ? w.rows.length + this.tape.length : 0; }
  /**
   * mergeHistory in pieces of about `budgetMs`, with an event-loop turn between them (fairTurn; October 21 startup stall). The
   * market is not changed until the last piece, which applies the whole result at once; the caller must hold back
   * everything else that changes this market meanwhile (DeskService queues its lines; a replay waits). `mergeProfile`,
   * when set, receives each merge's timing: { rows, inserted, totalMs, pieces, longestMs, steps: step → longest piece }.
   */
  async mergeHistoryAsync(request = null, rp = 0, { budgetMs = 40, turn = fairTurn } = {}) {
    const steps = this.mergeSteps(request, rp), longest = {}, began = performance.now(), rows = this.historyWindowFor(request)?.rows.length ?? 0;
    let pieces = 0, longestMs = 0;
    while (true) {
      const start = performance.now(), labels = new Set(); let r;
      do { r = steps.next(); if (!r.done) labels.add(r.value); } while (!r.done && r.value !== 'commit' && performance.now() - start < budgetMs);
      const ms = performance.now() - start; pieces++; longestMs = Math.max(longestMs, ms);
      if (r.done) labels.add('commit');
      for (const label of labels) longest[label] = Math.max(longest[label] || 0, ms);
      if (r.done) { this.mergeProfile?.({ rows, inserted: r.value, totalMs: performance.now() - began, pieces, longestMs, steps: longest }); return r.value; }
      await turn();
    }
  }
  /**
   * The merge as a generator: every piece of work yields its step name, and nothing in the market changes until the last
   * piece (after the 'commit' yield), which applies the result in one step — so between pieces every reader sees the
   * market as it was. Window rows kept as HistoryRows take the planner of history-merge.mjs (identical results to
   * planHistory, without per-row objects); rows kept as arrays (a non-plain row arrived) take the earlier code at once.
   */
  *mergeSteps(request = null, rp = 0) {
    const window = this.historyWindowFor(request);
    if (!window) return 0; // an end for a request with no window (finished, abandoned or never opened)
    if (!(window.rows instanceof HistoryRows)) return this.mergeRowsArray(window, request, rp);
    const tape = this.tape, rows = window.rows;
    const seen = [tape.length, tape.time, tape.originals.size, tape.lateSource.size, this.corrections.length, this.tradeIds.size, rows.length];
    const order = yield* historyOrder(rows, this.source === 'rithmic');
    const index = Math.min(window.index, tape.length);
    const plan = yield* planHistorySteps(rows, order, tape, index, this.claimedIndexes(window));
    const built = plan.count ? yield* buildInserted(tape, rows, plan.kept, plan.positions) : null;
    const session = built ? yield* sessionFigures(built.fields, this.sessionStart) : null;
    yield 'commit';
    // Nothing may have changed the market while the pieces ran; if something did (a caller that did not hold its lines
    // back), plan again from the market as it is now rather than apply a stale plan.
    const now = [tape.length, tape.time, tape.originals.size, tape.lateSource.size, this.corrections.length, this.tradeIds.size, rows.length];
    if (this.historyWindowFor(request) !== window || now.some((x, i) => x !== seen[i])) return yield* this.mergeSteps(request, rp);
    // ---- the one step that changes the market ----
    const key = window.request;
    this.historyWindows.delete(key); this.historyClosed.add(request ?? null); this.historyClosed.add(key);
    const count = plan.count;
    this.historyAmbiguous += plan.ambiguous; this.historySideConflicts += plan.sideConflicts;
    this.historyLast = { request: key, rows: rows.length, inserted: count, ambiguous: plan.ambiguous, sideConflicts: plan.sideConflicts, result: rp === 0 || rp === 7 ? 'ok' : String(rp) };
    if (count) { // row positions move: trade ids, logged corrections and other windows follow their rows
      const { shift, blocks, fields } = built;
      Object.assign(tape, fields);
      // Trade ids: only those at or after the first insert position move (the rest keep their index).
      const ids = this.tradeIdIndex, keys = this.tradeIdKeys;
      let j = 0; { let lo = 0, hi = ids.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (ids[mid] < plan.positions[0]) lo = mid + 1; else hi = mid; } j = lo; }
      for (; j < ids.length; j++) { const i = ids[j], moved = shift(i); if (this.tradeIds.get(keys[j]) === i) this.tradeIds.set(keys[j], moved); ids[j] = moved; }
      for (const e of this.corrections) if (e.index >= 0) e.index = shift(e.index);
      this.newLate = this.newLate.map(([i, t]) => [shift(i), t]); this.newMeta = this.newMeta.map(shift);
      for (const w of this.historyWindows.values()) w.index = shift(w.index);
      if (this.historyCandidate != null) this.historyCandidate = shift(this.historyCandidate);
      // Consumers that keep tape positions (alert cursors) apply the blocks in order (the log keeps the last 64).
      const skip = Math.max(0, blocks.length - 64); this.insertSeq += skip;
      for (let b = skip; b < blocks.length; b++) { this.insertLog.push({ seq: ++this.insertSeq, index: blocks[b].index, count: blocks[b].count }); if (this.insertLog.length > 64) this.insertLog.shift(); }
      this.sessionIndex = session.sessionIndex; this.sessionBase = session.sessionBase;
      this.pv = session.pv; this.sessionHigh = session.sessionHigh; this.sessionLow = session.sessionLow;
      // The q-th inserted row (kept[q], a physical row index) lands at positions[q] + q: register its trade id there — after the
      // session figures above, since a correction applied late recomputes them from the tape as it now is.
      if (window.ids?.size) { const list = []; for (let q = 0; q < plan.kept.length; q++) { const id = window.ids.get(plan.kept[q]); if (id) list.push([id, plan.positions[q] + q]); } this.registerHistoryIds(list); }
    }
    this.flushedTrades = tape.length; // indices shifted: every watcher is re-snapshotted
    if (rp !== 0 && rp !== 7) this.historyFailed = true; // 7: no data in the range (not a failure)
    this.historyState = this.historyWindows.size ? 'loading' : this.historyFailed ? 'failed' : 'merged';
    if (!this.historyWindows.size) this.historyFailed = false;
    return count;
  }
  /**
   * Trade ids of back-filled rows at their tape indexes (after a merge): the newest row with an id is the one a correction
   * names (as live), the tape-order list is rebuilt, and corrections that arrived before the back-fill (pendingCorrections)
   * are applied late — the same outcome as a live print followed by its correction.
   */
  registerHistoryIds(list) {
    if (!list.length) return;
    if (list.length > 1) { const newest = new Map(); for (const [id, index] of list) newest.set(id, index); if (newest.size < list.length) list = list.filter(([id, index]) => newest.get(id) === index); } // one entry per id: the newest row of a window with the same id twice
    const stale = new Set(); // older entries of ids registered again (a stale entry could otherwise be shifted twice by a later merge)
    for (const [id, index] of list) { if (this.tradeIds.has(id)) { this.duplicateTradeIds++; stale.add(id); } this.tradeIds.set(id, index); }
    // The new indexes arrive ascending (positions[q] + q): one linear merge into the tape-order list, no sort of every id of the day.
    let oldI = this.tradeIdIndex, oldK = this.tradeIdKeys;
    if (stale.size) { const I = [], K = []; for (let j = 0; j < oldI.length; j++) if (!stale.has(oldK[j])) { I.push(oldI[j]); K.push(oldK[j]); } oldI = I; oldK = K; }
    const idx = new Array(oldI.length + list.length), keys = new Array(oldI.length + list.length);
    for (let a = 0, b = 0, w = 0; w < idx.length; w++) { if (b >= list.length || (a < oldI.length && oldI[a] <= list[b][1])) { idx[w] = oldI[a]; keys[w] = oldK[a]; a++; } else { idx[w] = list[b][1]; keys[w] = list[b][0]; b++; } }
    this.tradeIdIndex = idx; this.tradeIdKeys = keys;
    for (const [id] of list) {
      const seqs = this.pendingCorrections.get(id); if (!seqs) continue;
      this.pendingCorrections.delete(id);
      for (const seq of seqs) this.applyCorrection(this.corrections[seq - 1], this.tradeIds.get(id), true);
    }
  }
  /** The tape indexes of the prints a window's dropped rows named (claimed by id; resolved now, after any shift), or null: the planner does not count them as held. */
  claimedIndexes(window) {
    if (!window.claimed?.size) return null;
    const out = new Set(); for (const id of window.claimed) { const i = this.tradeIds.get(id); if (i != null) out.add(i); }
    return out.size ? out : null;
  }
  /** The merge of a window whose rows are arrays (see trade): the earlier code, unchanged apart from moving trade ids through their tape-order list. */
  mergeRowsArray(window, request, rp) {
    const key = window.request;
    this.historyWindows.delete(key); this.historyClosed.add(request ?? null); this.historyClosed.add(key);
    let rows = window.rows, down = 0, up = 0;
    const idOf = window.ids?.size ? new Map([...window.ids].map(([i, id]) => [rows[i], id])) : null; // row object → trade id (row identity survives the reorderings below)
    for (let i = 1; i < rows.length; i++) { if (rows[i][0] < rows[i - 1][0]) down++; else if (rows[i][0] > rows[i - 1][0]) up++; }
    if (down > up || (down === up && this.source === 'rithmic')) rows = rows.slice().reverse(); // one time only: no direction to see; Rithmic's is newest first
    // Stable sort by time: rows already in time order (the usual case after the reversal) are left as they are.
    let ordered = rows.length === 0 || rows[0][0] === rows[0][0];
    for (let i = 1; ordered && i < rows.length; i++) if (!(rows[i][0] >= rows[i - 1][0])) ordered = false;
    if (!ordered) rows = rows.map((r, i) => [r, i]).sort((a, b) => a[0][0] - b[0][0] || a[1] - b[1]).map(x => x[0]);
    const index = Math.min(window.index, this.tape.length);
    const plan = planHistory(rows, this.tape, index, this.claimedIndexes(window));
    const { count, blocks, shift } = this.tape.insertMany(plan.inserts);
    this.historyAmbiguous += plan.ambiguous; this.historySideConflicts += plan.sideConflicts;
    this.historyLast = { request: key, rows: rows.length, inserted: count, ambiguous: plan.ambiguous, sideConflicts: plan.sideConflicts, result: rp === 0 || rp === 7 ? 'ok' : String(rp) };
    if (count) { // row positions move: trade ids, logged corrections and other windows follow their rows
      for (const [id, i] of this.tradeIds) this.tradeIds.set(id, shift(i));
      for (let j = 0; j < this.tradeIdIndex.length; j++) this.tradeIdIndex[j] = shift(this.tradeIdIndex[j]);
      for (const e of this.corrections) if (e.index >= 0) e.index = shift(e.index);
      this.newLate = this.newLate.map(([i, t]) => [shift(i), t]); this.newMeta = this.newMeta.map(shift);
      for (const w of this.historyWindows.values()) w.index = shift(w.index);
      if (this.historyCandidate != null) this.historyCandidate = shift(this.historyCandidate);
      if (idOf) { const list = []; plan.inserts.forEach(([position, row], q) => { const id = idOf.get(row); if (id) list.push([id, position + q]); }); this.registerHistoryIds(list); }
      // Consumers that keep tape positions (alert cursors) apply the blocks in order.
      for (const b of blocks) { this.insertLog.push({ seq: ++this.insertSeq, index: b.index, count: b.count }); if (this.insertLog.length > 64) this.insertLog.shift(); }
      this.recomputeSession();
    }
    this.flushedTrades = this.tape.length; // indices shifted: every watcher is re-snapshotted
    if (rp !== 0 && rp !== 7) this.historyFailed = true; // 7: no data in the range (not a failure)
    this.historyState = this.historyWindows.size ? 'loading' : this.historyFailed ? 'failed' : 'merged';
    if (!this.historyWindows.size) this.historyFailed = false;
    return count;
  }
  /** Rebuild the session figures from the tape (after history is inserted, which shifts indices). */
  recomputeSession() {
    const t = this.tape, from = this.sessionStart ? t.lowerBound(this.sessionStart) : 0;
    let volume = 0, buy = 0, sell = 0;
    for (let i = 0; i < from; i++) { volume += t.size[i]; if (t.side[i] > 0) buy += t.size[i]; else if (t.side[i] < 0) sell += t.size[i]; }
    this.sessionIndex = from; this.sessionBase = { volume, buy, sell };
    this.pv = 0; this.sessionHigh = null; this.sessionLow = null;
    for (let i = from; i < t.length; i++) {
      if (t.flags[i] & FLAG.CANCELLED) continue; // a cancelled trade sets no price and adds no volume
      const tick = t.tick[i]; this.pv += tick * t.size[i];
      if (this.sessionHigh == null || tick > this.sessionHigh) this.sessionHigh = tick;
      if (this.sessionLow == null || tick < this.sessionLow) this.sessionLow = tick;
    }
  }
  // ---- heatmap ------------------------------------------------------------------------------
  /** Current levels as [tick, bid, ask]: MBP inside its covered range (includes implied), MBO beyond. */
  *levels() {
    const mbpBid = this.book.bids, mbpAsk = this.book.asks;
    let lowBid = Infinity, highAsk = -Infinity;
    for (const t of mbpBid.keys()) if (t < lowBid) lowBid = t;
    for (const t of mbpAsk.keys()) if (t > highAsk) highAsk = t;
    const useMbo = this.mbo.state === 'ready';
    const ticks = new Set([...mbpBid.keys(), ...mbpAsk.keys()]);
    if (useMbo) { for (const t of this.mbo.bidSize.keys()) ticks.add(t); for (const t of this.mbo.askSize.keys()) ticks.add(t); }
    for (const t of ticks) {
      const insideMbp = t >= lowBid && t <= highAsk;
      if (insideMbp || !useMbo) yield [t, mbpBid.get(t) || 0, mbpAsk.get(t) || 0];
      else yield [t, this.mbo.bidSize.get(t) || 0, this.mbo.askSize.get(t) || 0];
    }
  }
  /**
   * The sizes of levels() inside [lo, hi] with size > 0, as bid and ask maps in levels() order — what
   * HeatSeries.sample() builds from levels(), without materializing every level of a deep book each
   * sample (Oct 12: heat sampling was over a third of a twelve-market seek).
   */
  heatWindow(lo, hi) {
    const mbpBid = this.book.bids, mbpAsk = this.book.asks, mboBid = this.mbo.bidSize, mboAsk = this.mbo.askSize;
    let lowBid = Infinity, highAsk = -Infinity;
    for (const t of mbpBid.keys()) if (t < lowBid) lowBid = t;
    for (const t of mbpAsk.keys()) if (t > highAsk) highAsk = t;
    const useMbo = this.mbo.state === 'ready', bid = new Map(), ask = new Map();
    const put = t => {
      if (t < lo || t > hi) return;
      const mbp = (t >= lowBid && t <= highAsk) || !useMbo;
      const b = (mbp ? mbpBid.get(t) : mboBid.get(t)) || 0, a = (mbp ? mbpAsk.get(t) : mboAsk.get(t)) || 0;
      if (b > 0) bid.set(t, b);
      if (a > 0) ask.set(t, a);
    };
    // levels()' order: MBP bids, MBP asks, MBO bids, MBO asks. A tick seen again gets the same sizes, and a
    // Map keeps its first insertion position, so each map's order is the order of first appearance.
    for (const t of mbpBid.keys()) put(t);
    for (const t of mbpAsk.keys()) put(t);
    // An MBO level inside the MBP range [lowBid, highAsk] reads the MBP sizes there: the passes above already set them
    // (setting a key again keeps its position) or they are 0. Only levels beyond the MBP range can add anything, so the
    // others are not looked up (item 5: a third of a cold seek's heat sampling).
    if (useMbo) {
      for (const t of mboBid.keys()) if ((t < lowBid || t > highAsk) && t >= lo && t <= hi) { const b = mboBid.get(t) || 0, a = mboAsk.get(t) || 0; if (b > 0) bid.set(t, b); if (a > 0) ask.set(t, a); }
      for (const t of mboAsk.keys()) if ((t < lowBid || t > highAsk) && t >= lo && t <= hi) { const b = mboBid.get(t) || 0, a = mboAsk.get(t) || 0; if (b > 0) bid.set(t, b); if (a > 0) ask.set(t, a); }
    }
    // Which levels came from which book (heat source projection; docs/handoff/2026-10-22-server-residuals.md#heat-source): with the MBO book in use, a
    // level inside the MBP range [lowBid, highAsk] is MBP (includes implied) and every other level is MBO. null: all MBP.
    // A side of the MBP book that is empty gives null for its end (then no level is MBP).
    const mbp = useMbo ? [lowBid === Infinity ? null : lowBid, highAsk === -Infinity ? null : highAsk] : null;
    return { bid, ask, mbp };
  }
  /** Inside spread in ticks (BBO when known, else the book's best levels); null when a side is missing or the book is crossed/locked-invalid. */
  spreadTicks() {
    const bid = this.bbo.bid ?? this.book.bestBid(), ask = this.bbo.ask ?? this.book.bestAsk();
    return bid != null && ask != null && ask >= bid ? ask - bid : null;
  }
  center() {
    if (this.lastTick != null) return this.lastTick;
    const b = this.bbo.bid ?? this.book.bestBid(), a = this.bbo.ask ?? this.book.bestAsk();
    if (b != null && a != null) return Math.round((b + a) / 2);
    return b ?? a ?? null;
  }
  sampleHeat(nowMs) {
    const center = this.center();
    if (center == null || (this.book.state !== 'ready' && this.mbo.state !== 'ready')) return null;
    const fineDue = this.fine.due(nowMs), coarseDue = this.coarse.due(nowMs);
    if (!fineDue && !coarseDue) return null;
    // A variable-tick instrument's window is ±half BAND ticks around the centre (hub2 item 7), so its width on the grid changes
    // with the price; it keeps the map sampler. So do series built with different windows.
    const bands = gridBands(this.inst);
    if (bands || this.coarse.half !== this.fine.half) return this.sampleHeatMaps(nowMs, center, bands);
    // Both series sample the same fixed-tick window (perf/replay-seek-budgets): the levels are gathered once into dense arrays and
    // each series' column is taken against its previous column there (heatColumn), instead of building two maps per sample
    // and comparing map lookups — 90 s of a 31 M-line twelve-market seek. Same columns, values and level order.
    const half = this.fine.half, w = this.heatDense(center - half, 2 * half + 1);
    const column = fineDue ? this.heatColumn(this.fine, 'fine', nowMs, w) : null;
    if (column) {
      // Book speed: market-by-price + market-by-order updates per second since the last column.
      const dt = this.lastSampleMs ? nowMs - this.lastSampleMs : 0;
      column.e = dt > 0 ? Math.round((this.bookEvents - this.lastSampleEvents) * 1000 / dt) : 0;
      column.s = this.spreadTicks(); // best ask − best bid in ticks at this instant; null when either side is missing
      if (w.mbp) column.m = w.mbp; // the MBP-covered range of this column's levels; levels outside it came from MBO (heatLevelSource)
      if (this.imageFine) { column.i = this.imageFine; this.imageFine = 0; } // a book image / MBO rebuild since the previous column (markImage)
      this.lastSampleMs = nowMs; this.lastSampleEvents = this.bookEvents; this.noteFineSpeed(nowMs, column.e);
    }
    const coarse = coarseDue ? this.heatColumn(this.coarse, 'coarse', nowMs, w) : null;
    if (coarse) { coarse.e = this.coarseSpeed(nowMs); if (column) coarse.s = column.s; }
    if (coarse && w.mbp) coarse.m = w.mbp; // the same books at the same instant
    if (coarse && this.imageCoarse) { coarse.i = this.imageCoarse; this.imageCoarse = 0; }
    return column;
  }
  /**
   * The map sampler (before perf/replay-seek-budgets): used for a variable-tick instrument (window ±half band ticks, hub2
   * item 7) and when the two series have different windows (then the coarse one samples in grid units, as before).
   */
  sampleHeatMaps(nowMs, center, bands = gridBands(this.inst)) {
    const half = this.fine.half, w = this.heatWindow(bandOffset(bands, center, -half), bandOffset(bands, center, half));
    const column = this.fine.sampleWindow(nowMs, w.bid, w.ask);
    if (column) {
      const dt = this.lastSampleMs ? nowMs - this.lastSampleMs : 0;
      column.e = dt > 0 ? Math.round((this.bookEvents - this.lastSampleEvents) * 1000 / dt) : 0;
      column.s = this.spreadTicks();
      if (w.mbp) column.m = w.mbp;
      if (this.imageFine) { column.i = this.imageFine; this.imageFine = 0; }
      this.lastSampleMs = nowMs; this.lastSampleEvents = this.bookEvents; this.noteFineSpeed(nowMs, column.e);
    }
    const coarse = this.coarse.half === half ? this.coarse.sampleWindow(nowMs, w.bid, w.ask) : this.coarse.sample(nowMs, [...this.levels()], center);
    if (coarse) { coarse.e = this.coarseSpeed(nowMs); if (column) coarse.s = column.s; }
    if (coarse && w.mbp) coarse.m = w.mbp;
    if (coarse && this.imageCoarse) { coarse.i = this.imageCoarse; this.imageCoarse = 0; }
    return column;
  }
  /** Keep the fine columns' book speeds of the last two coarse intervals ([t, e, …]) for coarseSpeed. */
  noteFineSpeed(t, e) {
    const w = this.fineSpeeds ??= [];
    w.push(t, e);
    const keep = t - 2 * this.coarse.res; let cut = 0; while (cut < w.length && w[cut] <= keep) cut += 2;
    if (cut) w.splice(0, cut);
  }
  /**
   * A coarse column's book speed: the mean of the fine columns' speeds with t in (t − coarse resolution, t], rounded —
   * the same rule the browser uses when it builds coarse columns from live fine columns (store.ts appendCoarse), so a
   * coarse series sent in a snapshot and one built live agree (acceptance FL-LIQFLOW, October 22: before, the hub's coarse
   * column took the speed of its last 250 ms column only, and quiet last instants read as a stale book).
   */
  coarseSpeed(t) {
    const w = this.fineSpeeds; if (!w) return 0;
    const since = t - this.coarse.res; let sum = 0, n = 0;
    for (let k = w.length - 2; k >= 0 && w[k] > since; k -= 2) if (w[k] <= t) { sum += w[k + 1]; n++; }
    return n ? Math.round(sum / n) : 0;
  }
  /**
   * heatWindow's levels in dense form: for window [lo, lo + n), bid[i] / ask[i] = size at tick lo + i (> 0, else 0) and
   * bidOrder / askOrder = the ticks in the order heatWindow's maps hold them (first insertion: MBP bids, MBP asks, MBO bids,
   * MBO asks; a later set of the same tick changes only its size). Scratch arrays, reused; valid until the next call.
   */
  heatDense(lo, n) {
    const mbpBid = this.book.bids, mbpAsk = this.book.asks, mboBid = this.mbo.bidSize, mboAsk = this.mbo.askSize;
    let w = this.heatScratch;
    if (!w || w.bid.length !== n) w = this.heatScratch = { bid: new Float64Array(n), ask: new Float64Array(n), bidOrder: [], askOrder: [], lo: 0, n, mbp: null };
    const bid = w.bid, ask = w.ask, bo = w.bidOrder, ao = w.askOrder;
    for (let k = 0; k < bo.length; k++) bid[bo[k] - w.lo] = 0; // clear the previous call's levels only
    for (let k = 0; k < ao.length; k++) ask[ao[k] - w.lo] = 0;
    bo.length = 0; ao.length = 0; w.lo = lo;
    const hi = lo + n - 1;
    let lowBid = Infinity, highAsk = -Infinity;
    for (const t of mbpBid.keys()) if (t < lowBid) lowBid = t;
    for (const t of mbpAsk.keys()) if (t > highAsk) highAsk = t;
    const useMbo = this.mbo.state === 'ready';
    // set(t, b, a): a size > 0 is kept (first time: the tick joins that side's order); 0 leaves the side as it is.
    for (const t of mbpBid.keys()) {
      if (t < lo || t > hi) continue;
      const fromMbp = (t >= lowBid && t <= highAsk) || !useMbo, b = (fromMbp ? mbpBid.get(t) : mboBid.get(t)) || 0, a = (fromMbp ? mbpAsk.get(t) : mboAsk.get(t)) || 0, i = t - lo;
      if (b > 0) { if (bid[i] === 0) bo.push(t); bid[i] = b; }
      if (a > 0) { if (ask[i] === 0) ao.push(t); ask[i] = a; }
    }
    for (const t of mbpAsk.keys()) {
      if (t < lo || t > hi) continue;
      const fromMbp = (t >= lowBid && t <= highAsk) || !useMbo, b = (fromMbp ? mbpBid.get(t) : mboBid.get(t)) || 0, a = (fromMbp ? mbpAsk.get(t) : mboAsk.get(t)) || 0, i = t - lo;
      if (b > 0) { if (bid[i] === 0) bo.push(t); bid[i] = b; }
      if (a > 0) { if (ask[i] === 0) ao.push(t); ask[i] = a; }
    }
    if (useMbo) { // levels beyond the MBP range only (inside it the MBP sizes are already set, or 0): heatWindow's rule
      for (const t of mboBid.keys()) {
        if (!((t < lowBid || t > highAsk) && t >= lo && t <= hi)) continue;
        const b = mboBid.get(t) || 0, a = mboAsk.get(t) || 0, i = t - lo;
        if (b > 0) { if (bid[i] === 0) bo.push(t); bid[i] = b; }
        if (a > 0) { if (ask[i] === 0) ao.push(t); ask[i] = a; }
      }
      for (const t of mboAsk.keys()) {
        if (!((t < lowBid || t > highAsk) && t >= lo && t <= hi)) continue;
        const b = mboBid.get(t) || 0, a = mboAsk.get(t) || 0, i = t - lo;
        if (b > 0) { if (bid[i] === 0) bo.push(t); bid[i] = b; }
        if (a > 0) { if (ask[i] === 0) ao.push(t); ask[i] = a; }
      }
    }
    w.mbp = useMbo ? [lowBid === Infinity ? null : lowBid, highAsk === -Infinity ? null : highAsk] : null;
    return w;
  }
  /**
   * Append a column to `series` from the dense window `w`, exactly as HeatSeries.sampleWindow does with heatWindow's maps:
   * a keyframe lists every level in tick order; a delta lists each tick whose (bid, ask) changed since the series' previous
   * column, in first-appearance order over bid, ask, previous bid, previous ask. The previous column's levels are kept per
   * series in this.heatPrev[name] ({ lo, bt, bv, at, av }: ticks and sizes in map order; state, checkpointed) with a dense
   * copy for lookups (scratch). The series' own previous-level maps are no longer used (left empty).
   */
  heatColumn(series, name, t, w) {
    series.lastT = t;
    const key = series.sinceKey >= KEY_EVERY, r = [], lo = w.lo, n = w.n, bid = w.bid, ask = w.ask;
    if (key) {
      for (let i = 0; i < n; i++) { const b = bid[i], a = ask[i]; if (b > 0 || a > 0) r.push(lo + i, b, a); }
      series.sinceKey = 1;
    } else {
      const p = this.heatPrevDense(name, n), plo = p.lo, pn = p.n, pb = p.bid, pa = p.ask, prev = this.heatPrev[name];
      // Current sizes at x: bid[x - lo] inside the window, else 0; previous: pb[x - plo] inside the previous window, else 0.
      const bo = w.bidOrder, ao = w.askOrder;
      for (let k = 0; k < bo.length; k++) { // every tick here is inside the window with a bid size
        const x = bo[k], i = x - lo, j = x - plo, b = bid[i], a = ask[i], qb = j >= 0 && j < pn ? pb[j] : 0, qa = j >= 0 && j < pn ? pa[j] : 0;
        if (b !== qb || a !== qa) r.push(x, b, a);
      }
      for (let k = 0; k < ao.length; k++) {
        const x = ao[k], i = x - lo; if (bid[i] > 0) continue;
        const j = x - plo, a = ask[i], qb = j >= 0 && j < pn ? pb[j] : 0, qa = j >= 0 && j < pn ? pa[j] : 0;
        if (0 !== qb || a !== qa) r.push(x, 0, a);
      }
      const pbt = prev.bt, pat = prev.at;
      for (let k = 0; k < pbt.length; k++) { // previous bid ticks no longer in either current map: now (0, 0)
        const x = pbt[k], i = x - lo;
        if (i >= 0 && i < n && (bid[i] > 0 || ask[i] > 0)) continue;
        r.push(x, 0, 0); // a previous bid size is > 0, so it changed
      }
      for (let k = 0; k < pat.length; k++) {
        const x = pat[k], i = x - lo;
        if (i >= 0 && i < n && (bid[i] > 0 || ask[i] > 0)) continue;
        const j = x - plo; if (j >= 0 && j < pn && pb[j] > 0) continue;
        r.push(x, 0, 0); // a previous ask size is > 0, so it changed
      }
      series.sinceKey++;
    }
    this.heatKeep(name, w);
    if (series.prevBid.size || series.prevAsk.size) { series.prevBid = new Map(); series.prevAsk = new Map(); } // the earlier sampler's maps (a restored older state)
    const column = { t, k: key ? 1 : 0, r };
    series.columns.push(column);
    series.trim();
    return column;
  }
  /** Keep window `w` as series `name`'s previous column (lists in state, dense copy in scratch). */
  heatKeep(name, w) {
    this.heatPrev ??= {};
    const bt = w.bidOrder.slice(), at = w.askOrder.slice(), bv = new Array(bt.length), av = new Array(at.length);
    for (let k = 0; k < bt.length; k++) bv[k] = w.bid[bt[k] - w.lo];
    for (let k = 0; k < at.length; k++) av[k] = w.ask[at[k] - w.lo];
    const prev = this.heatPrev[name] = { lo: w.lo, bt, bv, at, av };
    const d = this.heatDenseFor(name, w.n, prev);
    d.bid.set(w.bid); d.ask.set(w.ask); d.lo = w.lo; d.of = prev;
  }
  heatDenseFor(name, n, prev) {
    const all = this.heatPrevScratch ??= {};
    let d = all[name];
    if (!d || d.n !== n) d = all[name] = { bid: new Float64Array(n), ask: new Float64Array(n), lo: 0, n, of: null };
    return d;
  }
  /**
   * The dense copy of series `name`'s previous column (rebuilt from the lists after a restore, or from the series' maps for a
   * market saved before perf/replay-seek-budgets).
   */
  heatPrevDense(name, n) {
    this.heatPrev ??= {};
    let prev = this.heatPrev[name];
    if (!prev) { // a state saved by the earlier sampler: its previous column is the series' maps
      const series = this[name], bt = [...series.prevBid.keys()], at = [...series.prevAsk.keys()];
      prev = this.heatPrev[name] = { lo: Math.min(Infinity, ...bt, ...at), bt, bv: bt.map(x => series.prevBid.get(x)), at, av: at.map(x => series.prevAsk.get(x)) };
      if (prev.lo === Infinity) prev.lo = 0;
      series.prevBid = new Map(); series.prevAsk = new Map();
    }
    const d = this.heatDenseFor(name, n, prev);
    if (d.of !== prev) { // rebuild: every previous tick lies within n of the lowest one (they came from one window)
      d.bid.fill(0); d.ask.fill(0); d.lo = prev.lo; d.of = prev;
      for (let k = 0; k < prev.bt.length; k++) d.bid[prev.bt[k] - prev.lo] = prev.bv[k];
      for (let k = 0; k < prev.at.length; k++) d.ask[prev.at[k] - prev.lo] = prev.av[k];
    }
    return d;
  }

  // ---- client payloads --------------------------------------------------------------------------
  /**
   * Full state for a client joining (or re-syncing). Side-effect free: the shared flush
   * cursors are untouched, so the next 'tick' may overlap this snapshot. Clients drop
   * the overlap using `from` (trade index) and `heatFrom` (heat column index); book and
   * MBO level values are absolute and therefore idempotent.
   */
  snapshot(parts = null) { // parts (snapshot-text.mjs): stand-ins for the tape and heat lists, which are then serialized in pieces
    return {
      key: this.key, inst: this.inst, tape: parts ? parts.tape : this.tape.encode(0, this.tape.length), tapeLength: this.tape.length,
      book: this.book.snapshot(), bbo: this.bbo, stats: this.stats,
      mbo: { state: this.mbo.state, available: this.mboAvailable, levels: this.mboLevels() },
      heat: { fineRes: FINE_MS, coarseRes: COARSE_MS, fine: parts ? parts.fine : this.fine.since(0), coarse: parts ? parts.coarse : this.coarse.since(0), fineEnd: this.fine.end, coarseEnd: this.coarse.end },
      history: this.historyState, historyAmbiguous: this.historyAmbiguous || 0, historySideConflicts: this.historySideConflicts || 0, subscription: this.subscription, depth: this.depth, sessionStart: this.sessionStart,
      signals: this.signals.snapshot(), tapeNotes: this.tape.notes(), corrections: this.correctionSummary(),
      ...(this.bookWait ? { bookWait: this.bookWait } : {}), ...(this.bookRebuilt ? { bookRebuilt: this.bookRebuilt } : {}),
      // A level-1 source's one-minute bar volumes ([minute start µs, volume], in time order); absent on sources that send trades.
      ...(this.minuteVolume.size ? { minuteVolume: [...this.minuteVolume].sort((a, b) => a[0] - b[0]) } : {}),
    };
  }
  /**
   * Canonical text of the market's analysis state (tape, books, orders, BBO, stats, session,
   * signals, heat columns, counters). Excludes client flush cursors and wall-clock fields.
   * Used to prove that replay reaches identical state however a replay time is reached.
   */
  stateDigest() {
    const snap = this.snapshot(); snap.mbo.levels.sort((a, b) => a[0] - b[0]);
    // Prints' source fields (tape.meta: order ids, receive time, condition text) are compared by metaDigest(), not here: they
    // are pass-through data that no analysis reads, and leaving them out keeps the frozen-engine equivalence proofs
    // (tests/helpers/reference-9774f8b) comparing the analysis state itself.
    delete snap.tapeNotes.meta;
    const orders = [...this.mbo.orders.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const { id: _id, ...summary } = this.summary(); // the market id names the replay run, not its state
    return canonical({ snap, summary, orders, session: this.session, sessionIndex: this.sessionIndex, sessionBase: this.sessionBase, sessionValues: this.sessionValues,
      pv: this.pv, lastTick: this.lastTick, counters: this.counters, tradeIds: this.tradeIds, pendingCorrections: this.pendingCorrections, allCorrections: this.corrections, bookEvents: this.bookEvents, lastSampleMs: this.lastSampleMs, minuteVolume: [...this.minuteVolume].sort((a, b) => a[0] - b[0]),
      historyWindows: [...(this.historyWindows || new Map()).values()].map(w => [w.request, w.index, w.rows instanceof HistoryRows ? w.rows.toArray() : w.rows, ...(w.ids?.size ? [[...w.ids]] : []), ...(w.claimed?.size ? [[...w.claimed]] : [])]), historyCounts: [this.historyState, this.historyCandidate ?? null, Boolean(this.sawHistoryMarker), [...(this.historyClosed || [])], this.historyAmbiguous || 0, this.historySideConflicts || 0, this.historyDropped || 0, ...(this.historyKnownIds ? [this.historyKnownIds] : [])] });
  }
  /** Canonical text of the prints' source fields (tape.meta), for the same proofs as stateDigest. */
  metaDigest() { return canonical([...(this.tape.meta || new Map())]); }
  mboLevels() {
    const out = [];
    const ticks = new Set([...this.mbo.bidSize.keys(), ...this.mbo.askSize.keys()]);
    for (const t of ticks) out.push([t, this.mbo.bidSize.get(t) || 0, this.mbo.askSize.get(t) || 0, this.mbo.bidCount.get(t) || 0, this.mbo.askCount.get(t) || 0]);
    return out;
  }
  /** Compact summary for watchlists (sent with the 1 Hz status). */
  summary() {
    const t = this.tape, s0 = Math.min(this.sessionIndex, t.length), first = s0 < t.length ? t.tick[s0] : null;
    const volume = t.volume - this.sessionBase.volume, buy = t.buyVolume - this.sessionBase.buy, sell = t.sellVolume - this.sessionBase.sell;
    return { id: this.id, symbol: this.inst.symbol, exchange: this.inst.exchange, description: this.inst.description, tickSize: this.inst.tickSize, priceDecimals: this.inst.priceDecimals, display: this.inst.display,
      last: this.lastTick, open: this.stats.open ?? first, high: this.stats.high ?? this.sessionHigh ?? null, low: this.stats.low ?? this.sessionLow ?? null, settle: this.stats.settle,
      volume, buy, sell, unknown: volume - buy - sell, bid: this.bbo.bid, ask: this.bbo.ask, trades: t.length - s0 - this.cancelledFrom(s0), sessionStart: this.sessionStart, book: this.book.state, mbo: this.mbo.state, history: this.historyState, historyAmbiguous: this.historyAmbiguous || 0, historySideConflicts: this.historySideConflicts || 0, subscription: this.subscription?.state ?? 'none', lastTime: this.stats.lastTime,
      vwap: volume ? this.pv / volume : null, signals: this.signals.counts, recent: this.recentFlow(), expiration: this.inst.expiration || null };
  }
  /** Cancelled trades at or after tape index `from` (they stay in the tape for the record). */
  cancelledFrom(from) { const rows = new Set(); for (const e of this.corrections) if (e.index >= from && (this.tape.flags[e.index] & FLAG.CANCELLED)) rows.add(e.index); return rows.size; }
  /** Volume and delta over the last 5 minutes of exchange time (scanner). */
  recentFlow(windowUs = 300e6) {
    const t = this.tape; if (!t.length) return { volume: 0, delta: 0 };
    let v = 0, d = 0; for (let i = t.lowerBound(t.time[t.length - 1] - windowUs); i < t.length; i++) { v += t.size[i]; d += t.side[i] * t.size[i]; }
    return { volume: v, delta: d };
  }
  /** Everything that changed since the last flush; null when nothing did. */
  flush() {
    const from = this.flushedTrades, to = this.tape.length;
    const book = this.book.drain(), mbo = this.mbo.drain();
    const heatFrom = Math.max(this.flushedFine, this.fine.base);
    const heat = this.fine.end > heatFrom ? this.fine.columns.slice(heatFrom - this.fine.base) : [];
    this.flushedFine = this.fine.end;
    if (!this.signals.replay) this.signals.idle(this.stats.lastTime); // a replay's signals run on recorded time (replayTime), never on this wall-clock timer
    const signals = this.signals.drain();
    // A book state change alone (rebuilding after a gap, ready at the image) is sent too: the DOM's rebuild ends exactly there.
    const states = this.book.state !== this.flushedBookState || this.mbo.state !== this.flushedMboState;
    if (from === to && !book.length && !mbo.length && !heat.length && !signals.length && !this.statsDirty && !this.bboDirty && !this.newLate.length && !this.newMeta.length && !this.newMinutes?.length && !states) return null;
    const out = { key: this.key, from, trades: from < to ? this.tape.encode(from, to) : null, book, mbo, heat, heatFrom };
    if (signals.length) out.signals = signals;
    if (this.newLate.length) { out.late = this.newLate; this.newLate = []; }
    if (this.newMinutes?.length) { out.minutes = this.newMinutes; this.newMinutes = []; } // one-minute bar volumes new or changed since the last flush (absolute values)
    if (this.newMeta.length) { const meta = this.tape.meta, rows = []; for (const i of this.newMeta) { const v = meta.get(i); if (v) rows.push([i, ...v]); } if (rows.length) out.meta = rows; this.newMeta = []; } // [index, aggressorId, passiveId, receiveUs, condition]
    if (from > 0 && from < to) { out.prevTime = this.tape.time[from - 1]; out.prevTick = this.tape.tick[from - 1]; } // decode base
    if (this.bboDirty) { out.bbo = this.bbo; this.bboDirty = false; }
    if (this.statsDirty) { out.stats = this.stats; this.statsDirty = false; }
    out.mboState = this.mbo.state; out.bookState = this.book.state; this.flushedBookState = this.book.state; this.flushedMboState = this.mbo.state;
    if (this.bookRebuilt && this.bookRebuilt !== this.flushedRebuilt) { out.bookRebuilt = this.bookRebuilt; this.flushedRebuilt = this.bookRebuilt; }
    if (this.sessionChanged) { out.sessionStart = this.sessionStart; this.sessionChanged = false; }
    this.flushedTrades = to;
    return out;
  }
}

/** Deterministic JSON: object keys sorted; Maps/Sets as sorted entry arrays; typed arrays as plain arrays. */
export function canonical(value) {
  const seen = new WeakSet();
  const norm = v => {
    if (v == null || typeof v !== 'object') return typeof v === 'number' && !Number.isFinite(v) ? String(v) : v;
    if (ArrayBuffer.isView(v)) return Array.from(v);
    if (seen.has(v)) return '[cycle]'; seen.add(v); // only objects on the current path: shared references are expanded each time
    try {
      if (v instanceof Map) return ['Map', [...v].map(([k, x]) => [norm(k), norm(x)]).sort((a, b) => (JSON.stringify(a[0]) < JSON.stringify(b[0]) ? -1 : 1))];
      if (v instanceof Set) return ['Set', [...v].map(norm).map(x => JSON.stringify(x)).sort()];
      if (Array.isArray(v)) return v.map(norm);
      const out = {}; for (const k of Object.keys(v).sort()) if (typeof v[k] !== 'function') out[k] = norm(v[k]);
      return out;
    } finally { seen.delete(v); }
  };
  return JSON.stringify(norm(value));
}

for (const cls of [Market, Tape, PriceBook, OrderBook, HeatSeries, SignalEngine, SessionTracker, HistoryRows]) registerStateClass(cls);

// Compact portable forms (keyframes, durable checkpoints, worker transfers; perf/replay-seek-budgets): a full day's heat
// columns, print source fields and resting orders are hundreds of thousands of small objects, most of a state's write and
// load time in their generic form. Packed and unpacked exactly (same columns, entries, key order and values).
const COLUMN_KEYS = [['t', 'k', 'r'], ['t', 'k', 'r', 'm'], ['t', 'k', 'r', 'e', 's'], ['t', 'k', 'r', 'e', 's', 'm']]; // each optionally followed by 'i' (a book image mark, hub2)
const HEAT_CHUNK = 1024; // columns per packed chunk, aligned on the series' lifetime column index
let heatChunkCache = null; // first column of a chunk → { last, packed } (replay workers: a column never changes once sampled)
/** Keep packed heat-column chunks between encodes of the same markets (worker threads writing keyframes as they go). */
export function cacheHeatChunks(on = true) { heatChunkCache = on ? new WeakMap() : null; }
/** Pack columns[from, to) → { t, flags, len, extra, r, img? } (r as Int32Array when every value fits; img: the columns' image marks, when any), or undefined for another shape. */
function packColumnRange(columns, from, to) {
  const n = to - from, t = new Float64Array(n), flags = new Uint8Array(n), len = new Int32Array(n), extra = new Float64Array(4 * n);
  let total = 0, ints = true, img = null;
  for (let i = 0; i < n; i++) {
    const c = columns[from + i]; if (!c || typeof c !== 'object' || Object.getPrototypeOf(c) !== Object.prototype || !Array.isArray(c.r) || typeof c.t !== 'number' || (c.k !== 0 && c.k !== 1)) return undefined;
    let nk = 0, es = false, m = false, im = false;
    for (const key in c) { // the keys, in order, must be one of COLUMN_KEYS
      const want = nk < 3 ? COLUMN_KEYS[0][nk] : null;
      if (want) { if (key !== want) return undefined; }
      else if (key === 'e' && nk === 3) es = true;
      else if (key === 's' && es && nk === 4) { /* with e */ }
      else if (key === 'm' && nk === (es ? 5 : 3)) m = true;
      else if (key === 'i' && nk === 3 + (es ? 2 : 0) + (m ? 1 : 0)) im = true;
      else return undefined;
      nk++;
    }
    if (nk !== 3 + (es ? 2 : 0) + (m ? 1 : 0) + (im ? 1 : 0)) return undefined;
    let f = c.k;
    if (es) { if (typeof c.e !== 'number' || !(typeof c.s === 'number' || c.s === null)) return undefined; f |= 2; extra[4 * i] = c.e; if (c.s === null) f |= 4; else extra[4 * i + 1] = c.s; }
    if (m) {
      if (!Array.isArray(c.m) || c.m.length !== 2 || !c.m.every(x => typeof x === 'number' || x === null)) return undefined;
      f |= 8; if (c.m[0] === null) f |= 16; else extra[4 * i + 2] = c.m[0]; if (c.m[1] === null) f |= 32; else extra[4 * i + 3] = c.m[1];
    }
    if (im) { if (!Number.isInteger(c.i) || c.i < 0 || c.i > 0x7fffffff) return undefined; f |= 64; (img ??= new Int32Array(n))[i] = c.i; }
    const r = c.r;
    for (let j = 0; j < r.length; j++) { const x = r[j]; if (typeof x !== 'number') return undefined; if (ints && !((x | 0) === x && !Object.is(x, -0))) ints = false; }
    t[i] = c.t; flags[i] = f; len[i] = r.length; total += r.length;
  }
  const r = ints ? new Int32Array(total) : new Float64Array(total); let p = 0;
  for (let i = 0; i < n; i++) { r.set(columns[from + i].r, p); p += len[i]; }
  return img ? { t, flags, len, extra, r, img } : { t, flags, len, extra, r };
}
/**
 * Heat columns { t, k, r, [e, s], [m], [i] } → packed chunks (typed arrays); undefined for any other column shape (the field
 * keeps its ordinary form). With cacheHeatChunks on, a whole chunk packed before is reused while its first and last
 * columns are the same objects at the same lifetime indices (columns are only appended, or trimmed from the front).
 */
export function packHeatColumns(columns, series = null) {
  if (!Array.isArray(columns)) return undefined;
  const base = series && Number.isInteger(series.base) ? series.base : 0, chunks = [];
  for (let i = 0; i < columns.length;) {
    const end = Math.min(columns.length, (Math.floor((base + i) / HEAT_CHUNK) + 1) * HEAT_CHUNK - base), whole = end - i === HEAT_CHUNK;
    let packed = null;
    if (whole && heatChunkCache) { const hit = heatChunkCache.get(columns[i]); if (hit && hit.last === columns[end - 1]) packed = hit.packed; }
    if (!packed) { packed = packColumnRange(columns, i, end); if (!packed) return undefined; if (whole && heatChunkCache) heatChunkCache.set(columns[i], { last: columns[end - 1], packed }); }
    chunks.push(packed); i = end;
  }
  return { chunks };
}
export function unpackHeatColumns({ chunks }) {
  const out = []; let k = 0;
  for (const { t, flags, len, extra, r, img } of chunks) {
    const n = t.length; let p = 0;
    for (let i = 0; i < n; i++) {
      const L = len[i], rr = new Array(L); for (let j = 0; j < L; j++) rr[j] = r[p + j]; p += L;
      const f = flags[i], c = { t: t[i], k: f & 1, r: rr };
      if (f & 2) { c.e = extra[4 * i]; c.s = f & 4 ? null : extra[4 * i + 1]; }
      if (f & 8) c.m = [f & 16 ? null : extra[4 * i + 2], f & 32 ? null : extra[4 * i + 3]];
      if (f & 64) c.i = img[i];
      out[k++] = c;
    }
  }
  return out;
}
/** Print source fields (tape.meta: index → [aggressorId, passiveId, receiveUs | null, condition]) → columns. */
export function packTapeMeta(meta) {
  if (!(meta instanceof Map) || meta.size < 64) return undefined;
  const n = meta.size, keys = new Float64Array(n), agg = new Array(n), pass = new Array(n), recv = new Float64Array(n), cond = new Array(n), none = new Uint8Array(n);
  let i = 0;
  for (const [k, v] of meta) {
    if (typeof k !== 'number' || !Array.isArray(v) || v.length !== 4 || typeof v[0] !== 'string' || typeof v[1] !== 'string' || typeof v[3] !== 'string' || !(typeof v[2] === 'number' || v[2] === null)) return undefined;
    keys[i] = k; agg[i] = v[0]; pass[i] = v[1]; if (v[2] === null) none[i] = 1; else recv[i] = v[2]; cond[i] = v[3]; i++;
  }
  return { keys, agg, pass, recv, none, cond };
}
export function unpackTapeMeta({ keys, agg, pass, recv, none, cond }) {
  const meta = new Map();
  for (let i = 0; i < keys.length; i++) meta.set(keys[i], [agg[i], pass[i], none[i] ? null : recv[i], cond[i]]);
  return meta;
}
/**
 * Order-flow signal state per passive order id (SignalEngine.orders: id → { tick, side, filled, peak, reloads, readds, last,
 * signal, gone }; up to ~20,000 per market): columns, with `signal` as the id of a signal the engine's byId holds (restored
 * before this field). Undefined when an entry has another shape or names a signal byId does not hold.
 */
const SIGNAL_ORDER_KEYS = ['tick', 'side', 'filled', 'peak', 'reloads', 'readds', 'last', 'signal', 'gone'];
export function packSignalOrders(orders, engine) {
  if (!(orders instanceof Map) || orders.size < 64 || !(engine?.byId instanceof Map)) return undefined;
  const n = orders.size, ids = new Array(n), cols = SIGNAL_ORDER_KEYS.map(() => new Float64Array(n)), sig = new Array(n);
  let i = 0;
  for (const [id, o] of orders) {
    if (typeof id !== 'string' || !o || Object.getPrototypeOf(o) !== Object.prototype) return undefined;
    let j = 0;
    for (const key in o) { if (key !== SIGNAL_ORDER_KEYS[j++]) return undefined; }
    if (j !== SIGNAL_ORDER_KEYS.length) return undefined;
    for (let k = 0; k < SIGNAL_ORDER_KEYS.length; k++) {
      const key = SIGNAL_ORDER_KEYS[k], x = o[key];
      if (key === 'signal') { if (x === null) sig[i] = null; else if (x && typeof x.id === 'string' && engine.byId.get(x.id) === x) sig[i] = x.id; else return undefined; }
      else if (typeof x === 'number') cols[k][i] = x; else return undefined;
    }
    ids[i++] = id;
  }
  return { ids, cols, sig };
}
export function unpackSignalOrders({ ids, cols, sig }, engine) {
  const out = new Map(), K = SIGNAL_ORDER_KEYS, S = K.indexOf('signal');
  for (let i = 0; i < ids.length; i++) {
    const o = {};
    for (let k = 0; k < K.length; k++) o[K[k]] = k === S ? (sig[i] === null ? null : engine.byId.get(sig[i])) : cols[k][i];
    if (o.signal === undefined) throw Error('Checkpoint: signal ' + sig[i] + ' missing');
    out.set(ids[i], o);
  }
  return out;
}
registerFieldPacker(HeatSeries, 'columns', 'heat-columns-2', packHeatColumns, unpackHeatColumns);
registerFieldPacker(SignalEngine, 'orders', 'signal-orders-1', packSignalOrders, unpackSignalOrders);
registerFieldPacker(Tape, 'meta', 'tape-meta-1', packTapeMeta, unpackTapeMeta);
registerFieldPacker(OrderBook, 'orders', 'uniform-map-1', packUniformMap, unpackUniformMap);
