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
import { optionExpiryMs, computeGex, gexLevels, black76ImpliedVol, black76Gamma, selectNear, GEX_METHOD, chainContracts, packChain, unpackChain, anchorChain, nyDateOf, selectChain, describeSelection, optionAnalytics, seriesSample, SERIES_FIELDS,
  futuresOptionCandidates, futureMonth, priceFuturesOptions, FOP_ROOT_FOR, FOP_PRODUCTS, zonedTimeMs } from '../../src/core/gex.mjs';
import { GEX_HEATMAP_VERSION, HEATMAP_BUCKET_MS, heatmapBuckets, captureTiles } from '../../src/core/gex-heatmap.mjs';
import { splitKey, makeInstrument, PRODUCTS } from '../../src/core/instrument.mjs';
import { tradingDate, rthWindow } from '../../src/core/session.mjs';
import { closeRatio } from './close-ratio.mjs';
import { normaliseChain, OPTION_SYMBOL } from './schwab.mjs';
import { backgroundTurn } from './turns.mjs';

const CT_CLOSE = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', hour12: true });
/** Futures charted with ETF options (TTD-V2 profiles NQ_FUTURES / ES_FUTURES). */
export const ETF_FOR_FUTURE = { NQ: 'QQQ', MNQ: 'QQQ', ES: 'SPY', MES: 'SPY' };
/**
 * Index option chains for ES/NQ: off unless settings.schwab.indexChains is true (Kevin, 2026-11-11: NQ converts from QQQ
 * and ES from SPY, always; before that the index chain was tried first, so the levels switched between index strikes with
 * no conversion and ETF strikes × the ratio). When turned on: tried first and used when the capability check
 * passes (an index quote within 5 % of the future, then a chain with usable contracts) — levels at index strikes, no ETF
 * ratio; otherwise the ETF route above, with the reason stated. A check that works stands for the New York date until the chain stops passing it; one that fails stands for INDEX_RETRY_MS.
 */
export const INDEX_FOR_FUTURE = { ES: '$SPX', MES: '$SPX', NQ: '$NDX', MNQ: '$NDX' };
/** Share of the selected index-chain contracts that must carry open interest for the index chain to be used. */
export const INDEX_MIN_OI_SHARE = 0.5;
/**
 * How long a failed index-chain check stands before it is tried again (a chain with no open interest overnight can have it in
 * regular hours). Also how long a chain that stops passing stays on the ETF route, so the levels do not change route with every
 * chain when the share sits near the line (October 22: 12 crossings in an hour). Retries run from 08:00 to 16:15 New York on a
 * weekday: each try saves a capture of about 130 KB.
 */
export const INDEX_RETRY_MS = 15 * 60e3;
const indexRetryHours = (date, now) => { const d = new Date(date + 'T12:00:00Z').getUTCDay(); return d > 0 && d < 6 && now >= zonedTimeMs(date, 8, 0) && now <= zonedTimeMs(date, 16, 15); };
const clampInt = (v, lo, hi, d) => Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : d;

/**
 * Near-ATM LEVELONE_OPTIONS keys for a normalised chain: the nearest `expirations` unexpired expiries from today (0DTE included when
 * listed, until its close) × the `strikes` strikes nearest spot, calls and puts, standard contracts with Schwab option symbols only.
 */
export function liveOptionKeys(chain, { strikes = 5, expirations = 1, now = Date.now() } = {}) {
  const today = nyDateOf(now), byExp = new Map();
  for (const c of chain.contracts) {
    const exp = String(c.expiration_date || '').slice(0, 10);
    if (exp < today || (/^\d{4}-\d{2}-\d{2}$/.test(exp) && now >= optionExpiryMs(exp, c.settlement_type === 'A' ? 'A' : 'P')) || !OPTION_SYMBOL.test(c.symbol || '') || c.non_standard || c.multiplier !== 100 || !(c.strike > 0)) continue;
    if (!byExp.has(exp)) byExp.set(exp, []); byExp.get(exp).push(c);
  }
  const keys = [];
  for (const exp of [...byExp.keys()].sort().slice(0, expirations)) {
    const list = byExp.get(exp), near = [...new Set(list.map(c => c.strike))].sort((a, b) => Math.abs(a - chain.spot) - Math.abs(b - chain.spot) || a - b).slice(0, strikes);
    for (const c of list) if (near.includes(c.strike)) keys.push(c.symbol);
  }
  return [...new Set(keys)];
}
const YEAR_MS = 365 * 86400e3;
/** Samples kept per series (one New York day at ≤ 1 a minute fits). */
const SERIES_MAX = 1500;
/** Day series built from captures kept in memory (replay / past days; least recently used dropped). */
const DAY_CACHE = 8;
/** Capture-schedule check interval (docs/OPTIONS.md §9); chains are still fetched at most once a minute per symbol. */
export const CAPTURE_TICK_MS = 15e3;
/** Rows unpacked per piece by unpackChainInTurns. */
export const UNPACK_ROWS = 1500;
/** unpackChain in pieces of UNPACK_ROWS rows with `turn()` awaited between them (`timed` wraps each piece); identical result. */
export async function unpackChainInTurns(p, turn, timed = fn => fn()) {
  if (!p || p.v !== 1 || !Array.isArray(p.rows) || !Array.isArray(p.fields)) throw Error('unsupported chain capture format');
  const { rows, fields, ...rest } = p, contracts = [];
  for (let i = 0; i < rows.length; i += UNPACK_ROWS) {
    if (i) await turn();
    timed(() => { const end = Math.min(rows.length, i + UNPACK_ROWS); for (let k = i; k < end; k++) { const r = rows[k]; contracts.push(Object.fromEntries(fields.map((f, j) => [f, r[j]]))); } });
  }
  return { ...rest, contracts };
}
/** Append one series sample of `chain` to state `s` ({ rows, volumes, lastT }) when it is newer than the last and ≥ minGapMs after it. */
function appendSample(s, chain, minGapMs = 0) {
  if (!(chain.capturedAt > s.lastT && chain.capturedAt - s.lastT >= minGapMs)) return false;
  const all = selectChain(chain, { expiries: 'all', strikes: 'all' });
  const { sample, volumes } = seriesSample(all.contracts, { t: chain.capturedAt, spot: chain.spot, prev: s.volumes });
  s.rows.push(SERIES_FIELDS.map(f => sample[f])); s.volumes = volumes; s.lastT = chain.capturedAt;
  if (s.rows.length > SERIES_MAX) s.rows.splice(0, s.rows.length - SERIES_MAX);
  return true;
}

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
const CHICAGO_PARTS = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
const CHICAGO_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }); // reused (one construction per call cost ~0.1–0.5 ms)
function chicagoOffsetMinutes(ms) {
  const f = CHICAGO_PARTS;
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
      const rows = await this.lookup(exchange, symbol, spot);
      if (this.cancelled) return; // released while the requests were in flight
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
  /**
   * Option instruments on `symbol`. Rithmic lists CME options by product + expiry month ('options',
   * e.g. ES 202612 → the options on ESZ6); a 'chain' request by the future's symbol returns none, so it
   * is only the fallback (the simulator answers it). Products asked: the future's root for its own
   * month, and the ES/NQ weekly/EOM series codes of the nearest expiries in their months.
   */
  async lookup(exchange, symbol, spot) {
    const now = Date.now(), fm = futureMonth(symbol, now), pairs = new Map();
    if (fm) {
      const ym = (y, m) => String(y) + String(m).padStart(2, '0');
      pairs.set(fm.root + '|' + ym(fm.year, fm.month), { product: fm.root, expiry: ym(fm.year, fm.month) });
      const cand = spot > 0 ? futuresOptionCandidates(symbol, { asOf: now, F: spot, expirations: Math.max(2, this.o.expirations), strikes: 1 }) : null;
      for (const s of cand?.series || []) pairs.set(s.code + '|' + ym(s.year, s.month), { product: s.code, expiry: ym(s.year, s.month) });
    }
    const keep = r => putCallOf(r.putCall) && Number(r.strike) > 0 && (!r.underlying || r.underlying === symbol);
    let rows = [];
    for (const { product, expiry } of pairs.values()) {
      try { const list = await this.service.request(this.source, { op: 'options', ex: exchange, product, expiry }, 60000); rows.push(...(list?.instruments || []).filter(keep)); } catch { /* product not listed or not entitled */ }
      if (this.cancelled) return [];
    }
    this.lookupNote = rows.length ? `options by product + expiry (${[...pairs.values()].map(p => p.product + ' ' + p.expiry).join(', ')})` : '';
    if (!rows.length) {
      const chain = await this.service.request(this.source, { op: 'chain', ex: exchange, underlying: symbol }, 60000).catch(() => null);
      rows = (chain?.instruments || []).filter(keep); this.lookupNote = rows.length ? 'options by underlying (chain)' : '';
    }
    const seen = new Set(); return rows.filter(r => { const k = r.exchange + ':' + r.symbol; if (seen.has(k)) return false; seen.add(k); return true; });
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
      contracts.push({ putCall: c.putCall, strike: c.strike, gamma: black76Gamma(F, c.strike, T, iv, this.o.rate), openInterest: c.oi, dte, multiplier: c.multiplier ?? inst.pointValue, iv, expiration: c.expiryDate, symbol: c.symbol,
        bid: c.bid > 0 ? c.bid : null, ask: c.ask > 0 ? c.ask : null, lastPrice: c.last > 0 ? c.last : null }); // quotes kept with the capture (no mark or provider quote time in the feed's option quotes)
    }
    this.lastChain = contracts.length ? packChain({ source: 'cme', underlying: inst.symbol, spot: F, capturedAt: now, standardMultiplier: inst.pointValue, underlyingPointValue: inst.pointValue, gammaFrom: 'Black-76 from quotes, r=' + this.o.rate,
      contracts: contracts.map(c => ({ symbol: c.symbol, expiration: c.expiration, settlement: 'P', putCall: c.putCall, strike: c.strike, multiplier: c.multiplier, nonStandard: false, gamma: c.gamma, iv: c.iv, openInterest: c.openInterest, volume: null })) }) : null;
    if (!contracts.length) return this.result = this.status(`no priced options with open interest yet (${noOi} without OI, ${noPrice} without a price, ${noIv} without IV)`);
    const g = computeGex(contracts, F), extra = this.service.gex?.analyticsFor?.(this.lastChain, 'black76', this.o.rate, 'cme|' + this.marketId) ?? {};
    return this.result = { market: this.marketId, source: 'cme', status: 'ok', label: inst.symbol + ' options (Black-76 from quotes)', reason: `${priced} options priced; ${noOi} without OI, ${noPrice} without price, ${noIv} unsolvable IV` + (assumedTime ? `; expiry time not in the data for ${assumedTime} (model assumes ${ASSUMED_EXPIRY_TIME})` : '') + (this.lookupNote ? ' · ' + this.lookupNote : ''),
      analytics: extra.analytics ?? null, series: extra.series ?? null,
      computedAt: now, capturedAt: now, underlying: inst.symbol, spot: F, ratio: 1,
      method: { ...GEX_METHOD, greeks: 'Black-76 IV from quote mid (last/settlement fallback), r=' + this.o.rate, expiry: assumedTime ? `${assumedTime} option(s) list an expiry date without a time: days to expiry and 0DTE use the date; the model's time to expiry assumes ${ASSUMED_EXPIRY_TIME}` : 'expiry times from the data' },
      levels: [...gexLevels(g), ...(extra.levels ?? [])], profile: g.strikes.map(s => ({ ...s, price: s.strike })), totals: { call: g.totalCall, put: g.totalPut, net: g.netTotal }, contracts: this.contracts.size };
  }
  status(reason = this.reason) { return { market: this.marketId, source: 'cme', status: this.state === 'error' ? 'unavailable' : 'loading', reason, levels: [], profile: [] }; }
}
function median(xs) { const s = xs.slice().sort((a, b) => a - b); return s[Math.floor(s.length / 2)] ?? null; }

/** Schwab chain → result for `marketId`, levels mapped through `project`. */
export function schwabResult(marketId, chain, selected, { ratio = 1, basis = '', projectedTo = null, now = Date.now(), extra = null, projection = null, chainSymbol = null, live = null } = {}) {
  const g = computeGex(selected.contracts, chain.spot);
  const project = x => x * ratio, ageMin = (now - chain.capturedAt) / 60e3;
  const extraLevels = (extra?.levels ?? []).map(l => ({ ...l, price: project(l.source) }));
  return { market: marketId, source: 'schwab', status: ageMin > 5 ? 'stale' : 'ok', label: chain.underlying + ' options (Schwab)' + (projectedTo ? ' → ' + projectedTo : ''),
    reason: `chain ${new Date(chain.capturedAt).toISOString().slice(11, 19)} UTC · ${selected.expirations.join(', ')} · ${basis}` + (chain.delayed ? ' · Schwab marks this chain delayed' : '') + (chain.truncated ? ' · Schwab says it cut this chain short, so strikes or expiries may be missing' : '') + (ageMin > 5 ? ` · ${Math.round(ageMin)} min old` : '')
      + (selected.replaced ? ` · ${selected.replaced} impossible gamma value${selected.replaced === 1 ? '' : 's'} from the chain replaced by the model` : '')
      + (live?.updated ? ` · live level 1 on ${live.symbols} near-ATM contracts (latest ${new Date(live.at).toISOString().slice(11, 19)} UTC)` : ''),
    computedAt: now, stamp: chain.capturedAt + ':' + ratio.toFixed(4) + (live?.updated ? ':' + live.at + ':' + live.seq : ''), capturedAt: chain.capturedAt, underlying: chain.underlying, spot: chain.spot, spotBasis: chain.anchor?.basis ?? null, anchor: chain.anchor ?? null, ratio, projectedTo: projectedTo || chain.underlying, chainSymbol: chainSymbol || chain.underlying,
    method: { ...GEX_METHOD, greeks: 'provider gamma and open interest (Schwab chain' + (live?.updated ? '; near-ATM contracts follow LEVELONE_OPTIONS between chain polls for the GEX levels and the chart profile' : '') + ')', selection: 'nearest 2 expirations × 40 strikes within 45 days (TTD-V2 near2_40)', projection: projection || (projectedTo ? 'ETF strike × (futures last / ETF last)' : 'none') },
    levels: [...gexLevels(g, project), ...extraLevels], profile: g.strikes.map(s => ({ ...s, price: project(s.strike) })), totals: { call: g.totalCall, put: g.totalPut, net: g.netTotal }, contracts: selected.contracts.length,
    delayed: chain.delayed ?? null, analytics: extra?.analytics ? { ...extra.analytics, ratio } : null, series: extra?.series ?? null,
    liveOptions: live ? { symbols: live.symbols, at: live.at, updated: live.updated, flow: live.flow } : null };
}

/**
 * Chain sizes the gamma panel can ask for, besides the standard 80 strikes over 45 days the levels are computed from. Measured November 3 on
 * SPY, QQQ, $SPX, $NDX and META: 80 strikes answered at 120 and 400 days in 1 to 4.5 seconds (up to 8,134 contracts on $SPX). All strikes
 * answered on SPY, QQQ and META, and Schwab failed it (http-502) on $SPX and $NDX. Measured November 5: all strikes answers there when calls and puts are asked for separately,
 * as SchwabApi.chainSized does; if a side fails, the panel says so.
 */
export const CHAIN_SIZES = Object.freeze({
  days120: { label: '80 strikes, 120 days', strikeCount: 80, days: 120 },
  days400: { label: '80 strikes, 400 days', strikeCount: 80, days: 400 },
  allStrikes: { label: 'all strikes, 45 days', range: 'ALL', days: 45 },
});
const WIDE_CHAIN_MAX_AGE_MS = 5 * 60e3, WIDE_CHAIN_ERROR_MS = 60e3;
/** Picks and refreshes the gamma source for each watched market. mode: 'auto' | 'schwab' | 'cme'. */
export class GexService {
  constructor(service, { rate = 0, chainMaxAgeMs = 60e3 } = {}) {
    this.service = service; this.boards = new Map(); this.watch = new Map(); this.results = new Map(); this.rate = rate;
    this.chains = new Map(); this.chainMaxAge = chainMaxAgeMs; this.ratios = new Map(); this.closeRatios = new Map(); // futures|etf → { value, at, pending } (frozenRatio)
    this.wideChains = new Map(); // symbol|size → { packed, at, truncated } or { pending } or { error, errorAt } (the gamma panel's own view: no levels, no captures)
    this.wideWaitMs = 20e3; // the panel's request gives up at 30 s and would lose the standard chain too
    this.captures = service.runtime ? new ChainStore(join(service.runtime, 'options-chains')) : null; this.captureError = null;
    this.fopBoards = new Map(); this.series = new Map(); // series key → { date, rows, volumes, lastT }
    this.indexCaps = new Map(); // index → { date, state: 'works' | 'failed', reason } (capability check; a failure stands for INDEX_RETRY_MS)
    this.expiryLists = new Map(); // symbol → { date, list | null, error } (GET /expirationchain, once per New York date)
    this.live = new Map(); // underlying → near-ATM LEVELONE_OPTIONS subset { keys, recs, vol, flow, at, release }
    this.clock = () => Date.now(); // tests replace it (fake clock)
    this.kept = new Map(); // marketId → 'cme' | 'schwab-fop': futures-option board kept for the capture schedule after its view closed
    this.seedPending = new Map(); // series key → seeding promise
    this.dayCache = new Map(); // '<capture key>|<date>' → { date, rows, volumes, lastT } built from stored captures (≤ DAY_CACHE entries)
    this.closed = false;
    this.turn = backgroundTurn; // event-loop turn between the pieces of a chain's processing (tests may replace it)
    this.log = text => console.log(text); // the hub log: a futures-option board's start and stop, with the client, market and mode (tests replace it)
  }
  /** The clients watching a market, for a log line: their labels (DeskService.attach), or "no client (capture schedule)". */
  watchersText(marketId) { const w = [...(this.watch.get(marketId)?.clients || [])].map(c => c.label || 'client'); return w.length ? w.join(', ') : 'no client (capture schedule)'; }
  /** settings.schwab.chainSchedule: { enabled (default true), maxSymbols (0–10, default 6) } — docs/OPTIONS.md §9 capture schedule. */
  scheduleSettings() {
    const s = this.service.settings?.schwab?.chainSchedule || {};
    const maxSymbols = clampInt(s.maxSymbols, 0, 10, 6);
    return { enabled: s.enabled !== false && maxSymbols > 0, maxSymbols };
  }
  /** settings.schwab.optionStream: { enabled (default true), symbols (default SPY, QQQ), strikes per expiry (1–10, default 5), expirations (1–2, default 1) }. */
  optionStreamSettings() {
    const s = this.service.settings?.schwab?.optionStream || {};
    return { enabled: s.enabled !== false, symbols: Array.isArray(s.symbols) ? s.symbols.filter(x => typeof x === 'string' && /^[A-Z]{1,5}$/.test(x)).slice(0, 4) : ['SPY', 'QQQ'],
      strikes: clampInt(s.strikes, 1, 10, 5), expirations: clampInt(s.expirations, 1, 2, 1) };
  }
  indexChainsEnabled() { return this.service.settings?.schwab?.indexChains === true; }
  /** Expirations of `symbol` from GET /expirationchain (dates, W/M/Q/S type, AM/PM settlement), cached per New York date. */
  async expiryList(symbol, now = Date.now()) {
    const date = nyDateOf(now), hit = this.expiryLists.get(symbol);
    if (hit?.date === date && (hit.list || hit.pending || now - hit.at < 10 * 60e3)) return hit.pending ? hit.pending : hit.list;
    const pending = (async () => {
      try { const list = await this.schwab.expirations(symbol); this.expiryLists.set(symbol, { date, list, error: null, at: now }); return list; }
      catch (e) { this.expiryLists.set(symbol, { date, list: null, error: String(e.message || e), at: now }); return null; }
    })();
    this.expiryLists.set(symbol, { date, pending, at: now });
    return pending;
  }
  /**
   * Keep the near-ATM LEVELONE_OPTIONS subset of `symbol` subscribed and centred on the latest chain (streamer only;
   * settings.schwab.optionStream). Records update IV, Greeks, OI and volume between chain polls; volume increments
   * feed an unsigned per-minute call/put flow (E32 between chain samples; no aggressor side exists in level 1).
   */
  liveOptions(symbol, entry) {
    const cfg = this.optionStreamSettings(), cur = this.live.get(symbol), schwab = this.schwab;
    if (!cfg.enabled || !cfg.symbols.includes(symbol) || typeof schwab?.watchOptions !== 'function' || !schwab.streaming?.()) { if (cur) { cur.release?.([...cur.keys]); this.live.delete(symbol); } return null; }
    const L = cur || { keys: new Set(), recs: new Map(), vol: new Map(), flow: { date: null, rows: [] }, at: null, release: null, fn: null };
    if (!cur) { L.fn = (f, ts) => this.onOptionRecord(L, f, ts); this.live.set(symbol, L); }
    const want = new Set(liveOptionKeys(entry.chain, { ...cfg, now: entry.at }));
    const gone = [...L.keys].filter(k => !want.has(k)), added = [...want].filter(k => !L.keys.has(k));
    if (gone.length && L.release) { L.release(gone); for (const k of gone) { L.keys.delete(k); L.recs.delete(k); L.vol.delete(k); } }
    if (added.length) { L.release = schwab.watchOptions(added, L.fn); for (const k of added) L.keys.add(k); }
    return L;
  }
  onOptionRecord(L, f, ts) {
    if (!L.keys.has(f.key)) return;
    // A record carries only the fields that changed: each field keeps its own time (applyLive folds only those newer than the chain).
    const held = L.recs.get(f.key), times = { ...held?.times }; for (const k of Object.keys(f)) times[k] = ts;
    L.recs.set(f.key, { ...held, ...f, at: ts, times }); L.at = Math.max(L.at ?? 0, ts); L.seq = (L.seq ?? 0) + 1;
    if (Number.isInteger(f.volume) && f.volume >= 0) {
      const prev = L.vol.get(f.key); L.vol.set(f.key, f.volume);
      const date = nyDateOf(ts); if (L.flow.date !== date) L.flow = { date, rows: [] };
      if (prev != null && f.putCall) { // a fall means the session restarted: the new volume is the increment
        const inc = f.volume >= prev ? f.volume - prev : f.volume, t = Math.floor(ts / 60e3) * 60e3, rows = L.flow.rows;
        let row = rows[rows.length - 1]; if (!row || row[0] !== t) { rows.push(row = [t, 0, 0]); if (rows.length > 1500) rows.shift(); }
        row[f.putCall === 'CALL' ? 1 : 2] += inc;
      }
    }
  }
  /** Fold the subset's fields newer than the chain into its contracts (levels between polls); summary for the result. */
  applyLive(symbol, entry) {
    const L = this.live.get(symbol); if (!L) return null;
    const by = entry.bySymbol ||= new Map(entry.chain.contracts.map(c => [c.symbol, c]));
    let updated = 0;
    for (const [key, r] of L.recs) {
      const c = by.get(key); if (!c || !(r.at > entry.at)) continue;
      const fresh = k => r.times?.[k] > entry.at;
      for (const [from, to] of [['delta', 'delta'], ['theta', 'theta'], ['vega', 'vega'], ['rho', 'rho'], ['bid', 'bid'], ['ask', 'ask'], ['last', 'last'], ['mark', 'mark']]) if (r[from] != null && fresh(from)) c[to] = r[from];
      // A streamed zero or an absent IV does not replace a value the chain has: it now reaches the levels.
      if (fresh('gamma') && (r.gamma > 0 || (r.gamma === 0 && !(c.gamma > 0)))) c.gamma = r.gamma;
      if (fresh('iv') && r.iv > 0) c.iv = r.iv;
      if (fresh('oi') && Number.isInteger(r.oi) && (r.oi > 0 || (r.oi === 0 && !(c.open_interest > 0)))) c.open_interest = r.oi;
      if (fresh('volume') && Number.isInteger(r.volume) && r.volume >= 0) c.volume = r.volume;
      c.live_at = r.at; updated++;
    }
    // The levels are computed from the selection, a copy made from the chain: rebuilt when a newer record has been folded in.
    if (updated && entry.selectedSeq !== L.seq) { entry.selected = selectNear(entry.chain); entry.selectedSeq = L.seq; }
    return { symbols: L.keys.size, at: L.at, seq: L.seq ?? 0, updated, flow: { date: L.flow.date, fields: ['t', 'cv', 'pv'], rows: L.flow.rows, note: 'unsigned call/put contract volume per minute on the near-ATM subset (level 1 has no aggressor side)' } };
  }
  /** Live subset values for the gamma panel's chain view: symbol → { iv, gamma, delta, openInterest, volume, at }. */
  liveRows(symbol) {
    const L = this.live.get(symbol); if (!L) return null;
    return { at: L.at, symbols: L.keys.size, contracts: [...L.recs.values()].map(r => ({ symbol: r.key, iv: r.iv ?? null, gamma: r.gamma ?? null, delta: r.delta ?? null, openInterest: r.oi ?? null, volume: r.volume ?? null, at: r.at })) };
  }
  /**
   * Step 8b extras for a packed chain (docs/OPTIONS.md §11–13, §15): spot-repriced zero gamma,
   * envelopes and expected moves (default selection: nearest 2 expiries × 40 strikes) as levels at
   * source prices, and the series sample appended under `seriesKey` (at most one per `minGapMs`).
   */
  analyticsFor(packed, model, r = 0, seriesKey = null, { minGapMs = 60e3 } = {}) {
    if (!packed) return {};
    const chain = anchorChain(unpackChain(packed)), out = {};
    try {
      const sel = selectChain(chain);
      const a = optionAnalytics(sel, { spot: chain.spot, model, r, selection: describeSelection() });
      out.levels = a.levels; out.analytics = { curve: a.curve, envelopes: a.envelopes, em: a.em, asOf: chain.capturedAt, model };
    } catch (e) { out.analytics = { error: String(e.message || e) }; }
    if (seriesKey) { try { out.series = this.addSample(seriesKey, chain, minGapMs); } catch { out.series = null; } } // a series problem never blocks the levels
    return out;
  }
  /**
   * analyticsFor in pieces (fix/hub-periodic-stalls): unpack (UNPACK_ROWS rows a piece), selection + analytics, series sample,
   * with an event-loop turn (this.turn) between pieces. Same steps in the same order as analyticsFor: identical output.
   */
  async analyticsInTurns(packed, model, r = 0, seriesKey = null, { minGapMs = 60e3 } = {}, label = 'gamma analytics') {
    if (!packed) return {};
    const chain = anchorChain(await unpackChainInTurns(packed, () => this.turn(), fn => this.timed(label + ' unpack', fn))), out = {};
    await this.turn();
    try {
      const sel = this.timed(label + ' select', () => selectChain(chain));
      await this.turn();
      const a = this.timed(label + ' analytics', () => optionAnalytics(sel, { spot: chain.spot, model, r, selection: describeSelection() }));
      out.levels = a.levels; out.analytics = { curve: a.curve, envelopes: a.envelopes, em: a.em, asOf: chain.capturedAt, model };
    } catch (e) { out.analytics = { error: String(e.message || e) }; }
    if (seriesKey) { await this.turn(); try { out.series = this.timed(label + ' series sample', () => this.addSample(seriesKey, chain, minGapMs)); } catch { out.series = null; } } // a series problem never blocks the levels
    return out;
  }
  /** Run `fn` synchronously; the desk's stall watch names it with its time when it took ≥ 100 ms (StallWatch.measure). */
  timed(label, fn) { const w = this.service.stallWatch; return typeof w?.measure === 'function' ? w.measure(label, fn) : fn(); }
  /** Append one series sample (all live standard contracts ≤ 45 days); a New York date change starts a new series. */
  addSample(key, chain, minGapMs = 0) {
    const date = nyDateOf(chain.capturedAt);
    let s = this.series.get(key); if (!s || s.date !== date) this.series.set(key, s = { date, rows: [], volumes: null, lastT: 0 });
    appendSample(s, chain, minGapMs);
    return { date: s.date, fields: SERIES_FIELDS, rows: s.rows };
  }
  /**
   * Seed a series (key 'schwab:<SYMBOL>', 'cme|<market>' or 'fop|<market>') from all of the day's stored captures under
   * `captureKey` (docs/OPTIONS.md §15), once per key and New York day; callers await it before adding live samples.
   */
  seedSeries(key, captureKey, now = this.clock()) {
    const date = nyDateOf(now), s = this.series.get(key);
    if (!this.captures || (s && s.date === date) || !SAFE.test(String(captureKey))) return Promise.resolve();
    const running = this.seedPending.get(key); if (running) return running;
    const p = (async () => {
      const st = { date, rows: [], volumes: null, lastT: 0 };
      for (const t of await this.captures.times(captureKey, date)) { if (t > now) break; try { appendSample(st, anchorChain(await this.captures.load(captureKey, t))); } catch { /* unreadable capture: skipped */ } }
      const cur = this.series.get(key);
      if (cur && cur.date === date) { // a sample arrived meanwhile: keep the seeded rows before it
        const later = cur.rows.filter(r => r[0] > st.lastT); st.rows.push(...later); if (later.length) { st.volumes = cur.volumes; st.lastT = cur.lastT; }
        if (st.rows.length > SERIES_MAX) st.rows.splice(0, st.rows.length - SERIES_MAX);
      }
      if (st.rows.length || !cur || cur.date !== date) this.series.set(key, st);
    })().catch(() => {}).finally(() => this.seedPending.delete(key));
    this.seedPending.set(key, p);
    return p;
  }
  /**
   * The option series a market's panes and rules read (live: the in-memory series of its current source, else the result's;
   * a replay: its result's series, built from captures at or before the replay clock).
   */
  seriesOf(marketId) {
    const r = this.results.get(marketId);
    if (marketId.startsWith('replay')) return this.replaySeriesNow(marketId, r?.series ?? null);
    const key = r?.source === 'cme' ? 'cme|' + marketId : r?.source === 'schwab-fop' ? 'fop|' + marketId : 'schwab:' + (r?.source === 'schwab' && r.chainSymbol ? r.chainSymbol : this.underlyingOf(marketId).etf);
    const s = this.series.get(key);
    return s ? { date: s.date, fields: SERIES_FIELDS, rows: s.rows } : r?.series ?? null;
  }
  /**
   * One New York day's series built from the stored captures under `key` up to `cap` (ms): only captures at or before `cap`
   * are read; the build is incremental (captures already read are not read again) and the rows returned are those ≤ cap.
   */
  async daySeries(key, date, cap) {
    const ck = key + '|' + date, cache = this.dayCache;
    let e = cache.get(ck); if (e) cache.delete(ck); else e = { date, rows: [], volumes: null, lastT: 0 };
    cache.set(ck, e); while (cache.size > DAY_CACHE) cache.delete(cache.keys().next().value); // least recently used goes
    for (const t of await this.captures.times(key, date)) {
      if (t > cap) break; if (t <= e.lastT) continue;
      let chain; try { chain = anchorChain(await this.captures.load(key, t)); } catch { e.lastT = t; continue; } // unreadable capture: skipped
      appendSample(e, chain);
    }
    return e.rows.filter(r => r[0] <= cap);
  }
  /** Capture key whose series a market reads on `date` (≤ cap): the live source's; else index chain (only when index chains are turned on), ETF/stock, SFOP-, CME- with a capture that day. */
  async seriesCaptureKey(marketId, date, cap) {
    const { etf, root, futures } = this.underlyingOf(marketId), r = marketId.startsWith('replay') ? null : this.results.get(marketId);
    if (r?.source === 'schwab') return r.chainSymbol || etf;
    if (futures && (r?.source === 'cme' || r?.source === 'schwab-fop')) return fopCaptureKey(r.source, futures);
    const list = [futures && this.indexChainsEnabled() && INDEX_FOR_FUTURE[root], etf, futures && fopCaptureKey('schwab-fop', futures), futures && fopCaptureKey('cme', futures)].filter(k => k && SAFE.test(k));
    for (const k of list) if ((await this.captures.times(k, date)).some(t => t <= cap)) return k;
    return null;
  }
  /**
   * A replayed market's option series for a synchronous reader (the alert engine; residuals-final item 3): the newer of the
   * gamma result's series (a chart watching it) and the one this reader loaded, rows at or before the replay clock only (a
   * backward seek never shows later samples). A series older than a minute of replay time, or of another New York day, is
   * loaded again in the background (replaySeries, the same capture reads); until it arrives the older one, capped, is used.
   */
  replaySeriesNow(marketId, fromResult = null) {
    const cap = this.replayCap(marketId); if (cap == null) return null;
    const reads = this.replayReads ??= new Map();
    let e = reads.get(marketId); if (!e) { reads.set(marketId, e = { series: null, pending: null }); for (const k of reads.keys()) if (!this.service.markets.has(k)) reads.delete(k); }
    const until = x => x ? (x.until ?? x.rows?.at(-1)?.[0] ?? 0) : -Infinity;
    const best = [fromResult, e.series].filter(x => x && x.date === nyDateOf(cap)).sort((a, b) => until(b) - until(a))[0] ?? null;
    if ((!best || until(best) < cap - 60e3 || until(best) > cap) && !e.pending && this.captures)
      e.pending = this.replaySeries(marketId).then(rs => { e.series = rs.series; }, () => {}).finally(() => { e.pending = null; });
    if (!best) return null;
    const it = best.fields.indexOf('t');
    return { ...best, rows: best.rows.filter(row => row[it] <= cap), until: Math.min(until(best), cap) };
  }
  /** A replayed market's option series: its replay day's captures at or before the replay clock (docs/OPTIONS.md §15). */
  async replaySeries(marketId) {
    if (!this.captures) return { series: null, note: 'no chain captures available' };
    const cap = this.replayCap(marketId); if (cap == null) return { series: null, note: 'replay position unknown' };
    const date = nyDateOf(cap), key = await this.seriesCaptureKey(marketId, date, cap);
    if (!key) return { series: null, note: 'no option chain captured on ' + date + ' at or before the replay position' };
    const rows = await this.daySeries(key, date, cap);
    return { series: { date, fields: SERIES_FIELDS, rows, captureKey: key, until: cap }, note: 'option series from ' + key + ' captures up to the replay position (' + rows.length + ' samples)', stamp: 'replay:' + key + ':' + rows.length + ':' + (rows.at(-1)?.[0] ?? 0) };
  }
  /**
   * Request gex-series: the series from stored captures in [from, until] (≤ 3 days; default the cap's New York day), capped at
   * now and at a replay's clock; each New York day starts fresh (its first increment null). Past days for live and replayed markets.
   */
  async seriesFor(marketId, { from = null, until = null } = {}) {
    const out = { id: marketId, from: null, until: null, series: null, keys: [], note: '' };
    if (!this.captures) { out.note = 'no chain captures available'; return out; }
    let cap = this.clock();
    if (until != null && Number.isFinite(Number(until))) cap = Math.min(cap, Number(until));
    if (marketId.startsWith('replay')) { const c = this.replayCap(marketId); if (c == null) { out.note = 'replay position unknown'; return out; } cap = Math.min(cap, c); }
    const start = from != null && Number.isFinite(Number(from)) ? Number(from) : zonedTimeMs(nyDateOf(cap), 0, 0);
    out.from = start; out.until = cap;
    if (cap - start > 3 * 86400e3) { out.note = 'range limited to 3 days'; return out; }
    const rows = [], dates = [];
    if (start <= cap) for (let t = start; ; t += 86400e3) { const d = nyDateOf(Math.min(t, cap)); if (!dates.includes(d)) dates.push(d); if (t >= cap) break; }
    for (const d of dates) {
      const key = await this.seriesCaptureKey(marketId, d, cap); if (!key) continue;
      out.keys.push(key); rows.push(...(await this.daySeries(key, d, cap)).filter(r => r[0] >= start));
    }
    out.series = { date: nyDateOf(cap), fields: SERIES_FIELDS, rows };
    if (!rows.length) out.note = 'no option chain captured in this range (captures exist only from when TradeDesk fetched chains)';
    return out;
  }
  get schwab() { return this.service.sources.get('schwab'); }
  schwabReady() { return this.service.sourceStatus.schwab?.state === 'connected'; }
  /**
   * Cached Schwab chain: at most one request per symbol per chainMaxAge (a failed request included: its error is answered
   * until then); one request per symbol at a time. scheduled (the capture schedule): no live option subset, no expiration list.
   */
  async chain(symbol, { scheduled = false } = {}) {
    let c = this.chains.get(symbol);
    if (c?.pending) return c.pending;
    const now = this.clock();
    if (c?.chain && now - c.at < this.chainMaxAge) { if (!scheduled && !this.live.has(symbol)) { try { this.liveOptions(symbol, c); } catch { /* the subset never blocks the chain */ } } return c; }
    if (c?.error && now - c.errorAt < this.chainMaxAge) throw Error(c.error);
    const pending = (async () => {
      const raw = await this.schwab.api.chain(symbol), received = this.clock();
      if (this.closed) throw Error('desk stopping: chain not used');
      // fix/hub-periodic-stalls: the chain is processed in pieces with an event-loop turn between them (each piece named in
      // the desk's stall log when it runs ≥ 100 ms); same steps, same order, same results as one synchronous run.
      const label = 'gamma chain ' + symbol, done = this.service.stallWatch?.begin?.(label) ?? (() => {});
      try {
        await this.turn();
        // Levels are computed at the anchor price (anchorChain: the underlying's last when the option quotes stopped before Schwab's
        // underlying price was set); the capture keeps Schwab's own underlying price, so a stored chain re-anchors the same way when read.
        const chain = this.timed(label + ' normalise', () => anchorChain(normaliseChain(raw, symbol, received)));
        await this.turn();
        const { selected, packed } = this.timed(label + ' select/pack', () => ({ selected: selectNear(chain),
          packed: packChain({ source: 'schwab', underlying: symbol, spot: chain.anchor.underlyingPrice, last: chain.last, capturedAt: received, quoteTime: chain.quoteTime, delayed: chain.delayed, gammaFrom: 'provider (Schwab chain)', contracts: chainContracts(chain) }) }));
        if (this.captures) { // F14.13: keep every fetched chain with its as-of time (docs/OPTIONS.md §9)
          await this.turn();
          try { await this.captures.save(packed); this.captureError = null; } catch (e) { this.captureError = 'chain capture not saved: ' + String(e.message || e); }
        }
        if (!selected.contracts.length) throw Error('no usable contracts in the ' + symbol + ' chain');
        if (!scheduled) void this.expiryList(symbol, received);
        await this.seedSeries('schwab:' + symbol, symbol, received);
        const extra = await this.analyticsInTurns(packed, 'bs', this.rate, 'schwab:' + symbol, { minGapMs: 0 }, label);
        const entry = { chain, selected, packed, extra, at: received }; this.chains.set(symbol, entry);
        if (!scheduled) { try { this.liveOptions(symbol, entry); } catch { /* the subset never blocks the chain */ } }
        return entry;
      } finally { done(); }
    })();
    this.chains.set(symbol, { ...(c || {}), pending });
    try { return await pending; } catch (e) { this.chains.set(symbol, { ...(c || {}), pending: null, error: String(e.message || e), errorAt: now }); throw e; }
    finally { const now = this.chains.get(symbol); if (now?.pending === pending) now.pending = null; }
  }
  /** A chain of another size for the gamma panel's own view, at most one request per symbol and size in 5 minutes. It feeds no level, capture or series. */
  async wideChain(symbol, size) {
    const spec = CHAIN_SIZES[size], key = symbol + '|' + size, c = this.wideChains.get(key), now = this.clock();
    if (c?.pending) return c.pending;
    if (c?.packed && now - c.at < WIDE_CHAIN_MAX_AGE_MS) return c;
    if (c?.error && now - c.errorAt < WIDE_CHAIN_ERROR_MS) throw Error(c.error);
    const label = 'wide chain ' + key, pending = (async () => {
      const raw = await this.schwab.api.chainSized(symbol, spec), received = this.clock();
      await this.turn();
      const chain = this.timed(label + ' normalise', () => anchorChain(normaliseChain(raw, symbol, received)));
      await this.turn();
      const packed = this.timed(label + ' pack', () => packChain({ source: 'schwab', underlying: symbol, spot: chain.anchor.underlyingPrice, last: chain.last, capturedAt: received, quoteTime: chain.quoteTime, delayed: chain.delayed, gammaFrom: 'provider (Schwab chain)', contracts: chainContracts(chain) }));
      return { packed, at: received, truncated: chain.truncated };
    })();
    this.wideChains.set(key, { pending, startedAt: now });
    // One held per symbol and size, and old ones go at the next wider fetch, since these are the largest replies the desk keeps.
    for (const [k, e] of this.wideChains) if (e.at && now - e.at > 3 * WIDE_CHAIN_MAX_AGE_MS) this.wideChains.delete(k);
    try { const entry = await pending; this.wideChains.set(key, entry); return entry; }
    catch (e) { this.wideChains.set(key, { error: String(e.message || e), errorAt: now }); throw e; }
  }
  unavailable(marketId, source, reason) { return { market: marketId, source, status: 'unavailable', reason, levels: [], profile: [] }; }
  async refresh(marketId, mode = 'auto') {
    const [source, key] = marketId.split('|'), { exchange, symbol } = splitKey(key), root = makeInstrument(exchange, symbol).root;
    if (source.startsWith('replay')) { // no live gamma; the option series from captures at or before the replay clock (docs/OPTIONS.md §15)
      const rs = await this.replaySeries(marketId).catch(e => ({ series: null, note: 'option series: ' + String(e.message || e) }));
      return this.publish(marketId, { ...this.unavailable(marketId, 'none', 'no gamma source for replayed data · ' + rs.note), series: rs.series, ...(rs.stamp ? { stamp: rs.stamp } : {}) });
    }
    if (mode === 'schwab-fop') { // CME options on this future from Schwab's streamer (docs/OPTIONS.md §14)
      if (exchange === 'US' || exchange === 'FX') return this.publish(marketId, this.unavailable(marketId, 'schwab-fop', 'Schwab futures options apply to futures charts'));
      if (this.boards.has(marketId)) this.stopBoards(marketId, 'schwab-fop', 'the gamma source changed to Schwab futures options'); // source changed away
      let board = this.fopBoards.get(marketId);
      if (!board) { board = new SchwabFuturesOptionsBoard(this, marketId, { rate: this.rate }); this.fopBoards.set(marketId, board); }
      await this.seedSeries('fop|' + marketId, fopCaptureKey('schwab-fop', symbol), this.clock()); // the day's stored captures first
      const r = board.compute(this.clock()); if (r.status === 'ok') this.captureFop(marketId, 'schwab-fop', board.lastChain);
      return this.publish(marketId, this.noteKept(marketId, r));
    }
    if (this.fopBoards.has(marketId)) this.stopBoards(marketId, 'cme', 'the gamma source changed away from Schwab futures options'); // source changed away
    const etf = exchange === 'US' ? symbol : ETF_FOR_FUTURE[root];
    const schwabFirst = mode === 'schwab' || (mode === 'auto' && etf && (exchange === 'US' || source === 'rithmic' || source === 'schwab'));
    let schwabResultOrError = null;
    if (schwabFirst) {
      schwabResultOrError = await this.fromSchwab(marketId, exchange === 'US' ? null : symbol, etf);
      if (schwabResultOrError.status !== 'unavailable' || mode === 'schwab' || exchange === 'US') {
        // The Schwab chain answers (or is the chosen source): a board of options on the future started while it was unavailable stops here — its
        // quotes were subscribed and recorded for nobody (NQ, October 26 – November 2, 2026) — and the capture schedule no longer keeps it.
        if (this.boards.has(marketId)) this.stopBoards(marketId, 'schwab-fop', mode === 'auto' ? 'the automatic source returned to Schwab (' + schwabResultOrError.status + ')' : 'the gamma source is Schwab');
        return this.publish(marketId, this.noteKept(marketId, schwabResultOrError));
      }
    }
    if (exchange === 'US' || !(source === 'rithmic' || source === 'sim')) return this.publish(marketId, schwabResultOrError || this.unavailable(marketId, 'none', exchange === 'FX' ? 'a currency pair has no options at Schwab' : source === 'schwab' ? 'no automatic gamma source for ' + symbol + ': choose "Schwab futures options" in the gamma panel' : 'no gamma source for this market'));
    // Options on the future itself (live feed or simulator).
    let board = this.boards.get(marketId);
    if (!board) {
      board = new OptionsBoard(this.service, marketId, { rate: this.rate }); this.boards.set(marketId, board);
      this.log('[desk] gamma: options on ' + symbol + ' (' + source + ') board started for ' + marketId + ' — mode ' + mode + (schwabResultOrError ? ' (automatic: ' + schwabResultOrError.reason + ')' : '') + '; watched by ' + this.watchersText(marketId) + '; its option quotes are subscribed and recorded until it stops');
    }
    if (board.state === 'idle' || (board.state === 'error' && Date.now() - board.started > 60e3)) void board.start().then(() => { if (this.boards.get(marketId) === board) void this.refresh(marketId, this.watch.get(marketId)?.mode || mode); });
    await this.seedSeries('cme|' + marketId, fopCaptureKey('cme', symbol), this.clock()); // the day's stored captures first
    const cme = board.compute(this.clock());
    if (cme.status === 'ok') this.captureFop(marketId, 'cme', board.lastChain);
    if (schwabResultOrError && cme.status !== 'ok') return this.publish(marketId, this.noteKept(marketId, { ...schwabResultOrError, reason: schwabResultOrError.reason + ' · options on ' + symbol + ': ' + cme.reason }));
    return this.publish(marketId, this.noteKept(marketId, cme));
  }
  /** Schwab chain for `etf`; projected onto `futuresSymbol` when charting a future. */
  async fromSchwab(marketId, futuresSymbol, etf) {
    if (!etf) return this.unavailable(marketId, 'schwab', 'Schwab options cover stocks and ETFs; only NQ/MNQ and ES/MES are projected from QQQ/SPY');
    if (!this.schwab || !this.schwabReady()) return this.unavailable(marketId, 'schwab', this.service.sourceStatus.schwab?.reason === 'login-needed' ? 'Schwab login needed — run TradeDesk.cmd schwab-login' : 'Schwab is not connected');
    let indexNote = '';
    const root = futuresSymbol ? makeInstrument(splitKey(marketId.split('|')[1]).exchange, futuresSymbol).root : null, index = root ? INDEX_FOR_FUTURE[root] : null;
    if (index && this.indexChainsEnabled()) {
      const ix = await this.fromIndex(marketId, futuresSymbol, index);
      if (ix.result) return ix.result;
      indexNote = ' · ' + index + ' chain not used: ' + ix.reason;
    }
    let entry;
    try { entry = await this.chain(etf); } catch (e) { return this.unavailable(marketId, 'schwab', etf + ' chain: ' + String(e.message || e) + indexNote); }
    const live = this.applyLive(etf, entry);
    if (!futuresSymbol) return schwabResult(marketId, entry.chain, entry.selected, { basis: 'levels at ' + etf + ' strikes', extra: entry.extra, live });
    const r = this.projection(marketId, etf, entry.chain);
    if (!r) return this.unavailable(marketId, 'schwab', 'waiting for a live ' + futuresSymbol + ' price to project ' + etf + ' levels' + indexNote);
    if (this.captures && entry.ratioNoted?.[root] == null) { (entry.ratioNoted ||= {})[root] = r.ratio; void this.captures.noteRatio(etf, entry.chain.capturedAt, root, r.ratio, r.basis).catch(() => {}); }
    return schwabResult(marketId, entry.chain, entry.selected, { ratio: r.ratio, basis: r.basis + indexNote, projectedTo: futuresSymbol, extra: entry.extra, live });
  }
  /**
   * ES/NQ from the index chain ($SPX/$NDX) behind a capability check (it stands for the New York date when it works, INDEX_RETRY_MS when it fails): the index quote must exist and
   * sit within 5 % of the future, then the chain must have usable contracts. Works → { result } with levels at index strikes
   * (no ETF ratio; the futures−index basis is stated, not applied). Fails → { reason }, and the ETF route is used.
   */
  async fromIndex(marketId, futuresSymbol, index, now = Date.now()) {
    const today = nyDateOf(now), cap = this.indexCaps.get(index);
    if (cap?.date === today && cap.state === 'failed' && (now - cap.at < INDEX_RETRY_MS || !indexRetryHours(today, now))) return { reason: cap.reason };
    const fut = this.service.markets.get(marketId);
    if (fut?.lastTick == null) return { reason: 'waiting for a live ' + futuresSymbol + ' price' };
    if (cap?.date === today && cap.state === 'failed') cap.at = now; // this try is under way: ticks during it answer from the check above
    const F = Number((fut.lastTick * fut.inst.tickSize).toFixed(fut.inst.priceDecimals ?? 2));
    const fail = reason => { if (cap?.date !== today || cap.state !== 'works') this.indexCaps.set(index, { date: today, state: 'failed', reason, at: now }); return { reason }; };
    const near = x => x > 0 && Math.abs(F / x - 1) <= 0.05;
    if (cap?.date !== today || cap.state !== 'works') {
      let q; try { q = await this.schwab.api.quotes([index]); } catch (e) { return fail(index + ' quote refused (' + String(e.message || e) + ')'); }
      const last = Number(q?.[index]?.quote?.lastPrice);
      if (!(last > 0)) return fail('no ' + index + ' quote from Schwab');
      if (!near(last)) return fail(`${index} ${last} is not within 5 % of ${futuresSymbol} ${F}`);
    }
    let entry; try { entry = await this.chain(index); } catch (e) { return fail(index + ' chain: ' + String(e.message || e)); }
    if (!near(entry.chain.spot)) return fail(`${index} chain spot ${entry.chain.spot} is not within 5 % of ${futuresSymbol} ${F}`);
    // Usable contracts: GEX weights by open interest, so a chain whose selected contracts mostly carry OI 0 (Schwab's $NDX
    // chain on October 21: 19 of 4,614 contracts with OI) would give a zero profile. Require OI on at least half of them.
    const sel = entry.selected.contracts, withOi = sel.filter(c => Number(c.openInterest) > 0).length;
    if (withOi < sel.length * INDEX_MIN_OI_SHARE) { // a failure even after the check worked today: see INDEX_RETRY_MS
      const reason = `${index} chain has open interest on only ${withOi} of ${sel.length} selected contracts`;
      this.indexCaps.set(index, { date: today, state: 'failed', reason, at: now }); return { reason };
    }
    this.indexCaps.set(index, { date: today, state: 'works', reason: index + ' chain with provider Greeks and open interest', at: now });
    const live = this.applyLive(index, entry);
    return { result: schwabResult(marketId, entry.chain, entry.selected, { ratio: 1, projectedTo: futuresSymbol, extra: entry.extra, chainSymbol: index, live,
      basis: `levels at ${index} strikes (index options, no ETF ratio; ${futuresSymbol} − ${index} = ${(F - entry.chain.spot).toFixed(2)} basis not applied)`, projection: 'none: index strikes on the future (basis stated, not applied)' }) };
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
  async chainFor(marketId, at = null, size = null) {
    const { etf, root, futures } = this.underlyingOf(marketId), replay = marketId.startsWith('replay');
    const out = { underlying: etf, chain: null, ratio: null, ratioBasis: null, captures: [], asOf: at, note: '', captureError: this.captureError }; let store = null;
    if (at == null && replay) { const t = this.replayCap(marketId); if (t > 0) { at = t; out.asOf = at; } else out.note = 'replay position unknown — choose a captured time'; }
    if (at == null) {
      const result = this.results.get(marketId);
      if (result?.source === 'schwab-fop') { const b = this.fopBoards.get(marketId); out.chain = b?.lastChain ?? null; out.underlying = b?.cand?.underlying ?? futures; out.ratio = 1; if (!out.chain) out.note = 'Schwab futures options: ' + (result.reason || 'no chain yet'); }
      else if (result?.source === 'cme') { const b = this.boards.get(marketId); out.chain = b?.lastChain ?? null; out.underlying = futures; out.ratio = 1; if (!out.chain) out.note = 'options on ' + futures + ': ' + (result.reason || 'no chain yet'); }
      else if (etf) {
        const sym = result?.source === 'schwab' && result.chainSymbol ? result.chainSymbol : etf, e = this.chains.get(sym);
        out.underlying = sym; out.chain = e?.packed ?? null; out.ratio = result?.source === 'schwab' ? result.ratio ?? 1 : futures ? null : 1; out.ratioBasis = result?.reason ?? null; if (!out.chain) out.note = result?.reason || 'no chain fetched yet';
        // Only on a live market already on a Schwab chain: a replay must not get today's chain, and before a result the route and the ratio are not known.
        if (size && !replay && result?.source === 'schwab' && result.status !== 'unavailable' && this.schwabReady()) {
          const spec = CHAIN_SIZES[size]; let timer = null;
          try {
            const asked = this.wideChain(sym, size); asked.catch(() => {}); // a late failure is kept in wideChains
            // The wait runs from when the request started, not from each ask: a panel asks again on every new gamma result and keeps only the newest reply.
            const started = this.wideChains.get(sym + '|' + size)?.startedAt ?? this.clock(), left = Math.max(0, this.wideWaitMs - (this.clock() - started));
            const w = await Promise.race([asked, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('no answer yet')), left); })]);
            out.chain = w.packed; out.wide = { size, label: spec.label, days: spec.days, at: w.at, truncated: w.truncated }; out.note = '';
          } catch (e) { out.note = 'Schwab did not answer ' + sym + ' with ' + spec.label + ' (' + String(e.message || e) + ')' + (out.chain ? '; showing the standard chain.' : '; no standard chain yet.'); }
          finally { clearTimeout(timer); }
        }
        out.live = this.liveRows(sym);
        const x = this.expiryLists.get(sym); out.expirations = x?.list ?? null; if (x?.error) out.expirationsNote = 'expiration chain unavailable: ' + x.error;
      }
      else out.note = result?.reason || 'no option chain for this market';
    } else if (this.captures && (store = await this.captureKeyFor(marketId)).key) {
      const key = store.key, found = await this.captures.at(key, at);
      out.underlying = store.fop ? futures : key; if (store.fop) out.captureKey = key;
      if (found) {
        out.chain = packChain(found);
        if (!store.projected) out.ratio = 1; // stock/ETF chains and futures-option chains: strikes are the market's own
        else { const r = await this.captures.ratioFor(key, found.capturedAt, root); if (r) { out.ratio = r.ratio; out.ratioBasis = r.basis + ' (recorded with this capture)'; } else out.note = 'no ' + root + '/' + key + ' ratio was recorded with this capture — prices shown at ' + key + ' strikes'; }
      } else out.note = 'no ' + (store.fop ? futures + ' options (' + store.fop + ')' : key) + ' chain captured at or before ' + new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
    } else out.note = etf || futures ? 'no chain captures available' : 'no option chains for this market';
    if (this.captures) { store ??= await this.captureKeyFor(marketId); if (store.key) out.captures = await this.captures.recent(store.key, replay && at != null ? at : Date.now()).catch(() => []); }
    return out;
  }
  /**
   * A replayed market's as-of cap (ms): its replay clock (receive time, docs/DEFINITIONS.md C5) when the
   * replay supplies one, else its last trade time; never later than either. null when unknown.
   */
  replayCap(marketId) {
    const m = this.service.markets.get(marketId); if (!m) return null;
    const clock = typeof m.replayClock === 'function' ? Number(m.replayClock()) : NaN, last = m.stats?.lastTime > 0 ? Math.floor(m.stats.lastTime / 1000) : NaN;
    const v = Math.min(Number.isFinite(clock) && clock > 0 ? Math.floor(clock) : Infinity, Number.isFinite(last) ? last : Infinity);
    return Number.isFinite(v) ? v : null;
  }
  /**
   * E28 TD GEX Heatmap (docs/DEFINITIONS.md#td-gex-heatmap) from TradeDesk's own Schwab chain captures
   * (F14.13 store). from/until in ms (until defaults to now; a replayed market is capped at its replay
   * clock — no capture received later is read); bucketMs default 5 min; sel = the panel's selection.
   * Each bucket uses its last capture in [start, end) ≤ until; empty buckets stay blank. NQ/ES: strikes
   * projected with each capture's own recorded ratio (none recorded → that bucket keeps ETF strikes, flagged).
   */
  async heatmapFor(marketId, { from = null, until = null, bucketMs = HEATMAP_BUCKET_MS, sel = {} } = {}) {
    const { root, futures: fut } = this.underlyingOf(marketId), replay = marketId.startsWith('replay');
    // The capture series: the ETF/stock's (projected onto a future by each capture's ratio), or — options on the future — the
    // future's own futures-option captures (cme / schwab-fop; no projection). Same bucket rules (E28).
    const store = this.captures ? await this.captureKeyFor(marketId) : { key: null, projected: null, fop: null }, etf = store.key, futures = store.projected;
    const out = { version: GEX_HEATMAP_VERSION, underlying: store.fop ? fut : etf, projectedTo: fut, bucketMs, from, until: null, buckets: [], note: '', captures: 0, missingRatio: 0, ...(store.fop ? { captureKey: etf, fop: store.fop } : {}) };
    if (!this.captures) { out.note = 'no chain captures available'; return out; }
    if (!etf) { out.note = 'the heatmap uses Schwab ETF/stock chain captures (none apply to this market)' + (fut ? ' or ' + fut + ' futures-option captures — none yet (they are captured while a gamma view uses them)' : ''); return out; }
    let cap = Date.now();
    if (until != null && Number.isFinite(Number(until))) cap = Math.min(cap, Number(until));
    if (replay) { const c = this.replayCap(marketId); if (c == null) { out.note = 'replay position unknown'; return out; } cap = Math.min(cap, c); }
    const start = from != null && Number.isFinite(Number(from)) ? Number(from) : zonedTimeMs(nyDateOf(cap), 0, 0);
    if (!(bucketMs >= 60e3 && bucketMs <= 3600e3)) bucketMs = HEATMAP_BUCKET_MS;
    out.from = start; out.until = cap; out.bucketMs = bucketMs;
    if (cap - start > 3 * 86400e3) { out.note = 'range limited to 3 days'; return out; }
    const times = [], dates = (await this.captures.dates(etf)).filter(d => d >= nyDateOf(start) && d <= nyDateOf(cap));
    for (const d of dates) times.push(...await this.captures.times(etf, d));
    const plan = heatmapBuckets(times.filter(t => t >= start), { from: start, until: cap, bucketMs });
    out.captures = times.filter(t => t >= start && t <= cap).length;
    sel = heatmapSelection(sel);
    const key = JSON.stringify(sel) + '|' + root, cache = (this.heatCache ||= new Map()), ratios = new Map();
    for (const b of plan) {
      const row = { start: b.start, end: b.end, final: b.final, capturedAt: b.capturedAt, tiles: [], spot: null, ratio: null, partial: false, error: null };
      if (b.capturedAt != null) {
        const ck = etf + ':' + b.capturedAt + ':' + key;
        let tiles = cache.get(ck);
        if (!tiles) {
          let ratio = null;
          if (futures) {
            const d = nyDateOf(b.capturedAt);
            if (!ratios.has(d)) ratios.set(d, await this.captures.ratiosOf(etf, d));
            ratio = ratios.get(d).find(r => r.capturedAt === b.capturedAt && r.root === root)?.ratio ?? null;
          }
          try { tiles = captureTiles(await this.captures.load(etf, b.capturedAt), { sel, ratio }); } catch (e) { tiles = { tiles: [], error: 'capture unreadable: ' + String(e.message || e) }; }
          if (!futures || tiles.ratio) { cache.set(ck, tiles); if (cache.size > 2000) cache.delete(cache.keys().next().value); } // a ratio may still be recorded later
        }
        Object.assign(row, { tiles: tiles.tiles, spot: tiles.spot ?? null, ratio: tiles.ratio ?? null, partial: Boolean(tiles.partial), error: tiles.error ?? null, expiries: tiles.expiries ?? [] });
        if (futures && !row.ratio) out.missingRatio++;
      }
      out.buckets.push(row);
    }
    if (!out.captures) out.note = 'no ' + etf + ' chain captured in this range (captures exist only from when TradeDesk fetched chains)';
    else if (out.missingRatio) out.note = out.missingRatio + ' bucket(s) have no ' + root + '/' + etf + ' ratio recorded with their capture — shown at ' + etf + ' strikes';
    return out;
  }
  /**
   * The futures ÷ ETF ratio at the last regular-hours close (close-ratio.mjs), or null in regular hours and until Schwab's
   * history has answered (the live ratio below is used meanwhile). Asked once per closed period per chart contract, again
   * after 3 hours, and after a minute when it failed. In regular hours what is held is dropped.
   */
  frozenRatio(futuresId, etf, now = Date.now()) {
    if (!futuresId.startsWith('rithmic|') && !futuresId.startsWith('schwab|')) return null; // a replay or the simulator has its own prices and clock
    const [open, close] = rthWindow('US', now);
    if (now >= open && now < close) { this.closeRatios.clear(); return null; }
    const key = futuresId + '|' + etf, held = this.closeRatios.get(key), fresh = held?.value && now - held.at < 3 * 3600e3;
    if (!fresh && !held?.pending && (!held || held.value || now - held.at >= 60e3) && this.schwab?.api?.priceHistory && this.schwabReady()) {
      const [exchange, symbol] = String(futuresId.split('|')[1] || '').split(':'), name = this.schwab.futureName?.(exchange, symbol);
      if (name) {
        const entry = { value: held?.value ?? null, at: held?.at ?? now, pending: true }; this.closeRatios.set(key, entry);
        void closeRatio(this.schwab.api, name, etf, now).then(v => v, () => null).then(v => { if (this.closeRatios.get(key) === entry) this.closeRatios.set(key, { value: v, at: Date.now(), pending: false }); });
      }
    }
    return fresh ? held.value : null;
  }
  /**
   * Futures/ETF ratio. Live when both last prices are fresh (≤ 15 s apart, ≤ 2 min old); else
   * the chain's underlying last with the futures last seen within 2 minutes of the chain; else
   * the last good ratio, labelled with its time.
   */
  projection(futuresId, etf, chain) {
    // Outside regular hours the ratio is the one at the last session close (Kevin, 2026-11-11), the same as the Futures panel shows.
    const frozen = this.frozenRatio(futuresId, etf);
    if (frozen) return { ratio: frozen.ratio, basis: 'ratio ' + frozen.ratio.toFixed(4) + ' = ' + frozen.future + ' / ' + etf + ' ' + frozen.etf + ' at the ' + CT_CLOSE.format(new Date(frozen.at)) + ' CT close (' + frozen.session + ' session; frozen outside regular hours)' };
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
  remove(client, marketId) {
    const w = this.watch.get(marketId); if (!w) return; w.clients.delete(client);
    if (!w.clients.size) { // a futures-option board the capture schedule keeps stays; every other board is released
      this.watch.delete(marketId);
      const keep = this.scheduleSettings().enabled && this.service.markets.has(marketId) ? this.kept.get(marketId) : null;
      if (!keep) this.kept.delete(marketId);
      if (keep && (keep === 'cme' ? this.boards : this.fopBoards).has(marketId)) this.log('[desk] gamma: ' + (keep === 'cme' ? 'options on the future' : 'Schwab futures options') + ' board kept for ' + marketId + ' after ' + (client.label || 'its last client') + ' stopped watching — the capture schedule keeps a board whose last result was the market\'s gamma source (settings.schwab.chainSchedule); it stops when the schedule is off, the source disconnects or the market is removed');
      this.stopBoards(marketId, keep, 'the market is no longer watched (' + (client.label || 'its last client') + ' stopped watching)');
      this.releaseUnwatchedLive();
    }
  }
  /**
   * Stop a market's futures-option boards except the `except` source's ('cme' | 'schwab-fop'), logging each stop with `why`.
   * The capture schedule's keep goes with the board unless `forget` is false: a stop for a temporary source disconnection keeps
   * the entry, so the schedule starts the board again once the source is connected (captureTick).
   */
  stopBoards(marketId, except = null, why = 'released', forget = true) {
    const b = this.boards.get(marketId); if (b && except !== 'cme') { const n = b.contracts.size; b.stop(); this.boards.delete(marketId); if (forget && this.kept.get(marketId) === 'cme') this.kept.delete(marketId); this.log('[desk] gamma: options on the future board stopped for ' + marketId + ' — ' + why + '; its ' + n + ' option quote subscriptions are released'); }
    const f = this.fopBoards.get(marketId); if (f && except !== 'schwab-fop') { f.stop(); this.fopBoards.delete(marketId); if (forget && this.kept.get(marketId) === 'schwab-fop') this.kept.delete(marketId); this.log('[desk] gamma: Schwab futures options board stopped for ' + marketId + ' — ' + why); }
  }
  /** A watched live market whose result came from options on the future: its board is kept for the capture schedule. */
  noteKept(marketId, result) {
    if (this.watch.has(marketId) && !marketId.startsWith('replay')) {
      // Kept only when that source is the view's chosen mode, or the market's only source (a future with no ETF chain: CL, GC, ZN …): a board
      // that `auto` fell back to while Schwab was unavailable is a stopgap and stops with its last watcher (the Sunday-night NQ case).
      const mode = this.watch.get(marketId)?.mode, onlySource = mode === 'auto' && result.source === 'cme' && marketId.startsWith('rithmic|') && !this.underlyingOf(marketId).etf; // live markets only: the simulator's boards are not captured on auto
      if (result.status === 'ok' && (result.source === 'cme' || result.source === 'schwab-fop') && (mode === result.source || onlySource)) this.kept.set(marketId, result.source);
      else if (result.status === 'ok') this.kept.delete(marketId);
    }
    return result;
  }
  /**
   * Capture schedule (docs/OPTIONS.md §9), every CAPTURE_TICK_MS while the desk runs: kept futures-option boards of unwatched
   * markets are computed and captured (≤ 1 a minute, captureFop) while their source is connected; scheduled Schwab symbols
   * whose chain is ≥ chainMaxAge old are fetched (chain(): ≤ 1 request a minute per symbol). Never logs in; one tick at a time.
   */
  async captureTick(now = this.clock()) {
    if (this.closed || this.ticking) return;
    const cfg = this.scheduleSettings(); if (!cfg.enabled) return;
    this.ticking = true;
    try {
      for (const [id, src] of [...this.kept]) {
        if (this.closed) return;
        if (this.watch.has(id)) continue; // the view's own refresh runs it
        if (!this.service.markets.has(id)) { this.kept.delete(id); this.stopBoards(id, null, 'the market was removed from the desk'); continue; }
        const feed = id.split('|')[0];
        const up = src === 'schwab-fop' ? Boolean(this.schwab && this.schwabReady() && this.schwab.streaming?.()) : this.service.sourceStatus?.[feed]?.state === 'connected';
        if (!up) { this.stopBoards(id, null, 'its source is not connected (the capture schedule starts it again once connected)', false); continue; } // started fresh once connected again: no stale quotes are captured; the keep stays
        await this.refresh(id, src).catch(() => {});
      }
      if (!this.schwab?.api || !this.schwabReady()) return;
      for (const sym of this.scheduledSymbols(cfg.maxSymbols, now)) {
        if (this.closed || !this.schwabReady()) return;
        const c = this.chains.get(sym);
        if (c?.pending || (c?.chain && now - c.at < this.chainMaxAge) || (c?.error && now - c.errorAt < this.chainMaxAge)) continue;
        await this.chain(sym, { scheduled: true }).catch(() => {});
      }
    } finally { this.ticking = false; }
  }
  /**
   * Schwab chain symbols the schedule keeps captured (≤ max), in order: chains a gamma view used this run for markets still on
   * the desk; live Rithmic ES/MES/NQ/MNQ → the index chain when today's capability check passed, else the ETF; US stocks/ETFs.
   */
  scheduledSymbols(max, now = this.clock()) {
    const desk = [...this.service.markets.keys()].filter(id => !id.startsWith('replay')), out = [];
    const add = s => { if (s && SAFE.test(s) && !out.includes(s)) out.push(s); };
    for (const id of desk) { const r = this.results.get(id); if (r?.source === 'schwab' && !this.kept.has(id)) add(r.chainSymbol || this.underlyingOf(id).etf); }
    for (const id of desk) {
      const u = this.underlyingOf(id); if (!u.futures || !u.etf || !id.startsWith('rithmic|') || this.kept.has(id)) continue;
      const ix = INDEX_FOR_FUTURE[u.root], cap = this.indexCaps.get(ix);
      add(this.indexChainsEnabled() && cap?.date === nyDateOf(now) && cap.state === 'works' ? ix : u.etf);
    }
    for (const id of desk) { const u = this.underlyingOf(id); if (!u.futures && id.startsWith('schwab|')) add(u.etf); }
    return out.slice(0, max);
  }
  /**
   * Chain symbols a watched gamma view can use: each market's ETF/stock and the index chain its result came from. The live
   * option subset (LEVELONE_OPTIONS) of any other symbol is released — when the last gamma view on it closes, not only when
   * Schwab stops (server-residuals). The next chain use re-subscribes it (chain()).
   */
  releaseUnwatchedLive() {
    const used = new Set();
    for (const id of this.watch.keys()) { const { etf } = this.underlyingOf(id); if (etf) used.add(etf); const r = this.results.get(id); if (r?.chainSymbol) used.add(r.chainSymbol); }
    for (const [symbol, L] of [...this.live]) if (!used.has(symbol)) { L.release?.([...L.keys]); this.live.delete(symbol); }
  }
  /**
   * Futures-option chains (cme: Black-76 from the feed's option quotes; schwab-fop: from Schwab's futures-option stream) go into
   * the same capture store as Schwab chains (F14.13 / E28), at most one per fopCaptureMs per future and source, under
   * fopCaptureKey (strikes are the future's own: no ratio). Replayed markets never capture.
   */
  captureFop(marketId, source, packed) {
    if (!this.captures || !packed || marketId.startsWith('replay')) return;
    const key = fopCaptureKey(source, splitKey(marketId.split('|')[1]).symbol); if (!SAFE.test(key)) return;
    const seen = (this.fopCaptured ||= new Map()), last = seen.get(key) ?? -Infinity;
    if (packed.capturedAt - last < (this.fopCaptureMs ?? 60e3)) return;
    seen.set(key, packed.capturedAt);
    void this.captures.save(packed, key).then(() => { this.captureError = null; }, e => { this.captureError = 'futures-option chain capture not saved: ' + String(e.message || e); });
  }
  /**
   * The capture-store key a market's chains are kept under: its ETF/stock, else — a
   * future without an ETF, or a future whose gamma source is options on the future — the futures-option key of its source
   * (the live result's, else the first with captures: Schwab stream, then the feed). { key, projected } — projected = the
   * future ETF strikes are projected onto (null for futures-option captures, whose strikes are the future's own).
   */
  async captureKeyFor(marketId) {
    const { etf, futures } = this.underlyingOf(marketId), source = this.results.get(marketId)?.source;
    if (futures && (source === 'cme' || source === 'schwab-fop')) return { key: fopCaptureKey(source, futures), projected: null, fop: source };
    if (etf) return { key: etf, projected: futures, fop: null };
    if (!futures || !this.captures) return { key: null, projected: null, fop: null };
    for (const s of ['schwab-fop', 'cme']) { const k = fopCaptureKey(s, futures); if ((await this.captures.dates(k)).length) return { key: k, projected: null, fop: s }; }
    return { key: null, projected: null, fop: null };
  }
  dropClient(client) { for (const id of [...this.watch.keys()]) this.remove(client, id); }
  async tick() { for (const [id, w] of this.watch) await this.refresh(id, w.mode).catch(() => {}); }
  close() {
    this.closed = true; // the capture schedule stops; a chain answer arriving later is not saved
    const n = this.boards.size + this.fopBoards.size;
    for (const b of this.boards.values()) b.stop(); for (const b of this.fopBoards.values()) b.stop(); this.boards.clear(); this.fopBoards.clear(); this.kept.clear();
    if (n) this.log('[desk] gamma: ' + n + ' futures-option board' + (n === 1 ? '' : 's') + ' stopped — desk stop');
    for (const L of this.live.values()) L.release?.([...L.keys]); this.live.clear();
  }
}

/**
 * CME options on a charted future from Schwab's streamer (LEVELONE_FUTURES_OPTIONS; docs/OPTIONS.md §14).
 * Schwab has no futures-option chain request and sends no Greeks: the contract list is built from the
 * product's listed expiries and strike grid (core futuresOptionCandidates), validated by what the stream
 * returns (a symbol with no record after `silentMs` counts as not listed and is unsubscribed), and IV /
 * gamma are Black-76 by TradeDesk against the charted future's price F.
 */
export class SchwabFuturesOptionsBoard {
  constructor(gex, marketId, { expirations = 2, strikes = 40, rate = 0, silentMs = 20e3, recenterSteps = 8 } = {}) {
    this.gex = gex; this.marketId = marketId; this.o = { expirations, strikes, rate, silentMs, recenterSteps };
    this.state = 'idle'; this.reason = ''; this.quotes = new Map(); this.release = null; this.cand = null; this.lastChain = null; this.started = 0;
  }
  get market() { return this.gex.service.markets.get(this.marketId); }
  spot() { const m = this.market, t = m?.lastTick ?? m?.center?.(); return t == null ? null : t * m.inst.tickSize; }
  start(now = Date.now()) {
    const schwab = this.gex.schwab, symbol = splitKey(this.marketId.split('|')[1]).symbol;
    if (!schwab || !this.gex.schwabReady()) { this.state = 'error'; this.reason = this.gex.service.sourceStatus.schwab?.reason === 'login-needed' ? 'Schwab login needed — run TradeDesk.cmd schwab-login' : 'Schwab is not connected'; return; }
    if (typeof schwab.streaming !== 'function' || !schwab.streaming()) { this.state = 'error'; this.reason = 'needs the Schwab streamer (REST polling has no futures options); waiting for it to connect'; return; }
    const F = this.spot(); if (!(F > 0)) { this.state = 'error'; this.reason = 'waiting for a live ' + symbol + ' price'; return; }
    const cand = futuresOptionCandidates(symbol, { asOf: now, F, expirations: this.o.expirations, strikes: this.o.strikes });
    if (cand.error || !cand.contracts.length) { this.state = 'error'; this.reason = cand.error || 'no listed expiry within 45 days exercises into ' + symbol; return; }
    this.cand = cand; this.quotes = new Map(cand.contracts.map(c => [c.key, { ...c, rec: {}, seen: false }])); this.started = now; this.notListed = 0;
    this.release = schwab.watchFuturesOptions([...this.quotes.keys()], f => { const q = this.quotes.get(f.key); if (q) { Object.assign(q.rec, f); q.seen = true; } });
    this.state = 'live'; this.reason = `${this.quotes.size} futures options subscribed (${cand.series.map(s => s.code + (s.date ? ' ' + s.date : '')).join(', ')})`;
  }
  stop() { this.release?.(); this.release = null; this.quotes.clear(); this.state = 'idle'; }
  status(reason = this.reason) { return { market: this.marketId, source: 'schwab-fop', status: this.state === 'error' ? 'unavailable' : 'loading', reason, levels: [], profile: [], delayed: null }; }
  compute(now = Date.now()) {
    if (this.state === 'idle' || (this.state === 'error' && now - this.started > 15e3)) { this.started = now; this.start(now); }
    if (this.state !== 'live') return this.status();
    const F = this.spot(), inst = this.market?.inst; if (!(F > 0) || !inst) return this.status('waiting for the futures price');
    // Re-centre the strike grid when the future has moved away, and roll past expired series.
    if (Math.abs(F - this.cand.center) > this.o.recenterSteps * this.cand.step || this.cand.series.some(s => s.expiryMs != null && now >= s.expiryMs)) { this.stop(); this.start(now); if (this.state !== 'live') return this.status(); }
    const cand = this.cand, product = cand.product, stdMult = PRODUCTS[product]?.pointValue ?? inst.pointValue;
    const cov = { subscribed: this.quotes.size, answered: 0, silent: 0, waiting: 0, mismatch: 0, otherUnderlying: 0, expiryDiffers: 0, noExpiry: 0, noOi: 0, delayed: 0, realtime: 0 };
    const usable = [], silentKeys = [];
    for (const q of this.quotes.values()) {
      if (!q.seen) { if (now - this.started > this.o.silentMs) { cov.silent++; silentKeys.push(q.key); } else cov.waiting++; continue; }
      cov.answered++; const r = q.rec;
      if (r.delayed === true) cov.delayed++; else if (r.delayed === false) cov.realtime++;
      if ((r.strike != null && Math.abs(r.strike - q.strike) > 1e-9) || (r.putCall && r.putCall !== q.putCall)) { cov.mismatch++; continue; }
      if (r.underlying && r.underlying.replace(/^\//, '') !== cand.underlying.replace(/^\//, '')) { cov.otherUnderlying++; continue; }
      let expiration = q.expiration, expiryMs = q.expiryMs;
      if (r.expiryMs > 0) { const d = CHICAGO_DATE.format(new Date(r.expiryMs)); if (expiration == null) { expiration = d; expiryMs = zonedTimeMs(d, 15, 0, 'America/Chicago'); } else if (d !== expiration) cov.expiryDiffers++; }
      if (expiration == null) { cov.noExpiry++; continue; }
      if (!(Number.isInteger(r.oi) && r.oi >= 0)) cov.noOi++;
      usable.push({ symbol: q.key, expiration, expiryMs, putCall: q.putCall, strike: q.strike, bid: r.bid, ask: r.ask, mark: r.mark, last: r.last, settle: r.settle, oi: Number.isInteger(r.oi) ? r.oi : null, volume: Number.isInteger(r.volume) ? r.volume : null, multiplier: r.multiplier > 0 ? r.multiplier : stdMult });
    }
    if (silentKeys.length) { // validated by the stream: never answered → not listed; free the symbols
      for (const k of silentKeys) this.quotes.delete(k);
      this.release?.(silentKeys);
      this.notListed = (this.notListed || 0) + silentKeys.length;
    }
    cov.silent = this.notListed || 0; cov.subscribed = this.quotes.size;
    const delayed = cov.delayed && !cov.realtime ? true : cov.realtime && !cov.delayed ? false : cov.delayed && cov.realtime ? 'mixed' : null;
    const priced = priceFuturesOptions(usable, { F, asOf: now, r: this.o.rate }), pc = priced.coverage;
    const contracts = priced.contracts.filter(c => c.gamma != null && Number.isInteger(c.oi));
    const label = cand.underlying + ' futures options (Schwab stream · Black-76 by TradeDesk)', delayedText = delayed === true ? 'DELAYED' : delayed === false ? 'REAL-TIME' : delayed === 'mixed' ? 'MIXED real-time/delayed' : 'delay unknown';
    const reason = `${cov.answered}/${cov.subscribed + cov.silent} symbols answered · ${cov.silent} not listed (silent) · ${cov.waiting} waiting · ${pc.ivSolved} IV solved, ${pc.otmSide} IV from the other side, ${pc.noPrice} no quote, ${pc.noIv} no IV · ${cov.noOi} without OI` +
      (cov.mismatch ? ` · ${cov.mismatch} strike/type mismatch` : '') + (cov.otherUnderlying ? ` · ${cov.otherUnderlying} on another future` : '') + (cov.expiryDiffers ? ` · ${cov.expiryDiffers} stream expiry date differs from the listing rule` : '') + (cand.otherUnderlying.length ? ` · expiries on the next future skipped: ${cand.otherUnderlying.slice(0, 3).join(', ')}` : '') +
      (delayed === true || delayed === 'mixed' ? ' · option quotes are delayed while F is live: IVs and gamma are skewed' : '');
    this.lastChain = usable.length ? packChain({ source: 'schwab-fop', underlying: cand.underlying, spot: F, capturedAt: now, delayed, standardMultiplier: stdMult, underlyingPointValue: stdMult, gammaFrom: 'Black-76 by TradeDesk, r=' + this.o.rate,
      contracts: priced.contracts.map(c => ({ symbol: c.symbol, expiration: c.expiration, settlement: 'P', putCall: c.putCall, strike: c.strike, multiplier: c.multiplier, nonStandard: false, gamma: c.gamma, iv: c.iv, openInterest: c.oi, volume: c.volume,
        bid: c.bid ?? null, ask: c.ask ?? null, mark: c.mark ?? null, lastPrice: c.last ?? null })) }) : null; // stream quotes kept with the capture
    if (!contracts.length) return { ...this.status(`no priced futures options with open interest yet · ${reason}`), status: 'loading', delayed, delayedText };
    const g = computeGex(contracts.map(c => ({ putCall: c.putCall, strike: c.strike, gamma: c.gamma, openInterest: c.oi, multiplier: c.multiplier, dte: Math.max(0, Math.round((Date.parse(c.expiration + 'T00:00:00Z') - Date.parse(nyDateOf(now) + 'T00:00:00Z')) / 86400e3)) })), F);
    const extra = this.gex.analyticsFor(this.lastChain, 'black76', this.o.rate, 'fop|' + this.marketId);
    return { market: this.marketId, source: 'schwab-fop', status: 'ok', label, reason, delayed, delayedText, computedAt: now, stamp: String(Math.floor(now / 5000)), capturedAt: now, underlying: cand.underlying, spot: F, ratio: 1, projectedTo: inst.symbol,
      method: { ...GEX_METHOD, greeks: 'Black-76 IV and gamma by TradeDesk from Schwab futures-option quotes (mid, else mark/last/settlement), r=' + this.o.rate + ', expiry 15:00 America/Chicago', selection: `nearest ${this.o.expirations} expiries exercising into ${cand.underlying} × ${this.o.strikes} grid strikes (step ${cand.step})` },
      levels: [...gexLevels(g), ...(extra.levels ?? [])], profile: g.strikes.map(s => ({ ...s, price: s.strike })), totals: { call: g.totalCall, put: g.totalPut, net: g.netTotal }, contracts: contracts.length,
      analytics: extra.analytics ?? null, series: extra.series ?? null, coverage: { ...cov, ...pc } };
  }
}

/** The panel's selection, reduced to selectChain's known keys and types (anything else → the default). */
export function heatmapSelection(sel) {
  const o = {}, s = sel && typeof sel === 'object' ? sel : {}, n = (v, lo, hi) => Number.isFinite(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : undefined;
  if (['near', 'ex0dte', '0dte', 'all'].includes(s.expiries) || /^\d{4}-\d{2}-\d{2}$/.test(String(s.expiries ?? ''))) o.expiries = s.expiries;
  if (['count', 'pct', 'all'].includes(s.strikes)) o.strikes = s.strikes;
  for (const [k, lo, hi] of [['near', 1, 20], ['count', 1, 500], ['pct', 0.1, 100], ['days', 0, 45], ['minDte', 0, 45], ['maxDte', 0, 45]]) { const v = n(s[k], lo, hi); if (v != null) o[k] = v; }
  return o;
}

const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
const SAFE = /^(?!\.)[A-Z0-9$.\-]{1,16}(\/[A-Z]{1,4})?$/;
/** A symbol's folder: BRK/B goes in one folder, BRK~B. */
const captureFolder = symbol => String(symbol).replace('/', '~');
/** Capture-store key of a futures-option chain: 'CME-<future>' (feed quotes, Black-76) or 'SFOP-<future>' (Schwab stream). */
export const fopCaptureKey = (source, futuresSymbol) => (source === 'cme' ? 'CME-' : 'SFOP-') + futuresSymbol;
/**
 * Stored option-chain captures (F14.13, docs/OPTIONS.md §9):
 * <root>/<SYMBOL>/<New York date>/<capturedAt>.json.gz (packed format v1) and ratios.jsonl
 * (futures/ETF projection ratios recorded with a capture). Days older than retentionDays go.
 */
export class ChainStore {
  constructor(root, { retentionDays = 30 } = {}) { this.root = root; this.retentionDays = retentionDays; this.pruned = new Map(); this.inflight = new Set(); }
  dir(symbol, date) { if (!SAFE.test(symbol)) throw Error('bad symbol'); return join(this.root, captureFolder(symbol), date); }
  /** Resolves when every save started so far has finished (written or failed). For tests: the live capture saves are fire-and-forget. */
  flush() { return Promise.allSettled([...this.inflight]); }
  save(packed, key = packed.underlying) {
    const p = this.write(packed, key), done = () => this.inflight.delete(p);
    this.inflight.add(p); p.then(done, done);
    return p;
  }
  async write(packed, key) {
    const date = nyDateOf(packed.capturedAt), dir = this.dir(key, date);
    await mkdir(dir, { recursive: true });
    const file = join(dir, packed.capturedAt + '.json.gz'), temp = file + '.tmp';
    await writeFile(temp, await gzipAsync(JSON.stringify(packed))); await rename(temp, file);
    if (this.pruned.get(key) !== date) { this.pruned.set(key, date); await this.prune(key, date); }
    return file;
  }
  async dates(symbol) { try { return (await readdir(join(this.root, captureFolder(symbol)))).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return []; } }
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
  /** The stored chain as stored (Schwab's own price in `spot`, no anchor): a consumer that computes at a price anchors it; chainFor re-packs it for the panel, which anchors on unpack. */
  async load(symbol, capturedAt) { return unpackChain(JSON.parse(String(await gunzipAsync(await readFile(join(this.dir(symbol, nyDateOf(capturedAt)), capturedAt + '.json.gz')))))); }
  /** Capture times (at or before `at`) of the day of `at` and the previous stored day. */
  async recent(symbol, at) {
    if (!SAFE.test(symbol)) return [];
    const day = nyDateOf(at), out = [];
    for (const date of (await this.dates(symbol)).filter(d => d <= day).slice(-2)) out.push({ date, times: (await this.times(symbol, date)).filter(t => t <= at) });
    return out;
  }
  async noteRatio(symbol, capturedAt, root, ratio, basis) { const dir = this.dir(symbol, nyDateOf(capturedAt)); await mkdir(dir, { recursive: true }); await appendFile(join(dir, 'ratios.jsonl'), JSON.stringify({ capturedAt, root, ratio, basis }) + '\n'); }
  /** Every ratio recorded on a New York date (partial lines skipped). */
  async ratiosOf(symbol, date) {
    let text = ''; try { text = await readFile(join(this.dir(symbol, date), 'ratios.jsonl'), 'utf8'); } catch { return []; }
    const out = []; for (const line of text.split('\n')) { try { const r = JSON.parse(line); if (r.ratio > 0) out.push(r); } catch { /* partial line */ } }
    return out;
  }
  async ratioFor(symbol, capturedAt, root) {
    let text = ''; try { text = await readFile(join(this.dir(symbol, nyDateOf(capturedAt)), 'ratios.jsonl'), 'utf8'); } catch { return null; }
    for (const line of text.split('\n')) { try { const r = JSON.parse(line); if (r.capturedAt === capturedAt && r.root === root && r.ratio > 0) return r; } catch { /* partial line */ } }
    return null;
  }
  async prune(symbol, today) {
    const cutoff = nyDateOf(Date.parse(today + 'T12:00:00Z') - this.retentionDays * 86400e3);
    for (const date of await this.dates(symbol)) if (date < cutoff) await rm(join(this.root, captureFolder(symbol), date), { recursive: true, force: true });
  }
}
