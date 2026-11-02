// TradeDesk desk application (main window): menu bar, dockable workspace, status bar.

import { applyHubCalendar } from './calendar-install'; // first: the exchange calendar is in the session rules before any panel runs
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
import { originals, originalName } from './workspace-file';
import { marketStateOf, stateText, stateChip, STATE_CLASS } from './market-state';
import './acceptance-hook'; // read-only final-acceptance hook: does nothing unless the page is opened with ?acceptance=1 (docs/ACCEPTANCE.md)
import { startStudyModules } from './tool-studies';
import { openToolManager } from './tools-manage';

applyTheme(activeTheme());
window.addEventListener('storage', e => { if (e.key?.startsWith('tradedesk.desk.theme')) applyTheme(activeTheme()); });

import { applyRestore, startMirror, APPLIED_KEY } from './browser-state';
import { startWindowMemoryReport } from './window-memory';
const conn = new Connection();
const stores = new Stores(conn);
stores.statusListeners.add(s => applyHubCalendar(s?.calendar)); // the hub's live market hours (Schwab, today … +1 year) for this page's session rules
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
(ctx as any).diagnostics = () => workspace.diagnostics(); // the Diagnostics panel's read-only report
let started = false;

// Desk state kept by this browser, mirrored to the hub for backups; a restored copy is applied once (browser-state.ts).
let mirror: { push: (force?: boolean) => Promise<void> } | null = null, restoring = false;
// An acceptance-harness page (?acceptance=1, its own browser profile) neither mirrors nor takes a restore: it is not Kevin's window.
const mirrorOn = !new URLSearchParams(location.search).has('acceptance');
async function takeRestore(id: string) {
  if (restoring) return; restoring = true; (globalThis as any).__tradedeskRestoring = true;
  try { if (await applyRestore(localStorage, (op, args) => conn.request(op, args), id)) { toast('Restored desk state applied; reloading…', 'info'); location.reload(); return; } }
  catch (e) { toast('The restored browser state could not be applied: ' + (e as Error).message, 'error'); }
  restoring = false; (globalThis as any).__tradedeskRestoring = false;
  if (!started && conn.hello) startDesk(conn.hello);
}
conn.on(m => {
  if (m.t === 'hello' && mirrorOn && m.browserRestore?.id && localStorage.getItem(APPLIED_KEY) !== m.browserRestore.id) { void takeRestore(m.browserRestore.id); return; }
  if (m.t === 'hello' && !started) startDesk(m);
});
window.addEventListener('pagehide', () => { if (!restoring) void mirror?.push(true); });
function startDesk(m: any) {
  {
    started = true;
    const rithmic = m.status?.sources?.rithmic;
    const live = rithmic && ['connected', 'connecting', 'reconnecting'].includes(rithmic.state);
    // First run: a live E-mini S&P chart when Rithmic is up, otherwise the clearly labelled simulator.
    const first = m.settings?.instruments?.[0]?.id || (live ? 'rithmic|CME:ESZ6' : 'sim|CME:ESZ6');
    workspace.start(first);
    startStudyModules(); // study modules installed at runtime (docs/TOOLS.md#studies), followed live
    wsName.textContent = workspace.name + ' ▾';
    if (live && !m.settings?.instruments?.length) void conn.request('resolve', { source: 'rithmic', root: 'ES', exchange: 'CME' }).then((r: any) => { if (r.symbol && r.symbol !== 'ESZ6') ctx.setLinked('green', 'rithmic|' + (r.exchange || 'CME') + ':' + r.symbol); }).catch(() => {});
    if (mirrorOn) mirror = startMirror(localStorage, (op, args) => conn.request(op, args), id => void takeRestore(id));
  }
}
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
startWindowMemoryReport(conn); // this window's JS heap to the hub once a minute (Diagnostics "Window heap", server.log; src/desk/window-memory.ts)

function renderFeed() {
  const s = stores.status?.sources || {}, r = s.rithmic || { state: 'stopped' }, sim = s.sim || { state: 'stopped' };
  const dot = (state: string) => state === 'connected' ? 'ok' : ['connecting', 'reconnecting', 'degraded'].includes(state) ? 'warn' : state === 'unavailable' || state === 'error' ? 'bad' : 'off';
  feed.replaceChildren(
    h('button', { class: 'feed-chip', title: 'Rithmic (R|Trader Pro plug-in): ' + sourceStatusText(r, 'rithmic') + '. Click for connection settings.', onclick: () => void connectionDialog(ctx) },
      h('i', { class: 'dot ' + dot(r.state) }), 'Rithmic ', h('span', { class: 'dim' }, sourceChipText(r, 'rithmic'))),
    sim.state === 'connected' ? h('span', { class: 'feed-chip', title: 'Simulated feed is running (offline data, labelled SIMULATED)' }, h('i', { class: 'dot sim' }), 'Simulator') : '',
    s.alpaca ? h('button', { class: 'feed-chip', title: 'Alpaca (stock trades, quotes and bars; feed ' + (s.alpaca.facts?.feed || '?') + '): ' + s.alpaca.state + (s.alpaca.detail ? ' — ' + s.alpaca.detail : '') + '. Click for connection settings.', onclick: () => void connectionDialog(ctx) }, h('i', { class: 'dot ' + (['keys-needed', 'keys-rejected', 'feed-not-in-plan'].includes(s.alpaca.reason) ? 'bad' : dot(s.alpaca.state)) }), 'Alpaca ', h('span', { class: 'dim' }, s.alpaca.reason === 'keys-needed' ? 'keys needed' : s.alpaca.reason === 'keys-rejected' ? 'keys rejected' : s.alpaca.reason === 'feed-not-in-plan' ? 'feed not in plan' : s.alpaca.state)) : '',
    s.schwab ? h('button', { class: 'feed-chip', title: 'Schwab (stocks/ETFs, options gamma): ' + s.schwab.state + (s.schwab.detail ? ' — ' + s.schwab.detail : '') + '. Click for connection settings.', onclick: () => void connectionDialog(ctx) }, h('i', { class: 'dot ' + (s.schwab.reason === 'login-needed' ? 'bad' : dot(s.schwab.state)) }), 'Schwab ', h('span', { class: 'dim' }, s.schwab.reason === 'login-needed' ? 'login needed' : s.schwab.state)) : '',
    h('span', { class: 'feed-chip', title: 'Server link' }, h('i', { class: 'dot ' + (conn.state === 'open' ? 'ok' : 'bad') }), conn.state === 'open' ? 'Desk' : 'Desk offline'));
  const rec = stores.status?.recorder;
  const markets = stores.status?.markets || [];
  const clock = exchangeClock('CME', Date.now());
  status.replaceChildren(
    h('span', {}, 'CME ' + String(clock.hour).padStart(2, '0') + ':' + String(clock.minute).padStart(2, '0') + ':' + String(clock.second).padStart(2, '0') + ' CT'),
    h('span', {}, markets.length + ' instruments'),
    ...marketStates(),
    rec ? h('span', { title: 'Recorder lines written this run' }, rec.enabled ? 'REC ● ' + rec.lines.toLocaleString() + ' msgs' + (rec.failures ? ' · ' + rec.failures + ' write errors' : '') : 'Recording off') : '',
    h('span', { class: 'tb-spacer' }),
    h('span', { class: 'dim' }, 'Analysis only — no order entry'));
}
setInterval(renderFeed, 1000);
/** Open / pre-open / closed / halted per watched instrument (F18.02; docs/SESSIONS.md#market-state), at most 6. */
function marketStates() {
  const out: HTMLElement[] = [];
  for (const s of stores.stores.values()) {
    if (!s.ready || out.length >= 6) continue;
    const st = marketStateOf(s); if (!st) continue;
    const chip = stateChip(s.id, (s.inst as any).symbol, st); // replay markets: "REPLAY …" (O1)
    out.push(h('span', { class: 'market-state' + (chip.replay ? ' replay' : ''), title: chip.title, 'data-state': st.state }, h('i', { class: 'dot ' + (STATE_CLASS[st.state] || 'off') }), chip.text));
  }
  return out;
}

function newMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Price chart', action: () => workspace.open('chart', {}) },
    { label: 'Footprint chart', action: () => workspace.open('chart', { preset: 'footprint' }) },
    { label: 'Heatmap chart (liquidity + big trades)', action: () => workspace.open('chart', { preset: 'heatmap' }) },
    { separator: true },
    ...(['dom', 'tape', 'mbo', 'stats', 'watchlist', 'scanner', 'correlation', 'signals', 'gamma', 'alerts', 'backtest', 'composite', 'journal', 'replay', 'sessions'] as const).map(k => ({ label: PANEL_KINDS[k].label, action: () => workspace.open(k, {}) })),
    { label: PANEL_KINDS.prep.label, action: () => workspace.open('prep', {}) },
    { label: PANEL_KINDS.review.label, action: () => workspace.open('review', {}) },
    { separator: true },
    { label: PANEL_KINDS.tool.label, action: () => workspace.open('tool', {}) },
    { label: PANEL_KINDS.diagnostics.label, action: () => workspace.open('diagnostics', {}) },
  ]);
}
function optionsMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Connection & recording…', action: () => void connectionDialog(ctx) },
    { label: 'Replay tick data', action: () => workspace.open('replay', {}) },
    { label: 'Skin / theme settings…', action: () => void themeEditor() },
    { label: 'Manage runtime tools…', hint: 'install, update, roll back', action: () => void openToolManager(document, null) },
    { separator: true },
    { label: 'Reset to default layout', action: () => { if (confirm('Replace the current layout with the default layout?')) workspace.defaultLayout(ctx.defaultSource() + '|CME:ESZ6'); } },
  ]);
}
function windowMenu(anchor: HTMLElement) {
  menu(anchor, [
    { label: 'Pop out active panel', hint: 'new window', action: () => void workspace.popout() },
    { label: 'Next panel', hint: 'Ctrl+F6', action: () => workspace.onKey({ ctrlKey: true, key: 'F6', shiftKey: false } as KeyboardEvent) },
    { label: 'Previous panel', hint: 'Ctrl+Shift+F6', action: () => workspace.onKey({ ctrlKey: true, key: 'F6', shiftKey: true } as KeyboardEvent) },
    workspace.placement.unresolved
      ? { label: 'Place pop-outs on their monitors (' + workspace.placement.unresolved + ' not where the layout put them)', hint: 'browser permission', action: () => void workspace.placePopouts(true) }
      : { label: 'Allow pop-outs on all monitors', hint: 'browser permission', action: () => void workspace.placePopouts(true) },
    { label: 'Compact sizing', checked: workspace.compact, hint: 'smaller toolbars and tabs', action: () => workspace.setCompact(!workspace.compact) },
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
      <p><b>Panels</b>: Ctrl+F6 / Ctrl+Shift+F6 move to the next / previous panel (also in pop-out windows). Moving focus never changes what a panel shows.</p>
      <p><b>DOM</b>: wheel scrolls · double-click or C recenters · right-click a column header to move/hide it · Reset clears the traded columns.</p>` }), [{ id: 'close', label: 'Close' }]) },
    { label: 'About TradeDesk', action: () => void dialog('About', h('div', { html: '<p>TradeDesk — local analytical trading desk. Market data: Rithmic via R|Trader Pro plug-in (live), recorded replay, and an offline simulator (labelled). Analysis only; no order entry.</p>' }), [{ id: 'close', label: 'Close' }]) },
  ]);
}
wsName.addEventListener('click', () => void openWorkspace());
async function saveWorkspace(name: string) {
  try {
    // A named workspace read as an older version keeps its original on the desk before its name is first saved over.
    const pending = workspace.pendingOriginal;
    if (pending && pending.name === name) {
      const keep = originalName(name), r: any = await conn.request('workspaces');
      if (!(r.names || []).includes(keep)) await conn.request('workspace-save', { name: keep, data: pending.raw });
      workspace.pendingOriginal = null;
      toast('The original (version ' + (pending.raw?.version ?? 'unversioned') + ') is kept as "' + keep + '".', 'info');
    }
    workspace.name = name; await conn.request('workspace-save', { name, data: workspace.serialize() }); wsName.textContent = name + ' ▾'; workspace.save(); toast('Workspace saved: ' + name);
  }
  catch (e) { toast('Save failed (nothing was overwritten): ' + (e as Error).message, 'error'); }
}
async function openWorkspace() {
  try {
    const r: any = await conn.request('workspaces');
    const list = h('div', { class: 'ws-list' }, ...(r.names.length ? r.names : []).map((n: string) => h('button', { class: 'ws-item', onclick: async () => {
      const d: any = await conn.request('workspace-load', { name: n }); const refused = workspace.load(d.data, n);
      if (refused) { toast('"' + n + '" was not opened: ' + refused + '. The current workspace is unchanged.', 'warn'); return; }
      wsName.textContent = workspace.name + ' ▾';
      if (workspace.file.migratedFrom) toast('"' + n + '" was saved by an earlier desk; it is upgraded when saved, and its original is kept.', 'info');
      (document.querySelector('.modal-shade .icon-button') as HTMLButtonElement | null)?.click();
    } }, icon('menu'), n)));
    if (!r.names.length) list.append(h('p', { class: 'dim' }, 'No saved workspaces yet. Use Window → Save workspace as…'));
    const kept = originals(localStorage);
    if (kept.length) list.append(h('p', { class: 'dim' }, 'Originals kept in this browser from before an upgrade (opening one does not change it):'),
      ...kept.map(o => h('button', { class: 'ws-item ws-original', onclick: () => {
        const refused = workspace.load(o.data); if (refused) { toast('Not opened: ' + refused, 'warn'); return; }
        wsName.textContent = workspace.name + ' ▾'; (document.querySelector('.modal-shade .icon-button') as HTMLButtonElement | null)?.click();
      } }, icon('menu'), o.key + ' · version ' + (o.version ?? 'unversioned') + ' · kept ' + o.keptAt.slice(0, 16).replace('T', ' '))));
    await dialog('Workspaces', list, [{ id: 'close', label: 'Close' }]);
  } catch (e) { toast((e as Error).message, 'error'); }
}
