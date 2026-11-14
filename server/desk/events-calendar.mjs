// Events calendar reader: economic releases and earnings dates, read while a Calendar panel is open and published as a
// { t: 'calendar' } snapshot. Rules and sources: src/core/events-calendar.mjs. Calendars change slowly and these are free
// sources, so each is asked rarely (Forex Factory hourly, the official schedules once or twice a day, each earnings day
// every six hours), one request at a time with two seconds between them. A source that refuses is left alone for an hour.

import { CALENDAR_PARSERS, CALENDAR_SOURCES, NASDAQ_EARNINGS, buildEvents, businessDays, forexFactoryWeek, orderEarnings, parseNasdaqEarnings } from '../../src/core/events-calendar.mjs';
import { deskStocks, normaliseCatalystSettings, publicCatalystSettings } from '../../src/core/catalysts.mjs';

const DAY = 86400e3, EARNINGS_DAYS = 7, EARNINGS_EVERY = 6 * 3600e3;
class HttpError extends Error { constructor(status) { super('http ' + status); this.status = status; } }

export class CalendarReader {
  /**
   * settings(), instruments()   as the filings reader (the contact address names the desk to the Bureau of Labor Statistics)
   * megacaps()                  the Mega-caps panel's tickers: listed straight after Kevin's own stocks in the earnings list
   */
  constructor({ settings, instruments = () => [], megacaps = () => [], sources = CALENDAR_SOURCES, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = text => console.log(text), tickMs = 1000, gapMs = 2000 }) {
    Object.assign(this, { settings, instruments, megacaps, sources, fetch, now, log, tickMs, gapMs });
    this.watchers = new Set(); this.timer = null; this.last = null; this.sentAt = 0; this.busy = false; this.nextAt = 0; this.dirty = true;
    this.src = Object.fromEntries(sources.map(s => [s.id, { state: 'starting', note: '', lastOk: 0, tryAt: 0, events: null, week: null, count: 0 }]));
    this.earn = { state: 'starting', note: '', lastOk: 0, days: new Map(), tryAt: new Map(), blockedUntil: 0 }; // day -> rows; day -> when to ask next
  }
  add(client) { this.watchers.add(client); if (!this.timer) { this.timer = setInterval(() => void this.tick(), this.tickMs); void this.tick(); } return this.last || this.snapshot(); }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  cfg() { return normaliseCatalystSettings(this.settings() || {}); }
  mine() { return [...new Set([...deskStocks(this.instruments()), ...this.cfg().symbols])]; }
  settingsChanged() { this.dirty = true; const b = this.src.bls; if (b && b.state === 'off') b.tryAt = 0; }

  async get(url, named) {
    const r = await this.fetch(url, { headers: { 'user-agent': named ? 'TradeDesk personal desk ' + this.cfg().contact : 'TradeDesk personal desk', accept: '*/*' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new HttpError(r.status);
    return r.text();
  }
  async tick() {
    const now = this.now();
    if (!this.busy && now >= this.nextAt) {
      const source = this.sources.find(s => now >= this.src[s.id].tryAt), day = source ? null : businessDays(now, EARNINGS_DAYS).find(d => now >= Math.max(this.earn.tryAt.get(d) || 0, this.earn.blockedUntil));
      if (source) void this.readSource(source, now); else if (day) void this.readEarnings(day, now);
    }
    if (this.dirty || now - this.sentAt >= 10e3) this.publish();
  }
  async readSource(source, now) {
    const s = this.src[source.id]; this.busy = true; this.nextAt = now + this.gapMs; s.tryAt = now + source.everyMs;
    try {
      if (source.named && !this.cfg().contact) { s.state = 'off'; s.note = 'needs the contact email (the same one the SEC is given; set it in settings)'; s.tryAt = now + 60e3; return; }
      const body = await this.get(source.url, source.named), events = CALENDAR_PARSERS[source.id](body);
      if (!events) throw new Error(source.id === 'ff' ? 'it sent its "slow down" page' : 'the reply was not the calendar');
      s.events = events; s.count = events.length; s.week = source.id === 'ff' ? forexFactoryWeek(body) : null; s.lastOk = now; s.state = 'ok'; s.note = '';
    } catch (e) {
      const refused = e.status === 403 || e.status === 429; s.tryAt = now + (refused ? Math.max(source.retryMs, 3600e3) : source.retryMs);
      s.state = refused ? 'blocked' : 'error'; s.note = (refused ? 'refused the request (' + e.message + ')' : 'did not answer (' + e.message + ')') + (s.events ? '; showing what it last sent' : '');
      this.log('[calendar] ' + source.name + ' not read: ' + e.message);
    } finally { this.busy = false; this.dirty = true; }
  }
  async readEarnings(day, now) {
    const e = this.earn; this.busy = true; this.nextAt = now + this.gapMs; e.tryAt.set(day, now + EARNINGS_EVERY);
    try {
      const rows = parseNasdaqEarnings(await this.get(NASDAQ_EARNINGS(day), false), day); if (!rows) throw new Error('the reply was not the calendar');
      e.days.set(day, rows); e.lastOk = now; e.state = 'ok'; e.note = '';
      const keep = new Set(businessDays(now, EARNINGS_DAYS)); for (const m of [e.days, e.tryAt]) for (const d of m.keys()) if (!keep.has(d)) m.delete(d);
    } catch (err) {
      const refused = err.status === 403 || err.status === 429; if (refused) e.blockedUntil = now + 3600e3; else e.tryAt.set(day, now + 600e3);
      e.state = refused ? 'blocked' : 'error'; e.note = (refused ? 'refused the request (' + err.message + ')' : 'did not answer (' + err.message + ')') + (e.days.size ? '; showing what it last sent' : '');
      this.log('[calendar] Nasdaq earnings ' + day + ' not read: ' + err.message);
    } finally { this.busy = false; this.dirty = true; }
  }
  snapshot() {
    const now = this.now(), cfg = this.cfg(), mine = new Set(this.mine()), mega = new Set(this.megacaps()), ff = this.src.ff;
    const official = this.sources.filter(s => s.id !== 'ff').flatMap(s => this.src[s.id].events || []);
    const stale = (s, every) => s.state === 'ok' && now - s.lastOk > 2 * every + 600e3 ? 'stale' : s.state;
    return {
      at: now, mine: [...mine], settings: publicCatalystSettings(cfg),
      sources: [...this.sources.map(s => { const x = this.src[s.id]; return { id: s.id, name: s.name, state: stale(x, s.everyMs), note: x.note, lastOk: x.lastOk || null, items: x.count }; }),
        { id: 'nasdaq', name: 'Nasdaq earnings', state: stale(this.earn, EARNINGS_EVERY), note: this.earn.note, lastOk: this.earn.lastOk || null, items: [...this.earn.days.values()].reduce((n, r) => n + r.length, 0) }],
      // From yesterday (to see what was just released) to four weeks ahead.
      events: buildEvents({ ff: ff?.events || null, ffWeek: ff?.week || null, official, from: now - DAY, to: now + 28 * DAY }),
      forecastWeek: ff?.week || null,
      // Each day: Kevin's stocks, the mega-caps, then the 80 biggest companies (a busy day has several hundred reporting).
      earnings: [...this.earn.days.values()].flatMap(rows => orderEarnings(rows, mine, mega).slice(0, 80)).sort((a, b) => a.date.localeCompare(b.date)), earningsDays: businessDays(now, EARNINGS_DAYS),
    };
  }
  publish() {
    this.last = { t: 'calendar', ...this.snapshot() }; this.dirty = false; this.sentAt = this.now();
    for (const c of this.watchers) { try { c.send(this.last); } catch { /* window closing */ } }
  }
}
