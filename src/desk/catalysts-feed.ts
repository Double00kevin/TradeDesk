// One filings-and-halts subscription per desk window, shared by the Filings and Halts panels. The server reader
// (server/desk/catalysts.mjs) runs only while at least one panel is subscribed. The sound for Kevin's own stocks is made
// here, once per item, however many panels are open.

import type { DeskContext } from './context';
import { toast } from './ui';
import { alertSoundEnabled, chime, claimAlertSound } from './panels/alerts-panel';
import { dueWarnings } from '../core/events-calendar.mjs';

export type CatalystSnapshot = Record<string, any>;
type Listener = (s: CatalystSnapshot) => void;
type Alert = { id: string; text: string };

/** The items worth a sound: seen by the desk after this window subscribed, on one of Kevin's own stocks. */
export function newAlerts(s: CatalystSnapshot, since: number, done: Set<string>): Alert[] {
  const out: Alert[] = [];
  for (const f of s.filings?.mine || []) if (f.alert && f.live && f.seen > since && !done.has('f' + f.id)) out.push({ id: 'f' + f.id, text: (f.tickers[0] || f.name) + ' filed: ' + f.label });
  for (const h of s.halts?.rows || []) if (h.mine && h.seen > since && s.at - h.haltAt < 15 * 60e3 && !done.has('h' + h.key)) out.push({ id: 'h' + h.key, text: h.symbol + ' halted: ' + h.reason });
  return out;
}

/** The headlines worth a sound: a press release on one of Kevin's own stocks, seen after this window subscribed. */
export function newsAlerts(s: CatalystSnapshot, since: number, done: Set<string>): Alert[] {
  return (s.mineItems || []).filter((n: any) => n.press && n.live && n.seen > since && !done.has('n' + n.id)).map((n: any) => ({ id: 'n' + n.id, text: n.tickers.join(', ') + ' press release: ' + n.title }));
}

const CT_CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', hour12: true });
/** The warning before a high-importance release: once per release, inside the minutes Kevin set (0 = none). */
export function calendarAlerts(s: CatalystSnapshot, _since: number, done: Set<string>): Alert[] {
  return (dueWarnings(s.events || [], s.at, s.settings?.calendarWarn ?? 5) as any[]).filter(e => !done.has('c' + e.id)).map(e => ({ id: 'c' + e.id, text: e.title + ' at ' + CT_CLOCK.format(new Date(e.at)) + ' CT, in ' + Math.max(1, Math.round((e.at - s.at) / 60e3)) + ' min' }));
}

class CatalystFeed {
  listeners = new Set<Listener>(); last: CatalystSnapshot | null = null; since = Date.now(); done = new Set<string>();
  constructor(private ctx: DeskContext, private topic: 'catalysts' | 'news' | 'calendar', private alerts: (s: CatalystSnapshot, since: number, done: Set<string>) => Alert[]) {
    ctx.conn.on(m => { if (m.t === topic) this.emit(m); });
    ctx.conn.onState(s => { if (s === 'open' && this.listeners.size) this.watch(); }); // a reconnected desk is asked again
  }
  private emit(s: CatalystSnapshot) {
    this.last = s;
    for (const a of this.alerts(s, this.since, this.done)) { this.done.add(a.id); toast(a.text, 'warn'); if (alertSoundEnabled() && claimAlertSound('catalyst-' + a.id)) chime(); }
    for (const fn of this.listeners) fn(s);
  }
  private watch() { this.ctx.conn.request(this.topic + '-watch').then(r => { if (r.snapshot && !this.last) this.emit(r.snapshot); }).catch(() => { /* not connected yet: asked again on connect */ }); }
  add(fn: Listener) {
    this.listeners.add(fn);
    if (this.listeners.size === 1) { this.since = Date.now(); this.watch(); }
    if (this.last) fn(this.last);
    return () => { this.listeners.delete(fn); if (!this.listeners.size) { this.last = null; this.ctx.conn.request(this.topic + '-unwatch').catch(() => {}); } };
  }
}
const feeds = new WeakMap<DeskContext, CatalystFeed>(), newsFeeds = new WeakMap<DeskContext, CatalystFeed>(), calendarFeeds = new WeakMap<DeskContext, CatalystFeed>();
/** Receive every calendar snapshot (server/desk/events-calendar.mjs); returns the function that stops it. */
export function subscribeCalendar(ctx: DeskContext, fn: Listener) {
  let feed = calendarFeeds.get(ctx); if (!feed) calendarFeeds.set(ctx, feed = new CatalystFeed(ctx, 'calendar', calendarAlerts));
  return feed.add(fn);
}
/** Receive every filings-and-halts snapshot; returns the function that stops it. */
export function subscribeCatalysts(ctx: DeskContext, fn: Listener) {
  let feed = feeds.get(ctx); if (!feed) feeds.set(ctx, feed = new CatalystFeed(ctx, 'catalysts', newAlerts));
  return feed.add(fn);
}
/** Receive every headlines snapshot (server/desk/news.mjs); returns the function that stops it. */
export function subscribeNews(ctx: DeskContext, fn: Listener) {
  let feed = newsFeeds.get(ctx); if (!feed) newsFeeds.set(ctx, feed = new CatalystFeed(ctx, 'news', newsAlerts));
  return feed.add(fn);
}
