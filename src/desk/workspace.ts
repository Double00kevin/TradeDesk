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
import { createScannerPanel, createCorrelationPanel } from './panels/scanner-panels';
import { createJournalPanel } from './panels/journal-panel';
import { createCompositePanel } from './panels/composite-panel';

export const PANEL_KINDS: Record<string, { label: string; create: (ctx: DeskContext, state: any, doc: Document, title: (t: string) => void) => Panel }> = {
  chart: { label: 'Chart', create: createChartPanel },
  dom: { label: 'DOM (depth of market)', create: createDomPanel },
  tape: { label: 'Time & Sales', create: createTapePanel },
  mbo: { label: 'Order book (MBO)', create: createMboPanel },
  watchlist: { label: 'Watchlist', create: createWatchlistPanel },
  stats: { label: 'Session stats', create: createStatsPanel },
  replay: { label: 'Replay', create: createReplayPanel },
  alerts: { label: 'Alerts', create: createAlertsPanel },
  signals: { label: 'Order-flow signals', create: createSignalsPanel },
  backtest: { label: 'Pattern backtest', create: createBacktestPanel },
  gamma: { label: 'Options gamma (GEX)', create: createGammaPanel },
  scanner: { label: 'Scanner', create: createScannerPanel },
  correlation: { label: 'Correlation', create: createCorrelationPanel },
  journal: { label: 'Trade journal', create: createJournalPanel },
  composite: { label: 'Composite volume profile', create: createCompositePanel },
  inspector: { label: 'Inspector (bar details of a link group)', create: createInspectorPanel },
};
const STORE_KEY = 'tradedesk.desk.workspace.v2';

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
        const element = h('div', { class: 'dv-panel-host' });
        let panel: Panel | null = null;
        return {
          element,
          init: (params: any) => {
            const id = params.api.id, kind = params.params?.kind || options.name;
            const state = this.states.get(id) || params.params?.state || {};
            this.states.set(id, state);
            const factory = PANEL_KINDS[kind] || PANEL_KINDS.chart;
            panel = factory.create(this.ctx, state, element.ownerDocument, title => params.api.setTitle(title));
            element.append(panel.element); this.panels.set(id, panel);
          },
          dispose: () => { const id = [...this.panels.entries()].find(([, p]) => p === panel)?.[0]; if (id) { this.panels.delete(id); } panel?.dispose(); },
        };
      },
    });
    this.api.onDidLayoutChange(() => this.scheduleSave());
    // Pop-out windows get the content size they were opened for (popout-placement.ts fitSize); a size the user sets wins.
    const groupPanels = (g: any): string[] => (g?.panels || []).map((p: any) => p.id);
    this.api.onDidAddPopoutGroup(e => { void this.placement.fitSize(groupPanels(e.group), e.window as any).then(r => { if (r?.resized) this.scheduleSave(); }); });
    this.api.onDidPopoutGroupSizeChange(e => this.placement.sizeChanged(groupPanels(e.group), e.width, e.height));
    // A reopened replay replaces its earlier group name: panels still naming it follow (replay-rebind.ts). Runs on every status
    // (1 Hz), so a layout restored or loaded before, during or after the reopen is rebound once the replay is open.
    this.ctx.stores.onStatus(s => this.rebindReplays(s?.replays));
    this.api.onDidRemovePanel(e => { this.states.delete(e.id); this.scheduleSave(); });
    let restored = false;
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved?.layout) { this.name = saved.name || 'Default'; for (const [id, s] of Object.entries(saved.states || {})) this.states.set(id, s); this.api.fromJSON(saved.layout); restored = true; this.placement.restore(saved.layout); }
    } catch (e) { console.warn('Saved workspace unreadable; default layout used', e); }
    if (!restored) this.defaultLayout(defaultMarket);
    this.rebindReplays(this.ctx.stores.status?.replays);
    window.addEventListener('beforeunload', () => this.save());
    setInterval(() => this.save(), 15000);
  }
  defaultLayout(market: string) {
    this.api.clear(); this.states.clear(); this.placement.reset();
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
    this.api.addPanel({ id, component: kind, title: PANEL_KINDS[kind]?.label || kind, params: { kind, state }, position, initialWidth: width });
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
    windowOf: panels => { for (const id of panels) { const win = this.panels.get(id)?.element.ownerDocument.defaultView; if (win && win !== window && !win.closed) return win; } return null; },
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
  serialize() {
    const states: Record<string, any> = {};
    for (const [id, p] of this.panels) states[id] = p.state();
    return { version: 2, name: this.name, layout: this.placement.preserve(this.api.toJSON()), states };
  }
  scheduleSave() { clearTimeout(this.saveTimer); this.saveTimer = window.setTimeout(() => this.save(), 800); }
  save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(this.serialize())); } catch (e) { console.warn('Workspace save failed', e); } }
  load(data: any) {
    this.api.clear(); this.states.clear();
    for (const [id, s] of Object.entries(data.states || {})) this.states.set(id, s);
    this.name = data.name || 'Workspace'; this.placement.reset(); this.api.fromJSON(data.layout); this.placement.restore(data.layout);
    this.rebindReplays(this.ctx.stores.status?.replays); this.save();
  }
}
