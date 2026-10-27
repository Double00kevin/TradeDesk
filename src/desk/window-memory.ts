// This window's JS heap to the hub once a minute (Chrome's performance.memory: the renderer's heap, shared by the main window
// and its pop-outs). The hub keeps it per connection, Diagnostics shows "Window heap" and server.log gets one line per 30 min
// (src/core/window-memory.mjs; Wave 1, October 27, 2026: the crash report's measured check of the desk page in Kevin's own window).
import { WINDOW_MEMORY_EVERY_MS } from '../core/window-memory.mjs';

export type WindowMemory = { used: number; total: number; limit: number };

/** performance.memory as plain numbers, or null where the browser has none (not Chrome) or the used figure is not finite. */
export function windowMemory(perf: any = (globalThis as any).performance): WindowMemory | null {
  const m = perf?.memory; if (!m) return null;
  const used = Number(m.usedJSHeapSize), total = Number(m.totalJSHeapSize), limit = Number(m.jsHeapSizeLimit);
  return Number.isFinite(used) && used >= 0 ? { used, total: Number.isFinite(total) ? total : -1, limit: Number.isFinite(limit) ? limit : -1 } : null;
}

/**
 * Start the reports: one at once, then every WINDOW_MEMORY_EVERY_MS, as fire-and-forget `window-memory` messages (nothing is
 * sent where there is no figure, and a report before the connection is open is dropped by `send`). Returns a stop function.
 */
export function startWindowMemoryReport(conn: { send: (v: any) => boolean }, label: 'main' | 'child' = 'main', win: any = globalThis, perf?: any): () => void {
  const tick = () => { const m = windowMemory(perf ?? win.performance); if (m) conn.send({ op: 'window-memory', label, ...m }); };
  tick();
  const timer = win.setInterval(tick, WINDOW_MEMORY_EVERY_MS);
  return () => win.clearInterval(timer);
}
