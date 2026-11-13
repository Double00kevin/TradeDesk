// Filings and halts reader: the one place the desk asks the SEC and the exchanges' halt lists. It runs only while a
// Filings or Halts panel is open, and publishes a { t: 'catalysts' } snapshot to those windows. Rules: src/core/catalysts.mjs.
//
// Manners (each source's own stated terms, read 2026-11-13):
//   SEC      at most 10 requests a second, and every request names a contact address (Kevin's, in settings.json, never
//            in git). This reader asks the latest-filings list every 2 seconds in the SEC's publishing hours, and stops
//            for 10 minutes when refused.
//   Nasdaq   the halt list refreshes once a minute and asks for no more than one request a minute: asked every 65 s.
//   NYSE     the backup, asked only while Nasdaq's list has not answered for 3 minutes.

import { classifyFiling, delayStats, deskStocks, groupFilings, normaliseCatalystSettings, parseNasdaqHalts, parseNyseHalts, parseSecCurrent, parseSubmissions, secOpen, subjectsOf, tickerMaps } from '../../src/core/catalysts.mjs';

export const SEC_CURRENT = 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=&company=&dateb=&owner=include&count=100&output=atom';
export const SEC_TICKERS = 'https://www.sec.gov/files/company_tickers.json';
export const SEC_SUBMISSIONS = cik => 'https://data.sec.gov/submissions/CIK' + String(cik).padStart(10, '0') + '.json';
export const NASDAQ_HALTS = 'https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts';
export const NYSE_HALTS = 'https://www.nyse.com/api/trade-halts/current/download';
const DAY = 86400e3, HISTORY_DAYS = 7, KEEP = 6000;
const wait = ms => new Promise(r => setTimeout(r, ms));
class HttpError extends Error { constructor(status) { super('http ' + status); this.status = status; } }

export class CatalystReader {
  /**
   * settings()      the saved catalysts settings ({ contact, symbols }; any shape, normalised here)
   * instruments()   the desk's instruments (their stock tickers are Kevin's own stocks, with the typed extras)
   * schwabStatus()  { TICKER: 'Normal' | 'Halted' | 'Closed' … } as Schwab last said, for the stocks the desk follows
   */
  constructor({ settings, instruments = () => [], schwabStatus = () => ({}), fetch = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = text => console.log(text), tickMs = 1000, secMs = 2000, haltMs = 65e3, pageGapMs = 300 }) {
    Object.assign(this, { settings, instruments, schwabStatus, fetch, now, log, tickMs, secMs, haltMs, pageGapMs });
    this.watchers = new Set(); this.timer = null; this.last = null; this.dirty = true; this.sentAt = 0;
    // Filings
    this.filings = new Map(); this.sec = { state: 'starting', note: '', lastOk: 0, tryAt: 0, busy: false, blockedUntil: 0, seeded: false, delays: [] };
    this.maps = null; this.mapsAt = 0; this.history = new Map(); this.historyBusy = false; // ticker -> when its history was read
    // Halts
    this.halts = []; this.haltSeen = new Map(); this.hl = { state: 'starting', note: '', lastOk: 0, tryAt: 0, busy: false, source: '', delays: [], seeded: false };
    this.flags = {}; this.flagAt = {}; this.summaryAt = 0;
  }
  add(client) { this.watchers.add(client); if (!this.timer) { this.timer = setInterval(() => void this.tick(), this.tickMs); void this.tick(); } return this.last || this.snapshot(); }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  cfg() { return normaliseCatalystSettings(this.settings() || {}); }
  /** Kevin's own stocks: the desk's stock instruments and the tickers he typed. */
  mine() { return [...new Set([...deskStocks(this.instruments()), ...this.cfg().symbols])]; }
  settingsChanged() { this.sec.tryAt = 0; this.dirty = true; if (this.timer) void this.tick(); }

  async get(url, { sec = false, text = 'utf-8' } = {}) {
    const r = await this.fetch(url, { headers: { 'user-agent': sec ? 'TradeDesk personal desk ' + this.cfg().contact : 'TradeDesk personal desk', accept: '*/*' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new HttpError(r.status);
    return new TextDecoder(text).decode(await r.arrayBuffer());
  }

  async tick() {
    const now = this.now();
    this.noteFlags(now);
    if (!this.sec.busy && now >= this.sec.tryAt) void this.readSec(now);
    if (!this.hl.busy && now >= this.hl.tryAt) void this.readHalts(now);
    if (!this.historyBusy) void this.readHistory(now);
    if (now - this.summaryAt >= 15 * 60e3) { this.summaryAt = now; this.summary(); }
    if (this.dirty || now - this.sentAt >= 5000) this.publish();
  }

  // ---- SEC -----------------------------------------------------------------------------------------------------------
  /** Add what the list shows. Returns how many filings were new. `live` filings count towards the delay figures. */
  takeFilings(rows, seen, live) {
    let fresh = 0;
    for (const f of groupFilings(rows)) {
      const old = this.filings.get(f.accession);
      if (old) { for (const p of f.parties) if (!old.parties.some(x => x.cik === p.cik && x.role === p.role)) { old.parties.push(p); this.dirty = true; } if (f.items.length > old.items.length) old.items = f.items; continue; }
      this.filings.set(f.accession, { ...f, seen, live }); fresh++; this.dirty = true;
      if (live && seen - f.at < 30 * 60e3) this.sec.delays.push(seen - f.at);
    }
    if (this.filings.size > KEEP) for (const k of [...this.filings.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, this.filings.size - KEEP)) this.filings.delete(k[0]);
    if (this.sec.delays.length > 5000) this.sec.delays.splice(0, this.sec.delays.length - 5000);
    return fresh;
  }
  async readSec(now) {
    const s = this.sec, set = (state, note = '') => { if (s.state !== state || s.note !== note) { s.state = state; s.note = note; this.dirty = true; } };
    if (!this.cfg().contact) { s.tryAt = now + 5000; return set('off', 'The SEC asks every reader for a contact email. Add yours in this panel\'s settings.'); }
    if (now < s.blockedUntil) { s.tryAt = s.blockedUntil; return set('blocked', 'The SEC refused the last request; the desk is leaving it alone for 10 minutes.'); }
    if (s.seeded && !secOpen(now)) { s.tryAt = now + 30e3; return set('closed', 'The SEC publishes 5:00 AM to 9:00 PM CT, Monday to Friday.'); }
    s.busy = true;
    try {
      if (!this.maps || now - this.mapsAt > DAY) { this.maps = tickerMaps(JSON.parse(await this.get(SEC_TICKERS, { sec: true }))); this.mapsAt = now; await wait(this.pageGapMs); }
      // The first read takes ten pages (about an hour or two of filings); after that, further pages only while a whole page was new (the 6:00 AM lump).
      const live = s.seeded; let pages = 0;
      for (let start = 0; start < (live ? 2000 : 1000); start += 100) {
        const rows = parseSecCurrent(await this.get(SEC_CURRENT + (start ? '&start=' + start : ''), { sec: true, text: 'iso-8859-1' })); pages++;
        if (!rows.length) break;
        const known = rows.some(r => this.filings.has(r.accession)), fresh = this.takeFilings(rows, this.now(), live);
        if (live && (known || !fresh)) break;
        await wait(this.pageGapMs);
      }
      if (pages > 3 && live) this.log('[catalysts] SEC list: read ' + pages + ' pages to catch up');
      s.seeded = true; s.lastOk = this.now(); s.tryAt = now + this.secMs; set(secOpen(now) ? 'ok' : 'closed', secOpen(now) ? '' : 'The SEC publishes 5:00 AM to 9:00 PM CT, Monday to Friday.');
    } catch (e) {
      if (e.status === 403 || e.status === 429) { s.blockedUntil = now + 10 * 60e3; s.tryAt = s.blockedUntil; this.log('[catalysts] SEC refused (' + e.message + '); not asked again for 10 minutes'); set('blocked', 'The SEC refused the last request (' + e.message + '); the desk is leaving it alone for 10 minutes.'); }
      else { s.tryAt = now + 15e3; this.log('[catalysts] SEC list not read: ' + e.message); set('error', 'The SEC did not answer (' + e.message + '). Trying again every 15 seconds.'); }
    } finally { s.busy = false; }
  }
  /** One of Kevin's stocks at a time: its own filings of the last week, so a stock added just now is not blank. */
  async readHistory(now) {
    if (!this.maps || !this.cfg().contact || now < this.sec.blockedUntil) return;
    const sym = this.mine().find(t => !this.history.has(t)); if (!sym) return;
    const cik = this.maps.byTicker.get(sym); this.history.set(sym, now); if (!cik) return;
    this.historyBusy = true;
    try {
      for (const f of parseSubmissions(JSON.parse(await this.get(SEC_SUBMISSIONS(cik), { sec: true })), now - HISTORY_DAYS * DAY)) if (!this.filings.has(f.accession)) { this.filings.set(f.accession, { ...f, seen: now, live: false }); this.dirty = true; }
    } catch (e) {
      if (e.status === 403 || e.status === 429) this.sec.blockedUntil = now + 10 * 60e3; else this.history.delete(sym); // asked again on a later tick
      this.log('[catalysts] ' + sym + ' filing history not read: ' + e.message);
    } finally { await wait(this.pageGapMs); this.historyBusy = false; }
  }
  filingRow(f, mine) {
    const c = classifyFiling(f.form, f.items), who = subjectsOf(f.parties), tickers = [...new Set(who.flatMap(p => this.maps?.byCik.get(p.cik) || []))];
    return { id: f.accession, at: f.at, seen: f.seen, live: f.live, form: f.form, kind: c.kind, label: c.label, alert: c.alert, noise: Boolean(c.noise), items: f.items, tickers, name: who.map(p => p.name).join('; '), by: f.parties.filter(p => !who.includes(p)).map(p => p.name).join('; '), link: f.link, mine: tickers.some(t => mine.has(t)) };
  }

  // ---- Halts ---------------------------------------------------------------------------------------------------------
  async readHalts(now) {
    const s = this.hl; s.busy = true; s.tryAt = now + this.haltMs;
    const take = (rows, source) => {
      const flags = this.schwabStatus() || {}, switched = s.source !== source, keys = new Set(rows.map(r => r.key)); // the two lists do not always give one halt the same time
      for (const k of this.haltSeen.keys()) if (!keys.has(k)) this.haltSeen.delete(k);
      for (const r of rows) {
        if (this.haltSeen.has(r.key)) continue;
        this.haltSeen.set(r.key, now);
        if (!s.seeded || switched || now - r.haltAt > 30 * 60e3) continue; // on the list before the desk looked: no delay to measure
        s.delays.push(now - r.haltAt);
        if (r.symbol in flags) this.log('[catalysts] halt ' + r.symbol + ' (' + r.reason + ') listed ' + Math.round((now - r.haltAt) / 1000) + ' s after it began; Schwab says ' + flags[r.symbol] + (this.flagAt[r.symbol] ? ', changed ' + Math.round((now - this.flagAt[r.symbol]) / 1000) + ' s ago' : ''));
      }
      this.halts = rows; s.source = source; s.lastOk = now; s.seeded = true; s.state = 'ok'; s.note = source === 'nyse' ? 'Nasdaq\'s list is not answering; this is NYSE\'s copy (reasons in words, no codes).' : ''; this.dirty = true;
    };
    try { take(parseNasdaqHalts(await this.get(NASDAQ_HALTS)), 'nasdaq'); }
    catch (e) {
      this.log('[catalysts] Nasdaq halt list not read: ' + e.message);
      if (now - s.lastOk < 3 * 60e3 && s.source !== 'nyse') { s.busy = false; return; } // one miss: the last list stands
      try { const rows = parseNyseHalts(await this.get(NYSE_HALTS)); if (!rows) throw new Error('not the halt file'); take(rows, 'nyse'); }
      catch (e2) { this.log('[catalysts] NYSE halt file not read: ' + e2.message); s.state = 'error'; s.note = 'Neither halt list answered (Nasdaq: ' + e.message + '; NYSE: ' + e2.message + '). Trying again every minute.'; this.dirty = true; }
    } finally { s.busy = false; }
  }
  /** Schwab's halt flag for the desk's own stocks: every change is logged with its time, to compare with the halt lists. */
  noteFlags(now) {
    const flags = this.schwabStatus() || {};
    for (const [sym, status] of Object.entries(flags)) {
      if (this.flags[sym] === status) continue;
      if (this.flags[sym] !== undefined) { this.flagAt[sym] = now; this.dirty = true; this.log('[catalysts] Schwab status ' + sym + ': ' + this.flags[sym] + ' -> ' + status); }
      this.flags[sym] = status;
    }
  }
  summary() {
    const f = delayStats(this.sec.delays), h = delayStats(this.hl.delays);
    if (f.n || h.n) this.log('[catalysts] delays so far: filings ' + (f.n ? f.n + ' seen, median ' + f.median + ' s, slowest tenth ' + f.p90 + ' s, worst ' + f.max + ' s' : 'none') + '; halts ' + (h.n ? h.n + ' seen, median ' + h.median + ' s, worst ' + h.max + ' s' : 'none'));
  }

  snapshot() {
    const now = this.now(), mine = new Set(this.mine()), cfg = this.cfg();
    const rows = [...this.filings.values()].map(f => this.filingRow(f, mine)).sort((a, b) => b.at - a.at);
    const stale = (s, limit) => s.state === 'ok' && now - s.lastOk > limit;
    return {
      at: now, mine: [...mine], settings: { symbols: cfg.symbols, contactSet: Boolean(cfg.contact), newsOn: cfg.newsOn },
      filings: { state: stale(this.sec, 30e3) ? 'stale' : this.sec.state, note: this.sec.note, lastOk: this.sec.lastOk || null, delay: delayStats(this.sec.delays), total: this.filings.size,
        mine: rows.filter(r => r.mine).slice(0, 300),
        offerings: rows.filter(r => r.kind === 'offering' && now - r.at < DAY * 3).slice(0, 300) },
      halts: { state: stale(this.hl, 200e3) ? 'stale' : this.hl.state, note: this.hl.note, lastOk: this.hl.lastOk || null, source: this.hl.source, delay: delayStats(this.hl.delays),
        rows: this.halts.map(r => ({ ...r, seen: this.haltSeen.get(r.key) ?? null, mine: mine.has(r.symbol), schwab: this.flags[r.symbol] ?? null })) },
    };
  }
  publish() {
    this.last = { t: 'catalysts', ...this.snapshot() }; this.dirty = false; this.sentAt = this.now();
    for (const c of this.watchers) { try { c.send(this.last); } catch { /* window closing */ } }
  }
}
