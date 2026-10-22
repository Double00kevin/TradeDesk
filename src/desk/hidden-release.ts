// Hidden panels release their server subscriptions (docs/WORKSPACE.md#hidden-panels, batch feat/residuals-platform2).
// A panel's watch (market or GEX) is held through holdWhileShown(element, acquire): acquire() is called at once and returns the
// release function. A panel hidden — in a background tab (frame.ts setHidden) or in a pop-out window whose document is hidden
// (minimized) — for HIDDEN_RELEASE_MS releases it; shown again it acquires again (the server sends a full snapshot). The
// reference count per market lives in Stores, so a panel shown on the same market keeps the server subscription.
import { inHiddenHost } from './frame';

export const HIDDEN_RELEASE_MS = 30_000, HIDDEN_CHECK_MS = 1000;
type Hold = { el: any; acquire: () => () => void; release: (() => void) | null; hiddenSince: number | null; exempt: boolean; label: string; dead: boolean };
const holds = new Set<Hold>();
const counts = { releases: 0, reacquires: 0 };
/** The clock (ms) and the main window (the check timer runs there); replaced by tests. */
export const hiddenClock = { now: () => Date.now(), home: (typeof window !== 'undefined' ? window : null) as any };
let timer: any = null;

/** Hidden: in a background tab, or in a pop-out window whose document is hidden (the main window's own visibility does not count). */
export function panelHidden(el: any) {
  if (inHiddenHost(el)) return true;
  const doc = el?.ownerDocument, win = doc?.defaultView;
  return !!(win && hiddenClock.home && win !== hiddenClock.home && doc.visibilityState === 'hidden');
}
/** One check (every HIDDEN_CHECK_MS; tests call it with their own time). */
export function checkHidden(now = hiddenClock.now()) {
  for (const x of holds) {
    if (x.dead || x.exempt) continue;
    if (panelHidden(x.el)) {
      if (x.hiddenSince == null) x.hiddenSince = now;
      if (x.release && now - x.hiddenSince >= HIDDEN_RELEASE_MS) { const r = x.release; x.release = null; counts.releases++; try { r(); } catch (e) { console.warn('[desk] hidden release failed', x.label, e); } }
    } else {
      x.hiddenSince = null;
      if (!x.release) { counts.reacquires++; x.release = x.acquire(); }
    }
  }
}
function ensureTimer() {
  if (timer != null || !hiddenClock.home?.setInterval) return;
  timer = hiddenClock.home.setInterval(() => checkHidden(), HIDDEN_CHECK_MS);
}
/** Hold a subscription while the element's panel is shown (released after HIDDEN_RELEASE_MS hidden). Returns dispose(). */
export function holdWhileShown(el: any, acquire: () => () => void, opts: { exempt?: boolean; label?: string } = {}) {
  const x: Hold = { el, acquire, release: null, hiddenSince: null, exempt: !!opts.exempt, label: opts.label || '', dead: false };
  x.release = acquire(); holds.add(x); ensureTimer();
  return {
    get held() { return !!x.release; },
    /** Change the exemption (a runtime tool learns from its manifest whether it keeps data while hidden). Exempting re-acquires at once. */
    setExempt: (b: boolean) => { x.exempt = b; if (b) { x.hiddenSince = null; if (!x.release && !x.dead) { counts.reacquires++; x.release = x.acquire(); } } },
    dispose: () => { if (x.dead) return; x.dead = true; holds.delete(x); const r = x.release; x.release = null; r?.(); },
  };
}
/** Diagnostics: holds, how many are released now, totals. */
export function hiddenReleaseReport() {
  let parked = 0; for (const x of holds) if (!x.release) parked++;
  return { holds: holds.size, parked, releases: counts.releases, reacquires: counts.reacquires, graceMs: HIDDEN_RELEASE_MS };
}
