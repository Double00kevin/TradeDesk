// Runtime tool panel (F19.07 / F17.04; docs/WORKSPACE.md#tools): a tool installed at runtime (runtime/tools/<id>, listed by the
// hub's /api/catalog, loaded from /tools/<id>/bundle.js — no desk rebuild, no static registry) runs in a workspace panel with:
//  - a selected data context: the panel's own instrument through its own link group or symbol button (never "whatever has
//    focus": focusing another panel never changes a tool's instrument);
//  - saved settings (validated against the tool's manifest; saved with the workspace);
//  - subscriptions the host tracks and removes when the tool stops (at most 4 updates a second);
//  - failure recovery: a tool that throws while starting or in a callback is stopped (its subscriptions removed) and shows
//    the error with "Restart tool"; a missing or rejected tool keeps its settings and says why; a changed bundle (new sha)
//    is restarted on the next catalog refresh; the catalog being unavailable is shown with a retry.
// Tool API 1 (src/contracts.ts ToolContext) is served from the desk market: getState() gives one-minute bars built from the
// market's tape (prices, not ticks; missing minutes stay missing and are listed in `gaps`), subscribeEvents() gives each
// completed minute bar once, in order. The context also carries `market` (id, instrument, source) — additive to API 1.

import { h, toast } from '../ui';
import type { DeskContext } from '../context';
import type { Panel } from './panel';
import type { MarketStore } from '../store';
import { marketBinding } from './market-panel';
import { BarBuilder } from '../bars';

export type ToolManifest = { id: string; title: string; version: string; apiVersion: number; entry: string; sha256: string; settings: { key: string; label: string; type: 'number'; default: number; min: number; max: number }[] };
export type ToolCatalog = { tools: ToolManifest[]; rejected: { id: string; reason: string }[] };
/** How the panel reaches the catalog and tool bundles (replaced by tests). */
export const toolRuntime = {
  catalog: async (): Promise<ToolCatalog> => { const r = await fetch('/api/catalog'); if (!r.ok) throw Error('catalog unavailable (HTTP ' + r.status + ')'); return r.json(); },
  load: (m: ToolManifest): Promise<any> => import(/* @vite-ignore */ '/tools/' + m.id + '/bundle.js?sha=' + m.sha256),
  /** Delay between store changes and the tool's update (≤ 4 per second). */
  throttleMs: 250,
};
export type ToolStatus = { tool: string | null; state: 'none' | 'loading' | 'running' | 'failed' | 'missing' | 'catalog-unavailable'; detail: string; subscriptions: number; sha: string | null; starts: number; failures: number };

/** Settings for a tool: the saved value where it is valid for the manifest, otherwise the default. */
export function toolSettings(m: ToolManifest, saved: Record<string, any> | undefined) {
  const out: Record<string, number> = {};
  for (const s of m.settings) { const v = Number(saved?.[s.key]); out[s.key] = Number.isInteger(v) && v >= s.min && v <= s.max ? v : s.default; }
  return out;
}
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
  const refreshBtn = h('button', { class: 'btn small outline tool-refresh', doc, title: 'Read the installed tools again', onclick: () => void refresh() }, 'Refresh tools');
  const restartBtn = h('button', { class: 'btn small outline tool-restart', doc, onclick: () => start('restart') }, 'Restart tool');
  const settingsBox = h('span', { class: 'tool-settings', doc });
  const statusEl = h('div', { class: 'dim tool-status', doc, 'aria-live': 'polite' });
  const content = h('div', { class: 'tool-content', doc });
  header.append(toolSel, settingsBox, refreshBtn, restartBtn, h('span', { class: 'tb-spacer', doc }));
  root.append(header, statusEl, content);
  let store: MarketStore | null = null, catalog: ToolCatalog | null = null, disposed = false;
  const status: ToolStatus = { tool: state.tool || null, state: 'none', detail: '', subscriptions: 0, sha: null, starts: 0, failures: 0 };
  let stopTool: (() => void) | null = null, runId = 0, boundTitle = 'Tool';
  const manifest = () => catalog?.tools.find(m => m.id === status.tool) || null;
  const retitle = () => title(boundTitle.replace(/Tool$/, manifest()?.title || 'Tool'));
  const setStatus = (s: ToolStatus['state'], detail: string) => {
    status.state = s; status.detail = detail;
    statusEl.textContent = detail; statusEl.className = (s === 'failed' || s === 'missing' || s === 'catalog-unavailable' ? 'warn' : 'dim') + ' tool-status';
    statusEl.dataset.state = s; restartBtn.disabled = !status.tool || s === 'catalog-unavailable' || s === 'missing';
  };
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; if (catalog) start('instrument changed'); }, t => { boundTitle = t; retitle(); }, 'Tool');

  function renderPicker() {
    const list = catalog?.tools || [];
    toolSel.replaceChildren(h('option', { value: '', doc }, list.length ? 'Choose a tool…' : 'No tools installed'), ...list.map(m => h('option', { value: m.id, doc }, m.title + ' ' + m.version)));
    if (status.tool && !list.some(m => m.id === status.tool)) toolSel.append(h('option', { value: status.tool, doc }, status.tool + ' (not installed)'));
    toolSel.value = status.tool || ''; retitle();
    const m = manifest(); settingsBox.replaceChildren();
    if (!m) return;
    const values = toolSettings(m, state.settings);
    for (const spec of m.settings) {
      const input = h('input', { type: 'number', class: 'tool-setting', doc, min: String(spec.min), max: String(spec.max), step: '1', value: String(values[spec.key]), 'aria-label': spec.label, 'data-key': spec.key });
      input.addEventListener('change', () => {
        const v = Number(input.value);
        if (!Number.isInteger(v) || v < spec.min || v > spec.max) { input.value = String(toolSettings(m, state.settings)[spec.key]); toast(spec.label + ': a whole number from ' + spec.min + ' to ' + spec.max, 'warn', doc); return; }
        if (toolSettings(m, state.settings)[spec.key] === v) return;
        state.settings = { ...toolSettings(m, state.settings), [spec.key]: v }; start('settings changed');
      });
      settingsBox.append(h('label', { class: 'tool-setting-label', doc }, spec.label + ' ', input));
    }
  }
  toolSel.addEventListener('change', () => { status.tool = toolSel.value || null; state.tool = status.tool; state.settings = {}; renderPicker(); start('tool chosen'); });

  function stop() { const s = stopTool; stopTool = null; runId++; s?.(); }
  /** (Re)start the chosen tool with the panel's instrument and saved settings. */
  function start(reason: string) {
    if (disposed) return;
    stop(); content.replaceChildren();
    if (!catalog) return; // refresh() starts it once the catalog is read
    if (!status.tool) { setStatus('none', 'Choose an installed tool. Tools are read from the desk\'s runtime/tools folder; installing one needs no desk rebuild.'); return; }
    const m = manifest();
    if (!m) {
      const rej = catalog.rejected.find(r => r.id === status.tool);
      setStatus('missing', 'Tool "' + status.tool + '" is ' + (rej ? 'installed but refused: ' + rej.reason : 'not installed') + '. Its saved settings are kept; install it and choose Refresh tools.');
      return;
    }
    if (!store) { setStatus('running', m.title + ': choose an instrument (symbol button or link group).'); return; }
    const id = ++runId, st = store, cleanups = new Set<() => void>(), controller = new AbortController();
    let instance: any = null, dead = false;
    const destroy = () => {
      if (dead) return; dead = true; controller.abort();
      for (const c of [...cleanups]) { try { c(); } catch { /* removing */ } } cleanups.clear(); status.subscriptions = 0;
      try { instance?.destroy?.(); } catch (e) { console.error('[tool] cleanup failed', e); }
    };
    const fail = (e: unknown) => {
      if (dead || id !== runId) return;
      destroy(); stopTool = null; status.failures++;
      content.replaceChildren(h('p', { class: 'warn tool-error', doc }, 'Tool failed: ' + ((e as Error)?.message || String(e)) + '. The desk and other panels are not affected; its settings are kept.'));
      setStatus('failed', m.title + ' stopped after an error (' + ((e as Error)?.message || String(e)) + '). Restart tool to run it again.');
    };
    stopTool = destroy; status.sha = m.sha256; status.starts++;
    setStatus('loading', 'Starting ' + m.title + ' ' + m.version + ' (' + reason + ')…');
    const minute = { builder: undefined as BarBuilder | undefined, resets: -1, epoch: 0, seq: 0 };
    const snapshot = () => {
      if (minute.resets !== st.resets) { minute.builder = undefined; minute.resets = st.resets; minute.epoch++; }
      const r = minuteBars(st, minute.builder); minute.builder = r.builder;
      const [source, key] = (st.id || '').split('|');
      return { dataset: { id: st.id, instrument: key, contract: st.inst?.symbol || key, kind: source === 'sim' ? 'synthetic' : source?.startsWith('replay-') ? 'replay' : 'live', source, intervalSeconds: 60, quality: st.ready ? 'desk market' : 'waiting for data', bars: r.bars, provenance: { desk: true } },
        bars: r.bars, timeframe: 60, cursor: r.bars.length, playing: ctx.replayOf(st.id)?.state === 'playing', gaps: r.gaps };
    };
    const track = (start: (deliver: () => void) => () => void, cb: () => void) => {
      if (dead) return () => {};
      const safe = () => { if (!dead) { try { cb(); } catch (e) { queueMicrotask(() => fail(e)); } } };
      const off = start(safe);
      status.subscriptions++;
      let removed = false; const cleanup = () => { if (removed) return; removed = true; off(); cleanups.delete(cleanup); status.subscriptions = Math.max(0, status.subscriptions - 1); };
      cleanups.add(cleanup); return cleanup;
    };
    /** Store changes, at most one delivery per throttleMs. */
    const onChanges = (deliver: () => void) => {
      let timer: any = null;
      const off = st.onChange(() => { if (timer == null) timer = setTimeout(() => { timer = null; deliver(); }, toolRuntime.throttleMs); });
      return () => { off(); if (timer != null) clearTimeout(timer); };
    };
    const context = {
      element: content, settings: toolSettings(m, state.settings), signal: controller.signal,
      market: { id: st.id, instrument: (st.id || '').split('|')[1] || st.id, source: (st.id || '').split('|')[0] },
      getState: () => snapshot(),
      // As tool API 1: the current state at once, then each change.
      subscribe: (cb: (s: any) => void) => { const off = track(onChanges, () => cb(snapshot())); if (!dead) { try { cb(snapshot()); } catch (e) { queueMicrotask(() => fail(e)); } } return off; },
      // As tool API 1: only bars completed after subscribing, in order, once (the forming bar is sent when the next one starts).
      // A reset of the market's state starts a new epoch, from its first completed bar.
      subscribeEvents: (cb: (e: any) => void) => {
        let sent = Math.max(0, snapshot().bars.length - 1), epoch = minute.epoch;
        return track(onChanges, () => {
          const s = snapshot(); if (minute.epoch !== epoch) { epoch = minute.epoch; sent = 0; }
          for (const done = s.bars.length - 1; sent < done; sent++) cb({ delivery: 'ordered', kind: 'bar', sequence: ++minute.seq, epoch, sourceTime: s.bars[sent].time, bar: s.bars[sent] });
        });
      },
    };
    toolRuntime.load(m).then(mod => {
      if (dead || id !== runId) return;
      if (typeof mod?.mount !== 'function') throw Error('the tool has no mount()');
      instance = mod.mount(context);
      if (!instance || typeof instance.destroy !== 'function') throw Error('the tool must return destroy()');
      if (dead) { try { instance.destroy(); } catch { /* stopped meanwhile */ } return; }
      setStatus('running', m.title + ' ' + m.version + ' · ' + context.market.instrument + ' · ' + status.subscriptions + ' subscription(s)');
    }).catch(fail);
  }
  async function refresh() {
    try { catalog = await toolRuntime.catalog(); }
    catch (e) { if (disposed) return; catalog = null; stop(); renderPicker(); setStatus('catalog-unavailable', 'Installed tools unavailable: ' + (e as Error).message + '. Saved settings are kept; choose Refresh tools to try again.'); return; }
    if (disposed) return;
    renderPicker();
    const m = manifest();
    // A tool not running, or whose bundle changed, starts (again); a running unchanged tool keeps running.
    if (!stopTool || !m || m.sha256 !== status.sha) start('catalog read');
  }
  void refresh();
  return {
    element: root, kind: 'tool',
    state: () => ({ ...state, tool: status.tool, settings: state.settings || {}, marketId: binding.id, link: binding.link }),
    dispose: () => { disposed = true; stop(); binding.dispose(); },
    setMarket: binding.setMarket, retarget: binding.retarget,
    toolStatus: () => ({ ...status }),
  } as Panel & { toolStatus: () => ToolStatus };
}
