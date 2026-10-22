// Runtime tool panel (F19.07 / F17.04; docs/WORKSPACE.md#tools, docs/TOOLS.md): a tool installed at runtime (runtime/tools/<id>,
// listed by the hub's /api/catalog, loaded from /tools/<id>/bundle.js — no desk rebuild, no static registry) runs in a workspace
// panel with:
//  - a selected data context: the panel's own instrument through its own link group or symbol button (never "whatever has
//    focus": focusing another panel never changes a tool's instrument);
//  - saved settings (validated against the tool's manifest; saved with the workspace);
//  - subscriptions the host tracks and removes when the tool stops (at most 4 updates a second per channel);
//  - failure recovery: a tool that throws while starting or in a callback is stopped (its subscriptions removed) and shows
//    the error with "Restart tool"; a missing or rejected tool keeps its settings and says why; a changed bundle (new sha)
//    is restarted when the catalog changes (live pick-up, tools-live.ts); the catalog being unavailable is shown with a retry;
//  - tool API 1 (unchanged) and API 2 (declared channels, tools-api.ts), a resource budget (tools-budget.ts) and, for untrusted
//    tools or on request, an opaque-origin sandbox frame (tools-sandbox.ts).
// Tool API 1 (src/contracts.ts ToolContext) is served from the desk market: getState() gives one-minute bars built from the
// market's tape (prices, not ticks; missing minutes stay missing and are listed in `gaps`), subscribeEvents() gives each
// completed minute bar once, in order. The context also carries `market` (id, instrument, source) — additive to API 1.

import { h, toast } from '../ui';
import type { DeskContext } from '../context';
import type { Panel } from './panel';
import type { MarketStore } from '../store';
import { marketBinding } from './market-panel';
import { BarBuilder } from '../bars';
import { toolRuntime, type ToolManifest, type ToolCatalog } from '../tools-runtime';
import { openChannel, declaredChannels, HOST_APIS, type Channel } from '../tools-api';
import { ToolBudget, budgetText, type BudgetReport } from '../tools-budget';
import { SandboxBroker, createSandboxFrame, STOP_GRACE_MS, type PortLike } from '../tools-sandbox';
import { onToolsChanged } from '../tools-live';
import { openToolManager } from '../tools-manage';
import { theme } from '../theme';

export { toolRuntime };
export type { ToolManifest, ToolCatalog };
export type ToolStatus = { tool: string | null; state: 'none' | 'loading' | 'running' | 'failed' | 'missing' | 'catalog-unavailable'; detail: string; subscriptions: number; sha: string | null; starts: number; failures: number;
  api?: number; sandboxed?: boolean; channels?: string[]; budget?: BudgetReport | null };
/** The clock the budget measures with (performance.now in the desk; replaced by tests). */
export const toolClock = { now: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()) };
/** How a sandboxed tool's frame is made (replaced by tests with a MessageChannel and the real loader). */
export const toolSandbox = { create: createSandboxFrame as (doc: Document, container: HTMLElement, init: any) => { frame: any; ready: Promise<PortLike> } };

/** Settings for a tool: the saved value where it is valid for the manifest, otherwise the default. */
export function toolSettings(m: ToolManifest, saved: Record<string, any> | undefined) {
  const out: Record<string, any> = {};
  for (const s of m.settings) {
    const v = saved?.[s.key];
    if (s.type === 'boolean') out[s.key] = typeof v === 'boolean' ? v : s.default;
    else if (s.type === 'select') out[s.key] = typeof v === 'string' && (s.options || []).includes(v) ? v : s.default;
    else { const n = Number(v); out[s.key] = Number.isInteger(n) && n >= s.min! && n <= s.max! ? n : s.default; }
  }
  return out;
}
/** Whether a tool runs in the sandbox frame: installed untrusted, asked by its manifest, or chosen for this panel. */
export function runsSandboxed(m: ToolManifest, panelChoice: boolean | undefined) { return m.trust === 'untrusted' || m.sandboxed === true || m.sandbox === true || panelChoice === true; }
/**
 * A market's one-minute bars as tool API 1 bars (time: bar start, epoch seconds; prices from ticks) and its missing minutes.
 * Pure: the expected values are worked by hand in tests/desk-workspace-step10c.test.mjs.
 */
export function minuteBars(store: Pick<MarketStore, 'tape' | 'inst' | 'sessionStart'>, builder?: BarBuilder) {
  const b = builder || new BarBuilder({ kind: 'time', seconds: 60 } as any, store.sessionStart || 0, String(store.inst?.exchange || 'CME'));
  b.update(store.tape as any);
  const tick = store.inst?.tickSize || 1, dec = store.inst?.priceDecimals ?? 2, px = (t: number) => Number((t * tick).toFixed(dec));
  const bars = b.bars.filter(x => x.trades > 0).map(x => ({ time: Math.round(x.start / 1e6), open: px(x.open), high: px(x.high), low: px(x.low), close: px(x.close), volume: x.volume }));
  const gaps: { after: number; missing: number }[] = [];
  for (let i = 1; i < bars.length; i++) { const m = Math.round((bars[i].time - bars[i - 1].time) / 60) - 1; if (m > 0) gaps.push({ after: i - 1, missing: m }); }
  return { bars, gaps, builder: b };
}

export function createToolPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel tool-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const toolSel = h('select', { class: 'tool-select', doc, title: 'Installed tools (runtime/tools)' });
  const refreshBtn = h('button', { class: 'btn small outline tool-refresh', doc, title: 'Read the installed tools again (changes are also picked up by themselves)', onclick: () => void refresh() }, 'Refresh tools');
  const restartBtn = h('button', { class: 'btn small outline tool-restart', doc, onclick: () => start('restart') }, 'Restart tool');
  const manageBtn = h('button', { class: 'btn small outline tool-manage', doc, title: 'Install, update, roll back or remove tools (every version kept)', onclick: () => void openToolManager(doc, catalog) }, 'Manage…');
  const sandboxBox = h('input', { type: 'checkbox', class: 'tool-sandbox-choice', doc, 'aria-label': 'Run sandboxed' }) as HTMLInputElement;
  const sandboxLabel = h('label', { class: 'dim tool-sandbox-label', doc, title: 'Run this tool in an isolated frame (no access to the desk; only its declared data)' }, sandboxBox, ' Sandboxed');
  const settingsBox = h('span', { class: 'tool-settings', doc });
  const statusEl = h('div', { class: 'dim tool-status', doc, 'aria-live': 'polite' });
  const budgetEl = h('div', { class: 'dim tool-budget', doc });
  const content = h('div', { class: 'tool-content', doc });
  header.append(toolSel, settingsBox, sandboxLabel, refreshBtn, restartBtn, manageBtn, h('span', { class: 'tb-spacer', doc }));
  root.append(header, statusEl, budgetEl, content);
  let store: MarketStore | null = null, catalog: ToolCatalog | null = null, disposed = false;
  const status: ToolStatus = { tool: state.tool || null, state: 'none', detail: '', subscriptions: 0, sha: null, starts: 0, failures: 0 };
  let stopTool: (() => void) | null = null, runId = 0, boundTitle = 'Tool', budget: ToolBudget | null = null, runningSandboxed: boolean | null = null;
  const manifest = () => catalog?.tools.find(m => m.id === status.tool && (m.kind ?? 'panel') === 'panel') || null;
  const retitle = () => title(boundTitle.replace(/Tool$/, manifest()?.title || 'Tool'));
  const setStatus = (s: ToolStatus['state'], detail: string) => {
    status.state = s; status.detail = detail;
    statusEl.textContent = detail; statusEl.className = (s === 'failed' || s === 'missing' || s === 'catalog-unavailable' ? 'warn' : 'dim') + ' tool-status';
    statusEl.dataset.state = s; restartBtn.disabled = !status.tool || s === 'catalog-unavailable' || s === 'missing';
  };
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; if (catalog) start('instrument changed'); }, t => { boundTitle = t; retitle(); }, 'Tool');
  const showBudget = () => { budgetEl.textContent = budget ? 'Budget: ' + budgetText(budget.report()) : ''; };
  const budgetTimer = setInterval(showBudget, 1000);

  function renderPicker() {
    const list = (catalog?.tools || []).filter(m => (m.kind ?? 'panel') === 'panel');
    toolSel.replaceChildren(h('option', { value: '', doc }, list.length ? 'Choose a tool…' : 'No tools installed'), ...list.map(m => h('option', { value: m.id, doc }, m.title + ' ' + m.version + (m.trust === 'untrusted' ? ' (untrusted)' : ''))));
    if (status.tool && !list.some(m => m.id === status.tool)) toolSel.append(h('option', { value: status.tool, doc }, status.tool + ' (not installed)'));
    toolSel.value = status.tool || ''; retitle();
    const m = manifest(); settingsBox.replaceChildren();
    const forced = !!m && runsSandboxed(m, false);
    sandboxBox.checked = !!m && runsSandboxed(m, state.sandbox === true); sandboxBox.disabled = !m || forced;
    sandboxLabel.title = forced ? 'This tool always runs sandboxed (' + (m!.trust === 'untrusted' ? 'installed untrusted' : 'its manifest asks') + ')' : 'Run this tool in an isolated frame (no access to the desk; only its declared data)';
    if (!m) return;
    const values = toolSettings(m, state.settings);
    for (const spec of m.settings) {
      let input: HTMLInputElement | HTMLSelectElement;
      if (spec.type === 'boolean') { input = h('input', { type: 'checkbox', class: 'tool-setting', doc, 'aria-label': spec.label, 'data-key': spec.key }) as HTMLInputElement; (input as HTMLInputElement).checked = values[spec.key]; }
      else if (spec.type === 'select') { input = h('select', { class: 'tool-setting', doc, 'aria-label': spec.label, 'data-key': spec.key }, ...(spec.options || []).map(o => h('option', { value: o, doc }, o))) as HTMLSelectElement; input.value = values[spec.key]; }
      else input = h('input', { type: 'number', class: 'tool-setting', doc, min: String(spec.min), max: String(spec.max), step: '1', value: String(values[spec.key]), 'aria-label': spec.label, 'data-key': spec.key }) as HTMLInputElement;
      input.addEventListener('change', () => {
        let v: any;
        if (spec.type === 'boolean') v = (input as HTMLInputElement).checked;
        else if (spec.type === 'select') v = input.value;
        else {
          v = Number(input.value);
          if (!Number.isInteger(v) || v < spec.min! || v > spec.max!) { input.value = String(toolSettings(m, state.settings)[spec.key]); toast(spec.label + ': a whole number from ' + spec.min + ' to ' + spec.max, 'warn', doc); return; }
        }
        if (toolSettings(m, state.settings)[spec.key] === v) return;
        state.settings = { ...toolSettings(m, state.settings), [spec.key]: v }; start('settings changed');
      });
      settingsBox.append(h('label', { class: 'tool-setting-label', doc }, spec.label + ' ', input));
    }
  }
  toolSel.addEventListener('change', () => { status.tool = toolSel.value || null; state.tool = status.tool; state.settings = {}; delete state.sandbox; renderPicker(); start('tool chosen'); });
  sandboxBox.addEventListener('change', () => { if (sandboxBox.checked) state.sandbox = true; else delete state.sandbox; start(sandboxBox.checked ? 'sandboxed' : 'not sandboxed'); });

  function stop() { const s = stopTool; stopTool = null; runId++; s?.(); }
  /** (Re)start the chosen tool with the panel's instrument and saved settings. */
  function start(reason: string) {
    if (disposed) return;
    stop(); content.replaceChildren(); budget = null; showBudget();
    if (!catalog) return; // refresh() starts it once the catalog is read
    if (!status.tool) { setStatus('none', 'Choose an installed tool. Tools are read from the desk\'s runtime/tools folder; installing one needs no desk rebuild.'); return; }
    const m = manifest();
    if (!m) {
      const rej = catalog.rejected.find(r => r.id === status.tool);
      const study = catalog.tools.find(t => t.id === status.tool && t.kind === 'study');
      setStatus('missing', 'Tool "' + status.tool + '" is ' + (study ? 'a study module: add its studies from a chart\'s Studies dialog' : rej ? 'installed but refused: ' + rej.reason : 'not installed') + '. Its saved settings are kept; install it and choose Refresh tools.');
      return;
    }
    const api = m.apiVersion, channels = declaredChannels(m), sandboxed = runsSandboxed(m, state.sandbox === true);
    Object.assign(status, { api, sandboxed, channels });
    // Hidden-panel release (docs/WORKSPACE.md#hidden-panels): API 2 tools without `background` release their data when hidden.
    (binding as any).setHiddenExempt?.(api < 2 || m.background === true);
    if (!store) { setStatus('running', m.title + ': choose an instrument (symbol button or link group).'); return; }
    const id = ++runId, st = store, cleanups = new Set<() => void>(), controller = new AbortController();
    let instance: any = null, dead = false, broker: SandboxBroker | null = null, frame: any = null;
    const destroy = () => {
      if (dead) return; dead = true; controller.abort();
      for (const c of [...cleanups]) { try { c(); } catch { /* removing */ } } cleanups.clear(); status.subscriptions = 0;
      try { instance?.destroy?.(); } catch (e) { console.error('[tool] cleanup failed', e); }
      broker?.stop(); const f = frame; setTimeout(() => { try { f?.remove?.(); } catch { /* gone */ } }, STOP_GRACE_MS); // after its destroy() had a turn
    };
    const fail = (e: unknown) => {
      if (dead || id !== runId) return;
      destroy(); stopTool = null; status.failures++;
      const msg = (e as Error)?.message || String(e);
      content.replaceChildren(h('p', { class: 'warn tool-error', doc }, 'Tool failed: ' + msg + '. The desk and other panels are not affected; its settings are kept.'));
      setStatus('failed', m.title + ' stopped after an error (' + msg + '). Restart tool to run it again.'); showBudget();
    };
    const b = budget = new ToolBudget({ now: () => toolClock.now(), onStop: reason => queueMicrotask(() => fail(Error(reason))), cpuReported: sandboxed });
    stopTool = destroy; status.sha = m.sha256; status.starts++; runningSandboxed = sandboxed;
    setStatus('loading', 'Starting ' + m.title + ' ' + m.version + (sandboxed ? ' (sandboxed)' : '') + ' (' + reason + ')…');
    const minute = { builder: undefined as BarBuilder | undefined, resets: -1, epoch: 0, seq: 0 };
    const snapshot = () => {
      if (minute.resets !== st.resets) { minute.builder = undefined; minute.resets = st.resets; minute.epoch++; }
      const r = minuteBars(st, minute.builder); minute.builder = r.builder;
      const [source, key] = (st.id || '').split('|');
      return { dataset: { id: st.id, instrument: key, contract: st.inst?.symbol || key, kind: source === 'sim' ? 'synthetic' : source?.startsWith('replay-') ? 'replay' : 'live', source, intervalSeconds: 60, quality: st.ready ? 'desk market' : 'waiting for data', bars: r.bars, provenance: { desk: true } },
        bars: r.bars, timeframe: 60, cursor: r.bars.length, playing: ctx.replayOf(st.id)?.state === 'playing', gaps: r.gaps };
    };
    const chHost = { st, snapshot, minute, throttleMs: () => toolRuntime.throttleMs, budget: b };
    const market = { id: st.id, instrument: (st.id || '').split('|')[1] || st.id, source: (st.id || '').split('|')[0], ...(api >= 2 ? { tickSize: st.inst?.tickSize ?? null } : {}) };
    /** A channel for a tool in the page: each delivery timed by the budget; a throw stops the tool. */
    const track = (channel: Channel, cb: (payload: any) => void) => {
      if (dead) return () => {};
      const off = openChannel(chHost, channel, payload => { if (dead) return; try { b.run(() => cb(payload)); } catch (e) { queueMicrotask(() => fail(e)); } });
      status.subscriptions++;
      let removed = false; const cleanup = () => { if (removed) return; removed = true; off(); cleanups.delete(cleanup); status.subscriptions = Math.max(0, status.subscriptions - 1); };
      cleanups.add(cleanup); return cleanup;
    };
    let reports: number[] = [];
    const report = (text: string) => { const now = toolClock.now(); reports = reports.filter(t => now - t < 1000); if (reports.length >= 2) return; reports.push(now); setStatus(status.state, m.title + ': ' + String(text).slice(0, 200)); };
    const running = () => setStatus('running', m.title + ' ' + m.version + (sandboxed ? ' · sandboxed' : '') + ' · API ' + api + ' · ' + market.instrument + ' · ' + status.subscriptions + ' subscription(s)');

    if (sandboxed) {
      // Untrusted: an opaque-origin frame; only the declared channels, over one port (docs/TOOLS.md#sandbox).
      void (async () => {
        const code = await toolRuntime.code(m);
        if (dead || id !== runId) return;
        const t = theme() as any;
        const init = { api, hostApis: HOST_APIS, settings: toolSettings(m, state.settings), market, channels, code, state: channels.includes('state') || channels.includes('bars') ? snapshot() : null, theme: { bg: t?.panelBg || '', fg: t?.text || '' } };
        const made = toolSandbox.create(doc, content, init); frame = made.frame;
        const port = await made.ready;
        if (dead || id !== runId) { try { port.close?.(); } catch { /* closed */ } return; }
        broker = new SandboxBroker({ port, declared: channels, budget: b, now: () => toolClock.now(),
          open: (channel, deliver) => { const off = openChannel(chHost, channel, deliver); status.subscriptions++; return () => { off(); status.subscriptions = Math.max(0, status.subscriptions - 1); }; },
          onReady: () => { if (!dead) running(); }, onError: msg => fail(Error(msg)), onReport: text => report(text) });
        broker.startPings();
        // A frame moved to another window (pop-out / return) is reloaded by the browser: start the tool again in it.
        frame?.addEventListener?.('load', () => { if (!dead && id === runId) start('sandbox frame reloaded (panel moved)'); });
      })().catch(fail);
      return;
    }
    const base = { element: content, settings: toolSettings(m, state.settings), signal: controller.signal, market };
    const context: any = api >= 2 ? {
      ...base, api: 2, hostApis: HOST_APIS,
      ...(channels.includes('state') || channels.includes('bars') ? { getState: () => snapshot() } : {}),
      subscribe: (channel: string, cb: (payload: any) => void) => {
        if (!(channels as string[]).includes(channel)) { b.noteRefused(); throw Error('channel "' + channel + '" is not declared in the manifest'); }
        return track(channel as Channel, cb);
      },
      report, budget: () => b.report(),
    } : {
      ...base,
      getState: () => snapshot(),
      // As tool API 1: the current state at once, then each change.
      subscribe: (cb: (s: any) => void) => track('state', cb),
      // As tool API 1: only bars completed after subscribing, in order, once (the forming bar is sent when the next one starts).
      // A reset of the market's state starts a new epoch, from its first completed bar.
      subscribeEvents: (cb: (e: any) => void) => track('bars', batch => { for (const e of batch.events) cb(e); }),
    };
    toolRuntime.load(m).then(mod => {
      if (dead || id !== runId) return;
      if (typeof mod?.mount !== 'function') throw Error('the tool has no mount()');
      instance = b.run(() => mod.mount(context));
      if (!instance || typeof instance.destroy !== 'function') throw Error('the tool must return destroy()');
      if (dead) { try { instance.destroy(); } catch { /* stopped meanwhile */ } return; }
      running();
    }).catch(fail);
  }
  async function refresh() {
    try { catalog = await toolRuntime.catalog(); }
    catch (e) { if (disposed) return; catalog = null; stop(); renderPicker(); setStatus('catalog-unavailable', 'Installed tools unavailable: ' + (e as Error).message + '. Saved settings are kept; choose Refresh tools to try again.'); return; }
    if (disposed) return;
    renderPicker();
    const m = manifest();
    // A tool not running, whose bundle or trust changed, starts (again); a running unchanged tool keeps running.
    if (!stopTool || !m || m.sha256 !== status.sha || runsSandboxed(m, state.sandbox === true) !== runningSandboxed) start('catalog read');
  }
  const offLive = onToolsChanged(() => { if (!disposed) void refresh(); }); // live pick-up (docs/TOOLS.md#live)
  void refresh();
  return {
    element: root, kind: 'tool',
    state: () => ({ ...state, tool: status.tool, settings: state.settings || {}, marketId: binding.id, link: binding.link }),
    dispose: () => { disposed = true; stop(); binding.dispose(); offLive(); clearInterval(budgetTimer); },
    setMarket: binding.setMarket, retarget: binding.retarget,
    toolStatus: () => ({ ...status, budget: budget ? budget.report() : null }),
  } as Panel & { toolStatus: () => ToolStatus };
}
