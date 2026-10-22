/**
 * requestAnimationFrame loop bound to the window its element is in now. Pop-outs move panels between
 * windows: a frame requested in a child window that then closes (the panel was returned to the main
 * window) never runs, and a plain rAF chain would stop for good — the panel stays blank at its old size
 * (6C DOM, Oct 12 checkpoint). A watchdog on the home (main) window re-arms the loop whenever the window
 * that holds the pending frame is not the element's window any more, or has closed. A minimized or
 * hidden window that still holds the element is left alone (its frames resume when it is shown).
 *
 * Hidden-panel policy (docs/WORKSPACE.md#hidden-panels): a panel the workspace marks hidden (a background tab) does no frame
 * work at all — the loop parks instead of re-arming every frame and the watchdog resumes it within one check (250 ms) of the
 * panel being shown. Data subscriptions are not affected (the panel's data stays current; showing it draws the latest state).
 *
 * Every loop reports when it last ran (frameLoops): the workspace's panel health check uses it to find a panel that is shown
 * but whose loop no longer runs, and rebuilds that panel (panel-host.ts).
 * Returns stop().
 */
type Loop = { el: any; lastRun: number; parked: boolean; armedClosed: () => boolean };
const loops = new Set<Loop>();
const hiddenHosts = new WeakSet<object>();
/** The workspace marks a panel's host element hidden (background tab) or shown. */
export function setHidden(host: object, hidden: boolean) { if (hidden) hiddenHosts.add(host); else hiddenHosts.delete(host); }
/** Whether the element is inside a host marked hidden. */
export function inHiddenHost(el: any) { for (let n = el, i = 0; n && i < 64; n = n.parentNode, i++) if (hiddenHosts.has(n)) return true; return false; }
/** The frame loops of elements inside `within` (inclusive): when each last ran (home window time), whether it is parked. */
export function frameLoops(within: any): { lastRun: number; parked: boolean; armedClosed: boolean }[] {
  const out = [];
  for (const l of loops) { let inside = false; for (let n = l.el, i = 0; n && i < 64; n = n.parentNode, i++) if (n === within) { inside = true; break; } if (inside) out.push({ lastRun: l.lastRun, parked: l.parked, armedClosed: l.armedClosed() }); }
  return out;
}

export function frameLoop(el: HTMLElement, fn: () => void, { home = window as Window, checkMs = 250 } = {}) {
  let dead = false, id = 0, gen = 0, armedIn: Window | null = null;
  const now = () => { try { return (home as any).performance?.now?.() ?? Date.now(); } catch { return Date.now(); } };
  const rec: Loop = { el, lastRun: now(), parked: false, armedClosed: () => { try { return !!armedIn?.closed; } catch { return true; } } };
  loops.add(rec);
  const current = () => el.ownerDocument.defaultView || home;
  const arm = () => {
    const g = ++gen; armedIn = current(); rec.parked = false;
    id = armedIn.requestAnimationFrame(() => {
      if (dead || g !== gen) return;
      rec.lastRun = now();
      if (inHiddenHost(el)) { rec.parked = true; armedIn = null; return; } // hidden: no work until shown (the watchdog resumes it)
      try { fn(); } catch (e) { console.error(e); } arm();
    });
  };
  const cancel = () => { try { if (armedIn && !armedIn.closed) armedIn.cancelAnimationFrame(id); } catch { /* window gone */ } };
  arm();
  const watchdog = home.setInterval(() => {
    if (dead) return;
    if (rec.parked) { if (!inHiddenHost(el)) arm(); else rec.lastRun = now(); return; } // parked: resumes once shown
    if (armedIn !== current() || armedIn?.closed) { cancel(); arm(); } // the frame is pending in a window the element left
  }, checkMs);
  return () => { dead = true; loops.delete(rec); home.clearInterval(watchdog); cancel(); };
}
