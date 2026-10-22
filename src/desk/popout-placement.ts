// Where restored pop-out windows were meant to be, and whether they got there.
//
// A saved layout records each pop-out window's screen position. Browsers place a window on another
// monitor only when the page has the window-management permission; without it Chrome may keep the
// window on the opener's monitor (Oct 12: right-monitor pop-outs reopened on the left display). The
// intended position is kept until the window is confirmed there or the user deliberately moves it:
// saving the layout meanwhile writes the intended position, not where the browser put it, so a
// denied or failed restore does not overwrite the arrangement (GPT FIX3 review, gap 1). A move is
// counted only when the window's position, read again after it settles, matches (gap 2).

export type Rect = { left: number; top: number; width?: number; height?: number };
export type ScreenArea = { left: number; top: number; width: number; height: number };
/** The browser window of a pop-out (only what placement reads and calls). */
export type PlacedWindow = { screenX: number; screenY: number; closed?: boolean; moveTo(x: number, y: number): void };
export type Intent = Rect & {
  panels: string[];
  /** pending: not checked yet · confirmed: the window is there · unresolved: it is not (see reason). */
  state: 'pending' | 'confirmed' | 'unresolved';
  reason?: 'permission' | 'monitor not connected' | 'move not applied' | 'window closed';
  /** Where the window was found at the last check (a later different position is the user's own move). */
  seen?: { left: number; top: number };
  /** A programmatic move to the intended position is in flight (until its result is read): positions seen meanwhile are not the user's. */
  moving?: boolean;
};
export type PlacementEnv = {
  /** The pop-out window holding these panels, or null when none is open. */
  windowOf(panels: string[]): PlacedWindow | null;
  /** 'granted' | 'denied' | 'prompt' | 'unknown'; ask = this is the user's click (may show the browser prompt). */
  permission(ask: boolean): Promise<string>;
  /** Connected screens when the permission allows listing them, else null. */
  screens(): Promise<ScreenArea[] | null>;
  sleep(ms: number): Promise<void>;
  schedule(fn: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  notify(text: string, kind: 'info' | 'warn'): void;
  log(data: unknown): void;
};
/** A pop-out window's content size and the call that changes its outer size by a difference (CSS px). */
export type SizedWindow = { innerWidth: number; innerHeight: number; closed?: boolean; resizeBy(dx: number, dy: number): void };
/**
 * The content (inner) size a pop-out was opened for: the size saved with the layout, or the panel's size when the user
 * popped it out. A saved layout records each window's inner size (Dockview PopoutWindow.dimensions) and Dockview opens
 * it with window.open(…, "width=…,height=…"). Chrome app windows on Windows applied those numbers as the OUTER size,
 * so every reload lost the frame (Oct 13 checkpoint: −16 px width, −39 px height per F5 for all three windows). After
 * the window has opened, its content size is compared with the requested one and corrected ONCE by the measured
 * difference (resizeBy) — no assumed frame size, and nothing happens where the browser already gave that size. Until
 * the user resizes the window, saved layouts keep the requested size (also when the window is confirmed within the tolerance),
 * so neither a refused correction nor a rounded content box can shrink it further; a size the user sets replaces it.
 */
export type SizeIntent = { panels: string[]; width: number; height: number; state: 'pending' | 'confirmed' | 'unresolved'; fitting?: boolean;
  result?: { requested: { width: number; height: number }; before: { width: number; height: number }; after: { width: number; height: number }; resized: boolean; ok: boolean } };
export const SIZE_TOLERANCE_PX = 2, FIT_SETTLE_MS = 250;
export type PlacementReport = { permission: string; checked: number; confirmed: number; attempted: number; moved: number; unresolved: number; userMoved: number; reasons: string[] };

export const NEAR_PX = 40, SETTLE_MS = 600;
const near = (a: { left: number; top: number }, b: { left: number; top: number }) => Math.abs(a.left - b.left) <= NEAR_PX && Math.abs(a.top - b.top) <= NEAR_PX;
const at = (w: PlacedWindow) => ({ left: w.screenX, top: w.screenY });
/** Panel ids in a serialized nested pop-out grid (Dockview layout JSON). */
export function collectViews(node: any): string[] { if (!node) return []; if (Array.isArray(node)) return node.flatMap(collectViews); return [...(node.data?.views || []), ...collectViews(node.data?.root ?? (Array.isArray(node.data) ? node.data : null)), ...collectViews(node.root)]; }
const groupPanels = (p: any): string[] => [...(p.data?.views || []), ...collectViews(p.grid)];

export class PopoutPlacement {
  intents: Intent[] = [];
  sizes: SizeIntent[] = [];
  private generation = 0;
  private timer: unknown = null;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private env: PlacementEnv) {}
  /** Pop-outs still not where the layout put them (shown in the Window menu until resolved). */
  get unresolved() { return this.intents.filter(i => i.state === 'unresolved' && i.reason !== 'window closed').length; }
  /** A different layout replaces the old one: forget its intents; checks still pending for it do nothing. */
  reset() { this.generation++; if (this.timer != null) this.env.cancel(this.timer); this.timer = null; this.intents = []; this.sizes = []; }
  /** After a layout with pop-outs is restored: remember where each was meant to be, check once they have opened. */
  restore(layout: any) {
    this.reset();
    this.intents = (layout?.popoutGroups || []).filter((p: any) => p.position).map((p: any) => ({ left: p.position.left, top: p.position.top, width: p.position.width, height: p.position.height, panels: groupPanels(p), state: 'pending' as const }));
    this.sizes = (layout?.popoutGroups || []).filter((p: any) => p.position?.width > 0 && p.position?.height > 0).map((p: any) => ({ panels: groupPanels(p), width: p.position.width, height: p.position.height, state: 'pending' as const }));
    if (!this.intents.length) return;
    const g = this.generation;
    this.timer = this.env.schedule(() => { this.timer = null; if (g === this.generation) void this.check(false); }, this.intents.length * 100 + 2000); // restoration opens them 100 ms apart
  }
  /**
   * Compare each pop-out with where it was meant to be; with the permission, move it there and read the
   * position again after it settles. askPermission: the user chose Window → Allow pop-outs on all monitors.
   */
  check(askPermission: boolean): Promise<PlacementReport | null> {
    // One check at a time: a second request (the restore timer and a menu click) waits for the first. A request
    // belongs to the layout it was made for: when another layout replaced it meanwhile, the request is dropped
    // before any permission prompt, screen listing, move, log or notice (GPT FIX5 review).
    const g = this.generation;
    const run = this.queue.then(() => this.run(askPermission, g));
    this.queue = run.catch(() => null);
    return run;
  }
  private async run(askPermission: boolean, g: number): Promise<PlacementReport | null> {
    const env = this.env;
    if (g !== this.generation) return null;
    const permission = await env.permission(askPermission).catch(() => 'unknown');
    const listed = permission === 'granted' ? await env.screens().catch(() => null) : null, screens = Array.isArray(listed) && listed.length ? listed : null;
    if (g !== this.generation) return null;
    const report: PlacementReport = { permission, checked: 0, confirmed: 0, attempted: 0, moved: 0, unresolved: 0, userMoved: 0, reasons: [] };
    for (const intent of [...this.intents]) {
      if (g !== this.generation) return null;
      if (intent.state === 'confirmed' || !this.intents.includes(intent)) continue; // removed meanwhile (the user's own move)
      const win = env.windowOf(intent.panels);
      if (!win || win.closed) { intent.state = 'unresolved'; intent.reason = 'window closed'; continue; }
      report.checked++;
      const now = at(win);
      if (near(now, intent)) { intent.state = 'confirmed'; delete intent.reason; report.confirmed++; continue; }
      if (intent.seen && !near(now, intent.seen)) { this.intents.splice(this.intents.indexOf(intent), 1); report.userMoved++; continue; } // moved by the user since: their arrangement now
      if (permission !== 'granted') { this.mark(intent, now, 'permission'); continue; }
      if (screens && !screens.some(s => intent.left >= s.left && intent.left < s.left + s.width && intent.top >= s.top && intent.top < s.top + s.height)) { this.mark(intent, now, 'monitor not connected'); continue; }
      report.attempted++; intent.moving = true;
      try { win.moveTo(intent.left, intent.top); } catch { /* window closing */ }
      try { await env.sleep(SETTLE_MS); } finally { intent.moving = false; }
      if (g !== this.generation) return null;
      const after = at(win);
      if (near(after, intent)) { intent.state = 'confirmed'; delete intent.reason; delete intent.seen; report.moved++; report.confirmed++; }
      else this.mark(intent, after, 'move not applied');
    }
    const open = this.intents.filter(i => i.state === 'unresolved' && i.reason !== 'window closed');
    report.unresolved = open.length; report.reasons = open.map(i => i.reason!);
    env.log({ ...report, intended: this.intents.map(i => [i.left, i.top, i.state, i.reason ?? '']) });
    if (open.length) {
      const why = open.some(i => i.reason === 'permission') ? ' To restore them to other monitors, use Window → Allow pop-outs on all monitors.'
        : open.some(i => i.reason === 'monitor not connected') ? ' The monitor they were on is not connected; they will be placed there when it is and you check again.'
        : ' The browser did not move them; the saved arrangement is kept.';
      env.notify(open.length + ' pop-out window(s) are not where the layout put them.' + why, 'warn');
    } else if (askPermission) {
      // Success is said only for windows actually checked and found (or confirmed after a move) where the layout put them.
      const placed = this.intents.filter(i => i.state === 'confirmed').length, closed = this.intents.length - placed;
      if (permission !== 'granted') env.notify('The browser did not allow placing windows on other monitors.', 'warn');
      else if (!this.intents.length && !report.userMoved) env.notify('There are no pop-out windows to place.', 'info');
      else env.notify([placed ? placed + ' pop-out window(s) are where the layout put them.' : '', report.userMoved ? report.userMoved + ' you moved yourself were left where you put them.' : '', closed ? closed + ' from the layout are not open.' : ''].filter(Boolean).join(' '), 'info');
    }
    return report;
  }
  /** The user popped panels out: their window should get this content size (the panel's size in the main window). */
  expectSize(panels: string[], width: number, height: number) {
    if (!(width > 0 && height > 0)) return;
    this.sizes = this.sizes.filter(s => !s.panels.some(id => panels.includes(id)));
    this.sizes.push({ panels: [...panels], width: Math.round(width), height: Math.round(height), state: 'pending' });
  }
  /**
   * A pop-out window holding these panels has opened (Dockview onDidAddPopoutGroup, after its load): give it the content
   * size it was opened for, correcting once by the measured difference. Returns what was found and done, or null.
   */
  async fitSize(panels: string[], win: SizedWindow) {
    const s = this.sizes.find(i => i.panels.some(id => panels.includes(id)));
    if (!s || s.state === 'confirmed' || s.fitting) return null;
    const g = this.generation; s.fitting = true;
    try {
      await this.env.sleep(FIT_SETTLE_MS); // the browser finishes sizing a new window
      if (g !== this.generation || win.closed || !this.sizes.includes(s)) return null;
      const before = { width: win.innerWidth, height: win.innerHeight }, dx = s.width - before.width, dy = s.height - before.height;
      let resized = false;
      if (Math.abs(dx) > SIZE_TOLERANCE_PX || Math.abs(dy) > SIZE_TOLERANCE_PX) {
        try { win.resizeBy(dx, dy); resized = true; } catch { /* refused or closing: reported below */ }
        await this.env.sleep(FIT_SETTLE_MS);
        if (g !== this.generation || win.closed || !this.sizes.includes(s)) return null;
      }
      const after = { width: win.innerWidth, height: win.innerHeight };
      const ok = Math.abs(after.width - s.width) <= SIZE_TOLERANCE_PX && Math.abs(after.height - s.height) <= SIZE_TOLERANCE_PX;
      s.state = ok ? 'confirmed' : 'unresolved';
      s.result = { requested: { width: s.width, height: s.height }, before, after, resized, ok };
      this.env.log({ popoutSize: s.result, panels: s.panels });
      return s.result;
    } finally { s.fitting = false; }
  }
  /** A pop-out's content size changed (Dockview onDidPopoutGroupSizeChange): a size the user set replaces the requested one. */
  sizeChanged(panels: string[], width: number, height: number) {
    const s = this.sizes.find(i => i.panels.some(id => panels.includes(id)));
    if (!s || s.fitting || s.state === 'pending') return; // our own correction, or before it
    const last = s.result?.after;
    if (last && Math.abs(last.width - width) <= SIZE_TOLERANCE_PX && Math.abs(last.height - height) <= SIZE_TOLERANCE_PX) return; // the size already recorded
    this.sizes.splice(this.sizes.indexOf(s), 1); // the user's own size now (saved as the window reports it)
  }
  /**
   * A programmatic move (monitor recovery, workspace-monitors.ts): the window's new position is ours, not the user's, so the
   * layout's intended position stays the intent (and keeps being saved) until the user moves the window or it is placed back.
   */
  noteRecovery(panels: string[], at: { left: number; top: number }) {
    const intent = this.intents.find(i => i.panels.some(id => panels.includes(id)));
    if (intent) this.mark(intent, { left: at.left, top: at.top }, 'monitor not connected'); // also a confirmed one: it is not there any more
  }
  private mark(intent: Intent, seen: { left: number; top: number }, reason: NonNullable<Intent['reason']>) { intent.state = 'unresolved'; intent.reason = reason; intent.seen = seen; }
  /**
   * Called on every save with the layout about to be written: a pop-out not yet confirmed where it was meant
   * to be keeps its intended position in the saved layout, unless the user has since moved it themselves.
   */
  preserve(layout: any) {
    for (const p of layout?.popoutGroups || []) {
      if (!p.position) continue;
      const panels = groupPanels(p), intent = this.intents.find(i => i.panels.some(id => panels.includes(id)));
      if (!intent || intent.state === 'confirmed') continue;
      const win = this.env.windowOf(intent.panels);
      if (!intent.moving && intent.seen && win && !near(at(win), intent.seen)) { this.intents.splice(this.intents.indexOf(intent), 1); continue; } // the user's own move replaces the intent
      p.position = { ...p.position, left: intent.left, top: intent.top }; // the size is kept by its own intent below (a size the user set wins)
    }
    // A window opened for a content size keeps exactly that size in the saved layout until the user resizes it — also once it
    // is confirmed there: "confirmed" allows SIZE_TOLERANCE_PX, and saving the measured size would let a browser that rounds the
    // content box down (fractional display scaling) shrink the window by up to that much at every reload (no progressive shrink).
    for (const p of layout?.popoutGroups || []) {
      if (!p.position) continue;
      const panels = groupPanels(p), s = this.sizes.find(i => i.panels.some(id => panels.includes(id)));
      if (s) p.position = { ...p.position, width: s.width, height: s.height };
    }
    return layout;
  }
}
