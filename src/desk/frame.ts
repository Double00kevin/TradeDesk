/**
 * requestAnimationFrame loop bound to the window its element is in now. Pop-outs move panels between
 * windows: a frame requested in a child window that then closes (the panel was returned to the main
 * window) never runs, and a plain rAF chain would stop for good — the panel stays blank at its old size
 * (6C DOM, Oct 12 checkpoint). A watchdog on the home (main) window re-arms the loop whenever the window
 * that holds the pending frame is not the element's window any more, or has closed. A minimized or
 * hidden window that still holds the element is left alone (its frames resume when it is shown).
 * Returns stop().
 */
export function frameLoop(el: HTMLElement, fn: () => void, { home = window as Window, checkMs = 250 } = {}) {
  let dead = false, id = 0, gen = 0, armedIn: Window | null = null;
  const current = () => el.ownerDocument.defaultView || home;
  const arm = () => {
    const g = ++gen; armedIn = current();
    id = armedIn.requestAnimationFrame(() => { if (dead || g !== gen) return; try { fn(); } catch (e) { console.error(e); } arm(); });
  };
  const cancel = () => { try { if (armedIn && !armedIn.closed) armedIn.cancelAnimationFrame(id); } catch { /* window gone */ } };
  arm();
  const watchdog = home.setInterval(() => {
    if (dead) return;
    if (armedIn !== current() || armedIn?.closed) { cancel(); arm(); } // the frame is pending in a window the element left
  }, checkMs);
  return () => { dead = true; home.clearInterval(watchdog); cancel(); };
}
