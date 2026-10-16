// One WebSocket per desk (owned by the main window; pop-outs use the main window's
// stores). Reconnects automatically and re-watches every market after a reconnect.

export type ServerMessage = { t: string; [k: string]: any };
type Handler = (m: ServerMessage) => void;

export class Connection {
  ws: WebSocket | null = null;
  state: 'connecting' | 'open' | 'closed' = 'closed';
  private rid = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: number }>();
  private handlers = new Set<Handler>();
  private stateHandlers = new Set<(s: string) => void>();
  private retry = 0;
  hello: any = null;
  constructor(private url = `ws://${location.host}/ws`) {}
  on(fn: Handler) { this.handlers.add(fn); return () => { this.handlers.delete(fn); }; }
  onState(fn: (s: string) => void) { this.stateHandlers.add(fn); fn(this.state); return () => { this.stateHandlers.delete(fn); }; }
  private setState(s: Connection['state']) { this.state = s; for (const fn of this.stateHandlers) fn(s); }
  connect() {
    this.setState('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => { this.retry = 0; this.setState('open'); };
    ws.onmessage = e => {
      const m = JSON.parse(e.data as string) as ServerMessage;
      if (m.t === 'reply') {
        const p = this.pending.get(m.rid); if (!p) return;
        this.pending.delete(m.rid); clearTimeout(p.timer);
        if (m.ok) p.resolve(m); else p.reject(new Error(m.error || 'request failed'));
        return;
      }
      if (m.t === 'hello') this.hello = m;
      for (const fn of this.handlers) fn(m);
    };
    ws.onclose = () => {
      this.setState('closed'); this.ws = null;
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('connection closed')); }
      this.pending.clear();
      const delay = Math.min(10000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    };
  }
  send(value: any) { if (this.ws?.readyState === WebSocket.OPEN) { this.ws.send(JSON.stringify(value)); return true; } return false; }
  request<T = any>(op: string, args: Record<string, any> = {}, timeoutMs = 60000): Promise<T> {
    return new Promise((resolve, reject) => {
      const rid = this.rid++;
      const timer = window.setTimeout(() => { this.pending.delete(rid); reject(new Error(op + ' timed out')); }, timeoutMs);
      this.pending.set(rid, { resolve, reject, timer });
      if (!this.send({ op, rid, ...args })) { clearTimeout(timer); this.pending.delete(rid); reject(new Error('Desk server not connected')); }
    });
  }
}
