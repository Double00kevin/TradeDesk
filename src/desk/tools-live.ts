// Live pick-up of installed tools (docs/TOOLS.md#live): one checker per window reads /api/catalog/revision every 3 s while a
// tool panel or study module is in use; a desk action (install, activate, rollback, remove) tells every window of this desk at
// once over BroadcastChannel. Listeners (tool panels, the study-module loader) read the catalog again on a change.

export const LIVE_EVERY_MS = 3000;
export const toolsLive = {
  revision: async (): Promise<string> => { const r = await fetch('/api/catalog/revision'); if (!r.ok) throw Error('HTTP ' + r.status); return (await r.json()).revision; },
  schedule: (fn: () => void, ms: number): any => setInterval(fn, ms),
  cancel: (h: any) => clearInterval(h),
  channel: (): { postMessage: (m: any) => void; onmessage: ((e: any) => void) | null; close: () => void } | null => { try { return typeof BroadcastChannel === 'function' ? new BroadcastChannel('tradedesk-tools') : null; } catch { return null; } },
};
const listeners = new Set<(why: string) => void>();
let timer: any = null, last: string | null = null, bc: ReturnType<typeof toolsLive.channel> = null, checking = false;
/** One check: a changed revision tells every listener. */
export async function checkRevision(): Promise<boolean> {
  if (checking) return false; checking = true;
  try {
    const r = await toolsLive.revision();
    const changed = last !== null && r !== last; last = r;
    if (changed) notify('installed tools changed');
    return changed;
  } catch { return false; } finally { checking = false; }
}
function notify(why: string) { for (const fn of [...listeners]) { try { fn(why); } catch (e) { console.warn('[tools] listener failed', e); } } }
/** Listen for installed-tool changes; returns stop. The checker runs while anyone listens. */
export function onToolsChanged(fn: (why: string) => void): () => void {
  listeners.add(fn);
  if (timer == null) {
    void checkRevision();
    timer = toolsLive.schedule(() => void checkRevision(), LIVE_EVERY_MS);
    bc = toolsLive.channel(); if (bc) bc.onmessage = (e: any) => { if (e?.data?.t === 'tools-changed') { last = e.data.revision ?? last; notify('changed on this desk'); } };
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size && timer != null) { toolsLive.cancel(timer); timer = null; last = null; try { bc?.close(); } catch { /* closed */ } bc = null; }
  };
}
/** After a desk action: tell this window's listeners and every other window of this desk. */
export function announceToolsChanged(revision?: string) {
  if (revision) last = revision;
  notify('changed on this desk');
  try { const c = bc || toolsLive.channel(); c?.postMessage({ t: 'tools-changed', revision }); if (c !== bc) c?.close(); } catch { /* no channel */ }
}
