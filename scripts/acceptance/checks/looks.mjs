// Final acceptance — "looks" capture (`node scripts/acceptance/run.mjs --suite looks`): the PROJECT rows whose remaining manual
// step is a look (docs/handoff/2026-10-24-acceptance-status.md group 5, and the looks of other groups that a replay can show).
// For each row the suite sets up exactly the view the step describes on run.mjs's replay at the target — the study added through
// the chart's Studies dialog with the settings the row / DEFINITIONS name, zoomed until the feature is legible (≥ 14 px per bar;
// TPO rows ≥ 12 px), the pointer where the step says hover, the DOM column per setting — and saves one clearly named screenshot
// into the run's screens/ (looks-<row>-<what>.png). It writes looks.md beside report.md: per screenshot the PROJECT row(s), what to
// look for (quoted from docs/ACCEPTANCE.md / docs/DEFINITIONS.md) and the numbers the harness re-derives from the recording files
// with its own expected-side code (lib/*.mjs, checks/studies.mjs; never desk code) so the look is checkable.
//
// Every look is reported with status LOOK — never PASS: the PM decides from the screenshot. A look whose view could not be set up
// is FAIL with the error (no screenshot). Everything opened is closed again (LOOKS-RESTORE); the High Contrast look sets the theme
// as the default (every window, so its pop-out shows it) and puts the user's theme back afterwards (LOOKS-RESTORE compares it).
//
//   node scripts/acceptance/run.mjs --suite looks [--looks F07.01,E04,dom-volume,…] (look ids or PROJECT rows) [--day 2026-10-23] [--at "…"] [--channel chrome]
//        [--looks-scan day|target]  TD Reload / TD Wall views: where the harness finds no band / wall in the page's held heat columns
//        at the target, it scans the whole recorded day of each instrument (primary first; default `day`) and seeks the replay there
//        for the screenshot (back to the target afterwards); `target` looks only at the target. Picks prefer a band / wall inside
//        regular trading hours, then the rest of the session (overnight before the RTH open, or the post-RTH segment — CME equity
//        index 15:00–16:00 CT; lib/expect tradingPhase); one from outside trading hours (the post-close
//        maintenance / settlement window, e.g. CME 16:00–17:00 CT) only when no instrument has any inside, stated in looks.md. The
//        confluence look scans the same way for a time with a band when the primary has none at the target.
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { sleep, waitFor, hook, request } from '../lib/browser.mjs';
import { ChartUI } from '../lib/chart-ui.mjs';
import { readRecords, tapeFrom } from '../lib/recording.mjs';
import { timeBars, sessionStartUs, toTick, zoneParts, valueArea, tpoProfile, tradingPhase } from '../lib/expect.mjs';
import { sameDayAt } from '../lib/expect-charts.mjs';
import { paceEvents } from '../lib/expect-charts2.mjs';
import { streamRecords, streamWarmup, signalsFrom, Books } from '../lib/flow-expect.mjs';
import { tradingDateOf, tickBars, zigzagOf, deltaPct, confluenceTd, unfinished, bestOfLevels, regimeMinutes, bookReadings, ReloadReading, WallReading } from '../lib/expect-studies.mjs';
import { heatSamples, restarts, appliedAt, reloadThresholdOf, trackerOf, stopSpotterOf, importantLevels, paceRestartAt } from './studies.mjs';
import { twoSession, closeTwo } from './charts2.mjs';
import { decodePng, encodePng, enlarge } from '../lib/png.mjs';

const TPO_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const pad = x => String(x).padStart(2, '0');
/** Exchange (Chicago) time HH:MM[:SS] of µs. */
const ct = (us, sec = false) => { if (us == null) return '—'; const p = zoneParts(us); return pad(p.h) + ':' + pad(p.mi) + (sec ? ':' + pad(p.s) : ''); };
/** DEFINITIONS#on-candle-stats number format: ≥ 1,000 in k with one decimal. */
const kfmt = v => v == null ? '—' : Math.abs(v) >= 1000 ? (Math.round(Math.abs(v) / 100) / 10).toFixed(1) + 'k' : String(Math.abs(v));

export class Looks {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.ui = new ChartUI(ctx.page, ctx.context);
    this.rows = ctx.exp[ctx.primary].tape.rows; this.tick = ctx.exp[ctx.primary].tickSize; this.pid = ctx.idOf[ctx.primary];
    this.sessionUs = sessionStartUs(ctx.atUs); this.opened = []; this.anchor = null; this.entries = [];
    this.dec = Math.max(0, (String(this.tick).split('.')[1] || '').length);
  }
  price(k) { return k == null ? '—' : (k * this.tick).toFixed(this.dec); }
  bars1() { return this.memo1 ||= tickBars(timeBars(this.rows, 60, { tickSize: this.tick }), this.tick, this.rows); }
  bars5() { return this.memo5 ||= tickBars(timeBars(this.rows, 300, { tickSize: this.tick }), this.tick, this.rows); }
  /** A tape-only chart of the primary (`seconds` per bar) in the suite's own group, drawn. `ref`/`dir`: beside another look panel. */
  async chart(config = {}, { ref = null, dir = 'within', link = 'none', marketId = this.pid } = {}) {
    const base = { spec: { kind: 'time', seconds: 60 }, profiles: [], panes: [], stats: { enabled: false, rows: [] }, studies: [], historyPrecision: 'tick', showGrid: false };
    const id = await this.ui.add('chart', { link, marketId, config: { ...base, ...config } }, ref ?? this.anchor ?? await this.base(), ref ? dir : 'within');
    this.anchor ??= id; this.opened.push(id); await this.ui.show(id); return id;
  }
  async panel(kind, state, { ref = null, dir = 'right' } = {}) {
    const id = await this.ui.add(kind, { link: 'none', marketId: this.pid, ...state }, ref ?? this.anchor ?? await this.base(), ref ? dir : 'within');
    this.anchor ??= id; this.opened.push(id); return id;
  }
  /** run.mjs's tab group (the whole window): a look's first panel is a tab there, so it has the full width; a second one splits it. */
  async base() { return this.page.evaluate(() => window.tradedesk.workspace.api.panels[0]?.id ?? null); }
  async closeAll() { for (const id of this.opened.splice(0).reverse()) await this.ui.close(id).catch(() => {}); this.anchor = null; await this.page.mouse.move(2, 2).catch(() => {}); await this.page.keyboard.press('Escape').catch(() => {}); }
  /** Add studies through the chart's Studies dialog: [[type, fields]] (fields: [[label, value]]). */
  async studies(id, list) {
    await this.ui.studies(id, async d => { for (const [type, fields] of list) { const row = await d.add(type); if (fields?.length) await d.fill(row, fields); } });
    const before = await this.ui.draws(id); await this.ui.redrawn(id, before, { timeoutMs: 15_000 }).catch(() => null); await sleep(500);
  }
  /** '+' (plot focused) until bars are ≥ px wide, then End: the newest bar at the right margin. Returns the rendered view. */
  async zoomBars(id, px = 14) {
    for (let k = 0; k < 40; k++) { const r = (await this.ui.info(id, false)).rendered; if (r.spacing >= px) break; await this.key(id, '+'); }
    await this.key(id, 'End'); await sleep(300); return (await this.ui.info(id, false)).rendered;
  }
  /** '+' / '−' until bars are about px wide (≥ 0.95 px, ≤ 1.3 px of it). */
  async setSpacing(id, px) {
    for (let k = 0; k < 40; k++) { const r = (await this.ui.info(id, false)).rendered; if (r.spacing < px * 0.95) await this.key(id, '+'); else if (r.spacing > px * 1.3) await this.key(id, '-'); else break; }
    return (await this.ui.info(id, false)).rendered;
  }
  /** End, then ← (five bars a press) until bar `i` is about `margin` bars from the right edge of the plot. */
  async panTo(id, i, margin = 3) {
    await this.key(id, 'End'); const r = (await this.ui.info(id, false)).rendered, presses = Math.max(0, Math.round((r.rightIndex - (i + margin)) / 5));
    await this.ui.focusPlot(id); for (let k = 0; k < presses; k++) await this.page.keyboard.press('ArrowLeft');
    await sleep(600); return (await this.ui.info(id, false)).rendered;
  }
  /**
   * Show prices lo … hi (ticks) in the plot, legibly: the price scale zoomed (wheel over the price axis, docs/CHART.md#navigation;
   * the tick under the pointer stays put) in or out until the plot spans about 1.4 × the range (priceFitStep: 1.25–2 × is kept),
   * anchored at the range's middle once that is in the plot, then ↑ / ↓ (a tenth of the plot each) centre it. Auto scale turns off.
   */
  async fitPrice(id, lo, hi) {
    for (let k = 0; k < 60; k++) {
      const g = await this.ui.geom(id), r = g.r, step = priceFitStep({ top: r.top, bottom: r.bottom, tickPx: r.tickPx }, lo, hi);
      if (step.done) break;
      const before = await this.ui.draws(id);
      if (step.wheel != null) { await this.page.mouse.move(g.box.x + g.plotW + 30, step.anchor == null ? g.y((r.top + r.bottom) / 2) : g.y(step.anchor)); await this.page.mouse.wheel(0, step.wheel); }
      else { await this.ui.focusPlot(id); await this.page.keyboard.press(step.key); }
      await this.ui.redrawn(id, before, { timeoutMs: 10_000, settleMs: 60 }).catch(() => null);
    }
    await this.page.mouse.move(2, 2); await sleep(300); return (await this.ui.info(id, false)).rendered;
  }
  async key(id, k) { const before = await this.ui.draws(id); await this.ui.focusPlot(id); await this.page.keyboard.press(k); await this.ui.redrawn(id, before, { timeoutMs: 10_000, settleMs: 80 }).catch(() => null); }
  /** Indices of the bars in view (newest last): those whose centre is inside the plot (barsInView); `whole`: only bars wholly inside. */
  async visible(id, { whole = false } = {}) { const g = await this.ui.geom(id); return barsInView(g.r.bars, g.x, g.r.spacing, g.box.x, g.box.x + g.plotW, { whole }); }
  /**
   * The pointer off every plot (round 7 review: crosshair price / time tags left over the axes, a time tag on the axis caption):
   * moved to the page's top-left corner (the menu bar), then until no chart of the page still draws its crosshair (overlay
   * data-crosshair-time cleared on pointer leave).
   */
  async park() {
    await this.page.mouse.move(2, 2).catch(() => {}); await sleep(250);
    await waitFor(async () => (await this.page.evaluate(() => [...document.querySelectorAll('canvas.chart-overlay')].some(c => c.dataset.crosshairTime)).catch(() => false)) ? null : true, { timeoutMs: 3_000, what: 'crosshair cleared' }).catch(() => null);
  }
  /**
   * Where a hover screenshot rests the pointer (clearSpot) on chart `id`: of `ticks` (preference order) the first whose crosshair
   * price tag covers no price-axis tag (last / bid / ask, countdown: canvas data-axis-tags), of `bars` (indices, preference order)
   * the first whose time tag stays clear of the caption and of the time-axis labels (canvas data-time-labels at their bars).
   * `barsOf`: the chart's bars (bar starts give the labels' positions). Returns clearSpot's result in page coordinates.
   */
  async spot(id, { ticks, bars = [], barsOf = null }) {
    const g = await this.ui.geom(id), at = await this.ui.data(id, 'axisTags').catch(() => null), labels = String((await this.ui.data(id, 'timeLabels').catch(() => null)) ?? '').split('|').filter(Boolean);
    const vis = await this.visible(id), labelXs = barsOf ? labels.map(t => vis.find(i => ct(barsOf[i]?.start) === t)).filter(i => i != null).map(i => g.x(i) - g.r.spacing / 2 - g.box.x) : []; // a time label sits at its bar's start (the bar's left edge)
    const tags = [...(at?.tags || []), ...(at?.countdown != null ? [at.countdown] : [])];
    const s = clearSpot({ ticks, yOf: k => (g.r.top - k) * g.r.tickPx, tags, plotH: (g.r.top - g.r.bottom) * g.r.tickPx, xs: bars.map(i => [i, g.x(i) - g.box.x]), plotW: g.plotW, labelXs });
    return { ...s, px: s.x == null ? null : g.box.x + s.x, py: s.y == null ? null : g.box.y + s.y };
  }
  /** Screenshot of one panel, or of the smallest box holding several (side-by-side looks). The pointer is parked first unless `hover` (the hover is the point). */
  async shot(ids, name, { hover = false } = {}) {
    if (!hover) await this.park();
    const path = join(this.dir, 'screens', name); ids = [].concat(ids);
    if (ids.length === 1) { await this.ui.panel(ids[0]).screenshot({ path }); return 'screens/' + name; }
    const boxes = []; for (const id of ids) boxes.push(await this.ui.panel(id).boundingBox());
    const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y)), x1 = Math.max(...boxes.map(b => b.x + b.width)), y1 = Math.max(...boxes.map(b => b.y + b.height));
    await this.page.screenshot({ path, clip: { x, y, width: x1 - x, height: y1 - y } }); return 'screens/' + name;
  }
  /** Book samples at the page's 250 ms heat columns, rebuilt from the recording (studies.mjs heatSamples), with their C7 restarts. */
  async book() {
    if (this.memoBook) return this.memoBook;
    const times = (await hook(this.page, 'heatTimes', [this.pid, 'fine'])) || [], samples = times.length ? await heatSamples(this, this.primary, times) : [];
    const { applied, atSec } = appliedAt(samples, this.rows.at(-1).t / 1000);
    return this.memoBook = { samples, rs: restarts(samples), applied, atSec };
  }
  async sweeps() {
    if (this.memoSweeps) return this.memoSweeps;
    const lines = []; await streamRecords(this.store, { source: this.source, key: this.primary, fromUs: this.fromUs, toUs: this.atUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF'] }, r => lines.push(r));
    return this.memoSweeps = signalsFrom(lines, { tickSize: this.tick, sessionStartOf: t => sessionStartUs(t), untilUs: this.atUs }).sweeps;
  }
  // ---- TD Reload / TD Wall views (F13.03 / E15, E10, F13.05): where a band / wall exists ---------------------------------------------
  /** Price text of tick k of instrument `key`. */
  px(key, k) { const tick = this.exp[key]?.tickSize ?? this.tick, dec = Math.max(0, (String(tick).split('.')[1] || '').length); return k == null ? '—' : (k * tick).toFixed(dec); }
  /** The expected tape of `key` up to clockUs (the run's tape up to the target; read from the recording beyond it). */
  async rowsOf(key, clockUs) {
    const memo = (this.rowsMemo ||= new Map()), mk = key + '@' + clockUs; if (memo.has(mk)) return memo.get(mk);
    let rows;
    if (clockUs <= this.atUs) { const all = this.exp[key].tape.rows; let lo = 0, hi = all.length; while (lo < hi) { const m = (lo + hi) >> 1; if (all[m].t <= clockUs) lo = m + 1; else hi = m; } rows = lo === all.length ? all : all.slice(0, lo); }
    else { const { records } = await readRecords(this.store, { source: this.source, key, fromUs: this.fromUs, toUs: clockUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'] }); rows = tapeFrom(records, clockUs, { source: this.source }).rows; }
    memo.set(mk, rows); return rows;
  }
  /** The expected tape of `key` up to clockUs, not memoized (whole-day scans: one instrument's rows at a time). */
  async dayRows(key, clockUs) {
    if (clockUs <= this.atUs || this.rowsMemo?.has(key + '@' + clockUs)) return this.rowsOf(key, clockUs);
    const { records } = await readRecords(this.store, { source: this.source, key, fromUs: this.fromUs, toUs: clockUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'] });
    return tapeFrom(records, clockUs, { source: this.source }).rows;
  }
  /**
   * The harness's TD Reload and TD Wall readings (expect-studies ReloadReading / WallReading, DEFINITIONS#td-reload / #td-wall) of
   * instrument `key` with the replay at clockUs: on the page's own 250 ms heat columns (hook heatTimes — the ≈ 30 min the page
   * holds, what the desk's studies read), books rebuilt from the recording (studies.mjs heatSamples), the columns applied by the
   * tape clock, C7 restarts.
   */
  async bookAt(key, clockUs) {
    const memo = (this.bookMemo ||= new Map()), mk = key + '@' + clockUs; if (memo.has(mk)) return memo.get(mk);
    const id = this.idOf[key], tick = this.exp[key]?.tickSize, times = (await hook(this.page, 'heatTimes', [id, 'fine'])) || [];
    let out;
    if (!tick || !times.length) out = { ok: false, key, why: 'no market depth (heat columns) in the page' };
    else {
      const samples = key === this.primary && clockUs === this.atUs ? (await this.book()).samples : await heatSamples({ store: this.store, source: this.source, fromUs: this.fromUs, atUs: clockUs, tick }, key, times);
      const rows = await this.rowsOf(key, clockUs);
      if (!rows.length) out = { ok: false, key, why: 'no prints before ' + ct(clockUs, true) };
      else {
        const clockMs = rows.at(-1).t / 1000, applied = samples.filter(x => x.t < clockMs), rs = restarts(applied);
        const from = applied.length ? applied[0].t * 1000 - 2e6 : Infinity; let i = rows.length; while (i > 0 && rows[i - 1].t >= from) i--;
        const tail = []; for (let j = i; j < rows.length; j++) { const r = rows[j]; tail.push({ t: r.t, tick: toTick(r.price, tick), size: r.size, side: r.side }); }
        out = { ok: true, key, clockUs, rows, tick, from: applied[0]?.t ?? null, to: applied.at(-1)?.t ?? null, samples: applied.length, restarts: rs.size, ...bookReadings(applied, rs, tail) };
      }
    }
    memo.set(mk, out); return out;
  }
  /**
   * A whole recorded day of `key` (fromUs … toUs) through the same readings on a synthetic 250 ms sampling of the rebuilt books
   * (book updates since the previous sample; restarts: > 5 s without records, a book image, a new session, no update for 5 s) —
   * only to find WHERE a band / wall exists; the screenshot's numbers are the page-column reading at the chosen clock.
   */
  async dayScan(key) {
    const memo = (this.scanMemo ||= new Map()); if (memo.has(key)) return memo.get(key);
    const tick = this.exp[key]?.tickSize; if (!tick) { memo.set(key, null); return null; }
    const books = new Books(tick), rl = new ReloadReading(), wl = new WallReading(), t0 = Date.now();
    let next = null, lastRec = null, lastUpd = 0, imgs = 0, prev = null, staleFrom = null, fired = false, ses, sesMin = null, sesNow, lastPrint = -Infinity, n = 0, nr = 0;
    const take = t => {
      const e = books.updates - lastUpd; lastUpd = books.updates; let restart = false;
      if (prev != null && (t - prev > 5000 || imgs > 0)) restart = true; imgs = 0;
      const mi = Math.floor(t / 60e3); if (mi !== sesMin) { sesMin = mi; sesNow = sessionStartUs(t * 1000); } // sessions start on whole minutes
      if (ses !== undefined && sesNow !== ses) restart = true; ses = sesNow;
      if (e === 0) { if (staleFrom == null) staleFrom = prev ?? t; if (!fired && t - staleFrom >= 5000) { fired = true; restart = true; } } else { staleFrom = null; fired = false; }
      prev = t; n++; if (restart) nr++;
      const lv = scanLevels(books, mbo); rl.sample(t, lv, restart); wl.sample(t, lv, restart);
    };
    // Market-by-order level totals kept incrementally (levelsOf would sum every resting order at every sample: far too slow for
    // a whole MBO day); rebuilt once whenever the order book becomes ready again.
    const mbo = { tot: [new Map(), new Map()], dirty: true, orders: null };
    const bump = (o, d) => { if (!o) return; const m = mbo.tot[o.side], v = (m.get(o.tick) || 0) + d * o.size; if (v > 0) m.set(o.tick, v); else m.delete(o.tick); };
    console.log('[looks] day scan of ' + key + ' (TD Reload / TD Wall readings, synthetic 250 ms sampling) …');
    await streamWarmup(this.store, { source: this.source, key, fromUs: this.fromUs }, (r, p, o) => books.warm(r, p, o)); // the books at the replay's range start (as heatSamples; LIVE_PROTOCOL#replay-book-warmup)
    await streamRecords(this.store, { source: this.source, key, fromUs: this.fromUs, toUs: this.toUs, types: ['QI', 'Q', 'GAP', 'BB', 'D', 'DE', 'T', 'TC'] }, r => {
      const us = r[0];
      if (next == null) next = Math.ceil(us / 250e3) * 250;
      if (lastRec != null && us - lastRec > 5e6) next = Math.ceil(us / 250e3) * 250; // no records for > 5 s: no samples there (the next one restarts)
      while (next * 1000 < us) { take(next); next += 250; }
      lastRec = us;
      if (r[1] === 'T' || r[1] === 'TC') {
        const cb = r[3], price = r[5], size = r[6]; if (cb === 'I' || cb === 'H' || price == null || !(size > 0)) return;
        const t = Math.max(r[4] > 0 ? r[4] : r[11], lastPrint), k = toTick(price, tick), side = r[7] === 'B' ? 1 : r[7] === 'S' ? -1 : 0; lastPrint = t;
        rl.trade(t, k, size); wl.trade(t, k, size, side); return;
      }
      if (r[1] === 'QI' || r[1] === 'GAP' || (r[1] === 'D' && r[3] === 'I' && books.mboState === 'ready')) imgs++;
      if (r[1] === 'D' && books.mboState === 'ready' && !mbo.dirty && books.orders === mbo.orders) { const prev = books.orders.get(r[7]), copy = prev && { ...prev }; books.apply(r); if (books.orders !== mbo.orders) { mbo.dirty = true; return; } bump(copy, -1); bump(books.orders.get(r[7]), 1); return; }
      books.apply(r);
      if (books.mboState === 'ready' && (mbo.dirty || books.orders !== mbo.orders)) { mbo.tot = [new Map(), new Map()]; for (const o of books.orders.values()) bump(o, 1); mbo.orders = books.orders; mbo.dirty = false; }
      else if (books.mboState !== 'ready') mbo.dirty = true;
    });
    const out = { key, reload: rl.result(), wall: wl.result(), samples: n, restarts: nr, ms: Date.now() - t0 };
    console.log('[looks] day scan of ' + key + ': ' + out.reload.bands.length + ' reload bands, ' + out.wall.walls.filter(w => w.state === 'confirmed').length + ' confirmed walls (' + n + ' samples, ' + Math.round(out.ms / 1000) + ' s)');
    memo.set(key, out); return out;
  }
  /**
   * Seek the run's replay (all its instruments) to clockUs and wait until the markets of `keys` (default: every one) are there
   * (a forward seek moves the page's clock of a market only once it has new lines; panels opened afterwards get their snapshot).
   */
  /** The market ids some panel of the page shows: the page watches only those (store.ts acquire / release); any other store is frozen at its last message. */
  // Visible panels only: a panel in a hidden tab (run.mjs's Session stats tab of each other instrument) releases its market after
  // 30 s hidden (hidden-release.ts), so its store is frozen too.
  async shownMarkets() { return new Set((await hook(this.page, 'panels', [false])).filter(p => p.visible).map(p => p.marketId).filter(Boolean)); }
  /**
   * A 1-minute chart of `key` opened so the page watches its market (a replay market with no panel is unwatched: its store
   * keeps the clock of its last message and a seek does not move it), once its snapshot is at the replay's clock. null: the
   * primary, which the run's own panels show.
   */
  async holdKey(key) {
    const mid = this.idOf[key]; if (key === this.primary || (await this.shownMarkets()).has(mid)) return null;
    const id = await this.chart({}, { marketId: mid }), at = this.clockUs ?? this.atUs;
    await waitFor(async () => { const all = await hook(this.page, 'stores'); return all.some(s => s.id === mid && s.ready && s.replayAt?.clockUs === at) ? true : null; }, { timeoutMs: 120_000, what: key + ' watched at ' + new Date(at / 1000).toISOString() });
    return id;
  }
  async seekTo(clockUs, keys = this.keys) {
    if ((this.clockUs ?? this.atUs) === clockUs) return;
    const shown = await this.shownMarkets(); keys = keys.filter(k => k === this.primary || shown.has(this.idOf[k])); // (another instrument: holdKey first)
    console.log('[looks] seek the replay to ' + new Date(clockUs / 1000).toISOString());
    const r = await request(this.page, 'replay', { id: this.idOf[this.keys[0]], action: 'seek', value: clockUs }), at = r?.clockUs ?? clockUs, ids = keys.map(k => this.idOf[k]);
    this.clockUs = at;
    await waitFor(async () => { const all = await hook(this.page, 'stores'); return ids.every(id => all.some(s => s.id === id && s.ready && s.replayAt?.clockUs === at)) ? all : null; }, { timeoutMs: 600_000, what: 'the replay markets at ' + new Date(at / 1000).toISOString() })
      .catch(async e => { const all = await hook(this.page, 'stores').catch(() => []); throw Error(e.message + ' — stores: ' + JSON.stringify(all.filter(s => ids.includes(s.id)).map(s => [s.id, s.ready, s.replayAt?.clockUs ?? null]))); });
    await sleep(1500);
  }
  /** Back to the run's target after a look that sought elsewhere (LOOKS-RESTORE checks the clock); target-time memos are rebuilt. */
  async restoreClock() {
    if ((this.clockUs ?? this.atUs) === this.atUs) return;
    await this.seekTo(this.atUs, [this.primary]); this.memoBook = null;
    // The other instruments: back at the target too when their page clocks follow (a backward seek sends snapshots); else stated.
    await waitFor(async () => { const all = await hook(this.page, 'stores'); const shown = await this.shownMarkets(); return Object.values(this.idOf).filter(id => id === this.pid || shown.has(id)).every(id => all.some(s => s.id === id && s.replayAt?.clockUs === this.atUs)) ? all : null; }, { timeoutMs: 60_000, what: 'every replay market back at the target' }).catch(e => console.log('[looks] ' + e.message)); for (const k of [...(this.bookMemo?.keys() || [])]) if (k.endsWith('@' + this.atUs)) this.bookMemo.delete(k);
  }
  /**
   * Where to look for `kind` ('reload': a TD Reload band; 'wall': a confirmed TD Wall, ended held / broken / pulled preferred;
   * 'wallActive': a confirmed wall active at the clock, so the DOM TD column can show its W; 'wallHeldBroken': a confirmed wall
   * that ended held or broken — E10's second screenshot; 'wallHeld': one that ended held — E10's third): the primary at the target, else the
   * whole day of the primary, then of each other instrument (day scans; --looks-scan target: none) — the replay is sought there.
   * Returns { key, clockUs, f (readings at that clock), item (the band / wall framed), how, log }, or { none, log }.
   */
  async findBook(kind) {
    const log = [], keys = [this.primary, ...this.keys.filter(k => k !== this.primary)], what = kind === 'reload' ? 'band' : 'wall';
    const at = await this.bookAt(this.primary, this.atUs);
    log.push(at.ok ? this.primary + ' at the target (page columns ' + ct(at.from * 1000, true) + ' – ' + ct(at.to * 1000, true) + ' CT, ' + at.samples + ' samples, ' + at.restarts + ' restarts): ' + featureCount(at) : this.primary + ': ' + at.why);
    if (at.ok) {
      const now = pickNow(kind, at, this.primary);
      if (now && now.phase !== 'closed') return { key: this.primary, clockUs: this.atUs, f: at, item: now.item, phase: now.phase, how: 'the primary at the target (' + rankText(now.phase, false) + ')', log };
      if (now) log.push(this.primary + ' at the target: only ' + what + 's outside trading hours (' + PHASE_TEXT.closed + ') — not framed; day scan');
    }
    if (String(this.a.looksScan || 'day') === 'target') { log.push('--looks-scan target: no day scan.'); return { none: true, log, f: at.ok ? at : null }; }
    // Each instrument's day, primary first: the newest band / wall inside RTH, else inside the session outside RTH (overnight or post-RTH); one from outside
    // trading hours (the post-close maintenance / settlement window, a break, the weekend: book changes after the close) only
    // when no instrument has any inside trading hours — stated.
    const outside = [];
    for (const key of keys) {
      const sc = await this.dayScan(key); if (!sc) { log.push(key + ': no tick size'); continue; }
      const x = pickScan(kind, sc, key);
      log.push(key + ' whole day ' + this.day + ' (synthetic 250 ms sampling, ' + sc.samples + ' samples, ' + sc.restarts + ' restarts): ' + featureCount(sc) + (sc.samples ? '' : ' — no market depth recorded') +
        (x ? '; newest by session preference: ' + rankText(x.phase, true) : ''));
      if (!x) continue;
      if (x.phase === 'closed') { outside.push([key, x]); log.push(key + ': no ' + what + ' inside trading hours (only ' + describe(this, key, what, x.item) + ') — next instrument'); continue; }
      return this.useScan(kind, key, x, at, log, null);
    }
    if (outside.length) {
      const [key, x] = outside[0];
      return this.useScan(kind, key, x, at, log, 'FALLBACK: no ' + what + ' inside trading hours on any instrument on ' + this.day + ' — this one is outside trading hours (' + PHASE_TEXT.closed + '), from book changes after the close');
    }
    return { none: true, log, f: at.ok ? at : null };
  }
  /** The look's view of a day-scan pick x ({ item, phase }) of `key`: at the target when it lies in the page's held columns, else the replay sought there. */
  async useScan(kind, key, x, at, log, fallback) {
    const held = await this.holdKey(key), it = x.item, what = kind === 'reload' ? 'band' : 'wall'; // its store follows the replay from here (the look draws on this chart: sel.panel)
    const tag = fallback ? '; ' + fallback : ' (' + rankText(x.phase, true) + ')';
    if (fallback) log.push(fallback);
    // The band / wall inside the page's held columns at the target: no seek.
    const times = key === this.primary ? null : (await hook(this.page, 'heatTimes', [this.idOf[key], 'fine'])) || [];
    const firstCol = key === this.primary ? at.from : times[0];
    if (kind !== 'wallActive' && firstCol != null && (it.from ?? it.conf) >= firstCol + 60e3 && (it.endAt ?? Infinity) < this.atUs / 1000) {
      const f = await this.bookAt(key, this.atUs), item = f.ok ? sameItem(kind, f, it) : null;
      if (item) { log.push(scanLocated(this, key, what, it) + ' → inside the page\'s held columns at the target: no seek'); return { key, panel: held, clockUs: this.atUs, f, item, fromScan: false, phase: framedPhase(kind, key, item, this.atUs), fallback, how: (key === this.primary ? 'the primary at the target' : key + ' at the target (no band / wall on ' + this.primary + ')') + tag, log }; }
    }
    await this.seekTo(Math.min(this.toUs, Math.round(seekClock(kind, it)) * 1000), [...new Set([this.primary, key])]);
    const C = this.clockUs;
    const f = await this.bookAt(key, C), item = f.ok ? sameItem(kind, f, it) : null;
    log.push(scanLocated(this, key, what, it) + ' → replay sought to ' + ct(C, true) + ' CT for the screenshot' + (item ? '' : '; at that clock the page-column reading does not have it (sampling differs) — the scan\'s one is framed, its counts are the scan\'s'));
    return { key, panel: held, clockUs: C, f, item: item || it, fromScan: !item, phase: framedPhase(kind, key, item || it, C), fallback, how: (key === this.primary ? 'the primary' : key) + ' with the replay at ' + ct(C, true) + ' CT (day scan; back to the target afterwards)' + tag, log };
  }
  /** Show the framed band / wall: its last bar 15 bars from the right edge (its label fits), its price ± 10 ticks in view. */
  async frame(id, sel) {
    if (!sel?.item || !sel.f?.rows) return;
    const bars = timeBars(sel.f.rows, 60, { tickSize: sel.f.tick }), endMs = sel.item.endAt ?? Math.floor(sel.clockUs / 1000), t = endMs * 1000;
    let i = bars.length - 1; while (i > 0 && bars[i].start > t) i--;
    await this.panTo(id, i, 15); await this.fitPrice(id, sel.item.tick - 10, sel.item.tick + 10); // room right of the end for the label
  }
  /** Scroll a DOM (↑ / ↓ three rows, PageUp / PageDown a page; follow turns off) until `tick` is within 2 rows of its middle. */
  async domCentre(dom, tick) {
    await this.ui.panel(dom).locator('canvas.dom-canvas').focus().catch(() => {});
    for (let k = 0; k < 300; k++) {
      const d = await this.ui.data(dom, 'dom'); if (!d?.rows) break;
      const diff = tick - (d.top - Math.floor(d.rows / 2)); if (Math.abs(diff) <= 2) break;
      await this.page.keyboard.press(Math.abs(diff) > d.rows ? (diff > 0 ? 'PageUp' : 'PageDown') : diff > 0 ? 'ArrowUp' : 'ArrowDown'); await sleep(120);
    }
    await sleep(300); return this.ui.data(dom, 'dom');
  }
}

/**
 * Bars in view of a chart with n bars, bar i's centre at xOf(i), `spacing` px per bar, the plot from `left` to `right` (px):
 * the bars whose centre is inside the plot (a partly visible first or last bar counts when its centre is in; round 7 review:
 * candle-stats left out 11:44, E08 11:34) — `whole`: only the bars wholly inside. Indices, oldest first.
 */
export function barsInView(n, xOf, spacing, left, right, { whole = false } = {}) {
  const out = [], h = whole ? spacing / 2 : 0;
  for (let i = n - 1; i >= 0; i--) { const x = xOf(i); if (x + h > right) continue; if (x - h < left) break; out.unshift(i); }
  return out;
}
/**
 * A pointer spot for a hover screenshot whose crosshair tags cover no axis tag (round 7 review: price / time tags over the
 * last-price tag and axis labels). ticks: candidate prices (preference order), yOf(tick) → canvas y; tags: price-axis tag
 * centres (canvas y; each 16 px tall, as the crosshair's price tag); plotH: the plot's height; xs: candidate [bar, canvas x]
 * (preference order); plotW: the plot's width (the caption starts right of it); labelXs: centres of the time-axis labels.
 * The tick: the first whose y is inside the plot (8 px margin) and ≥ gap px from every tag (24: a tag's height and a clear 8 px), else the one farthest from the
 * tags. The bar: the first whose time tag (timeW px wide) stays left of the caption and overlaps no label (labelW px wide),
 * else the one overlapping fewest. Returns { tick, y, clearY, bar, x, clearX }.
 */
export function clearSpot({ ticks = [], yOf, tags = [], plotH = Infinity, xs = [], plotW = Infinity, labelXs = [], gap = 24, timeW = 64, labelW = 36 }) {
  let tick = null, y = null, clearY = false, best = -1;
  for (const k of ticks) {
    const yy = yOf(k); if (!(yy >= 8 && yy <= plotH - 8)) continue;
    let d = Infinity; for (const t of tags) d = Math.min(d, Math.abs(t - yy));
    if (d >= gap) { tick = k; y = yy; clearY = true; break; }
    if (d > best) { best = d; tick = k; y = yy; }
  }
  let bar = null, x = null, clearX = false, fewest = Infinity;
  for (const [i, xx] of xs) {
    if (!(xx - timeW / 2 >= 0 && xx + timeW / 2 <= plotW)) continue;
    const hits = labelXs.filter(l => Math.abs(l - xx) < (timeW + labelW) / 2).length;
    if (!hits) { bar = i; x = xx; clearX = true; break; }
    if (hits < fewest) { fewest = hits; bar = i; x = xx; }
  }
  return { tick, y, clearY, bar, x, clearX };
}
/** Candidate values around `centre` (centre, +1, −1, +2, …) within lo … hi: a preference order for clearSpot. */
export function around(centre, lo, hi) { const out = []; for (let d = 0; centre - d >= lo || centre + d <= hi; d++) { if (centre + d <= hi && centre + d >= lo) out.push(centre + d); if (d && centre - d >= lo && centre - d <= hi) out.push(centre - d); } return out; }
/**
 * One step of Looks.fitPrice for a view { top, bottom (ticks at the plot's edges), tickPx } and the range lo … hi (ticks):
 * { done } when the range (± 1 tick) is inside and the plot spans 1.25–2 × it; else a price-axis wheel { wheel (deltaY; the desk
 * scales tickPx by exp(−deltaY / 400)), anchor (tick under the pointer, null = the plot's middle) } towards 1.4 × — anchored at the
 * range's middle when that is in the plot, else zooming out from the middle until it is — or a pan { key: 'ArrowUp' / 'ArrowDown' }
 * when only the position is off.
 */
export function priceFitStep(view, lo, hi) {
  const need = hi - lo + 2, span = view.top - view.bottom, mid = (lo + hi) / 2, inside = view.top >= hi + 1 && view.bottom <= lo - 1;
  const midIn = mid < view.top && mid > view.bottom, ratio = span / need;
  if (inside && ratio >= 1.25 && ratio <= 2) return { done: true };
  if (!midIn) return { wheel: 400 * Math.log(Math.max(1.5, Math.min(8, Math.abs(mid - (view.top + view.bottom) / 2) / (span / 2) + 1))), anchor: null }; // out from the middle
  if (ratio < 1.25 || ratio > 2) { const want = span / (1.4 * need); return { wheel: Math.max(-1200, Math.min(1200, -400 * Math.log(want))), anchor: mid }; } // tickPx × want (exp(−deltaY / 400) = want)
  return { key: mid > (view.top + view.bottom) / 2 ? 'ArrowUp' : 'ArrowDown' };
}
/** levelsOf (expect-studies) from MBP sizes and incrementally kept MBO level totals: MBP inside its range, MBO beyond it (± 100 ticks of the best prices) when ready. */
function scanLevels(books, mbo) {
  const m = new Map(); let lo = null, hi = null;
  for (const [k, q] of books.bids) if (q > 0) { m.set(k, [q, books.asks.get(k) || 0]); if (lo == null || k < lo) lo = k; }
  for (const [k, q] of books.asks) if (q > 0) { m.set(k, [m.get(k)?.[0] || 0, q]); if (hi == null || k > hi) hi = k; }
  if (books.mboState === 'ready' && !mbo.dirty) {
    const bb = books.bestBid(), ba = books.bestAsk(), a = (bb ?? ba ?? 0) - 100, b = (ba ?? bb ?? 0) + 100, inside = k => lo != null && hi != null ? k >= lo && k <= hi : true;
    for (const side of [0, 1]) for (const [k, q] of mbo.tot[side]) { if (inside(k) || k < a || k > b || !(q > 0)) continue; const x = m.get(k) || [0, 0]; x[side] = q; m.set(k, x); }
  }
  return m;
}
/** Counts of a reading: reload bands and confirmed walls (and walls active at its clock). */
function featureCount(f) { const c = f.wall.walls.filter(w => w.state === 'confirmed'); return f.reload.bands.length + ' reload band(s), ' + c.length + ' confirmed wall(s) (' + c.filter(w => w.end == null).length + ' active at the end)'; }
const ENDED = ['held', 'broken', 'pulled'], HELD_BROKEN = ['held', 'broken'];
// The session outside RTH — before the RTH open ('overnight') or after the RTH close to the session close ('post': CME equity index
// 15:00–16:00 CT, the Globex "Post" segment, docs/SESSIONS.md) — ranks the same: both are the electronic session outside regular hours.
const PHASE_RANK = { rth: 0, overnight: 1, post: 1, closed: 2 };
const PHASE_TEXT = { rth: 'inside regular trading hours', overnight: 'inside the overnight session (before the RTH open) — none inside regular hours', post: 'inside the post-RTH segment of the session (after the RTH close, before the session close: CME equity index 15:00–16:00 CT, Globex "Post") — none inside regular hours', closed: 'outside trading hours: the post-close maintenance / settlement window, a break or the weekend' };
/**
 * The session-preference rank of a pick as text — the latest trading phase of its start, end (and, `seek`, the replay clock the
 * look seeks to), not the phase of the band / wall itself (round 7 review; framedTimes gives each time its own phase).
 */
export function rankText(phase, seek) {
  const times = seek ? 'start, end and seek clock' : 'start and end';
  if (phase === 'rth') return 'ranked RTH: its ' + times + ' all inside regular trading hours';
  if (phase === 'closed') return 'ranked OUTSIDE trading hours: one of its ' + times + ' is outside them (post-close maintenance / settlement, a break or the weekend)';
  return 'ranked ' + PHASE_SHORT[phase] + ': the latest of its ' + times + ' lies there — none with all of them inside regular hours';
}
/** Start (ms) of a band (confirmation) / wall (confirmation; a candidate: first seen). */
const startOf = (kind, x) => kind === 'reload' ? x.from : x.conf ?? x.first;
/**
 * The times (ms) of a band / wall that must lie inside the instrument's trading hours: its start, its end and — for a day-scan
 * pick — the replay clock the look would seek to (seekClock).
 */
export function bookTimes(kind, x, { seek = false } = {}) { return [startOf(kind, x), x.endAt, seek ? seekClock(kind, x) : null].filter(t => t != null); }
/** The worst trading phase (lib/expect tradingPhase: rth < overnight < closed) of ms times on instrument `key`. */
export function phaseOfTimes(key, times) { let w = 'rth'; for (const t of times) { const p = tradingPhase(key, t * 1000); if (PHASE_RANK[p] > PHASE_RANK[w]) w = p; } return w; }
/**
 * Session preference over candidates (oldest first): the newest whose times all lie in regular trading hours, else the newest
 * inside the session (overnight), else the newest outside trading hours (the caller states that fallback). { item, phase } | null.
 */
export function sessionPick(list, key, timesOf) {
  let best = null;
  for (const x of list) { const phase = phaseOfTimes(key, timesOf(x)); if (!best || PHASE_RANK[phase] <= PHASE_RANK[best.phase]) best = { item: x, phase }; }
  return best;
}
/** The better of two picks (a preferred subset's first unless the whole list has one in a better phase). */
const better = (a, b) => a && (!b || PHASE_RANK[a.phase] <= PHASE_RANK[b.phase]) ? a : b;
/** The band / wall to frame from readings at a clock (newest, session preference). { item, phase } | null. */
export function pickNow(kind, f, key) {
  const t = x => bookTimes(kind, x);
  if (kind === 'reload') return sessionPick(f.reload.bands, key, t);
  const c = f.wall.walls.filter(w => w.state === 'confirmed');
  if (kind === 'wallActive') return sessionPick(c.filter(w => w.end == null), key, t);
  if (kind === 'wallHeldBroken') return sessionPick(c.filter(w => HELD_BROKEN.includes(w.end)), key, t);
  if (kind === 'wallHeld') return sessionPick(c.filter(w => w.end === 'held'), key, t);
  return better(sessionPick(c.filter(w => ENDED.includes(w.end)), key, t), sessionPick(c, key, t));
}
/** The band / wall to seek to from a day scan (session preference; times include the seek clock); for 'wallActive' one confirmed for ≥ 4 s. */
export function pickScan(kind, sc, key) {
  const t = x => bookTimes(kind, x, { seek: true });
  if (kind === 'reload') return sessionPick(sc.reload.bands, key, t);
  const c = sc.wall.walls.filter(w => w.state === 'confirmed');
  if (kind === 'wallActive') return sessionPick(c.filter(w => w.endAt == null || w.endAt - w.conf >= 4000), key, t);
  if (kind === 'wallHeldBroken') return sessionPick(c.filter(w => HELD_BROKEN.includes(w.end)), key, t);
  if (kind === 'wallHeld') return sessionPick(c.filter(w => w.end === 'held'), key, t);
  return better(sessionPick(c.filter(w => ENDED.includes(w.end)), key, t), sessionPick(c, key, t));
}
/** The day scan's band / wall x in readings f (same side and price, start within 5 s; the scan samples differently), or null. */
export function sameItem(kind, f, x) {
  const list = kind === 'reload' ? f.reload.bands : f.wall.walls.filter(w => w.state === 'confirmed');
  return list.filter(y => y.side === x.side && y.tick === x.tick && Math.abs(startOf(kind, y) - startOf(kind, x)) <= 5000).at(-1) ?? null;
}
/** The replay clock (ms) for a scanned band / wall: 2 min after a band's end; 1 min after a wall's end; a few seconds into an active wall. */
function seekClock(kind, x) {
  if (kind === 'reload') return (x.endAt ?? x.last) + 120e3;
  if (kind === 'wallActive') return x.conf + Math.min(10e3, Math.max(2e3, ((x.endAt ?? x.conf + 20e3) - x.conf) / 2));
  return (x.endAt ?? x.conf + 60e3) + 60e3;
}
/** The trading phase (phaseOfTimes) of a framed band / wall: its start and end and the replay clock (µs) the look shows. */
export function framedPhase(kind, key, x, clockUs) { return phaseOfTimes(key, [...bookTimes(kind === 'reload' ? 'reload' : 'wall', x), clockUs / 1000]); }
/**
 * The times of a framed band / wall, each with its own trading phase (round 7 review: a 14:59:58–14:59:59 band read as post-RTH
 * because its 15:02 seek clock is): its start (a band's confirmation, a wall's confirmation or first sighting), its end (when
 * ended) and the replay clock (µs) of the view. [{ what, t (ms), phase }].
 */
export function framedTimes(kind, key, x, clockUs) {
  const out = [['start', startOf(kind === 'reload' ? 'reload' : 'wall', x)]];
  if (x.endAt != null) out.push(['end', x.endAt]);
  if (clockUs != null) out.push(['replay clock', clockUs / 1000]);
  return out.filter(([, t]) => t != null).map(([what, t]) => ({ what, t, phase: tradingPhase(key, t * 1000) }));
}
/** framedTimes as text: "start 14:59:58 CT (RTH), end 14:59:59 CT (RTH), replay clock 15:02:00 CT (post-RTH session segment)". */
export function framedTimesText(items) { return items.map(x => x.what + ' ' + ct(x.t * 1000, true) + ' CT (' + PHASE_SHORT[x.phase] + ')').join(', '); }
/**
 * A day-scan pick as WHERE to look only: side, price, start (and its phase). Its counts and end come from the scan's synthetic
 * 250 ms sampling and differ from the page-column reading that is framed and listed — they are left out so the band / wall is
 * not reported twice with different values.
 */
export function scanLocated(L, key, what, x) {
  const side = x.side ? 'ask' : 'bid', start = what === 'band' ? x.from : x.conf ?? x.first;
  return 'Day scan (synthetic 250 ms sampling — only locates it; judge the page reading) located ' + key + ' ' + side + ' ' + what + ' ' + L.px(key, x.tick) + (what === 'band' ? ' confirmed ' : x.conf != null ? ' confirmed ' : ' first seen ') + ct(start * 1000, true) + ' CT [' + PHASE_SHORT[phaseOfTimes(key, [start])] + ']';
}
/** One band / wall as text (times CT, prices of instrument key). */
function describe(L, key, what, x) {
  const side = x.side ? 'ask' : 'bid', at = ms => ct(ms * 1000, true), ph = ' [' + PHASE_SHORT[phaseOfTimes(key, bookTimes(what === 'band' ? 'reload' : 'wall', x))] + ']';
  if (what === 'band') return key + ' ' + side + ' band ' + L.px(key, x.tick) + ' confirmed ' + at(x.from) + ' · ×' + x.reloads + ' reloads · pulled ' + x.pulled + ' / consumed ' + x.consumed + ' · ' + (x.end ? 'ended ' + x.end + ' at ' + at(x.endAt) : 'active at the clock') + ph;
  return key + ' ' + side + ' wall ' + L.px(key, x.tick) + ' candidate ' + at(x.first) + (x.conf != null ? ' → confirmed ' + at(x.conf) : ' (provisional: not confirmed yet)') + ' · thr ' + x.thr + (x.end ? ' (at its end, ' + at(x.endAt) + ')' : ' (at the clock)') + ' · peak ' + x.peak + ' · traded ' + x.traded + (x.unknown ? ' (+' + x.unknown + ' no side)' : '') +
    ' · absorbed ' + (x.absorbed == null ? '—' : Math.round(x.absorbed * 100) + ' %') + ' · ' + (x.end ? x.end + (x.end === 'pulled' ? ' (MBP rule)' : '') + ' at ' + at(x.endAt) : x.state === 'confirmed' ? 'active at the clock' : 'candidate at the clock') + ph;
}
const PHASE_SHORT = { rth: 'RTH', overnight: 'overnight session', post: 'post-RTH session segment', closed: 'OUTSIDE trading hours' };
/** looks.md lines of a book view: where, why, the readings' bands / walls (newest 12) and the scan log. */
function bookLines(L, sel, what) {
  const f = sel.f, out = [];
  if (sel.none) out.push('**No ' + (what === 'band' ? 'TD Reload band' : 'confirmed TD Wall') + ' found** by the harness on ' + L.day + ' for any of the replay\'s ' + L.keys.length + ' instruments' + (String(L.a.looksScan || 'day') === 'target' ? ' in the page\'s held columns at the target (day scan off)' : ' (whole-day scans)') + ': the screenshot shows the primary at the target, where nothing is expected.');
  else {
    out.push('View: ' + sel.how + '; framed ' + (sel.fromScan ? '(the day scan\'s own reading — the page columns at this clock do not have it)' : '(the page-column reading below — this is what to judge)') + ': ' + describe(L, sel.key, what, sel.item) + '.');
    out.push('Session preference (lib/expect tradingPhase, docs/SESSIONS.md hours, holidays not modelled; CME equity index: Globex session 17:00 → 16:00 CT — overnight 17:00–08:30, RTH 08:30–15:00, post-RTH 15:00–16:00 CT ("Post" segment) —, 16:00–17:00 CT maintenance / settlement = closed): a ' + what + ' whose start, end and seek clock all lie in RTH first, then in the session outside RTH (overnight or post-RTH); one from outside trading hours only when no instrument has any — ' + (sel.fallback ? '**' + sel.fallback + '**; ' : '') + 'the framed ' + what + ', each time with its own phase: ' + framedTimesText(framedTimes(what === 'band' ? 'reload' : 'wall', sel.key, sel.item, sel.clockUs)) + ' — ranked ' + PHASE_SHORT[sel.phase ?? 'rth'] + ' (the latest phase of these).');
    out.push('The day scan (a synthetic 250 ms sampling of the rebuilt books over the whole day) only locates where to look; the numbers to judge the picture against are the page-column reading at the clock, listed next (its counts and end can differ from the scan\'s by sampling).');
  }
  if (f?.ok) {
    const list = what === 'band' ? f.reload.bands : f.wall.walls.filter(w => w.state === 'confirmed' || w.end == null);
    out.push('Harness reading (' + (what === 'band' ? 'DEFINITIONS#td-reload' : 'DEFINITIONS#td-wall') + ', defaults) of ' + f.key + ' on the page\'s heat columns ' + ct(f.from * 1000, true) + ' – ' + ct(f.to * 1000, true) + ' CT (' + f.samples + ' samples, ' + f.restarts + ' restarts) with the replay at ' + ct(f.clockUs, true) + ' CT — ' + list.length + ' ' + (what === 'band' ? 'band(s)' : 'wall(s) incl. live candidates') + (list.length > 12 ? ', newest 12' : '') + ':');
    for (const x of list.slice(-12)) out.push('· ' + describe(L, f.key, what, x));
    if (what === 'band') out.push('Auto pull threshold at the clock: ' + (f.reload.threshold == null ? 'warming up (< 60 s after a restart)' : f.reload.threshold + ' contracts') + ' (removals ' + f.reload.removals + ', reloads ' + f.reload.reloads + ' in the window).');
    else out.push('Wall thresholds at the clock: bid ' + (f.wall.thr[0] ?? '—') + ', ask ' + (f.wall.thr[1] ?? '—') + ' = max(50, 5 × median of the best 10 levels of the side).');
  }
  out.push('Not a check (the automated parts are ' + (what === 'band' ? 'ST-RELOAD' : 'ST-E10') + '): market-by-price reading; the desk\'s per-order feed (TD Wall\'s MBO pull rule, TD Reload\'s "refresh") is not re-derived, and a sample\'s timing can move an event by one column.');
  out.push('Where the harness looked: ' + sel.log.join(' · '));
  return out;
}

// ---- the looks ------------------------------------------------------------------------------------------------------------------
/** Each: id, PROJECT rows, screenshot file, what to look for (quoted), and the function that sets up the view and returns numbers. */
export const LOOKS = [
  { id: 'F07.01', rows: ['F07.01'], file: 'looks-F07.01-drawings.png', what: 'the 14 drawing tools on a 5-minute ESZ6 chart (tape bars), zoomed to ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE F07.01: "each type drawn as named (handle drag is DRAW-HANDLE)."', 'Pass: "Anchors on bars and whole ticks; undo exact." (anchors and levels: DRAW-TYPES)'], fn: drawingsLook },
  { id: 'F07.04', rows: ['F07.04'], file: 'looks-F07.04-crosshair.png', what: 'two ESZ6 charts and an NQ chart in link group blue, the pointer on the top chart where its price and time tags cover no axis tag or label',
    lookFor: ['ACCEPTANCE F07.04: "Look once with real windows: the linked line on the other chart (values are CH-CROSSHAIR)."', 'Pass: "Linked line only on same instrument." (the NQ chart: the time line only, no price line)'], fn: crosshairLook },
  { id: 'F09.06', rows: ['F09.06'], file: 'looks-F09.06-tpo-letters.png', what: 'TPO column RTH, 10-minute periods, split, Display letters; price axis zoomed to ≥ 12 px rows at the TPO POC',
    lookFor: ['ACCEPTANCE F09.06: "letters drawn (blocks are probed by LOOK-TPO-SPLIT)."', 'STUDIES TPO Display: "Letters: one letter per period at each price, in period order; the POC row in the POC colour" — the column label must not say "zoom" (rows < 9 px fall back to blocks: docs/CHART.md)'], fn: tpoLettersLook },
  { id: 'F13.03', rows: ['F13.03', 'E15'], file: 'looks-F13.03-reload.png', what: 'TD Reload (lib:tdreload, defaults) on a 1-minute chart, ≥ 14 px per bar, of the instrument and replay time where the harness finds a band (the primary at the target, else a whole-day scan of each instrument and a seek there); the band\'s end near the right edge, its price ± 10 ticks in view',
    lookFor: ['ACCEPTANCE F13.03: "TD Reload bands at 11:58 vs DEFINITIONS#td-reload (visual; threshold and counts automated)."', 'DEFINITIONS td-reload Drawn: "a band across the level from confirmation to end, labelled with reload count and pulled/consumed totals"; Band: "confirmed at the reload that brings the level\'s reloads within the band window to the band count" (2 in 60 s); ends "when price trades 2 ticks through it, or when no reload occurs for a band window"'], fn: reloadLook },
  { id: 'F13.05', rows: ['F13.05', 'F08.07', 'E11'], file: 'looks-F13.05-wall-dom.png', what: 'TD Wall (lib:tdwall, defaults) on a 1-minute chart beside a DOM with the TD column, at an instrument / replay time where a confirmed wall is active at the clock (found as for F13.03), the DOM centred on it',
    lookFor: ['ACCEPTANCE F13.05: "TD Wall on the DOM TD column at 11:58: W rows = the chart\'s walls (absorption and thresholds automated)."', 'DEFINITIONS td-wall Drawn: "DOM: the row outlined while active"; DOM TD column: "W confirmed TD Wall (w candidate)". F08.07 / E11: the TD Wall part is this look; TD ORP projections need ≥ 20 sessions of minute history (live, group 1)'], fn: wallDomLook },
  { id: 'E10', rows: ['E10'], file: 'looks-E10-wall.png', what: 'TD Wall (lib:tdwall, defaults) on a 1-minute chart, ≥ 14 px per bar, framed on a confirmed wall (an ended held / broken / pulled one preferred; found as for F13.03); when that one did not end held or broken, a second chart framed on one that did (looks-E10-wall-2-held-broken.png, day scan, inside trading hours preferred) or the statement that none exists; when no framed wall ended held, a third chart framed on one that did (looks-E10-wall-3-held.png) or the statement that none exists on the day',
    lookFor: ['ACCEPTANCE E10: "TD Wall bands at 11:58: states held / broken / pulled vs DEFINITIONS#td-wall (visual; thresholds automated)."', 'DEFINITIONS td-wall Drawn: "a horizontal band at the wall price from confirmation to its end, thickness by peak size, label with absorbed ratio and end state"; States: "Candidate (provisional, hollow) → confirmed → held / broken / pulled / expired"'], fn: wallLook },
  { id: 'E04', rows: ['E04'], file: 'looks-E04-swing-hover.png', what: 'session volume profiles, layout Swing legs (Zig Zag 20 ticks), 1-minute chart with the newest bar at the right edge (the developing leg in view); the pointer on the newest completed leg\'s profile at its POC',
    lookFor: ['ACCEPTANCE E04: "Hover a completed swing leg: its note names both swings and their confirming bars (visual)."', 'DEFINITIONS e04 item 1: "Each swing\'s confirmation time and the confirming bar … the developing leg outlined dashed until its end swing is confirmed"'], fn: swingLook },
  { id: 'E08', rows: ['E08'], file: 'looks-E08-pace.png', what: 'TD Pace & Pressure (lib:tdpace, defaults) on a 1-minute chart, ≥ 40 px per bar, about 25 bars ending at the target so the labels fit (split into two screenshots at twice the width when the desk still leaves labels out)',
    lookFor: ['ACCEPTANCE E08: "Acceleration / slowdown / exhaustion marks vs DEFINITIONS#td-pace on the desk replay (events need the 30-min baseline)."', 'DEFINITIONS td-pace Drawn: "▲/▼ acceleration, ◇ slowdown, ✕ exhaustion at the bar containing the event time; pressure/absorption levels as horizontal lines from confirmation to invalidation, absorption dashed"'], fn: paceLook },
  { id: 'E18', rows: ['E18', 'Flow: Stop Spotter'], file: 'looks-E18-stop-spotter.png', what: 'MBO panel (Stop Spotter list) beside a 1-minute chart in a link group no other panel uses, so that chart is the first chart of the market in the group and supplies the swing-point pools (DEFINITIONS R12)',
    lookFor: ['ACCEPTANCE E18: "MBO panel Stop Spotter at 11:58: each entry is a stop-run sweep of FL-SIG-SWEEPS (pools per definition)."', 'DEFINITIONS stop-spotter: "trades ≥ 1 tick beyond a pool level (within 2 ticks of it at the sweep\'s start) and its size ≥ the 95th percentile of the session\'s sweep sizes so far (C8, minimum 20 sweeps)"; label "pool name and outcome" (run continued / reversed at +30 s)'], fn: stopSpotterLook },
  { id: 'E20', rows: ['E20'], file: 'looks-E20-regime.png', what: 'heatmap chart (preset) with the Bid/ask spread and Book speed panes; the TD Regime strip under the price plot, every completed minute it shows listed; the strip alone enlarged 4× wide and 8× tall (nearest neighbour, looks-E20-regime-strip-zoom.png) so each cell\'s colour and style can be read; then the pointer on strip cells (one screenshot each): one provisional, one confirmed, one inside the warm-up after a gap (when the strip has one) and each cell whose class differs from the harness\'s',
    lookFor: ['ACCEPTANCE E20: "regime strip sequence (cells = regime in force; class in the hover) vs DEFINITIONS#td-liquidity-regime."', 'DEFINITIONS: "a coloured strip along the bottom of the chart/heatmap, one cell per minute, label in the status bar"; "A new class becomes the regime only after 2 consecutive completed minutes meet it"; "A gap or session start clears the current regime: it is unknown until a class is confirmed again after the restart; the last confirmed regime stays as history" (td-regime v2: classified cells without a current regime faint; readout CURRENT / STALE / MARKET CLOSED / NO DATA / WARMING / UNCONFIRMED with "last confirmed X hh:mm")'], fn: regimeLook },
  { id: 'delta-pct', rows: ['Flow: Delta % Highlight'], file: 'looks-delta-pct.png', what: 'Delta % Highlight (lib:tddeltapct, T 25, labels on) on a 1-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE: "Look: highlighted bars marked ▲ / ▼ with the value."', 'DEFINITIONS delta-pct-highlight: "Highlighted when |Δ%| ≥ T (default 25) … (▲ under the low for buying, ▼ over the high for selling) with the value; the forming bar hollow"'], fn: deltaPctLook },
  { id: 'candle-stats', rows: ['Flow: On Candle Stats'], file: 'looks-candle-stats.png', what: 'On Candle Stats (lib:tdcandlestats, defaults: volume and delta above the bar) on a 1-minute chart, ≥ 100 px per bar (room for the text)',
    lookFor: ['ACCEPTANCE: "Look: the written numbers at the candles (k format, signed delta)."', 'DEFINITIONS on-candle-stats: "Numbers ≥ 1,000 shown in k with one decimal; delta and Δ% signed; unknown \'—\'" (example "V 1.2k · Δ +60")'], fn: candleStatsLook },
  { id: 'annotations', rows: ['Flow: Annotations Overlay'], file: 'looks-annotations.png', what: 'Annotations Overlay (lib:tdnotes) with one note 12 bars back at that bar\'s close and one before the loaded bars, 1-minute chart; the same study also in a lower pane, whose status line shows its count / outside',
    lookFor: ['ACCEPTANCE: "Look: the note drawn at its bar and price."', 'DEFINITIONS annotations-overlay: "each placed at the bar its time falls in … notes before the loaded bars are counted, not drawn"'], fn: notesLook },
  { id: 'text', rows: ['Flow: Text on Chart'], file: 'looks-text.png', what: 'Text on Chart (lib:tdtext) "ACC text" pinned 8 ticks above the newest close, line to the right edge on, 1-minute chart',
    lookFor: ['ACCEPTANCE: "Look: the text drawn at its price."', 'DEFINITIONS text-on-chart: "One text pinned to a price (0 = the newest close) at the newest bar … optionally with a line to the right edge"'], fn: textLook },
  { id: 'dom-volume', rows: ['DOM: Volume'], file: 'looks-dom-volume-<n>-<setting>.png', what: 'DOM with the VP (Volume) column, once per VP setting (DOM catalog dialog): plain, split sell / buy / no side, no-side left out, % of the session — centred on the price with no-side volume nearest the last price',
    lookFor: ['ACCEPTANCE DOM: Volume: "look at the column per setting." Pass: "Equals traded volume per price."', 'DOM catalog: "VP column: colour" plain / split sell / buy / no side; "VP column: no-side volume" include / leave out (sell + buy); "VP column: units" contracts / % of the session'], fn: domVolumeLook },
  { id: 'ua-tracker', rows: ['Named: Unfinished Auction Tracker'], file: 'looks-ua-tracker.png', what: 'the built-in Unfinished auction tracker (UA-T) with repaired levels shown ("Only levels not yet revisited" off), 1-minute chart, ≥ 14 px per bar (wider while the frame would give < 8 px per tick), the price axis fitted to the bars in view and the levels near them ± 2 ticks; every level on the picture listed (in the plotted range read from the page)',
    lookFor: ['ACCEPTANCE: "Look: the built-in tracker\'s lines end where ST-UNFINISHED repairs them."', 'DEFINITIONS unfinished-auction: "unfinished when bid and ask both traded at it … stays open until a later bar trades beyond it (above a high, below a low)"'], fn: uaTrackerLook },
  { id: 'confluence', rows: ['Watchlist and confluence', 'Context: Confluence Identifier'], file: 'looks-confluence.png', what: 'Confluence Identifier (lib:tdconfluence, defaults) on a 1-minute chart twice: on the price chart (bands labelled with their members) and in a lower pane (status line: price / score / count / confirmed), the pointer parked off the plot (a …-hover.png only when the page shows a hover text naming the band); with no band at the defaults also a second chart at tolerance 12 / 2 types (looks-confluence-2-tol12-min2.png), and with none there either a third at an instrument / time of the recorded day that has one (looks-confluence-3-scan.png)',
    lookFor: ['ACCEPTANCE Watchlist and confluence: "Confluence Identifier on an ESZ6 chart: its levels are the inputs it names (visual)."', 'DEFINITIONS confluence-identifier: "Price-pane band at the cluster price, thickness by score, hover lists members." Context: Confluence Identifier needs Schwab gamma levels among the members (group 2): not on a replay'], fn: confluenceLook },
  { id: 'dom-important', rows: ['DOM: Important Levels'], file: 'looks-dom-important.png', what: 'Important Levels (lib:tdimportant, session H / L and overnight H / L on) on a 1-minute chart beside a DOM whose Important Levels column has the same set (catalog: H / L, ONH / ONL on), on a replay holding the previous session; the chart\'s price fitted to every expected level, the DOM centred on a stretch holding a prior-session and a current level (else a second DOM screenshot for the prior levels: looks-dom-important-2-prior.png; the levels in each view listed)',
    lookFor: ['Group 5: "DOM Important Levels rows = the chart study (no automated DOM comparison)."', 'DEFINITIONS dom-important-levels: "computed by the same function … on the DOM\'s own one-minute bars"; current and overnight levels are off by default (settable in the DOM\'s catalog)'], fn: domImportantLook },
  { id: 'F19.05', rows: ['F19.05'], file: 'looks-F19.05-high-contrast.png', what: 'High Contrast theme (Options → Skin / theme settings → Set as default: every window, pop-outs included) on a 5-minute chart beside a DOM, then that chart popped out into its own window; the user\'s theme restored afterwards',
    lookFor: ['ACCEPTANCE F19.05: "Look at High Contrast on Kevin\'s monitors: chart, DOM and a pop-out legible." (Kevin\'s monitors stay his; these screenshots — main window and a pop-out — are a first look)', 'docs/CHART.md / theme table: High Contrast = black canvas and panels, white text'], fn: highContrastLook },
];

// ---- F07.01 drawings ---------------------------------------------------------------------------------------------------------------
const TOOL = { hline: 'Horizontal line', hray: 'Horizontal ray', vline: 'Vertical line', trend: 'Trend line', ray: 'Ray', rect: 'Rectangle', fib: 'Fibonacci retracement', measure: 'Measure (price / ticks / bars)',
  vprange: 'Volume profile of a time / price box', text: 'Text note', channel: 'Parallel channel (drag A→B, click C)', fibext: 'Fibonacci projection (drag A→B, click C)', fan: 'Price fan (1/3, 1/2, 2/3, 1)', rr: 'Reward / risk measurement (drag entry → stop, click target; analysis only)' };
const NPTS = { hline: 1, hray: 1, vline: 1, text: 1, trend: 2, ray: 2, rect: 2, fib: 2, measure: 2, vprange: 2, fan: 2, channel: 3, fibext: 3, rr: 3 };
/**
 * Every price the F07.01 drawings reach (ticks), so the price axis can be fitted to include them all (round-3 review: the 261.8 %
 * projection level was above the axis): each anchor; Fibonacci retracement 0 … 100 % (between its anchors); Fibonacci projection
 * C + (B − A) × 0 / 0.618 / 1 / 1.618 / 2.618; the parallel channel's second line (through C) at A's and B's bars; the ray and the
 * price-fan rays (A + (B − A) × q at B's bar, q = 1/3, 1/2, 2/3, 1) extended to bar `rightBar` (the right edge). want: { type: [[bar, tick], …] }.
 * Returns { lo, hi, levels: [[name, tick]] }.
 */
export function drawingPriceRange(want, rightBar) {
  const levels = [];
  for (const [type, pts] of Object.entries(want)) pts.forEach(([, k], i) => levels.push([type + ' ' + 'ABC'[i], k]));
  if (want.fibext) { const [a, b, c] = want.fibext; for (const q of [0, 0.618, 1, 1.618, 2.618]) levels.push(['fibext ' + Math.round(q * 1000) / 10 + ' %', c[1] + (b[1] - a[1]) * q]); }
  if (want.channel) { const [a, b, c] = want.channel, at = x => a[1] + (b[1] - a[1]) * (x - a[0]) / ((b[0] - a[0]) || 1), off = c[1] - at(c[0]); levels.push(['channel C-line at A', a[1] + off], ['channel C-line at B', b[1] + off]); }
  const extend = ([a, b], q) => a[1] + (b[1] - a[1]) * q * (rightBar - a[0]) / ((b[0] - a[0]) || 1);
  if (want.ray && rightBar != null) levels.push(['ray at the right edge', extend(want.ray, 1)]);
  if (want.fan && rightBar != null) for (const q of [1 / 3, 0.5, 2 / 3, 1]) levels.push(['fan ' + Math.round(q * 1000) / 1000 + ' at the right edge', extend(want.fan, q)]);
  let lo = Infinity, hi = -Infinity; for (const [, k] of levels) { lo = Math.min(lo, k); hi = Math.max(hi, k); }
  return { lo: Math.floor(lo), hi: Math.ceil(hi), levels };
}
async function drawingsLook(L) {
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 } });
  const r = await L.zoomBars(id, 14), g = await L.ui.geom(id), bars = L.bars5();
  // Each tool in its own cell of a 7 × 2 grid over the bars in view (DRAW-TYPES places them all over the newest 16 bars, where they
  // overlap): column 0 holds the lines that span the plot (horizontal line at the top, ray at the bottom, vertical line); the tools
  // that extend to the right edge (ray, fan) sit in the last column.
  const vis = await L.visible(id, { whole: true }), cw = Math.max(3, Math.floor(vis.length / 7)), H = r.top - r.bottom, T = f => Math.round(r.bottom + f * H);
  const cell = (c, upper) => { const b0 = vis[Math.min(vis.length - 1, c * cw + 1)], b1 = vis[Math.min(vis.length - 1, (c + 1) * cw - 1)]; const lo = upper ? T(0.56) : T(0.08), hi = upper ? T(0.9) : T(0.42); return { b0, b1, bm: Math.round((b0 + b1) / 2), lo, hi, mid: Math.round((lo + hi) / 2) }; };
  const C = (c, u) => cell(c, u);
  const want = {
    hline: [[C(0, true).bm, T(0.95)]], hray: [[C(0, false).b0, T(0.04)]], vline: [[vis[1] ?? vis[0], T(0.5)]],
    trend: [[C(1, true).b0, C(1, true).lo], [C(1, true).b1, C(1, true).hi]], rect: [[C(1, false).b0, C(1, false).hi], [C(1, false).b1, C(1, false).lo]],
    fib: [[C(2, true).b0, C(2, true).lo], [C(2, true).b1, C(2, true).hi]], measure: [[C(2, false).b0, C(2, false).lo], [C(2, false).b1, C(2, false).hi]],
    vprange: [[C(3, false).b0, C(3, false).hi], [C(3, false).b1, C(3, false).lo]], text: [[C(3, true).b0, C(3, true).mid]],
    channel: [[C(4, true).b0, C(4, true).lo], [C(4, true).b1, C(4, true).mid], [C(4, true).bm, C(4, true).hi]], fibext: [[C(4, false).b0, C(4, false).lo], [C(4, false).bm, C(4, false).hi], [C(4, false).b1, C(4, false).mid]],
    rr: [[C(5, true).bm, C(5, true).mid], [C(5, true).bm, C(5, true).lo], [C(5, true).b1, C(5, true).hi]],
    ray: [[C(6, true).b0, C(6, true).lo], [C(6, true).bm, C(6, true).mid]], fan: [[C(6, false).b0, C(6, false).lo], [C(6, false).bm, C(6, false).hi]] };
  const m = L.page.mouse, placed = [];
  for (const [type, pts] of Object.entries(want)) {
    await L.ui.panel(id).locator('button[title="' + TOOL[type] + '"]').click();
    const gg = await L.ui.geom(id), at = ([b, k]) => [gg.x(b), gg.y(k)], [a, b2, c] = pts.map(at);
    if (type === 'text') L.ui.answer({ value: 'acceptance note' });
    if (NPTS[type] === 1) { await m.move(...a); await m.down(); await m.up(); }
    else { await m.move(...a); await m.down(); await m.move((a[0] + b2[0]) / 2, (a[1] + b2[1]) / 2, { steps: 3 }); await m.move(...b2, { steps: 3 }); await m.up(); if (c) { await m.move(...c, { steps: 3 }); await m.down(); await m.up(); } }
    await sleep(200); placed.push((await L.ui.state(id)).config.drawings.at(-1)?.type);
  }
  await L.page.keyboard.press('Escape');
  // The price axis fitted to every drawn level (projection 261.8 %, channel line, rays at the right edge) — the drawings keep their anchors.
  const span = drawingPriceRange(want, vis.at(-1)), fitted = await L.fitPrice(id, span.lo, span.hi);
  const shot = await L.shot(id, 'looks-F07.01-drawings.png'); // the pointer parked off the plot (no crosshair tags over the axes)
  // Delete them again (toolbar trash, confirmed).
  L.ui.answer({}); await L.ui.panel(id).locator('button[title="Delete all drawings on this instrument (undoable)"]').click().catch(() => {}); await sleep(250);
  const lvl = (pts, ratios, base) => ratios.map(q => (Math.round(q * 1000) / 1000) + ' → ' + L.price(base + (pts[1][1] - pts[0][1]) * q)).join(', ');
  const anchors = ([b, k]) => ct(bars[b]?.start) + ' @ ' + L.price(k), rr = want.rr;
  return { shot, numbers: [
    'Placed (in order): ' + placed.join(', ') + (placed.length === 14 ? '' : ' — only ' + placed.length + ' of 14'),
    ...Object.entries(want).map(([t, pts]) => TOOL[t].split(' (')[0] + ': ' + pts.map(anchors).join(' → ')),
    'Fibonacci retracement levels: ' + lvl(want.fib, [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1], want.fib[0][1]),
    'Fibonacci projection levels (from C): ' + lvl(want.fibext, [0, 0.618, 1, 1.618, 2.618], want.fibext[2][1]),
    'Price fan rays (from A, at B\'s bar): ' + lvl(want.fan, [1 / 3, 0.5, 2 / 3, 1], want.fan[0][1]),
    'Reward / risk (long): entry ' + L.price(rr[0][1]) + ', stop ' + L.price(rr[1][1]) + ', target ' + L.price(rr[2][1]) + ' — risk ' + (rr[0][1] - rr[1][1]) + ' ticks, reward ' + (rr[2][1] - rr[0][1]) + ' ticks',
    'Price axis fitted to every drawn level: ' + L.price(span.lo) + ' – ' + L.price(span.hi) + ' (lowest ' + span.levels.reduce((a, b) => b[1] < a[1] ? b : a)[0] + ', highest ' + span.levels.reduce((a, b) => b[1] > a[1] ? b : a)[0] + '); the plot shows ' + L.price(fitted.bottom) + ' – ' + L.price(fitted.top) + (fitted.top >= span.hi && fitted.bottom <= span.lo ? ' — every level in view.' : ' — **not every level in view**.'),
    'Anchors are bar starts (CT) and whole ticks as placed with the pointer; the desk keeps them within ±1 tick (DRAW-TYPES).',
    'Pointer: parked off the plot (top-left of the page) before the screenshot — no crosshair line or price / time tag should be drawn.'] };
}

// ---- F07.04 linked crosshair -------------------------------------------------------------------------------------------------------
async function crosshairLook(L) {
  const other = L.keys.find(k => k !== L.primary && /:NQ/.test(k)) || L.keys.find(k => k !== L.primary && L.exp[k]?.tickSize);
  const a = await L.chart({ spec: { kind: 'time', seconds: 300 } }), b = await L.chart({ spec: { kind: 'time', seconds: 300 } }, { ref: a, dir: 'below' });
  let c = null; if (other) c = await L.chart({ spec: { kind: 'time', seconds: 300 } }, { ref: b, dir: 'below', marketId: L.idOf[other] });
  for (const id of [a, b, c].filter(Boolean)) await L.ui.menuPath(L.ui.panel(id).locator('button.link-chip'), ['blue']);
  await sleep(500);
  // The pointer where its price tag covers no price-axis tag (last / bid / ask, countdown) and its time tag no time label nor
  // the caption (round 7 review: the crosshair tags covered axis labels and other tags): around the middle of the plot and 7 bars back.
  const bars = L.bars5(), r = (await L.ui.info(a, false)).rendered, vis = await L.visible(a, { whole: true }), want = Math.round((r.top + r.bottom) / 2) + 1;
  await L.park();
  const pref = around(Math.max(0, vis.length - 7), 2, vis.length - 3).map(j => vis[j]).filter(i => i != null);
  const sp = await L.spot(a, { ticks: around(want, Math.ceil(r.bottom) + 1, Math.floor(r.top) - 1), bars: pref.length ? pref : [vis.at(-1)], barsOf: bars });
  const bar = sp.bar ?? vis[Math.max(0, vis.length - 7)], k = sp.tick ?? want, g = await L.ui.geom(a);
  await L.page.mouse.move(g.x(bar), g.y(k), { steps: 1 }); await sleep(600);
  const shot = await L.shot([a, b, c].filter(Boolean), 'looks-F07.04-crosshair.png', { hover: true });
  await L.park();
  const oc = c ? L.exp[other] : null, ocBar = oc ? timeBars(oc.tape.rows, 300, { tickSize: oc.tickSize }).find(x => x.start === bars[bar]?.start) : null;
  return { shot, numbers: [
    'Pointer on the top ESZ6 chart at the 5-minute bar ' + ct(bars[bar]?.start) + ' CT, price ' + L.price(k) + ' — placed so the crosshair\'s price tag ' + (sp.clearY ? 'covers no price-axis tag (last / bid / ask, countdown)' : '**cannot avoid every price-axis tag** in this plot') + ' and its time tag ' + (sp.clearX ? 'covers no time-axis label and stays left of the caption' : 'stays left of the caption (it covers ' + (sp.x == null ? 'an unknown number of' : 'the fewest possible') + ' time labels)') + '.',
    'Middle ESZ6 chart: the linked vertical line through the ' + ct(bars[bar]?.start) + ' bar and the horizontal line at ' + L.price(k) + '.',
    c ? 'Bottom ' + other + ' chart: the vertical line through its ' + ct(bars[bar]?.start) + ' bar only (another instrument: no price line)' + (ocBar ? '' : ' — it has no bar at that time') + '.' : 'No second instrument in the replay: the bottom chart is missing.'] };
}

// ---- F09.06 TPO letters ------------------------------------------------------------------------------------------------------------
async function tpoLettersLook(L) {
  const rth = sameDayAt(L.atUs, 8, 30), ses = L.atUs > rth + 60 * 60e6 ? 'rth' : 'eth', anchor = ses === 'rth' ? rth : L.sessionUs;
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 }, profiles: [{ column: 'tpo', width: 260 }] });
  await L.ui.panel(id).locator('button.tpl', { hasText: 'TPO' }).click({ button: 'right' });
  await L.ui.fill([['Session', ses], ['Period length (minutes from the session or RTH open)', 10], ['Periods', 'split'], ['Display', 'letters'], ['Initial balance on the TPO', false]]);
  { const before = await L.ui.draws(id); await L.ui.button('Save'); await L.ui.redrawn(id, before); }
  const prof = tpoProfile(L.rows, L.tick, { fromUs: anchor, periodSec: 600 }), va = valueArea(prof.counts, 70, 'middle');
  const rz = await L.ui.zoomPrice(id, va.poc, 12), t = await L.ui.data(id, 'tpo');
  await L.page.mouse.move(2, 2); await sleep(300);
  const shot = await L.shot(id, 'looks-F09.06-tpo-letters.png');
  const letters = tick => (prof.byTick.get(tick) || []).map(p => TPO_ALPHABET[p % 52]).join('') || '(none)';
  return { shot, numbers: [
    'Drawn as: ' + (t?.shown ?? '?') + ' (setting ' + (t?.settings?.display ?? '?') + '), rows ' + (rz.tickPx ?? 0).toFixed(1) + ' px — letters need ≥ 9 px.',
    'Profile (' + ses.toUpperCase() + ' from ' + ct(anchor) + ' CT, 10-minute periods A, B, … from there): ' + prof.periods + ' periods with trades, ' + prof.prices + ' prices, ' + prof.tpos + ' TPOs.',
    'POC ' + L.price(va.poc) + (va.tied > 1 ? ' (tie of ' + va.tied + ': middle rule)' : '') + ' · VAH ' + L.price(va.vah) + ' · VAL ' + L.price(va.val) + ' (70 %).',
    ...[2, 1, 0, -1, -2].map(d => 'Letters at ' + L.price(va.poc + d) + (d === 0 ? ' (POC row, POC colour)' : '') + ': ' + letters(va.poc + d) + ' — in the split layout each letter in its own period column.')] };
}

// ---- F13.03 / E15 TD Reload ----------------------------------------------------------------------------------------------------
/**
 * TD Reload at its defaults on a 1-minute chart of the instrument and replay time where the harness finds a band (findBook:
 * the primary at the target, else a day scan and a seek), ≥ 14 px per bar, the band's end near the right edge and its price ± 10
 * ticks in view; the numbers list every band of the harness reading with confirmation, reloads, pulled / consumed and end.
 */
async function reloadLook(L) {
  const sel = await L.findBook('reload'), key = sel.key ?? L.primary;
  const id = sel.panel ?? await L.chart({}, { marketId: L.idOf[key] }); await L.studies(id, [['lib:tdreload', []]]); await L.zoomBars(id, 14);
  if (sel.item) await L.frame(id, sel);
  else if (sel.f?.ok) { const { atSec } = await L.book(), { bb, ba } = atSec ? bestOfLevels(atSec.levels) : {}; if (bb != null && ba != null) await L.fitPrice(id, Math.round((bb + ba) / 2) - 20, Math.round((bb + ba) / 2) + 20); } // nothing found: the monitored range at the target
  const shot = await L.shot(id, 'looks-F13.03-reload.png');
  const { applied } = sel.clockUs == null || sel.clockUs === L.atUs ? await L.book() : { applied: [] };
  return { shot, numbers: [...bookLines(L, sel, 'band'),
    ...(applied.length && key === L.primary && (sel.clockUs ?? L.atUs) === L.atUs ? ['ST-RELOAD\'s auto threshold at the target (reloadThresholdOf): ' + (reloadThresholdOf(applied) ?? 'warming up') + '.'] : []),
    'Band rule to judge on the picture: confirmed at the 2nd reload within 60 s at one level (a reload: ≥ half the removed size back within 5 s of a removal of ≥ the threshold); drawn from confirmation to its end, labelled "reload ×n · pulled p / consumed c"; ends 2 ticks through ("through"), after 60 s without a reload ("inactive") or at a gap.'] };
}

// ---- F13.05 / F08.07 / E11 and E10 TD Wall -------------------------------------------------------------------------------------
/** The wall look's chart: TD Wall at its defaults on the chosen instrument, ≥ 14 px per bar, the framed wall in view. */
async function wallChart(L, sel) {
  const key = sel.key ?? L.primary, id = sel.panel ?? await L.chart({}, { marketId: L.idOf[key] }); await L.studies(id, [['lib:tdwall', []]]); await L.zoomBars(id, 14);
  if (sel.item) await L.frame(id, sel);
  return id;
}
/** F13.05: a wall active at the clock (so the DOM TD column has its W), the DOM beside the chart centred on it. */
async function wallDomLook(L) {
  const sel = await L.findBook('wallActive'), key = sel.key ?? L.primary, id = await wallChart(L, sel);
  const dom = await L.panel('dom', { marketId: L.idOf[key], columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'td', 'volume'] }, { ref: id, dir: 'right' });
  await L.ui.show(dom); await waitFor(async () => (await L.ui.data(dom, 'own')) || null, { timeoutMs: 20_000, what: 'DOM TD column' }).catch(() => null); await sleep(600);
  if (sel.item) { const d = await L.ui.data(dom, 'dom'); if (d?.rows && (sel.item.tick > d.top - 2 || sel.item.tick < d.top - d.rows + 3)) await L.domCentre(dom, sel.item.tick); }
  const shot = await L.shot([id, dom], 'looks-F13.05-wall-dom.png'), own = await L.ui.data(dom, 'own').catch(() => null);
  const f = sel.f, active = f?.ok ? f.wall.walls.filter(w => w.end == null) : [];
  return { shot, numbers: [...bookLines(L, sel, 'wall'),
    'Expected on the DOM TD column at the clock (DEFINITIONS#td-wall "DOM: the row outlined while active"; W confirmed, w candidate): ' + (active.length ? active.map(w => (w.state === 'confirmed' ? 'W' : 'w') + ' at ' + L.px(key, w.tick) + ' (' + (w.side ? 'ask' : 'bid') + ')').join(', ') : 'no active wall or candidate') + '.',
    'The DOM\'s TD rows read from the page (desk, for reference): ' + (own?.rows?.length ? own.rows.filter(r => r[1]?.wall).map(r => r[1].wall + ' ' + L.px(key, r[0])).join(', ') || 'none with W / w' : 'none') + '.'] };
}
/** E10: a confirmed wall (an ended held / broken / pulled one preferred) with its label. */
/**
 * E10: a confirmed wall (an ended held / broken / pulled one preferred) with its label; when that one did not end held or broken,
 * a second screenshot framed on a wall that did (findBook 'wallHeldBroken': the primary at the target, else the day scans,
 * inside trading hours preferred), so the band styles of those states can be judged too (round 7 review: only pulled /
 * candidate were in frame) — or looks.md says none exists.
 */
async function wallLook(L) {
  const sel = await L.findBook('wall'), id = await wallChart(L, sel);
  const shots = [await L.shot(id, 'looks-E10-wall.png')], numbers = ['Screenshot 1 — looks-E10-wall.png:', ...bookLines(L, sel, 'wall')];
  const where = String(L.a.looksScan || 'day') === 'target' ? 'the page\'s held columns at the target only: --looks-scan target' : 'the primary at the target and whole-day scans of every instrument';
  const framedEnds = sel.item ? [sel.item.end] : []; // the end states the screenshots so far show
  if (!sel.none && !HELD_BROKEN.includes(sel.item?.end)) {
    await L.restoreClock(); // (the readings at the target are read with the page at the target)
    const s2 = await L.findBook('wallHeldBroken');
    if (s2.none) numbers.push('Held / broken: **no confirmed TD Wall that ended held or broken was found** on ' + L.day + ' (' + where + ') — those two band styles cannot be judged on this replay. Where the harness looked: ' + s2.log.join(' · '));
    else {
      const id2 = await wallChart(L, s2); shots.push(await L.shot(id2, 'looks-E10-wall-2-held-broken.png'));
      numbers.push('Screenshot 2 — looks-E10-wall-2-held-broken.png (the first one did not end held or broken; this one is framed on a wall the harness reads as ' + (s2.item?.end ?? '?') + '):'); for (const x of bookLines(L, s2, 'wall')) numbers.push(x);
      if (s2.item) framedEnds.push(s2.item.end);
    }
  } else if (!sel.none) numbers.push('The framed wall ended ' + sel.item.end + ': no second screenshot.');
  // Held: when no framed wall ended held (round 8 review: the held band style was in no picture on either day), a third
  // screenshot framed on one that did (findBook 'wallHeld') — or looks.md says that none exists on the day.
  if (!sel.none && !framedEnds.includes('held')) {
    await L.restoreClock();
    const s3 = await L.findBook('wallHeld');
    if (s3.none) numbers.push('Held: **no confirmed TD Wall that ended held was found** on ' + L.day + ' (' + where + ') — the held band style cannot be judged on this replay. Where the harness looked: ' + s3.log.join(' · '));
    else {
      const id3 = await wallChart(L, s3); shots.push(await L.shot(id3, 'looks-E10-wall-3-held.png'));
      numbers.push('Screenshot 3 — looks-E10-wall-3-held.png (no framed wall ended held; this one is framed on a wall the harness reads as ' + (s3.item?.end ?? '?') + '):'); for (const x of bookLines(L, s3, 'wall')) numbers.push(x);
    }
  } else if (!sel.none) numbers.push('A framed wall ended held: no third screenshot.');
  numbers.push('States to judge on the picture: a band from confirmation to its end, thickness by peak size, label with absorbed ratio and end state (held: traded ≥ threshold and the best ≥ 4 ticks away; broken: a print beyond it; pulled: size < 25 % of peak and the fall exceeds the volume traded there that second); candidates hollow / dotted.');
  return { shot: shots, numbers };
}

// ---- E04 swing legs: hover a completed leg ---------------------------------------------------------------------------------------
export const SWING_MIN_PX = 3;
/** Bar spacing for E04: 14 px when `n` bars (the completed leg's first bar … the newest bar) plus a margin fit the plot, else as wide as fit (≥ SWING_MIN_PX). */
export function swingSpacing(plotW, n) { return Math.max(SWING_MIN_PX, Math.min(14, plotW / (n + 4))); }
async function swingLook(L) {
  const id = await L.chart(); await L.studies(id, [['vprofiles', [['Layout', 'swings'], ['Swing reversal (ticks; swing legs layout)', 20]]]]);
  const bars = L.bars1(), z = zigzagOf(bars, 20), piv = z.pivots, legs = [];
  for (let k = 1; k < piv.length; k++) {
    const from = piv[k - 1], to = piv[k], rows = new Map(); let vol = 0;
    for (let j = from.index + 1; j <= to.index; j++) for (const [t, c] of bars[j].cells || []) { const q = c[0] + c[1] + c[2]; rows.set(t, (rows.get(t) || 0) + q); vol += q; }
    legs.push({ from, to, first: from.index + 1, last: to.index, va: valueArea(rows, 70), vol, rows });
  }
  // The newest completed leg and the developing leg after it in view: the newest bar at the right edge (End), bars ≥ 14 px when the
  // completed leg's first bar … the newest bar fit the plot (else as wide as fit, swingSpacing).
  const leg = legs.at(-1); let hovered = null, spacing = null, legInView = null, hoverTick = null, hoverClear = null;
  if (leg) {
    const g0 = await L.ui.geom(id); spacing = (await L.setSpacing(id, swingSpacing(g0.plotW, bars.length - leg.first))).spacing;
    await L.key(id, 'End'); await sleep(300); let vis = await L.visible(id, { whole: true });
    for (let k = 0; k < 10 && !vis.includes(leg.first) && (await L.ui.info(id, false)).rendered.spacing > SWING_MIN_PX; k++) { await L.key(id, '-'); await L.key(id, 'End'); vis = await L.visible(id, { whole: true }); } // setSpacing may land up to 1.3 × wide
    spacing = (await L.ui.info(id, false)).rendered.spacing; legInView = vis.includes(leg.first) && vis.includes(bars.length - 1);
    const info = await L.ui.panel(id).evaluate(el => { for (const n of el.querySelectorAll('canvas')) for (const k of Object.keys(n.dataset)) if (k.startsWith('vprofiles_')) { try { return JSON.parse(n.dataset[k]); } catch { /* next */ } } return null; });
    const g = await L.ui.geom(id), x0 = g.x(leg.first) - g.r.spacing / 2 - g.box.x;
    const box = (info?.geom || []).find(q => Math.abs(q.x0 - x0) <= g.r.spacing) || null;
    const x = g.box.x + Math.max(4, box ? Math.min(box.x1 - 3, box.x0 + 8) : x0 + 8); // (a leg cut at the left edge: hovered at its visible part)
    // The hover is the point: at the leg's POC row, or the nearest row of the leg (one with volume: the tooltip needs a row) whose
    // crosshair price tag covers no price-axis tag (round 7 review: the tag sat over the last-price tag).
    await L.park(); const sp = await L.spot(id, { ticks: [...leg.rows.keys()].sort((p, q) => Math.abs(p - leg.va.poc) - Math.abs(q - leg.va.poc) || q - p) });
    hoverTick = sp.tick ?? leg.va.poc; hoverClear = sp.clearY;
    await L.page.mouse.move(x, g.y(hoverTick), { steps: 3 }); await sleep(700);
    hovered = await L.ui.panel(id).evaluate(el => { const t = el.querySelector('.chart-tooltip'); return t && t.style.display !== 'none' ? t.textContent : null; }).catch(() => null);
  }
  const shot = await L.shot(id, 'looks-E04-swing-hover.png', { hover: true }); await L.park();
  const sw = q => 'swing ' + q.kind + ' ' + L.price(q.price) + ' at ' + ct(bars[q.index]?.start) + ' (confirmed by the bar of ' + ct(bars[q.at]?.start) + ')';
  return { shot, numbers: [
    leg ? 'Hovered: the newest completed leg ' + ct(bars[leg.first]?.start) + ' – ' + ct(bars[leg.last]?.start) + ' (' + (leg.last - leg.first + 1) + ' bars, ' + (spacing ?? 0).toFixed(1) + ' px per bar) ' + (hoverTick === leg.va.poc ? 'at its POC ' + L.price(leg.va.poc) : 'at ' + L.price(hoverTick) + ', the row nearest its POC ' + L.price(leg.va.poc) + ' whose crosshair price tag covers no price-axis tag') + (hoverClear === false ? ' (no row of the leg avoids every axis tag)' : '') + '. Its note should read: from ' + sw(leg.from) + ' to ' + sw(leg.to) + '.' : 'No completed swing leg (Zig Zag 20 ticks) before the target: nothing to hover.',
    leg ? 'View: the newest bar ' + ct(bars.at(-1)?.start) + ' CT at the right edge (End), so the developing leg after ' + ct(bars[leg.last]?.start) + ' is in view' + (legInView ? '; the completed leg\'s first bar and the newest bar are both wholly in view.' : ' — **the completed leg does not fit wholly at the narrowest spacing (' + SWING_MIN_PX + ' px)**: its older bars are cut at the left edge.') : '',
    ...legs.slice(-4).map(l => 'Leg ' + ct(bars[l.first]?.start) + ' – ' + ct(bars[l.last]?.start) + ': from ' + sw(l.from) + ' to ' + sw(l.to) + '; volume ' + l.vol + ', POC ' + L.price(l.va.poc) + ', VAH ' + L.price(l.va.vah) + ', VAL ' + L.price(l.va.val)),
    piv.length ? 'Developing leg from ' + sw(piv.at(-1)) + ' to the newest bar: outlined dashed, "developing leg (provisional)".' : '',
    hovered ? 'Tooltip text read from the page: "' + hovered.replace(/\s+/g, ' ').slice(0, 400) + '"' : 'No tooltip read from the page (see the screenshot).'].filter(Boolean) };
}

// ---- E08 TD Pace marks -------------------------------------------------------------------------------------------------------------
/**
 * Bar spacing (px) for the E08 view: at least `minPx`, and wide enough that about `bars` bars fill the plot — a short window
 * ending at the target where the marks' labels fit (round-3 review: 238 marks on 84 five-minute bars at 16.5 px could not be
 * checked one by one, the label space left most labels out).
 */
export function paceSpacing(plotW, { minPx = 40, bars = 25 } = {}) { return Math.max(minPx, Math.floor(plotW / bars)); }
/** The desk's mark-label counts of a chart (canvas data-marklabels_<study>: { placed, hidden } of the frame), summed over its studies. */
async function markLabelCounts(L, id) {
  return L.ui.panel(id).evaluate(el => { const o = { placed: 0, hidden: 0, read: false }; for (const n of el.querySelectorAll('canvas')) for (const [k, v] of Object.entries(n.dataset)) if (k.startsWith('marklabels_')) { try { const x = JSON.parse(v); o.placed += x.placed || 0; o.hidden += x.hidden || 0; o.read = true; } catch { /* next */ } } return o; }).catch(() => ({ placed: 0, hidden: 0, read: false }));
}
/**
 * TD Pace on a 1-minute chart at paceSpacing (≥ 40 px per bar, ~25 bars ending at the target). When the desk still leaves labels
 * out there (its label count), the same window is split into two screenshots at twice the spacing: the newer half (End) and the
 * older half (panned back; the two overlap by a few bars, never a gap). Each screenshot lists exactly the expected events on its
 * bars (paceViewLines) and the desk's placed / left-out label counts.
 */
async function paceLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tdpace', []]]);
  const px = paceSpacing((await L.ui.geom(id)).plotW), r = await L.zoomBars(id, px), views = [];
  const view = async name => ({ shot: await L.shot(id, name), name, vis: await L.visible(id), labels: await markLabelCounts(L, id), spacing: (await L.ui.info(id, false)).rendered.spacing });
  const one = await view('looks-E08-pace.png');
  if (one.labels.hidden > 0) {
    await L.zoomBars(id, Math.round((r.spacing || px) * 2)); const newer = await view('looks-E08-pace-1-newer.png');
    if (newer.vis.length) await L.panTo(id, newer.vis[0] + 3, 0);
    views.push(newer, await view('looks-E08-pace-2-older.png'));
  } else views.push(one);
  // Restart (C7), as ST-E08 / STUDY-PACE-EVENTS: the newest heat-column gap / book image / stale book / session start before the
  // target, else the tape's first print (studies.mjs paceRestartAt) — not the harness's own look-back start.
  const { restart, why: restartWhy } = await paceRestartAt(L);
  const rows = L.rows.filter(x => x.t > restart), want = paceEvents(rows, L.tick, restart), bars = L.bars1();
  const sym = e => e.kind === 'accel' ? (e.d > 0 ? '▲' : '▼') : e.kind === 'slowdown' ? '◇' : '✕';
  const full = restart + 30 * 60e6 + 10e6;
  return { shot: (views.length > 1 ? [one, ...views] : views).map(v => v.shot), numbers: [
    'Baseline restart ' + ct(restart, true) + ' CT (' + restartWhy + '; C7 restarts from the page\'s 2 s heat columns over the whole replay, as ST-E08) — the expected events and I values below use the full baseline since then; the 30-min baseline is full from ' + ct(full, true) + (full > L.rows.at(-1).t ? ' — after the target: no events can be judged on this replay (STUDY-PACE-EVENTS SKIP); run with --day 2026-10-23' : '') + '.',
    'View: 1-minute bars (marks sit on the bar containing the event time, so the timeframe only spreads them), ' + one.spacing.toFixed(1) + ' px per bar (≥ 40, ~25 bars ending at the target) — ' + one.name + ': the desk placed ' + one.labels.placed + ' label(s), left out ' + one.labels.hidden + (one.labels.read ? '' : ' (counts not read from the page)') + '.' +
      (views.length > 1 ? ' Labels were left out there, so that window is split into ' + views.map(v => v.name).join(' and ') + ' at ' + views[0].spacing.toFixed(1) + ' px per bar (judge these two; the first is the overview).' : ' Every label fits: judge this screenshot.'),
    ...views.flatMap(v => [(views.length > 1 ? v.name + ' (desk labels placed ' + v.labels.placed + ', left out ' + v.labels.hidden + '): ' : '') + paceViewLines(want.events, bars, v.vis, sym)[0], ...paceViewLines(want.events, bars, v.vis, sym).slice(1)]),
    'All expected events since the restart: ' + want.events.length + '.'] };
}
/**
 * looks.md lines for E08: the bars in view (first – last), then EVERY expected event whose bar is in view, oldest first, one line
 * each (bar, glyph, event time, I) — the reviewer checks each glyph on the picture.
 */
export function paceViewLines(events, bars, vis, sym) {
  const barOf = t => bars.findLastIndex(b => b.start <= t), inView = new Set(vis), shown = events.filter(e => inView.has(barOf(e.t)));
  const out = ['Bars in view: ' + (vis.length ? ct(bars[vis[0]]?.start) + ' – ' + ct(bars[vis.at(-1)]?.start) + ' CT (' + vis.length + ' bars)' : 'none') + '. Expected marks on them (DEFINITIONS td-pace steps 4–6), every one, oldest first: ' + (shown.length ? shown.length + ':' : 'none.')];
  for (const e of shown) out.push('· ' + sym(e) + ' on the ' + ct(bars[barOf(e.t)]?.start) + ' bar — ' + e.kind + (e.kind === 'accel' ? (e.d > 0 ? ' up' : ' down') : '') + ' event ' + ct(e.t, true) + (e.I != null ? ', I ' + e.I.toFixed(2) : ''));
  return out;
}

// ---- E18 / Flow: Stop Spotter --------------------------------------------------------------------------------------------------------
/** Link groups in the desk's order (chart-panel link chip; LINK_COLORS without 'none'). */
export const LINK_GROUPS = ['red', 'green', 'blue', 'yellow', 'purple', 'orange'];
/**
 * The link group for the Stop Spotter look (DEFINITIONS R12: the pools come from the FIRST chart of the market in the panel's link
 * group, in workspace order): a group no open panel uses, so the look's own 1-minute chart is the first (only) chart of the market
 * there; else a group with no chart of `marketId`; else null. panels: [{ kind, link, marketId }].
 */
export function freeLinkGroup(panels, marketId) {
  const used = new Set(panels.map(p => p.link).filter(l => l && l !== 'none'));
  return LINK_GROUPS.find(g => !used.has(g)) ?? LINK_GROUPS.find(g => !panels.some(p => p.kind === 'chart' && p.link === g && p.marketId === marketId)) ?? null;
}
/** R12 as the desk reads it (mbo-panel linkedChartSpecs): every chart of `marketId` in group `link`, workspace order — the first gives the pools. */
export function linkedCharts(panels, link, marketId) {
  if (!link || link === 'none' || !marketId) return [];
  return panels.filter(p => p.kind === 'chart' && p.link === link && p.marketId === marketId && p.spec?.kind);
}
/** A bar spec as the desk labels it (bars.ts specLabel; the kinds a look can meet). */
export function specText(s) {
  if (!s) return '—';
  if (s.kind === 'time') return s.seconds % 3600 === 0 ? s.seconds / 3600 + 'h' : s.seconds % 60 === 0 ? s.seconds / 60 + 'm' : s.seconds + 's';
  return ({ tick: s.count + 'T', volume: s.size + 'V', range: s.ticks + 'R', renko: s.ticks + 'Rk', delta: s.size + 'Δ' })[s.kind] ?? s.kind;
}
/** Every panel of the page in workspace order (ws.panels: what the MBO panel walks) with its link, market and bar spec. */
async function workspacePanels(L) {
  return L.page.evaluate(() => [...window.tradedesk.workspace.panels.entries()].map(([id, p]) => { let st = null; try { st = p.state(); } catch { /* none */ } return { id, kind: p.kind, link: st?.link ?? null, marketId: st?.marketId ?? null, spec: st?.config?.spec ? JSON.parse(JSON.stringify(st.config.spec)) : null }; }));
}
/**
 * The MBO panel's Stop Spotter beside a 1-minute chart of the primary in a link group no other panel uses (freeLinkGroup), so by
 * R12 that chart is the first chart of the market in the group and supplies the swing pools. The pools the harness expects are
 * computed from the bars of the chart that actually comes first in the group (read from the workspace after setup: the look's
 * 1-minute chart; were it another, its time bars), and the numbers name it, with the panel's own pools note.
 */
async function stopSpotterLook(L) {
  const before = await workspacePanels(L), group = freeLinkGroup(before, L.pid);
  if (!group) throw Error('every link group already holds a chart of ' + L.primary + ': no group where the look\'s chart is the first (R12)');
  const id = await L.chart({}, { link: group }), mbo = await L.panel('mbo', { link: group }, { ref: id, dir: 'right' });
  await L.ui.activate(mbo);
  await waitFor(async () => { const p = await L.ui.info(mbo); return p?.visible && p.data?.signals !== undefined ? p : null; }, { timeoutMs: 60_000, what: 'MBO panel signal list' }).catch(() => null); await sleep(1500);
  // The Stop Spotter list is the last part of the signal list: scrolled into view (the list re-renders once a second; the scroll is kept).
  await L.ui.panel(mbo).locator('.mbo-level-head', { hasText: 'Stop Spotter' }).first().evaluate(e => e.scrollIntoView({ block: 'start' })).catch(() => {}); await sleep(400);
  const shot = await L.shot([id, mbo], 'looks-E18-stop-spotter.png');
  const linked = linkedCharts(await workspacePanels(L), group, L.pid), first = linked[0] ?? null;
  const note = await L.ui.panel(mbo).evaluate(el => { const m = /Swing-point pools[^\n]*?L 2 \/ R 2\)\.|Swing-point pools off[^\n]*?group\./.exec(el.textContent || ''); return m ? m[0] : null; }).catch(() => null);
  // The pools' bars: those of the first linked chart (the look's 1-minute chart when the setup holds; else that chart's time bars).
  const sec = first?.spec?.kind === 'time' ? first.spec.seconds : null, poolBars = sec === 60 ? L.bars1() : sec ? tickBars(timeBars(L.rows, sec, { tickSize: L.tick }), L.tick, L.rows) : [];
  const sweeps = await L.sweeps(), ses = L.sessionUs, stops = sweeps.filter(s => s.stopRun && s.time >= ses), rows = L.rows.map(r => ({ ...r, tick: toTick(r.price, L.tick) }));
  const sp = stopSpotterOf(rows, sweeps, poolBars, t => sessionStartUs(t), {}), q = sp._events.filter(e => e.qualifies && e.time >= ses);
  const desc = s => ct(s.time, true) + ' ' + (s.side > 0 ? 'buy' : 'sell') + ' ' + L.price(s.from) + ' → ' + L.price(s.to) + ' size ' + s.size;
  const source = !first ? 'no chart of ' + L.primary + ' in link group ' + group + ' (unexpected): no swing pools'
    : 'the first chart of ' + L.primary + ' in link group ' + group + ' (R12, workspace order) is ' + (first.id === id ? 'the look\'s own ' + specText(first.spec) + ' chart' : 'another panel (' + first.id + ', ' + specText(first.spec) + ')') + (linked.length > 1 ? '; also linked: ' + linked.slice(1).map(p => specText(p.spec)).join(', ') : ' — the only one') + (sec ? '' : ' — not time bars: swing pools not modelled by the harness');
  return { shot, numbers: [
    'Swing pools from: ' + source + '. Group ' + group + ' was chosen because ' + (before.some(p => p.link === group) ? 'no other chart of ' + L.primary + ' is in it' : 'no open panel used it') + ' before the look. The panel\'s note: ' + (note ? '"' + note + '"' : '(not read from the page)') + '.',
    'Sweeps this session (FL-SIG-SWEEPS, re-derived from the prints): ' + sweeps.filter(s => s.time >= ses).length + '; stop runs (beyond the session extreme): ' + stops.length + (stops.length ? ' — ' + stops.slice(-10).map(desc).join('; ') : '') + '.',
    'Stop Spotter entries expected (pool within 2 ticks, ≥ 1 tick through, size ≥ p95 of ≥ 20 earlier session sweeps; pools: session / previous-session high / low, IB high / low, Swing Points 2 / 2 on the ' + (first ? specText(first.spec) : '—') + ' bars of that chart): ' + (q.length ? q.slice(-10).reverse().map(e => desc(e) + ' through ' + e.pools.map(L.price.bind(L)).join(' / ') + ' (p95 ' + e.p95 + ')').join('; ') : 'none') + '.',
    'Sweeps through a pool but below the percentile (or while it warms up): ' + sp._events.filter(e => !e.qualifies && e.time >= ses).length + '. The panel lists the newest 10 qualifying of the session, newest first, with the 30 s outcome.'] };
}

// ---- E20 regime strip --------------------------------------------------------------------------------------------------------
/**
 * The regime strip of chart `id`, enlarged (round 8 review: the strip cells were judged on 3× / 8× nearest-neighbour crops made
 * by hand): the chart canvas rows the strip occupies (data-regime-strip y / h, ± 2 px) screenshotted with the pointer parked,
 * then every pixel made an sx × sy block (lib/png.mjs) — the same pixels as looks-E20-regime.png, nothing redrawn. Sizes are
 * reported in the screenshot's own (device) pixels: a scaled display makes the clip dpr× larger than the CSS rectangle.
 * Supplementary evidence only: it never fails the look — returns { file, rows, sx, sy, cellPx, dpr }, or { error } when the
 * capture, the enlargement or the write failed, or null when no strip cell is drawn or the canvas cannot be located.
 */
async function stripZoom(L, id, strip, sx = 4, sy = 8) {
  if (!strip?.cells?.length) return null;
  const box = await L.ui.panel(id).locator('canvas.chart-canvas').boundingBox().catch(() => null); if (!box) return null;
  try {
    await L.park();
    const y0 = Math.max(0, Math.floor(strip.y) - 2), rows = Math.min(Math.ceil(strip.h) + 4, Math.ceil(box.height) - y0);
    const img = decodePng(await L.page.screenshot({ clip: { x: box.x, y: box.y + y0, width: box.width, height: rows } })), dpr = img.width / box.width;
    const file = 'screens/looks-E20-regime-strip-zoom.png';
    await writeFile(join(L.dir, file), encodePng(enlarge(img, sx, sy)));
    const cs = strip.cells, ws = []; for (let i = 1; i < cs.length; i++) if (cs[i][0] - cs[i - 1][0] === 60e3) ws.push(cs[i][1] - cs[i - 1][1]);
    const w = ws.length ? ws.sort((a, b) => a - b)[ws.length >> 1] : null;
    return { file, rows: img.height, sx, sy, cellPx: w == null ? '?' : Math.round(w * dpr * sx), dpr: Math.round(dpr * 100) / 100 };
  } catch (e) { return { error: String(e?.message || e) }; }
}
/**
 * The strip cells to hover for E20 (round 7 review: no hovers): the newest provisional cell (a classified minute without a
 * current regime, drawn faint), the newest confirmed one (a current regime, drawn strong) and — after a gap ("no data") — the
 * middle cell of the warm-up that follows the newest gap with one. cells: data-regime-strip cells [start ms, x, class / status,
 * 'current' | 'unconfirmed'], oldest first. Returns { provisional, confirmed, warm } (minute starts, ms, or null).
 */
export function regimeHoverTargets(cells) {
  const newest = f => cells.filter(f).at(-1)?.[0] ?? null;
  let warm = null;
  for (let g = cells.length - 1; g >= 0 && warm == null; g--) {
    if (cells[g][2] !== 'no data' || cells[g + 1]?.[2] === 'no data') continue; // the last minute of each gap, newest first
    const w = []; for (let i = g + 1; i < cells.length && cells[i][2] === 'warming'; i++) w.push(cells[i][0]);
    if (w.length) warm = w[Math.floor((w.length - 1) / 2)];
  }
  return { provisional: newest(c => c[3] === 'unconfirmed'), confirmed: newest(c => c[3] === 'current'), warm };
}
/** A strip cell as drawn (chart drawRegimeStrip): "no data" hatched, warming grey, a classified minute in its regime's colour (strong) or its class colour (faint: no current regime). */
export function stripCellText(c) {
  if (!c) return 'no cell';
  return c[2] === 'no data' ? 'no data (hatched)' : c[2] === 'warming' ? 'warming (grey)' : c[3] === 'current' ? c[2] + ' (strong: regime ' + c[2] + ' current)' : c[2] + ' (faint: provisional, no current regime)';
}
/**
 * The E20 table: one row per strip cell (every completed minute the strip shows, oldest first; no strip read: the desk's
 * minutes), with the desk's minute (hook `regime`) and the harness's (regimeMinutes) — the harness only from its first heat
 * sample `fromMs` on (before it the page's columns are not rebuilt: "not re-derived"). differ: a covered minute whose class
 * differs, or whose regime differs from the harness's second covered minute on (a regime needs 2 consecutive minutes).
 * Returns [{ minute (ms), cell, desk, harness, covered, regimeCompared, differ }].
 */
export function regimeTable(cells, deskMinutes, harnessRows, fromMs) {
  const dmin = new Map((deskMinutes || []).map(m => [m.start, m])), hmin = new Map((harnessRows || []).map(m => [m.minute / 1000, m]));
  const list = cells?.length ? cells.map(c => [c[0], c]) : (deskMinutes || []).map(m => [m.start, null]);
  const deskCls = m => !m ? '(none)' : m.status === 'ok' ? m.cls : m.status;
  return list.map(([minute, cell]) => {
    const desk = dmin.get(minute) ?? null, harness = hmin.get(minute) ?? null, covered = fromMs != null && minute >= fromMs && harness != null;
    // The regime needs 2 consecutive minutes: compared from the harness's second covered minute on (its first cannot confirm one yet).
    const regimeCompared = covered && minute - 60e3 >= fromMs;
    return { minute, cell, desk, harness, covered, regimeCompared, differ: covered && (deskCls(desk) !== harness.cls || (regimeCompared && (desk?.regime ?? null) !== (harness.regime ?? null))) };
  });
}
/**
 * The heatmap chart with the regime strip; the table lists every completed minute the strip shows (regimeTable: the strip as
 * drawn, the desk's per-minute d / u / v from the read-only hook `regime`, the harness's reading); then the pointer on strip
 * cells (each tooltip in a screenshot of its own): one provisional, one confirmed, one inside the warm-up after a gap
 * (regimeHoverTargets), and each minute whose class or regime differs from the harness's (at most 4, newest).
 */
async function regimeLook(L) {
  const id = await L.ui.add('chart', { link: 'none', marketId: L.pid, preset: 'heatmap' }, L.anchor ?? await L.base(), 'within'); L.anchor ??= id; L.opened.push(id);
  await L.ui.show(id);
  await L.ui.chart(id, 'Lower panes', 'Bid/ask spread'); await sleep(300); await L.ui.chart(id, 'Lower panes', 'Book speed'); await sleep(300);
  await waitFor(async () => { const p = await L.ui.info(id); return p?.data?.regimeStrip ? p : null; }, { timeoutMs: 30_000, what: 'regime strip' }).catch(() => null); await sleep(500);
  const shots = [await L.shot(id, 'looks-E20-regime.png')], strip0 = await L.ui.data(id, 'regimeStrip').catch(() => null), cells = strip0?.cells || [];
  const zoom = await stripZoom(L, id, strip0); if (zoom?.file) shots.push(zoom.file); // the strip alone, enlarged (round 8 review); never fails the look
  // The data clock (the replay's position), as the desk's strip: a minute is complete once the clock has passed its end (11:57 at 11:58:00).
  const { samples, rs } = await L.book(), reg = regimeMinutes(samples, rs, L.bars1(), L.atUs), tr = trackerOf(samples, rs).filter(x => x.d != null).at(-1);
  const desk = await waitFor(async () => { const r = await hook(L.page, 'regime', [L.pid, 600]); return r && !r.pending ? r : null; }, { timeoutMs: 30_000, what: 'desk regime minutes' }).catch(() => null);
  const fromMs = samples.length ? samples[0].t : null, table = regimeTable(cells, desk?.minutes, reg, fromMs), f = v => v == null ? '—' : v.toFixed(2);
  const deskCls = m => !m ? '(none)' : m.status === 'ok' ? m.cls : m.status;
  // Hover cells: the pointer on the cell's middle in the strip; the view widened (+) where a cell is under 8 px and panned to an
  // older cell (←) when it is left of the view.
  const plotW = (await L.ui.geom(id)).plotW;
  const hoverCell = async ms => {
    for (let k = 0; k < 60; k++) {
      const strip = await L.ui.data(id, 'regimeStrip').catch(() => null), cs = strip?.cells || [], box = await L.ui.panel(id).locator('canvas.chart-canvas').boundingBox();
      if (!cs.length || !box) return null;
      const j = cs.findIndex(c => c[0] === ms);
      if (j < 0) { if (ms < cs[0][0]) { await L.key(id, 'ArrowLeft'); continue; } if (ms > cs.at(-1)[0]) { await L.key(id, 'End'); continue; } return null; }
      const ws = []; for (let i = 1; i < cs.length; i++) if (cs[i][0] - cs[i - 1][0] === 60e3) ws.push(cs[i][1] - cs[i - 1][1]);
      const w = ws.length ? ws.sort((a, b) => a - b)[ws.length >> 1] : 14, x0 = cs[j][1], x1 = x0 + w;
      if (w < 8) { await L.key(id, '+'); continue; }
      if (x0 < 0) { await L.key(id, 'ArrowLeft'); continue; }
      if (x1 > plotW) { await L.key(id, 'ArrowRight'); continue; }
      await L.page.mouse.move(box.x + (x0 + x1) / 2, box.y + strip.y + strip.h / 2, { steps: 2 }); await sleep(600);
      return { cell: cs[j], w };
    }
    return null;
  };
  const tg = regimeHoverTargets(cells), want = [];
  if (tg.provisional != null) want.push(['provisional', tg.provisional]); if (tg.confirmed != null) want.push(['confirmed', tg.confirmed]); if (tg.warm != null) want.push(['warm-up-after-gap', tg.warm]);
  for (const row of table.filter(x => x.differ).slice(-4)) if (!want.some(([, m]) => m === row.minute)) want.push(['differs', row.minute]);
  const hovered = [];
  for (const [what, ms] of want) {
    const h = await hoverCell(ms);
    if (!h) { hovered.push(what + ' ' + ct(ms * 1000) + ': could not be put under the pointer'); continue; }
    const tip = await L.ui.panel(id).evaluate(el => { const t = el.querySelector('.chart-tooltip'); return t && t.style.display !== 'none' ? t.textContent : null; }).catch(() => null);
    const name = 'looks-E20-regime-hover-' + what + '-' + ct(ms * 1000).replace(':', '') + '.png'; shots.push(await L.shot(id, name, { hover: true }));
    hovered.push(what + ' ' + ct(ms * 1000) + ' (strip ' + stripCellText(h.cell) + ', cell ' + Math.round(h.w) + ' px) → ' + name + (tip ? ' — tooltip "' + tip.replace(/\s+/g, ' ').slice(0, 240) + '"' : ' — no tooltip read'));
  }
  await L.park();
  const deskText = d => d ? deskCls(d) + (d.regime ? ' (regime ' + d.regime + ')' : ' (regime none' + (d.lastConfirmed ? '; last confirmed ' + d.lastConfirmed : '') + ')') + ' d ' + f(d.d) + ' u ' + f(d.uRatio) + ' v ' + f(d.v) + ' [depth ' + (d.depth == null ? '—' : Math.round(d.depth)) + ', ' + (d.u == null ? '—' : d.u.toFixed(1)) + ' upd/s, range ' + (d.range ?? '—') + ']' + (d.restart ? ' (restart)' : '') : 'no minute';
  const harnessText = (m, covered, rc = true) => !covered ? 'not re-derived (before the page\'s heat columns from ' + (fromMs == null ? '—' : ct(fromMs * 1000, true)) + ' CT)' : m.cls + (m.regime ? ' (regime ' + m.regime + ')' : ' (regime none' + (m.lastConfirmed ? '; last confirmed ' + m.lastConfirmed : '') + ')') + ' d ' + f(m.d) + ' u ' + f(m.u) + ' v ' + f(m.v) + (rc ? '' : ' (its first covered minute: its regime is not compared)');
  const missing = [];
  if (tg.provisional == null) missing.push('no provisional (faint) cell on the strip'); if (tg.confirmed == null) missing.push('no confirmed (strong) cell on the strip'); if (tg.warm == null) missing.push('no warm-up after a gap on the strip');
  const zoomLine = zoom?.file ? 'Strip enlarged in ' + zoom.file + ': the strip rows of looks-E20-regime.png (' + zoom.rows + ' device px tall, ± 2 CSS px' + (zoom.dpr !== 1 ? '; display scale ' + zoom.dpr + '×' : '') + ') at ' + zoom.sx + '× wide and ' + zoom.sy + '× tall, nearest neighbour — every cell ' + zoom.cellPx + ' px wide there; same pixels as the first screenshot, no re-drawing.' : 'Strip not enlarged: ' + (zoom?.error ? 'the capture or the enlargement failed (' + zoom.error + ')' : strip0?.cells?.length ? 'the chart canvas could not be located' : 'no strip cells were drawn') + '.';
  return { shot: shots, numbers: [
    'Every completed minute the strip shows (' + table.length + (cells.length ? ', ' + ct(cells[0][0] * 1000) + ' – ' + ct(cells.at(-1)[0] * 1000) + ' CT, read from the page\'s data-regime-strip' : ' — strip cells not read: the desk\'s minutes') + '; a minute is complete once the data clock ' + ct(L.atUs, true) + ' CT has passed its end) — strip as drawn · desk (read-only hook `regime`: what the strip draws; its d / u / v from the 2 s heat columns, u = mean book updates / s of the minute\'s columns) · harness (DEFINITIONS#td-liquidity-regime on the 250 ms columns rebuilt from the recording: d = minute median depth ±10 ticks ÷ median of the previous ≤ 30 minutes, u = book updates / s ÷ the same, v = minute range ÷ the same; a minute containing a gap is "no data" and never in the medians, which hold the minutes after it, ≥ 10 else "warming"; regime after 2 consecutive minutes; a gap or session start clears the current regime until 2 consecutive minutes confirm one again — "regime none" then, with the last confirmed one as history). ≠ marks a differing class or regime — judge it from d / u / v (thresholds: Stressed d < 0.5 and (u > 2 or v > 2); Thin d < 0.7; Active u > 1.5 or v > 1.5; Thick d > 1.5 and v < 0.75):',
    ...table.map(x => ct(x.minute * 1000) + (x.differ ? ' ≠' : '') + ' — strip ' + stripCellText(x.cell) + ' · desk ' + deskText(x.desk) + ' · harness ' + harnessText(x.harness, x.covered, x.regimeCompared)),
    desk ? 'Desk readout: "' + (desk.display?.text ?? '—') + '" — state ' + (desk.display?.state ?? '—') + ' (market ' + (desk.display?.market ?? '—') + ', newest heat column ' + (desk.display?.ageMs == null ? '—' : (desk.display.ageMs / 1000).toFixed(1) + ' s') + ' before the data clock; STALE over 5 s while open); current regime ' + (desk.regime ?? 'none') + ', last confirmed ' + (desk.lastConfirmed ? desk.lastConfirmed + ' at ' + ct(desk.lastConfirmedAt * 1000) : '—') + (desk.provisional ? ' (forming ' + desk.provisional + ')' : '') + '; desk gaps (C7) ' + (desk.gaps.length ? desk.gaps.slice(-5).map(g => ct(g[0] * 1000, true) + '–' + ct(g[1] * 1000, true)).join(', ') : 'none') + '.' : 'The desk\'s regime minutes could not be read (hook `regime`).',
    zoomLine,
    'Hovered strip cells (pointer on the cell, its tooltip; the view widened / panned for it, so these screenshots can show fewer minutes than the first): ' + (hovered.length ? hovered.join('; ') : 'none') + (missing.length ? ' — ' + missing.join('; ') : '') + '.',
    'Liquidity Tracker at the newest sample ' + (tr ? ct(tr.t * 1000, true) + ' CT: depth ' + tr.depth + ', d ' + tr.d.toFixed(3) : '—') + ' (ST-E20 compares it).'] };
}

// ---- flow / context studies on a 1-minute chart ----------------------------------------------------------------------------------
async function deltaPctLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tddeltapct', []]]); await L.zoomBars(id, 14);
  const shot = await L.shot(id, 'looks-delta-pct.png'), bars = L.bars1(), pct = deltaPct(bars), vis = await L.visible(id);
  const hl = vis.filter(i => pct[i] != null && Math.abs(pct[i]) >= 25);
  return { shot, numbers: ['Bars in view: ' + ct(bars[vis[0]]?.start) + ' – ' + ct(bars[vis.at(-1)]?.start) + ' CT (' + vis.length + ').',
    'Highlighted (|Δ%| ≥ 25, Δ% = (buy − sell) ÷ volume × 100): ' + (hl.length ? hl.map(i => ct(bars[i].start) + ' ' + (pct[i] > 0 ? '▲ under the low' : '▼ over the high') + ' ' + (pct[i] > 0 ? '+' : '−') + Math.abs(Math.round(pct[i])) + '%' + (i === bars.length - 1 ? ' (the newest bar: hollow while the desk treats it as forming)' : '')).join(', ') : 'none') + '.'] };
}
async function candleStatsLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tdcandlestats', []]]); await L.zoomBars(id, 100);
  const shot = await L.shot(id, 'looks-candle-stats.png'), bars = L.bars1(), vis = await L.visible(id);
  return { shot, numbers: ['Expected text above each bar in view (volume, delta): ' + vis.map(i => ct(bars[i].start) + ' "V ' + kfmt(bars[i].volume) + ' · Δ ' + (bars[i].buy + bars[i].sell || bars[i].trades ? (bars[i].delta > 0 ? '+' : bars[i].delta < 0 ? '-' : '') + kfmt(bars[i].delta) : '—') + '"').join('; ') + '.'] };
}
async function notesLook(L) {
  const bars = L.bars1(), nb = bars[Math.max(0, bars.length - 12)], np = zoneParts(nb.start), d0 = zoneParts(bars[0].start - 2 * 86400e6);
  const note = (p, price, text) => p.y + '-' + pad(p.m) + '-' + pad(p.d) + ' ' + pad(p.h) + ':' + pad(p.mi) + ' | ' + price + ' | ' + text;
  const notes = note(np, L.price(nb.close), 'ACC note') + '; ' + note(d0, L.price(nb.close), 'ACC before');
  // The study twice (round 7 review: "counted (outside 1)" was not visible): on the price chart (the note drawn) and the same
  // notes in a lower pane, whose status line shows its outputs "count / outside" (notes reached so far / before the loaded bars).
  const NOTES = 'Notes ("YYYY-MM-DD HH:MM | price | text; …", exchange time)';
  const id = await L.chart(); await L.studies(id, [['lib:tdnotes', [[NOTES, notes]]], ['lib:tdnotes', [[NOTES, notes], SHOW_IN_PANE]]]); await L.zoomBars(id, 14);
  const shot = await L.shot(id, 'looks-annotations.png'), pane = await paneStatus(L, id);
  return { shot, numbers: ['Notes typed: "' + notes + '".', '"ACC note" drawn at the ' + ct(nb.start) + ' CT bar at ' + L.price(nb.close) + ' (that bar\'s close).', '"ACC before" is before the loaded bars: counted (outside 1), not drawn.',
    'Lower pane (the same study and notes, "In a lower pane"): its status line under the price plot reads "Annotations Overlay … · count / outside" at the newest bar — expected 1 / 1 (notes reached so far / notes before the loaded bars).',
    'The desk\'s reading (lower pane status values, canvas pane_ hook): ' + (pane.length ? pane.map(p => 'count ' + (p.values[0] ?? '—') + ' / outside ' + (p.values[1] ?? '—')).join('; ') : 'not read from the page') + '.'] };
}
async function textLook(L) {
  const bars = L.bars1(), last = bars.at(-1), price = L.price(last.close + 8);
  const id = await L.chart(); await L.studies(id, [['lib:tdtext', [['Text', 'ACC text'], ['Price (price units; 0 = the newest close)', price], [/^Line to the right edge/, 1]]]]); await L.zoomBars(id, 14);
  await L.fitPrice(id, last.close - 4, last.close + 12); // the text's price in view
  const shot = await L.shot(id, 'looks-text.png');
  return { shot, numbers: ['"ACC text" at ' + price + ' (newest close ' + L.price(last.close) + ' + 8 ticks), at the newest bar ' + ct(last.start) + ' CT, with a line to the right edge.'] };
}
/**
 * The UA-T look's price frame: of the levels whose line touches the bars in view (created in view, or created before and open /
 * repaired in view), those priced within `near` ticks of the visible bars' high / low range are framed; the price axis is fitted
 * to the framed levels together with the bars in view (a line is judged against the bar that repairs it) ± `pad` ticks — not to
 * an open level far from the bars (round-3 review: the axis was too compressed to tell the lines apart); the others are listed as
 * outside the framed range. levels: unfinished()._levels; bars: tick bars; vis: indices in view.
 */
export function uaFrame(levels, bars, vis, { near = 4, pad = 2 } = {}) {
  if (!vis.length) return { touching: [], framed: [], outside: [], lo: null, hi: null };
  const first = vis[0], last = vis.at(-1); let bl = Infinity, bh = -Infinity; for (const i of vis) { bl = Math.min(bl, bars[i].low); bh = Math.max(bh, bars[i].high); }
  const touching = levels.filter(x => x.at <= last && (x.at >= first || (x.repairedAt ?? Infinity) >= first));
  const framed = touching.filter(x => x.tick >= bl - near && x.tick <= bh + near), outside = touching.filter(x => !framed.includes(x));
  let lo = bl, hi = bh; for (const x of framed) { lo = Math.min(lo, x.tick); hi = Math.max(hi, x.tick); }
  return { touching, framed, outside, lo: lo - pad, hi: hi + pad, barsLo: bl, barsHi: bh };
}
/**
 * Which of the levels touching the view (uaFrame touching) are on the picture: priced inside the plotted range bottom … top
 * (ticks, as the page drew it) — every one, oldest first; the others are off the picture (round 7 review: in-range levels were
 * listed as outside and the list was capped).
 */
export function uaInFrame(touching, bottom, top) { const inFrame = touching.filter(x => x.tick >= bottom && x.tick <= top); return { inFrame, outside: touching.filter(x => !inFrame.includes(x)) }; }
/** Minimum px per tick for the UA-T look (lines one tick apart must read as two). */
export const UA_MIN_TICK_PX = 8;
async function uaTrackerLook(L) {
  const id = await L.chart(); await L.studies(id, [['uatracker', [['Only levels not yet revisited', false]]]]); await L.zoomBars(id, 14);
  const bars = L.bars1(), u = unfinished(bars, 1);
  // Fewer, wider bars while the frame (bars in view + framed levels) would give < UA_MIN_TICK_PX per tick at about 1.4 × its range.
  let vis = await L.visible(id), fr = uaFrame(u._levels, bars, vis);
  for (let k = 0; k < 10; k++) {
    const r0 = (await L.ui.info(id, false)).rendered, plotH = r0.tickPx * (r0.top - r0.bottom);
    if (plotH / (1.4 * (fr.hi - fr.lo + 2)) >= UA_MIN_TICK_PX || r0.spacing >= 80 || vis.length <= 12) break;
    await L.key(id, '+'); await L.key(id, 'End'); vis = await L.visible(id); fr = uaFrame(u._levels, bars, vis);
  }
  await L.fitPrice(id, fr.lo, fr.hi);
  const shot = await L.shot(id, 'looks-ua-tracker.png');
  // What the picture holds, read back from the page after the screenshot: the bars in view and the plotted price range.
  const r = (await L.ui.info(id, false)).rendered; vis = await L.visible(id); fr = uaFrame(u._levels, bars, vis); const pic = uaInFrame(fr.touching, r.bottom, r.top);
  const txt = x => 'unfinished ' + x.kind + ' ' + L.price(x.tick) + ' from ' + ct(bars[x.at].start) + (x.repairedAt == null ? ' — open (line to the right edge)' : ' — repaired by the ' + ct(bars[x.repairedAt].start) + ' bar (line ends there)');
  return { shot, numbers: ['ST-UNFINISHED rule (V 1): a bar high / low traded on both bid and ask; repaired when a later bar trades beyond it.',
    'Bars in view ' + (vis.length ? ct(bars[vis[0]].start) + ' – ' + ct(bars[vis.at(-1)].start) + ' CT (' + vis.length + ', ' + r.spacing.toFixed(1) + ' px per bar), prices ' + L.price(fr.barsLo) + ' – ' + L.price(fr.barsHi) : 'none') + '; price axis fitted to those bars and the framed levels ' + (fr.lo != null ? L.price(fr.lo) + ' – ' + L.price(fr.hi) + ' (± 2 ticks), ' + (r.tickPx ?? 0).toFixed(1) + ' px per tick (plot ' + L.price(r.bottom) + ' – ' + L.price(r.top) + ')' : '—') + '.',
    'Levels on the picture — every line touching the bars in view and priced inside the plotted range ' + L.price(Math.ceil(r.bottom)) + ' – ' + L.price(Math.floor(r.top)) + ' read from the page (' + pic.inFrame.length + ' of the ' + fr.touching.length + ' touching the view), all of them, oldest first: ' + (pic.inFrame.length ? pic.inFrame.map(txt).join('; ') : 'none') + '.',
    pic.outside.length ? 'Touching the view in time but priced outside the plotted range — off the picture (' + pic.outside.length + '), all of them: ' + pic.outside.map(txt).join('; ') + '.' : 'Every level touching the view is on the picture.',
    'Open at the newest bar: highs ' + u.openHighs.at(-1) + ', lows ' + u.openLows.at(-1) + '.'] };
}
/** Every lower pane's values as the desk's status line shows them (canvas data-pane_<study id>: its outputs at the bar the status line reads, '' = none). */
async function paneStatus(L, id) {
  return L.ui.panel(id).evaluate(el => { const out = []; for (const n of el.querySelectorAll('canvas')) for (const [k, v] of Object.entries(n.dataset)) if (/^pane_/.test(k)) out.push({ key: k.slice(5), values: String(v).split('|').map(x => x === '' ? '—' : x) }); return out; }).catch(() => []);
}
const SHOW_IN_PANE = ['Show (a study of volume, counts or other non-price input is always in a lower pane)', 'pane'];
/** A hover text that is the confluence band's (its members / score), not the bar's own hover details. */
const CONFLUENCE_HOVER = /confluence|VWAP|IB [HL]\b|dev POC|×\d/i;
const CONFLUENCE_NAMES = { vwap: 'VWAP', dpoc: 'dev POC', ibHigh: 'IB H', ibLow: 'IB L' };
const LOOSE = { tolerance: 12, minTypes: 2 }, LOOSE_FIELDS = [['tolerance', 12], ['minTypes', 2]];
/** Every cluster of a confluenceTd result at the newest bar, as text (members with their exact prices; prices of instrument `key`). */
function clusterText(L, c, key = L.primary) {
  const tick = L.exp[key]?.tickSize ?? L.tick, dec = Math.max(0, (String(tick).split('.')[1] || '').length);
  return c._clusters.length ? c._clusters.map(x => L.px(key, x.price) + ' ×' + x.score + (x.confirmed ? ' confirmed' : ' provisional') + ' [' + x.members.map(m => CONFLUENCE_NAMES[m.type] + ' ' + (m.price * tick).toFixed(dec + 2)).join(', ') + ']').join('; ') : 'none';
}
/**
 * Where a confluence band exists when the primary has none at the target (defaults, nor tolerance 12 / 2 types): each instrument's
 * recorded day (primary first) through ST-CONFLUENCE's rule on its 1-minute bars (confluenceTd is causal: bar i's clusters are the
 * newest bar's with the replay at the end of bar i) — defaults first, then tolerance 12 / 2 types; the newest bar with a band,
 * inside RTH preferred, then the session outside RTH (overnight or post-RTH); one outside trading hours only when none is inside (stated).
 * Returns { key, i, bars, settings, opts, phase, fallback, log } or { none, log }.
 */
export function confluencePick(perKey, keyOf) {
  const log = [], outside = [];
  for (const { key, bars } of perKey) { const r = confluencePickOne(key, bars, keyOf, log); if (r?.inside) return { ...r.out, log }; if (r) outside.push(r.out); }
  return confluenceFallback(outside, log);
}
/** One instrument's day for confluencePick: { inside: true, out } (RTH / overnight band), { out } (only outside trading hours) or null; log lines pushed. */
export function confluencePickOne(key, bars, keyOf, log) {
  if (!bars?.length) { log.push(key + ': no prints recorded'); return null; }
  for (const [settings, opts] of [['defaults (tolerance 4, 3 types)', {}], ['tolerance 12, 2 types', LOOSE]]) {
    const c = confluenceTd(bars, keyOf, opts), idx = []; for (let i = 0; i < bars.length; i++) if (c.count[i] > 0) idx.push(i);
    const pick = sessionPick(idx, key, i => [bars[i].start / 1000]);
    log.push(key + ' whole day, ' + settings + ': ' + idx.length + ' of ' + bars.length + ' one-minute bars with a band' + (pick ? '; newest by session preference ' + ct(bars[pick.item].start) + ' CT (' + PHASE_SHORT[pick.phase] + ')' : ''));
    if (!pick) continue;
    const out = { key, i: pick.item, bars, settings, opts, phase: pick.phase, c };
    return pick.phase !== 'closed' ? { inside: true, out } : { out };
  }
  return null;
}
function confluenceFallback(outside, log) {
  if (outside.length) { const o = outside[0], fallback = 'FALLBACK: no confluence band inside trading hours on any instrument — ' + o.key + ' ' + ct(o.bars[o.i].start) + ' CT is outside trading hours'; log.push(fallback); return { ...o, fallback, log }; }
  return { none: true, log };
}
/**
 * Confluence Identifier twice with the same settings: on the price chart (its bands, labelled "×score members") and in a lower
 * pane (its status line: price / score / count / confirmed at the newest bar), the bands' price range in view. When the defaults
 * give no confluence at the newest bar (the replay's tape-only sources rarely meet 3 types within 4 ticks), always a second chart
 * with ST-CONFLUENCE's other setting (tolerance 12, 2 types: looks-confluence-2-tol12-min2.png); when that has none either, a third
 * at an instrument / time of the recorded day where one exists (confluencePick; the replay sought there and back afterwards:
 * looks-confluence-3-scan.png).
 */
async function confluenceLook(L) {
  const keyOf = t => sessionStartUs(t), bars = L.bars1(), base = confluenceTd(bars, keyOf, {}), loose = confluenceTd(bars, keyOf, LOOSE), shots = [];
  const show = async (c, fields, file, { key = L.primary, b = bars, panel = null } = {}) => {
    const j = b.length - 1, id = panel ?? await L.chart({}, { marketId: L.idOf[key] });
    await L.studies(id, [['lib:tdconfluence', fields], ['lib:tdconfluence', [...fields, SHOW_IN_PANE]]]); await L.zoomBars(id, 14); // on the price chart (bands) and the same in a lower pane (its status line)
    if (c._clusters.length) { let lo = Infinity, hi = -Infinity; for (const x of c._clusters) for (const m of x.members) { lo = Math.min(lo, Math.floor(m.price)); hi = Math.max(hi, Math.ceil(m.price)); } lo = Math.min(lo, b[j].close); hi = Math.max(hi, b[j].close); await L.fitPrice(id, lo - 4, hi + 4); }
    // The hover text is read at the newest bar (the one the numbers describe) at the strongest band's price; the screenshot is
    // taken with the pointer parked off the plot (round 7 review: the crosshair tags covered the axis labels and the last-price
    // tag) — only when the hover text names the band (its members; not the bar's own hover details) is a second screenshot with
    // the hover taken (…-hover.png).
    const hoverAt = async () => { const g = await L.ui.geom(id); await L.page.mouse.move(g.x(j), g.y(c.price[j] ?? b[j].close), { steps: 2 }); await sleep(600); };
    await hoverAt();
    const tip = await L.ui.panel(id).evaluate(el => { const t = el.querySelector('.chart-tooltip'); return t && t.style.display !== 'none' ? t.textContent : null; }).catch(() => null);
    shots.push(await L.shot(id, file));
    if (tip && CONFLUENCE_HOVER.test(tip)) { await hoverAt(); shots.push(await L.shot(id, file.replace(/\.png$/, '-hover.png'), { hover: true })); await L.park(); }
    status.push(await paneStatus(L, id));
    return tip;
  };
  const status = [];
  const tips = [await show(base, [], 'looks-confluence.png')];
  const second = !base._clusters.length; if (second) tips.push(await show(loose, LOOSE_FIELDS, 'looks-confluence-2-tol12-min2.png'));
  let scan = null, third = null;
  if (second && !loose._clusters.length) {
    if (String(L.a.looksScan || 'day') === 'target') scan = { none: true, log: ['--looks-scan target: no day scan.'] };
    else {
      // One instrument at a time, its whole-day tape read without the memo and dropped after its bars (12 full days at once: out of memory).
      const log = [], outside = [];
      for (const key of [L.primary, ...L.keys.filter(k => k !== L.primary)]) {
        const tick = L.exp[key]?.tickSize; if (!tick) continue;
        let rows = await L.dayRows(key, L.toUs); const bars = tickBars(timeBars(rows, 60, { tickSize: tick }), tick, rows); rows = null;
        const r = confluencePickOne(key, bars, keyOf, log); if (r?.inside) { scan = { ...r.out, log }; break; } if (r && !outside.length) outside.push(r.out);
      }
      scan ??= confluenceFallback(outside, log);
    }
    if (!scan.none) {
      const { key, i, opts } = scan, tick = L.exp[key].tickSize, held = await L.holdKey(key);
      await L.seekTo(Math.min(L.toUs, scan.bars[i].start + 59e6), [...new Set([L.primary, key])]); // 1 s before the band bar's end: it is the newest bar
      const C = L.clockUs, rows = await L.rowsOf(key, C), b = tickBars(timeBars(rows, 60, { tickSize: tick }), tick, rows), c = confluenceTd(b, keyOf, opts);
      tips.push(await show(c, opts === LOOSE ? LOOSE_FIELDS : [], 'looks-confluence-3-scan.png', { key, b, panel: held }));
      third = { key, C, b, c };
    }
  }
  const line = (c, what, key = L.primary, b = bars) => { const j = b.length - 1; return what + ' at the newest bar ' + ct(b[j].start) + ' CT: count ' + (c.count[j] ?? 0) + (c.price[j] != null ? ', strongest ' + L.px(key, c.price[j]) + ' score ' + c.score[j] + (c.confirmed[j] ? ' confirmed' : ' provisional') : ', no strongest (status line "— / — / 0 / —")') + '; every band (drawn across the session, label "×score members"): ' + clusterText(L, c, key) + '.'; };
  const hover = tips.map((t, k) => (k ? 'chart ' + (k + 1) + ': ' : '') + (t ? '"' + t.replace(/\s+/g, ' ').slice(0, 300) + '"' : 'none')).join('; ');
  return { shot: shots, numbers: [
    'Harness rule (ST-CONFLUENCE, DEFINITIONS#confluence-identifier): levels sorted; from the lowest unassigned take every level ≤ start + tolerance; a band when its members are ≥ minTypes distinct source types; price = members\' mean rounded to the tick; provisional while a member develops (VWAP, developing POC, the IB before its end). Sources a replay of one recording day has: session VWAP, developing POC, RTH IB high / low (60 min). Previous-session, naked-POC, ORP (≥ 20 sessions) and gamma (Schwab) sources are not in it, so the desk lists none of them here.',
    line(base, 'Defaults (tolerance 4, 3 types) — looks-confluence.png'),
    second ? line(loose, 'Tolerance 12, 2 types (no band at the defaults) — looks-confluence-2-tol12-min2.png') : 'The defaults give a band: no second chart.',
    ...(scan ? ['No band on ' + L.primary + ' at the target with either setting: ' + (scan.none ? '**no confluence band found on any instrument all day** (' + scan.log.join(' · ') + ').' : 'day scan — ' + scan.log.join(' · ') + '.')] : []),
    ...(third ? [line(third.c, third.key + ' with the replay at ' + ct(third.C, true) + ' CT, ' + scan.settings + (scan.fallback ? ' (' + scan.fallback + ')' : ' (' + PHASE_TEXT[scan.phase] + ')') + ' — looks-confluence-3-scan.png (back to the target afterwards)', third.key, third.b)] : []),
    'The hover text was read with the pointer on the newest bar (' + ct(bars.at(-1).start) + ' CT on ' + L.primary + (third ? '; ' + ct(third.b.at(-1).start) + ' CT on ' + third.key + ' in looks-confluence-3-scan.png' : '') + ') at the strongest band\'s price (else its close) — the bar the numbers above describe; the screenshots are taken with the pointer parked off the plot, so the lower pane\'s status line reads the newest bar in view (price / score / count / confirmed). Hover text read from the page: ' + hover + (tips.some(t => t && CONFLUENCE_HOVER.test(t)) ? ' (a screenshot with that hover: …-hover.png)' : ' (none names the band: no hover screenshot)') + ' (this build lists the members in the band label; a hover list is DEFINITIONS\' wording).',
    'Lower pane status values read from the page (canvas pane_ hook: price / score / count / confirmed of the bar the status line reads): ' + status.map((x, k) => (k ? 'chart ' + (k + 1) + ': ' : '') + (x.length ? x.map(p => p.values.join(' / ')).join('; ') : 'not read')).join('; ') + '.'] };
}
const IMPORTANT_NAMES = { pdh: 'PDH', pdl: 'PDL', pdc: 'PDC', ppoc: 'pPOC', pvah: 'pVAH', pval: 'pVAL', open: 'OPEN', high: 'H', low: 'L', onh: 'ONH', onl: 'ONL' };
/**
 * The DOM view for a set of level ticks on a ladder of `rows` rows: the window of `rows` consecutive ticks holding the most levels
 * (ties: the one whose middle is nearest `last`), as { centre (its middle tick), count, from, to }.
 */
export function domWindow(ticks, rows, last = null, must = null) {
  const xs = [...ticks].sort((a, b) => a - b); let best = null;
  for (let i = 0; i < xs.length; i++) {
    let j = i; while (j + 1 < xs.length && xs[j + 1] - xs[i] < rows) j++;
    if (must && !must(xs.slice(i, j + 1))) continue; // (a window's levels only grow with its end: the widest from each start is enough)
    const count = j - i + 1, from = xs[i], to = xs[j], centre = Math.round((from + to) / 2), dist = last == null ? 0 : Math.abs(centre - last);
    if (!best || count > best.count || (count === best.count && dist < best.dist)) best = { centre, count, from, to, dist };
  }
  if (!best) return null; const { dist, ...out } = best; void dist; return out;
}
/** Prior-session Important Levels (the previous session's high / low / close, POC, VAH, VAL). */
export const PRIOR_LEVELS = new Set(['PDH', 'PDL', 'PDC', 'pPOC', 'pVAH', 'pVAL']);
/**
 * The DOM views for Important Levels lv ([[name, tick]]) on a ladder of `rows` rows (round 7 review: the DOM showed only current
 * levels): one window holding a prior-session level and a current one (the most levels; domWindow) when the ladder can hold
 * both; else the window with the most levels and a second one holding the most prior-session levels. No prior level: the window
 * with the most levels. Returns [{ centre, count, from, to, why }].
 */
export function domImportantViews(lv, rows, last = null) {
  const prior = new Set(lv.filter(([n]) => PRIOR_LEVELS.has(n)).map(x => x[1])), cur = new Set(lv.filter(([n]) => !PRIOR_LEVELS.has(n)).map(x => x[1]));
  const ticks = [...new Set(lv.map(x => x[1]))];
  if (!ticks.length) return [];
  if (!prior.size || !cur.size) return [{ ...domWindow(ticks, rows, last), why: prior.size ? 'prior-session levels only' : 'no prior-session level' }];
  const mixed = domWindow(ticks, rows, last, w => w.some(k => prior.has(k)) && w.some(k => cur.has(k)));
  if (mixed) return [{ ...mixed, why: 'prior-session and current levels together' }];
  return [{ ...domWindow(ticks, rows, last), why: 'the most levels (no window of the ladder holds a prior-session and a current level together)' }, { ...domWindow([...prior], rows, last), why: 'the most prior-session levels' }];
}
/**
 * Important Levels with session H / L and overnight H / L on, on a chart beside a DOM whose Important Levels column has the same
 * set (DOM catalog: H / L and ONH / ONL on; prior and open are its defaults), on a replay that holds the previous session
 * (charts2 twoSession: the primary from its previous recorded session to the target) — the run's replay opens only the recording
 * day (from 00:00 UTC), which holds no earlier session ("levels: prior session not loaded"). The chart's price axis is fitted to
 * every expected level (± 3 ticks); the DOM is centred on the window of its rows holding the most levels (domWindow); the levels
 * in each view are read back and listed (round-3 review: only PDL was inside both views).
 */
async function domImportantLook(L) {
  const two = await twoSession(L).catch(e => { L.twoWhy = String(e.message || e); return null; }), why = L.twoWhy;
  const marketId = two ? two.id : L.pid, rows = two ? two.rows : L.rows, clock = two ? two.at : L.atUs;
  try {
    const id = await L.chart({}, { marketId }); // the market's page clock follows once a panel shows it
    if (two) { await waitFor(async () => { const st = await L.ui.store(two.id); return st?.ready && st.replayAt?.clockUs === two.at; }, { timeoutMs: 600_000, what: 'two-session replay at the target' }); await L.ui.show(id); } await L.studies(id, [['lib:tdimportant', [['Session high / low so far (1 = on, 0 = off)', 1], ['Overnight high / low (before the RTH open) (1 = on, 0 = off)', 1]]]]); await L.zoomBars(id, 14);
    const dom = await L.panel('dom', { marketId, columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'important', 'volume'] }, { ref: id, dir: 'right' }); await L.ui.show(dom); await sleep(600);
    await L.ui.panel(dom).locator('button[title="Columns and settings"]').click(); await (await L.ui.menuItem('Catalog: big trades, signals, strips…')).click();
    await L.ui.fill([['Important Levels column: session high / low so far (H / L)', true], ['Important Levels: overnight high / low (ONH / ONL)', true]]); await L.ui.button('Save'); await sleep(900);
    const bars = tickBars(timeBars(rows, 60, { tickSize: L.tick }), L.tick, rows), j = bars.length - 1, o = importantLevels(bars, t => sessionStartUs(t), { hl: 1, on: 1 }), last = bars[j].close;
    const lv = Object.entries(o).filter(([, v]) => v[j] != null).map(([k, v]) => [IMPORTANT_NAMES[k], v[j]]);
    // The chart: price fitted to every expected level (± 3 ticks); the DOM (fixed row height): centred on the window of its rows
    // holding the most levels (domWindow). Which levels each view shows is read back and listed.
    // The DOM: one view holding a prior-session and a current level, else a second DOM screenshot for the prior levels (domImportantViews; 4 rows of margin for the centring).
    const ticks = lv.map(x => x[1]); let r = null, tLo = null, tHi = null; const d0 = await L.ui.data(dom, 'dom').catch(() => null), ladder = d0?.rows || 30;
    for (const k of ticks) { tLo = tLo == null ? k : Math.min(tLo, k); tHi = tHi == null ? k : Math.max(tHi, k); }
    if (ticks.length) r = await L.fitPrice(id, tLo - 3, tHi + 3);
    const views = domImportantViews(lv, Math.max(4, ladder - 4), last), shots = [], domViews = [];
    for (const [k, w] of (views.length ? views : [null]).entries()) {
      if (w) await L.domCentre(dom, w.centre);
      const name = k ? 'looks-dom-important-' + (k + 1) + '-prior.png' : 'looks-dom-important.png';
      shots.push(await L.shot(k ? dom : [id, dom], name)); domViews.push({ name, w, d: await L.ui.data(dom, 'dom').catch(() => null) });
    }
    const d = domViews[0].d; // the DOM column read below
    const atRow = new Map(); for (const [n, k] of lv) atRow.set(k, (atRow.get(k) ? atRow.get(k) + ' ' : '') + n);
    r = (await L.ui.info(id, false)).rendered;
    const isPrior = ([n]) => PRIOR_LEVELS.has(n), rowsOf = dd => dd?.rows ? lv.filter(([, k]) => k <= dd.top && k > dd.top - dd.rows) : [];
    const inChart = lv.filter(([, k]) => k <= r.top && k >= r.bottom);
    const names = xs => xs.length ? xs.map(([n, k]) => n + ' ' + L.price(k)).join(', ') : 'none';
    const priorText = xs => { const p = xs.filter(isPrior); return lv.some(isPrior) ? ' — prior-session levels in this view: ' + (p.length ? names(p) : '**none**') : ''; };
    return { shot: shots, numbers: [
      two ? 'Replay: the primary from its previous recorded session (opened ' + tradingDateOf(two.prevSes) + ' trading date, ' + ct(two.prevSes, true) + ' CT, ' + two.prev.length + ' prints) to the target ' + ct(two.at, true) + ' CT (charts2 twoSession). The run\'s own replay opens only the recording day ' + L.day + ' from 00:00 UTC (19:00 CT the evening before): no earlier session and not the current session\'s first two hours — why the DOM footer said "levels: prior session not loaded" on 2026-10-23.' : 'No earlier session: ' + (why || 'none recorded') + '. The run\'s replay opens only the recording day from 00:00 UTC, so the prior levels stay "—" and the DOM footer says "levels: prior session not loaded".',
      'Expected levels at the newest bar ' + ct(bars[j].start) + ' CT (ST-IMPORTANT rule, chart study and DOM column with the same set): ' + (lv.length ? [...atRow].sort((a, b) => b[0] - a[0]).map(([k, n]) => n + ' ' + L.price(k)).join(', ') : 'none') + '; last ' + L.price(last) + '.',
      lv.length ? 'Chart (looks-dom-important.png, left): price fitted to the levels\' range ' + L.price(tLo) + ' – ' + L.price(tHi) + ' ± 3 ticks (plot ' + L.price(r.bottom) + ' – ' + L.price(r.top) + '); levels in view (' + inChart.length + ' of ' + lv.length + '): ' + names(inChart) + priorText(inChart) + '.' : 'No level available: nothing to frame.',
      ...(lv.length ? domViews.map(({ name, w, d: dd }, k) => { const inV = rowsOf(dd); return 'DOM ' + (k ? 'second screenshot ' + name : '(' + name + ', right)') + ' (' + (dd?.rows ?? '?') + ' rows' + (dd?.rows ? ', ' + L.price(dd.top - dd.rows + 1) + ' – ' + L.price(dd.top) : '') + '): centred on ' + (w ? L.price(w.centre) + ', the middle of the window with ' + w.why + ' (' + w.count + ' level price(s))' : '—') + '; levels in its rows (' + inV.length + ' of ' + lv.length + '): ' + names(inV) + priorText(inV) + (k === domViews.length - 1 && inV.length < lv.length && domViews.length === 1 ? '; not in the DOM\'s rows (range wider than the ladder): ' + names(lv.filter(x => !inV.includes(x))) : '') + '.'; }) : []),
      lv.length ? 'The DOM Lvls column should mark each level on its row, as the chart\'s lines.' + (lv.some(isPrior) ? '' : ' No prior-session level is available on this replay, so prior levels cannot be judged here (run --day 2026-10-23).') : '',
      'The DOM column read from the page (desk, for reference): ' + (d?.important ? JSON.stringify(d.important.values) + (d.important.priorLoaded === false ? ' — "prior session not loaded"' : '') : 'not drawn') + '.'] };
  } finally {
    await L.closeAll().catch(() => {});
    if (two) { await request(L.page, 'replay', { id: two.id, action: 'close' }).catch(() => {}); await closeTwo(L).catch(() => {}); L.changes?.replays?.add?.(two.group); L.two = undefined; } // run.mjs's restore closes it again if still open
  }
}
/**
 * DOM VP column once per setting (catalog): plain, split sell / buy / no side, no-side left out, % of the session — the ladder
 * centred on the price with no-side volume nearest the last price, so "leave out" visibly changes a row (or stated: none).
 */
async function domVolumeLook(L) {
  const per = new Map(); let total = 0; for (const r of L.rows) { if (r.t < L.sessionUs) continue; const k = toTick(r.price, L.tick), x = per.get(k) || [0, 0, 0]; x[r.side > 0 ? 1 : r.side < 0 ? 0 : 2] += r.size; per.set(k, x); total += r.size; }
  const last = toTick(L.rows.at(-1).price, L.tick); let sides = 0, noSide = 0, centre = null;
  for (const [k, x] of per) { sides += x[0] + x[1]; noSide += x[2]; if (x[2] > 0 && (centre == null || Math.abs(k - last) < Math.abs(centre - last))) centre = k; }
  const dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume'] }); await L.ui.show(dom); await sleep(600);
  if (centre != null) await L.domCentre(dom, centre);
  const settings = [['1-plain', [['VP column: colour', 'plain'], ['VP column: no-side volume', 'include'], ['VP column: units', 'contracts']]], ['2-side', [['VP column: colour', 'side']]], ['3-no-side-out', [['VP column: colour', 'plain'], ['VP column: no-side volume', 'exclude']]], ['4-percent', [['VP column: no-side volume', 'include'], ['VP column: units', 'percent']]]];
  const shots = [];
  for (const [name, fields] of settings) {
    await L.ui.panel(dom).locator('button[title="Columns and settings"]').click(); await (await L.ui.menuItem('Catalog: big trades, signals, strips…')).click();
    await L.ui.fill(fields); await L.ui.button('Save'); await sleep(900);
    shots.push(await L.shot(dom, 'looks-dom-volume-' + name + '.png'));
  }
  const mid = centre ?? last, withNoSide = [...per].filter(([, x]) => x[2] > 0).sort((a, b) => Math.abs(a[0] - last) - Math.abs(b[0] - last)).slice(0, 8);
  return { shot: shots, numbers: ['Session volume ' + total + ' (sell + buy ' + sides + ', no side ' + noSide + '); last ' + L.price(last) + '.',
    centre != null ? 'The ladder is centred on ' + L.price(centre) + ', the price with no-side volume nearest the last price (follow off), so "no-side volume: leave out" (3) shows smaller totals there than plain (1). Prices with no-side volume nearest the last: ' + withNoSide.map(([k, x]) => L.price(k) + ' (' + x[2] + ')').join(', ') + '.' : 'No no-side (unknown aggressor) prints in the session up to the target: "leave out" cannot change any row (screenshots 1 and 3 equal by definition).',
    'Per price [sell / buy / no side] → plain total · without no side · % of the session (total; without no side: of sell + buy):',
    ...[3, 2, 1, 0, -1, -2, -3].map(d => { const k = mid + d, x = per.get(k) || [0, 0, 0], v = x[0] + x[1] + x[2]; return L.price(k) + ': [' + x.join(' / ') + '] → ' + v + ' · ' + (x[0] + x[1]) + ' · ' + (total ? (100 * v / total).toFixed(1) : '—') + ' % / ' + (sides ? (100 * (x[0] + x[1]) / sides).toFixed(1) : '—') + ' %'; })] };
}
/** The desk's stored default theme (theme.ts ACTIVE_KEY: what every window — main and pop-outs — applies on load and on 'storage'). */
const ACTIVE_THEME = 'tradedesk.desk.theme.active.v1', DEFAULT_THEME = 'Deep Dark';
/** The theme this page shows (documentElement data-theme) and the stored default (raw localStorage value; null = never set). */
export async function themeState(page) { return page.evaluate(k => { let stored = null; try { stored = localStorage.getItem(k); } catch { /* none */ } return { applied: document.documentElement.dataset.theme || null, stored }; }, ACTIVE_THEME); }
/** Options → Skin / theme settings…, pick `name`, press `button` ('Set as default': every window; 'Apply': this page only). */
async function themeDialog(L, name, button) {
  await L.page.locator('header.menubar button.menu-btn', { hasText: /^Options$/ }).click(); await (await L.ui.menuItem('Skin / theme settings…')).click();
  const m = L.ui.modal(); await m.waitFor({ timeout: 10_000 });
  try { await m.locator('.pick-top select').selectOption(name, { timeout: 5_000 }); } catch (e) { await L.ui.button('Cancel').catch(() => {}); throw e; }
  await L.ui.button(button); await sleep(1200);
}
/**
 * Back to the theme state of `before` (themeState): the user's default picked again through the dialog and "Set as default"
 * (every window); a key that was not stored before is removed again (exactly as before); a page-only theme re-applied ("Apply").
 * Returns { after, how }.
 */
export async function restoreTheme(L, before) {
  const want = before.stored || DEFAULT_THEME, how = [];
  try { await themeDialog(L, want, 'Set as default'); how.push('"' + want + '" picked and Set as default'); }
  catch (e) { await L.page.evaluate(([k, v]) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* none */ } }, [ACTIVE_THEME, before.stored]); how.push('"' + want + '" not in the theme list (' + String(e.message || e).split('\n')[0].slice(0, 120) + '): stored value written back'); }
  if (before.stored == null) { await L.page.evaluate(k => { try { localStorage.removeItem(k); } catch { /* none */ } }, ACTIVE_THEME); how.push('the default key removed again (it was never set)'); }
  if (before.applied && before.applied !== want) { await themeDialog(L, before.applied, 'Apply').then(() => how.push('"' + before.applied + '" re-applied for this page'), () => how.push('"' + before.applied + '" could not be re-applied')); }
  return { after: await themeState(L.page), how: how.join('; ') };
}
/**
 * High Contrast set as the default theme ("Set as default": applied in every window — main and pop-outs; "Apply" is this page
 * only and leaves pop-outs on the user's theme, so it cannot show "a pop-out legible"); the chart beside a DOM, then the chart
 * popped out into its own window (screenshot) and returned; the user's theme restored afterwards (LOOKS-RESTORE compares it).
 */
async function highContrastLook(L) {
  const before = await themeState(L.page);
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 } }), dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume'] }, { ref: id, dir: 'right' });
  await L.ui.show(dom);
  const cssVars = pg => pg.evaluate(() => { const st = getComputedStyle(document.documentElement); return { theme: document.documentElement.dataset.theme || null, chartBg: st.getPropertyValue('--chartBg').trim(), text: st.getPropertyValue('--text').trim(), panelBg: st.getPropertyValue('--panelBg').trim() }; });
  let vars = null, pop = null, popVars = null, popNote = '', restored = null; const shots = [];
  try {
    await themeDialog(L, 'High Contrast', 'Set as default');
    await L.ui.activate(id); await sleep(400);
    vars = await cssVars(L.page); shots.push(await L.shot([id, dom], 'looks-F19.05-high-contrast.png'));
    // The pop-out: the chart in its own window (the desk's Pop out), screenshot of that window, then closed (the panel returns).
    try {
      const n = L.context.pages().length;
      await L.page.evaluate(id => window.tradedesk.workspace.popout(id), id);
      await waitFor(async () => L.context.pages().length > n, { timeoutMs: 20_000, what: 'pop-out window' });
      pop = L.context.pages().at(-1); await pop.waitForLoadState('domcontentloaded').catch(() => {}); await pop.bringToFront().catch(() => {}); await sleep(3000);
      popVars = await cssVars(pop).catch(() => null);
      await pop.screenshot({ path: join(L.dir, 'screens', 'looks-F19.05-high-contrast-popout.png') }); shots.push('screens/looks-F19.05-high-contrast-popout.png');
    } catch (e) { popNote = ' — pop-out not captured: ' + String(e.message || e).slice(0, 200); }
    finally { if (pop) { await pop.close().catch(() => {}); await L.page.bringToFront().catch(() => {}); await sleep(1500); } }
  } finally { restored = await restoreTheme(L, before).catch(e => ({ after: null, how: 'restore failed: ' + String(e.message || e).slice(0, 200) })); }
  const same = restored?.after && restored.after.applied === before.applied && restored.after.stored === before.stored;
  return { shot: shots, numbers: ['Theme variables applied (main window): ' + JSON.stringify(vars) + ' (High Contrast: chartBg #000000, text #ffffff, panelBg #000000; PL-THEME checks them in a pop-out too).',
    'Pop-out window (the 5-minute chart, Pop out), opened after "Set as default" so it applies High Contrast itself: ' + (popVars ? JSON.stringify(popVars) + ' → looks-F19.05-high-contrast-popout.png' : 'not captured') + popNote + '. A headless run may not paint a pop-out (no visible window for its animation frames); the desk run is headed.',
    'User theme before: page "' + before.applied + '", stored default ' + JSON.stringify(before.stored) + '; restored: ' + (restored?.how || '—') + ' → page "' + (restored?.after?.applied ?? '?') + '", stored ' + JSON.stringify(restored?.after?.stored ?? null) + (same ? ' (as before)' : ' — **differs from before**') + '.'] };
}

// ---- suite --------------------------------------------------------------------------------------------------------------------
/** Run the looks on run.mjs's open replay; writes looks.md into the run folder. */
export async function run(ctx) {
  const L = new Looks(ctx), only = ctx.a.looks ? String(ctx.a.looks).split(',').map(s => s.trim()) : null;
  const hostsBefore = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]), themeBefore = await themeState(ctx.page).catch(() => null);
  console.log('[looks] ' + LOOKS.length + ' looks on ' + ctx.primary + ' at ' + new Date(ctx.atUs / 1000).toISOString());
  for (const look of LOOKS) {
    if (only && !only.some(o => o.toLowerCase() === look.id.toLowerCase() || look.rows.some(r => r.toLowerCase() === o.toLowerCase()))) continue;
    const base = { id: 'LOOK ' + look.id, rows: look.rows, instrument: ctx.primary, suite: 'looks', view: look.what, lookFor: look.lookFor };
    try {
      const r = await look.fn(L);
      const entry = { ...base, status: 'LOOK', screenshot: r.shot, numbers: r.numbers, note: 'screenshot for the PM: never PASS — the PM decides' };
      L.entries.push(entry); ctx.push(entry); console.log('[looks] ' + look.id + ' → ' + [].concat(r.shot).join(', '));
    } catch (e) {
      const entry = { ...base, status: 'FAIL', error: String(e.stack || e).slice(0, 800), note: 'the view could not be set up: no screenshot' };
      L.entries.push(entry); ctx.push(entry); console.error('[looks] ' + look.id + ' FAIL: ' + String(e.message || e).slice(0, 300));
    }
    await L.closeAll().catch(() => {});
    await L.restoreClock().catch(e => console.error('[looks] seek back to the target failed: ' + String(e.message || e)));
    for (const k of [...(L.rowsMemo?.keys() || [])]) if (!k.endsWith('@' + L.atUs)) L.rowsMemo.delete(k); // tapes read past the target (seeks) are not kept across looks
  }
  const hosts = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]), left = hosts.filter(h => !hostsBefore.includes(h)), clock = (await L.ui.store(L.pid))?.replayAt?.clockUs;
  const themeAfter = await themeState(ctx.page).catch(() => null), themeSame = JSON.stringify(themeAfter) === JSON.stringify(themeBefore);
  ctx.push({ id: 'LOOKS-RESTORE', rows: [], instrument: null, suite: 'looks', status: !left.length && clock === ctx.atUs && themeSame ? 'PASS' : 'FAIL', panelsLeft: left, replayClock: { shown: clock, expected: ctx.atUs }, theme: { before: themeBefore, after: themeAfter } });
  await writeFile(join(ctx.dir, 'looks.md'), looksMarkdown(ctx, L.entries));
  console.log('[looks] ' + join(ctx.dir, 'looks.md'));
}

export function looksMarkdown(ctx, entries) {
  const out = ['# Looks — ' + ctx.label + ' run', '', ctx.label === 'desk' ? 'Run on Kevin\'s desk: the screenshots are of the desk on the recording.' : '**OFFLINE HARNESS CHECK — NOT ACCEPTANCE** (container / synthetic data): the screenshots show the harness works, not the desk on the recording.', '',
    '- Recording ' + ctx.day + ' / ' + ctx.source + ', target ' + new Date(ctx.atUs / 1000).toISOString() + ' (' + ct(ctx.atUs, true) + ' CT), primary ' + ctx.primary,
    '- Every entry is status **LOOK** (never PASS): open the screenshot, compare it with "Look for" and the numbers, and decide. Numbers are re-derived from the recording files by the harness (scripts/acceptance/lib, checks/studies.mjs), never by desk code. Prices in price units, times in exchange time (CT).', ''];
  for (const e of entries) {
    out.push('## ' + e.id.replace(/^LOOK /, '') + ' — ' + e.rows.join(', '), '');
    if (e.status === 'FAIL') { out.push('**FAIL — the view could not be set up (no screenshot):** `' + String(e.error).split('\n')[0] + '`', ''); continue; }
    for (const s of [].concat(e.screenshot)) out.push('![' + s + '](' + s + ')', '');
    out.push('- **Screenshot:** ' + [].concat(e.screenshot).map(s => '`' + s + '`').join(', '), '- **View:** ' + e.view, '- **Look for:**', ...e.lookFor.map(x => '  - ' + x), '- **Numbers (harness):**', ...e.numbers.map(x => '  - ' + x), '- **Status:** LOOK — the PM decides', '');
  }
  return out.join('\n') + '\n';
}

export const SUITE = { name: 'looks', run };
