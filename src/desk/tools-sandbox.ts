// Host side of a sandboxed tool (docs/TOOLS.md#sandbox): the frame (iframe sandbox="allow-scripts" on /tool-sandbox.html) and
// the broker that answers it over the one MessageChannel port handed over with the start message. The broker accepts only the
// documented messages, opens only channels the manifest declared (for the panel's own market, tools-api.ts), counts and drops
// messages over the budget's rate, and stops a frame that stops answering pings.
import type { Channel } from './tools-api';
import { CHANNELS } from './tools-api';
import { BUDGET, type ToolBudget } from './tools-budget';

export type PortLike = { postMessage: (m: any, transfer?: any[]) => void; onmessage: ((e: { data: any }) => void) | null; close?: () => void };
export type BrokerOptions = {
  port: PortLike; declared: Channel[]; budget: ToolBudget;
  open: (channel: Channel, deliver: (payload: any) => void) => () => void;
  onReady: () => void; onError: (message: string) => void; onReport: (text: string) => void;
  now: () => number; schedule?: (fn: () => void, ms: number) => any; cancel?: (h: any) => void;
};
/** Time the frame gets to run its tool's destroy() before the port closes and the frame is removed. */
export const STOP_GRACE_MS = 100;
export class SandboxBroker {
  private subs = new Map<number, () => void>();
  private pingTimer: any = null; private n = 0; private lastPong: number; private stopped = false;
  ignored = 0; readonly accepted: string[] = [];
  constructor(private o: BrokerOptions) {
    this.lastPong = o.now();
    o.port.onmessage = e => this.handle(e?.data);
  }
  get subscriptions() { return this.subs.size; }
  /** One message from the frame. */
  handle(m: any) {
    if (this.stopped) return;
    if (!this.o.budget.noteMessage()) return; // over the message rate: dropped (and counted), or the tool is stopped
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') { this.ignored++; return; }
    switch (m.t) {
      case 'sub': {
        const sid = m.sid;
        if (!Number.isInteger(sid) || sid < 1 || sid > 1e6 || this.subs.has(sid)) { this.ignored++; return; }
        if (!(CHANNELS as readonly string[]).includes(m.channel) || !this.o.declared.includes(m.channel)) {
          this.o.budget.noteRefused();
          this.o.port.postMessage({ t: 'refused', sid, reason: 'channel "' + String(m.channel).slice(0, 40) + '" is not declared in the manifest' });
          return;
        }
        this.accepted.push(m.channel);
        // Registered before opening: a channel's first value (state, quote) is delivered while it opens.
        let off: (() => void) | null = null; this.subs.set(sid, () => off?.());
        off = this.o.open(m.channel, data => { if (!this.stopped && this.subs.has(sid)) this.o.port.postMessage({ t: 'd', sid, data }); });
        if (!this.subs.has(sid) || this.stopped) off();
        return;
      }
      case 'unsub': { const off = this.subs.get(m.sid); if (off) { this.subs.delete(m.sid); off(); } else this.ignored++; return; }
      case 'ready': this.o.onReady(); return;
      case 'report': this.o.onReport(String(m.text ?? '').slice(0, 200)); return;
      case 'error': this.o.onError(String(m.message ?? 'error').slice(0, 300)); return;
      case 'pong': {
        this.lastPong = this.o.now();
        if (Array.isArray(m.cpu)) for (const ms of m.cpu.slice(0, 400)) if (typeof ms === 'number' && ms >= 0 && Number.isFinite(ms)) this.o.budget.record(ms);
        return;
      }
      default: this.ignored++;
    }
  }
  /** Ping the frame every second; one silent for BUDGET.noPongStopMs is stopped by the budget. */
  startPings() {
    const schedule = this.o.schedule || ((fn, ms) => setInterval(fn, ms));
    this.pingTimer = schedule(() => {
      if (this.stopped) return;
      this.o.budget.checkResponsive(this.lastPong);
      if (!this.stopped) this.o.port.postMessage({ t: 'ping', n: ++this.n, budget: this.o.budget.report() });
    }, BUDGET.pingEveryMs);
  }
  stop() {
    if (this.stopped) return; this.stopped = true;
    for (const off of this.subs.values()) { try { off(); } catch { /* closing */ } } this.subs.clear();
    if (this.pingTimer != null) (this.o.cancel || (h => clearInterval(h)))(this.pingTimer);
    try { this.o.port.postMessage({ t: 'stop' }); } catch { /* frame gone */ }
    // Closed after the stop message had a turn to arrive (the frame itself is removed by the panel after STOP_GRACE_MS).
    setTimeout(() => { try { this.o.port.close?.(); } catch { /* closed */ } }, STOP_GRACE_MS);
  }
}
/** The sandbox frame: an opaque-origin iframe; resolves with the host's end of the port once the start message is handed over. */
export function createSandboxFrame(doc: Document, container: HTMLElement, init: any): { frame: HTMLIFrameElement; ready: Promise<PortLike> } {
  const frame = doc.createElement('iframe') as HTMLIFrameElement;
  frame.setAttribute('sandbox', 'allow-scripts'); // no allow-same-origin: an opaque origin, no access to the desk's DOM or storage
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.className = 'tool-sandbox-frame'; frame.title = 'Sandboxed tool';
  frame.style.cssText = 'border:0;width:100%;height:100%;display:block';
  const ready = new Promise<PortLike>((resolve, reject) => {
    frame.addEventListener('load', () => {
      try {
        const ch = new MessageChannel();
        frame.contentWindow!.postMessage({ t: 'td-init', init }, '*', [ch.port2]); // '*': the frame's origin is opaque; only this frame gets it
        resolve(ch.port1 as any);
      } catch (e) { reject(e); }
    }, { once: true });
  });
  frame.src = '/tool-sandbox.html';
  container.append(frame);
  return { frame, ready };
}
