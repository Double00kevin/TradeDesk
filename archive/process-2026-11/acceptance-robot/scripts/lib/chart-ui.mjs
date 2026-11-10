// UI driver for the chart acceptance checks (scripts/acceptance/checks/charts.mjs): drives the desk the way a user does —
// toolbar buttons, the chart menu and its submenus, settings dialogs, the keyboard bar cursor, mouse drags on the plot,
// downloads and file pickers — and READS what the desk shows (panel state, the canvases' data-* inspection attributes,
// the readout, the accessible names, the bar inspection record the hover publishes). It never computes an expected value.
import { readFile } from 'node:fs/promises';
import { hook, waitFor, sleep } from './browser.mjs';

const AXIS_W = 66; // the chart's price-axis width (docs/CHART.md layout: plot | axis | profile columns), CSS px

export class ChartUI {
  constructor(page, context) {
    this.page = page; this.context = context; this.dialogs = []; this.seenDialogs = [];
    // Native prompt / confirm / alert: answered from the queue (set by the step that expects one), else accepted.
    page.on('dialog', async d => {
      const next = this.dialogs.shift();
      this.seenDialogs.push({ type: d.type(), message: d.message() });
      try { if (next && next.dismiss) await d.dismiss(); else await d.accept(next?.value ?? (d.type() === 'prompt' ? d.defaultValue() : undefined)); } catch { /* closed */ }
    });
  }
  /** The next native dialog(s): { value } to type into a prompt, { dismiss: true } to cancel. */
  answer(...items) { this.dialogs.push(...items); }
  panel(id) { return this.page.locator('[data-panel-id="' + id + '"]'); }

  /** Add a panel through the desk's workspace handle (same as Window → New panel), beside `ref` ('right' / 'below' / 'within'). */
  async add(kind, state, ref = null, direction = 'within') {
    return this.page.evaluate(([kind, state, ref, direction]) => {
      const ws = window.tradedesk.workspace;
      const pos = ref ? { referencePanel: ref, direction } : (ws.api.panels[0] ? { referencePanel: ws.api.panels[0].id, direction: 'right' } : undefined);
      return ws.add(kind, state, pos);
    }, [kind, state, ref, direction]);
  }
  async close(id) { await this.page.evaluate(id => window.tradedesk.workspace.api.getPanel(id)?.api.close(), id); }
  async activate(id) { await this.page.evaluate(id => window.tradedesk.workspace.api.getPanel(id)?.api.setActive(), id); }

  /** Full panel state (what the workspace saves): marketId, link, config incl. studies and drawings. */
  async state(id) { return this.page.evaluate(id => { const h = window.tradedesk.workspace.hosts.get(id); return h?.panel ? JSON.parse(JSON.stringify(h.panel.state())) : null; }, id); }
  async info(id, withData = true) { return (await hook(this.page, 'panels', [withData])).find(p => p.id === id) || null; }
  async store(marketId) { return (await hook(this.page, 'stores')).find(s => s.id === marketId) || null; }

  /** Show a panel and wait for a completed draw of its store's current version. Returns the hook's panel record. */
  async show(id, { timeoutMs = 120_000, settleMs = 400 } = {}) {
    await this.activate(id);
    const st = await this.state(id), store = st?.marketId ? await this.store(st.marketId) : null;
    await waitFor(async () => { const p = await this.info(id, false); return p?.visible && p.rendered?.ready && p.rendered.version >= (store?.version ?? 0) && (p.rendered.bars ?? 1) > 0 ? p : null; }, { timeoutMs, what: 'panel ' + id + ' drawn' });
    await sleep(settleMs);
    return this.info(id);
  }
  /** Wait for the chart to draw again after a change (draw count grows), then settle. */
  async redrawn(id, before, { timeoutMs = 60_000, settleMs = 400, until = null } = {}) {
    await waitFor(async () => { const p = await this.info(id, false); return p?.rendered && p.rendered.draws > before && (!until || await until(p)) ? p : null; }, { timeoutMs, what: 'panel ' + id + ' redrawn' });
    await sleep(settleMs); return this.info(id);
  }
  async draws(id) { return (await this.info(id, false))?.rendered?.draws ?? 0; }

  /** One canvas data-* inspection attribute of the panel (parsed JSON when it is JSON). */
  async data(id, key) {
    return this.panel(id).evaluate((el, key) => { for (const n of el.querySelectorAll('*')) { const v = n.dataset?.[key]; if (v !== undefined && v !== '') { try { return JSON.parse(v); } catch { return v; } } } return null; }, key);
  }
  async readout(id) {
    return this.panel(id).evaluate(el => { const r = el.querySelector('.chart-readout'); if (!r) return null; const span = c => r.querySelector('.' + c)?.textContent ?? null;
      return { text: r.textContent, barStart: Number(r.dataset.barStart), barEnd: Number(r.dataset.barEnd), state: span('chart-state'), progress: span('chart-progress'), prevClose: span('chart-prevclose') }; });
  }

  // ---- menus -----------------------------------------------------------------------------------------------------------------
  /** Open a menu by clicking `anchor` (locator) and choose the item path (labels; a RegExp matches a label). */
  async menuPath(anchor, path) {
    await anchor.click();
    for (let i = 0; i < path.length; i++) {
      const item = await this.menuItem(path[i]);
      if (i < path.length - 1) await item.hover();
      else { try { await item.click({ timeout: 3000 }); } catch { await item.dispatchEvent('click'); } }
      await sleep(120);
    }
  }
  async menuItem(label) {
    const items = this.page.locator('.menu .menu-item');
    const n = await items.count();
    for (let i = n - 1; i >= 0; i--) { // the deepest (most recently shown) submenu first
      const it = items.nth(i), text = (await it.locator(':scope > .menu-label').textContent())?.trim() ?? '';
      if (label instanceof RegExp ? label.test(text) : text === label) { if (await it.isVisible()) return it; }
    }
    for (let i = n - 1; i >= 0; i--) { const it = items.nth(i), text = (await it.locator(':scope > .menu-label').textContent())?.trim() ?? ''; if (label instanceof RegExp ? label.test(text) : text === label) return it; }
    throw Error('menu item not found: ' + label);
  }
  async menuChecked(anchor, path) { // whether the item at the path shows its check mark (menu closed afterwards)
    await anchor.click();
    for (let i = 0; i < path.length - 1; i++) { await (await this.menuItem(path[i])).hover(); await sleep(80); }
    const it = await this.menuItem(path.at(-1)); const on = ((await it.locator(':scope > .menu-check').textContent()) || '').trim() === '✓';
    await this.page.keyboard.press('Escape'); await this.page.mouse.click(2, 2); await sleep(100); return on;
  }
  chartMenu(id) { return this.panel(id).locator('button[title="Chart menu"]'); }
  async chart(id, ...path) { await this.menuPath(this.chartMenu(id), path); }
  async spec(id, label) {
    const btn = this.panel(id).locator('button[title="Bar type"]');
    await btn.click(); await sleep(100);
    try { const it = await this.menuItem(label); await it.click(); }
    catch { await this.page.mouse.click(2, 2); this.answer({ value: label }); await btn.click(); await (await this.menuItem('Custom…')).click(); }
  }
  async style(id, label) { await this.menuPath(this.panel(id).locator('button[title="Chart style"]'), [label]); }

  // ---- modal dialogs (desk ui.ts dialog / form) ----------------------------------------------------------------------------
  modal() { return this.page.locator('.modal-shade .modal').last(); }
  /** Set form fields of the open dialog by their label text (exact or RegExp): value for inputs / selects, boolean for toggles. */
  async fill(fields, scope = null) {
    const m = scope || this.modal(); await m.waitFor({ timeout: 10_000 });
    for (const [label, value] of fields) {
      const rows = m.locator('label.form-row'); const n = await rows.count(); let done = false;
      for (let i = 0; i < n && !done; i++) {
        const row = rows.nth(i), text = ((await row.locator('.form-label').textContent()) || '').trim();
        if (!(label instanceof RegExp ? label.test(text) : text === label)) continue;
        const input = row.locator('input,select').first(), tag = await input.evaluate(e => e.tagName + ':' + (e.type || ''));
        if (tag.startsWith('SELECT')) await input.selectOption(typeof value === 'object' ? value : String(value));
        else if (tag.endsWith('checkbox')) { if ((await input.isChecked()) !== Boolean(value)) await input.click(); }
        else await input.fill(String(value));
        done = true;
      }
      if (!done) throw Error('dialog field not found: ' + label);
    }
  }
  /**
   * The chart's Studies dialog (chart menu → Studies → Edit studies and settings…): `fn(d)` edits it, then Save.
   * d.rows() = the instance fieldsets in list order; d.row(re) = the fieldset whose legend matches; d.add(type) adds an
   * instance of a study type (the dialog's own type list); d.fill(row, fields); d.name(row, text); d.flag(row, 'Hidden', on).
   */
  async studies(id, fn, { save = true } = {}) {
    await this.chart(id, 'Studies', 'Edit studies and settings…');
    const m = this.modal(); await m.waitFor({ timeout: 10_000 });
    const d = {
      m, rows: () => m.locator('fieldset.study-row'),
      row: async re => { const rows = m.locator('fieldset.study-row'), n = await rows.count(); const out = []; for (let i = 0; i < n; i++) { const t = (await rows.nth(i).locator('legend').textContent()) || ''; if (re instanceof RegExp ? re.test(t) : t.includes(re)) out.push(rows.nth(i)); } return out; },
      add: async type => { const bar = m.locator('.modal-body > div > .form-row').first(); await bar.locator('select').selectOption(type); await bar.locator('button', { hasText: 'Add' }).click(); await sleep(150); const rows = m.locator('fieldset.study-row'); return rows.nth((await rows.count()) - 1); },
      fill: (row, fields) => this.fill(fields, row),
      name: (row, text) => row.locator('input[placeholder^="Name"]').fill(text),
      flag: async (row, label, on) => { const c = row.locator('label.dim', { hasText: label }).locator('input'); if ((await c.isChecked()) !== on) await c.click(); },
      enabled: async (row, on) => { const c = row.locator('legend input[type=checkbox]'); if ((await c.isChecked()) !== on) await c.click(); },
      move: (row, dir) => row.locator('button', { hasText: dir < 0 ? '↑' : '↓' }).click(),
      remove: row => row.locator('button', { hasText: 'Remove' }).click(),
      options: async (row, label) => { const rows = row.locator('label.form-row'), n = await rows.count(); for (let i = 0; i < n; i++) { const r = rows.nth(i); if (((await r.locator('.form-label').textContent()) || '').trim() === label) return r.locator('select').evaluate(s => [...s.options].map(o => [o.value, o.textContent])); } return null; },
    };
    await fn(d);
    await this.button(save ? 'Save' : 'Cancel'); await sleep(300);
  }
  async button(label) { const m = this.modal(); await m.locator('.modal-footer button', { hasText: label }).first().click(); await sleep(200); }

  // ---- geometry, keyboard and pointer -----------------------------------------------------------------------------------------
  /** Page coordinates of bar index i and tick, from what the chart last drew (rendered view + canvas box + profile widths). */
  async geom(id) {
    const p = await this.info(id, false), st = await this.state(id);
    const box = await this.panel(id).locator('canvas.chart-canvas').boundingBox();
    const profilesW = (st.config.profiles || []).reduce((n, c) => n + c.width, 0), plotW = Math.max(60, box.width - AXIS_W - profilesW), r = p.rendered;
    return { box, plotW, r, x: i => box.x + plotW - (r.rightIndex - i) * r.spacing - r.spacing / 2, y: tick => box.y + (r.top - tick) * r.tickPx };
  }
  async focusPlot(id) { await this.panel(id).locator('canvas.chart-overlay').focus(); }
  /** Keyboard bar cursor (F02): Shift+End, then Shift+Left `back` times. Returns the inspection record and the live-region text. */
  async barCursor(id, back = 0) {
    await this.focusPlot(id); await this.page.keyboard.press('Escape'); await this.page.keyboard.press('Shift+End');
    for (let k = 0; k < back; k++) await this.page.keyboard.press('Shift+ArrowLeft');
    await sleep(250);
    return { inspection: await this.inspection(id), speech: await this.panel(id).locator('.chart-live').textContent() };
  }
  /** The bar inspection record the chart published for its own Inspector channel (what hover details / the Inspector show). */
  async inspection(id) {
    return this.page.evaluate(id => { const h = window.tradedesk.workspace.hosts.get(id), st = h?.panel?.state(); const v = st?.inspectId ? window.tradedesk.ctx.lastInspection.get('chart:' + st.inspectId) : null; return v ? JSON.parse(JSON.stringify(v)) : null; }, id);
  }
  async escape(id) { await this.focusPlot(id); await this.page.keyboard.press('Escape'); }
  /**
   * Zoom the price scale with the wheel over the price axis (docs/CHART.md#navigation; auto scale turns off), anchored at `tick`'s
   * row, until rows are at least `minPx` tall (TPO letters need ≥ 9 px; 12 px draws them at the 11 px font). At most 30 notches.
   * Returns the rendered view. The wheel over the plot would zoom time and over a TPO split column would scroll its periods.
   */
  async zoomPrice(id, tick, minPx = 12) {
    for (let k = 0; k < 30; k++) {
      const g = await this.geom(id); if (g.r.tickPx >= minPx) break;
      const y = Math.max(g.box.y + 20, Math.min(g.box.y + g.box.height - 40, g.y(tick)));
      await this.page.mouse.move(g.box.x + g.plotW + AXIS_W / 2, y); const before = await this.draws(id);
      await this.page.mouse.wheel(0, -100); await this.redrawn(id, before, { timeoutMs: 10_000, settleMs: 60 }).catch(() => null);
    }
    await sleep(250); return (await this.info(id, false)).rendered;
  }
  /** Hover the plot at bar i (and tick, default the bar's middle row): real pointer moves. */
  async hoverBar(id, i, tick = null) { const g = await this.geom(id); const y = tick == null ? g.box.y + 40 : g.y(tick); await this.page.mouse.move(g.x(i), y, { steps: 2 }); await sleep(200); return g; }

  // ---- downloads and file pickers -----------------------------------------------------------------------------------------------
  /** Run `action` and return the downloaded file's text and name. */
  async download(action) {
    const [dl] = await Promise.all([this.page.waitForEvent('download', { timeout: 30_000 }), action()]);
    const path = await dl.path(); return { name: dl.suggestedFilename(), text: await readFile(path, 'utf8') };
  }
  async upload(action, files) {
    const [chooser] = await Promise.all([this.page.waitForEvent('filechooser', { timeout: 15_000 }), action()]);
    await chooser.setFiles(files);
  }
  async toasts() { return this.page.locator('.toasts .toast').allTextContents(); }

  // ---- pixel probes and spies (charts2: the "look" steps) ----------------------------------------------------------------------
  /**
   * RGBA of the chart canvas (`canvas.chart-canvas`, what the chart drew; the crosshair overlay is a separate canvas) at page
   * coordinates `pts` [[x, y], …]. Device pixels: (page − canvas box) × the canvas's pixel ratio.
   */
  async pixels(id, pts, selector = 'canvas.chart-canvas') {
    return this.panel(id).locator(selector).first().evaluate((c, pts) => {
      const r = c.getBoundingClientRect(), kx = c.width / r.width, ky = c.height / r.height, g = c.getContext('2d');
      return pts.map(([x, y]) => { const px = Math.floor((x - r.left) * kx), py = Math.floor((y - r.top) * ky); if (px < 0 || py < 0 || px >= c.width || py >= c.height) return null; return [...g.getImageData(px, py, 1, 1).data]; });
    }, pts);
  }
  /** A horizontal run of pixels of the chart canvas at page y from page x0 to x1 (device pixels; [[r,g,b,a], …] and the device x of each). */
  async pixelRow(id, x0, x1, y, selector = 'canvas.chart-canvas') {
    return this.panel(id).locator(selector).first().evaluate((c, [x0, x1, y]) => {
      const r = c.getBoundingClientRect(), k = c.width / r.width, a = Math.max(0, Math.floor((x0 - r.left) * k)), b = Math.min(c.width - 1, Math.ceil((x1 - r.left) * k)), py = Math.floor((y - r.top) * k);
      if (b < a || py < 0 || py >= c.height) return { from: a, ratio: k, px: [] };
      const d = c.getContext('2d').getImageData(a, py, b - a + 1, 1).data, px = []; for (let i = 0; i < d.length; i += 4) px.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
      return { from: a, ratio: k, left: r.left, px };
    }, [x0, x1, y]);
  }
  /** Theme colours as the desk applies them (CSS variables on the document: --candleUp, --chartBg, …). */
  async theme(...keys) { return this.page.evaluate(keys => Object.fromEntries(keys.map(k => [k, getComputedStyle(document.documentElement).getPropertyValue('--' + k).trim()])), keys); }
  /**
   * Record the desk protocol requests the page sends (window.tradedesk.conn.request), read-only: the requests still go out
   * unchanged. Returns a reader of the requests of operation `op` made since; `stop()` puts the original back.
   */
  async spyRequests() {
    await this.page.evaluate(() => { const c = window.tradedesk.conn; if (c.__accSpy) return; const orig = c.request.bind(c); c.__accSpy = { orig, log: [] }; c.request = (op, args, ...rest) => { try { c.__accSpy.log.push({ op, args: JSON.parse(JSON.stringify(args ?? null)), at: Date.now() }); } catch { /* not cloneable */ } return orig(op, args, ...rest); }; });
    return { read: (op = null) => this.page.evaluate(op => (window.tradedesk.conn.__accSpy?.log || []).filter(x => !op || x.op === op), op), stop: () => this.page.evaluate(() => { const c = window.tradedesk.conn; if (c.__accSpy) { c.request = c.__accSpy.orig; delete c.__accSpy; } }) };
  }
}

/** Parse the chart's "Visible bars as CSV" export (docs/CHART.md#workspace-objects) into rows; prices → ticks. */
export function parseBarsCsv(text, tickSize) {
  const [head, ...lines] = text.trim().split('\n'); const cols = head.split(',');
  return lines.map(l => { const v = l.split(','), o = Object.fromEntries(cols.map((c, i) => [c, v[i]])); const tk = x => x === '' ? null : Math.round(Number(x) / tickSize); const num = x => x === '' ? null : Number(x);
    return { start: Date.parse(o.start_utc) * 1000, end: o.end_utc ? Date.parse(o.end_utc) * 1000 : null, open: tk(o.open), high: tk(o.high), low: tk(o.low), close: tk(o.close), volume: num(o.volume), buy: num(o.buy), sell: num(o.sell), noSide: num(o.no_side), trades: num(o.trades), state: o.state, source: o.source }; });
}
