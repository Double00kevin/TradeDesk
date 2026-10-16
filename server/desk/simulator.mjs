// Offline market simulator that speaks the exact bridge protocol (same JSON arrays the
// C# Rithmic bridge writes). It drives the whole desk pipeline when no live feed is
// connected, powers the throughput tests, and is always labelled SIMULATED in the UI.
//
// Model: a latent fair value random walk with volatility regimes; liquidity providers
// post and cancel limit orders around the touch (occasional large "walls" and icebergs);
// aggressive orders arrive as a Poisson process with heavy-tailed sizes and a side bias
// toward fair value, matching against the order book in price/time priority. Market-by-
// order, market-by-price (top 10 levels, as CME publishes), best bid/offer and trades
// with aggressor side are all derived from that single book, so they are mutually
// consistent by construction.

import { PRODUCTS, makeInstrument } from '../../src/core/instrument.mjs';
import { black76Price } from '../../src/core/gex.mjs';

/** Small deterministic PRNG (mulberry32) so tests are reproducible. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const START_PRICES = { ES: 6486, MES: 6486, NQ: 24310, MNQ: 24310, RTY: 2480, YM: 46200, CL: 61.5, MCL: 61.5, NG: 3.1, GC: 2650, MGC: 2650, SI: 31.2, HG: 4.45, ZN: 112.5, ZB: 117.25, ZF: 108.25, ZT: 104.25, '6E': 1.0875, '6J': 0.0067, '6B': 1.275, BTC: 98000, FDAX: 23950, FESX: 5380, FGBL: 131.2 };
/** Approximate messages per second per product (very liquid → busy). */
const ACTIVITY = { ES: 1.0, NQ: 1.0, MES: 0.4, MNQ: 0.5, CL: 0.7, GC: 0.5, ZN: 0.4, '6E': 0.4 };

function niceStep(x) { const p = 10 ** Math.floor(Math.log10(x)), m = x / p; return (m < 1.5 ? 1 : m < 3.5 ? 2.5 : m < 7.5 ? 5 : 10) * p; }

export const SIM_CONTRACTS = ['ESZ6', 'NQZ6', 'MESZ6', 'MNQZ6', 'RTYZ6', 'YMZ6', 'CLZ6', 'NGZ6', 'GCZ6', 'SIZ6', 'HGZ6', 'ZNZ6', 'ZBZ6', '6EZ6', '6JZ6', 'BTCZ6'];

class SimInstrument {
  constructor(exchange, symbol, seed, now) {
    this.inst = makeInstrument(exchange, symbol);
    this.key = exchange + ':' + symbol;
    const root = this.inst.root;
    this.random = rng(seed);
    this.activity = ACTIVITY[root] ?? 0.3;
    this.fair = Math.round((START_PRICES[root] ?? 100) / this.inst.tickSize);
    this.vol = 0.35; this.regimeUntil = 0;
    this.orders = new Map(); // id -> {side, tick, size, priority, iceberg, display}
    this.ids = []; this.pos = new Map(); // dense id list for O(1) random selection
    this.levels = [new Map(), new Map()]; // side -> tick -> [ids in priority order]
    this.totals = [new Map(), new Map()]; // side -> tick -> resting size
    this.nextId = 1; this.priority = 1;
    this.mbp = [new Map(), new Map()]; // published top-10 snapshot
    this.time = now; this.emitBook = true; this.volume = 0; this.buy = 0; this.sell = 0;
    this.open = null; this.high = null; this.low = null; this.last = null;
    this.target = 1600; // resting orders the providers try to maintain
    for (let i = 0; i < this.target; i++) this.provide(true);
  }
  gauss() { let u = 0, v = 0; while (!u) u = this.random(); while (!v) v = this.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  // Best prices are cached and invalidated only when a level appears or disappears.
  bestBid() {
    if (this.cacheBid === undefined) { let b = -Infinity; for (const t of this.levels[0].keys()) if (t > b) b = t; this.cacheBid = b === -Infinity ? null : b; }
    return this.cacheBid;
  }
  bestAsk() {
    if (this.cacheAsk === undefined) { let a = Infinity; for (const t of this.levels[1].keys()) if (t < a) a = t; this.cacheAsk = a === Infinity ? null : a; }
    return this.cacheAsk;
  }
  levelChanged(side) { if (side) this.cacheAsk = undefined; else this.cacheBid = undefined; }
  /** Up to `count` populated levels walking outward from the touch. */
  top(side, count) {
    const best = side ? this.bestAsk() : this.bestBid(), out = [];
    if (best == null) return out;
    const levels = this.levels[side];
    for (let t = best, guard = 0; out.length < count && guard < 2000; guard++, t += side ? 1 : -1) if (levels.has(t)) out.push(t);
    return out;
  }
  price(tick) { return Number((tick * this.inst.tickSize).toFixed(this.inst.priceDecimals + 2)); }
  levelSize(side, tick) { const ids = this.levels[side].get(tick); if (!ids) return [0, 0]; return [this.totals[side].get(tick) || 0, ids.length]; }
  /** Incremental resting size per level (avoids summing orders on every publish). */
  adjust(side, tick, delta) { const m = this.totals[side], v = (m.get(tick) || 0) + delta; if (v) m.set(tick, v); else m.delete(tick); }

  /** Post a passive order. During warm-up no messages are emitted. */
  provide(silent, out) {
    const side = this.random() < 0.5 ? 0 : 1;
    const bid = this.bestBid(), ask = this.bestAsk();
    const fair = Math.round(this.fair);
    // Anchor at the touch; providers lean toward fair value but never cross the book.
    let anchor = side ? (ask ?? fair + 1) : (bid ?? fair - 1);
    if (side && bid != null) anchor = Math.max(bid + 1, Math.min(anchor, Math.max(fair, bid + 1)));
    if (!side && ask != null) anchor = Math.min(ask - 1, Math.max(anchor, Math.min(fair, ask - 1)));
    const distance = Math.min(60, Math.floor(-Math.log(1 - this.random()) * 9));
    const tick = side ? anchor + distance : anchor - distance;
    let size = Math.max(1, Math.round(Math.exp(this.gauss() * 0.9 + 1.2)));
    if (distance > 6 && this.random() < 0.015) size = 150 + Math.floor(this.random() * 900); // wall
    const iceberg = distance < 3 && this.random() < 0.01 ? 20 + Math.floor(this.random() * 200) : 0;
    const shown = iceberg ? Math.min(size, 10) : size;
    const id = 'S' + this.nextId++, order = { side, tick, size: shown, priority: this.priority++, iceberg, display: shown };
    this.orders.set(id, order); this.pos.set(id, this.ids.length); this.ids.push(id);
    let list = this.levels[side].get(tick); if (!list) { this.levels[side].set(tick, list = []); this.levelChanged(side); } list.push(id);
    this.adjust(side, tick, order.size);
    if (!silent && this.emitBook) out.push(['D', this.key, 'N', side ? 'A' : 'B', this.price(tick), order.size, id, String(order.priority), null, this.time, 'U']);
  }
  remove(id, out, kind = 'X') {
    const o = this.orders.get(id); if (!o) return;
    this.orders.delete(id); this.adjust(o.side, o.tick, -o.size);
    const at = this.pos.get(id), last = this.ids.pop();
    if (last !== id) { this.ids[at] = last; this.pos.set(last, at); }
    this.pos.delete(id);
    const list = this.levels[o.side].get(o.tick); const i = list.indexOf(id); list.splice(i, 1); if (!list.length) { this.levels[o.side].delete(o.tick); this.levelChanged(o.side); }
    if (kind === 'X' && this.emitBook) out.push(['D', this.key, 'X', o.side ? 'A' : 'B', this.price(o.tick), -1, id, String(o.priority), null, this.time, 'U']);
  }
  cancel(out) {
    if (!this.ids.length) return;
    // Prefer orders far from the touch (stale) by sampling two and taking the farther.
    const bid = this.bestBid() ?? this.fair, ask = this.bestAsk() ?? this.fair;
    const pick = () => this.ids[Math.floor(this.random() * this.ids.length)];
    const away = id => { const o = this.orders.get(id); return o.side ? o.tick - ask : bid - o.tick; };
    let id = pick(); const other = pick(); if (away(other) > away(id)) id = other;
    const o = this.orders.get(id);
    if (o.size > 2 && this.random() < 0.3) { // partial cancel → change
      const before = o.size; o.size = Math.max(1, Math.floor(o.size * this.random())); this.adjust(o.side, o.tick, o.size - before);
      if (this.emitBook) out.push(['D', this.key, 'C', o.side ? 'A' : 'B', this.price(o.tick), o.size, id, String(o.priority), this.price(o.tick), this.time, 'U']);
    } else this.remove(id, out);
  }
  aggress(out) {
    const bid = this.bestBid(), ask = this.bestAsk(); if (bid == null || ask == null) return;
    const mid = (bid + ask) / 2;
    const buyProbability = 0.5 + Math.max(-0.35, Math.min(0.35, (this.fair - mid) * 0.18));
    const buy = this.random() < buyProbability;
    let qty = Math.max(1, Math.round(Math.exp(this.gauss() * 1.1 + 0.6)));
    if (this.random() < 0.004) qty = 80 + Math.floor(this.random() * 600); // sweep
    const side = buy ? 1 : 0; // resting side consumed
    const aggressorId = 'A' + this.nextId++;
    while (qty > 0) {
      const touch = buy ? this.bestAsk() : this.bestBid(); if (touch == null) break;
      const list = this.levels[side].get(touch), id = list[0], o = this.orders.get(id);
      const fill = Math.min(qty, o.size);
      out.push(['T', this.key, 'U', this.time, this.price(touch), fill, buy ? 'B' : 'S', aggressorId, id, '', this.time + 300, this.buy + (buy ? fill : 0), this.sell + (buy ? 0 : fill), 0]);
      this.volume += fill; if (buy) this.buy += fill; else this.sell += fill;
      this.last = touch; this.high = this.high == null ? touch : Math.max(this.high, touch); this.low = this.low == null ? touch : Math.min(this.low, touch); this.open ??= touch;
      qty -= fill; o.size -= fill; this.adjust(o.side, o.tick, -fill);
      if (o.size === 0) {
        if (o.iceberg > 0) { // reload: same order id refreshes displayed size at the back of the queue
          const reload = Math.min(o.display, o.iceberg); o.iceberg -= reload; o.size = reload; o.priority = this.priority++; this.adjust(o.side, o.tick, reload);
          list.shift(); list.push(id);
          if (this.emitBook) out.push(['D', this.key, 'C', o.side ? 'A' : 'B', this.price(o.tick), o.size, id, String(o.priority), this.price(o.tick), this.time, 'U']);
        } else this.remove(id, out);
      } else if (this.emitBook) out.push(['D', this.key, 'C', o.side ? 'A' : 'B', this.price(o.tick), o.size, id, String(o.priority), this.price(o.tick), this.time, 'U']);
      if (this.random() < 0.15 && qty > 0) break; // limit price reached
    }
    // Push fair value a little in the direction of aggression (impact).
    this.fair += buy ? 0.05 : -0.05;
  }
  /** Top-10 market-by-price diff → Q lines, plus BB lines when the touch changes. */
  publishDepth(out) {
    const groups = [];
    for (const side of [0, 1]) {
      const now = new Map(this.top(side, 10).map(t => [t, this.levelSize(side, t)]));
      const prev = this.mbp[side];
      for (const [t, [size, count]] of now) { const p = prev.get(t); if (!p || p[0] !== size || p[1] !== count) groups.push([side, t, size, count]); }
      for (const t of prev.keys()) if (!now.has(t)) groups.push([side, t, 0, 0]);
      this.mbp[side] = now;
    }
    groups.forEach((g, i) => {
      const upd = groups.length === 1 ? 'S' : i === 0 ? 'B' : i === groups.length - 1 ? 'E' : 'M';
      out.push(['Q', this.key, g[0] ? 'A' : 'B', this.price(g[1]), g[2], g[3], 0, upd, 'U', this.time]);
    });
    const bid = this.bestBid(), ask = this.bestAsk();
    if (bid !== this.lastBid || this.levelSize(0, bid)[0] !== this.lastBidSize) { this.lastBid = bid; this.lastBidSize = this.levelSize(0, bid)[0]; out.push(['BB', this.key, 'B', bid == null ? null : this.price(bid), this.lastBidSize, this.levelSize(0, bid)[1], 0, this.time, 'U']); }
    if (ask !== this.lastAsk || this.levelSize(1, ask)[0] !== this.lastAskSize) { this.lastAsk = ask; this.lastAskSize = this.levelSize(1, ask)[0]; out.push(['BB', this.key, 'A', ask == null ? null : this.price(ask), this.lastAskSize, this.levelSize(1, ask)[1], 0, this.time, 'U']); }
  }
  /** One market event at simulated time `time` (µs). */
  step(time, out) {
    this.time = time;
    if (time > this.regimeUntil) { this.vol = [0.15, 0.35, 0.8, 1.6][Math.floor(this.random() * 4)]; this.regimeUntil = time + (20 + this.random() * 200) * 1e6; }
    this.fair += this.gauss() * this.vol * 0.25;
    const r = this.random(), pressure = this.ids.length / this.target; // >1 means too many resting orders
    const provideP = 0.45 / pressure, cancelP = 0.38 * pressure;
    if (r < provideP / (provideP + cancelP + 0.16)) this.provide(false, out);
    else if (r < (provideP + cancelP) / (provideP + cancelP + 0.16)) this.cancel(out);
    else this.aggress(out);
    // Keep the touch populated and stop the fair value from running away from the book.
    const bid = this.bestBid(), ask = this.bestAsk();
    if (bid == null || ask == null || ask - bid > 6) for (let i = 0; i < 6; i++) this.provide(false, out);
    if (bid != null && ask != null) this.fair = Math.min(Math.max(this.fair, bid - 8), ask + 8);
    if (this.emitBook) this.publishDepth(out);
  }
  imageLines() {
    const out = [], bids = [], asks = [];
    for (const side of [0, 1]) {
      const ticks = this.top(side, 10);
      for (const t of ticks) { const [s, c] = this.levelSize(side, t); (side ? asks : bids).push([this.price(t), s, c, 0]); }
      this.mbp[side] = new Map(ticks.map(t => [t, this.levelSize(side, t)]));
    }
    out.push(['QI', this.key, 0, this.time, bids, asks]);
    for (const [id, o] of this.orders) out.push(['D', this.key, 'I', o.side ? 'A' : 'B', this.price(o.tick), o.size, id, String(o.priority), null, this.time, 'I']);
    out.push(['DE', this.key, 0]);
    const bid = this.bestBid(), ask = this.bestAsk();
    out.push(['BB', this.key, 'B', this.price(bid), this.levelSize(0, bid)[0], this.levelSize(0, bid)[1], 0, this.time, 'I']);
    out.push(['BB', this.key, 'A', this.price(ask), this.levelSize(1, ask)[0], this.levelSize(1, ask)[1], 0, this.time, 'I']);
    return out;
  }
}

/**
 * Simulated source. Interface matches BridgeProcess: start(), stop(), send(command),
 * onLine(callback). Commands are the same objects the bridge accepts.
 */
export class Simulator {
  constructor({ seed = 1, rate = 600, historyHours = 3, clock = () => Date.now() * 1000, corrections = 0 } = {}) {
    this.seed = seed; this.rate = rate; this.historyHours = historyHours; this.clock = clock;
    // Synthetic trade corrections (testing the desk's TX/TR contract; not provider behaviour): with
    // corrections > 0, live trades carry trade ids and that fraction of them is later cancelled or
    // corrected, 2–90 s of simulated time after the trade.
    this.corrections = corrections; this.correctionRandom = rng(seed * 7919 + 17); this.nextTradeId = 1; this.scheduled = [];
    this.instruments = new Map(); this.listeners = new Set(); this.timer = null; this.state = 'stopped';
    this.history = new Map(); // key -> trade lines produced before subscription (session history)
    this.options = new Map(); this.optionSubs = new Set(); this.built = new Map(); this.lastOptionPublish = 0; // simulated options on futures
  }
  /**
   * Simulated option chain on a future: three expirations (today 15:00 CT when a weekday,
   * next Friday, last business day of next month), strikes around the price, a volatility
   * skew, and open interest concentrated near round strikes (puts below, calls above).
   */
  chain(key, sim, nowUs) {
    const [exchange, underlying] = key.split(':'), F = sim.fair * sim.inst.tickSize, nowMs = nowUs / 1000;
    const step = { ES: 5, MES: 5, NQ: 25, MNQ: 25, RTY: 5, YM: 50, CL: 0.5, GC: 5, SI: 0.25, ZN: 0.25, ZB: 0.5, '6E': 0.0025 }[sim.inst.root] ?? niceStep(F * 0.0025);
    const at15ct = d => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 20, 0); // 15:00 CDT (≈ CT; DST-insensitive for simulation)
    const today = new Date(nowMs), expiries = [];
    if (today.getUTCDay() >= 1 && today.getUTCDay() <= 5 && at15ct(today) > nowMs) expiries.push(at15ct(today));
    const fri = new Date(nowMs); do fri.setUTCDate(fri.getUTCDate() + 1); while (fri.getUTCDay() !== 5); expiries.push(at15ct(fri));
    const eom = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 2, 0)); while (eom.getUTCDay() === 0 || eom.getUTCDay() === 6) eom.setUTCDate(eom.getUTCDate() - 1); expiries.push(at15ct(eom));
    const random = rng([...key].reduce((h, c) => (h * 29 + c.charCodeAt(0)) >>> 0, 11)), rows = [];
    const center = Math.round(F / step) * step;
    for (const exp of expiries) {
      const ymd = new Date(exp).toISOString().slice(0, 10).replace(/-/g, '');
      for (let i = -50; i <= 50; i++) {
        const K = Number((center + i * step).toFixed(6)); if (K <= 0) continue;
        for (const pc of ['C', 'P']) {
          const symbol = underlying + ' ' + ymd.slice(2) + ' ' + pc + String(K), m = (K - F) / F;
          const round = Math.abs(K / (step * 10) - Math.round(K / (step * 10))) < 1e-9 ? 3 : Math.abs(K / (step * 2) - Math.round(K / (step * 2))) < 1e-9 ? 1.5 : 1;
          const side = pc === 'C' ? (m > 0 ? 1.4 : 0.5) : (m < 0 ? 1.6 : 0.4);
          const oi = Math.round((300 + 9000 * Math.exp(-((m / 0.025) ** 2))) * round * side * (0.5 + random()));
          this.options.set(exchange + ':' + symbol, { underlying: key, putCall: pc, strike: K, expiry: exp, oi, vol: 0.16 - 0.9 * m + 3 * m * m });
          rows.push([exchange, symbol, sim.inst.description + ' ' + (pc === 'C' ? 'Call' : 'Put') + ' ' + K, sim.inst.root, 'Future Option', ymd, '15:00:00 America/Chicago', sim.inst.currency, sim.inst.pointValue, underlying, pc, K, 'true', exchange, symbol, 1, 1, '', '', null, null, null]);
        }
      }
    }
    return rows;
  }
  /** Quote/OI lines for a simulated option at the underlying's current fair value. */
  optionLines(key, nowUs, image) {
    const o = this.options.get(key), sim = this.instruments.get(o.underlying) || this.ensure(o.underlying, nowUs);
    const F = sim.fair * sim.inst.tickSize, T = Math.max(1e-6, (o.expiry - nowUs / 1000) / (365 * 86400e3));
    const price = black76Price(F, o.strike, T, Math.max(0.05, o.vol), 0, o.putCall === 'C'), tick = 0.05;
    const half = Math.max(tick, price * 0.02), bid = Math.max(0, Math.floor((price - half) / tick) * tick), ask = Math.ceil((price + half) / tick) * tick;
    const cb = image ? 'I' : 'U', out = [['BB', key, 'B', bid > 0 ? Number(bid.toFixed(2)) : null, bid > 0 ? 10 : 0, 1, 0, nowUs, cb], ['BB', key, 'A', Number(ask.toFixed(2)), 10, 1, 0, nowUs, cb]];
    if (image) out.push(['OI', key, o.oi, nowUs, 'I']);
    return out;
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  start() {
    if (this.timer) return;
    this.state = 'connected';
    this.emit(['S', 'connecting', 'manual-start', 'simulator']);
    this.emit(['AGG', 14]);
    this.emit(['S', 'connected', 'login-complete', 'simulated-feed']);
    this.lastTime = this.clock();
    this.timer = setInterval(() => this.pump(), 20);
  }
  stop() { clearInterval(this.timer); this.timer = null; this.state = 'stopped'; this.emit(['S', 'stopped', 'operator-stop', 'cleanup-returned']); }
  /** Generate events up to the current clock. */
  pump(until = this.clock()) {
    if (this.optionSubs.size && until - this.lastOptionPublish >= 1e6) { this.lastOptionPublish = until; for (const key of this.optionSubs) for (const l of this.optionLines(key, until, false)) this.emit(l); }
    if (!this.instruments.size) { this.lastTime = until; return; }
    for (const sim of this.instruments.values()) {
      const rate = this.rate * sim.activity;
      let t = sim.time;
      const out = [];
      while (true) {
        t += -Math.log(1 - sim.random()) / rate * 1e6 * (sim.vol > 1 ? 0.5 : 1);
        if (t > until) break;
        sim.step(Math.floor(t), out);
      }
      sim.time = until;
      for (const line of out) { if (this.corrections > 0 && line[0] === 'T') this.withTradeId(line, sim); this.emit(line); }
    }
    this.emitDueCorrections(until);
    this.lastTime = until;
  }
  /** Give a live simulated trade an id and, for a `corrections` fraction of trades, schedule a cancel or a correction. */
  withTradeId(line, sim) {
    const id = 'S' + this.nextTradeId++, r = this.correctionRandom; line[14] = id;
    if (r() >= this.corrections) return;
    const at = line[3] + Math.floor((2 + r() * 88) * 1e6), cancel = r() < 0.5;
    const fix = cancel ? ['TX', line[1], 'U', at, id, 'synthetic-bust', at + 300]
      : ['TR', line[1], 'U', at, id, Number((line[4] + (r() < 0.5 ? -1 : 1) * sim.inst.tickSize).toFixed(sim.inst.priceDecimals + 2)), Math.max(1, line[5] + (r() < 0.5 ? -1 : 1)), r() < 0.2 ? '' : line[6], 'synthetic-correction', at + 300];
    this.scheduled.push(fix); this.scheduled.sort((a, b) => a[3] - b[3]);
  }
  emitDueCorrections(until) { while (this.scheduled.length && this.scheduled[0][3] <= until) this.emit(this.scheduled.shift()); }
  ensure(key, now) {
    let sim = this.instruments.get(key) || this.built.get(key);
    if (sim) return sim;
    const [exchange, symbol] = key.split(':');
    const seed = [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, this.seed);
    // Pre-run the session so history requests return a realistic tape.
    const start = now - this.historyHours * 3600e6;
    sim = new SimInstrument(exchange, symbol, seed, start);
    const lines = []; let t = start; const rate = 120 * sim.activity;
    sim.emitBook = false;
    while (t < now) { t += -Math.log(1 - sim.random()) / rate * 1e6; const out = []; sim.step(Math.floor(Math.min(t, now)), out); for (const l of out) lines.push(l); }
    sim.emitBook = true; sim.time = now;
    this.history.set(key, lines); this.built.set(key, sim);
    return sim;
  }
  send(command) {
    const now = this.clock();
    const ack = (ok, error = '') => this.emit(['ACK', command.id || 0, command.op, ok, error]);
    switch (command.op) {
      case 'sub': {
        const key = command.ex + ':' + command.sym;
        if (this.options.has(key)) { this.optionSubs.add(key); ack(true); for (const l of this.optionLines(key, now, true)) this.emit(l); return; }
        if (!PRODUCTS[makeInstrument(command.ex, command.sym).root]) { ack(false, 'sdk-error-7'); return; }
        const fresh = !this.instruments.has(key);
        const sim = this.ensure(key, now);
        this.instruments.set(key, sim);
        ack(true);
        this.emit(this.refLine(command.id || 0, sim));
        this.emit(['INC', command.id || 0, key, 0, [[null, 'None', null, 'None', sim.inst.tickSize, sim.inst.priceDecimals]]]);
        if (fresh || true) for (const line of sim.imageLines()) this.emit(line);
        this.emit(['OP', key, sim.price(sim.open ?? sim.fair), now, 'I']);
        return;
      }
      case 'unsub': this.instruments.delete(command.ex + ':' + command.sym); this.optionSubs.delete(command.ex + ':' + command.sym); ack(true); return;
      case 'chain': {
        const key = command.ex + ':' + command.underlying;
        if (!PRODUCTS[makeInstrument(command.ex, command.underlying).root]) { ack(true); this.emit(['IU', command.id, 7, [], [], [], []]); return; }
        const sim = this.ensure(key, now); ack(true);
        const rows = this.chain(key, sim, now);
        this.emit(['IU', command.id, 0, [command.ex], [command.underlying], [...new Set(rows.map(r => r[5]))], rows]);
        return;
      }
      case 'trades': {
        const key = command.ex + ':' + command.sym;
        const sim = this.ensure(key, now);
        ack(true);
        for (const l of this.history.get(key) || []) { const h = l.slice(); h[2] = 'H'; h[13] = command.id; if (!command.start || h[3] >= command.start * 1e6) this.emit(h); }
        this.emit(['HTE', command.id, key, 0]);
        if (!this.instruments.has(key)) this.instruments.delete(key);
        return;
      }
      case 'bars': return this.bars(command, ack);
      case 'search': {
        ack(true);
        const term = (command.terms?.[0]?.term || '').toUpperCase();
        const rows = SIM_CONTRACTS.filter(s => s.startsWith(term) || makeInstrument('CME', s).description.toUpperCase().includes(term)).map(s => {
          const product = PRODUCTS[makeInstrument('CME', s).root];
          return this.refRow(makeInstrument(product.exchange, s));
        });
        this.emit(['SR', command.id, command.ex, 0, rows]);
        return;
      }
      case 'ref': { const sim = this.ensure(command.ex + ':' + command.sym, now); ack(true); this.emit(this.refLine(command.id, sim)); return; }
      case 'exchanges': ack(true); this.emit(['EX', command.id, 0, ['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX']]); return;
      case 'rebuild': { const sim = this.instruments.get(command.ex + ':' + command.sym); ack(Boolean(sim)); if (sim) for (const l of sim.imageLines()) this.emit(l); return; }
      default: ack(false, 'unsupported-in-simulator');
    }
  }
  refRow(inst) {
    const month = inst.symbol.slice(-2, -1), year = 2020 + Number(inst.symbol.slice(-1));
    const expiry = String(year) + String('FGHJKMNQUVXZ'.indexOf(month) + 1).padStart(2, '0') + '18';
    return [inst.exchange, inst.symbol, inst.description, inst.root, 'Future', expiry, '', inst.currency, inst.pointValue, '', '', null, 'true', inst.exchange, inst.symbol, 1, 1, '', '', null, null, null];
  }
  refLine(id, sim) { return ['REF', id, 0, this.refRow(sim.inst)]; }
  /** Synthetic minute/daily bars with aggressor profile for chart history. */
  bars(c, ack) {
    ack(true);
    const key = c.ex + ':' + c.sym, inst = makeInstrument(c.ex, c.sym);
    const random = rng([...key].reduce((h, ch) => (h * 33 + ch.charCodeAt(0)) >>> 0, 7));
    const minutes = c.type === 'minute' ? c.period || 1 : c.type === 'daily' ? 1440 : c.type === 'second' ? (c.period || 1) / 60 : 1;
    const startS = c.type === 'daily' ? Math.floor(Date.now() / 1000) - 120 * 86400 : c.start, endS = c.type === 'daily' ? Math.floor(Date.now() / 1000) : (c.end || Math.floor(Date.now() / 1000));
    const step = minutes * 60;
    // End the synthetic history where the simulated session begins so charts join seamlessly.
    const sim = this.instruments.get(key) || this.ensure(key, this.clock());
    const firstTrade = (this.history.get(key) || []).find(l => l[0] === 'T');
    const target = Math.round((firstTrade ? firstTrade[4] : sim.price(Math.round(sim.fair))) / inst.tickSize);
    const walk = [];
    let price = 0;
    for (let t = Math.floor(startS / step) * step; t < endS; t += step) {
      const day = new Date(t * 1000).getUTCDay(); if (c.type !== 'daily' && (day === 6 || (day === 0 && new Date(t * 1000).getUTCHours() < 22))) continue;
      const open = price, profile = []; let high = open, low = open, volume = 0, buy = 0, sell = 0, n = 0;
      const ticks = Math.max(2, Math.round(minutes * 6));
      for (let i = 0; i < ticks; i++) {
        price += Math.round((random() - 0.5) * 3 * Math.sqrt(minutes));
        high = Math.max(high, price); low = Math.min(low, price);
        const q = 1 + Math.floor(random() * 40 * Math.sqrt(minutes)), isBuy = random() < 0.5;
        volume += q; n++; if (isBuy) buy += q; else sell += q;
        let row = profile.find(r => r[0] === price); if (!row) profile.push(row = [price, 0, 0, 0, 0, 0, 0]);
        if (isBuy) { row[2] += q; row[5]++; } else { row[3] += q; row[6]++; }
      }
      walk.push({ t, open, high, low, close: price, volume, n, buy, sell, profile });
    }
    const shift = walk.length ? target - walk[walk.length - 1].close : 0;
    const p = x => Number(((x + shift) * inst.tickSize).toFixed(inst.priceDecimals + 2));
    for (const w of walk) {
      this.emit(['BAR', c.id, key, c.type, w.t * 1e6, (w.t + step) * 1e6, p(w.open), p(w.high), p(w.low), p(w.close), w.volume, w.n, w.buy, w.sell, null, null, c.type === 'daily' ? new Date(w.t * 1000).toISOString().slice(0, 10).replace(/-/g, '') : '',
        c.profile ? w.profile.sort((a, b) => a[0] - b[0]).map(r => [p(r[0]), r[1], r[2], r[3], r[4], r[5], r[6]]) : null]);
    }
    this.emit(['BARE', c.id, key, 0]);
  }
}
