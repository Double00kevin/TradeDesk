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
// is FAIL with the error (no screenshot). Everything opened is closed again (LOOKS-RESTORE); the theme applied for the High
// Contrast look is this page session only ("Apply"), and run.mjs's restore reloads the page.
//
//   node scripts/acceptance/run.mjs --suite looks [--looks F07.01,E04,dom-volume,…] (look ids or PROJECT rows) [--day 2026-10-23] [--at "…"] [--channel chrome]
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { sleep, waitFor, hook } from '../lib/browser.mjs';
import { ChartUI } from '../lib/chart-ui.mjs';
import { timeBars, sessionStartUs, toTick, zoneParts, valueArea, tpoProfile } from '../lib/expect.mjs';
import { sameDayAt } from '../lib/expect-charts.mjs';
import { paceEvents } from '../lib/expect-charts2.mjs';
import { streamRecords, signalsFrom } from '../lib/flow-expect.mjs';
import { tickBars, zigzagOf, deltaPct, confluenceTd, unfinished, wallThreshold, bestOfLevels, regimeMinutes } from '../lib/expect-studies.mjs';
import { heatSamples, restarts, appliedAt, reloadThresholdOf, trackerOf, stopSpotterOf, importantLevels } from './studies.mjs';

const TPO_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const pad = x => String(x).padStart(2, '0');
/** Exchange (Chicago) time HH:MM[:SS] of µs. */
const ct = (us, sec = false) => { if (us == null) return '—'; const p = zoneParts(us); return pad(p.h) + ':' + pad(p.mi) + (sec ? ':' + pad(p.s) : ''); };
/** DEFINITIONS#on-candle-stats number format: ≥ 1,000 in k with one decimal. */
const kfmt = v => v == null ? '—' : Math.abs(v) >= 1000 ? (Math.round(Math.abs(v) / 100) / 10).toFixed(1) + 'k' : String(Math.abs(v));

class Looks {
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
   * Show prices lo … hi (ticks) in the plot: the wheel over the price axis at the plot's middle zooms the price scale out until the
   * plot spans 1.25 × the range, then ↑ / ↓ (a tenth of the plot each, docs/CHART.md#navigation) pan it in. Auto scale turns off.
   */
  async fitPrice(id, lo, hi) {
    for (let k = 0; k < 60; k++) {
      const g = await this.ui.geom(id), r = g.r; if (r.top >= hi && r.bottom <= lo) break;
      const before = await this.ui.draws(id);
      if (r.top - r.bottom < 1.25 * (hi - lo + 2)) { await this.page.mouse.move(g.box.x + g.plotW + 30, g.y((r.top + r.bottom) / 2)); await this.page.mouse.wheel(0, 100); }
      else { await this.ui.focusPlot(id); await this.page.keyboard.press(r.top < hi ? 'ArrowUp' : 'ArrowDown'); }
      await this.ui.redrawn(id, before, { timeoutMs: 10_000, settleMs: 60 }).catch(() => null);
    }
    await this.page.mouse.move(2, 2); await sleep(300); return (await this.ui.info(id, false)).rendered;
  }
  async key(id, k) { const before = await this.ui.draws(id); await this.ui.focusPlot(id); await this.page.keyboard.press(k); await this.ui.redrawn(id, before, { timeoutMs: 10_000, settleMs: 80 }).catch(() => null); }
  /** Indices of the bars wholly inside the plot (newest last). */
  async visible(id) { const g = await this.ui.geom(id), out = []; for (let i = g.r.bars - 1; i >= 0; i--) { const x = g.x(i); if (x + g.r.spacing / 2 > g.box.x + g.plotW) continue; if (x - g.r.spacing / 2 < g.box.x) break; out.unshift(i); } return out; }
  /** Screenshot of one panel, or of the smallest box holding several (side-by-side looks). */
  async shot(ids, name) {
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
  /** Wall thresholds and the levels at or above them within 10 ticks of the same side's best at the newest evaluated second. */
  async walls() {
    const { atSec } = await this.book(); if (!atSec) return null;
    const lv = atSec.levels, { bb, ba } = bestOfLevels(lv), out = { second: atSec.t * 1000, bestBid: bb, bestAsk: ba, sides: [] };
    for (const [side, name, best] of [[0, 'bid', bb], [1, 'ask', ba]]) {
      const thr = wallThreshold(lv, side), cand = thr == null || best == null ? [] : [...lv].filter(([k, l]) => l[side] >= thr && Math.abs(k - best) <= 10).map(([k, l]) => [k, l[side]]).sort((a, b) => b[0] - a[0]);
      out.sides.push({ side: name, threshold: thr, candidates: cand });
    }
    return out;
  }
}

// ---- the looks ------------------------------------------------------------------------------------------------------------------
/** Each: id, PROJECT rows, screenshot file, what to look for (quoted), and the function that sets up the view and returns numbers. */
export const LOOKS = [
  { id: 'F07.01', rows: ['F07.01'], file: 'looks-F07.01-drawings.png', what: 'the 14 drawing tools on a 5-minute ESZ6 chart (tape bars), zoomed to ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE F07.01: "each type drawn as named (handle drag is DRAW-HANDLE)."', 'Pass: "Anchors on bars and whole ticks; undo exact." (anchors and levels: DRAW-TYPES)'], fn: drawingsLook },
  { id: 'F07.04', rows: ['F07.04'], file: 'looks-F07.04-crosshair.png', what: 'two ESZ6 charts and an NQ chart in link group blue, the pointer on the top chart',
    lookFor: ['ACCEPTANCE F07.04: "Look once with real windows: the linked line on the other chart (values are CH-CROSSHAIR)."', 'Pass: "Linked line only on same instrument." (the NQ chart: the time line only, no price line)'], fn: crosshairLook },
  { id: 'F09.06', rows: ['F09.06'], file: 'looks-F09.06-tpo-letters.png', what: 'TPO column RTH, 10-minute periods, split, Display letters; price axis zoomed to ≥ 12 px rows at the TPO POC',
    lookFor: ['ACCEPTANCE F09.06: "letters drawn (blocks are probed by LOOK-TPO-SPLIT)."', 'STUDIES TPO Display: "Letters: one letter per period at each price, in period order; the POC row in the POC colour" — the column label must not say "zoom" (rows < 9 px fall back to blocks: docs/CHART.md)'], fn: tpoLettersLook },
  { id: 'F13.03', rows: ['F13.03', 'E15'], file: 'looks-F13.03-reload.png', what: 'TD Reload (lib:tdreload, defaults) on a 1-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE F13.03: "TD Reload bands at 11:58 vs DEFINITIONS#td-reload (visual; threshold and counts automated)."', 'DEFINITIONS td-reload Drawn: "a band across the level from confirmation to end, labelled with reload count and pulled/consumed totals"; Band: "confirmed at the reload that brings the level\'s reloads within the band window to the band count" (2 in 60 s); ends "when price trades 2 ticks through it, or when no reload occurs for a band window"'], fn: reloadLook },
  { id: 'F13.05', rows: ['F13.05', 'F08.07', 'E11'], file: 'looks-F13.05-wall-dom.png', what: 'TD Wall (lib:tdwall, defaults) on a 1-minute chart beside a DOM with the TD column',
    lookFor: ['ACCEPTANCE F13.05: "TD Wall on the DOM TD column at 11:58: W rows = the chart\'s walls (absorption and thresholds automated)."', 'DEFINITIONS td-wall Drawn: "DOM: the row outlined while active"; DOM TD column: "W confirmed TD Wall (w candidate)". F08.07 / E11: the TD Wall part is this look; TD ORP projections need ≥ 20 sessions of minute history (live, group 1)'], fn: wallDomLook },
  { id: 'E10', rows: ['E10'], file: 'looks-E10-wall.png', what: 'TD Wall (lib:tdwall, defaults) on a 1-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE E10: "TD Wall bands at 11:58: states held / broken / pulled vs DEFINITIONS#td-wall (visual; thresholds automated)."', 'DEFINITIONS td-wall Drawn: "a horizontal band at the wall price from confirmation to its end, thickness by peak size, label with absorbed ratio and end state"; States: "Candidate (provisional, hollow) → confirmed → held / broken / pulled / expired"'], fn: wallLook },
  { id: 'E04', rows: ['E04'], file: 'looks-E04-swing-hover.png', what: 'session volume profiles, layout Swing legs (Zig Zag 20 ticks), 1-minute chart; the pointer on the newest completed leg\'s profile at its POC',
    lookFor: ['ACCEPTANCE E04: "Hover a completed swing leg: its note names both swings and their confirming bars (visual)."', 'DEFINITIONS e04 item 1: "Each swing\'s confirmation time and the confirming bar … the developing leg outlined dashed until its end swing is confirmed"'], fn: swingLook },
  { id: 'E08', rows: ['E08'], file: 'looks-E08-pace.png', what: 'TD Pace & Pressure (lib:tdpace, defaults) on a 5-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE E08: "Acceleration / slowdown / exhaustion marks vs DEFINITIONS#td-pace on the desk replay (events need the 30-min baseline)."', 'DEFINITIONS td-pace Drawn: "▲/▼ acceleration, ◇ slowdown, ✕ exhaustion at the bar containing the event time; pressure/absorption levels as horizontal lines from confirmation to invalidation, absorption dashed"'], fn: paceLook },
  { id: 'E18', rows: ['E18', 'Flow: Stop Spotter'], file: 'looks-E18-stop-spotter.png', what: 'MBO panel (Stop Spotter list) beside a 1-minute chart in the same link group (the panel\'s swing-point pools, DEFINITIONS R12)',
    lookFor: ['ACCEPTANCE E18: "MBO panel Stop Spotter at 11:58: each entry is a stop-run sweep of FL-SIG-SWEEPS (pools per definition)."', 'DEFINITIONS stop-spotter: "trades ≥ 1 tick beyond a pool level (within 2 ticks of it at the sweep\'s start) and its size ≥ the 95th percentile of the session\'s sweep sizes so far (C8, minimum 20 sweeps)"; label "pool name and outcome" (run continued / reversed at +30 s)'], fn: stopSpotterLook },
  { id: 'E20', rows: ['E20'], file: 'looks-E20-regime.png', what: 'heatmap chart (preset) with the Bid/ask spread and Book speed panes; the TD Regime strip under the price plot',
    lookFor: ['ACCEPTANCE E20: "Regime strip at 11:58: the class sequence vs DEFINITIONS#td-liquidity-regime (no independent TD Regime yet)."', 'DEFINITIONS: "a coloured strip along the bottom of the chart/heatmap, one cell per minute, label in the status bar"; "A new class becomes the regime only after 2 consecutive completed minutes meet it"'], fn: regimeLook },
  { id: 'delta-pct', rows: ['Flow: Delta % Highlight'], file: 'looks-delta-pct.png', what: 'Delta % Highlight (lib:tddeltapct, T 25, labels on) on a 1-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE: "Look: highlighted bars marked ▲ / ▼ with the value."', 'DEFINITIONS delta-pct-highlight: "Highlighted when |Δ%| ≥ T (default 25) … (▲ under the low for buying, ▼ over the high for selling) with the value; the forming bar hollow"'], fn: deltaPctLook },
  { id: 'candle-stats', rows: ['Flow: On Candle Stats'], file: 'looks-candle-stats.png', what: 'On Candle Stats (lib:tdcandlestats, defaults: volume and delta above the bar) on a 1-minute chart, ≥ 100 px per bar (room for the text)',
    lookFor: ['ACCEPTANCE: "Look: the written numbers at the candles (k format, signed delta)."', 'DEFINITIONS on-candle-stats: "Numbers ≥ 1,000 shown in k with one decimal; delta and Δ% signed; unknown \'—\'" (example "V 1.2k · Δ +60")'], fn: candleStatsLook },
  { id: 'annotations', rows: ['Flow: Annotations Overlay'], file: 'looks-annotations.png', what: 'Annotations Overlay (lib:tdnotes) with one note 12 bars back at that bar\'s close and one before the loaded bars, 1-minute chart',
    lookFor: ['ACCEPTANCE: "Look: the note drawn at its bar and price."', 'DEFINITIONS annotations-overlay: "each placed at the bar its time falls in … notes before the loaded bars are counted, not drawn"'], fn: notesLook },
  { id: 'text', rows: ['Flow: Text on Chart'], file: 'looks-text.png', what: 'Text on Chart (lib:tdtext) "ACC text" pinned 8 ticks above the newest close, line to the right edge on, 1-minute chart',
    lookFor: ['ACCEPTANCE: "Look: the text drawn at its price."', 'DEFINITIONS text-on-chart: "One text pinned to a price (0 = the newest close) at the newest bar … optionally with a line to the right edge"'], fn: textLook },
  { id: 'dom-volume', rows: ['DOM: Volume'], file: 'looks-dom-volume-<n>-<setting>.png', what: 'DOM with the VP (Volume) column, once per VP setting (DOM catalog dialog): plain, split sell / buy / no side, no-side left out, % of the session',
    lookFor: ['ACCEPTANCE DOM: Volume: "look at the column per setting." Pass: "Equals traded volume per price."', 'DOM catalog: "VP column: colour" plain / split sell / buy / no side; "VP column: no-side volume" include / leave out (sell + buy); "VP column: units" contracts / % of the session'], fn: domVolumeLook },
  { id: 'ua-tracker', rows: ['Named: Unfinished Auction Tracker'], file: 'looks-ua-tracker.png', what: 'the built-in Unfinished auction tracker (UA-T) with repaired levels shown ("Only levels not yet revisited" off), 1-minute chart, ≥ 14 px per bar',
    lookFor: ['ACCEPTANCE: "Look: the built-in tracker\'s lines end where ST-UNFINISHED repairs them."', 'DEFINITIONS unfinished-auction: "unfinished when bid and ask both traded at it … stays open until a later bar trades beyond it (above a high, below a low)"'], fn: uaTrackerLook },
  { id: 'confluence', rows: ['Watchlist and confluence', 'Context: Confluence Identifier'], file: 'looks-confluence.png', what: 'Confluence Identifier (lib:tdconfluence, defaults) on a 1-minute chart; the pointer on the strongest band at the newest bar',
    lookFor: ['ACCEPTANCE Watchlist and confluence: "Confluence Identifier on an ESZ6 chart: its levels are the inputs it names (visual)."', 'DEFINITIONS confluence-identifier: "Price-pane band at the cluster price, thickness by score, hover lists members." Context: Confluence Identifier needs Schwab gamma levels among the members (group 2): not on a replay'], fn: confluenceLook },
  { id: 'dom-important', rows: ['DOM: Important Levels'], file: 'looks-dom-important.png', what: 'Important Levels (lib:tdimportant, session H / L and overnight H / L on) on a 1-minute chart beside a DOM with the Important Levels column',
    lookFor: ['Group 5: "DOM Important Levels rows = the chart study (no automated DOM comparison)."', 'Prior-session levels need an earlier session in the replay (--day 2026-10-23; group 4)'], fn: domImportantLook },
  { id: 'F19.05', rows: ['F19.05'], file: 'looks-F19.05-high-contrast.png', what: 'High Contrast theme (Options → Skin / theme settings → Apply: this page only) on a 5-minute chart beside a DOM',
    lookFor: ['ACCEPTANCE F19.05: "Look at High Contrast on Kevin\'s monitors: chart, DOM and a pop-out legible." (the monitors and the pop-out stay Kevin\'s; this screenshot is a first look)', 'docs/CHART.md / theme table: High Contrast = black canvas and panels, white text'], fn: highContrastLook },
];

// ---- F07.01 drawings ---------------------------------------------------------------------------------------------------------------
const TOOL = { hline: 'Horizontal line', hray: 'Horizontal ray', vline: 'Vertical line', trend: 'Trend line', ray: 'Ray', rect: 'Rectangle', fib: 'Fibonacci retracement', measure: 'Measure (price / ticks / bars)',
  vprange: 'Volume profile of a time / price box', text: 'Text note', channel: 'Parallel channel (drag A→B, click C)', fibext: 'Fibonacci projection (drag A→B, click C)', fan: 'Price fan (1/3, 1/2, 2/3, 1)', rr: 'Reward / risk measurement (drag entry → stop, click target; analysis only)' };
const NPTS = { hline: 1, hray: 1, vline: 1, text: 1, trend: 2, ray: 2, rect: 2, fib: 2, measure: 2, vprange: 2, fan: 2, channel: 3, fibext: 3, rr: 3 };
async function drawingsLook(L) {
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 } });
  const r = await L.zoomBars(id, 14), g = await L.ui.geom(id), bars = L.bars5();
  // Each tool in its own cell of a 7 × 2 grid over the bars in view (DRAW-TYPES places them all over the newest 16 bars, where they
  // overlap): column 0 holds the lines that span the plot (horizontal line at the top, ray at the bottom, vertical line); the tools
  // that extend to the right edge (ray, fan) sit in the last column.
  const vis = await L.visible(id), cw = Math.max(3, Math.floor(vis.length / 7)), H = r.top - r.bottom, T = f => Math.round(r.bottom + f * H);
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
  await L.page.keyboard.press('Escape'); await m.move(g.box.x + g.plotW - 4, g.box.y + g.box.height - 4); await sleep(400);
  const shot = await L.shot(id, 'looks-F07.01-drawings.png');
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
    'Anchors are bar starts (CT) and whole ticks as placed with the pointer; the desk keeps them within ±1 tick (DRAW-TYPES).'] };
}

// ---- F07.04 linked crosshair -------------------------------------------------------------------------------------------------------
async function crosshairLook(L) {
  const other = L.keys.find(k => k !== L.primary && /:NQ/.test(k)) || L.keys.find(k => k !== L.primary && L.exp[k]?.tickSize);
  const a = await L.chart({ spec: { kind: 'time', seconds: 300 } }), b = await L.chart({ spec: { kind: 'time', seconds: 300 } }, { ref: a, dir: 'below' });
  let c = null; if (other) c = await L.chart({ spec: { kind: 'time', seconds: 300 } }, { ref: b, dir: 'below', marketId: L.idOf[other] });
  for (const id of [a, b, c].filter(Boolean)) await L.ui.menuPath(L.ui.panel(id).locator('button.link-chip'), ['blue']);
  await sleep(500);
  const r = (await L.ui.info(a, false)).rendered, vis = await L.visible(a), bar = vis[Math.max(0, vis.length - 7)], k = Math.round((r.top + r.bottom) / 2) + 1;
  await L.page.mouse.move(2, 2); await sleep(300);
  const g = await L.ui.geom(a); await L.page.mouse.move(g.x(bar), g.y(k), { steps: 1 }); await sleep(600);
  const shot = await L.shot([a, b, c].filter(Boolean), 'looks-F07.04-crosshair.png');
  await L.page.mouse.move(2, 2);
  const bars = L.bars5(), oc = c ? L.exp[other] : null, ocBar = oc ? timeBars(oc.tape.rows, 300, { tickSize: oc.tickSize }).find(x => x.start === bars[bar]?.start) : null;
  return { shot, numbers: [
    'Pointer on the top ESZ6 chart at the 5-minute bar ' + ct(bars[bar]?.start) + ' CT, price ' + L.price(k) + '.',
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
async function reloadLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tdreload', []]]); await L.zoomBars(id, 14);
  const { applied, atSec, samples } = await L.book(), thr = applied.length ? reloadThresholdOf(applied) : null;
  const mid = atSec ? (() => { const { bb, ba } = bestOfLevels(atSec.levels); return bb != null && ba != null ? Math.round((bb + ba) / 2) : null; })() : null;
  if (mid != null) await L.fitPrice(id, mid - 20, mid + 20); // the monitored range in view
  const shot = await L.shot(id, 'looks-F13.03-reload.png');
  return { shot, numbers: samples.length ? [
    'Auto pull threshold at the newest evaluated second ' + ct(atSec?.t * 1000, true) + ' CT: ' + (thr == null ? 'warming up (null: < 60 s after a restart)' : thr + ' contracts') + ' = max(20, 3 × median monitored level size, trailing 5 min) — ST-RELOAD compares it.',
    'Monitored range ±20 ticks of mid: ' + (mid == null ? '—' : L.price(mid - 20) + ' – ' + L.price(mid + 20)) + ' (mid ' + L.price(mid) + ').',
    'Band rule to judge on the picture: 2 reloads within 60 s at one level (each reload ≥ half the removed size back within 5 s of a removal of ≥ the threshold); a band ends 2 ticks through or after 60 s without a reload.'] : ['No market depth in the page for ' + L.primary + ': TD Reload unavailable (expected: nothing drawn, stated).'] };
}

// ---- F13.05 / F08.07 / E11 and E10 TD Wall -------------------------------------------------------------------------------------
const wallNumbers = (L, w) => !w ? ['No market depth in the page for ' + L.primary + ': TD Wall unavailable.'] : [
  'At the newest evaluated second ' + ct(w.second, true) + ' CT: best bid ' + L.price(w.bestBid) + ', best ask ' + L.price(w.bestAsk) + '.',
  ...w.sides.map(s => s.side + ' wall threshold ' + (s.threshold ?? '—') + ' = max(50, 5 × median of the best 10 ' + s.side + ' levels); levels at or above it within 10 ticks of the best: ' + (s.candidates.length ? s.candidates.map(([k, q]) => L.price(k) + ' (' + q + ')').join(', ') : 'none')),
  'Those are candidates now; a W (confirmed) row needs the level to stay so for 10 s (persistence is not re-derived here). Held / broken / pulled: judge from the band labels against DEFINITIONS#td-wall.'];
/** The wall look's chart: TD Wall at its defaults, ≥ 14 px per bar, prices from 12 ticks below the best bid to 12 above the best ask in view. */
async function wallChart(L, w) {
  const id = await L.chart(); await L.studies(id, [['lib:tdwall', []]]); await L.zoomBars(id, 14);
  if (w?.bestBid != null && w?.bestAsk != null) await L.fitPrice(id, w.bestBid - 12, w.bestAsk + 12);
  return id;
}
async function wallDomLook(L) {
  const w = await L.walls(), id = await wallChart(L, w);
  const dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'td', 'volume'] }, { ref: id, dir: 'right' });
  await L.ui.show(dom); await waitFor(async () => (await L.ui.data(dom, 'own')) || null, { timeoutMs: 20_000, what: 'DOM TD column' }).catch(() => null); await sleep(600);
  const shot = await L.shot([id, dom], 'looks-F13.05-wall-dom.png');
  return { shot, numbers: wallNumbers(L, w) };
}
async function wallLook(L) {
  const w = await L.walls(), id = await wallChart(L, w);
  const shot = await L.shot(id, 'looks-E10-wall.png');
  return { shot, numbers: wallNumbers(L, w) };
}

// ---- E04 swing legs: hover a completed leg ---------------------------------------------------------------------------------------
async function swingLook(L) {
  const id = await L.chart(); await L.studies(id, [['vprofiles', [['Layout', 'swings'], ['Swing reversal (ticks; swing legs layout)', 20]]]]);
  const bars = L.bars1(), z = zigzagOf(bars, 20), piv = z.pivots, legs = [];
  for (let k = 1; k < piv.length; k++) {
    const from = piv[k - 1], to = piv[k], rows = new Map(); let vol = 0;
    for (let j = from.index + 1; j <= to.index; j++) for (const [t, c] of bars[j].cells || []) { const q = c[0] + c[1] + c[2]; rows.set(t, (rows.get(t) || 0) + q); vol += q; }
    legs.push({ from, to, first: from.index + 1, last: to.index, va: valueArea(rows, 70), vol });
  }
  // The newest completed leg in view: bars ≥ 14 px when it fits the plot (else as wide as fit), its last bar 3 bars from the right edge.
  const leg = legs.at(-1); let hovered = null, spacing = null;
  if (leg) {
    const g0 = await L.ui.geom(id); spacing = (await L.setSpacing(id, Math.max(4, Math.min(14, g0.plotW / (leg.last - leg.first + 8))))).spacing;
    await L.panTo(id, leg.last, 3);
    const info = await L.ui.panel(id).evaluate(el => { for (const n of el.querySelectorAll('canvas')) for (const k of Object.keys(n.dataset)) if (k.startsWith('vprofiles_')) { try { return JSON.parse(n.dataset[k]); } catch { /* next */ } } return null; });
    const g = await L.ui.geom(id), x0 = g.x(leg.first) - g.r.spacing / 2 - g.box.x;
    const box = (info?.geom || []).find(q => Math.abs(q.x0 - x0) <= g.r.spacing) || null;
    const x = g.box.x + (box ? Math.min(box.x1 - 3, box.x0 + 8) : x0 + 8);
    await L.page.mouse.move(x, g.y(leg.va.poc), { steps: 3 }); await sleep(700);
    hovered = await L.ui.panel(id).evaluate(el => { const t = el.querySelector('.chart-tooltip'); return t && t.style.display !== 'none' ? t.textContent : null; }).catch(() => null);
  }
  const shot = await L.shot(id, 'looks-E04-swing-hover.png'); await L.page.mouse.move(2, 2);
  const sw = q => 'swing ' + q.kind + ' ' + L.price(q.price) + ' at ' + ct(bars[q.index]?.start) + ' (confirmed by the bar of ' + ct(bars[q.at]?.start) + ')';
  return { shot, numbers: [
    leg ? 'Hovered: the newest completed leg ' + ct(bars[leg.first]?.start) + ' – ' + ct(bars[leg.last]?.start) + ' (' + (leg.last - leg.first + 1) + ' bars, ' + (spacing ?? 0).toFixed(1) + ' px per bar) at its POC ' + L.price(leg.va.poc) + '. Its note should read: from ' + sw(leg.from) + ' to ' + sw(leg.to) + '.' : 'No completed swing leg (Zig Zag 20 ticks) before the target: nothing to hover.',
    ...legs.slice(-4).map(l => 'Leg ' + ct(bars[l.first]?.start) + ' – ' + ct(bars[l.last]?.start) + ': from ' + sw(l.from) + ' to ' + sw(l.to) + '; volume ' + l.vol + ', POC ' + L.price(l.va.poc) + ', VAH ' + L.price(l.va.vah) + ', VAL ' + L.price(l.va.val)),
    piv.length ? 'Developing leg from ' + sw(piv.at(-1)) + ' to the newest bar: outlined dashed, "developing leg (provisional)".' : '',
    hovered ? 'Tooltip text read from the page: "' + hovered.replace(/\s+/g, ' ').slice(0, 400) + '"' : 'No tooltip read from the page (see the screenshot).'].filter(Boolean) };
}

// ---- E08 TD Pace marks -------------------------------------------------------------------------------------------------------------
async function paceLook(L) {
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 } }); await L.studies(id, [['lib:tdpace', []]]); await L.zoomBars(id, 14);
  const shot = await L.shot(id, 'looks-E08-pace.png');
  // Restart (C7): the session open, or the last recorded stretch > 5 s without a line (as STUDY-PACE-EVENTS).
  const from = Math.max(L.sessionUs, L.atUs - 75 * 60e6); let restart = from, prev = from;
  await streamRecords(L.store, { source: L.source, key: L.primary, fromUs: from, toUs: L.atUs }, r => { if (r[0] - prev > 5e6) restart = r[0]; prev = Math.max(prev, r[0]); });
  const rows = L.rows.filter(r => r.t > restart), want = paceEvents(rows, L.tick, restart), bars = L.bars5(), barOf = t => bars.findLastIndex(b => b.start <= t), vis = await L.visible(id);
  const sym = e => e.kind === 'accel' ? (e.d > 0 ? '▲' : '▼') : e.kind === 'slowdown' ? '◇' : '✕';
  const shown = want.events.filter(e => vis.includes(barOf(e.t))), full = restart + 30 * 60e6 + 10e6;
  return { shot, numbers: [
    'Baseline restart ' + ct(restart, true) + ' CT; the 30-min baseline is full from ' + ct(full, true) + (full > L.rows.at(-1).t ? ' — after the target: no events can be judged on this replay (STUDY-PACE-EVENTS SKIP); run with --day 2026-10-23' : '') + '.',
    'Expected marks on the bars in view (' + shown.length + '; DEFINITIONS td-pace steps 4–6): ' + (shown.length ? shown.slice(-14).map(e => sym(e) + ' ' + ct(bars[barOf(e.t)]?.start) + ' bar (event ' + ct(e.t, true) + (e.I != null ? ', I ' + e.I.toFixed(2) : '') + ')').join('; ') : 'none'),
    'All expected events since the restart: ' + want.events.length + '.'] };
}

// ---- E18 / Flow: Stop Spotter --------------------------------------------------------------------------------------------------------
async function stopSpotterLook(L) {
  const id = await L.chart({}, { link: 'blue' }), mbo = await L.panel('mbo', { link: 'blue' }, { ref: id, dir: 'right' });
  await L.ui.activate(mbo);
  await waitFor(async () => { const p = await L.ui.info(mbo); return p?.visible && p.data?.signals !== undefined ? p : null; }, { timeoutMs: 60_000, what: 'MBO panel signal list' }).catch(() => null); await sleep(1500);
  // The Stop Spotter list is the last part of the signal list: scrolled into view (the list re-renders once a second; the scroll is kept).
  await L.ui.panel(mbo).locator('.mbo-level-head', { hasText: 'Stop Spotter' }).first().evaluate(e => e.scrollIntoView({ block: 'start' })).catch(() => {}); await sleep(400);
  const shot = await L.shot([id, mbo], 'looks-E18-stop-spotter.png');
  const sweeps = await L.sweeps(), ses = L.sessionUs, stops = sweeps.filter(s => s.stopRun && s.time >= ses), rows = L.rows.map(r => ({ ...r, tick: toTick(r.price, L.tick) }));
  const sp = stopSpotterOf(rows, sweeps, L.bars1(), t => sessionStartUs(t), {}), q = sp._events.filter(e => e.qualifies && e.time >= ses);
  const desc = s => ct(s.time, true) + ' ' + (s.side > 0 ? 'buy' : 'sell') + ' ' + L.price(s.from) + ' → ' + L.price(s.to) + ' size ' + s.size;
  return { shot, numbers: [
    'Sweeps this session (FL-SIG-SWEEPS, re-derived from the prints): ' + sweeps.filter(s => s.time >= ses).length + '; stop runs (beyond the session extreme): ' + stops.length + (stops.length ? ' — ' + stops.slice(-10).map(desc).join('; ') : '') + '.',
    'Stop Spotter entries expected (pool within 2 ticks, ≥ 1 tick through, size ≥ p95 of ≥ 20 earlier session sweeps; pools: session / previous-session high / low, IB high / low, Swing Points 2 / 2 on the linked 1-minute chart): ' + (q.length ? q.slice(-10).reverse().map(e => desc(e) + ' through ' + e.pools.map(L.price.bind(L)).join(' / ') + ' (p95 ' + e.p95 + ')').join('; ') : 'none') + '.',
    'Sweeps through a pool but below the percentile (or while it warms up): ' + sp._events.filter(e => !e.qualifies && e.time >= ses).length + '. The panel lists the newest 10 qualifying of the session, newest first, with the 30 s outcome.'] };
}

// ---- E20 regime strip --------------------------------------------------------------------------------------------------------
async function regimeLook(L) {
  const id = await L.ui.add('chart', { link: 'none', marketId: L.pid, preset: 'heatmap' }, L.anchor ?? await L.base(), 'within'); L.anchor ??= id; L.opened.push(id);
  await L.ui.show(id);
  await L.ui.chart(id, 'Lower panes', 'Bid/ask spread'); await sleep(300); await L.ui.chart(id, 'Lower panes', 'Book speed'); await sleep(300);
  await waitFor(async () => { const p = await L.ui.info(id); return p?.data?.regimeStrip ? p : null; }, { timeoutMs: 30_000, what: 'regime strip' }).catch(() => null); await sleep(500);
  const shot = await L.shot(id, 'looks-E20-regime.png');
  const { samples, rs } = await L.book(), reg = regimeMinutes(samples, rs, L.bars1(), L.rows.at(-1).t), tr = trackerOf(samples, rs).filter(x => x.d != null).at(-1);
  const f = v => v == null ? '—' : v.toFixed(2);
  return { shot, numbers: [
    'Harness reading of DEFINITIONS#td-liquidity-regime per completed minute (d = minute median depth ±10 ticks ÷ median of the previous ≤ 30 minutes, u = book updates / s ÷ the same, v = minute range ÷ the same; ≥ 10 minutes after a restart; first matching class; regime after 2 consecutive minutes). Not a check — the desk\'s trailing medians may be read differently; judge a differing cell from d / u / v:',
    ...reg.slice(-15).map(m => ct(m.minute) + ' d ' + f(m.d) + ' u ' + f(m.u) + ' v ' + f(m.v) + ' → ' + m.cls + (m.regime ? ' (regime ' + m.regime + ')' : '')),
    'Liquidity Tracker at the newest sample ' + (tr ? ct(tr.t * 1000, true) + ' CT: depth ' + tr.depth + ', d ' + tr.d.toFixed(3) : '—') + ' (ST-E20 compares it).'] };
}

// ---- flow / context studies on a 1-minute chart ----------------------------------------------------------------------------------
async function deltaPctLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tddeltapct', []]]); await L.zoomBars(id, 14);
  const shot = await L.shot(id, 'looks-delta-pct.png'), bars = L.bars1(), pct = deltaPct(bars), vis = await L.visible(id);
  const hl = vis.filter(i => pct[i] != null && Math.abs(pct[i]) >= 25);
  return { shot, numbers: ['Bars in view: ' + ct(bars[vis[0]]?.start) + ' – ' + ct(bars[vis.at(-1)]?.start) + ' CT (' + vis.length + ').',
    'Highlighted (|Δ%| ≥ 25, Δ% = (buy − sell) ÷ volume × 100): ' + (hl.length ? hl.map(i => ct(bars[i].start) + ' ' + (pct[i] > 0 ? '▲' : '▼') + ' ' + (pct[i] > 0 ? '+' : '−') + Math.abs(Math.round(pct[i])) + '%' + (i === bars.length - 1 ? ' (the newest bar: hollow while the desk treats it as forming)' : '')).join(', ') : 'none') + '.'] };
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
  const id = await L.chart(); await L.studies(id, [['lib:tdnotes', [['Notes ("YYYY-MM-DD HH:MM | price | text; …", exchange time)', notes]]]]); await L.zoomBars(id, 14);
  const shot = await L.shot(id, 'looks-annotations.png');
  return { shot, numbers: ['Notes typed: "' + notes + '".', '"ACC note" drawn at the ' + ct(nb.start) + ' CT bar at ' + L.price(nb.close) + ' (that bar\'s close).', '"ACC before" is before the loaded bars: counted (outside 1), not drawn.'] };
}
async function textLook(L) {
  const bars = L.bars1(), last = bars.at(-1), price = L.price(last.close + 8);
  const id = await L.chart(); await L.studies(id, [['lib:tdtext', [['Text', 'ACC text'], ['Price (price units; 0 = the newest close)', price], [/^Line to the right edge/, 1]]]]); await L.zoomBars(id, 14);
  await L.fitPrice(id, last.close - 4, last.close + 12); // the text's price in view
  const shot = await L.shot(id, 'looks-text.png');
  return { shot, numbers: ['"ACC text" at ' + price + ' (newest close ' + L.price(last.close) + ' + 8 ticks), at the newest bar ' + ct(last.start) + ' CT, with a line to the right edge.'] };
}
async function uaTrackerLook(L) {
  const id = await L.chart(); await L.studies(id, [['uatracker', [['Only levels not yet revisited', false]]]]); await L.zoomBars(id, 14);
  const bars = L.bars1(), u = unfinished(bars, 1), vis = await L.visible(id), first = vis[0] ?? 0;
  const inView = u._levels.filter(x => x.at >= first || (x.repairedAt ?? Infinity) >= first);
  if (inView.length) await L.fitPrice(id, Math.min(...inView.map(x => x.tick)) - 2, Math.max(...inView.map(x => x.tick)) + 2); // every level touching the view in the price range
  const shot = await L.shot(id, 'looks-ua-tracker.png');
  return { shot, numbers: ['ST-UNFINISHED rule (V 1): a bar high / low traded on both bid and ask; repaired when a later bar trades beyond it.',
    'Levels touching the view (' + inView.length + '): ' + (inView.length ? inView.slice(-20).map(x => 'unfinished ' + x.kind + ' ' + L.price(x.tick) + ' from ' + ct(bars[x.at].start) + (x.repairedAt == null ? ' — open (line to the right edge)' : ' — repaired by the ' + ct(bars[x.repairedAt].start) + ' bar (line ends there)')).join('; ') : 'none') + '.',
    'Open at the newest bar: highs ' + u.openHighs.at(-1) + ', lows ' + u.openLows.at(-1) + '.'] };
}
async function confluenceLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tdconfluence', []]]); await L.zoomBars(id, 14);
  const bars = L.bars1(), c = confluenceTd(bars, t => sessionStartUs(t), {}), j = bars.length - 1;
  if (c.price[j] != null) { const g = await L.ui.geom(id); await L.page.mouse.move(g.x(j) - 2 * g.r.spacing, g.y(c.price[j]), { steps: 2 }); await sleep(600); }
  const shot = await L.shot(id, 'looks-confluence.png'); await L.page.mouse.move(2, 2);
  const names = { vwap: 'session VWAP', dpoc: 'developing POC', ibHigh: 'IB high', ibLow: 'IB low' };
  return { shot, numbers: c.price[j] == null ? ['No confluence of ≥ 3 source types within 4 ticks at the newest bar from the tape-only sources (session VWAP, developing POC, IB high / low); count ' + (c.count[j] ?? 0) + '. Sources needing history or Schwab (previous session, naked POCs, gamma, ORP) may add bands on the desk.'] : [
    'Strongest confluence at the newest bar ' + ct(bars[j].start) + ' CT: ' + L.price(c.price[j]) + ', score ' + c.score[j] + ', ' + (c.confirmed[j] ? 'confirmed' : 'provisional (a developing member)') + '; confluences ' + c.count[j] + '.',
    'Its members (tape-only sources, harness): ' + c._members[j].map(m => names[m.type] + ' ' + (m.price * L.tick).toFixed(L.dec + 2)).join(', ') + '. The hover should list these (plus any history / Schwab source the desk has).'] };
}
async function domImportantLook(L) {
  const id = await L.chart(); await L.studies(id, [['lib:tdimportant', [['Session high / low so far (1 = on, 0 = off)', 1], ['Overnight high / low (before the RTH open) (1 = on, 0 = off)', 1]]]]); await L.zoomBars(id, 14);
  const dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'important', 'volume'] }, { ref: id, dir: 'right' }); await L.ui.show(dom); await sleep(800);
  const shot = await L.shot([id, dom], 'looks-dom-important.png'), bars = L.bars1(), o = importantLevels(bars, t => sessionStartUs(t), { hl: 1, on: 1 }), j = bars.length - 1;
  const names = { pdh: 'PDH', pdl: 'PDL', pdc: 'PDC', ppoc: 'pPOC', pvah: 'pVAH', pval: 'pVAL', open: 'Open', high: 'H', low: 'L', onh: 'ONH', onl: 'ONL' };
  return { shot, numbers: ['Chart study at the newest bar (ST-IMPORTANT rule): ' + Object.entries(o).map(([k, v]) => names[k] + ' ' + L.price(v[j])).join(', ') + ' (— = not available: no earlier session in the replay).', 'The DOM column should mark the same prices.'] };
}
async function domVolumeLook(L) {
  const dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume'] }); await L.ui.show(dom); await sleep(600);
  const settings = [['1-plain', [['VP column: colour', 'plain'], ['VP column: no-side volume', 'include'], ['VP column: units', 'contracts']]], ['2-side', [['VP column: colour', 'side']]], ['3-no-side-out', [['VP column: colour', 'plain'], ['VP column: no-side volume', 'exclude']]], ['4-percent', [['VP column: no-side volume', 'include'], ['VP column: units', 'percent']]]];
  const shots = [];
  for (const [name, fields] of settings) {
    await L.ui.panel(dom).locator('button[title="Columns and settings"]').click(); await (await L.ui.menuItem('Catalog: big trades, signals, strips…')).click();
    await L.ui.fill(fields); await L.ui.button('Save'); await sleep(900);
    shots.push(await L.shot(dom, 'looks-dom-volume-' + name + '.png'));
  }
  // Session volume per price around the last price: sell / buy / no side from the prints (session from the 17:00 CT open).
  const per = new Map(); let total = 0; for (const r of L.rows) { if (r.t < L.sessionUs) continue; const k = toTick(r.price, L.tick), x = per.get(k) || [0, 0, 0]; x[r.side > 0 ? 1 : r.side < 0 ? 0 : 2] += r.size; per.set(k, x); total += r.size; }
  const last = toTick(L.rows.at(-1).price, L.tick), sides = [...per.values()].reduce((a, x) => a + x[0] + x[1], 0);
  return { shot: shots, numbers: ['Session volume ' + total + ' (sell + buy ' + sides + '); last ' + L.price(last) + '. Per price [sell / buy / no side] → plain total · without no side · % of the session (total; without no side: of sell + buy):',
    ...[3, 2, 1, 0, -1, -2, -3].map(d => { const k = last + d, x = per.get(k) || [0, 0, 0], v = x[0] + x[1] + x[2]; return L.price(k) + ': [' + x.join(' / ') + '] → ' + v + ' · ' + (x[0] + x[1]) + ' · ' + (total ? (100 * v / total).toFixed(1) : '—') + ' %'; })] };
}
async function highContrastLook(L) {
  const id = await L.chart({ spec: { kind: 'time', seconds: 300 } }), dom = await L.panel('dom', { columns: ['sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume'] }, { ref: id, dir: 'right' });
  await L.ui.show(dom);
  await L.page.locator('header.menubar button.menu-btn', { hasText: /^Options$/ }).click(); await (await L.ui.menuItem('Skin / theme settings…')).click();
  const m = L.ui.modal(); await m.waitFor({ timeout: 10_000 }); await m.locator('.pick-top select').selectOption('High Contrast'); await L.ui.button('Apply'); await sleep(1200);
  await L.ui.activate(id); await sleep(400);
  const vars = await L.page.evaluate(() => { const st = getComputedStyle(document.documentElement); return { chartBg: st.getPropertyValue('--chartBg').trim(), text: st.getPropertyValue('--text').trim(), panelBg: st.getPropertyValue('--panelBg').trim() }; });
  const shot = await L.shot([id, dom], 'looks-F19.05-high-contrast.png');
  return { shot, numbers: ['Theme variables applied: ' + JSON.stringify(vars) + ' (High Contrast: chartBg #000000, text #ffffff, panelBg #000000; PL-THEME checks them in a pop-out too).'] };
}

// ---- suite --------------------------------------------------------------------------------------------------------------------
/** Run the looks on run.mjs's open replay; writes looks.md into the run folder. */
export async function run(ctx) {
  const L = new Looks(ctx), only = ctx.a.looks ? String(ctx.a.looks).split(',').map(s => s.trim()) : null;
  const hostsBefore = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]);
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
  }
  const hosts = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]), left = hosts.filter(h => !hostsBefore.includes(h)), clock = (await L.ui.store(L.pid))?.replayAt?.clockUs;
  ctx.push({ id: 'LOOKS-RESTORE', rows: [], instrument: null, suite: 'looks', status: !left.length && clock === ctx.atUs ? 'PASS' : 'FAIL', panelsLeft: left, replayClock: { shown: clock, expected: ctx.atUs } });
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
