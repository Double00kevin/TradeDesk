// Tool API channels (docs/TOOLS.md#api): what a runtime tool may subscribe to — only its own panel's market — delivered at
// most once per throttle period and through the tool's budget (tools-budget.ts). Used by trusted tools (in the page) and by the
// sandbox broker (tools-sandbox.ts) alike, so a sandboxed tool receives exactly what a trusted one would.
import type { MarketStore } from './store';
import type { ToolBudget } from './tools-budget';
import { FLAG } from '../core/tape.mjs';

export const CHANNELS = ['state', 'bars', 'quote', 'trades'] as const;
export type Channel = typeof CHANNELS[number];
export const HOST_APIS = [1, 2];
/** At most this many prints per trades delivery; older ones are counted as dropped. */
export const MAX_PRINTS = 5000;

/** The channels a manifest may use: API 1 tools could not declare any, so they get all of them (as before). */
export function declaredChannels(m: { apiVersion: number; subscriptions?: string[] }): Channel[] {
  return m.apiVersion >= 2 ? CHANNELS.filter(c => (m.subscriptions || []).includes(c)) : [...CHANNELS];
}

type Minute = { epoch: number; seq: number };
export type ChannelHost = {
  st: MarketStore;
  snapshot: () => any;          // the API 1 state (tool-panel.ts snapshot)
  minute: Minute;               // the minute-bar epoch (state resets) and event sequence, shared with API 1 events
  throttleMs: () => number;
  budget: ToolBudget;
  schedule?: (fn: () => void, ms: number) => any;
  cancel?: (h: any) => void;
};

const px = (st: MarketStore, t: number | null) => t == null ? null : Number((t * (st.inst?.tickSize || 1)).toFixed(st.inst?.priceDecimals ?? 2));
/** The quote channel's value (prices; null when unknown). */
export function quoteOf(st: MarketStore) {
  const b = st.bbo || ({} as any);
  return { bid: px(st, b.bid ?? null), ask: px(st, b.ask ?? null), last: px(st, st.last), bidSize: b.bid == null ? null : b.bidSize, askSize: b.ask == null ? null : b.askSize, time: st.bookAtUs ?? null };
}
/** Prints of the tape from index `from` (cancelled prints left out), at most MAX_PRINTS (older dropped, counted). */
export function printsFrom(st: MarketStore, from: number) {
  const t = st.tape, prints: { time: number; price: number; size: number; side: number }[] = [];
  let dropped = 0; const start = Math.max(from, 0);
  if (t.length - start > MAX_PRINTS) dropped = t.length - start - MAX_PRINTS;
  for (let i = start + dropped; i < t.length; i++) { if (t.flags[i] & FLAG.CANCELLED) continue; prints.push({ time: t.time[i], price: px(st, t.tick[i])!, size: t.size[i], side: t.side[i] > 0 ? 1 : t.side[i] < 0 ? -1 : 0 }); }
  return { prints, dropped };
}

/**
 * Open one channel for a tool: `deliver(payload)` is called with the first value at once (state, quote) and then on store
 * changes, at most once per throttle period, only while the budget allows (held deliveries coalesce: the latest state / quote,
 * every bar event and print since the last delivery). Returns the function that closes the channel.
 */
export function openChannel(host: ChannelHost, channel: Channel, deliver: (payload: any) => void): () => void {
  const { st, budget } = host;
  const schedule = host.schedule || ((fn, ms) => setTimeout(fn, ms)), cancel = host.cancel || (h => clearTimeout(h));
  let timer: any = null, closed = false, last = '';
  let barsSent = Math.max(0, host.snapshot().bars.length - 1), barsEpoch = host.minute.epoch;
  let printFrom = st.tape.length, printResets = st.resets;
  const payload = (): any => {
    if (channel === 'state') return host.snapshot();
    if (channel === 'quote') { const q = quoteOf(st), k = JSON.stringify(q); if (k === last) return undefined; last = k; return q; }
    if (channel === 'bars') {
      const s = host.snapshot(); if (host.minute.epoch !== barsEpoch) { barsEpoch = host.minute.epoch; barsSent = 0; }
      const events: any[] = [];
      for (const done = s.bars.length - 1; barsSent < done; barsSent++) events.push({ delivery: 'ordered', kind: 'bar', sequence: ++host.minute.seq, epoch: barsEpoch, sourceTime: s.bars[barsSent].time, bar: s.bars[barsSent] });
      return events.length ? { events } : undefined;
    }
    // trades
    let reset = false; if (st.resets !== printResets) { printResets = st.resets; printFrom = st.tape.length; reset = true; }
    if (printFrom > st.tape.length) printFrom = st.tape.length;
    const r = printsFrom(st, printFrom); printFrom = st.tape.length;
    return r.prints.length || r.dropped || reset ? { ...r, reset } : undefined;
  };
  const attempt = () => {
    timer = null; if (closed) return;
    if (!budget.allowDelivery()) { timer = schedule(attempt, Math.max(1, budget.retryIn())); return; }
    const p = payload(); if (p !== undefined) deliver(p);
  };
  const off = st.onChange(() => { if (timer == null && !closed) timer = schedule(attempt, host.throttleMs()); });
  if (channel === 'state' || channel === 'quote') attempt();
  return () => { closed = true; off(); if (timer != null) cancel(timer); timer = null; };
}
