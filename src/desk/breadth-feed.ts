// One breadth subscription per desk, shared by every open watch panel (Regime, Anchors, Internals, Fear). The server reader
// (server/desk/breadth.mjs) runs only while at least one panel is subscribed; each panel works alone.

import type { DeskContext } from './context';

export type BreadthSnapshot = Record<string, any>;
type Listener = (s: BreadthSnapshot) => void;

class BreadthFeed {
  listeners = new Set<Listener>(); last: BreadthSnapshot | null = null;
  constructor(private ctx: DeskContext) {
    ctx.conn.on(m => { if (m.t === 'breadth') this.emit(m); });
    ctx.conn.onState(s => { if (s === 'open' && this.listeners.size) this.watch(); }); // a reconnected desk is asked again
  }
  private emit(s: BreadthSnapshot) { this.last = s; for (const fn of this.listeners) fn(s); }
  private watch() { this.ctx.conn.request('breadth-watch').then(r => { if (r.snapshot && !this.last) this.emit(r.snapshot); }).catch(() => { /* not connected yet: asked again on connect */ }); }
  add(fn: Listener) {
    this.listeners.add(fn);
    if (this.listeners.size === 1) this.watch();
    if (this.last) fn(this.last);
    return () => { this.listeners.delete(fn); if (!this.listeners.size) { this.last = null; this.ctx.conn.request('breadth-unwatch').catch(() => {}); } };
  }
}
const feeds = new WeakMap<DeskContext, BreadthFeed>();
/** Receive every breadth snapshot (about one a second); returns the function that stops it. */
export function subscribeBreadth(ctx: DeskContext, fn: Listener) {
  let feed = feeds.get(ctx); if (!feed) feeds.set(ctx, feed = new BreadthFeed(ctx));
  return feed.add(fn);
}
