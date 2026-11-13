// Breadth reader for the watch panels (Regime, Anchors, Internals, Fear, Futures, Sectors, Themes, Macro, Mega-caps). It asks Schwab for the numbers the panels
// need, applies Kevin's rules (src/core/breadth.mjs, src/core/futures-board.mjs) and sends one snapshot to every window that
// has a watch panel open. Read-only market data: nothing here is recorded, and nothing is fed to the charts or the engine.
//
// What it asks, while at least one panel is open and Schwab is connected:
//   every second    one quote request for all the symbols below (the four futures ride in the same request)
//   every minute    today's regular-hours 1-minute bars of the seven anchors (VWAP from the 8:30 CT open, opening range)
//                   and of $TICK (cumulative TICK); every 10 minutes outside market hours
//   once a day      daily bars of SPY and QQQ (the 20-day average, yesterday's high and low)
//   at the start    the last hour of 1-minute history for VIX and advancers/decliners, and 90 minutes for the four
//                   futures, so the look-back checks have their history at once, also after a desk restart
//   once per close  outside regular hours, NQ and ES in the minute of the last close: the frozen ratios (close-ratio.mjs)
//   every 3 seconds at most, one history request for the Sectors and Themes funds (their quotes ride in the one quote
//                   request): each fund's 1-minute bars every 5 minutes (30 outside market hours) and its daily bars once
//                   a day. About 8 requests a minute once filled; the first fill of 37 funds takes about 4 minutes.
//                   The Macro panel rides the same queue, ahead of the funds: 90 minutes of 1-minute history once for each
//                   of its five futures, and $TNX, $TYX, UUP and HYG read like four more funds (under 1 request a minute more).
//                   Its nine quotes ride in the one quote request.
//                   The Mega-caps stocks are read like seven more funds.
//   after the close two minutes after the bell, every symbol's minute bars once more, so the close shown is the real last minute
// All of it goes through the desk's own Schwab request limiter (SchwabApi.slot).

import { rthWindow } from '../../src/core/session.mjs';
import { ANCHORS, REGIME_SYMBOLS, breadthSnapshot, lastSession, normaliseBreadthSettings, nyDay, usable } from '../../src/core/breadth.mjs';
import { FUTURES, FUTURE_QUOTES, RATIO_PAIRS, contractOf, futuresBoard } from '../../src/core/futures-board.mjs';
import { SECTOR_BENCHMARK, SECTOR_DEFAULTS, THEME_BENCHMARK, THEME_DEFAULTS, normaliseFunds, rotationBoard } from '../../src/core/rotation.mjs';
import { MACRO_FUNDS, MACRO_QUOTES, MACRO_ROOTS, macroBoard, macroContractOf } from '../../src/core/macro.mjs';
import { MEGA_DEFAULTS, megaBoard } from '../../src/core/megacaps.mjs';
import { closeRatio } from './close-ratio.mjs';

export const BREADTH_QUOTES = [...ANCHORS, '$TICK', '$TICQE', '$ADVN', '$DECN', '$ADVQE', '$DECQE', '$UVOL', '$DVOL', '$UVOQE', '$DVOQE', '$TRIN', '$TRIQE', '$VIX', '$VXN', '$VIX9D', '$VIX3M', ...FUTURE_QUOTES, ...MACRO_QUOTES];
const DAY = 86400e3, MINUTE_PARAMS = { periodType: 'day', frequencyType: 'minute', frequency: '1', needExtendedHoursData: 'false' };
const PLAIN = { 'login-needed': 'Schwab login has expired', throttle: 'Schwab asked the desk to slow down' };

/**
 * Schwab's quote reply → { symbol: { last, open, prevClose, t, tradeT, regularLast } }; t is the newer of the trade and quote
 * times, tradeT the last trade's, regularLast the regular-hours last price (the close, once the session has ended). A future
 * comes back keyed by its front contract (/ESZ26): it is filed under the name asked (/ES) with the desk's contract name
 * (ESZ6) and its expiry. For a future, prevClose is the prior settlement.
 */
export function readQuotes(reply) {
  const out = {};
  for (const [sym, d] of Object.entries(reply || {})) {
    const q = d?.quote; if (!q) continue;
    const fut = contractOf(sym) || macroContractOf(sym), row = { last: q.lastPrice ?? null, open: q.openPrice ?? null, prevClose: q.closePrice ?? null, t: Math.max(Number(q.tradeTime) || 0, Number(q.quoteTime) || 0) || null, tradeT: Number(q.tradeTime) || null, regularLast: d.regular?.regularMarketLastPrice ?? null };
    if (fut) out['/' + fut.root] = { ...row, contract: fut.contract, expiry: Number(d.reference?.futureExpirationDate) || null };
    else out[sym] = row;
  }
  return out;
}
/** Minute bars → look-back samples at each bar's close time; `value` picks the number (null = skip the bar). */
const samplesOf = (bars, value) => bars.map(b => ({ t: b.datetime + 60e3, v: value(b) })).filter(x => usable(x.v));
/** Advancers minus decliners per minute, from the two symbols' bars matched by time. */
/** Seeds from history joined to the samples already taken: the history wins where the two overlap; an hour before the newest is kept. */
function mergeSamples(lists, key, seeds, now) { const first = seeds[0]?.t ?? Infinity, last = seeds.at(-1)?.t ?? -Infinity; lists[key] = [...seeds, ...lists[key].filter(x => x.t < first || x.t > last)].sort((a, b) => a.t - b.t).filter(x => x.t > (seeds.at(-1)?.t ?? now) - 60 * 60e3); }
function netSamples(up, down) { const d = new Map(down.map(b => [b.datetime, b.close])); return samplesOf(up.filter(b => d.has(b.datetime)), b => b.close - d.get(b.datetime)); }

export class BreadthReader {
  /**
   * api()        the SchwabApi (quotes, history, priceHistory)
   * connected()  whether Schwab is connected now
   * settings()   the saved breadth settings (any shape; normalised here)
   */
  constructor({ api, connected, settings, now = () => Date.now(), pollMs = 1000, window = ms => rthWindow('US', ms), log = text => console.log(text) }) {
    this.api = api; this.connected = connected; this.settings = settings; this.now = now; this.pollMs = pollMs; this.window = window; this.log = log;
    this.watchers = new Set(); this.timer = null; this.busy = false; this.slowBusy = false;
    this.quotes = {}; this.quotesAt = null; this.error = null; this.last = null;
    this.minute = {}; this.minuteAt = 0; this.daily = {}; this.dailyDay = ''; this.samples = { vix: [], adN: [], adQ: [] }; this.seeded = false;
    // Futures board: each future's recent prices, the ratios at the last close, and what the reader saw change.
    this.futSamples = Object.fromEntries([...FUTURES, ...MACRO_ROOTS].map(r => [r, []])); this.futSeeded = false;
    this.macroHeld = null; this.macroSeeded = {}; this.macroSeedTryAt = {}; // Macro: which of its futures have their look-back history, and when each was last asked
    this.frozen = {}; this.frozenFor = null; this.frozenTryAt = 0;
    this.settle = {}; this.contracts = {}; this.rolled = {};
    // Sectors and Themes: each fund's session minute bars and daily bars, and when each was last asked for.
    this.fundBars = {}; this.fundDaily = {}; this.fundAt = {}; this.fundDailyDay = {}; this.fundBusy = false; this.fundTryAt = 0;
    this.wasOpen = false; this.closedAt = 0; // when the reader saw regular hours end
  }
  /** The two fund lists, from the saved settings (Kevin's lists when none are saved). */
  funds() { const s = this.settings() || {}; return { sectors: normaliseFunds(s.sectors, SECTOR_DEFAULTS), themes: normaliseFunds(s.themes, THEME_DEFAULTS), megacaps: normaliseFunds(s.megacaps, MEGA_DEFAULTS) }; }
  fundSymbols() { const f = this.funds(); return [...new Set([...f.sectors, ...f.themes, ...f.megacaps].map(x => x.symbol))]; }
  /** Bars last read before two minutes after the bell do not hold the session's last minute yet: they are read once more. */
  closeDue(at, now) { return this.closedAt > 0 && now - this.closedAt >= 120e3 && at < this.closedAt + 120e3; }
  /**
   * One history request for the funds, at most every 3 seconds, never awaited by the 1-second quote: first a fund with no
   * minute bars yet, then one whose daily bars are not today's, then the fund whose minute bars are oldest and due.
   * The anchors' minute bars and SPY/QQQ's daily bars are already read by slow().
   */
  async rotate() {
    const now = this.now(); if (this.fundBusy || now - this.fundTryAt < 3000) return;
    const open = this.state(now) === 'open', day = nyDay(now), every = open ? 300e3 : 1800e3;
    const syms = [...new Set([...MACRO_FUNDS, ...this.fundSymbols()])], needMinute = syms.filter(s => !ANCHORS.includes(s)), needDaily = syms.filter(s => !REGIME_SYMBOLS.includes(s));
    const oldest = needMinute.filter(s => now - (this.fundAt[s] || 0) >= every || this.closeDue(this.fundAt[s] || 0, now)).sort((a, b) => (this.fundAt[a] || 0) - (this.fundAt[b] || 0))[0];
    const seed = MACRO_ROOTS.find(r => !this.macroSeeded[r] && now - (this.macroSeedTryAt[r] || 0) >= 30e3);
    const job = seed ? ['seed', seed] : needMinute.find(s => !this.fundAt[s]) ? ['minute', needMinute.find(s => !this.fundAt[s])] : needDaily.find(s => this.fundDailyDay[s] !== day) ? ['daily', needDaily.find(s => this.fundDailyDay[s] !== day)] : oldest ? ['minute', oldest] : null;
    if (!job) return;
    this.fundBusy = true; this.fundTryAt = now; const [kind, sym] = job, api = this.api();
    try {
      if (kind === 'seed') { // a Macro future: 90 minutes of every hour's bars, like the four index futures
        this.macroSeedTryAt[sym] = now;
        const r = await api.priceHistory('/' + sym, { ...MINUTE_PARAMS, needExtendedHoursData: 'true', startDate: String(now - 90 * 60e3), endDate: String(now) });
        mergeSamples(this.futSamples, sym, samplesOf((r?.candles || []).filter(b => b?.datetime > 0).sort((a, b) => a.datetime - b.datetime), b => b.close), now); this.macroSeeded[sym] = true;
      } else if (kind === 'daily') {
        const r = await api.history(sym, 'daily', now - 10 * DAY, now);
        this.fundDaily[sym] = (r?.candles || []).filter(b => nyDay(b.datetime) < day).sort((a, b) => a.datetime - b.datetime); this.fundDailyDay[sym] = day;
      } else {
        const from = open && this.fundBars[sym] ? now - 20 * 3600e3 : now - 5 * DAY;
        const b = lastSession((await api.priceHistory(sym, { ...MINUTE_PARAMS, startDate: String(from), endDate: String(now) }))?.candles);
        if (b.length) this.fundBars[sym] = b; this.fundAt[sym] = now;
      }
    } catch (e) { // not asked again for 30 seconds; the other funds carry on
      if (kind === 'seed') { /* asked again after 30 seconds */ } else if (kind === 'daily') this.fundDailyDay[sym] = null; else this.fundAt[sym] = now - every + 30e3;
      this.fundTryAt = now + 12e3; this.log('[breadth] ' + sym + ' ' + kind + ' history not read: ' + e.message);
    } finally { this.fundBusy = false; }
  }
  add(client) { this.watchers.add(client); if (!this.timer) { this.timer = setInterval(() => void this.tick(), this.pollMs); void this.tick(); } return this.last; }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  state(now) { const [open, close] = this.window(now); return now >= open && now < close ? 'open' : 'closed'; }

  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      if (!this.connected()) this.error = 'Schwab is not connected';
      else {
        this.quotes = readQuotes(await this.api().quotes([...new Set([...BREADTH_QUOTES, ...this.fundSymbols()])])); this.quotesAt = this.now(); this.error = null;
        const open = this.state(this.quotesAt) === 'open'; if (this.wasOpen && !open) this.closedAt = this.quotesAt; this.wasOpen = open;
        this.noteFutures(this.quotesAt);
        this.sample(this.quotesAt);
        void this.slow(); void this.rotate();
      }
    } catch (e) { this.error = PLAIN[e.message] || 'Schwab did not answer (' + e.message + ')'; }
    finally { this.busy = false; }
    this.publish();
  }
  /** Futures: one price sample every 10 seconds at any hour, and what changed since the last quote (settlement, contract). */
  noteFutures(now) {
    for (const root of [...FUTURES, ...MACRO_ROOTS]) {
      const q = this.quotes['/' + root]; if (!q) continue;
      const list = this.futSamples[root], lastT = list.at(-1)?.t ?? 0;
      if (lastT && now - lastT > 180e3) { if (FUTURES.includes(root)) this.futSeeded = false; else this.macroSeeded[root] = false; }
      if (usable(q.last) && now - lastT >= 10e3) list.push({ t: now, v: q.last });
      while (list.length && now - list[0].t > 45 * 60e3) list.shift();
      // The first settlement seen says nothing about when it changed; a later different one was seen changing now.
      if (usable(q.prevClose)) { const s = this.settle[root]; if (!s) this.settle[root] = { v: q.prevClose, at: null }; else if (s.v !== q.prevClose) this.settle[root] = { v: q.prevClose, at: now }; }
      if (q.contract) { const c = this.contracts[root]; if (c && c !== q.contract) this.rolled[root] = { from: c, to: q.contract, at: now }; this.contracts[root] = q.contract; }
      if (this.rolled[root] && now - this.rolled[root].at > DAY) delete this.rolled[root];
    }
  }
  /** One look-back sample every 10 seconds in market hours; 45 minutes are kept. A gap of 3 minutes asks for the history again. */
  sample(now) {
    if (this.state(now) !== 'open') return;
    const q = this.quotes, net = (a, b) => usable(q[a]?.last) && usable(q[b]?.last) ? q[a].last - q[b].last : null;
    const next = { vix: q.$VIX?.last, adN: net('$ADVN', '$DECN'), adQ: net('$ADVQE', '$DECQE') };
    for (const [k, v] of Object.entries(next)) {
      const list = this.samples[k], lastT = list.at(-1)?.t ?? 0;
      if (lastT && now - lastT > 180e3) this.seeded = false;
      if (usable(v) && now - lastT >= 10e3) list.push({ t: now, v });
      while (list.length && now - list[0].t > 45 * 60e3) list.shift();
    }
  }
  /** Outside regular hours: the last session close the frozen ratios belong to, when they have not been read for it yet. */
  ratioDue(now, open) {
    const bar = open ? null : this.minute.SPY?.at(-1);
    return bar && this.frozenFor !== bar.datetime && now - this.frozenTryAt >= 15e3 ? bar.datetime : null;
  }
  /** The history requests: one run at a time, never awaited by the 1-second quote. */
  async slow() {
    if (this.slowBusy) return;
    const now = this.now(), open = this.state(now) === 'open', day = nyDay(now);
    const minuteDue = now - this.minuteAt >= (open ? 60e3 : 600e3) || this.closeDue(this.minuteAt, now);
    if (!minuteDue && this.dailyDay === day && this.seeded && this.futSeeded && !this.ratioDue(now, open)) return;
    this.slowBusy = true;
    try {
      const api = this.api();
      if (this.dailyDay !== day) {
        for (const sym of REGIME_SYMBOLS) { const r = await api.history(sym, 'daily', now - 45 * DAY, now); this.daily[sym] = (r?.candles || []).filter(b => nyDay(b.datetime) < day).sort((a, b) => a.datetime - b.datetime); }
        this.dailyDay = day;
      }
      const bars = async (sym, from) => lastSession((await api.priceHistory(sym, { ...MINUTE_PARAMS, startDate: String(from), endDate: String(now) }))?.candles);
      const merge = (lists, key, seeds) => mergeSamples(lists, key, seeds, now);
      if (!this.seeded) {
        const from = now - 5 * DAY, [vix, an, dn, aq, dq] = [await bars('$VIX', from), await bars('$ADVN', from), await bars('$DECN', from), await bars('$ADVQE', from), await bars('$DECQE', from)];
        merge(this.samples, 'vix', samplesOf(vix, b => b.close)); merge(this.samples, 'adN', netSamples(an, dn)); merge(this.samples, 'adQ', netSamples(aq, dq));
        this.seeded = true;
      }
      if (!this.futSeeded) {
        // Futures trade nearly all day: every hour's bars count, not one stock session's.
        for (const root of FUTURES) {
          const r = await api.priceHistory('/' + root, { ...MINUTE_PARAMS, needExtendedHoursData: 'true', startDate: String(now - 90 * 60e3), endDate: String(now) });
          merge(this.futSamples, root, samplesOf((r?.candles || []).filter(b => b?.datetime > 0).sort((a, b) => a.datetime - b.datetime), b => b.close));
        }
        this.futSeeded = true;
      }
      if (minuteDue) {
        // In market hours 20 hours back is enough for today's bars. Outside them the whole last session is needed (its open
        // for VWAP, its last minute for the close), which can be days back over a weekend or holiday.
        const from = open && this.minute.SPY ? now - 20 * 3600e3 : now - 5 * DAY;
        for (const sym of [...ANCHORS, '$TICK']) { const b = await bars(sym, from); if (b.length) this.minute[sym] = b; }
        this.minuteAt = now;
      }
      const closeAt = this.ratioDue(now, open);
      if (closeAt) {
        this.frozenTryAt = now; const next = {};
        for (const { future, etf } of RATIO_PAIRS) { const bar = this.minute[etf]?.at(-1); if (bar?.datetime === closeAt) next[future] = await closeRatio(api, '/' + future, etf, now, bar); }
        this.frozen = next;
        if (RATIO_PAIRS.every(p => next[p.future])) this.frozenFor = closeAt; // a missing one is asked again in 15 s
      }
    } catch (e) { this.minuteAt = now - (open ? 60e3 : 600e3) + 15e3; this.frozenTryAt = now; this.log('[breadth] history not read: ' + e.message + ' (tried again in 15 s)'); }
    finally { this.slowBusy = false; }
  }
  snapshot() {
    const now = this.now(), state = this.state(now), settings = normaliseBreadthSettings(this.settings());
    const s = breadthSnapshot({ now, state, quotes: this.quotes, minute: this.minute, daily: this.daily, samples: this.samples, settings, quotesAt: this.quotesAt, error: this.error });
    const settleChangedAt = Object.fromEntries([...FUTURES, ...MACRO_ROOTS].map(r => [r, this.settle[r]?.at ?? null]));
    const funds = this.funds(), minute = { ...this.fundBars, ...this.minute }, daily = { ...this.fundDaily, ...this.daily };
    const board = (list, benchmark) => ({ ...rotationBoard({ now, open: state === 'open', funds: list, benchmark, quotes: this.quotes, minute, daily, minutes: s.settings.rotationMinutes, staleSeconds: s.settings.staleSeconds, feedStale: s.feedStale }), funds: list });
    const macro = macroBoard({ now, open: state === 'open', quotes: this.quotes, minute, daily, samples: this.futSamples, settleChangedAt, minutes: s.settings.macroMinutes, creditHygPct: s.settings.creditHygPct, creditQqqPct: s.settings.creditQqqPct, movePct: s.settings.macroMovePct, moveYield: s.settings.macroMoveYield, holdSeconds: s.settings.macroHoldSeconds, held: this.macroHeld, staleSeconds: s.settings.staleSeconds, feedStale: s.feedStale });
    this.macroHeld = macro.hold; // the read shown, and the one waiting to replace it
    const megacaps = { ...megaBoard({ now, open: state === 'open', stocks: funds.megacaps, quotes: this.quotes, minute, daily, minutes: s.settings.rotationMinutes, staleSeconds: s.settings.staleSeconds, feedStale: s.feedStale }), funds: funds.megacaps };
    return { ...s, macro, megacaps, rotation: { sectors: board(funds.sectors, SECTOR_BENCHMARK), themes: board(funds.themes, THEME_BENCHMARK) }, futures: futuresBoard({ now, rth: state === 'open', quotes: this.quotes, samples: this.futSamples, frozen: this.frozen, settleChangedAt, rolled: this.rolled, minutes: s.settings.futuresMinutes, staleSeconds: s.settings.staleSeconds, feedStale: s.feedStale }) };
  }
  publish() {
    this.last = { t: 'breadth', ...this.snapshot() };
    for (const c of this.watchers) { try { c.send(this.last); } catch { /* window closing */ } }
  }
}
