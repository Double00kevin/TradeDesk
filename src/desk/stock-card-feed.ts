// One stock-card subscription per stock per desk window, shared by every Stock card panel showing that stock. The server
// reader (server/desk/stock-card.mjs) reads a stock from Schwab only while at least one card shows it.

import type { DeskContext } from './context';

export type StockCardSnapshot = Record<string, any>;
type Listener = (s: StockCardSnapshot) => void;

class StockCardFeed {
  listeners = new Map<string, Set<Listener>>(); last = new Map<string, StockCardSnapshot>();
  constructor(private ctx: DeskContext) {
    ctx.conn.on(m => { if (m.t === 'stock-card' && this.listeners.has(m.symbol)) this.emit(m); });
    ctx.conn.onState(s => { if (s === 'open') for (const symbol of this.listeners.keys()) this.watch(symbol); }); // a reconnected desk is asked again
  }
  private emit(s: StockCardSnapshot) { this.last.set(s.symbol, s); for (const fn of this.listeners.get(s.symbol) || []) fn(s); }
  private watch(symbol: string) {
    this.ctx.conn.request('stock-card-watch', { symbol }).then(r => { if (r.snapshot && this.listeners.has(symbol) && !this.last.has(symbol)) this.emit(r.snapshot); })
      .catch((e: Error) => { if (this.listeners.has(symbol) && !/not connected/i.test(e.message)) this.emit({ t: 'stock-card', symbol, at: Date.now(), state: 'error', note: e.message, card: null }); });
  }
  add(symbol: string, fn: Listener) {
    let set = this.listeners.get(symbol); if (!set) this.listeners.set(symbol, set = new Set());
    set.add(fn);
    if (set.size === 1) this.watch(symbol);
    const last = this.last.get(symbol); if (last) fn(last);
    return () => { set!.delete(fn); if (!set!.size && this.listeners.get(symbol) === set) { this.listeners.delete(symbol); this.last.delete(symbol); this.ctx.conn.request('stock-card-unwatch', { symbol }).catch(() => {}); } };
  }
}
const feeds = new WeakMap<DeskContext, StockCardFeed>();
/** Receive every snapshot of one stock's card; returns the function that stops it. */
export function subscribeStockCard(ctx: DeskContext, symbol: string, fn: Listener) {
  let feed = feeds.get(ctx); if (!feed) feeds.set(ctx, feed = new StockCardFeed(ctx));
  return feed.add(symbol, fn);
}
