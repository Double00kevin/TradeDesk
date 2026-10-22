// Order-flow signal detectors — OUR IMPLEMENTATION, NOT VALIDATED against any vendor's
// definitions or against labelled market data. Every rule is stated here and every
// parameter is configurable, so results can be checked and tuned.
//
//   iceberg     A resting order (exchange order id) is filled for more than the largest
//               size it ever displayed, or its displayed size is replenished after a fill
//               (same id, size up / re-added). Needs market-by-order plus the passive order
//               id on trades; without those this detector stays silent.
//   sweep       One aggressive order (same aggressor order id; if absent, same timestamp
//               and side) trades through >= sweepLevels price levels. Flagged "stop run"
//               when it also takes out the session high/low.
//   absorption  Aggressive volume into one price level within absorptionWindow reaches the
//               threshold while price never trades through that level. Works with
//               market-by-price only. "shown" records the displayed size when it started.
//
// Signals are plain objects { id, kind, time (µs), tick, side (1 buy / -1 sell aggressor
// direction the signal opposes or follows — see each kind), size, detail } and are
// updated in place while they grow; `dirty` collects ids changed since the last drain.
//
// Evidence labels (rules v2, docs/HEATMAP.md#evidence): iceberg detail.basis 'native' when the feed's own order id
// shows it (filled beyond its displayed peak, or refilled in place: size up / priority reset at the same price),
// 'unclassified' when the only evidence is the same id re-added after a delete (once native, it stays native); sweep detail.grouping 'order-id'
// (aggressor order id supplied) or 'time-side' (inferred: same exchange time and side). Stop runs are always inferred
// (no stop flag is supplied); model descriptions live in src/core/signal-models.mjs.
//
// Corrections (rules v3, hub2 item 2; docs/HEATMAP.md#corrections): every print that carries a source trade id is remembered
// with the sweep group, absorption flow and passive order it fed (the last REF_KEEP such prints). A trade cancel or
// correction naming one (Market.applyCorrection → correct()) re-evaluates those signals from the corrected values at the
// data clock: a signal whose evidence still qualifies is "revised (correction)" — new size and details, `revisions`
// [[at, size]] — and one that no longer qualifies is "withdrawn (correction)" (`withdrawn` = at); a later correction
// can reinstate it. A sweep that no longer takes out the session extreme keeps its stop-run origin with
// detail.stopRunWithdrawn = at. Prints without a trade id cannot be corrected (the contract names trades by id).
//
// Synthetic icebergs (rules v3, hub2 item 4; docs/DEFINITIONS.md#td-synthetic-iceberg): an order filled out and a NEW order id
// added at the same side and price soon after, with a similar size, chained; basis 'synthetic' (a TradeDesk hypothesis).

const HIST = 4096;
const HIST_KEEP = 128; // size changes kept per signal (see resize)
/** Version of the detector rules and evidence labels (shown with each model in the product). */
export const SIGNAL_RULES_VERSION = 3;

export const SIGNAL_DEFAULTS = { sweepLevels: 3, absorptionWindowUs: 10e6, absorption: 'auto', absorptionFactor: 4, absorptionFloor: 25, icebergMinFilled: 2, keep: 4000,
  stopRunTicks: 1, // a sweep is a stop run when it trades this many ticks beyond the session high / low before it (1 = beyond it, as before)
  corrections: true, // revise signals on trade corrections (rules v3); false only for equivalence proofs against engines before v3
  synthetic: false, // off by default (a hypothesis: new ids from different traders chain the same way); settable
  synthWindowUs: 500e3, synthMinRatio: 0.5, synthMaxRatio: 2, synthMinReloads: 2 }; // synthetic iceberg (DEFINITIONS #td-synthetic-iceberg)
/** Prints with a trade id remembered for corrections (bounded: the oldest is forgotten first). */
export const REF_KEEP = 65536;
/** Live: the desk flushes every 50 ms and an aggressive order idle for more than 25 ms is closed (idle). Replay emulates both (replayTime). */
export const FLUSH_US = 50e3, IDLE_US = 25e3;
/** The first flush (a multiple of FLUSH_US) strictly more than IDLE_US after `lastUs`: when live would close an idle group. */
export const idleCloseUs = lastUs => (Math.floor((lastUs + IDLE_US) / FLUSH_US) + 1) * FLUSH_US;

export class SignalEngine {
  constructor(options = {}) {
    this.o = { ...SIGNAL_DEFAULTS, ...options };
    this.list = []; this.byId = new Map(); this.dirty = new Set(); this.seq = 0; this.version = 0; // version: bumped on every emit/update (s.u)
    this.orders = new Map(); // passive order id → { tick, side, filled, peak, reloads, last, signal, gone }
    this.group = null;       // aggressive order being assembled
    this.flows = new Map();  // level key → { tick, side, start, volume, prints, shown, signal }
    this.hist = new Uint32Array(HIST); this.histN = 0; // aggressive order sizes
    this.counts = { iceberg: 0, sweep: 0, absorption: 0 };
    this.now = 0; // latest data time seen (µs): when a signal becomes known
    // Replay only (see replayTime): { receiveUs: recorded receive time of the line being applied, flushedUs: last emulated
    // flush boundary run }. null live: live stamps groups with the wall clock and is closed by the desk's flush timer.
    this.replay = null;
    this.refs = new Map();   // trade id → { tick, size, side, group, flow, order } (corrections; at most REF_KEEP)
    this.levels = new Map(); // synthetic icebergs: side:tick → { id: last filled-out order id, at, peak, chain } (hub2 item 4)
    this.revised = 0;        // signals revised or withdrawn by corrections
  }
  /** Switch this engine to replay time (once; a restored replay engine keeps its own position). */
  useReplayTime() { this.replay ??= { receiveUs: null, flushedUs: null }; }
  /**
   * Replay only: the recorded receive time of the line about to be applied (or a heat-grid time, after every line at or
   * before it). Live, the desk's 50 ms wall-clock flush closes an aggressive order idle for more than 25 ms and prunes
   * order state (idle). A replay runs much faster than the wall clock and in arbitrary wall-clock steps, so doing that on
   * the wall clock made replayed sweeps depend on scheduling (P0, Oct 16). Here those flushes run on the recorded
   * receive-time axis instead — at every multiple of 50 ms up to `receiveUs`, before the line — a pure function of the
   * recording, so a replay publishes the same signals however fast it runs and however it reached a position.
   * `lastTradeUs` is the market's stats.lastTime, the value live passes to idle() at its flushes.
   */
  replayTime(receiveUs, lastTradeUs) {
    const r = this.replay; if (!r) return;
    const boundary = Math.floor(receiveUs / FLUSH_US) * FLUSH_US; // newest flush at or before this time
    if (r.flushedUs == null) r.flushedUs = boundary; // nothing to close or prune before the first line
    else if (boundary > r.flushedUs) {
      if (this.group && idleCloseUs(this.group.arrived) <= boundary) this.finishGroup();
      this.pruneOrders(lastTradeUs); // the same at every flush in between: the value it is given does not change between lines
      r.flushedUs = boundary;
    }
    r.receiveUs = receiveUs;
  }
  /** p-th percentile of aggressive order size so far (sizes ≥ 4095 share the top bucket). */
  percentile(p) {
    if (!this.histN) return 0;
    let need = Math.ceil(this.histN * p), seen = 0;
    for (let s = 1; s < HIST; s++) { seen += this.hist[s]; if (seen >= need) return s; }
    return HIST - 1;
  }
  absorptionThreshold() {
    if (this.o.absorption !== 'auto') return this.o.absorption;
    return Math.max(this.o.absorptionFloor, this.o.absorptionFactor * this.percentile(0.99));
  }
  /**
   * A new signal. `time` is when the order flow happened; `at` is the data time at which the
   * signal became known (≥ time); `hist` records [data time, size] each time its size changes,
   * so an analysis can ask what was known at a given moment (no hindsight).
   */
  emit(kind, time, tick, side, size, detail) {
    const at = Math.max(this.now, time);
    const s = { id: kind[0] + (++this.seq), kind, time, at, tick, side, size, hist: [[at, size]], detail, u: ++this.version };
    this.list.push(s); this.byId.set(s.id, s); this.dirty.add(s.id); this.counts[kind]++;
    if (this.list.length > this.o.keep) { const old = this.list.splice(0, this.list.length - this.o.keep); for (const x of old) { this.byId.delete(x.id); this.dirty.delete(x.id); } }
    return s;
  }
  touch(s) { if (this.byId.has(s.id)) { this.dirty.add(s.id); s.u = ++this.version; } }
  /**
   * Update a signal's size, recording when (data time) it changed. Changes at the same data time
   * collapse to the last one. At most HIST_KEEP entries are kept: past that the oldest change after
   * the first is dropped and `histGap` = [time of the first dropped change, time of the oldest kept
   * change after the first] marks where the size is no longer known exactly (an analysis then
   * reports unknown there, never a guessed size).
   */
  resize(s, size) {
    if (size === s.size) return;
    s.size = size;
    const last = s.hist[s.hist.length - 1];
    if (last && last[0] === this.now && s.hist.length > 1) last[1] = size; else s.hist.push([this.now, size]);
    if (s.hist.length > HIST_KEEP) {
      const [dropped] = s.hist.splice(1, 1);
      s.histGap = [s.histGap ? s.histGap[0] : dropped[0], s.hist[1][0]];
    }
  }

  // ---- inputs ---------------------------------------------------------------------------------
  /**
   * One live trade. side: 1 buy aggressor, -1 sell aggressor, 0 unknown. aggressorId and
   * passiveId may be '' when the feed does not supply them. book: { peak(id) → displayed
   * size high-water mark or 0, shown(side, tick) → displayed size }.
   */
  trade(time, tick, size, side, aggressorId, passiveId, book, extremes, tradeId = '') {
    if (time > this.now) this.now = time;
    const ref = tradeId && this.o.corrections !== false ? { tick, size, side, group: null, flow: null, order: null } : null;
    if (ref) { this.refs.delete(tradeId); this.refs.set(tradeId, ref); if (this.refs.size > REF_KEEP) this.refs.delete(this.refs.keys().next().value); }
    // --- sweep grouping
    const key = aggressorId ? 'a' + aggressorId : side ? 't' + time + ':' + side : '';
    if (this.group && this.group.key !== key) this.finishGroup();
    if (key) {
      const arrived = this.replay ? this.replay.receiveUs : performance.now(); // replay: recorded receive time (µs); live: wall clock (ms)
      if (!this.group) this.group = { key, time, side, first: tick, last: tick, lo: tick, hi: tick, size: 0, prints: 0, ticks: new Set(), high: extremes.high, low: extremes.low, arrived, byTick: new Map(), signal: null };
      const g = this.group; g.size += size; g.prints++; g.last = tick; g.ticks.add(tick); if (tick < g.lo) g.lo = tick; if (tick > g.hi) g.hi = tick; g.arrived = arrived;
      g.byTick.set(tick, (g.byTick.get(tick) || 0) + size); if (ref) ref.group = g;
    }
    if (!side) return;
    // --- iceberg via passive order id
    if (passiveId) {
      let r = this.orders.get(passiveId);
      if (!r) this.orders.set(passiveId, r = { tick, side: -side, filled: 0, peak: 0, reloads: 0, readds: 0, last: time, signal: null, gone: 0 });
      r.filled += size; r.last = time; r.tick = tick; r.peak = Math.max(r.peak, book.peak(passiveId));
      if (ref) ref.order = r;
      if (r.chain) { r.chain.filled += size; if (r.chain.signal) { this.resize(r.chain.signal, r.chain.filled); this.touch(r.chain.signal); } }
      this.checkIceberg(r, passiveId, time);
      if (this.o.synthetic) this.synthFill(r, passiveId, time);
    }
    // --- absorption: passive side = opposite of aggressor; level key by side and tick
    const levelKey = tick * 2 + (side > 0 ? 1 : 0);
    // Trading through a level breaks it: a buy at tick T breaks ask levels below T.
    for (const [k, f] of this.flows) {
      const broke = side > 0 ? (f.side > 0 && tick > f.tick) : (f.side < 0 && tick < f.tick);
      const stale = time - f.start > this.o.absorptionWindowUs;
      if (broke || stale) { if (broke && f.signal) { f.signal.detail.broken = true; this.touch(f.signal); } this.flows.delete(k); }
    }
    let f = this.flows.get(levelKey);
    if (!f) this.flows.set(levelKey, f = { tick, side, start: time, volume: 0, prints: 0, shown: book.shown(side > 0 ? 1 : 0, tick), signal: null });
    f.volume += size; f.prints++; if (ref) ref.flow = f;
    if (!f.signal && f.volume >= this.absorptionThreshold()) {
      // side reported as the absorbing (passive) direction: buy absorption = sellers absorbed at the bid.
      f.signal = this.emit('absorption', time, tick, -side, f.volume, { shown: f.shown, prints: f.prints, windowUs: this.o.absorptionWindowUs, broken: false, threshold: this.absorptionThreshold() });
    } else if (f.signal) { this.resize(f.signal, f.volume); f.signal.detail.prints = f.prints; this.touch(f.signal); }
  }
  /** MBO lifecycle event for the order `id` (kind add/change/delete). */
  orderEvent(kind, id, order, previous, time) {
    if (time > this.now) this.now = time;
    if (kind === 'add' && this.o.synthetic) this.synthAdd(id, order, time);
    const r = this.orders.get(id); if (!r) return;
    if (kind === 'delete') { r.gone = time; return; }
    // Re-added after removal, or displayed size increased in place, after being filled.
    const sameLevel = kind === 'change' && previous && order.tick === previous.tick;
    // Queue priority only resets when displayed size grows (or price changes): after a fill
    // at the same price that is a replenishment even when the new tranche is smaller.
    const readd = kind === 'add' && !!r.gone;
    const replenished = readd || (sameLevel && (order.size > previous.size || (order.priority && order.priority !== previous.priority)));
    if (replenished && r.filled > 0) { r.reloads++; if (readd) r.readds = (r.readds || 0) + 1; r.gone = 0; r.last = time; this.checkIceberg(r, id, time); }
  }
  checkIceberg(r, id, time) {
    const hidden = r.peak > 0 && r.filled > r.peak;
    if (!hidden && r.reloads < 1) return;
    if (r.filled < this.o.icebergMinFilled) return;
    const readds = r.readds || 0, refills = r.reloads - readds, basis = hidden || refills > 0 ? 'native' : 'unclassified';
    if (!r.signal) r.signal = this.emit('iceberg', time, r.tick, r.side, r.filled, { shown: r.peak, reloads: r.reloads, order: id, basis, overfill: hidden, refills, readds });
    else { const d = r.signal.detail; this.resize(r.signal, r.filled); d.reloads = r.reloads; d.shown = r.peak; d.overfill = !!d.overfill || hidden; d.basis = d.basis === 'native' || basis === 'native' ? 'native' : 'unclassified'; d.refills = refills; d.readds = readds; this.touch(r.signal); }
  }
  finishGroup() {
    const g = this.group; this.group = null; if (!g) return;
    g.done = true;
    if (g.size > 0) { const b = Math.min(HIST - 1, g.size); this.hist[b]++; this.histN++; }
    if (g.ticks.size >= this.o.sweepLevels) {
      const stopRun = this.takesExtreme(g);
      g.signal = this.emit('sweep', g.time, g.last, g.side, g.size, { from: g.first, to: g.last, levels: g.ticks.size, prints: g.prints, stopRun, grouping: g.key[0] === 'a' ? 'order-id' : 'time-side' });
    }
  }
  /** Whether a sweep group trades stopRunTicks beyond the session high (buy) / low (sell) known before it. */
  takesExtreme(g) {
    const k = this.o.stopRunTicks ?? 1;
    return g.side > 0 ? (g.high != null && g.hi >= g.high + k) : (g.low != null && g.lo <= g.low - k);
  }

  // ---- corrections (rules v3) -------------------------------------------------------------------
  /**
   * A trade cancel (`cancel` true) or correction (new tick, size, side) of the print named `tradeId`, applied at data time
   * `atUs` (≥ the data clock). Returns the signals revised or withdrawn.
   */
  correct(tradeId, cancel, tick, size, side, atUs = 0) {
    const ref = this.refs.get(tradeId); if (!ref) return [];
    const at = Math.max(this.now, atUs || 0), out = new Set(), was = { tick: ref.tick, size: ref.size, side: ref.side };
    const now = cancel ? { tick: ref.tick, size: 0, side: ref.side } : { tick, size, side };
    Object.assign(ref, now);
    const g = ref.group;
    if (g) {
      const take = (k, q) => { const v = (g.byTick.get(k) || 0) + q; if (v > 0) g.byTick.set(k, v); else g.byTick.delete(k); };
      take(was.tick, -was.size); if (now.size > 0 && now.side === g.side) take(now.tick, now.size);
      g.size = 0; for (const v of g.byTick.values()) g.size += v;
      g.ticks = new Set(g.byTick.keys()); if (g.ticks.size) { g.lo = Math.min(...g.ticks); g.hi = Math.max(...g.ticks); }
      if (g.signal) {
        const s = g.signal, d = s.detail, ok = g.ticks.size >= this.o.sweepLevels && g.size > 0;
        d.levels = g.ticks.size; if (ok) { d.from = g.side > 0 ? g.lo : g.hi; d.to = g.side > 0 ? g.hi : g.lo; }
        if (d.stopRun && ok && !this.takesExtreme(g) && d.stopRunWithdrawn == null) d.stopRunWithdrawn = at;
        else if (d.stopRun && ok && this.takesExtreme(g)) d.stopRunWithdrawn = null;
        this.revise(s, g.size, ok, at, tradeId); out.add(s);
      }
    }
    const f = ref.flow;
    if (f) {
      f.volume -= was.size; if (now.size > 0 && now.tick === f.tick && now.side === f.side) f.volume += now.size;
      if (f.signal) { const ok = f.volume >= (f.signal.detail.threshold ?? 0) && f.volume > 0; this.revise(f.signal, Math.max(0, f.volume), ok, at, tradeId); out.add(f.signal); }
    }
    const r = ref.order;
    if (r) {
      r.filled -= was.size; if (now.size > 0) r.filled += now.size; if (r.filled < 0) r.filled = 0;
      if (r.signal) {
        const hidden = r.peak > 0 && r.filled > r.peak, ok = (hidden || r.reloads >= 1) && r.filled >= this.o.icebergMinFilled;
        if (!hidden && r.signal.detail.overfill && r.reloads < 1) r.signal.detail.overfill = false;
        this.revise(r.signal, r.filled, ok, at, tradeId); out.add(r.signal);
      }
      if (r.chain?.signal) { const c = r.chain; c.filled += (now.size || 0) - was.size; this.revise(c.signal, Math.max(0, c.filled), c.filled >= this.o.icebergMinFilled, at, tradeId); out.add(c.signal); }
    }
    return [...out];
  }
  /** Record a correction's effect on signal `s`: revised to `size` while it still qualifies (`ok`), else withdrawn. */
  revise(s, size, ok, at, tradeId) {
    if (!this.byId.has(s.id)) return; // dropped from the kept list
    const d = s.detail; (d.corrections ||= []).push(tradeId); if (d.corrections.length > 32) d.corrections.splice(0, d.corrections.length - 32);
    if (ok) {
      if (s.withdrawn != null) { (s.revisions ||= []).push([s.withdrawn, 0], [at, size]); s.withdrawn = null; } // reinstated: its withdrawal stays in the record
      else if (size !== s.size || !(s.revisions || []).length) (s.revisions ||= []).push([at, size]);
      s.size = size; d.status = 'revised (correction)';
    } else if (s.withdrawn == null) { s.withdrawn = at; d.status = 'withdrawn (correction)'; }
    if ((s.revisions || []).length > HIST_KEEP) s.revisions.splice(0, s.revisions.length - HIST_KEEP);
    this.revised++; this.touch(s);
  }

  // ---- synthetic icebergs (rules v3; DEFINITIONS #td-synthetic-iceberg) -----------------------------
  /** A fill on order r: when it brings the order's fills to its displayed size, the order is "filled out" at this price. */
  synthFill(r, id, time) {
    if (!(r.peak > 0) || r.filled < r.peak || r.out) return;
    r.out = time; this.levels.set(r.side + ':' + r.tick, { id, at: time, peak: r.peak, chain: r.chain || null });
  }
  /** A new order: a NEW id at a level whose last order filled out within synthWindowUs, with a similar size, joins its chain. */
  synthAdd(id, order, time) {
    const side = order.side ? -1 : 1; // book side 0 bid (passive buyer: +1), 1 ask (−1)
    const key = side + ':' + order.tick, l = this.levels.get(key); if (!l) return;
    this.levels.delete(key);
    if (l.id === id || this.orders.get(id)?.filled) return; // the same id (native refill / re-add) or a known order
    if (time - l.at > this.o.synthWindowUs || order.size < this.o.synthMinRatio * l.peak || order.size > this.o.synthMaxRatio * l.peak) return;
    const prev = this.orders.get(l.id); if (!prev) return;
    const chain = l.chain || (prev.chain = { ids: [l.id], filled: prev.filled, reloads: 0, side, tick: order.tick, signal: null, first: prev.last });
    chain.ids.push(id); if (chain.ids.length > 64) chain.ids.splice(1, 1); chain.reloads++;
    // The new order is tracked from now: its fills add to the chain (synthFill / trade).
    let r = this.orders.get(id); if (!r) this.orders.set(id, r = { tick: order.tick, side, filled: 0, peak: order.size, reloads: 0, readds: 0, last: time, signal: null, gone: 0 });
    r.chain = chain;
    if (!chain.signal && chain.reloads >= this.o.synthMinReloads && chain.filled >= this.o.icebergMinFilled)
      chain.signal = this.emit('iceberg', time, order.tick, side, chain.filled, { shown: l.peak, reloads: chain.reloads, order: id, orders: chain.ids.slice(), basis: 'synthetic', overfill: false, refills: 0, readds: 0 });
    else if (chain.signal) { const d = chain.signal.detail; d.reloads = chain.reloads; d.orders = chain.ids.slice(); d.order = id; this.touch(chain.signal); }
  }
  /** Called on every live flush: close an aggressive order that has stopped printing; prune state. (Replay: replayTime.) */
  idle(nowUs) {
    if (this.group && performance.now() - this.group.arrived > 25) this.finishGroup();
    this.pruneOrders(nowUs);
  }
  pruneOrders(nowUs) {
    if (this.orders.size > 20000) for (const [id, r] of this.orders) if (nowUs - r.last > 120e6 && !r.signal || nowUs - r.last > 900e6) this.orders.delete(id);
  }
  drain() { const out = []; for (const id of this.dirty) { const s = this.byId.get(id); if (s) out.push(s); } this.dirty.clear(); return out; }
  snapshot() { return this.list.slice(); }
}
