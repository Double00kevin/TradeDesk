// The DEFINITIONS / D06 acceptance workload: 12 instruments, 6 charts, 3 child windows — built in the harness's own
// browser profile through the desk's automation handle (window.tradedesk.workspace). Main window: 3 charts, 3 DOMs,
// 3 Time & Sales; each child window: one chart (popped out). Every panel is unlinked (link 'none').
import { hook, waitFor, sleep, placeWindow } from './browser.mjs';

// Chart panel states (config merged over the desk's defaults; the heatmap uses the desk's own heatmap preset).
const CHARTS = [
  { config: { spec: { kind: 'time', seconds: 60 } } },
  { config: { style: 'footprint', spec: { kind: 'time', seconds: 300 } } },
  { config: { spec: { kind: 'time', seconds: 300 }, stats: { enabled: true, rows: ['volume', 'delta', 'trades', 'cotHigh', 'cotLow'] }, panes: [{ study: 'volume', height: 0.12 }, { study: 'cvd', height: 0.14 }] } },
  { preset: 'heatmap' },
  { config: { spec: { kind: 'tick', count: 500 } } },
  { config: { spec: { kind: 'time', seconds: 60 }, profiles: [{ column: 'session', width: 90 }, { column: 'tpo', width: 160 }] } },
];

/**
 * Build the workload for 12 market ids (live ids, or a replay's ids). Returns { panels: { id, kind, marketId, child }[] }.
 * `bounds`: { main, children[] } window bounds (CDP); children are tiled to the right of the main window by default.
 */
export async function buildWorkload(context, page, ids, { childBounds = null, mainBounds = null } = {}) {
  if (ids.length < 12) throw Error('The workload needs 12 instruments; got ' + ids.length);
  await page.evaluate(() => window.tradedesk.workspace.api.clear());
  const add = (kind, state, ref) => page.evaluate(([kind, state, ref]) => window.tradedesk.workspace.add(kind, state, ref || undefined), [kind, state, ref]);
  const panels = [];
  // Row 1: charts 0–2; row 2: DOMs (ids 6–8) and Time & Sales (ids 9–11); charts 3–5 go to child windows.
  let prev = null, rowStart = null;
  for (let i = 0; i < 3; i++) { const id = await add('chart', { link: 'none', marketId: ids[i], ...CHARTS[i] }, prev ? { referencePanel: prev, direction: 'right' } : null); panels.push({ id, kind: 'chart', marketId: ids[i], child: false }); if (!prev) rowStart = id; prev = id; }
  prev = null;
  for (let i = 6; i < 12; i++) { const kind = i < 9 ? 'dom' : 'tape'; const id = await add(kind, { link: 'none', marketId: ids[i] }, prev ? { referencePanel: prev, direction: 'right' } : { referencePanel: rowStart, direction: 'below' }); panels.push({ id, kind, marketId: ids[i], child: false }); prev = id; }
  const screen = await page.evaluate(() => ({ w: screen.availWidth, h: screen.availHeight, x: screen.availLeft || 0, y: screen.availTop || 0 }));
  const main = mainBounds || { left: screen.x, top: screen.y, width: Math.round(screen.w * 0.62), height: screen.h };
  await placeWindow(context, page, main);
  for (let i = 3; i < 6; i++) {
    const id = await add('chart', { link: 'none', marketId: ids[i], ...CHARTS[i] }, { referencePanel: panels[2].id, direction: 'right' });
    panels.push({ id, kind: 'chart', marketId: ids[i], child: true });
    const before = context.pages().length;
    await page.evaluate(id => window.tradedesk.workspace.popout(id), id);
    const child = await waitFor(async () => context.pages().length > before ? context.pages().at(-1) : null, { timeoutMs: 20_000, what: 'pop-out window' });
    const b = childBounds?.[i - 3] || { left: main.left + main.width, top: screen.y + Math.round((i - 3) * screen.h / 3), width: screen.w - main.width, height: Math.round(screen.h / 3) };
    await sleep(300); await placeWindow(context, child, b);
  }
  return { panels };
}

/**
 * Wait until every listed market is in the page (ready; at `clockUs` for a replay), then until every visible panel showing
 * one of them has completed a draw of at least the store version that reached that state (after `since`, main-window
 * performance.now()). A timeout names the markets / panels still missing.
 */
export async function waitDrawn(page, ids, { clockUs = null, timeoutMs = 300_000, since = 0 } = {}) {
  const until = Date.now() + timeoutMs; let reached = null, missing = [];
  while (Date.now() < until) {
    const stores = await hook(page, 'stores');
    if (!reached) {
      missing = ids.filter(id => { const s = stores.find(x => x.id === id); return !s?.ready || (clockUs != null && s.replayAt?.clockUs !== clockUs); });
      if (!missing.length) reached = Object.fromEntries(ids.map(id => [id, stores.find(x => x.id === id).version]));
    }
    if (reached) {
      const panels = await hook(page, 'panels', [false]);
      missing = panels.filter(p => ids.includes(p.marketId) && p.visible && !(p.rendered && p.rendered.version >= reached[p.marketId] && p.rendered.at >= since)).map(p => p.kind + ' ' + p.id + ' (' + p.marketId + ')');
      if (!missing.length) return true;
    }
    await sleep(100);
  }
  throw Error('Timed out waiting for ' + (reached ? 'panels to draw: ' : 'markets: ') + missing.slice(0, 6).join(', '));
}
