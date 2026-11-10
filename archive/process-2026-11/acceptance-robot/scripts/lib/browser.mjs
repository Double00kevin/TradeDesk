// Browser side of the acceptance harness: launches Chrome / Edge (or, in the container only, the pre-installed Chromium)
// with its OWN fresh profile (never Kevin's), opens the running desk with the read-only hook (?acceptance=1), and records
// every server-side thing it changes so it can be put back (instruments added to the watch list, replays opened).
// Panels are opened through the desk's own automation handle (window.tradedesk.workspace) and real input.
import { mkdir, rm } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The Chromium binary the container provides (PLAYWRIGHT_BROWSERS_PATH); never downloaded. */
export function containerChromium() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || '/opt/pw-browsers';
  if (!existsSync(base)) return null;
  for (const d of readdirSync(base).filter(n => /^chromium-\d+$/.test(n)).sort().reverse()) {
    for (const rel of ['chrome-linux/chrome', 'chrome-linux64/chrome']) { const p = join(base, d, rel); if (existsSync(p)) return p; }
  }
  return null;
}

/**
 * Launch: { channel: 'chrome' | 'msedge' } on Kevin's PC (installed browsers), or { executable } / container Chromium.
 * The profile folder is created fresh (removed first if it exists) under the run folder.
 */
export async function launch({ channel = null, executable = null, headless = false, profileDir, width = 1600, height = 1000 }) {
  const { chromium } = await import('playwright-core');
  await rm(profileDir, { recursive: true, force: true }); await mkdir(profileDir, { recursive: true });
  const opts = { headless, viewport: null, args: ['--window-size=' + width + ',' + height, '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-pings'] };
  if (channel) opts.channel = channel; else opts.executablePath = executable || containerChromium();
  if (!opts.channel && !opts.executablePath) throw Error('No browser: pass --channel chrome|msedge (Windows) or --executable');
  if (headless) opts.viewport = { width, height };
  const context = await chromium.launchPersistentContext(profileDir, opts);
  return context;
}

/** Open the desk with the hook and wait for its server link. Returns the page. */
export async function openDesk(context, url) {
  const page = context.pages()[0] || await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e.message || e))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url.replace(/\/$/, '') + '/?acceptance=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
  page.deskErrors = errors;
  return page;
}

/** A desk protocol request from the page (the same messages the desk's own panels send). */
export function request(page, op, args = {}, timeoutMs = 600_000) {
  return page.evaluate(([op, args, t]) => window.tradedesk.conn.request(op, args, t), [op, args, timeoutMs]);
}
export const hook = (page, fn, arg) => page.evaluate(([fn, arg]) => { const parts = fn.split('.'); let o = window.__tdAcceptance; for (const p of parts.slice(0, -1)) o = o[p]; return o[parts.at(-1)](...(arg === undefined ? [] : [].concat(arg))); }, [fn, arg]);

/** Wait until `pred()` (async) is truthy; returns its value. */
export async function waitFor(pred, { timeoutMs = 120_000, everyMs = 200, what = 'condition' } = {}) {
  const until = Date.now() + timeoutMs; let last;
  while (Date.now() < until) { last = await pred(); if (last) return last; await sleep(everyMs); }
  throw Error('Timed out waiting for ' + what);
}

/**
 * Restore log: what the harness changed on the desk server, undone by restore(). Records the watch list and saved
 * replays as they were before the run.
 */
export class Changes {
  constructor(page) { this.page = page; this.replays = new Set(); this.before = null; }
  async snapshot() {
    const hello = await hook(this.page, 'hello');
    const saved = await request(this.page, 'replay-saved').catch(() => ({ saved: [] }));
    this.before = { instruments: (hello?.settings?.instruments || []).map(x => x.id), savedReplays: (saved.saved || []).map(x => x.group) };
    return this.before;
  }
  openedReplay(group) { this.replays.add(group); }
  /** A replay this run leaves open on purpose (the seeks phase hands two to the reopen phase): not closed, not a problem. */
  keep(group) { this.replays.delete(group); (this.kept ||= new Set()).add(group); }
  /** Close the replays this run opened and remove instruments it added to the watch list; returns what was done. */
  async restore() {
    const done = { closedReplays: [], removedInstruments: [], problems: [] };
    // The harness's own layout (its own profile) is emptied first, so nothing it showed is watched again after a reload.
    try { await this.page.evaluate(() => { window.tradedesk.workspace.api.clear(); window.tradedesk.workspace.save(); }); } catch (e) { done.problems.push('layout clear: ' + e.message); }
    for (const group of this.replays) {
      try { const st = await hook(this.page, 'status'); const r = (st?.replays || []).find(x => x.group === group); if (r) { await request(this.page, 'replay', { id: r.ids[0], action: 'close' }); done.closedReplays.push(group); } }
      catch (e) { done.problems.push('replay ' + group + ': ' + e.message); }
    }
    try {
      // Markets the server holds now that were not on the watch list before: added by this run's panels (a watch adds them).
      const st = await hook(this.page, 'status');
      const now = (st?.markets || []).map(m => m.id).filter(id => !String(id).startsWith('replay-'));
      for (const id of now) if (!this.before.instruments.includes(id)) { await request(this.page, 'remove', { id }); done.removedInstruments.push(id); }
      // A fresh page load reads the watch list as the server now holds it (hello), without writing anything.
      await this.page.goto(this.page.url(), { waitUntil: 'domcontentloaded' });
      await this.page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
      const after = ((await hook(this.page, 'hello'))?.settings?.instruments || []).map(x => x.id);
      if (JSON.stringify(after) !== JSON.stringify(this.before.instruments)) done.problems.push('watch list differs after restore: ' + JSON.stringify(after));
      const saved = (await request(this.page, 'replay-saved')).saved.map(x => x.group);
      const extra = saved.filter(g => !this.before.savedReplays.includes(g) && !this.kept?.has(g)); if (extra.length) done.problems.push('saved replays left: ' + extra.join(', '));
      if (this.kept?.size) done.keptOpen = [...this.kept];
    } catch (e) { done.problems.push('restore check: ' + e.message); }
    return done;
  }
}

/** JS heap of one page from the browser's own metrics (CDP Performance.getMetrics). */
export async function pageHeap(context, page) {
  try {
    const cdp = await context.newCDPSession(page); await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics'); await cdp.detach().catch(() => {});
    const m = Object.fromEntries(metrics.map(x => [x.name, x.value]));
    return { used: m.JSHeapUsedSize ?? null, total: m.JSHeapTotalSize ?? null };
  } catch (e) { return { used: null, total: null, error: e.message }; }
}

/** Place a page's window (CDP Browser.setWindowBounds) so pop-outs are visible side by side, not occluded. */
export async function placeWindow(context, page, bounds) {
  try { const cdp = await context.newCDPSession(page); const { windowId } = await cdp.send('Browser.getWindowForTarget'); await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }); await cdp.send('Browser.setWindowBounds', { windowId, bounds }); await cdp.detach().catch(() => {}); return true; }
  catch { return false; }
}

/** Parse --name value / --flag arguments. */
export function args(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]; if (!a.startsWith('--')) { out._.push(a); continue; }
    const k = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[k] = argv[++i]; else out[k] = true;
  }
  return out;
}

/** runtime/acceptance/<YYYY-MM-DD>/<name>-<HHMMSS>/ (local date). */
export async function runFolder(repo, name, base = null) {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const day = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const dir = join(base || join(repo, 'runtime', 'acceptance', day), name + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()));
  await mkdir(join(dir, 'screens'), { recursive: true });
  return { dir, day };
}
