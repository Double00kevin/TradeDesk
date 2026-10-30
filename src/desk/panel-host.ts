// One workspace panel's content: creates the panel from its saved settings, shows a placeholder when it cannot (a panel type this
// desk does not have, or a panel that failed to start), rebuilds it in place when it stops drawing, and gives it an accessible
// identity (docs/WORKSPACE.md#panels). The panel id (Dockview's) never changes through any of this: the workspace keeps the
// panel's settings, link group and position; only the panel's own code is started again.

import { h } from './ui';
import { frameLoops, inHiddenHost } from './frame';
import type { Panel } from './panels/panel';

export type PanelFactory = (ctx: any, state: any, doc: Document, title: (t: string) => void) => Panel;
export type HostHealth = {
  /** ok: drawing or idle with a running loop · hidden: background tab or hidden window (not checked) · stalled: shown, loop not
   *  running for stallMs · placeholder: no panel (unknown type or failed) · static: a panel without a frame loop. */
  status: 'ok' | 'hidden' | 'stalled' | 'placeholder' | 'static';
  loops: number; lastRunAgoMs: number | null;
  /** Canvases of the panel whose 2D context the browser has lost (they draw nothing, ever: only new canvases work). */
  lostCanvases: number;
};
export type HostEvent = { at: string; what: 'created' | 'failed' | 'placeholder' | 'rebuilt' | 'retry'; detail: string };
/** A panel not drawing for this long while shown (and its window visible) is stalled (its frame loop runs at least every 250 ms). */
export const STALL_MS = 1500;

export class PanelHost {
  panel: Panel | null = null;
  /** Why there is no panel: the type is unknown, or creating it threw (message). */
  placeholder: { reason: 'unknown-kind' | 'failed'; message: string } | null = null;
  title = '';
  readonly events: HostEvent[] = [];
  rebuilds = 0; failures = 0;
  private sourceText = '';
  private live: HTMLElement;
  constructor(private o: {
    id: string; kind: string; element: HTMLElement; ctx: any;
    /** The document panels are created in (the main window's: a panel rebuilt inside a pop-out is still created there, as every panel is). */
    doc?: Document; state: any; factory: PanelFactory | undefined; label: string;
    setTitle: (t: string) => void; onState?: (state: any) => void; onEvent?: (e: HostEvent) => void; now?: () => number; clock?: () => string;
  }) {
    const doc = o.doc || o.element.ownerDocument;
    o.element.setAttribute('role', 'region');
    o.element.setAttribute('data-panel-id', o.id); o.element.setAttribute('data-panel-kind', o.kind);
    // Source changes (waiting → ready → failed) are announced politely; the region's name carries the current identity.
    this.live = h('div', { class: 'panel-live', doc, 'aria-live': 'polite', style: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' } });
  }
  get id() { return this.o.id; } get kind() { return this.o.kind; } get element() { return this.o.element; }
  /** Create the panel (or its placeholder) in the host element. */
  mount() {
    const o = this.o, doc = o.doc || o.element.ownerDocument;
    this.panel = null; this.placeholder = null;
    if (!o.factory) {
      this.placeholder = { reason: 'unknown-kind', message: 'Panel type "' + (o.kind || '(none)') + '" is not available in this desk.' };
      o.element.replaceChildren(this.placeholderEl(doc), this.live); this.setTitle('Unavailable: ' + (o.kind || 'panel'));
      this.log('placeholder', this.placeholder.message); return;
    }
    try {
      const panel = o.factory(o.ctx, o.state, doc, t => this.setTitle(t));
      this.panel = panel; o.element.replaceChildren(panel.element, this.live);
      this.log('created', o.kind);
    } catch (e) {
      this.failures++;
      this.placeholder = { reason: 'failed', message: (e as Error)?.message || String(e) };
      o.element.replaceChildren(this.placeholderEl(doc), this.live); this.setTitle(o.label + ' (failed)');
      this.log('failed', this.placeholder.message); console.error('[workspace] panel failed to start', o.id, e);
    }
  }
  /**
   * The settings saved for this panel. A placeholder saves exactly what it was given (nothing of an unknown or failed panel is
   * lost or rewritten); a panel whose state() throws keeps its last saved settings.
   */
  state() {
    if (!this.panel) return this.o.state;
    try { const s = this.panel.state(); this.o.state = s; return s; } catch (e) { console.warn('[workspace] panel state unreadable; last saved settings kept', this.o.id, e); return this.o.state; }
  }
  /** Start the panel's code again in place, from its current settings (same id, link group and position). */
  rebuild(reason: string) {
    const st = this.state();
    try { this.panel?.dispose(); } catch (e) { console.warn('[workspace] panel dispose failed during rebuild', this.o.id, e); }
    this.o.state = st; this.o.onState?.(st);
    this.rebuilds++; this.log(this.placeholder ? 'retry' : 'rebuilt', reason);
    this.mount();
  }
  dispose() { try { this.panel?.dispose(); } catch (e) { console.warn('[workspace] panel dispose failed', this.o.id, e); } this.panel = null; }
  /**
   * Shown: the host is not in a hidden (background) tab, its window is visible and it has a size. A shown panel with frame loops
   * none of which ran for stallMs is stalled (the Oct 12 6C DOM returned from its pop-out drew nothing at its old size).
   */
  health(stallMs = STALL_MS): HostHealth {
    if (!this.panel) return { status: 'placeholder', loops: 0, lastRunAgoMs: null, lostCanvases: 0 };
    const el = this.o.element, doc: any = el.ownerDocument;
    // A canvas whose 2D context is lost draws nothing however often the panel draws (measured in Chromium, October 22: every
    // canvas of a panel returned from a pop-out window that was closed — DOM, tape, chart — reports isContextLost() and stays
    // blank; resizing it does not bring it back). This is stalled whether shown or hidden: it would be blank when shown.
    const lost = lostCanvases(el);
    const loops = frameLoops(el);
    if (!loops.length) return { status: lost ? 'stalled' : 'static', loops: 0, lastRunAgoMs: null, lostCanvases: lost };
    const now = this.o.now ? this.o.now() : performance.now();
    const ago = Math.max(0, now - Math.max(...loops.map(l => l.lastRun)));
    if (lost) return { status: 'stalled', loops: loops.length, lastRunAgoMs: ago, lostCanvases: lost };
    const hidden = inHiddenHost(el) || doc?.visibilityState === 'hidden' || !(el.clientWidth > 0 && el.clientHeight > 0) || loops.every(l => l.parked);
    if (hidden) return { status: 'hidden', loops: loops.length, lastRunAgoMs: ago, lostCanvases: 0 };
    return { status: ago > stallMs ? 'stalled' : 'ok', loops: loops.length, lastRunAgoMs: ago, lostCanvases: 0 };
  }
  /** The source part of the accessible name (accessibleSource) — updated by the workspace on every status. */
  setSource(text: string) {
    if (text === this.sourceText) return;
    const announce = this.sourceText !== '';
    this.sourceText = text; this.applyName();
    if (announce) this.live.textContent = (this.title || this.o.label) + ': ' + text;
  }
  private setTitle(t: string) { this.title = t; this.o.setTitle(t); this.applyName(); }
  private applyName() { this.o.element.setAttribute('aria-label', (this.title || this.o.label) + (this.sourceText ? ' — ' + this.sourceText : '')); }
  private log(what: HostEvent['what'], detail: string) {
    const e = { at: this.o.clock ? this.o.clock() : new Date().toISOString(), what, detail };
    this.events.push(e); if (this.events.length > 20) this.events.shift(); this.o.onEvent?.(e);
  }
  private placeholderEl(doc: Document) {
    const p = this.placeholder!;
    const unknown = p.reason === 'unknown-kind';
    return h('div', { class: 'panel panel-placeholder', doc, 'data-reason': p.reason },
      h('p', { class: unknown ? 'dim' : 'warn', doc }, unknown ? p.message : 'This panel failed to start: ' + p.message),
      h('p', { class: 'dim', doc }, 'Its saved settings are kept unchanged and are saved with the workspace' + (unknown ? '; a desk that has this panel type shows it again.' : '.')),
      unknown ? '' : h('button', { class: 'btn small outline panel-retry', doc, onclick: () => this.rebuild('retry after failure') }, 'Try again'));
  }
}

/** Canvases inside `root` whose 2D rendering context the browser reports lost. */
export function lostCanvases(root: any): number {
  let n = 0;
  const walk = (node: any) => {
    for (const c of node?.children || []) {
      if (c.tagName === 'CANVAS') { try { const g = c.getContext('2d'); if (g && typeof g.isContextLost === 'function' && g.isContextLost() === true) n++; } catch { /* not a 2D canvas */ } }
      walk(c);
    }
  };
  walk(root); return n;
}

/**
 * The source part of a market panel's accessible name (F02: successful / pending / failed source identity). store: the panel's
 * market store if it has one. Plain words; the same states the panel draws (waiting for data, refused subscription, ready).
 */
export function accessibleSource(marketId: string | null | undefined, store: { ready?: boolean; subscription?: { state: string; reason: string } } | null | undefined): string {
  if (!marketId) return 'no instrument selected';
  const [source, key] = marketId.split('|');
  const what = source === 'rithmic' ? 'live Rithmic' : source === 'sim' ? 'simulated data' : source === 'schwab' ? 'live Schwab' : source === 'alpaca' ? 'live Alpaca (side inferred)' : source?.startsWith('replay-') ? 'replay ' + source : source || 'unknown source';
  const name = (key || marketId) + ', ' + what;
  const sub = store?.subscription;
  if (sub && (sub.state === 'refused')) return name + ', failed: ' + (sub.reason || 'subscription refused');
  if (!store || !store.ready) return name + ', waiting for data' + (sub?.state === 'waiting' && sub.reason ? ' (' + sub.reason + ')' : '');
  return name + ', data ready';
}
