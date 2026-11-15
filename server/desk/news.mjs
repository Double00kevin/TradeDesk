// Headlines reader: asks each free headline feed once a minute while a News panel is open, and publishes a { t: 'news' }
// snapshot to those windows. Rules: src/core/news.mjs. These are small free feeds with no promises, so the reader is
// polite: one feed every 10 seconds in turn (each feed once a minute), "not changed" answers honoured, and a feed that
// refuses is left alone for 10 minutes. One more source is live: Alpaca's headlines arrive over a connection the desk
// keeps open whenever it runs (alpaca-news.mjs) and are added here as they come, panel open or not.

import { NEWS_FEEDS, activeFeeds, alpacaItems, mergeNews, namesMine, newsStore, parseFeed, pruneNews, stories } from '../../src/core/news.mjs';
import { delayStats, deskStocks, normaliseCatalystSettings, publicCatalystSettings } from '../../src/core/catalysts.mjs';

const DAY = 86400e3;
class HttpError extends Error { constructor(status) { super('http ' + status); this.status = status; } }

export class NewsReader {
  /** settings() and instruments(): as the filings reader (Kevin's own stocks are the desk's stocks and his typed tickers). */
  constructor({ settings, instruments = () => [], feeds = NEWS_FEEDS, stream = null, fetch = (...a) => globalThis.fetch(...a), now = () => Date.now(), log = text => console.log(text), tickMs = 1000, everyMs = 60e3 }) {
    Object.assign(this, { settings, instruments, feeds, stream, fetch, now, log, tickMs, everyMs });
    this.watchers = new Set(); this.timer = null; this.last = null; this.sentAt = 0; this.busy = false; this.store = newsStore(); this.summaryAt = 0;
    this.src = Object.fromEntries(feeds.map((f, i) => [f.id, { state: 'starting', note: '', lastOk: 0, tryAt: 0, startAfter: i * (everyMs / feeds.length), etag: '', seeded: false, delays: [], count: 0 }]));
    this.startedAt = null;
    // The live source (Alpaca): not asked by this reader; its connection (alpaca-news.mjs) hands headlines to ingest().
    if (stream) this.src[stream.id] = { state: 'starting', note: '', lastOk: 0, delays: [], count: 0 };
  }
  /** Headlines from the live source, whether or not a window watches. live = sent as published (timed), not a fill. Returns how many were new. */
  ingest(raw, live) {
    const s = this.src[this.stream.id], seen = this.now(), items = alpacaItems(raw), fresh = mergeNews(this.store, items, seen, live);
    if (live) for (const story of fresh) if (seen - story.at < 30 * 60e3 && seen >= story.at) s.delays.push(seen - story.at);
    if (s.delays.length > 2000) s.delays.splice(0, s.delays.length - 2000);
    pruneNews(this.store, seen - 2 * DAY); s.lastOk = seen; if (live) s.count += items.length;
    return fresh.length;
  }
  /** The live source's connection: 'starting' | 'ok' | 'error' | 'off', with the reason in plain words. */
  streamState(state, note = '') { const s = this.src[this.stream.id]; if (state === 'ok') s.lastOk = this.now(); if (s.state !== state || s.note !== note) { s.state = state; s.note = note; this.store.changed = true; } }
  add(client) { this.watchers.add(client); if (!this.timer) { this.startedAt = this.now(); this.timer = setInterval(() => void this.tick(), this.tickMs); void this.tick(); } return this.last || this.snapshot(); }
  remove(client) { this.watchers.delete(client); if (!this.watchers.size) this.stop(); }
  stop() { clearInterval(this.timer); this.timer = null; }
  mine() { return [...new Set([...deskStocks(this.instruments()), ...normaliseCatalystSettings(this.settings() || {}).symbols])]; }
  cfg() { return normaliseCatalystSettings(this.settings() || {}); }
  active() { return activeFeeds(this.feeds, this.cfg().newsOn); }
  settingsChanged() { this.store.changed = true; }

  async tick() {
    const now = this.now();
    // One feed at a time; the feeds start spread across the minute so they are never all asked together.
    const due = this.active().find(f => now >= Math.max(this.src[f.id].tryAt, (this.startedAt ?? now) + this.src[f.id].startAfter));
    if (due && !this.busy) void this.read(due, now);
    if (now - this.summaryAt >= 15 * 60e3) { this.summaryAt = now; this.summary(); }
    if (this.store.changed || now - this.sentAt >= 10e3) this.publish();
  }
  async read(feed, now) {
    const s = this.src[feed.id]; this.busy = true; s.tryAt = now + this.everyMs;
    try {
      const r = await this.fetch(feed.url, { headers: { 'user-agent': 'TradeDesk personal desk', accept: '*/*', ...(s.etag ? { 'if-none-match': s.etag } : {}) }, signal: AbortSignal.timeout(20000) });
      if (r.status === 304) { s.lastOk = now; s.state = 'ok'; s.note = ''; return; }
      if (!r.ok) throw new HttpError(r.status);
      const items = parseFeed(feed.id, await r.text()); if (!items) throw new Error('the reply was not the feed');
      s.etag = r.headers?.get?.('etag') || '';
      const seen = this.now();
      for (const story of mergeNews(this.store, items, seen, s.seeded)) if (s.seeded && seen - story.at < 30 * 60e3 && seen >= story.at) s.delays.push(seen - story.at);
      if (s.delays.length > 2000) s.delays.splice(0, s.delays.length - 2000);
      pruneNews(this.store, now - 2 * DAY);
      s.seeded = true; s.lastOk = now; s.count = items.length; if (s.state !== 'ok') this.store.changed = true; s.state = 'ok'; s.note = '';
    } catch (e) {
      const refused = e.status === 403 || e.status === 429; if (refused) s.tryAt = now + 10 * 60e3;
      s.state = refused ? 'blocked' : 'error'; s.note = refused ? 'refused the request (' + e.message + '); left alone for 10 minutes' : 'did not answer (' + e.message + ')'; this.store.changed = true;
      this.log('[news] ' + feed.name + ' not read: ' + e.message);
    } finally { this.busy = false; }
  }
  summary() {
    const parts = [...this.feeds, ...(this.stream ? [this.stream] : [])].map(f => { const d = delayStats(this.src[f.id].delays); return d.n ? f.name + ' ' + d.n + ' new, median ' + d.median + ' s, worst ' + d.max + ' s' : null; }).filter(Boolean);
    if (parts.length) this.log('[news] how late each feed showed a headline: ' + parts.join('; '));
  }
  snapshot() {
    const now = this.now(), mine = new Set(this.mine()), cfg = this.cfg(), on = new Set(this.active().map(f => f.id)), all = stories(this.store).map(s => ({ ...s, mine: namesMine(s, mine) }));
    return {
      at: now, mine: [...mine], total: all.length, settings: publicCatalystSettings(cfg),
      sources: this.feeds.map(f => { const s = this.src[f.id]; if (!on.has(f.id)) return { id: f.id, name: f.name, state: 'off', note: f.ask, lastOk: null, items: 0, delay: delayStats([]) }; return { id: f.id, name: f.name, state: s.state === 'ok' && now - s.lastOk > 3 * this.everyMs + 30e3 ? 'stale' : s.state, note: s.note, lastOk: s.lastOk || null, items: s.count, delay: delayStats(s.delays) }; }).concat(this.stream ? [this.streamSource(now)] : []),
      mineItems: all.filter(s => s.mine).slice(0, 300), items: all.filter(s => !s.macro && (s.tickers.length || s.feeds.some(f => f !== 'prnewswire'))).slice(0, 300) /* a wire release that names no stock is noise here */, macro: all.filter(s => s.macro).slice(0, 150),
    };
  }
  /** The live source's line in the snapshot. Its connection is checked every two minutes, so 7 minutes without a good answer is "stale". */
  streamSource(now) {
    const s = this.src[this.stream.id], live = true;
    return { id: this.stream.id, name: this.stream.name, live, state: s.state === 'ok' && now - s.lastOk > 7 * 60e3 ? 'stale' : s.state, note: s.note, lastOk: s.lastOk || null, items: s.count, delay: delayStats(s.delays) };
  }
  publish() {
    this.last = { t: 'news', ...this.snapshot() }; this.store.changed = false; this.sentAt = this.now();
    for (const c of this.watchers) { try { c.send(this.last); } catch { /* window closing */ } }
  }
}
