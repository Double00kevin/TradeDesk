// One filings-and-halts subscription per desk window, shared by the Filings and Halts panels. The server reader
// (server/desk/catalysts.mjs) runs only while at least one panel is subscribed. The sound for Kevin's own stocks is made
// here, once per item, however many panels are open.

import type { DeskContext } from './context';
import { toast } from './ui';
import { alertSoundEnabled, chime, claimAlertSound } from './panels/alerts-panel';

export type CatalystSnapshot = Record<string, any>;
type Listener = (s: CatalystSnapshot) => void;

/** The items worth a sound: seen by the desk after this window subscribed, on one of Kevin's own stocks. */
export function newAlerts(s: CatalystSnapshot, since: number, done: Set<string>): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  for (const f of s.filings?.mine || []) if (f.alert && f.live && f.seen > since && !done.has('f' + f.id)) out.push({ id: 'f' + f.id, text: (f.tickers[0] || f.name) + ' filed: ' + f.label });
  for (const h of s.halts?.rows || []) if (h.mine && h.seen > since && s.at - h.haltAt < 15 * 60e3 && !done.has('h' + h.key)) out.push({ id: 'h' + h.key, text: h.symbol + ' halted: ' + h.reason });
  return out;
}

class CatalystFeed {
  listeners = new Set<Listener>(); last: CatalystSnapshot | null = null; since = Date.now(); done = new Set<string>();
  constructor(private ctx: DeskContext) {
    ctx.conn.on(m => { if (m.t === 'catalysts') this.emit(m); });
    ctx.conn.onState(s => { if (s === 'open' && this.listeners.size) this.watch(); }); // a reconnected desk is asked again
  }
  private emit(s: CatalystSnapshot) {
    this.last = s;
    for (const a of newAlerts(s, this.since, this.done)) { this.done.add(a.id); toast(a.text, 'warn'); if (alertSoundEnabled() && claimAlertSound('catalyst-' + a.id)) chime(); }
    for (const fn of this.listeners) fn(s);
  }
  private watch() { this.ctx.conn.request('catalysts-watch').then(r => { if (r.snapshot && !this.last) this.emit(r.snapshot); }).catch(() => { /* not connected yet: asked again on connect */ }); }
  add(fn: Listener) {
    this.listeners.add(fn);
    if (this.listeners.size === 1) { this.since = Date.now(); this.watch(); }
    if (this.last) fn(this.last);
    return () => { this.listeners.delete(fn); if (!this.listeners.size) { this.last = null; this.ctx.conn.request('catalysts-unwatch').catch(() => {}); } };
  }
}
const feeds = new WeakMap<DeskContext, CatalystFeed>();
/** Receive every filings-and-halts snapshot; returns the function that stops it. */
export function subscribeCatalysts(ctx: DeskContext, fn: Listener) {
  let feed = feeds.get(ctx); if (!feed) feeds.set(ctx, feed = new CatalystFeed(ctx));
  return feed.add(fn);
}
