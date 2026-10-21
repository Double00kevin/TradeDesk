// TradeDesk desk application (main window): menu bar, dockable workspace, status bar.

import './desk.css';
import { Connection } from './net';
import { Stores } from './store';
import { DeskContext } from './context';
import { Workspace, PANEL_KINDS } from './workspace';
import { h, menu, dialog, toast, icon } from './ui';
import { activeTheme, applyTheme } from './theme';
import { themeEditor } from './theme-editor';
import { connectionDialog } from './panels/misc-panels';
import { chime, alertSoundEnabled, claimAlertSound } from './panels/alerts-panel';
import { exchangeClock } from '../core/session.mjs';
import { sourceStatusText, sourceChipText } from '../core/source-status.mjs';

applyTheme(activeTheme());
window.addEventListener('storage', e => { if (e.key?.startsWith('tradedesk.desk.theme')) applyTheme(activeTheme()); });

const conn = new Connection();
const stores = new Stores(conn);
const ctx = new DeskContext(conn, stores);
(window as any).tradedesk = { conn, stores, ctx };

const app = document.querySelector<HTMLElement>('#desk')!;
const feed = h('div', { class: 'feed' });
const wsName = h('button', { class: 'ws-name', title: 'Workspaces' }, 'Default ▾');
const bar = h('header', { class: 'menubar' },
  h('div', { class: 'brand' }, h('span', { class: 'brand-mark' }, 'TD'), h('span', { class: 'brand-name' }, 'TRADEDESK')),
  h('button', { class: 'menu-btn', onclick: (e: MouseEvent) => newMenu(e.currentTarget as HTMLElement) }, 'New'),
  h('button', { class: 'menu-btn', onclick: (e: MouseEvent) => optionsMenu(e.currentTarget as HTMLElement) }, 'Options'),
  h('button', { class: 'menu-btn', onclick: (e: MouseEvent) => windowMenu(e.currentTarget as HTMLElement) }, 'Window'),
  h('button', { class: 'menu-btn', onclick: (e: MouseEvent) => helpMenu(e.currentTarget as HTMLElement) }, 'Help'),
  h('span', { class: 'tb-spacer' }), wsName, feed);
const dock = h('div', { class: 'dock' });
const status = h('footer', { class: 'statusbar' });
app.append(bar, dock, status);

const workspace = new Workspace(ctx, dock);
(window as any).tradedesk.workspace = workspace; // inspection/automation hook (acceptance checks build the 12/6/3 workload layout with it)
ctx.openPanel = (kind, state) => { workspace.open(kind, state); };
let started = false;

conn.on(m => {
  if (m.t === 'hello' && !started) {
    started = true;
    const rithmic = m.status?.sources?.rithmic;
    const live = rithmic && ['connected', 'connecting', 'reconnecting'].includes(rithmic.state);
    // First run: a live E-mini S&P chart when Rithmic is up, otherwise the clearly labelled simulator.
    const first = m.settings?.instruments?.[0]?.id || (live ? 'rithmic|CME:ESZ6' : 'sim|CME:ESZ6');
    workspace.start(first);
    wsName.textContent = workspace.name + ' ▾';
    if (live && !m.settings?.instruments?.length) void conn.request('resolve', { source: 'rithmic', root: 'ES', exchange: 'CME' }).then((r: any) => { if (r.symbol && r.symbol !== 'ESZ6') ctx.setLinked('green', 'rithmic|' + (r.exchange || 'CME') + ':' + r.symbol); }).catch(() => {});
  }
});
// Fired alerts: toast in the desk, a system notification when the desk is in the background, and a chime.
stores.onAlerts(event => {
  if (!event) return;
  toast('🔔 ' + event.message + (event.note ? ' — ' + event.note : ''), 'warn');
  if (alertSoundEnabled() && claimAlertSound(event.id)) chime(); // one sound per alert across desk windows
  try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('TradeDesk alert', { body: event.message + (event.note ? '\n' + event.note : ''), tag: event.rule }); } catch { /* unsupported */ }
});
conn.onState(s => { if (s !== 'open') renderFeed(); });
stores.onStatus(() => renderFeed());
conn.connect();

function renderFeed() {
  const s = stores.status?.sources || {}, r = s.rithmic || { state: 'stopped' }, sim = s.sim || { state: 'stopped' };
  const dot = (state: string) => state === 'connected' ? 'ok' : ['connecting', 'reconnecting', 'degraded'].includes(state) ? 'warn' : state === 'unavailable' || state === 'error' ? 'bad' : 'off';
  feed.replaceChildren(
    h('button', { class: 'feed-chip', title: 'Rithmic (R|Trader Pro plug-in): ' + sourceStatusText(r) + '. Click for connection settings.', onclick: () => void connectionDialog(ctx) },
      h('i', { class: 'dot ' + dot(r.state) }), 'Rithmic ', h('span', { class: 'dim' }, sourceChipText(r))),
    sim.state === 'connected' ? h('span', { class: 'feed-chip', title: 'Simulated feed is running (offline data, labelled SIMULATED)' }, h('i', { class: 'dot sim' }), 'Simulator') : '',
    s.schwab ? h('button', { class: 'feed-chip', title: 'Schwab (stocks/ETFs, options gamma): ' + s.schwab.state + (s.schwab.detail ? ' — ' + s.schwab.detail : '') + '. Click for connection settings.', onclick: () => void connectionDialog(ctx) }, h('i', { class: 'dot ' + (s.schwab.reason === 'login-needed' ? 'bad' : dot(s.schwab.state)) }), 'Schwab ', h('span', { class: 'dim' }, s.schwab.reason === 'login-needed' ? 'login needed' : s.schwab.state)) : '',
    h('span', { class: 'feed-chip', title: 'Server link' }, h('i', { class: 'dot ' + (conn.state === 'open' ? 'ok' : 'bad') }), conn.state === 'open' ? 'Desk' : 'Desk offline'));
  const rec = stores.status?.recorder;
  const markets = stores.status?.markets || [];
  const clock = exchangeClock('CME', Date.now());
  status.replaceChildren(
    h('span', {}, 'CME ' + String(clock.hour).padStart(2, '0') + ':' + String(clock.minute).padStart(2, '0') + ':' + String(clock.second).padStart(2, '0') + ' CT'),
    h('span', {}, markets.length + ' instruments'),
    rec ? h('span', { title: 'Recorder lines written this run' }, rec.enabled ? 'REC ● ' + rec.lines.toLocaleString() + ' msgs' + (rec.failures ? ' · ' + rec.failures + ' write errors' : '') : 'Recording off') : '',
    h('span', { class: 'tb-spacer' }),
    h('span', { class: 'dim' }, 'Analysis only — no order entry'));
}
setInterval(renderFeed, 1000);

function newMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Price chart', action: () => workspace.open('chart', {}) },
    { label: 'Footprint chart', action: () => workspace.open('chart', { preset: 'footprint' }) },
    { label: 'Heatmap chart (liquidity + big trades)', action: () => workspace.open('chart', { preset: 'heatmap' }) },
    { separator: true },
    ...(['dom', 'tape', 'mbo', 'stats', 'watchlist', 'scanner', 'correlation', 'signals', 'gamma', 'alerts', 'backtest', 'composite', 'journal', 'replay'] as const).map(k => ({ label: PANEL_KINDS[k].label, action: () => workspace.open(k, {}) })),
  ]);
}
function optionsMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Connection & recording…', action: () => void connectionDialog(ctx) },
    { label: 'Replay tick data', action: () => workspace.open('replay', {}) },
    { label: 'Skin / theme settings…', action: () => void themeEditor() },
    { separator: true },
    { label: 'Reset to default layout', action: () => { if (confirm('Replace the current layout with the default layout?')) workspace.defaultLayout(ctx.defaultSource() + '|CME:ESZ6'); } },
  ]);
}
function windowMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Pop out active panel', hint: 'new window', action: () => void workspace.popout() },
    workspace.placement.unresolved
      ? { label: 'Place pop-outs on their monitors (' + workspace.placement.unresolved + ' not where the layout put them)', hint: 'browser permission', action: () => void workspace.placePopouts(true) }
      : { label: 'Allow pop-outs on all monitors', hint: 'browser permission', action: () => void workspace.placePopouts(true) },
    { label: 'Save workspace', action: () => void saveWorkspace(workspace.name) },
    { label: 'Save workspace as…', action: () => { const n = prompt('Workspace name', workspace.name); if (n) void saveWorkspace(n); } },
    { label: 'Open workspace…', action: () => void openWorkspace() },
  ]);
}
function helpMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Keyboard & mouse', action: () => void dialog('Keyboard & mouse', h('div', { class: 'help', html: `
      <p><b>Charts</b>: drag to pan · wheel to zoom time · Ctrl+wheel or drag the price axis to zoom price · double-click the price axis for auto-scale · Shift+wheel scrolls · End returns to live.</p>
      <p><b>Drawings</b>: pick a tool on the left toolbar · click-drag to place · drag handles to edit · double-click to edit style · Delete removes · Ctrl+Z / Ctrl+Y undo/redo · right-click for quick actions.</p>
      <p><b>Templates bar</b>: one click toggles a study set (footprint styles, heatmap, big trades, VWAP, profiles, stats grid, CVD …); right-click opens settings.</p>
      <p><b>Linking</b>: panels with the same colored link chip follow the same instrument.</p>
      <p><b>DOM</b>: wheel scrolls · double-click or C recenters · right-click a column header to move/hide it · Reset clears the traded columns.</p>` }), [{ id: 'close', label: 'Close' }]) },
    { label: 'About TradeDesk', action: () => void dialog('About', h('div', { html: '<p>TradeDesk — local analytical trading desk. Market data: Rithmic via R|Trader Pro plug-in (live), recorded replay, and an offline simulator (labelled). Analysis only; no order entry.</p>' }), [{ id: 'close', label: 'Close' }]) },
  ]);
}
wsName.addEventListener('click', () => void openWorkspace());
async function saveWorkspace(name: string) {
  try { workspace.name = name; await conn.request('workspace-save', { name, data: workspace.serialize() }); wsName.textContent = name + ' ▾'; workspace.save(); toast('Workspace saved: ' + name); }
  catch (e) { toast('Save failed: ' + (e as Error).message, 'error'); }
}
async function openWorkspace() {
  try {
    const r: any = await conn.request('workspaces');
    const list = h('div', { class: 'ws-list' }, ...(r.names.length ? r.names : []).map((n: string) => h('button', { class: 'ws-item', onclick: async () => {
      const d: any = await conn.request('workspace-load', { name: n }); workspace.load(d.data); wsName.textContent = workspace.name + ' ▾';
      (document.querySelector('.modal-shade .icon-button') as HTMLButtonElement | null)?.click();
    } }, icon('menu'), n)));
    if (!r.names.length) list.append(h('p', { class: 'dim' }, 'No saved workspaces yet. Use Window → Save workspace as…'));
    await dialog('Workspaces', list, [{ id: 'close', label: 'Close' }]);
  } catch (e) { toast((e as Error).message, 'error'); }
}
