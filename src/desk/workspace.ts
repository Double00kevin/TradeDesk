// Dockview workspace: panels can be tabbed, split, resized, floated and popped out into
// their own windows (multi-monitor). Layout + every panel's settings persist locally and
// as named workspaces on the desk server.

import { createInspectorPanel } from './panels/inspector-panel';
import { createDockview, themeDark, type DockviewApi } from 'dockview-core';
import { h, toast } from './ui';
import { PopoutPlacement } from './popout-placement';
import { planRebind, replacementMap, rebindId } from './replay-rebind';
import { applyTheme, theme } from './theme';
import type { DeskContext } from './context';
import type { Panel } from './panels/panel';
import { createChartPanel } from './panels/chart-panel';
import { createDomPanel } from './panels/dom-panel';
import { createTapePanel } from './panels/tape-panel';
import { createMboPanel } from './panels/mbo-panel';
import { createWatchlistPanel, createStatsPanel } from './panels/misc-panels';
import { createReplayPanel } from './panels/replay-panel';
import { createAlertsPanel, createSignalsPanel } from './panels/alerts-panel';
import { createBacktestPanel } from './panels/backtest-panel';
import { createGammaPanel } from './panels/gamma-panel';
import { createCorrelationPanel } from './panels/correlation-panel';
import { createJournalPanel } from './panels/journal-panel';
import { createCompositePanel } from './panels/composite-panel';
import { createToolPanel } from './panels/tool-panel';
import { createDiagnosticsPanel } from './panels/misc-panels';
import { createSessionsPanel } from './panels/sessions-panel';
import { createPrepPanel } from './panels/prep-panel';
import { createReviewPanel } from './panels/review-panel';
import { createRegimePanel, createAnchorsPanel, createInternalsPanel, createFearPanel, createFuturesPanel, createSectorsPanel, createThemesPanel, createMacroPanel, createMegacapsPanel } from './panels/breadth-panels';
import { createFilingsPanel, createHaltsPanel, createNewsPanel, createCalendarPanel } from './panels/catalyst-panels';
import { createStockCardPanel } from './panels/stock-card-panel';
import { PanelHost, accessibleSource, STALL_MS } from './panel-host';
import { setHidden } from './frame';
import { studyModulesReport } from './tool-studies';
import { recoverWindow, watchPixelRatio, applyDensity, compactSaved, type Recovery } from './workspace-monitors';
import { hiddenReleaseReport } from './hidden-release';
import { readWorkspace, workspaceFile, keepOriginal, originals, LOCAL_KEY, LOCAL_KEY_V2, type WorkspaceFile } from './workspace-file';

/** label: the name in the New menu. tab: a shorter name for the panel's tab (the label when absent). */
export const PANEL_KINDS: Record<string, { label: string; tab?: string; create: (ctx: DeskContext, state: any, doc: Document, title: (t: string) => void) => Panel }> = {
  chart: { label: 'Chart', create: createChartPanel },
  dom: { label: 'DOM (depth of market)', create: createDomPanel },
  tape: { label: 'Time & Sales', create: createTapePanel },
  mbo: { label: 'Order book (MBO)', create: createMboPanel },
  watchlist: { label: 'Watchlist', create: createWatchlistPanel },
  stats: { label: 'Session stats', create: createStatsPanel },
  stockcard: { label: 'Stock card (float, pace, distance from the high, your momo rules)', tab: 'Stock card', create: createStockCardPanel },
  replay: { label: 'Replay', create: createReplayPanel },
  alerts: { label: 'Alerts', create: createAlertsPanel },
  signals: { label: 'Order-flow signals', create: createSignalsPanel },
  backtest: { label: 'Pattern backtest', create: createBacktestPanel },
  gamma: { label: 'Options gamma (GEX)', create: createGammaPanel },
  correlation: { label: 'Correlation', create: createCorrelationPanel },
  journal: { label: 'Trade journal', create: createJournalPanel },
  composite: { label: 'Composite volume profile', create: createCompositePanel },
  inspector: { label: 'Inspector (bar details of a link group)', create: createInspectorPanel },
  tool: { label: 'Runtime tool (installed tools)', create: createToolPanel },
  diagnostics: { label: 'Diagnostics (read-only)', create: createDiagnosticsPanel },
  sessions: { label: 'Sessions, calendar & rolls', create: createSessionsPanel },
  prep: { label: 'Prep (prior-session levels and your plan)', create: createPrepPanel },
  review: { label: 'Session review (journal trades, replay, plan vs outcome)', create: createReviewPanel },
  regime: { label: 'Watch: Regime (daily and intraday read, three checks)', tab: 'Regime', create: createRegimePanel },
  anchors: { label: 'Watch: Anchors vs VWAP', tab: 'Anchors', create: createAnchorsPanel },
  internals: { label: 'Watch: Internals (TICK, ADD, VOLD, TRIN)', tab: 'Internals', create: createInternalsPanel },
  fear: { label: 'Watch: Fear (VIX, VXN, term structure)', tab: 'Fear', create: createFearPanel },
  futures: { label: 'Watch: Futures (ES, NQ, RTY, YM and the ETF ratios)', tab: 'Futures', create: createFuturesPanel },
  sectors: { label: 'Watch: Sectors (the 11 sector funds, ranked against SPY)', tab: 'Sectors', create: createSectorsPanel },
  themes: { label: 'Watch: Themes (theme funds, ranked against QQQ)', tab: 'Themes', create: createThemesPanel },
  macro: { label: 'Watch: Macro (yields, dollar, oil, gold, bitcoin, junk bonds)', tab: 'Macro', create: createMacroPanel },
  megacaps: { label: 'Watch: Mega-caps (the biggest stocks against QQQ: broad or narrow)', tab: 'Mega-caps', create: createMegacapsPanel },
  filings: { label: 'Watch: Filings (SEC filings for your stocks; offerings across the market)', tab: 'Filings', create: createFilingsPanel },
  halts: { label: 'Watch: Halts (every halted US stock, reason and reopening time)', tab: 'Halts', create: createHaltsPanel },
  news: { label: 'Watch: News (headlines for your stocks, the market and macro)', tab: 'News', create: createNewsPanel },
  calendar: { label: 'Watch: Calendar (economic releases and earnings dates)', tab: 'Calendar', create: createCalendarPanel },
};
/** Automatic rebuilds of a panel found not drawing: at most this many per panel in REBUILD_WINDOW_MS (then reported only). */
export const MAX_AUTO_REBUILDS = 3, REBUILD_WINDOW_MS = 10 * 60e3, HEALTH_EVERY_MS = 5000, RECHECK_MS = 500;
/** Checks after a panel moves (a lost canvas is found at the first; a stopped loop needs STALL_MS to show). */
export const MOVE_CHECKS_MS = [300, STALL_MS + 100, 2 * STALL_MS + RECHECK_MS];
/**
 * Keyboard panel cycling (docs/WORKSPACE.md#keyboard): the next (dir 1) or previous (dir −1) panel id after `active` in the
 * workspace's order, wrapping; the first (or last) when nothing is active. Moving focus never changes any panel's data.
 */
export function cyclePanel(order: string[], active: string | null | undefined, dir: 1 | -1): string | null {
  if (!order.length) return null;
  const i = active ? order.indexOf(active) : -1;
  if (i < 0) return dir > 0 ? order[0] : order[order.length - 1];
  return order[(i + dir + order.length) % order.length];
}

export class Workspace {
  api!: DockviewApi;
  panels = new Map<string, Panel>();
  states = new Map<string, any>();
  name = 'Default';
  private saveTimer = 0;
  constructor(private ctx: DeskContext, private host: HTMLElement) {}
  start(defaultMarket: string) {
    this.api = createDockview(this.host, {
      theme: themeDark,
      popoutUrl: '/desk-popout.html',
      createComponent: options => {
        const element = h('div', { class: 'dv-panel-host', tabindex: '-1' });
        let host: PanelHost | null = null;
        return {
          element,
          init: (params: any) => {
            const id = params.api.id, kind = params.params?.kind || options.name;
            const state = this.states.get(id) || params.params?.state || {};
            this.states.set(id, state);
            // An unknown panel type is a placeholder that keeps its settings (never another panel type: that would replace them).
            host = new PanelHost({ id, kind, element, doc: document, ctx: this.ctx, state, factory: PANEL_KINDS[kind]?.create, label: PANEL_KINDS[kind]?.label || kind,
              setTitle: t => params.api.setTitle(t), onState: st => this.states.set(id, st),
              onEvent: () => { if (host?.panel) this.panels.set(id, host.panel); else this.panels.delete(id); } });
            this.hosts.set(id, host); host.mount();
            if (host.panel) this.panels.set(id, host.panel);
            // Hidden-panel policy (frame.ts): a background tab does no frame work; it draws the latest state when shown.
            setHidden(element, params.api.isVisible === false);
            params.api.onDidVisibilityChange?.((e: any) => setHidden(element, !e.isVisible));
          },
          dispose: () => { const id = [...this.hosts.entries()].find(([, x]) => x === host)?.[0]; if (id) { this.hosts.delete(id); this.panels.delete(id); } host?.dispose(); },
        };
      },
    });
    this.api.onDidLayoutChange(() => this.scheduleSave());
    // Pop-out windows get the content size they were opened for (popout-placement.ts fitSize); a size the user sets wins.
    const groupPanels = (g: any): string[] => (g?.panels || []).map((p: any) => p.id);
    this.api.onDidAddPopoutGroup(e => {
      // Size check, then monitor recovery (docs/WORKSPACE.md#monitors): a window not reachable on the visible screens is moved
      // (and an oversize one shrunk) onto one; the layout's intended position is kept as the placement intent.
      const panels = groupPanels(e.group), w: any = e.window;
      void this.placement.fitSize(panels, w).then(r => { if (r?.resized) this.scheduleSave(); }).then(() => this.recoverMonitor(w, panels));
      try { applyDensity(w.document, this.compact); this.stopDpr.push(watchPixelRatio(w, dpr => this.pixelRatioChanged(w, dpr))); } catch { /* window closing */ }
      try { (e.window as any)?.document?.addEventListener('keydown', (k: KeyboardEvent) => this.onKey(k)); } catch { /* window closing */ }
    });
    // A panel moved (popped out, returned, re-docked) is checked for drawing shortly after (the Oct 12 6C DOM returned blank).
    this.api.onDidMovePanel?.((e: any) => { const id = e?.panel?.id; if (id) for (const ms of MOVE_CHECKS_MS) window.setTimeout(() => this.checkHealth([id], 'after moving it'), ms); });
    this.api.onDidPopoutGroupSizeChange(e => this.placement.sizeChanged(groupPanels(e.group), e.width, e.height));
    // A reopened replay replaces its earlier group name: panels still naming it follow (replay-rebind.ts). Runs on every status
    // (1 Hz), so a layout restored or loaded before, during or after the reopen is rebound once the replay is open.
    this.ctx.stores.onStatus(s => this.rebindReplays(s?.replays));
    this.api.onDidRemovePanel(e => { this.states.delete(e.id); this.hosts.delete(e.id); this.scheduleSave(); });
    let restored = false;
    const local = this.readLocal();
    if (local) {
      try { this.applyFile(local.file); restored = true; this.placement.restore(local.file.layout); }
      catch (e) { console.warn('Saved workspace unreadable; default layout used (the saved copy is kept)', e); keepOriginal(localStorage, 'local-refused:' + Date.now(), local.raw); this.api.clear(); this.hosts.clear(); }
    }
    if (!restored) this.defaultLayout(defaultMarket);
    this.rebindReplays(this.ctx.stores.status?.replays);
    window.addEventListener('beforeunload', () => this.save());
    setInterval(() => this.save(), 15000);
    document.addEventListener('keydown', k => this.onKey(k));
    applyDensity(document, this.compact);
    this.stopDpr.push(watchPixelRatio(window, dpr => this.pixelRatioChanged(window, dpr)));
    setInterval(() => this.checkHealth(null, 'periodic check'), HEALTH_EVERY_MS);
    this.ctx.stores.onStatus(() => this.updateIdentities());
  }
  // ---- F19.08 code: monitor / DPI recovery and compact sizing (workspace-monitors.ts; docs/WORKSPACE.md#monitors, #compact) ----
  readonly monitors = { recoveries: [] as Recovery[], dpiChanges: 0, lastDpr: 0 };
  private stopDpr: (() => void)[] = [];
  compact = compactSaved(typeof localStorage !== 'undefined' ? localStorage : null);
  /** Window → Compact sizing: applied to the main window and every open pop-out, saved in this browser. */
  setCompact(on: boolean) {
    this.compact = on; applyDensity(document, on, localStorage);
    for (const g of (this.api as any)?.groups || []) { const d = g.element?.ownerDocument; if (d && d !== document) applyDensity(d, on); }
    this.relayout();
  }
  private screensIfAllowed = async () => {
    try { if ((await navigator.permissions.query({ name: 'window-management' as PermissionName })).state !== 'granted') return null; } catch { return null; }
    const d = await (window as any).getScreenDetails?.().catch(() => null);
    return d ? d.screens.map((x: any) => ({ left: x.availLeft ?? x.left, top: x.availTop ?? x.top, width: x.availWidth ?? x.width, height: x.availHeight ?? x.height })) : null;
  };
  private async recoverMonitor(win: any, panels: string[]) {
    const r = await recoverWindow(win, panels, this.screensIfAllowed);
    if (!r) return;
    this.placement.noteRecovery(panels, { left: r.to.left, top: r.to.top });
    this.monitors.recoveries.push(r); if (this.monitors.recoveries.length > 20) this.monitors.recoveries.shift();
    console.info('[workspace] pop-out moved onto a visible monitor', r);
    toast('A pop-out window was ' + (r.reason === 'oversize' ? 'larger than its monitor and was resized' : 'not reachable on a connected monitor and was moved') + '. The layout keeps its saved position.', 'info');
  }
  /** Re-lay out the workspace at its current size and tell every window to resize (canvases follow the pixel ratio). */
  relayout() {
    try { this.api.layout(this.host.clientWidth, this.host.clientHeight); } catch { /* not started */ }
    const wins = new Set<any>([window]);
    for (const g of (this.api as any)?.groups || []) { const v = g.element?.ownerDocument?.defaultView; if (v && !v.closed) wins.add(v); }
    for (const w of wins) { try { w.dispatchEvent(new w.Event('resize')); } catch { /* window closing */ } }
  }
  private pixelRatioChanged(win: any, dpr: number) {
    this.monitors.dpiChanges++; this.monitors.lastDpr = dpr;
    console.info('[workspace] device pixel ratio changed to ' + dpr + (win === window ? ' (main window)' : ' (pop-out)') + '; re-laying out');
    this.relayout();
  }
  /** The file the workspace was read from (version, migration notes) — diagnostics. */
  file: { version: number; migratedFrom?: WorkspaceFile['migratedFrom']; notes: string[] } = { version: 3, notes: [] };
  /** A named workspace read as an older version: its original, saved under "<name>.v2-original" before it is first overwritten. */
  pendingOriginal: { name: string; raw: any } | null = null;
  /** The local autosave: the v3 key; else the pre-v3 (v2) key, migrated (that key is never written, so it stays the original). */
  private readLocal(): { file: WorkspaceFile; raw: any } | null {
    for (const key of [LOCAL_KEY, LOCAL_KEY_V2]) {
      let raw: any = null;
      try { raw = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { console.warn('Saved workspace ' + key + ' is not JSON; kept as it is', e); keepOriginal(localStorage, 'local-unreadable:' + key, localStorage.getItem(key)); continue; }
      if (!raw) continue;
      const r = readWorkspace(raw, Object.keys(PANEL_KINDS));
      if (!r.ok) { console.warn('Saved workspace ' + key + ' not used: ' + r.reason); keepOriginal(localStorage, 'local-refused:' + key, raw); toast('The saved workspace was not opened: ' + r.reason + '. It is kept unchanged.', 'warn'); continue; }
      if (r.migrated) keepOriginal(localStorage, 'local', raw);
      this.file = { version: 3, migratedFrom: r.file.migratedFrom, notes: r.notes };
      if (r.notes.length) console.info('[workspace] read', key, r.notes);
      return { file: r.file, raw };
    }
    return null;
  }
  private applyFile(f: WorkspaceFile) {
    this.name = f.name || 'Default';
    for (const [id, st] of Object.entries(f.states)) this.states.set(id, st);
    this.kinds = { ...f.kinds };
    this.api.fromJSON(f.layout);
  }
  private kinds: Record<string, string> = {};
  /** Keyboard (docs/WORKSPACE.md#keyboard): Ctrl+F6 / Ctrl+Shift+F6 move to the next / previous panel; focus only, no data change. */
  onKey(k: KeyboardEvent) {
    if (!(k.ctrlKey && k.key === 'F6')) return;
    k.preventDefault?.();
    const order = this.api.groups.flatMap((g: any) => g.panels.map((p: any) => p.id));
    const next = cyclePanel(order, this.api.activePanel?.id, k.shiftKey ? -1 : 1); if (!next) return;
    const panel = this.api.getPanel(next); panel?.api.setActive();
    const el = this.hosts.get(next)?.element; try { (el as any)?.focus?.({ preventScroll: true }); } catch { /* window closing */ }
  }
  /** Panel hosts by panel id (the panel itself, its placeholder, health and identity). */
  readonly hosts = new Map<string, PanelHost>();
  private autoRebuilds = new Map<string, number[]>();
  /**
   * Find shown panels that are not drawing (panel-host.ts health) and rebuild them in place (same id, settings, link and
   * position). A stall must hold at a second look RECHECK_MS later (a long task delays every loop at once, then they run).
   * At most MAX_AUTO_REBUILDS per panel in REBUILD_WINDOW_MS; beyond that it is reported (diagnostics, console) only.
   */
  checkHealth(ids: string[] | null, why: string) {
    for (const [id, host] of this.hosts) {
      if (ids && !ids.includes(id)) continue;
      const first = host.health(); if (first.status !== 'stalled') continue;
      window.setTimeout(() => {
        if (this.hosts.get(id) !== host) return;
        const again = host.health(); if (again.status !== 'stalled' || (!again.lostCanvases && (again.lastRunAgoMs ?? 0) < (first.lastRunAgoMs ?? 0))) return;
        const now = Date.now(), recent = (this.autoRebuilds.get(id) || []).filter(t => now - t < REBUILD_WINDOW_MS);
        if (recent.length >= MAX_AUTO_REBUILDS) { console.warn('[workspace] panel still not drawing; automatic rebuilds used up', id); this.autoRebuilds.set(id, recent); return; }
        recent.push(now); this.autoRebuilds.set(id, recent);
        const what = again.lostCanvases ? again.lostCanvases + ' canvas(es) lost by the browser' : 'not drawing for ' + Math.round(again.lastRunAgoMs ?? 0) + ' ms';
        console.warn('[workspace] panel ' + what + ' (' + why + '); rebuilt in place', id);
        host.rebuild(what + ' (' + why + ')'); this.scheduleSave();
      }, RECHECK_MS);
    }
  }
  /** The accessible names' source part (F02): which instrument and source each market panel shows, and whether it is ready. */
  updateIdentities() {
    for (const host of this.hosts.values()) {
      if (!host.panel) continue;
      let id: string | null = null; try { id = host.panel.state()?.marketId ?? null; } catch { continue; }
      if (id === undefined || (id === null && !['chart', 'dom', 'tape', 'mbo', 'stats', 'gamma', 'composite', 'tool', 'sessions'].includes(host.kind))) continue;
      host.setSource(accessibleSource(id, id ? this.ctx.stores.stores.get(id) : null));
    }
  }
  /** Read-only diagnostics report (Diagnostics panel; docs/WORKSPACE.md#diagnostics). */
  diagnostics() {
    const panels = [...this.hosts.values()].map(host => {
      const h0 = host.health(), win = host.element.ownerDocument?.defaultView;
      const tool = (host.panel as any)?.toolStatus?.() ?? null;
      return { id: host.id, kind: host.kind, title: host.title, window: win && win !== window ? 'pop-out' : 'main', health: h0.status, lastRunAgoMs: h0.lastRunAgoMs, loops: h0.loops,
        lostCanvases: h0.lostCanvases, rebuilds: host.rebuilds, failures: host.failures, placeholder: host.placeholder ? host.placeholder.message : null, source: host.element.getAttribute('aria-label') || '', events: host.events.slice(-5), tool };
    });
    return { at: new Date().toISOString(), connection: this.ctx.conn.state, sources: this.ctx.stores.status?.sources || {},
      workspace: { name: this.name, file: this.file, originalsKept: originals(localStorage).map(o => ({ key: o.key, version: o.version, keptAt: o.keptAt })) },
      panels, popouts: { positions: this.placement.intents.map(i => ({ panels: i.panels, state: i.state, reason: i.reason })), sizes: this.placement.sizes.map(x => ({ panels: x.panels, width: x.width, height: x.height, state: x.state, result: x.result })) },
      rebinds: this.rebinds.slice(-10), hiddenRelease: hiddenReleaseReport(), monitors: { recoveries: this.monitors.recoveries.slice(-10), dpiChanges: this.monitors.dpiChanges, lastDpr: this.monitors.lastDpr }, compact: this.compact, studyModules: studyModulesReport() };
  }
  defaultLayout(market: string) {
    this.api.clear(); this.states.clear(); this.placement.reset(); this.file = { version: 3, notes: [] }; this.pendingOriginal = null;
    const chart = this.add('chart', { marketId: market, link: 'green', preset: 'footprint' });
    const dom = this.add('dom', { marketId: market, link: 'green' }, { referencePanel: chart, direction: 'right' }, 430);
    const tape = this.add('tape', { marketId: market, link: 'green' }, { referencePanel: dom, direction: 'below' });
    this.add('stats', { marketId: market, link: 'green' }, { referencePanel: tape, direction: 'within' });
    this.add('watchlist', { link: 'green' }, { referencePanel: tape, direction: 'within' });
    this.add('chart', { marketId: market, link: 'green', preset: 'heatmap' }, { referencePanel: chart, direction: 'below' });
    this.api.getPanel(tape)?.api.setActive(); this.api.getPanel(chart)?.api.setActive();
  }
  /** Rebinds applied so far (inspection: { utc, panel, from, to }). */
  readonly rebinds: { utc: string; panel: string; from: string; to: string }[] = [];
  /** Move panels bound to a replaced replay group to the replay that replaced it; nothing else changes. */
  rebindReplays(replays: any[] | undefined) {
    if (!this.api || !replays?.length) return;
    const plan = planRebind([...this.panels.entries()].map(([id, p]) => { let marketId: string | null = null; try { marketId = p.state()?.marketId ?? null; } catch { /* panel closing */ } return { id, marketId }; }), replays);
    const done: { utc: string; panel: string; from: string; to: string }[] = [];
    for (const r of plan) { const p = this.panels.get(r.panel); if (!p?.retarget) continue; p.retarget(r.to); done.push({ utc: new Date().toISOString(), ...r }); }
    const map = replacementMap(replays);
    for (const [g, id] of this.ctx.lastByGroup) { const to = rebindId(id, map); if (to) this.ctx.lastByGroup.set(g, to); } // a panel joining that group later gets the live id
    if (!done.length) return;
    this.rebinds.push(...done); console.info('[workspace] replay panels rebound to the reopened replay', done);
    this.scheduleSave();
  }
  private seq = 0;
  add(kind: string, state: any = {}, position?: any, width?: number) {
    const id = 'p-' + kind + '-' + Date.now().toString(36) + '-' + (this.seq++);
    this.states.set(id, state);
    this.api.addPanel({ id, component: kind, title: PANEL_KINDS[kind]?.tab || PANEL_KINDS[kind]?.label || kind, params: { kind, state }, position, initialWidth: width });
    this.scheduleSave();
    return id;
  }
  /** Open a panel next to the active one. */
  open(kind: string, state: any = {}) {
    const active = this.api.activePanel;
    const link = active ? this.panels.get(active.id)?.state()?.link : 'green';
    const market = active ? this.panels.get(active.id)?.state()?.marketId : undefined;
    return this.add(kind, { link: link || 'green', marketId: market, ...state }, active ? { referencePanel: active.id, direction: kind === 'chart' ? 'right' : 'within' } : undefined);
  }
  async popout(id?: string) {
    const panel = id ? this.api.getPanel(id) : this.api.activePanel; if (!panel) return;
    // The window is opened for the size the panel's group has here (Dockview's own box); fitSize checks it got that size.
    const box = (panel.group?.element as HTMLElement | undefined)?.getBoundingClientRect();
    if (box) this.placement.expectSize(panel.group.size === 1 ? panel.group.panels.map(p => p.id) : [panel.id], box.width, box.height);
    const ok = await this.api.addPopoutGroup(panel, { popoutUrl: '/desk-popout.html', onDidOpen: ({ window: w }: any) => { try { applyTheme(theme(), w.document); } catch { /* window closing */ } } });
    if (!ok) toast('Pop-out blocked by the browser — allow pop-ups for this desk.', 'warn');
  }
  /** Restored pop-outs: where each was meant to be, whether it got there, and keeping that intent in saved layouts (see popout-placement.ts). */
  readonly placement = new PopoutPlacement({
    windowOf: panels => { for (const id of panels) { const win = (this.hosts.get(id)?.element ?? this.panels.get(id)?.element)?.ownerDocument.defaultView; if (win && win !== window && !win.closed) return win; } return null; },
    permission: async ask => {
      if (ask && (window as any).getScreenDetails) await (window as any).getScreenDetails().catch(() => null); // asks once (needs the user's click)
      try { return (await navigator.permissions.query({ name: 'window-management' as PermissionName })).state; } catch { return 'unknown'; }
    },
    screens: async () => { const d = await (window as any).getScreenDetails?.(); return d ? d.screens.map((x: any) => ({ left: x.left, top: x.top, width: x.width, height: x.height })) : null; },
    sleep: ms => new Promise(r => window.setTimeout(r, ms)),
    schedule: (fn, ms) => window.setTimeout(fn, ms),
    cancel: handle => window.clearTimeout(handle as number),
    notify: (text, kind) => toast(text, kind),
    log: data => console.info('[workspace] pop-out placement', data),
  });
  /** Window → Allow pop-outs on all monitors: ask for the permission (this click) and place the pop-outs again. */
  placePopouts(askPermission: boolean) { return this.placement.check(askPermission); }
  /** The workspace file (version 3; workspace-file.ts). Placeholders save exactly the settings they were given. */
  serialize() {
    const states: Record<string, any> = {}, kinds: Record<string, string> = {};
    for (const [id, host] of this.hosts) { states[id] = host.state(); kinds[id] = host.kind; }
    return workspaceFile(this.name, this.placement.preserve(this.api.toJSON()), states, kinds, this.file.migratedFrom);
  }
  scheduleSave() { clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.save(), 800); }
  save() { if ((globalThis as any).__tradedeskRestoring) return; /* a restored browser state is being applied (browser-state.ts) */ try { localStorage.setItem(LOCAL_KEY, JSON.stringify(this.serialize())); } catch (e) { console.warn('Workspace save failed', e); } }
  /**
   * Open a named workspace (any version this desk reads). A file it cannot read is refused and the current workspace stays
   * (returns the reason). An older file is upgraded in memory; its original is kept (this browser) and, before the name is
   * first saved over, on the desk as "<name>.v2-original" (main.ts saveWorkspace).
   */
  load(data: any, name?: string): string | null {
    const r = readWorkspace(data, Object.keys(PANEL_KINDS));
    if (!r.ok) return r.reason;
    this.api.clear(); this.states.clear(); this.hosts.clear(); this.placement.reset();
    this.applyFile(r.file); if (name) this.name = name;
    this.file = { version: 3, migratedFrom: r.file.migratedFrom, notes: r.notes };
    this.pendingOriginal = r.migrated && name ? { name, raw: data } : null;
    if (r.migrated && name) keepOriginal(localStorage, 'named:' + name, data);
    this.placement.restore(r.file.layout);
    this.rebindReplays(this.ctx.stores.status?.replays); this.save();
    return null;
  }
}
