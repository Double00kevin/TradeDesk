// Stock card reader: for each stock a Stock card panel shows, asks Schwab for its quote, its company numbers and its
// minute bars, and publishes a { t: 'stock-card' } snapshot to the windows showing it. Rules: src/core/stock-card.mjs.
// It runs only while a card is open. What it costs of the desk's 110 Schwab requests a minute, per stock shown:
//   company numbers (float, average volume)        once a day
//   5-minute bars of the last weeks (the pace)     once a day
//   quote                                          every 15 s while stocks trade (4:00 to 20:00 New York), else once a minute
//   1-minute bars of the day                       once a minute while stocks trade, else once
// so about 5 a minute for one card. At most MAX_SYMBOLS stocks are read at once.

import { DAY_END, DAY_START, nyClock, nyMoment, paceProfile, phaseAt, sessionDayFor, stockCard } from '../../src/core/stock-card.mjs';
import { normaliseDetails } from './schwab.mjs';

const DAY = 86400e3;
export const MAX_SYMBOLS = 6, CARD_SYMBOL = /^[A-Z][A-Z0-9.\/\-]{0,9}$/;

export class StockCardReader {
  /** api(): the Schwab REST client (quoteDetails, instrumentFundamental, priceHistory); connected(): whether Schwab is. */
  constructor({ api, connected, now = () => Date.now(), log = text => console.log(text), tickMs = 1000, quoteMs = 15e3, barsMs = 60e3, idleMs = 60e3, historyDays = 35 }) {
    Object.assign(this, { api, connected, now, log, tickMs, quoteMs, barsMs, idleMs, historyDays });
    this.entries = new Map(); this.timer = null;
  }
  /** A window starts showing `symbol`; returns the latest snapshot (a waiting one until Schwab has answered). */
  add(client, symbol) {
    let e = this.entries.get(symbol);
    if (!e) {
      if (this.entries.size >= MAX_SYMBOLS) throw Error('The desk reads at most ' + MAX_SYMBOLS + ' stock cards at once. Close one first.');
      this.entries.set(symbol, e = { symbol, clients: new Set(), quotes: null, quoteAt: 0, quoteTry: 0, instruments: null, companyDay: '', companyTry: 0, profile: null, profileDay: '', profileTry: 0, lastBarDay: null, bars: [], barsAt: 0, barsDay: '', barsTry: 0, barsDone: false, error: '', busy: false, sentAt: 0, changed: true });
    }
    e.clients.add(client);
    if (!this.timer) { this.timer = setInterval(() => this.tick(), this.tickMs); this.timer.unref?.(); }
    void this.refresh(e);
    return this.snapshot(e);
  }
  remove(client, symbol) { const e = this.entries.get(symbol); if (!e) return; e.clients.delete(client); if (!e.clients.size) this.entries.delete(symbol); if (!this.entries.size) this.stop(); }
  /** A window closed: it shows nothing any more. */
  drop(client) { for (const symbol of [...this.entries.keys()]) this.remove(client, symbol); }
  stop() { clearInterval(this.timer); this.timer = null; }

  tick() { for (const e of this.entries.values()) void this.refresh(e); }
  /** Reads whatever is due for one stock, one request after another, then publishes if anything changed or 15 s have passed. */
  async refresh(e) {
    if (e.busy) return; e.busy = true;
    try {
      if (!this.connected()) { if (e.error !== 'Schwab is not connected') { e.error = 'Schwab is not connected'; e.changed = true; } return; }
      const api = this.api(), now = this.now(), ph = phaseAt(now), trading = ph.phase !== 'closed', failed = [];
      const attempt = async (what, key, fn) => { e[key] = now; try { await fn(); e.changed = true; } catch (err) { failed.push(what + ' (' + err.message + ')'); } };
      if (e.companyDay !== ph.day && now - e.companyTry >= this.idleMs) await attempt('company numbers', 'companyTry', async () => { e.instruments = await api.instrumentFundamental(e.symbol); e.companyDay = ph.day; });
      if (now - e.quoteTry >= (trading ? this.quoteMs : this.idleMs)) await attempt('quote', 'quoteTry', async () => { const r = await api.quoteDetails(e.symbol); if (!r?.[e.symbol]) throw Error('Schwab has no quote for ' + e.symbol); e.quotes = r; e.quoteAt = this.now(); });
      if (e.profileDay !== ph.day && now - e.profileTry >= this.idleMs) await attempt('past sessions', 'profileTry', async () => {
        const r = await api.priceHistory(e.symbol, { frequencyType: 'minute', frequency: '5', startDate: String(now - this.historyDays * DAY), endDate: String(now), needExtendedHoursData: 'true' });
        const candles = Array.isArray(r?.candles) ? r.candles : [], days = [...new Set(candles.map(b => nyClock(b.datetime).day))].sort();
        e.lastBarDay = days.filter(day => day < ph.day).at(-1) ?? null; e.history = candles; e.profileDay = ph.day; e.profile = null;
      });
      const day = sessionDayFor(now, e.lastBarDay);
      if (e.history && (!e.profile || e.profile.before !== day)) { e.profile = { ...paceProfile(e.history, { before: day ?? ph.day }), before: day }; e.changed = true; }
      if (day && (e.barsDay !== day || (trading ? now - e.barsTry >= this.barsMs : !e.barsDone && now - e.barsTry >= this.idleMs))) await attempt('today\'s bars', 'barsTry', async () => {
        const from = nyMoment(day, DAY_START), until = Math.min(now, nyMoment(day, DAY_END));
        const r = await api.priceHistory(e.symbol, { frequencyType: 'minute', frequency: '1', startDate: String(from), endDate: String(Math.max(until, from + 60e3)), needExtendedHoursData: 'true' });
        e.bars = Array.isArray(r?.candles) ? r.candles : []; e.barsAt = this.now(); e.barsDay = day; e.barsDone = !trading;
      });
      const error = failed.length ? 'Schwab did not answer: ' + failed.join('; ') : '';
      if (error && error !== e.error) this.log('[stock card] ' + e.symbol + ': ' + error);
      if (error !== e.error) { e.error = error; e.changed = true; }
    } finally {
      e.busy = false;
      if (e.clients.size && (e.changed || this.now() - e.sentAt >= 15e3)) this.publish(e);
    }
  }
  snapshot(e) {
    const now = this.now(), day = sessionDayFor(now, e.lastBarDay);
    const card = e.quotes ? stockCard({ now, symbol: e.symbol, details: normaliseDetails(e.symbol, e.quotes, e.instruments), profile: e.profile, bars: e.barsDay === day ? e.bars : [], barsAt: e.barsAt || null, sessionDay: day }) : null;
    return { t: 'stock-card', symbol: e.symbol, at: now, state: card ? (e.error ? 'error' : 'ok') : e.error ? 'error' : 'starting', note: e.error, quoteAt: e.quoteAt || null, barsAt: e.barsAt || null, companyRead: Boolean(e.instruments), card };
  }
  publish(e) {
    const s = this.snapshot(e); e.changed = false; e.sentAt = this.now();
    for (const c of e.clients) { try { c.send(s); } catch { /* window closing */ } }
  }
}
