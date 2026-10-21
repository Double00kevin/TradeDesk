// Options gamma (GEX) sources:
//
//   schwab  Schwab option chains (provider gamma and open interest) fetched by TradeDesk itself.
//           Stocks/ETFs get levels at their own strikes. NQ/MNQ and ES/MES get QQQ and SPY
//           levels projected the TTD-V2 way: futures price = ETF strike × (futures last / ETF last).
//   cme     Options on the future itself from the live feed (Rithmic, if the account carries CME
//           options data; the simulator offline): quotes + open interest, Black-76 implied
//           volatility and gamma.
//
// Both feed the same computation (src/core/gex.mjs, a verified port of TTD-V2's levels).

import { mkdir, readdir, readFile, writeFile, rename, rm, appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { computeGex, gexLevels, black76ImpliedVol, black76Gamma, selectNear, GEX_METHOD, chainContracts, packChain, unpackChain, nyDateOf } from '../../src/core/gex.mjs';
import { splitKey, makeInstrument } from '../../src/core/instrument.mjs';
import { tradingDate } from '../../src/core/session.mjs';
import { normaliseChain } from './schwab.mjs';

/** Futures charted with ETF options (TTD-V2 profiles NQ_FUTURES / ES_FUTURES). */
export const ETF_FOR_FUTURE = { NQ: 'QQQ', MNQ: 'QQQ', ES: 'SPY', MES: 'SPY' };
const YEAR_MS = 365 * 86400e3;

/** Assumed expiry time used only for the option model's time-to-expiry when the data gives a date without a time. */
export const ASSUMED_EXPIRY_TIME = '15:00 America/Chicago';
/**
 * Parse a Rithmic-style expiration ("YYYYMMDD", optional time). Returns
 * { date: 'YYYY-MM-DD', timeKnown, ms } or null. `date` is the expiry date itself and is what
 * days-to-expiry and 0DTE are counted from. `ms` (needed for Black-76's time to expiry) uses
 * the given time, or — when only a date is given — ASSUMED_EXPIRY_TIME, with timeKnown false
 * so the assumption is reported, never silent.
 */
export function parseExpiry(expiration, expirationTime) {
  const d = String(expiration || '').replace(/[^0-9]/g, '').slice(0, 8);
  if (d.length !== 8) return null;
  const y = +d.slice(0, 4), m = +d.slice(4, 6), day = +d.slice(6, 8);
  // A real calendar date only (20260230 is rejected, not rolled into March).
  const check = new Date(Date.UTC(y, m - 1, day));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== day) return null;
  const t = /(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?/.exec(String(expirationTime || ''));
  const hh = t ? +t[1] : 15, mm = t ? +t[2] : 0, ss = t && t[3] ? +t[3] : 0, frac = t && t[4] ? Math.round(Number('0.' + t[4]) * 1000) : 0;
  if (t && !(hh < 24 && mm < 60 && ss < 60)) return null; // a supplied time must be a real time
  const guess = Date.UTC(y, m - 1, day, hh, mm, ss, frac);
  const ms = t && /Z|UTC|GMT/i.test(String(expirationTime)) ? guess : guess - chicagoOffsetMinutes(guess) * 60e3;
  return { date: d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8), timeKnown: Boolean(t), ms };
}
/** Expiry instant (ms) — see parseExpiry; kept for callers that need only the model time. */
export function expiryMs(expiration, expirationTime) { return parseExpiry(expiration, expirationTime)?.ms ?? null; }
/** Whole calendar days from `fromDate` to `toDate` (both 'YYYY-MM-DD'): 0 = expires today. */
export function daysBetween(fromDate, toDate) { return Math.round((Date.parse(toDate + 'T00:00:00Z') - Date.parse(fromDate + 'T00:00:00Z')) / 86400e3); }
function chicagoOffsetMinutes(ms) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(ms / 60e3) * 60e3) / 60e3);
}
export const putCallOf = v => { const c = String(v || '').trim().toUpperCase()[0]; return c === 'C' ? 'CALL' : c === 'P' ? 'PUT' : null; };

/** Options-on-futures board for one futures market. */
export class OptionsBoard {
  constructor(service, marketId, { expirations = 2, strikes = 40, rate = 0, maxContracts = 240 } = {}) {
    this.service = service; this.marketId = marketId; this.o = { expirations, strikes, rate, maxContracts };
    const [source, key] = marketId.split('|'); this.source = source; this.key = key;
    this.contracts = new Map(); // option key → { ref, putCall, strike, expiry, bid, ask, last, settle, oi }
    this.state = 'idle'; this.reason = ''; this.result = null; this.version = 0; this.started = 0;
  }
  async start() {
    if (this.state === 'loading' || this.state === 'live') return;
    this.state = 'loading'; this.reason = 'requesting option chain'; this.started = Date.now();
    try {
      const market = this.service.markets.get(this.marketId);
      const spot = market ? this.spot(market) : null;
      const { exchange, symbol } = splitKey(this.key);
      this.cancelled = false;
      const chain = await this.service.request(this.source, { op: 'chain', ex: exchange, underlying: symbol }, 60000);
      if (this.cancelled) return; // released while the chain request was in flight
      const rows = (chain?.instruments || []).filter(r => putCallOf(r.putCall) && Number(r.strike) > 0);
      if (!rows.length) throw Error('no options listed for ' + symbol + ' (or not entitled)');
      const now = Date.now();
      const byExpiry = new Map();
      const expiryOf = new Map();
      for (const r of rows) { const e = parseExpiry(r.expiration, r.expirationTime); if (!e || e.ms < now) continue; const ms = e.ms; expiryOf.set(ms, e); if (!byExpiry.has(ms)) byExpiry.set(ms, []); byExpiry.get(ms).push(r); }
      const expiries = [...byExpiry.keys()].sort((a, b) => a - b).slice(0, this.o.expirations);
      const ref = spot ?? median(rows.map(r => Number(r.strike)));
      const chosen = [];
      for (const ms of expiries) {
        const list = byExpiry.get(ms), strikes = [...new Set(list.map(r => Number(r.strike)))].sort((a, b) => Math.abs(a - ref) - Math.abs(b - ref) || a - b).slice(0, this.o.strikes);
        for (const r of list) if (strikes.includes(Number(r.strike))) chosen.push({ r, ms });
      }
      chosen.sort((a, b) => Math.abs(Number(a.r.strike) - ref) - Math.abs(Number(b.r.strike) - ref));
      for (const { r, ms } of chosen.slice(0, this.o.maxContracts)) {
        const key = r.exchange + ':' + r.symbol;
        const e = expiryOf.get(ms);
        this.contracts.set(key, { symbol: r.symbol, putCall: putCallOf(r.putCall), strike: Number(r.strike), expiry: ms, expiryDate: e.date, expiryTimeKnown: e.timeKnown, multiplier: Number(r.pointValue) > 0 ? Number(r.pointValue) : null, bid: null, ask: null, last: null, settle: null, oi: null });
        this.service.sources.get(this.source).send({ op: 'sub', id: this.service.nextRequest++, ex: r.exchange, sym: r.symbol, depth: false, mbo: false });
      }
      this.state = 'live'; this.reason = `${this.contracts.size} options subscribed (${expiries.length} expirations)`;
    } catch (e) { if (!this.cancelled) { this.state = 'error'; this.reason = String(e.message || e); } }
  }
  stop() {
    this.cancelled = true;
    for (const key of this.contracts.keys()) { const { exchange, symbol } = splitKey(key); this.service.sources.get(this.source)?.send({ op: 'unsub', id: this.service.nextRequest++, ex: exchange, sym: symbol }); }
    this.contracts.clear(); this.state = 'idle';
  }
  /** Feed line for an option key. Returns true when consumed. */
  handle(key, line) {
    const c = this.contracts.get(key); if (!c) return false;
    switch (line[0]) {
      case 'BB': if (line[2] === 'B') c.bid = line[3]; else c.ask = line[3]; break;
      case 'T': case 'TC': if (line[2] !== 'H' && line[4] != null) c.last = line[4]; break;
      case 'OI': if (line[2] >= 0) c.oi = line[2]; break;
      case 'SP': if (line[2] != null) c.settle = line[2]; break;
    }
    this.dirty = true;
    return true;
  }
  spot(market) {
    const t = market.lastTick ?? market.center(); return t == null ? null : t * market.inst.tickSize;
  }
  compute(now = Date.now()) {
    const market = this.service.markets.get(this.marketId);
    if (this.state !== 'live' || !market) return this.result = this.status();
    const F = this.spot(market); if (!(F > 0)) return this.result = this.status('waiting for the underlying price');
    const contracts = []; let priced = 0, noOi = 0, noPrice = 0, noIv = 0, assumedTime = 0;
    const inst = market.inst, today = tradingDate(inst.exchange, now); // days to expiry count exchange dates, not hours
    for (const c of this.contracts.values()) {
      if (c.oi == null) { noOi++; continue; }
      const price = c.bid > 0 && c.ask > c.bid ? (c.bid + c.ask) / 2 : c.last > 0 ? c.last : c.settle > 0 ? c.settle : null;
      if (price == null) { noPrice++; continue; }
      const T = (c.expiry - now) / YEAR_MS; if (T <= 0) continue;
      const iv = black76ImpliedVol(price, F, c.strike, T, this.o.rate, c.putCall === 'CALL');
      if (iv == null) { noIv++; continue; }
      priced++; if (!c.expiryTimeKnown) assumedTime++;
      const dte = c.expiryDate ? Math.max(0, daysBetween(today, c.expiryDate)) : Math.max(0, Math.floor((c.expiry - now) / 86400e3));
      contracts.push({ putCall: c.putCall, strike: c.strike, gamma: black76Gamma(F, c.strike, T, iv, this.o.rate), openInterest: c.oi, dte, multiplier: c.multiplier ?? inst.pointValue, iv, expiration: c.expiryDate, symbol: c.symbol });
    }
    this.lastChain = contracts.length ? packChain({ source: 'cme', underlying: inst.symbol, spot: F, capturedAt: now, standardMultiplier: inst.pointValue, underlyingPointValue: inst.pointValue, gammaFrom: 'Black-76 from quotes, r=' + this.o.rate,
      contracts: contracts.map(c => ({ symbol: c.symbol, expiration: c.expiration, settlement: 'P', putCall: c.putCall, strike: c.strike, multiplier: c.multiplier, nonStandard: false, gamma: c.gamma, iv: c.iv, openInterest: c.openInterest, volume: null })) }) : null;
    if (!contracts.length) return this.result = this.status(`no priced options with open interest yet (${noOi} without OI, ${noPrice} without a price, ${noIv} without IV)`);
    const g = computeGex(contracts, F);
    return this.result = { market: this.marketId, source: 'cme', status: 'ok', label: inst.symbol + ' options (Black-76 from quotes)', reason: `${priced} options priced; ${noOi} without OI, ${noPrice} without price, ${noIv} unsolvable IV` + (assumedTime ? `; expiry time not in the data for ${assumedTime} (model assumes ${ASSUMED_EXPIRY_TIME})` : ''),
      computedAt: now, capturedAt: now, underlying: inst.symbol, spot: F, ratio: 1,
      method: { ...GEX_METHOD, greeks: 'Black-76 IV from quote mid (last/settlement fallback), r=' + this.o.rate, expiry: assumedTime ? `${assumedTime} option(s) list an expiry date without a time: days to expiry and 0DTE use the date; the model's time to expiry assumes ${ASSUMED_EXPIRY_TIME}` : 'expiry times from the data' },
      levels: gexLevels(g), profile: g.strikes.map(s => ({ ...s, price: s.strike })), totals: { call: g.totalCall, put: g.totalPut, net: g.netTotal }, contracts: this.contracts.size };
  }
  status(reason = this.reason) { return { market: this.marketId, source: 'cme', status: this.state === 'error' ? 'unavailable' : 'loading', reason, levels: [], profile: [] }; }
}
function median(xs) { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null; }

/** Schwab chain → result for `marketId`, levels mapped through `project`. */
export function schwabResult(marketId, chain, selected, { ratio = 1, basis = '', projectedTo = null, now = Date.now() } = {}) {
  const g = computeGex(selected.contracts, chain.spot);
  const project = x => x * ratio, ageMin = (now - chain.capturedAt) / 60e3;
  return { market: marketId, source: 'schwab', status: ageMin > 5 ? 'stale' : 'ok', label: chain.underlying + ' options (Schwab)' + (projectedTo ? ' → ' + projectedTo : ''),
    reason: `chain ${new Date(chain.capturedAt).toISOString().slice(11, 19)} UTC · ${selected.expirations.join(', ')} · ${basis}` + (chain.delayed ? ' · Schwab marks this chain delayed' : '') + (ageMin > 5 ? ` · ${Math.round(ageMin)} min old` : ''),
    computedAt: now, stamp: chain.capturedAt + ':' + ratio.toFixed(4), capturedAt: chain.capturedAt, underlying: chain.underlying, spot: chain.spot, ratio, projectedTo: projectedTo || chain.underlying,
    method: { ...GEX_METHOD, greeks: 'provider gamma and open interest (Schwab chain)', selection: 'nearest 2 expirations × 40 strikes within 45 days (TTD-V2 near2_40)', projection: projectedTo ? 'ETF strike × (futures last / ETF last)' : 'none' },
    levels: gexLevels(g, project), profile: g.strikes.map(s => ({ ...s, price: project(s.strike) })), totals: { call: g.totalCall, put: g.totalPut, net: g.netTotal }, contracts: selected.contracts.length };
}

/** Picks and refreshes the gamma source for each watched market. mode: 'auto' | 'schwab' | 'cme'. */
export class GexService {
  constructor(service, { rate = 0, chainMaxAgeMs = 60e3 } = {}) {
    this.service = service; this.boards = new Map(); this.watch = new Map(); this.results = new Map(); this.rate = rate;
    this.chains = new Map(); this.chainMaxAge = chainMaxAgeMs; this.ratios = new Map();
    this.captures = service.runtime ? new ChainStore(join(service.runtime, 'options-chains')) : null; this.captureError = null;
  }
  get schwab() { return this.service.sources.get('schwab'); }
  schwabReady() { return this.service.sourceStatus.schwab?.state === 'connected'; }
  /** Cached Schwab chain (refetched after chainMaxAge; one request per symbol at a time). */
  async chain(symbol) {
    let c = this.chains.get(symbol);
    if (c?.pending) return c.pending;
    if (c?.chain && Date.now() - c.at < this.chainMaxAge) return c;
    const pending = (async () => {
      const raw = await this.schwab.api.chain(symbol), received = Date.now();
      const chain = normaliseChain(raw, symbol, received), selected = selectNear(chain);
      const packed = packChain({ source: 'schwab', underlying: symbol, spot: chain.spot, last: chain.last, capturedAt: received, delayed: chain.delayed, gammaFrom: 'provider (Schwab chain)', contracts: chainContracts(chain) });
      if (this.captures) { // F14.13: keep every fetched chain with its as-of time (docs/OPTIONS.md §9)
        try { await this.captures.save(packed); this.captureError = null; } catch (e) { this.captureError = 'chain capture not saved: ' + String(e.message || e); }
      }
      if (!selected.contracts.length) throw Error('no usable contracts in the ' + symbol + ' chain');
      const entry = { chain, selected, packed, at: received }; this.chains.set(symbol, entry); return entry;
    })();
    this.chains.set(symbol, { ...(c || {}), pending });
    try { return await pending; } catch (e) { this.chains.set(symbol, { ...(c || {}), pending: null, error: String(e.message || e) }); throw e; }
    finally { const now = this.chains.get(symbol); if (now?.pending === pending) now.pending = null; }
  }
  unavailable(marketId, source, reason) { return { market: marketId, source, status: 'unavailable', reason, levels: [], profile: [] }; }
  async refresh(marketId, mode = 'auto') {
    const [source, key] = marketId.split('|'), { exchange, symbol } = splitKey(key), root = makeInstrument(exchange, symbol).root;
    if (source.startsWith('replay')) return this.publish(marketId, this.unavailable(marketId, 'none', 'no gamma source for replayed data'));
    const etf = exchange === 'US' ? symbol : ETF_FOR_FUTURE[root];
    const schwabFirst = mode === 'schwab' || (mode === 'auto' && etf && (exchange === 'US' || source === 'rithmic'));
    let schwabResultOrError = null;
    if (schwabFirst) {
      schwabResultOrError = await this.fromSchwab(marketId, exchange === 'US' ? null : symbol, etf);
      if (schwabResultOrError.status !== 'unavailable' || mode === 'schwab' || exchange === 'US') return this.publish(marketId, schwabResultOrError);
    }
    if (exchange === 'US' || !(source === 'rithmic' || source === 'sim')) return this.publish(marketId, schwabResultOrError || this.unavailable(marketId, 'none', 'no gamma source for this market'));
    // Options on the future itself (live feed or simulator).
    let board = this.boards.get(marketId);
    if (!board) { board = new OptionsBoard(this.service, marketId, { rate: this.rate }); this.boards.set(marketId, board); }
    if (board.state === 'idle' || (board.state === 'error' && Date.now() - board.started > 60e3)) void board.start().then(() => { if (this.boards.get(marketId) === board) void this.refresh(marketId, this.watch.get(marketId)?.mode || mode); });
    const cme = board.compute();
    if (schwabResultOrError && cme.status !== 'ok') return this.publish(marketId, { ...schwabResultOrError, reason: schwabResultOrError.reason + ' · options on ' + symbol + ': ' + cme.reason });
    return this.publish(marketId, cme);
  }
  /** Schwab chain for `etf`; projected onto `futuresSymbol` when charting a future. */
  async fromSchwab(marketId, futuresSymbol, etf) {
    if (!etf) return this.unavailable(marketId, 'schwab', 'Schwab options cover stocks and ETFs; only NQ/MNQ and ES/MES are projected from QQQ/SPY');
    if (!this.schwab || !this.schwabReady()) return this.unavailable(marketId, 'schwab', this.service.sourceStatus.schwab?.reason === 'login-needed' ? 'Schwab login needed — run TradeDesk.cmd schwab-login' : 'Schwab is not connected');
    let entry;
    try { entry = await this.chain(etf); } catch (e) { return this.unavailable(marketId, 'schwab', etf + ' chain: ' + String(e.message || e)); }
    if (!futuresSymbol) return schwabResult(marketId, entry.chain, entry.selected, { basis: 'levels at ' + etf + ' strikes' });
    const r = this.projection(marketId, etf, entry.chain);
    if (!r) return this.unavailable(marketId, 'schwab', 'waiting for a live ' + futuresSymbol + ' price to project ' + etf + ' levels');
    const root = makeInstrument(splitKey(marketId.split('|')[1]).exchange, futuresSymbol).root;
    if (this.captures && entry.ratioNoted?.[root] == null) { (entry.ratioNoted ||= {})[root] = r.ratio; void this.captures.noteRatio(etf, entry.chain.capturedAt, root, r.ratio, r.basis).catch(() => {}); }
    return schwabResult(marketId, entry.chain, entry.selected, { ratio: r.ratio, basis: r.basis, projectedTo: futuresSymbol });
  }
  /** Where a market's option chains come from: { etf, root, futures } (etf null when only options on the future apply). */
  underlyingOf(marketId) {
    const [, key] = marketId.split('|'), { exchange, symbol } = splitKey(key), root = makeInstrument(exchange, symbol).root;
    return { etf: exchange === 'US' ? symbol : ETF_FOR_FUTURE[root] || null, root, futures: exchange === 'US' ? null : symbol };
  }
  /**
   * Packed chain for the gamma panel's profiles (F14.01/F14.13). at = null → the chain behind the
   * current result (a replayed market: the capture at or before its last trade time); at = ms →
   * the latest stored capture at or before `at` (never a later one). Also lists recent captures.
   */
  async chainFor(marketId, at = null) {
    const { etf, root, futures } = this.underlyingOf(marketId), replay = marketId.startsWith('replay');
    const out = { underlying: etf, chain: null, ratio: null, ratioBasis: null, captures: [], asOf: at, note: '', captureError: this.captureError };
    if (at == null && replay) { const t = this.service.markets.get(marketId)?.stats?.lastTime; if (t > 0) { at = Math.floor(t / 1000); out.asOf = at; } else out.note = 'replay position unknown — choose a captured time'; }
    if (at == null) {
      const result = this.results.get(marketId);
      if (result?.source === 'cme') { const b = this.boards.get(marketId); out.chain = b?.lastChain ?? null; out.underlying = futures; out.ratio = 1; if (!out.chain) out.note = 'options on ' + futures + ': ' + (result.reason || 'no chain yet'); }
      else if (etf) { const e = this.chains.get(etf); out.chain = e?.packed ?? null; out.ratio = result?.source === 'schwab' ? result.ratio ?? 1 : futures ? null : 1; out.ratioBasis = result?.reason ?? null; if (!out.chain) out.note = result?.reason || 'no chain fetched yet'; }
      else out.note = result?.reason || 'no option chain for this market';
    } else if (etf && this.captures) {
      const found = await this.captures.at(etf, at);
      if (found) {
        out.chain = packChain(found);
        if (!futures) out.ratio = 1;
        else { const r = await this.captures.ratioFor(etf, found.capturedAt, root); if (r) { out.ratio = r.ratio; out.ratioBasis = r.basis + ' (recorded with this capture)'; } else out.note = 'no ' + root + '/' + etf + ' ratio was recorded with this capture — prices shown at ' + etf + ' strikes'; }
      } else out.note = 'no ' + etf + ' chain captured at or before ' + new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    } else out.note = etf ? 'no chain captures available' : 'chain captures cover Schwab chains only';
    if (etf && this.captures) out.captures = await this.captures.recent(etf, replay && at != null ? at : Date.now()).catch(() => []);
    return out;
  }
  /**
   * Futures/ETF ratio. Live when both last prices are fresh (≤ 15 s apart, ≤ 2 min old); else
   * the chain's underlying last with the futures last seen within 2 minutes of the chain; else
   * the last good ratio, labelled with its time.
   */
  projection(futuresId, etf, chain) {
    const markets = this.service.markets, fut = markets.get(futuresId), etfId = 'schwab|US:' + etf, e = markets.get(etfId);
    if (!e && this.schwabReady() && !this.adding?.has(etfId)) { (this.adding ||= new Set()).add(etfId); void this.service.addInstrument(etfId).catch(() => {}); }
    const price = m => Number((m.lastTick * m.inst.tickSize).toFixed(m.inst.priceDecimals)), nowUs = Date.now() * 1000, key = futuresId + '|' + etf;
    if (fut?.lastTick != null) {
      const tf = fut.stats.lastTime;
      if (e?.lastTick != null && Math.abs(tf - e.stats.lastTime) <= 15e6 && nowUs - Math.min(tf, e.stats.lastTime) <= 120e6) {
        const r = { ratio: price(fut) / price(e), basis: `live ratio ${(price(fut) / price(e)).toFixed(4)} = ${price(fut)} / ${etf} ${price(e)}`, at: Date.now() };
        this.ratios.set(key, r); return r;
      }
      if (chain.last > 0 && Math.abs(tf / 1000 - chain.capturedAt) <= 120e3) {
        const r = { ratio: price(fut) / chain.last, basis: `ratio ${(price(fut) / chain.last).toFixed(4)} = ${price(fut)} / ${etf} ${chain.last} (chain quote)`, at: Date.now() };
        this.ratios.set(key, r); return r;
      }
    }
    const old = this.ratios.get(key);
    return old ? { ratio: old.ratio, basis: old.basis.replace(/^(live )?ratio/, 'ratio from ' + new Date(old.at).toISOString().slice(11, 16) + ' UTC') } : null;
  }
  publish(marketId, result) {
    const prev = this.results.get(marketId);
    this.results.set(marketId, result);
    const stamp = r => r.stamp ?? r.computedAt;
    const changed = !prev || stamp(prev) !== stamp(result) || prev.status !== result.status || prev.reason !== result.reason;
    if (changed) for (const c of this.watch.get(marketId)?.clients || []) c.send({ t: 'gex', id: marketId, result });
    return result;
  }
  /** Route an option feed line; true when consumed. */
  handle(key, line) { for (const b of this.boards.values()) if (b.handle(key, line)) return true; return false; }
  add(client, marketId, mode) { let w = this.watch.get(marketId); if (!w) this.watch.set(marketId, w = { clients: new Set(), mode }); w.clients.add(client); w.mode = mode || w.mode; }
  remove(client, marketId) { const w = this.watch.get(marketId); if (!w) return; w.clients.delete(client); if (!w.clients.size) { this.watch.delete(marketId); const b = this.boards.get(marketId); if (b) { b.stop(); this.boards.delete(marketId); } } }
  dropClient(client) { for (const id of [...this.watch.keys()]) this.remove(client, id); }
  async tick() { for (const [id, w] of this.watch) await this.refresh(id, w.mode).catch(() => {}); }
  close() { for (const b of this.boards.values()) b.stop(); }
}

const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
const SAFE = /^[A-Z0-9$.\-]{1,16}$/;
/**
 * Stored option-chain captures (F14.13, docs/OPTIONS.md §9):
 * <root>/<SYMBOL>/<New York date>/<capturedAt>.json.gz (packed format v1) and ratios.jsonl
 * (futures/ETF projection ratios recorded with a capture). Days older than retentionDays go.
 */
export class ChainStore {
  constructor(root, { retentionDays = 30 } = {}) { this.root = root; this.retentionDays = retentionDays; this.pruned = new Map(); }
  dir(symbol, date) { if (!SAFE.test(symbol)) throw Error('bad symbol'); return join(this.root, symbol, date); }
  async save(packed) {
    const date = nyDateOf(packed.capturedAt), dir = this.dir(packed.underlying, date);
    await mkdir(dir, { recursive: true });
    const file = join(dir, packed.capturedAt + '.json.gz'), temp = file + '.tmp';
    await writeFile(temp, await gzipAsync(JSON.stringify(packed))); await rename(temp, file);
    if (this.pruned.get(packed.underlying) !== date) { this.pruned.set(packed.underlying, date); await this.prune(packed.underlying, date); }
    return file;
  }
  async dates(symbol) { try { return (await readdir(join(this.root, symbol))).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return []; } }
  async times(symbol, date) { try { return (await readdir(this.dir(symbol, date))).map(f => /^(\d+)\.json\.gz$/.exec(f)?.[1]).filter(Boolean).map(Number).sort((a, b) => a - b); } catch { return []; } }
  /** Latest capture at or before `at` (no future data), or null. */
  async at(symbol, at) {
    if (!SAFE.test(symbol)) return null;
    const day = nyDateOf(at);
    for (const date of (await this.dates(symbol)).filter(d => d <= day).reverse()) {
      const t = (await this.times(symbol, date)).filter(x => x <= at).pop();
      if (t != null) return this.load(symbol, t);
    }
    return null;
  }
  async load(symbol, capturedAt) { return unpackChain(JSON.parse(String(await gunzipAsync(await readFile(join(this.dir(symbol, nyDateOf(capturedAt)), capturedAt + '.json.gz')))))); }
  /** Capture times (at or before `at`) of the day of `at` and the previous stored day. */
  async recent(symbol, at) {
    if (!SAFE.test(symbol)) return [];
    const day = nyDateOf(at), out = [];
    for (const date of (await this.dates(symbol)).filter(d => d <= day).slice(-2)) out.push({ date, times: (await this.times(symbol, date)).filter(t => t <= at) });
    return out;
  }
  async noteRatio(symbol, capturedAt, root, ratio, basis) { const dir = this.dir(symbol, nyDateOf(capturedAt)); await mkdir(dir, { recursive: true }); await appendFile(join(dir, 'ratios.jsonl'), JSON.stringify({ capturedAt, root, ratio, basis }) + '\n'); }
  async ratioFor(symbol, capturedAt, root) {
    let text = ''; try { text = await readFile(join(this.dir(symbol, nyDateOf(capturedAt)), 'ratios.jsonl'), 'utf8'); } catch { return null; }
    for (const line of text.split('\n')) { try { const r = JSON.parse(line); if (r.capturedAt === capturedAt && r.root === root && r.ratio > 0) return r; } catch { /* partial line */ } }
    return null;
  }
  async prune(symbol, today) {
    const cutoff = nyDateOf(Date.parse(today + 'T12:00:00Z') - this.retentionDays * 86400e3);
    for (const date of await this.dates(symbol)) if (date < cutoff) await rm(join(this.root, symbol, date), { recursive: true, force: true });
  }
}
