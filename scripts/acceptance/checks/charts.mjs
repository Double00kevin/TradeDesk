// Final acceptance — chart suite (`node scripts/acceptance/run.mjs --suite charts`): the manual chart steps of docs/ACCEPTANCE.md
// (F02, F03, F05, F06.03–F06.06, F07.01–F07.07, F08.01–F08.09, F09.02–F09.08) driven through the desk's real UI — toolbar,
// chart menu and submenus, settings dialogs, the keyboard bar cursor, pointer drags on the plot, downloads and file pickers —
// on the replay run.mjs opened at the target, and compared with values re-derived from the recording files
// (lib/recording.mjs, lib/expect.mjs, lib/expect-charts.mjs; never desk code). Every check restores what it changed: its own
// panels are closed, its drawings deleted, alerts it made removed; HARNESS-RESTORE (run.mjs) checks the rest.
//
//   node scripts/acceptance/checks/charts.mjs --print-expected [--store …] [--day 2026-10-12] [--source rithmic]
//        [--at "2026-10-12 11:58:00"] [--primary CME:ESZ6]     expected values of the steps that stay manual (no browser)
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, waitFor, args, request, hook } from '../lib/browser.mjs';
import { readRecords, tapeFrom } from '../lib/recording.mjs';
import { ChartUI, parseBarsCsv } from '../lib/chart-ui.mjs';
import { toTick, timeBars, sessionStartUs, valueArea, volumeProfile, tpoProfile, initialBalance, zoneTime } from '../lib/expect.mjs';
import { charts2Checks, closeTwo } from './charts2.mjs';
import { maxOf, minOf } from '../lib/arrays.mjs';
import { rangeBars, renkoBricks, volBars, pnfColumns, countdownText, vwapOf, deepDelta, firstTouch, boxProfile, sameDayAt, sma, rsi, bollinger, momentum, roc, donchian, williams, lastConfirmedSwings, tapeSpeedAt, tdEffort, paceAt, footprintCells, imbalances, cot } from '../lib/expect-charts.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const STAT_ROWS = ['volume', 'delta', 'trades', 'orders', 'buy', 'sell', 'unknown', 'maxDelta', 'minDelta'];
export const near = (a, b, tol) => a != null && b != null && Math.abs(a - b) <= tol;
const ms = us => Math.floor(us / 1000);
const hash = buf => createHash('sha1').update(buf).digest('hex').slice(0, 12);
/** "12.3K" / "1.25M" / "980" → number (display rounding of formatVolume). */
const compact = s => { const m = /^([+−-]?[\d.]+)([KMB]?)$/.exec(String(s).trim()); if (!m) return null; const v = Number(m[1].replace('−', '-')) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2]] || 1); return String(s).trim().startsWith('−') ? -Math.abs(v) : v; };
const compactEq = (shown, want) => { const v = compact(shown); if (v == null) return false; const a = Math.abs(want); return a >= 1e4 ? Math.abs(v - want) <= (a >= 1e6 ? 0.005e6 : 50) : v === want; };

/** End-aligned comparison of shown bars (CSV / inspection) with expected bars on the given fields. */
export function compareBars(shown, expected, fields, { n = Infinity } = {}) {
  const k = Math.min(n, shown.length, expected.length), mismatches = [];
  for (let j = 1; j <= k; j++) {
    const a = shown[shown.length - j], b = expected[expected.length - j];
    for (const f of fields) { const x = f === 'start' ? ms(a.start) : a[f], y = f === 'start' ? ms(b.start) : b[f]; if (x !== y) { mismatches.push({ fromEnd: j, field: f, shown: x, expected: y }); } }
    if (mismatches.length > 20) break;
  }
  return { compared: k, mismatches };
}

/** Context built once per run from run.mjs (replay at the target, expected tape of the primary). */
class Suite {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.ui = new ChartUI(ctx.page, ctx.context);
    this.rows = ctx.exp[ctx.primary].tape.rows; this.tick = ctx.exp[ctx.primary].tickSize;
    this.pid = ctx.idOf[ctx.primary]; this.sessionUs = sessionStartUs(ctx.atUs);
    this.opened = []; this.alertIds = [];
    this.sessionRows = this.rows.filter(r => r.t >= this.sessionUs);
  }
  out(id, status, detail = {}, instrument = this.primary) { this.push(this.result(id, instrument, status, detail)); console.log('[charts] ' + id + ' ' + status); }
  /** A chart of the primary in this suite's own group (right of the run's panels), drawn. */
  async chart(config = {}, extra = {}, ref = null, direction = 'within') {
    const base = { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: STAT_ROWS }, studies: [] };
    const state = { link: 'none', marketId: this.pid, config: { ...base, ...config }, ...extra };
    const id = await this.ui.add('chart', state, ref ?? this.anchor, ref || this.anchor ? direction : 'right');
    if (!this.anchor) this.anchor = id;
    this.opened.push(id); await this.ui.show(id); return id;
  }
  async closeAll() {
    for (const id of this.opened.splice(0).reverse()) { if (id === this.anchor) this.anchor = null; await this.ui.close(id).catch(() => {}); }
    this.anchor = null; await this.ui.page.mouse.click(2, 2).catch(() => {}); await this.ui.page.keyboard.press('Escape').catch(() => {});
  }
  /** Bars the chart builds from this replay's tape: rows before the target in the replay's window (run.mjs fromUs). */
  bars5() { return this.memo5 ||= timeBars(this.rows, 300, { tickSize: this.tick }); }
  /** Target-relative Chicago time: the documented step names 11:55 / 11:00 … at the default 11:58 target; elsewhere the same offsets. */
  rel(minutesBefore) { return this.atUs - minutesBefore * 60e6; }
  async exportCsv(id) { const f = await this.ui.download(() => this.ui.chart(id, 'Export', 'Visible bars as CSV')); return { name: f.name, bars: parseBarsCsv(f.text, this.tick) }; }
  async fitAll(id) { const before = await this.ui.draws(id); await this.ui.chart(id, 'View', 'Fit all bars (F)'); return this.ui.redrawn(id, before); }
}

// ---- F02 accessible chart identity ---------------------------------------------------------------------------------------------
async function a11y(S) {
  const sym = S.primary.split(':')[1], ex = S.primary.split(':')[0], group = S.pid.split('|')[0];
  const id = await S.chart({ stats: { enabled: false, rows: STAT_ROWS } });
  const dom = await S.ui.add('dom', { link: 'none', marketId: S.pid }, id, 'below'); S.opened.push(dom); await S.ui.show(dom);
  const tape = await S.ui.add('tape', { link: 'none', marketId: S.pid }, dom, 'within'); S.opened.push(tape); await S.ui.show(tape);
  await S.ui.activate(dom); await sleep(1500); // the workspace refreshes accessible names on each 1 Hz status
  const names = {}; for (const [k, pid] of [['chart', id], ['dom', dom], ['tape', tape]]) names[k] = await S.ui.page.evaluate(p => { const el = window.tradedesk.workspace.hosts.get(p)?.element; return { region: el?.getAttribute('aria-label') ?? null, role: el?.getAttribute('role') ?? null, title: window.tradedesk.workspace.api.getPanel(p)?.title ?? null }; }, pid);
  const want = S.primary + ', replay ' + group + ', data ready';
  // Named regions (docs/WORKSPACE.md): "<symbol> · <what> — <KEY>, <source>, <state>"; the state follows the store.
  const titles = { chart: sym + ' · 5m', dom: sym + ' · DOM', tape: sym + ' · Time & Sales' };
  const regionOk = Object.entries(names).every(([k, n]) => n.role === 'region' && n.region === titles[k] + ' — ' + want);
  const info = await S.ui.info(id, false);
  const plot = await S.ui.panel(id).locator('canvas.chart-overlay').getAttribute('aria-label');
  const plotWant = sym + ' (' + ex + ') · 5m candles chart · ' + info.rendered.bars + ' bars';
  // Keyboard bar cursor: the live region reads the newest bar, then the one before it.
  await S.ui.activate(id); await sleep(300);
  const bars = S.bars5(), last = bars.at(-1), prev = bars.at(-2);
  const speak = async back => (await S.ui.barCursor(id, back)).speech || '';
  const s0 = await speak(0), s1 = await speak(1);
  await S.ui.escape(id);
  const st = await S.ui.store(S.pid), decimals = (String(S.tick).split('.')[1] || '').length;
  const p = t => (t * S.tick).toFixed(Math.max(decimals, 2));
  const speechOk = (s, b, n) => { const m = /^Bar (\d+) of (\d+), .*: open ([\d.]+), high ([\d.]+), low ([\d.]+), close ([\d.]+), volume ([\d.KMB]+), delta ([+−-]?[\d.KMB]+|unknown)/.exec(s); if (!m) return false;
    return Number(m[1]) === n && Number(m[2]) === info.rendered.bars && m[3] === p(b.open) && m[4] === p(b.high) && m[5] === p(b.low) && m[6] === p(b.close) && compactEq(m[7], b.volume) && compactEq(m[8].replace('+', ''), b.delta); };
  const kbOk = speechOk(s0, { ...last, open: toTick(last.open, S.tick), high: toTick(last.high, S.tick), low: toTick(last.low, S.tick), close: toTick(last.close, S.tick) }, info.rendered.bars)
    && speechOk(s1, { ...prev, open: toTick(prev.open, S.tick), high: toTick(prev.high, S.tick), low: toTick(prev.low, S.tick), close: toTick(prev.close, S.tick) }, info.rendered.bars - 1);
  const ok = regionOk && plot?.startsWith(plotWant) && kbOk;
  S.out('A11Y-NAMES', ok ? 'PASS' : 'FAIL', { regions: names, expected: Object.fromEntries(Object.entries(titles).map(([k, t]) => [k, t + ' — ' + want])), plot, plotExpectedStart: plotWant, speech: [s0, s1], expectedBars: [last, prev].map(b => ({ start: b.start, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, delta: b.delta })), note: st ? undefined : 'store missing' });
  await S.closeAll();
}

// ---- F03 chart-library patch evaluation (engineering backlog; no automatic version change) --------------------------------------
async function libPin(S) {
  const pkg = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8')), lock = JSON.parse(await readFile(join(repo, 'package-lock.json'), 'utf8'));
  const want = pkg.dependencies?.['lightweight-charts'], locked = lock.packages?.['node_modules/lightweight-charts']?.version;
  const served = await S.page.evaluate(async () => { try { const r = await fetch('/node_modules/lightweight-charts/package.json'); return r.ok ? (await r.json()).version : null; } catch { return null; } }).catch(() => null);
  const ok = want === '5.2.0' && locked === '5.2.0';
  S.out('CH-LIBPIN', ok ? 'PASS' : 'FAIL', { packageJson: want, lock: locked, served, expected: '5.2.0 exact (PROJECT F03: no automatic version change; the 5.2.1 evaluation is a recorded decision outside acceptance)' }, null);
}

// ---- F06.03 range / Renko / vol bars / point and figure ----------------------------------------------------------------------------
async function barTypes(S) {
  const id = await S.chart();
  const cases = [
    ['CH-RANGE', '8R', () => rangeBars(S.rows, S.tick, 8), ['start', 'open', 'high', 'low', 'close', 'volume', 'trades']],
    ['CH-RENKO', '4Rk', () => renkoBricks(S.rows, S.tick, 4), ['open', 'close', 'volume', 'trades']],
    ['CH-VOLBAR', '8/4VB', () => volBars(S.rows, S.tick, 8, 4), ['start', 'open', 'high', 'low', 'close', 'volume', 'trades']],
    ['CH-PNF', '4x3PF', () => pnfColumns(S.rows, S.tick, 4, 3), ['start', 'open', 'high', 'low', 'close', 'volume', 'trades']],
  ];
  for (const [check, label, build, fields] of cases) {
    try {
      const before = await S.ui.draws(id); await S.ui.spec(id, label); await S.ui.redrawn(id, before, { until: async () => (await S.ui.state(id))?.config?.spec && (await S.ui.panel(id).locator('button[title="Bar type"]').textContent()) === label });
      await S.fitAll(id);
      const { bars: shown } = await S.exportCsv(id), want = build();
      await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts-' + check.toLowerCase() + '.png') }).catch(() => {});
      // Renko: empty bricks (no trades) export no prices; their volume / trades (0) are still compared. The forming (newest)
      // brick's open and close are its brick level until it completes (docs/CHART.md#bars).
      const exp = want.map(b => b.trades ? b : { ...b, open: null, high: null, low: null, close: null });
      const shownN = shown.map(b => b.trades ? b : { ...b, open: null, high: null, low: null, close: null });
      const cmp = compareBars(shownN, exp, fields);
      const highLow = check === 'CH-RENKO' ? compareBars(shownN, exp, ['high', 'low']) : null;
      const ok = cmp.compared > 0 && !cmp.mismatches.length && shown.length <= want.length;
      S.out(check, ok ? 'PASS' : 'FAIL', { spec: label, barsShown: shown.length, barsExpected: want.length, compared: cmp.compared, fields, mismatches: cmp.mismatches.slice(0, 8), ...(highLow ? { wicksCompared: highLow.compared, wickMismatches: highLow.mismatches.length, wickFirst: highLow.mismatches.slice(0, 3), note: 'Renko wicks reported, not judged (the brick level vs traded extreme rule is in docs/CHART.md; forming brick open/close judged above)' } : {}) });
    } catch (e) { S.out(check, 'FAIL', { spec: label, error: String(e.message || e) }); }
  }
  await S.closeAll();
}

// ---- F06.04 history precision (minute ↔ tick-only) --------------------------------------------------------------------------------
async function precision(S) {
  const id = await S.chart({ stats: { enabled: true, rows: ['volume', 'trades'] } });
  await S.fitAll(id);
  const minute = { band: await S.ui.data(id, 'historyBand'), csv: (await S.exportCsv(id)).bars, checked: await S.ui.menuChecked(S.ui.chartMenu(id), ['History', 'Minute history before the tick data (time bars)']) };
  let before = await S.ui.draws(id); await S.ui.chart(id, 'History', 'Tick data only (no provider history)'); await S.ui.redrawn(id, before); await S.fitAll(id);
  const tick = { band: await S.ui.data(id, 'historyBand'), csv: (await S.exportCsv(id)).bars, precision: (await S.ui.state(id)).config.historyPrecision };
  before = await S.ui.draws(id); await S.ui.chart(id, 'History', 'Minute history before the tick data (time bars)'); await S.ui.redrawn(id, before); await S.fitAll(id);
  const back = { band: await S.ui.data(id, 'historyBand'), precision: (await S.ui.state(id)).config.historyPrecision };
  // Expected: tick-only shows only tape bars (= independent 5 m bars) and no band; tape bars identical in both modes; a minute
  // history part (when the source gives one) precedes the tape, inside the shaded band, and its readout source says so.
  const tape = S.bars5(), tapeShown = tick.csv.filter(b => b.source === 'tick tape');
  const cmp = compareBars(tick.csv, tape.map(b => ({ ...b, open: toTick(b.open, S.tick), high: toTick(b.high, S.tick), low: toTick(b.low, S.tick), close: toTick(b.close, S.tick) })), ['start', 'open', 'high', 'low', 'close', 'volume', 'trades']);
  const minuteTape = new Map(minute.csv.filter(b => b.source === 'tick tape').map(b => [b.start, b])), same = tick.csv.every(b => !minuteTape.has(b.start) || JSON.stringify({ ...minuteTape.get(b.start), state: 0 }) === JSON.stringify({ ...b, state: 0 }));
  const histRows = minute.csv.filter(b => b.source !== 'tick tape');
  const ok = !tick.band && tick.precision === 'tick' && tapeShown.length === tick.csv.length && cmp.compared > 0 && !cmp.mismatches.length && same && back.precision === 'minute' && (histRows.length ? Boolean(minute.band) : true);
  S.out('CH-PRECISION', ok ? 'PASS' : 'FAIL', { minute: { band: minute.band, bars: minute.csv.length, historyBars: histRows.length, menuChecked: minute.checked }, tickOnly: { band: tick.band, bars: tick.csv.length, precision: tick.precision }, restored: back,
    tapeBarsCompared: cmp.compared, mismatches: cmp.mismatches.slice(0, 5), tapeBarsSameInBothModes: same, note: histRows.length ? 'minute history present: band shown' : 'no minute history for this replay market (the band part needs live RTH — manual step)' });
  await S.closeAll();
}

// ---- F06.05 series modes, colour by delta, volume width ---------------------------------------------------------------------------
async function series(S) {
  const id = await S.chart({ stats: { enabled: true, rows: STAT_ROWS }, panes: [{ study: 'cvdh', height: 0.14 }] });
  const canvas = S.ui.panel(id).locator('canvas.chart-canvas');
  let shot = 0;
  const snap = async () => ({ stats: JSON.stringify((await S.ui.data(id, 'stats'))?.values), cvd: await S.ui.data(id, 'cvdh'), readout: (await S.ui.readout(id))?.text?.match(/O [\d.]+.*?C [\d.]+/)?.[0] ?? null, img: hash(await canvas.screenshot({ path: join(S.dir, 'screens', 'charts-series-' + (++shot) + '.png') })), cfg: (await S.ui.state(id)).config });
  const seen = [];
  for (const [label, style] of [['line', 'line'], ['candles', 'candles'], ['bars', 'bars'], ['body only', 'body'], ['hidden (studies only)', 'hidden']]) {
    const before = await S.ui.draws(id); await S.ui.style(id, label); await S.ui.redrawn(id, before);
    seen.push({ mode: style, ...(await snap()) });
  }
  let before = await S.ui.draws(id); await S.ui.style(id, 'candles'); await S.ui.redrawn(id, before);
  before = await S.ui.draws(id); await S.ui.chart(id, 'View', 'Colour bars by delta (else by direction)'); await S.ui.redrawn(id, before); seen.push({ mode: 'candles + colour by delta', ...(await snap()) });
  before = await S.ui.draws(id); await S.ui.chart(id, 'View', 'Bar width by volume'); await S.ui.redrawn(id, before); seen.push({ mode: 'candles + delta colour + volume width', ...(await snap()) });
  const first = seen[0], studiesSame = seen.every(x => x.stats === first.stats && String(x.cvd) === String(first.cvd)), readoutSame = seen.every(x => x.readout && x.readout === first.readout);
  const styles = seen.slice(0, 5).every((x, i) => x.cfg.style === ['line', 'candles', 'bars', 'body', 'hidden'][i]) && seen[5].cfg.seriesColor === 'delta' && seen[6].cfg.volumeWidth === true;
  const imgs = new Set(seen.map(x => x.img)), distinct = imgs.size === seen.length;
  // Colour by delta (docs/CHART.md#series): up colour when buy − sell > 0, down < 0, neutral at 0 — the expected colour class per bar.
  const deltas = S.bars5().map(b => b.delta), classes = { up: deltas.filter(d => d > 0).length, down: deltas.filter(d => d < 0).length, neutral: deltas.filter(d => d === 0).length };
  S.out('CH-SERIES', studiesSame && readoutSame && styles && distinct ? 'PASS' : 'FAIL', { modes: seen.map(x => ({ mode: x.mode, style: x.cfg.style, seriesColor: x.cfg.seriesColor, volumeWidth: x.cfg.volumeWidth, image: x.img, readout: x.readout })), studiesIdenticalAcrossModes: studiesSame, readoutIdentical: readoutSame, everyModeDrawnDifferently: distinct, deltaColourClassesExpected: classes, note: 'pixels: each mode draws a different image (hash); what each looks like is in the screenshots' });
  await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts-series.png') }).catch(() => {});
  await S.closeAll();
}

// ---- Volume pane (DEFINITIONS #volume-study): settings no-side left out, average 3 ------------------------------------------------
/** The newest 12 visible 5-min bars: value = buy + sell (no side left out), average = mean of the last 3 values = independent bars. */
async function volumePane(S) {
  const id = await S.chart({ panes: [{ study: 'volume', height: 0.2, settings: { noSide: 'exclude', average: 3, colour: 'side' } }] });
  await S.fitAll(id);
  const shown = await waitFor(async () => { const v = await S.ui.data(id, 'volumePane'); return v && Array.isArray(v.values) && v.values.length ? v : null; }, { timeoutMs: 30_000, what: 'volume pane drawn' });
  const bars = S.bars5().filter(b => b.start >= S.sessionUs), want = bars.map(b => b.buy + b.sell);
  const avg = want.map((_, i) => i >= 2 ? (want[i] + want[i - 1] + want[i - 2]) / 3 : null), n = 12, mismatches = [];
  for (let j = 1; j <= n; j++) {
    const v = shown.values[shown.values.length - j], m = shown.avg[shown.avg.length - j], w = want[want.length - j], wa = avg[avg.length - j];
    if (v !== w) mismatches.push({ fromEnd: j, field: 'value', shown: v, expected: w });
    if (wa != null && !near(m, wa, 1e-9)) mismatches.push({ fromEnd: j, field: 'average', shown: m, expected: wa });
  }
  const ok = shown.values.length >= n && !mismatches.length && shown.unit === 'contracts' && shown.settings?.noSide === 'exclude' && shown.settings?.average === 3;
  S.out('CH-VOLUME-PANE', ok ? 'PASS' : 'FAIL', { compared: Math.min(n, shown.values.length), mismatches: mismatches.slice(0, 12), unit: shown.unit, settings: shown.settings, rule: 'value = buy + sell per 5-min bar (no-side volume left out); average = simple mean of the last 3 values' });
  await S.closeAll();
}

// ---- F06.06 price line, countdown, previous-close change -------------------------------------------------------------------------
async function markers(S) {
  // The countdown shows on a forming bar: the documented step uses 5 m at 11:58 (2:00 left); at a target on a 5-minute
  // boundary the 5 m bar has ended, so the shortest of 5m / 15m / 1h whose newest bar is still forming is chosen (bar type menu).
  const lastRow = S.rows.at(-1), periods = [[300, '5m'], [900, '15m'], [3600, '1h']];
  const [sec, label] = periods.find(([p]) => Math.floor(lastRow.t / (p * 1e6)) * p * 1e6 + p * 1e6 > S.atUs) || periods[0];
  const id = await S.chart();
  if (label !== '5m') { const before = await S.ui.draws(id); await S.ui.spec(id, label); await S.ui.redrawn(id, before); }
  const bars = timeBars(S.rows, sec, { tickSize: S.tick }), last = bars.at(-1);
  const r1 = await S.ui.readout(id), p1 = await S.ui.data(id, 'progress'); await sleep(3200); const r2 = await S.ui.readout(id);
  const info = await S.ui.info(id, false);
  const wantCountdown = countdownText(last.start, sec, S.atUs), wantState = S.atUs >= last.start + sec * 1e6 ? 'complete' : 'forming';
  // Previous close: the previous session's last trade among the chart's bars; the recording's replay window holds only this
  // session unless it reaches back past the 17:00 CT open.
  const prevRows = S.rows.filter(r => r.t < S.sessionUs), prev = prevRows.at(-1);
  const band = await S.ui.data(id, 'historyBand');
  const decimals = Math.max(2, (String(S.tick).split('.')[1] || '').length);
  let prevOk, prevWant;
  if (prev) { const d = toTick(last.close, S.tick) - toTick(prev.price, S.tick); prevWant = 'vs prev close ' + (toTick(prev.price, S.tick) * S.tick).toFixed(decimals); prevOk = r1.prevClose?.startsWith(prevWant) && r1.prevClose.includes((d >= 0 ? '+' : '−') + (Math.abs(d) * S.tick).toFixed(decimals)); }
  else if (!band) { prevWant = 'prev close: not loaded'; prevOk = r1.prevClose === prevWant; }
  else { prevWant = null; prevOk = null; }
  const countOk = wantState === 'forming' ? r1.progress === wantCountdown && r2.progress === wantCountdown : r1.state?.startsWith('complete');
  const priceLine = info.rendered.last === toTick(lastRow.price, S.tick);
  const ok = countOk && priceLine && r1.barStart === last.start && prevOk !== false;
  S.out('CH-MARKERS', ok ? 'PASS' : 'FAIL', { spec: label, newestBar: { shown: r1.barStart, expected: last.start }, state: { shown: r1.state, expected: wantState }, countdown: { shown: [r1.progress, r2.progress], dataset: p1, expected: wantCountdown, note: 'read twice 3.2 s apart with the replay paused: unchanged' },
    priceLine: { shown: info.rendered.last, expected: toTick(lastRow.price, S.tick) }, prevClose: { shown: r1.prevClose, expected: prevWant ?? '(minute history present: previous session from history — not re-derived; manual)' } });
  await S.closeAll();
}

// ---- F07.05 hover OHLCV, study values, execution detail (keyboard bar cursor + pointer hover) --------------------------------------
async function hover(S) {
  // Tape bars only (History → Tick data only, as a saved chart): the session VWAP is then the tape's (minute history before the
  // replay's first print would add its own minutes).
  const id = await S.chart({ stats: { enabled: true, rows: STAT_ROWS }, hoverDetail: true, historyPrecision: 'tick' });
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'VWAP + bands'); await S.ui.redrawn(id, before); } // session VWAP through the menu
  const bars = S.bars5(), at = S.rel(3), j = bars.findLastIndex(b => b.start <= at), want = bars[j], back = bars.length - 1 - j;
  const { inspection: x } = await S.ui.barCursor(id, back); await S.ui.escape(id);
  const rowsIn = S.rows.filter(r => r.t >= want.start && r.t < want.start + 300e6);
  let largest = null; for (const r of rowsIn) if (!largest || r.size > largest.size) largest = r;
  const T = p => toTick(p, S.tick);
  const exp = { start: want.start, open: T(want.open), high: T(want.high), low: T(want.low), close: T(want.close), volume: want.volume, buy: want.buy, sell: want.sell, noSide: want.unknown, delta: want.delta, trades: want.trades, orders: want.orders,
    spanUs: rowsIn.at(-1).t - want.start, periodUs: 300e6, asOfUs: rowsIn.at(-1).t, replayClockUs: S.atUs, source: 'tick tape', largest: { size: largest.size, tick: T(largest.price), side: largest.side, time: largest.t } };
  const got = x ? { start: x.start, open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume, buy: x.buy, sell: x.sell, noSide: x.noSide, delta: x.delta, trades: x.trades, orders: x.orders, spanUs: x.spanUs, periodUs: x.periodUs, asOfUs: x.asOfUs, replayClockUs: x.replayClockUs, source: x.source, largest: x.execution?.largest } : null;
  const bad = got ? Object.keys(exp).filter(k => JSON.stringify(got[k]) !== JSON.stringify(exp[k])) : ['no inspection'];
  // Session VWAP study (default chart study) at that bar = Σp·v ÷ Σv from the session start through the bar.
  const vw = x?.studies?.find(s => /^VWAP/.test(s.label)), vwWant = vwapOf(S.rows, S.tick, S.sessionUs, want.start + 300e6);
  const vwOk = vw ? near(vw.values[0][1], vwWant.vwap, 1e-6) : null;
  // The same bar through the pointer: hover details tooltip text.
  await S.ui.hoverBar(id, x ? x.index : 0, exp.high + 4); // above the bar: hover details (inside its range the footprint row tooltip shows)
  const tip = await S.ui.panel(id).locator('.chart-tooltip').innerText().catch(() => '');
  const dec = Math.max(2, (String(S.tick).split('.')[1] || '').length), pr = t => (t * S.tick).toFixed(dec);
  const tipOk = tip.includes('O ' + pr(exp.open) + ' H ' + pr(exp.high) + ' L ' + pr(exp.low) + ' C ' + pr(exp.close)) && tip.includes('Vol ' + exp.volume + ' · buy ' + exp.buy + ' · sell ' + exp.sell);
  await S.ui.page.mouse.move(2, 2);
  S.out('CH-HOVER', !bad.length && vwOk !== false && tipOk ? 'PASS' : 'FAIL', { bar: new Date(want.start / 1000).toISOString(), mismatches: bad.map(k => ({ field: k, shown: got?.[k], expected: exp[k] })), sessionVwap: { shown: vw?.values?.[0]?.[1] ?? null, expected: vwWant.vwap }, tooltip: tip.split('\n').slice(0, 4), tooltipMatches: tipOk });
  await S.closeAll();
}


// ---- F07.01–F07.03, F07.07 drawings -------------------------------------------------------------------------------------------------
const TOOL = { hline: 'Horizontal line', hray: 'Horizontal ray', vline: 'Vertical line', trend: 'Trend line', ray: 'Ray', rect: 'Rectangle', fib: 'Fibonacci retracement', measure: 'Measure (price / ticks / bars)',
  vprange: 'Volume profile of a time / price box', text: 'Text note', channel: 'Parallel channel (drag A→B, click C)', fibext: 'Fibonacci projection (drag A→B, click C)', fan: 'Price fan (1/3, 1/2, 2/3, 1)', rr: 'Reward / risk measurement (drag entry → stop, click target; analysis only)' };
const NPTS = { hline: 1, hray: 1, vline: 1, text: 1, trend: 2, ray: 2, rect: 2, fib: 2, measure: 2, vprange: 2, fan: 2, channel: 3, fibext: 3, rr: 3 };
/** Place one drawing with the pointer: click (1 point), drag A → B (2), drag A → B then click C (3). pts: [[barIndex, tick], …]. */
export async function place(S, id, type, pts, text = null) {
  await S.ui.panel(id).locator('button[title="' + TOOL[type] + '"]').click();
  const g = await S.ui.geom(id), m = S.ui.page.mouse, at = ([i, k]) => [g.x(i), g.y(k)];
  if (text) S.ui.answer({ value: text });
  const [a, b, c] = pts.map(at);
  if (NPTS[type] === 1) { await m.move(...a); await m.down(); await m.up(); }
  else { await m.move(...a); await m.down(); await m.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 3 }); await m.move(...b, { steps: 3 }); await m.up(); if (c) { await m.move(...c, { steps: 3 }); await m.down(); await m.up(); } }
  await sleep(250);
  const st = await S.ui.state(id); return st.config.drawings.at(-1);
}
/** Chart for drawing checks: 5 m, tape bars only (History → Tick data only), so bar slot i is independent bar i. */
export async function drawChart(S, extra = {}, ref = null, direction = 'within') {
  const id = await S.chart({ historyPrecision: 'tick', ...extra }, {}, ref, direction);
  const info = await S.ui.info(id, false); if (info.rendered.bars !== S.bars5().length) throw Error('chart bars ' + info.rendered.bars + ' ≠ independent 5 m tape bars ' + S.bars5().length);
  return id;
}
/** Visible plan: bar indices `back` bars before the newest, ticks around the middle of the visible price range. */
export async function plan(S, id) {
  const g = await S.ui.geom(id), n = g.r.bars, mid = Math.round((g.r.top + g.r.bottom) / 2), span = Math.max(4, Math.round((g.r.top - g.r.bottom) / 8));
  const vis = Math.floor(g.plotW / g.r.spacing), i = back => Math.max(n - 1 - back, n - vis + 1, 0);
  return { n, mid, span, i, g };
}

async function drawTypes(S) {
  const id = await drawChart(S); const P = await plan(S, id), bars = S.bars5(), { i, mid, span } = P;
  const want = { hline: [[i(6), mid + span]], hray: [[i(9), mid - span]], vline: [[i(7), mid]], trend: [[i(14), mid - span], [i(4), mid + span]], ray: [[i(13), mid], [i(8), mid + 1]],
    rect: [[i(12), mid + span], [i(5), mid - span]], fib: [[i(15), mid - span], [i(6), mid + span]], measure: [[i(11), mid], [i(3), mid + span]], vprange: [[i(16), mid + 2 * span], [i(2), mid - 2 * span]],
    text: [[i(10), mid + 2]], channel: [[i(14), mid], [i(6), mid + span], [i(10), mid - span]], fibext: [[i(16), mid - span], [i(9), mid + span], [i(5), mid]], fan: [[i(12), mid - span], [i(4), mid + span]],
    rr: [[i(10), mid], [i(10), mid - span], [i(10), mid + 2 * span]] };
  const placed = [], problems = [];
  for (const [type, pts] of Object.entries(want)) {
    const d = await place(S, id, type, pts, type === 'text' ? 'acceptance note' : null);
    if (!d || d.type !== type) { problems.push({ type, problem: 'not placed', got: d?.type }); continue; }
    // Anchors (docs/CHART.md#drawings): time = start of the bar under the pointer, tick = the nearest whole tick (±1 for pixel rounding).
    d.points.forEach((p, k) => { const [bi, tk] = pts[k]; if (p.time !== bars[bi].start) problems.push({ type, point: k, field: 'time', shown: p.time, expected: bars[bi].start }); if (!Number.isInteger(p.tick) || Math.abs(p.tick - tk) > 1) problems.push({ type, point: k, field: 'tick', shown: p.tick, expected: tk }); });
    if (type === 'text' && d.text !== 'acceptance note') problems.push({ type, field: 'text', shown: d.text });
    placed.push(d);
  }
  // Computed levels (canvas inspection): fib retracement / projection, fan rays, channel offset — from the placed anchors.
  await sleep(300); const info = await S.ui.data(id, 'drawings') || {}, by = t => placed.find(d => d.type === t);
  const lv = (d, ratios, base, from) => ratios.map(r => [r, base + (d.points[1].tick - d.points[0].tick) * r]);
  const checks = [];
  if (by('fib')) checks.push(['fib', info[by('fib').id], lv(by('fib'), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1], by('fib').points[0].tick)]);
  if (by('fibext')) checks.push(['fibext', info[by('fibext').id], lv(by('fibext'), [0, 0.618, 1, 1.618, 2.618], by('fibext').points[2].tick)]);
  if (by('fan')) checks.push(['fan', info[by('fan').id], lv(by('fan'), [1 / 3, 0.5, 2 / 3, 1], by('fan').points[0].tick)]);
  if (by('channel')) { const [a, b, c] = by('channel').points; checks.push(['channel', info[by('channel').id]?.offset, c.tick - (a.tick + (b.tick - a.tick) * (c.time - a.time) / (b.time - a.time))]); }
  for (const [t, shown, exp] of checks) { const ok = Array.isArray(exp) ? Array.isArray(shown) && shown.length === exp.length && shown.every((x, k) => near(x[0], exp[k][0], 1e-9) && near(x[1], exp[k][1], 1e-9)) : near(shown, exp, 1e-9); if (!ok) problems.push({ type: t, field: 'levels', shown, expected: exp }); }
  // Undo / redo (Ctrl+Z / Ctrl+Y) and keyboard nudge of the selected (last placed) drawing.
  const before = (await S.ui.state(id)).config.drawings;
  await S.ui.focusPlot(id); await S.ui.page.keyboard.press('Control+z'); await sleep(200); const undone = (await S.ui.state(id)).config.drawings;
  await S.ui.page.keyboard.press('Control+y'); await sleep(200); const redone = (await S.ui.state(id)).config.drawings;
  const undoOk = JSON.stringify(undone) === JSON.stringify(before.slice(0, -1)) && JSON.stringify(redone) === JSON.stringify(before);
  // Nudge: select the horizontal line by clicking it, ↑ one tick, Shift+↑ ten ticks, → one bar.
  const hl = placed.find(d => d.type === 'hline'), g = await S.ui.geom(id);
  await S.ui.page.mouse.click(g.x(i(20)), g.y(hl.points[0].tick)); await sleep(150);
  await S.ui.page.keyboard.press('ArrowUp'); await S.ui.page.keyboard.press('Shift+ArrowUp'); await sleep(200);
  const nudged = (await S.ui.state(id)).config.drawings.find(d => d.id === hl.id);
  await S.ui.page.keyboard.press('ArrowRight'); await sleep(200); const moved = (await S.ui.state(id)).config.drawings.find(d => d.id === hl.id);
  const j = bars.findIndex(b => b.start === hl.points[0].time);
  const nudgeOk = nudged?.points[0].tick === hl.points[0].tick + 11 && moved?.points[0].time === hl.points[0].time + (bars[j + 1] ? 300e6 : 300e6);
  await S.ui.page.keyboard.press('Control+z'); await S.ui.page.keyboard.press('Control+z'); await S.ui.page.keyboard.press('Control+z'); await sleep(200);
  const unNudged = (await S.ui.state(id)).config.drawings.find(d => d.id === hl.id);
  const unOk = unNudged?.points[0].tick === hl.points[0].tick && unNudged?.points[0].time === hl.points[0].time;
  await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts-drawings.png') }).catch(() => {});
  // Delete all (toolbar trash, confirmed), then undo brings them back, then delete again (restore).
  S.ui.answer({}); await S.ui.panel(id).locator('button[title="Delete all drawings on this instrument (undoable)"]').click(); await sleep(250);
  const afterDelete = (await S.ui.state(id)).config.drawings.length;
  await S.ui.focusPlot(id); await S.ui.page.keyboard.press('Control+z'); await sleep(200); const restoredN = (await S.ui.state(id)).config.drawings.length;
  S.ui.answer({}); await S.ui.panel(id).locator('button[title="Delete all drawings on this instrument (undoable)"]').click(); await sleep(250);
  const ok = placed.length === Object.keys(want).length && !problems.length && undoOk && nudgeOk && unOk && afterDelete === 0 && restoredN === placed.length;
  S.out('DRAW-TYPES', ok ? 'PASS' : 'FAIL', { placed: placed.map(d => d.type), problems: problems.slice(0, 12), levelsChecked: checks.map(c => c[0]), undoRedoExact: undoOk, nudge: { shown: nudged?.points[0].tick, expected: hl.points[0].tick + 11, rightShown: moved?.points[0].time, rightExpected: hl.points[0].time + 300e6, undoneExact: unOk }, deleteAll: { after: afterDelete, undoRestored: restoredN } });
  await S.closeAll();
}

/** F07.02 box profile (the documented 11:00–11:50 at 11:58: 58 → 8 minutes before the target) and a saved / applied style. */
async function boxStyles(S) {
  const id = await drawChart(S); const bars = S.bars5();
  const a = bars.findIndex(b => b.start >= S.rel(58)), b = bars.findIndex(b => b.start >= S.rel(8));
  if (a < 0 || b < 0 || b <= a) { S.out('DRAW-BOX', 'SKIP', { note: 'the 58 → 8 minutes before the target are not in the tape bars' }); await S.closeAll(); return; }
  const lo = minOf(bars.slice(a, b), x => toTick(x.low, S.tick)) - 2, hi = maxOf(bars.slice(a, b), x => toTick(x.high, S.tick)) + 2;
  // The box must be visible: fit all bars first (View → Fit all bars).
  await S.fitAll(id);
  const g = await S.ui.geom(id), top = Math.min(hi, Math.floor(g.r.top) - 1), bottom = Math.max(lo, Math.ceil(g.r.bottom) + 1);
  const d = await place(S, id, 'vprange', [[a, top], [b, bottom]]); await sleep(300);
  const info = (await S.ui.data(id, 'drawings') || {})[d.id], [p0, p1] = d.points;
  const want = boxProfile(S.rows, S.tick, Math.min(p0.time, p1.time), Math.max(p0.time, p1.time), Math.min(p0.tick, p1.tick), Math.max(p0.tick, p1.tick));
  const rowsShown = new Map((info?.rows || []).map(([k, r]) => [k, r[0] + r[1] + r[2]])), rowsOk = rowsShown.size === want.rows.size && [...want.rows].every(([k, v]) => rowsShown.get(k) === v);
  const boxOk = info && info.total === want.total && info.poc === want.poc && rowsOk && !info.history;
  S.out('DRAW-BOX', boxOk ? 'PASS' : 'FAIL', { box: { from: new Date(Math.min(p0.time, p1.time) / 1000).toISOString(), to: new Date(Math.max(p0.time, p1.time) / 1000).toISOString(), ticks: [Math.min(p0.tick, p1.tick), Math.max(p0.tick, p1.tick)] }, shown: { total: info?.total, poc: info?.poc, rows: rowsShown.size, history: info?.history }, expected: { total: want.total, poc: want.poc, rows: want.rows.size }, rowsEqual: rowsOk });
  // Styles: double-click a drawing → its dialog → colour / width → "Save these values as style"; a second drawing → "Apply a saved style".
  const name = 'acceptance-style-' + Date.now().toString(36);
  const h1 = await place(S, id, 'hline', [[b, bottom + 2]]), h2 = await place(S, id, 'hline', [[b, top - 2]]);
  const dbl = async dr => { const gg = await S.ui.geom(id); await S.ui.page.mouse.dblclick(gg.x(Math.max(0, b - 3)), gg.y(dr.points[0].tick)); await S.ui.modal().waitFor({ timeout: 10_000 }); };
  await dbl(h1); await S.ui.fill([['Color', '#ff00aa'], ['Width', 3], ['Save these values as style (name)', name]]); await S.ui.button('Save');
  await dbl(h2); await S.ui.fill([['Apply a saved style', name]]); await S.ui.button('Save');
  const dr = (await S.ui.state(id)).config.drawings, s1 = dr.find(x => x.id === h1.id), s2 = dr.find(x => x.id === h2.id);
  const styleOk = s1?.color === '#ff00aa' && s1?.width === 3 && s1?.style === name && s2?.color === '#ff00aa' && s2?.width === 3 && s2?.style === name;
  // Restore: delete the style (Drawings → Drawing styles… → Delete, confirmed) and every drawing.
  await S.ui.chart(id, 'Drawings', 'Drawing styles…'); const m = S.ui.modal(); await m.waitFor();
  S.ui.answer({}); await m.locator('.form-row', { hasText: name }).locator('button', { hasText: 'Delete' }).click(); await sleep(200);
  const left = await m.locator('.form-row', { hasText: name }).count(); await S.ui.button('Close');
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument'); await sleep(200);
  S.out('DRAW-STYLE', styleOk && left === 0 ? 'PASS' : 'FAIL', { style: name, saved: s1 && { color: s1.color, width: s1.width, style: s1.style }, applied: s2 && { color: s2.color, width: s2.width, style: s2.style }, styleDeletedAfter: left === 0 });
  await S.closeAll();
}

/** F07.03 copy between charts (same instrument, another instrument with the keep-prices question), export / import files. */
async function copyFiles(S) {
  const other = S.keys.find(k => k !== S.primary && S.exp[k]?.tickSize); if (!other) { S.out('DRAW-COPY', 'SKIP', { note: 'needs a second instrument in the replay' }); return; }
  const a = await drawChart(S); const P = await plan(S, a), { i, mid, span } = P;
  await place(S, a, 'hline', [[i(5), mid + span]]); await place(S, a, 'trend', [[i(12), mid - span], [i(3), mid + span]]); await place(S, a, 'rect', [[i(10), mid + span], [i(4), mid - span]]);
  const src = (await S.ui.state(a)).config.drawings;
  await S.ui.chart(a, 'Drawings', 'Copy all drawings (3)');
  const b = await drawChart(S, {}, a, 'below');
  await S.ui.chart(b, 'Drawings', 'Paste drawings'); await sleep(250);
  const pasted = (await S.ui.state(b)).config.drawings;
  const strip = ds => ds.map(d => ({ type: d.type, points: d.points })), sameOk = JSON.stringify(strip(pasted)) === JSON.stringify(strip(src)) && pasted.every(d => !src.some(x => x.id === d.id));
  // Another instrument: the keep-prices question; refused when declined, placed at the same prices when accepted.
  const cId = await S.ui.add('chart', { link: 'none', marketId: S.idOf[other], config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: STAT_ROWS }, studies: [], historyPrecision: 'tick' } }, b, 'below'); S.opened.push(cId); await S.ui.show(cId);
  S.ui.answer({ dismiss: true }); await S.ui.chart(cId, 'Drawings', 'Paste drawings'); await sleep(300);
  const refused = (await S.ui.state(cId)).config.drawings.length, asked1 = S.ui.seenDialogs.at(-1);
  S.ui.answer({}); await S.ui.chart(cId, 'Drawings', 'Paste drawings'); await sleep(300);
  const kept = (await S.ui.state(cId)).config.drawings, otherTick = S.exp[other].tickSize;
  const keepOk = kept.length === 3 && kept.every((d, k) => d.points.every((p, j) => near(p.tick * otherTick, src[k].points[j].tick * S.tick, 1e-9)));
  // Export (download) and import (file picker) on the second ESZ6 chart: replace its drawings with the file's.
  const file = await S.ui.download(() => S.ui.chart(a, 'Drawings', 'Export drawings to a file…'));
  let doc = null; try { doc = JSON.parse(file.text); } catch { /* reported */ }
  const fileOk = doc?.format === 'tradedesk-annotations' && doc.version === 1 && doc.instrument?.key === S.primary && doc.instrument?.tickSize === S.tick && doc.drawings?.length === 3 && doc.drawings.every((d, k) => d.prices.every((p, j) => near(p, src[k].points[j].tick * S.tick, 1e-9)));
  const path = join(S.dir, 'charts-annotations.json'); await (await import('node:fs/promises')).writeFile(path, file.text);
  S.ui.answer({}); await S.ui.upload(() => S.ui.chart(b, 'Drawings', 'Import drawings from a file…'), path); await sleep(500);
  const imported = (await S.ui.state(b)).config.drawings, importOk = JSON.stringify(strip(imported)) === JSON.stringify(strip(src));
  for (const id of [a, b, cId]) { S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument').catch(() => {}); await sleep(150); }
  const ok = sameOk && refused === 0 && /not /.test(asked1?.message || '') && keepOk && fileOk && importOk;
  S.out('DRAW-COPY', ok ? 'PASS' : 'FAIL', { sameInstrument: { identical: sameOk, newIds: pasted.every(d => !src.some(x => x.id === d.id)) }, otherInstrument: { key: other, question: asked1?.message?.slice(0, 160), declinedLeft: refused, keptPrices: keepOk }, file: { name: file.name, format: doc?.format, version: doc?.version, instrument: doc?.instrument?.key, drawings: doc?.drawings?.length, prices: fileOk }, importReplaced: importOk });
  await S.closeAll();
}

/** F07.07 reward / risk: which of target / stop traded first after the entry bar (exact prints) = the recording. */
async function rewardRiskCheck(S) {
  const id = await drawChart(S), P = await plan(S, id), bars = S.bars5(), e = P.i(12);
  const after = S.rows.filter(r => r.t >= bars[e].start), ticks = after.map(r => toTick(r.price, S.tick));
  const entry = toTick(bars[e].open, S.tick), up = maxOf(ticks) - entry, dn = entry - minOf(ticks); // loops: a full day's ticks overflow a spread
  // Stop and target inside the moves that followed, so at least one is touched; long (target above the entry).
  const stop = entry - Math.max(1, Math.ceil(dn * 0.6)), target = entry + Math.max(1, Math.ceil(up * 0.6));
  const g = await S.ui.geom(id); if ((g.y(target) < g.box.y || g.y(stop) > g.box.y + g.box.height)) await S.fitAll(id);
  const d = await place(S, id, 'rr', [[e, entry], [e, stop], [e, target]]); await sleep(300);
  const info = (await S.ui.data(id, 'drawings') || {})[d.id], [pe, ps, pt] = d.points;
  const want = firstTouch(S.rows, S.tick, pe.time, { target: pt.tick, stop: ps.tick, long: pt.tick > pe.tick });
  const risk = Math.abs(pe.tick - ps.tick), reward = Math.abs(pt.tick - pe.tick);
  const ok = info && info.first === (want.first ?? 'neither') && info.firstAt === want.t && info.riskTicks === risk && info.rewardTicks === reward && near(info.ratio, reward / risk, 1e-9) && info.side === (pt.tick > pe.tick ? 'long' : 'short');
  S.out('DRAW-RR', ok ? 'PASS' : 'FAIL', { points: { entry: pe, stop: ps, target: pt }, shown: info && { side: info.side, first: info.first, at: info.firstAt, exact: info.exact, riskTicks: info.riskTicks, rewardTicks: info.rewardTicks, ratio: info.ratio }, expected: { first: want.first ?? 'neither', at: want.t, atPrice: want.tick == null ? null : want.tick * S.tick, riskTicks: risk, rewardTicks: reward, ratio: reward / risk } });
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument'); await sleep(150);
  await S.closeAll();
}

// ---- F07.04 linked crosshair, zoom selection, Inspector following the hover --------------------------------------------------------
async function crosshair(S) {
  const other = S.keys.find(k => k !== S.primary && S.exp[k]?.tickSize);
  const a = await drawChart(S, {}, null), b = await S.chart({ historyPrecision: 'tick' }, {}, a, 'below');
  // Put both ESZ6 charts (and one of another instrument) in link group blue with the link chip menu.
  const chip = id => S.ui.panel(id).locator('button.link-chip');
  let c = null; if (other) { c = await S.ui.add('chart', { link: 'none', marketId: S.idOf[other], config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: STAT_ROWS }, studies: [], historyPrecision: 'tick' } }, b, 'below'); S.opened.push(c); await S.ui.show(c); }
  for (const id of [a, b, c].filter(Boolean)) await S.ui.menuPath(chip(id), ['blue']);
  await sleep(500);
  const markets = {}, links = {}; for (const id of [a, b, c].filter(Boolean)) { const st = await S.ui.state(id); markets[id] = st.marketId; links[id] = st.link; }
  // The pointer comes straight to chart A from outside every chart (passing over B / C on the way would make them emit too).
  const P = await plan(S, a), k = P.mid + 1, bar = P.i(6); await S.ui.page.mouse.move(2, 2); await sleep(400);
  { const g0 = await S.ui.geom(a); await S.ui.page.mouse.move(g0.x(bar), g0.y(k), { steps: 1 }); } await sleep(500);
  const ov = id => S.ui.panel(id).locator('canvas.chart-overlay');
  const shownA = { time: await ov(a).getAttribute('data-crosshair-time') }, gb = await S.ui.geom(b);
  const linked = async id => ({ time: await ov(id).getAttribute('data-linked-time'), x: await ov(id).getAttribute('data-linked-x'), tick: await ov(id).getAttribute('data-linked-tick') });
  const lb = await linked(b), lc = c ? await linked(c) : null;
  const xb = Number(lb.x) + gb.box.x, inBar = Math.abs(xb - gb.x(bar)) <= gb.r.spacing / 2 + 1;
  const linkOk = markets[a] === S.pid && markets[b] === S.pid && (!c || markets[c] === S.idOf[other]) && Number(lb.tick) === k && inBar && lb.time === shownA.time && (!c || (lc.time === shownA.time && (lc.tick === '' || lc.tick === null)));
  // Inspector bound to the group: follows the hovered chart's bar.
  const before = new Set((await S.ui.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()])));
  await S.ui.chart(a, 'View', 'Open an Inspector for this link group'); await sleep(600);
  const insp = (await S.ui.page.evaluate(() => [...window.tradedesk.workspace.hosts.entries()].filter(([, h]) => h.kind === 'inspector').map(([id]) => id))).find(x => !before.has(x));
  if (insp) S.opened.push(insp);
  await S.ui.activate(a); await S.ui.hoverBar(a, P.i(9), k); await sleep(500);
  const inspStart = insp ? await S.ui.page.evaluate(id => window.tradedesk.workspace.hosts.get(id)?.element.querySelector('[data-start]')?.dataset.start ?? null, insp) : null;
  const inspOk = Number(inspStart) === S.bars5()[P.i(9)].start;
  await S.ui.page.mouse.move(2, 2);
  // Zoom selection: Alt-drag a box over 8 bars and a price band; the box's bars then fill the plot and its prices the height.
  const g = await S.ui.geom(a), i0 = P.i(14), i1 = P.i(6), y0 = g.y(P.mid + P.span), y1 = g.y(P.mid - P.span);
  const x0 = g.x(i0), x1 = g.x(i1), m = S.ui.page.mouse;
  await S.ui.page.keyboard.down('Alt'); await m.move(x0, y0); await m.down(); await m.move(x1, y1, { steps: 4 }); await m.up(); await S.ui.page.keyboard.up('Alt'); await sleep(400);
  const z = await S.ui.geom(a), count = (x1 - x0) / g.r.spacing, wantSpacing = z.plotW / count;
  const zoomOk = near(z.r.spacing, wantSpacing, wantSpacing * 0.02) && z.r.autoScale === false && z.r.follow === false && near(z.x(i0) - z.box.x, 0, z.r.spacing) && near(z.x(i1) - z.box.x, z.plotW, z.r.spacing) && near(z.r.top, P.mid + P.span, 1);
  S.out('CH-CROSSHAIR', linkOk && inspOk && zoomOk ? 'PASS' : 'FAIL', { hovered: { bar: S.bars5()[bar].start, tick: k, crosshairTime: shownA.time }, sameInstrument: { linkedTime: lb.time, linkedX: lb.x, inBar, linkedTick: lb.tick }, links, otherInstrument: c ? { key: other, linkedTime: lc.time, linkedX: lc.x, linkedTick: lc.tick, expected: 'time only (no price)' } : 'no second instrument', markets,
    inspector: { panel: insp, shownStart: inspStart, expected: S.bars5()[P.i(9)].start }, zoom: { spacing: z.r.spacing, expectedSpacing: wantSpacing, top: z.r.top, expectedTop: P.mid + P.span, autoScale: z.r.autoScale, follow: z.r.follow, leftBarX: z.x(i0) - z.box.x, rightBarX: z.x(i1) - z.box.x, plotW: z.plotW } });
  await S.closeAll();
}

// ---- F07.06 higher-timeframe overlay ------------------------------------------------------------------------------------------------
async function htf(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { const row = await d.add('htf'); await d.fill(row, [['Period (anchored to the session open)', '1800'], ['Drawn as', 'vertical'], ['Show only the newest N HTF candles (0 = all)', 3], ["Extend the previous completed candle's open / high / low / close across the current period", true]]); });
  await sleep(400);
  const st = (await S.ui.state(id)).config.studies.find(x => x.type === 'htf');
  // 30 m candles anchored to the session open (17:00 CT is on the hour: 30-minute UTC alignment), from the chart's own bars.
  const h30 = timeBars(S.rows, 1800, { tickSize: S.tick }), bars = S.bars5(), probes = [0, 3, 7].map(k => bars.length - 1 - k).filter(j => j >= 0), problems = [];
  for (const j of probes) {
    const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j);
    const v = x?.studies?.find(s => /^HTF 30m candle/.test(s.label)), want = h30.find(c => bars[j].start >= c.start && bars[j].start < c.start + 1800e6);
    const got = v ? Object.fromEntries(v.values) : null, exp = { O: toTick(want.open, S.tick), H: toTick(want.high, S.tick), L: toTick(want.low, S.tick), C: toTick(want.close, S.tick) };
    // The candle "as drawn" holds the chart's bars of its period up to the hovered one's period end (the forming candle: so far).
    if (!got || ['O', 'H', 'L', 'C'].some(k => got[k] !== exp[k])) problems.push({ bar: bars[j].start, shown: got, expected: exp });
  }
  await S.ui.escape(id);
  await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts-htf.png') }).catch(() => {});
  const cfgOk = st && Number(st.settings.seconds) === 1800 && st.settings.mode === 'vertical' && Number(st.settings.limit) === 3 && st.settings.extendPrior === true;
  S.out('CH-HTF', cfgOk && !problems.length ? 'PASS' : 'FAIL', { settings: st?.settings, probes: probes.length, problems, note: 'vertical / newest 3 / prior lines are drawing choices: settings judged here, the picture is the screenshot charts-htf.png' });
  await S.closeAll();
}

// ---- F08 studies --------------------------------------------------------------------------------------------------------------------
export const studyAt = (x, re) => x?.studies?.find(s => re.test(s.label)) ?? null;
export const val = (st, key = '') => st ? (st.values.find(v => v[0] === key)?.[1] ?? null) : null;
/** Session VWAP (ticks) through each 5 m tape bar: Σp·v ÷ Σv of the session's trades before the bar's end. */
function vwapPerBar(S) { const out = []; let q = 0, pq = 0, k = 0; const rows = S.sessionRows; for (const b of S.bars5()) { const end = b.start + 300e6; while (k < rows.length && rows[k].t < end) { q += rows[k].size; pq += toTick(rows[k].price, S.tick) * rows[k].size; k++; } out.push(q ? pq / q : null); } return out; }

/** F08.01 instances: two VWAP instances (menu), renamed, one hidden, reordered, a price study moved to a lower pane; saved with the workspace. */
async function instances(S) {
  const id = await drawChart(S);
  for (let k = 0; k < 2; k++) { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Session VWAP + envelopes'); await S.ui.redrawn(id, before); }
  await S.ui.studies(id, async d => {
    const v = await d.row(/VWAP session/); if (v.length !== 2) throw Error('expected two VWAP session rows, found ' + v.length);
    await d.name(v[0], 'VWAP A'); await d.name(v[1], 'VWAP B'); await d.flag(v[1], 'Hidden', true); await d.move(v[0], 1);
    const ma = await d.add('lib:ma'); await d.fill(ma, [['Length (bars)', 5], ['Show (a study of volume, counts or other non-price input is always in a lower pane)', 'pane']]);
  });
  await sleep(500);
  const cfg = (await S.ui.state(id)).config, vw = cfg.studies.filter(x => x.type === 'vwapx'), ma = cfg.studies.find(x => x.type === 'lib:ma');
  const orderOk = vw.length === 2 && vw[0].name === 'VWAP B' && vw[1].name === 'VWAP A' && vw[0].hidden === true && !vw[1].hidden && vw.every(x => x.settings.mode === 'session') && vw[0].id !== vw[1].id;
  const paneOk = ma?.settings.place === 'pane' && cfg.panes.some(p => p.study === 'study:' + ma.id);
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const want = vwapPerBar(S).at(-1), a = studyAt(x, /^VWAP A/), b = studyAt(x, /^VWAP B \(hidden\)/);
  const valuesOk = near(val(a), want, 1e-6) && near(val(b), want, 1e-6);
  // Saved with the workspace: the workspace file (what Window → Save writes) holds the same instances.
  const saved = await S.ui.page.evaluate(id => { const f = window.tradedesk.workspace.serialize(); const st = f?.panels?.[id]?.state ?? f?.states?.[id] ?? JSON.stringify(f).includes(id); return typeof st === 'object' ? st.config?.studies : null; }, id);
  const savedOk = Array.isArray(saved) ? JSON.stringify(saved.map(x => [x.id, x.name, !!x.hidden, x.settings.place ?? null])) === JSON.stringify(cfg.studies.map(x => [x.id, x.name, !!x.hidden, x.settings.place ?? null])) : null;
  // Independence: turning VWAP A off leaves VWAP B's value and settings as they were.
  await S.ui.studies(id, async d => { const r = (await d.row(/VWAP session/))[1]; await d.enabled(r, false); }); await sleep(400);
  const { inspection: y } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const indepOk = !studyAt(y, /^VWAP A/) && near(val(studyAt(y, /^VWAP B/)), want, 1e-6);
  const ok = orderOk && paneOk && valuesOk && savedOk !== false && indepOk;
  S.out('STUDY-INSTANCES', ok ? 'PASS' : 'FAIL', { studies: cfg.studies.map(x => ({ type: x.type, name: x.name, hidden: !!x.hidden, place: x.settings.place, enabled: x.enabled !== false })), orderAndFlags: orderOk, movedToPane: paneOk, values: { A: val(a), B: val(b), expected: want }, savedWithWorkspace: savedOk, offIndependent: indepOk });
  await S.closeAll();
}

/** F08.02 inputs: a moving average of volume (lower pane) and of another study's output (session VWAP). */
async function inputs(S) {
  const id = await drawChart(S);
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Session VWAP + envelopes'); await S.ui.redrawn(id, before); }
  const vw = (await S.ui.state(id)).config.studies.find(x => x.type === 'vwapx');
  await S.ui.studies(id, async d => {
    const a = await d.add('lib:ma'); await d.fill(a, [['Length (bars)', 5], ['Input', 'volume']]); await d.name(a, 'MA of volume');
    const b = await d.add('lib:ma'); await d.fill(b, [['Length (bars)', 3], ['Input', 'study:' + vw.id + '#mid']]); await d.name(b, 'MA of VWAP');
  });
  await sleep(400);
  const cfg = (await S.ui.state(id)).config, mv = cfg.studies.find(x => x.name === 'MA of volume'), mw = cfg.studies.find(x => x.name === 'MA of VWAP');
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const vols = S.bars5().map(b => b.volume), wantVol = sma(vols, 5).at(-1), wantVw = sma(vwapPerBar(S), 3).at(-1) * S.tick;
  const gotVol = val(studyAt(x, /^MA of volume/), 'ma'), gotVw = val(studyAt(x, /^MA of VWAP/), 'ma');
  const paneOk = cfg.panes.some(p => p.study === 'study:' + mv?.id);
  const ok = near(gotVol, wantVol, 1e-9) && near(gotVw, wantVw, 1e-6) && paneOk && mv?.settings.src === 'volume' && mw?.settings.src === 'study:' + vw.id + '#mid';
  S.out('STUDY-INPUTS', ok ? 'PASS' : 'FAIL', { maOfVolume: { shown: gotVol, expected: wantVol, inLowerPane: paneOk }, maOfVwap: { shown: gotVw, expected: wantVw, input: mw?.settings.src }, note: 'MBO-derived input on a replay chart: manual step (needs the hub\'s MBO signals)' });
  await S.closeAll();
}

/** F08.03 conventional studies: last values = independent formulas (docs/STUDIES.md inventory; TA-Lib-equivalent definitions). */
async function register(S) {
  const id = await drawChart(S), bars = S.bars5();
  if (bars.length < 21) { S.out('STUDY-REGISTER', 'SKIP', { note: 'fewer than 21 tape bars' }); await S.closeAll(); return; }
  await S.ui.studies(id, async d => { for (const t of ['lib:ma', 'lib:rsi', 'lib:bollinger', 'lib:donchian', 'lib:williams', 'lib:momentum', 'lib:roc']) await d.add(t); });
  await sleep(500);
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const T = p => toTick(p, S.tick), close = bars.map(b => T(b.close)), hl = bars.map(b => ({ high: T(b.high), low: T(b.low), close: T(b.close) })), k = S.tick;
  const bb = bollinger(close, 20, 2).at(-1), dc = donchian(hl, 20).at(-1);
  const cases = [['Moving average (SMA 20)', /^Moving average/, 'ma', sma(close, 20).at(-1) * k, 1e-6], ['RSI 14', /^RSI/, 'rsi', rsi(close, 14).at(-1), 1e-6], ['Bollinger mid', /^Bollinger/, 'mid', bb.mid * k, 1e-6], ['Bollinger upper', /^Bollinger/, 'upper', bb.upper * k, 1e-6], ['Bollinger lower', /^Bollinger/, 'lower', bb.lower * k, 1e-6],
    ['Donchian upper', /^Donchian/, 'upper', dc.upper * k, 1e-9], ['Donchian lower', /^Donchian/, 'lower', dc.lower * k, 1e-9], ['Williams %R 14', /^Williams/, 'wr', williams(hl, 14).at(-1), 1e-6], ['Momentum 10', /^Momentum/, null, momentum(close, 10).at(-1) * k, 1e-6], ['ROC 10', /^Rate of change/, null, roc(close, 10).at(-1), 1e-6]];
  const res = cases.map(([name, re, key, want, tol]) => { const st = studyAt(x, re), got = st ? (key ? val(st, key) : st.values[0]?.[1]) : null; return { name, shown: got, expected: want, ok: near(got, want, tol) }; });
  S.out('STUDY-REGISTER', res.every(r => r.ok) ? 'PASS' : 'FAIL', { bar: x?.start, values: res, tolerance: 'absolute 1e-6 (prices in price units)' });
  await S.closeAll();
}

/** F08.04 session and anchored VWAP (the documented step: anchored from 09:00, values at 11:55 — target-relative here). */
async function vwaps(S) {
  const id = await drawChart(S), bars = S.bars5();
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Session VWAP + envelopes'); await S.ui.redrawn(id, before); }
  // Anchored: the toolbar's anchored-VWAP tool, clicking the bar of 09:00 CT (else the bar 12 bars back when 09:00 is not in the tape bars).
  const a9 = sameDayAt(S.atUs, 9, 0); let ai = bars.findIndex(b => b.start === a9); if (ai < 0 || ai > bars.length - 2) ai = Math.max(0, bars.length - 13);
  await S.fitAll(id);
  await S.ui.panel(id).locator('button[title="Anchored VWAP: click the bar to anchor at"]').click();
  const g = await S.ui.geom(id); await S.ui.page.mouse.click(g.x(ai), g.box.y + 30); await sleep(500);
  const cfg = (await S.ui.state(id)).config, anchored = cfg.studies.find(x => x.type === 'vwapx' && x.settings.mode === 'anchored');
  const at = S.rel(3), j = bars.findLastIndex(b => b.start <= at), back = bars.length - 1 - j, end = bars[j].start + 300e6;
  const { inspection: x } = await S.ui.barCursor(id, back); await S.ui.escape(id);
  const ses = vwapOf(S.sessionRows, S.tick, S.sessionUs, end), anc = vwapOf(S.rows, S.tick, bars[ai].start, end);
  const vs = x?.studies?.filter(s => /^VWAP/.test(s.label)) || [], sesShown = vs.find(s => /session/.test(s.label)), ancShown = vs.find(s => /anchored/.test(s.label));
  const chk = (st, w) => st && near(val(st, ''), w.vwap, 1e-6) && near(val(st, '+1'), w.vwap + w.sigma, 1e-6) && near(val(st, '−1'), w.vwap - w.sigma, 1e-6);
  const ok = Boolean(anchored) && chk(sesShown, ses) && chk(ancShown, anc);
  S.out('STUDY-VWAP', ok ? 'PASS' : 'FAIL', { bar: new Date(bars[j].start / 1000).toISOString(), anchor: { setting: anchored?.settings.anchor, bar: new Date(bars[ai].start / 1000).toISOString() },
    session: { shown: sesShown?.values, expected: { vwap: ses.vwap, sigma: ses.sigma } }, anchored: { shown: ancShown?.values, expected: anc && { vwap: anc.vwap, sigma: anc.sigma } }, units: 'ticks (× tick size = price)' });
  await S.closeAll();
}

/** F08.05 Deep Delta: four size ranges, newest bar per range = the recording's prints filtered by size (and a trades-unit instance). */
async function deepDeltaCheck(S) {
  const id = await drawChart(S), R = [[1, 5], [5, 20], [20, 50], [50, 0]];
  await S.ui.studies(id, async d => {
    const r = await d.add('deepdelta');
    await d.fill(r, [['Mode', 'ranges'], ['Execution unit', 'volume'], ...R.flatMap(([mn, mx], k) => [['Range ' + (k + 1) + ' on', true], ['Range ' + (k + 1) + ' minimum size (≥, 0 = none)', mn], ['Range ' + (k + 1) + ' maximum size (<, 0 = none)', mx]])]);
    const t = await d.add('deepdelta'); await d.fill(t, [['Mode', 'ranges'], ['Execution unit', 'aggregate'], ...R.flatMap(([mn, mx], k) => [['Range ' + (k + 1) + ' on', true], ['Range ' + (k + 1) + ' minimum size (≥, 0 = none)', mn], ['Range ' + (k + 1) + ' maximum size (<, 0 = none)', mx]])]);
  });
  await sleep(600);
  const cfg = (await S.ui.state(id)).config, dds = cfg.studies.filter(x => x.type === 'deepdelta'), last = S.bars5().at(-1), rowsIn = S.rows.filter(r => r.t >= last.start && r.t < last.start + 300e6), res = [];
  for (const [st, unit] of [[dds[0], 'volume'], [dds[1], 'aggregate']]) {
    const shown = await S.ui.data(id, 'dd_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')), want = deepDelta(rowsIn, R, unit);
    const ok = shown?.start === last.start && shown.values?.length === 4 && shown.values.every((v, k) => v && v[0] === want[k].delta && (v[3] ?? 0) === want[k].unknown);
    res.push({ unit, ok, shown: shown?.values?.map(v => v && { delta: v[0], unknown: v[3] }), expected: want, barShown: shown?.start, bar: last.start });
  }
  S.out('STUDY-DEEPDELTA', res.every(r => r.ok) ? 'PASS' : 'FAIL', { ranges: R, instances: res, note: 'classic CVD = session delta is CH-CVD' });
  await S.closeAll();
}

/** F08.09 context studies: Swing Point (3/3), Speed of Tape (60 s), Gap Detector (no prior session in the tape: unknown, never 0). */
async function contextStudies(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { for (const t of ['lib:swing', 'tapespeed', 'lib:gaps']) await d.add(t); });
  await sleep(500);
  const bars = S.bars5(), T = p => toTick(p, S.tick), probes = [0, 2].map(k => bars.length - 1 - k), res = [];
  for (const j of probes) {
    const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j);
    const sw = lastConfirmedSwings(bars.slice(0, j + 1).map(b => ({ high: T(b.high), low: T(b.low) })), 3, 3);
    const lastT = S.rows.filter(r => r.t < bars[j].start + 300e6).at(-1).t, sp = tapeSpeedAt(S.rows, lastT, 60);
    const swing = studyAt(x, /^Swing Point/), speed = studyAt(x, /^Speed of Tape/), gaps = studyAt(x, /^Gap Detector/);
    const priorSession = S.rows.some(r => r.t < S.sessionUs);
    const checks = [['swing high', val(swing, 'high'), sw.high == null ? null : sw.high * S.tick], ['swing low', val(swing, 'low'), sw.low == null ? null : sw.low * S.tick], ['prints/s', val(speed, 'prints'), sp.prints], ['contracts/s', val(speed, 'volume'), sp.volume], ...(priorSession ? [] : [['gap (no prior session)', val(gaps, 'gap'), null]])];
    for (const [name, got, want] of checks) res.push({ bar: bars[j].start, name, shown: got, expected: want, ok: want == null ? got == null : near(got, want, 1e-9) });
  }
  await S.ui.escape(id);
  S.out('STUDY-CONTEXT', res.every(r => r.ok) ? 'PASS' : 'FAIL', { values: res, note: 'Gap Detector values need the prior session (history): manual step on the desk' });
  await S.closeAll();
}

/** F08.06 / F08.07 TradeDesk own studies: TD Effort (z, direction, effort) and TD Pace & Pressure (r, P) at the newest bars; TD ORP opening range. */
async function ownStudies(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { for (const t of ['lib:tdeffort', 'lib:tdpace', 'lib:tdorp']) await d.add(t); });
  await sleep(600);
  const bars = S.bars5(), eff = tdEffort(bars, S.tick), res = [];
  for (const k of [0, 1, 4]) {
    const j = bars.length - 1 - k; if (j < 0) continue;
    const { inspection: x } = await S.ui.barCursor(id, k), e = studyAt(x, /^TD Effort/), p = studyAt(x, /^TD Pace/);
    // Evaluated each whole second of the data clock (DEFINITIONS C3): a bar shows its last evaluation, the last whole second inside it the clock reached.
    const clock = S.rows.at(-1).t, tEval = Math.min(bars[j].start + 300e6 - 1e6, Math.floor(clock / 1e6) * 1e6), pa = paceAt(S.rows, tEval, 10);
    res.push({ bar: bars[j].start, name: 'effort', shown: val(e, 'effort'), expected: eff[j].effort, ok: near(val(e, 'effort'), eff[j].effort, 1e-9) });
    res.push({ bar: bars[j].start, name: 'effort z', shown: val(e, 'z'), expected: eff[j].z, ok: eff[j].z == null ? val(e, 'z') == null : near(val(e, 'z'), eff[j].z, 1e-9) });
    res.push({ bar: bars[j].start, name: 'effort direction', shown: val(e, 'dir'), expected: eff[j].dir, ok: val(e, 'dir') === eff[j].dir });
    res.push({ bar: bars[j].start, name: 'pace rate r (10 s to the bar\'s last evaluated second)', shown: val(p, 'r'), expected: pa.r, ok: near(val(p, 'r'), pa.r, 1e-9) });
    res.push({ bar: bars[j].start, name: 'pace pressure P', shown: val(p, 'P'), expected: pa.P, ok: pa.P == null ? val(p, 'P') == null : near(val(p, 'P'), pa.P, 1e-9) });
  }
  // TD ORP: today's 30-minute opening range from the RTH open (08:30 CT); projections need ≥ 20 earlier sessions (history): none here.
  const { inspection: y } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const orp = studyAt(y, /^TD Opening Range/), open = sameDayAt(S.atUs, 8, 30), orRows = S.rows.filter(r => r.t >= open && r.t < open + 30 * 60e6);
  if (S.atUs >= open + 30 * 60e6 && orRows.length) {
    const H = maxOf(orRows, r => r.price), L = minOf(orRows, r => r.price);
    res.push({ name: 'ORP OR high', shown: val(orp, 'orHigh'), expected: H, ok: near(val(orp, 'orHigh'), H, 1e-9) }, { name: 'ORP OR low', shown: val(orp, 'orLow'), expected: L, ok: near(val(orp, 'orLow'), L, 1e-9) });
    res.push({ name: 'ORP projections without history (insufficient: null)', shown: val(orp, 'up1'), expected: null, ok: val(orp, 'up1') == null && (val(orp, 'sessions') ?? 0) < 20 });
  }
  const pace = studyAt(y, /^TD Pace/);
  S.out('STUDY-OWN', res.every(r => r.ok) ? 'PASS' : 'FAIL', { values: res, paceIntensity: { I: val(pace, 'I'), baseline: val(pace, 'b'), note: 'intensity needs the 30-min baseline (≥ 10 min without gaps): reported, events judged in the manual step' } });
  await S.closeAll();
}

// ---- F09 footprint, profiles, TPO / IB, statistics, resets ---------------------------------------------------------------------------
/** The prints of a time bar [start, start + sec): from a per-bucket index built once (the desk's day has hundreds of thousands of prints). */
export const rowsOfBar = (S, b, sec = 300) => {
  const key = 'idx' + sec; if (!S[key]) { const m = new Map(); for (const r of S.rows) { const k = Math.floor(r.t / (sec * 1e6)) * sec * 1e6, a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } S[key] = m; }
  return S[key].get(b.start) || [];
};
const cellsEqual = (shownRows, want) => { const got = new Map((shownRows || []).map(r => [r[0], [r[1], r[2], r[3]]])); if (got.size !== want.size) return false; for (const [k, c] of want) if ((got.get(k) || []).join() !== c.join()) return false; return true; };
export async function settings(S, id, fields) { await S.ui.chart(id, 'Settings…'); await S.ui.fill(fields); const before = await S.ui.draws(id); await S.ui.button('Save'); return S.ui.redrawn(id, before).catch(() => null); }

/** F09.02 footprint 4-tick rows and the size filter ≥ 10 (prints, then aggressive orders): every visible bar's cells = raw prints grouped / filtered; disclosed. */
async function fpGroup(S) {
  const id = await drawChart(S, { style: 'footprint' }); const bars = S.bars5(), res = [];
  for (const [unit, label] of [['print', 'print'], ['order', 'order']]) {
    await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 4], ['Size filter: minimum contracts (0 = off)', 10], ['Size filter counts', unit]]);
    const fp = await S.ui.data(id, 'footprint');
    for (const b of fp?.bars || []) { const rows = rowsOfBar(S, bars[b.i]), want = footprintCells(rows, S.tick, 4, { minSize: 10, unit: label });
      res.push({ unit, bar: bars[b.i].start, ok: fp.rowTicks === 4 && cellsEqual(b.rows, want.cells) && b.filter && b.filter !== 'off', filter: b.filter, shown: b.shown, total: b.total, expectedShown: { contracts: want.contracts, units: unit === 'print' ? want.prints : null }, expectedTotal: { contracts: rows.reduce((a, r) => a + r.size, 0), prints: rows.length } }); }
  }
  await settings(S, id, [['Size filter: minimum contracts (0 = off)', 0]]);
  const fp = await S.ui.data(id, 'footprint');
  for (const b of fp?.bars || []) { const rows = rowsOfBar(S, bars[b.i]), want = footprintCells(rows, S.tick, 4); const sum = [...want.cells.values()].reduce((a, c) => a + c[0] + c[1] + c[2], 0);
    res.push({ unit: 'none', bar: bars[b.i].start, ok: cellsEqual(b.rows, want.cells) && sum === bars[b.i].volume, conservation: sum === bars[b.i].volume }); }
  await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts-footprint.png') }).catch(() => {});
  // Disclosure: shown / total contracts must match the filtered / raw sums (the field layout is reported).
  const disc = res.filter(r => r.unit !== 'none').every(r => JSON.stringify(r.shown ?? '').includes(String(r.expectedShown.contracts)) && JSON.stringify(r.total ?? '').includes(String(r.expectedTotal.contracts)));
  S.out('FP-GROUP', res.length && res.every(r => r.ok) && disc ? 'PASS' : 'FAIL', { barsChecked: res.length, disclosureMatches: disc, failures: res.filter(r => !r.ok).slice(0, 5), sample: res.slice(0, 2) });
  await S.closeAll();
}

/** F09.03 imbalances (ratio 3, minimum 5, diagonal) over the documented 11:00–11:50 (58 → 8 minutes before the target). */
async function fpImbalance(S) {
  const id = await drawChart(S, { style: 'footprint' }); const bars = S.bars5();
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 1], ['Imbalance comparison', 'diagonal'], ['Imbalance ratio (×)', 3], ['Imbalance minimum volume', 5], ['Imbalance against zero', 'minimum'], ['Stacked imbalance rows', 3]]);
  const t0 = S.rel(58), t1 = S.rel(8);
  // Scroll so the window's bars are drawn: keyboard bar cursor to the window's last bar.
  const j1 = bars.findLastIndex(b => b.start < t1); if (j1 >= 0) { await S.ui.barCursor(id, bars.length - 1 - j1); await S.ui.escape(id); await sleep(300); }
  const fp = await S.ui.data(id, 'footprint'), res = [];
  for (const b of fp?.bars || []) {
    const bar = bars[b.i]; if (!bar || bar.start < t0 || bar.start >= t1) continue;
    const want = imbalances(footprintCells(rowsOfBar(S, bar), S.tick, 1).cells, 1, { ratio: 3, min: 5, stacked: 3 });
    const ok = JSON.stringify(b.buy || []) === JSON.stringify(want.buy) && JSON.stringify(b.sell || []) === JSON.stringify(want.sell) && JSON.stringify(b.stackedBuy || []) === JSON.stringify(want.stackedBuy) && JSON.stringify(b.stackedSell || []) === JSON.stringify(want.stackedSell);
    res.push({ bar: bar.start, ok, shown: { buy: b.buy, sell: b.sell, stackedBuy: b.stackedBuy, stackedSell: b.stackedSell }, expected: want });
  }
  S.out('FP-IMBALANCE', res.length && res.every(r => r.ok) ? 'PASS' : res.length ? 'FAIL' : 'SKIP', { window: [new Date(t0 / 1000).toISOString(), new Date(t1 / 1000).toISOString()], barsChecked: res.length, marks: res.reduce((a, r) => a + r.expected.buy.length + r.expected.sell.length, 0), failures: res.filter(r => !r.ok).slice(0, 4) });
  await S.closeAll();
}

/** F09.04 profiles: VP-LAY composite (fixed column) and the visible-range profile = the recording's trades (desk POC / VA rule). */
async function profileKinds(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { const r = await d.add('vprofiles'); await d.fill(r, [['Layout', 'composite'], ['N sessions / swing legs', 2], ['Placement', 'column']]); });
  await sleep(400);
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Visible volume profile'); await S.ui.redrawn(id, before); }
  await S.fitAll(id);
  const col = await S.ui.data(id, 'vplayColumn'), vis = await S.ui.data(id, 'vpvisible'), g = await S.ui.geom(id), bars = S.bars5();
  const comp = valueArea(volumeProfile(S.sessionRows, S.tick), 70);
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const sp = studyAt(x, /^Session profile/), slice = sp ? { ...Object.fromEntries(sp.values.map(([k, v]) => [k.toLowerCase(), v])), label: sp.label, column: col?.slices?.length ?? null } : null;
  // Visible bars: whole bars whose centre is inside the plot.
  const visIdx = bars.map((_, i) => i).filter(i => { const x = g.x(i) - g.box.x; return x >= 0 && x <= g.plotW; });
  const vRows = visIdx.length ? S.rows.filter(r => r.t >= bars[visIdx[0]].start && r.t < bars[visIdx.at(-1)].start + 300e6) : [], vva = valueArea(volumeProfile(vRows, S.tick), 70);
  const pick = o => o ? { poc: o.poc, vah: o.vah, val: o.val, total: o.total } : null;
  const compOk = slice && slice.poc === comp.poc && slice.vah === comp.vah && slice.val === comp.val && slice.column === 1;
  const visOk = vis && vis.poc === vva.poc && vis.vah === vva.vah && vis.val === vva.val && vis.total === vva.total;
  S.out('PROF-KINDS', compOk && visOk ? 'PASS' : 'FAIL', { composite: { shown: slice, columnSlices: col?.slices?.length ?? null, expected: pick(comp), note: 'tape bars only: the composite of the last 2 sessions holds this session (fewer sessions loaded: stated)' }, visible: { shown: pick(vis), expected: pick(vva), bars: visIdx.length } });
  await S.closeAll();
}

/** F09.05 developing POC / value area (documented: at 10:00 — 118 minutes before the target) = the session's trades through that bar. */
async function profileLevels(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { const r = await d.add('plevels'); await d.fill(r, [['Developing value area high / low', true]]); });
  await sleep(400);
  const bars = S.bars5(), res = [];
  for (const target of [S.rel(118), S.atUs - 1]) {
    const j = bars.findLastIndex(b => b.start <= target); if (j < 0) continue;
    const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j);
    const st = studyAt(x, /^Profile levels/), want = valueArea(volumeProfile(S.sessionRows.filter(r => r.t < bars[j].start + 300e6), S.tick), 70);
    const got = st ? Object.fromEntries(st.values) : null;
    res.push({ bar: bars[j].start, shown: got, expected: { poc: want.poc, vah: want.vah, val: want.val }, ok: !!got && Object.values(got).includes(want.poc) && Object.values(got).includes(want.vah) && Object.values(got).includes(want.val) });
  }
  await S.ui.escape(id);
  S.out('PROF-LEVELS', res.length && res.every(r => r.ok) ? 'PASS' : 'FAIL', { values: res, note: 'naked POC touch time needs a completed earlier session (history): manual step' });
  await S.closeAll();
}

/** F09.06 RTH TPO (30 min periods from 08:30) with its IB (2 periods) and the Initial Balance study (RTH 60 min) = the recording. */
async function tpoIb(S) {
  const rth = sameDayAt(S.atUs, 8, 30); if (S.atUs <= rth) { S.out('TPO-IB', 'SKIP', { note: 'target before the RTH open' }); return; }
  const id = await drawChart(S, { profiles: [{ column: 'tpo', width: 220 }] });
  await S.ui.panel(id).locator('button.tpl', { hasText: 'TPO' }).click({ button: 'right' });
  await S.ui.fill([['Session', 'rth'], ['Period length (minutes from the session or RTH open)', 30], ['Initial balance on the TPO', true], ['IB periods', 2]]); { const before = await S.ui.draws(id); await S.ui.button('Save'); await S.ui.redrawn(id, before); }
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Initial Balance'); await S.ui.redrawn(id, before); }
  const t = await S.ui.data(id, 'tpo'), prof = tpoProfile(S.rows, S.tick, { fromUs: rth, periodSec: 1800 }), va = valueArea(prof.counts, t?.settings?.vaPercent || 70, 'middle');
  const ib = initialBalance(S.rows, rth, 60), T = p => p == null ? null : toTick(p, S.tick);
  const shownTpos = (t?.rows || []).reduce((a, r) => a + r[2], 0), shownPeriods = (t?.periods || []).filter(p => p[4] > 0).length;
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const ibs = studyAt(x, /^Initial Balance/), ibv = ibs ? Object.fromEntries(ibs.values) : null;
  const tib = t?.ib ? (Array.isArray(t.ib) ? t.ib.at(-1) : t.ib) : null;
  const checks = [['TPO prices', t?.rows?.length, prof.prices], ['TPO count', shownTpos, prof.tpos], ['periods', shownPeriods, prof.periods], ['VAH', t?.va?.vah ?? t?.va?.high, va.vah], ['VAL', t?.va?.val ?? t?.va?.low, va.val], ...(va.tied === 1 ? [['POC', t?.poc, va.poc]] : []),
    ['IB study high', ibv?.IBH, T(ib.high)], ['IB study low', ibv?.IBL, T(ib.low)], ['TPO IB high', tib?.high ?? tib?.hi ?? null, T(ib.high)], ['TPO IB low', tib?.low ?? tib?.lo ?? null, T(ib.low)]];
  const bad = checks.filter(([, a, b]) => a !== b);
  S.out('TPO-IB', bad.length ? 'FAIL' : 'PASS', { rthOpen: new Date(rth / 1000).toISOString(), session: t?.settings?.session, compared: checks.map(c => ({ field: c[0], shown: c[1], expected: c[2] })), mismatches: bad.map(c => c[0]), ibStatus: ibs?.label, tpoIbRaw: t?.ib ?? null, pocTies: va.tied });
  await S.closeAll();
}

/** F09.07 COT high / low and COT % (first and last anchor print) on the visible bars = raw prints. */
async function statsCot(S) {
  const id = await drawChart(S, { stats: { enabled: true, rows: ['volume'] } });
  const keys = ['cotHigh', 'cotLow', 'cotHighPct', 'cotLowPct'], labels = { cotHigh: 'Close of trade from high', cotLow: 'Close of trade from low', cotHighPct: 'Close of trade from high %', cotLowPct: 'Close of trade from low %' }, res = [];
  for (const from of ['first', 'last']) {
    await settings(S, id, [...keys.map(k => ['Stats grid row: ' + labels[k], true]), ['Close of trade from', from]]);
    const st = await S.ui.data(id, 'stats'), bars = S.bars5(), exp = bars.map(b => cot(rowsOfBar(S, b), from) || {});
    for (const k of keys) { const shown = st?.values?.[k] || [], want = exp.map(e => e[k] ?? null), n = Math.min(shown.length, want.length); let bad = 0, first = null;
      for (let q = 1; q <= n; q++) { const a = shown[shown.length - q], b = want[want.length - q]; if (!(a === b || near(a, b, 1e-9))) { bad++; first ||= { fromEnd: q, shown: a, expected: b }; } }
      res.push({ from, row: k, compared: n, mismatches: bad, first }); }
  }
  S.out('STATS-COT', res.every(r => r.compared > 0 && !r.mismatches) ? 'PASS' : 'FAIL', { rows: res });
  await S.closeAll();
}

/** F09.08 session rows reset at 08:30 (RTH split) and at a custom 09:00–11:00 window: segment totals = bars of the segment by start. */
async function resets(S) {
  const id = await drawChart(S, { stats: { enabled: true, rows: ['volume', 'sessionVolume', 'sessionDelta'] } });
  const bars = S.bars5(), res = [];
  const segOf = (mode, t) => { const ses = sessionStartUs(t); if (mode === 'eth') return ses; const a = mode === 'rth' ? [8, 30] : [9, 0], b = mode === 'rth' ? [15, 0] : [11, 0]; const o = sameDayAt(ses + 86400e6 / 2, a[0], a[1]), c = sameDayAt(ses + 86400e6 / 2, b[0], b[1]); return t < o ? ses : t < c ? o : c; };
  for (const [mode, path] of [['rth', ['Studies', /^Session reset/, 'RTH split (overnight / regular hours / post-close)']], ['custom', ['Studies', /^Session reset/, /^Custom window/]]]) {
    if (mode === 'custom') { await S.ui.chart(id, ...path); await S.ui.fill([['Reset window from (HH:MM, exchange time)', '09:00'], ['Reset window to (HH:MM, exclusive)', '11:00']]); const before = await S.ui.draws(id); await S.ui.button('Use this window'); await S.ui.redrawn(id, before); }
    else { const before = await S.ui.draws(id); await S.ui.chart(id, ...path); await S.ui.redrawn(id, before); }
    await S.fitAll(id);
    const st = await S.ui.data(id, 'stats'), cfg = (await S.ui.state(id)).config;
    let segV = 0, segD = 0, seg = null; const want = bars.map(b => { const s0 = segOf(mode, b.start); if (s0 !== seg) { seg = s0; segV = 0; segD = 0; } segV += b.volume; segD += b.delta; return { v: segV, d: segD, seg: s0 }; });
    const sv = st?.values?.sessionVolume || [], sd = st?.values?.sessionDelta || [], n = Math.min(sv.length, want.length); let bad = 0, first = null, restarts = 0;
    for (let q = 1; q <= n; q++) { const w = want[want.length - q]; if (sv[sv.length - q] !== w.v || sd[sd.length - q] !== w.d) { bad++; first ||= { fromEnd: q, shown: [sv[sv.length - q], sd[sd.length - q]], expected: [w.v, w.d] }; } }
    for (let q = want.length - n + 1; q < want.length; q++) if (want[q].seg !== want[q - 1].seg) restarts++;
    res.push({ mode, sessionMode: cfg.sessionMode, window: cfg.sessionWindow, compared: n, segmentStartsInView: restarts, mismatches: bad, first });
  }
  S.out('RESET-SEGMENTS', res.every(r => r.compared > 0 && !r.mismatches && r.sessionMode === r.mode) ? 'PASS' : 'FAIL', { modes: res, note: 'a segment start inside the compared bars proves the restart; none in view is reported (segmentStartsInView)' });
  await S.closeAll();
}

// ---- F08.08 drawing alert during replay playback (last: it plays the replay, then seeks back to the target) -----------------------
async function drawingAlert(S) {
  // Prints after the target from the recording (the tape cut later; the rows beyond this run's tape are the ones played).
  const horizon = S.atUs + 15 * 60e6, { records } = await readRecords(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs, toUs: horizon, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'] });
  const later = tapeFrom(records, horizon, { source: S.source }).rows.slice(S.rows.length), lastTick = toTick(S.rows.at(-1).price, S.tick);
  const soon = later.filter(r => r.t <= S.atUs + 5 * 60e6).map(r => toTick(r.price, S.tick));
  if (!soon.length) { S.out('ALERT-DRAWING', 'SKIP', { note: 'no prints in the 5 minutes after the target' }); return; }
  const upward = maxOf(soon) > lastTick, L = upward ? lastTick + 1 : lastTick - 1;
  const hit = later.find(r => upward ? toTick(r.price, S.tick) >= L : toTick(r.price, S.tick) <= L);
  const rulesBefore = await S.page.evaluate(() => window.tradedesk.stores.alertRules.map(r => r.id)), logBefore = await S.page.evaluate(() => window.tradedesk.stores.alertLog.length);
  const id = await drawChart(S), P = await plan(S, id);
  const d = await place(S, id, 'hline', [[P.i(3), L]]);
  // The drawing's dialog → Alert… → crosses, re-arm 0, once; the replay opt-in question accepted.
  const g = await S.ui.geom(id); await S.ui.page.mouse.dblclick(g.x(P.i(8)), g.y(d.points[0].tick)); await S.ui.modal().waitFor({ timeout: 10_000 });
  await S.ui.button('Alert…'); await S.ui.fill([['When price', 'cross'], ['Re-arm distance (ticks; 0 = every crossing; touch re-arms once price is this far away, at least 1)', 0], ['Repeat', 'once']]);
  S.ui.answer({}); await S.ui.button('Save'); await sleep(800);
  const rule = (await S.page.evaluate(() => JSON.parse(JSON.stringify(window.tradedesk.stores.alertRules)))).find(r => !rulesBefore.includes(r.id));
  if (rule) S.alertIds.push(rule.id);
  // Play the replay from its Replay panel (60×), until the alert fires or the clock passes the expected print by a minute.
  const rp = await S.ui.add('replay', { group: S.pid.split('|')[0] }, id, 'below'); S.opened.push(rp); await S.ui.activate(rp); await sleep(1200);
  const panel = S.ui.panel(rp); await panel.locator('select.replay-speed').selectOption('60'); await sleep(300);
  const toasts = new Set(); await panel.locator('button.replay-play').click();
  let ev = null; const until = Date.now() + 120_000;
  while (Date.now() < until) {
    for (const t of await S.ui.toasts()) toasts.add(t);
    ev = await S.page.evaluate(([n, rid]) => window.tradedesk.stores.alertLog.slice(n).find(e => e.rule === rid) ?? null, [logBefore, rule?.id]);
    const clock = (await S.ui.store(S.pid))?.replayAt?.clockUs ?? 0;
    if (ev || (hit && clock > hit.t + 60e6)) break; await sleep(250);
  }
  await panel.locator('button.replay-pause').click(); await sleep(500);
  for (const t of await S.ui.toasts()) toasts.add(t);
  const fired = ev ? (await S.page.evaluate(([n, rid]) => window.tradedesk.stores.alertLog.slice(n).filter(e => e.rule === rid).length, [logBefore, rule?.id])) : 0;
  // Restore: back to the target (the desk's own seek, as run.mjs), alert removed.
  await request(S.page, 'replay', { id: S.pid, action: 'seek', value: S.atUs });
  await waitFor(async () => (await S.ui.store(S.pid))?.replayAt?.clockUs === S.atUs, { timeoutMs: 600_000, what: 'replay back at the target' });
  for (const a of S.alertIds.splice(0)) await request(S.page, 'alert-delete', { id: a }).catch(() => {});
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument').catch(() => {});
  const T = hit ? toTick(hit.price, S.tick) : null;
  const ok = rule?.replay === true && rule.params?.condition === 'cross' && ev && ev.replay === true && ev.time === hit.t && ev.tick === T && fired === 1 && [...toasts].some(t => t.includes(ev.message));
  S.out('ALERT-DRAWING', ok ? 'PASS' : 'FAIL', { line: { tick: L, price: L * S.tick, direction: upward ? 'up' : 'down' }, rule: rule && { id: rule.id, replay: rule.replay, condition: rule.params?.condition, rearm: rule.params?.rearmTicks, repeat: rule.repeat },
    fired: ev && { time: ev.time, tick: ev.tick, price: ev.price, replay: ev.replay, message: ev.message }, firedCount: fired, expected: hit ? { time: hit.t, tick: T, price: hit.price } : null, toasts: [...toasts].slice(0, 5),
    note: 'the chime is a sound (manual step); the event stays in the desk\'s alert log (runtime/desk/alerts-log.ndjson, marked REPLAY) by design' });
  await S.closeAll();
}

/** F05 / suite integrity: no panel of this suite left, alert rules as before, the replay back at the target. */
async function restoreCheck(S) {
  const hosts = await S.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]), rules = await S.page.evaluate(() => window.tradedesk.stores.alertRules.map(r => r.id)).catch(() => []);
  const clock = (await S.ui.store(S.pid))?.replayAt?.clockUs;
  const left = hosts.filter(h => !S.hostsBefore.includes(h)), extraRules = rules.filter(r => !S.rulesBefore.includes(r)), styles = await S.page.evaluate(() => Object.keys(localStorage).filter(k => /style/i.test(k)).map(k => [k, (localStorage.getItem(k) || '').includes('acceptance-style')])).catch(() => []);
  // charts2's two-session replay (when one was opened) is closed again.
  const replays = S.twoGroup ? ((await hook(S.page, 'status').catch(() => null))?.replays || []).filter(r => r.group === S.twoGroup).map(r => r.group) : [];
  const ok = !left.length && !extraRules.length && clock === S.atUs && !styles.some(x => x[1]) && !replays.length;
  S.out('CHARTS-RESTORE', ok ? 'PASS' : 'FAIL', { panelsLeft: left, alertRulesAdded: extraRules, replayClock: { shown: clock, expected: S.atUs }, acceptanceStylesLeft: styles.filter(x => x[1]).map(x => x[0]), twoSessionReplayLeft: replays }, null);
}

export const CHECK_ORDER = [a11y, libPin, barTypes, precision, series, volumePane, markers, hover, drawTypes, boxStyles, copyFiles, rewardRiskCheck, crosshair, htf, instances, inputs, register, vwaps, deepDeltaCheck, contextStudies, ownStudies, fpGroup, fpImbalance, profileKinds, profileLevels, tpoIb, statsCot, resets, ...charts2Checks(), drawingAlert];

/** Run the chart suite on run.mjs's open replay. */
export async function run(ctx) {
  const S = new Suite(ctx);
  S.hostsBefore = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]);
  S.rulesBefore = await ctx.page.evaluate(() => window.tradedesk.stores.alertRules.map(r => r.id)).catch(() => []);
  console.log('[charts] suite on ' + ctx.primary + ' at ' + new Date(ctx.atUs / 1000).toISOString());
  const only = ctx.a.charts ? String(ctx.a.charts).split(',') : null;
  for (const fn of CHECK_ORDER) {
    if (only && !only.includes(fn.name)) continue;
    try { await fn(S); }
    catch (e) { S.out('CHARTS-' + fn.name, 'FAIL', { error: String(e.stack || e).slice(0, 600) }); try { await S.closeAll(); } catch { /* next check */ } }
  }
  await closeTwo(S).catch(() => {}); // charts2's two-session replay, when a filtered run (--charts …) skipped its own close
  await restoreCheck(S).catch(e => S.out('CHARTS-RESTORE', 'FAIL', { error: String(e.message || e) }, null));
  ctx.report.chartsDialogs = S.ui.seenDialogs;
}
export const SUITE = { name: 'charts', run, printExpected: a => printExpected(a) };

// ---- --print-expected: the expected values of the steps that stay manual (no browser; the recording files only) ------------------
export async function printExpected(a = args()) {
  const chicagoUs = text => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim()); if (!m) throw Error('--at must be "YYYY-MM-DD HH:MM[:SS]" (Chicago time)'); return zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) }); };
  const store = resolve(a.store || join(repo, 'runtime', 'live-store')), day = a.day || '2026-10-12', source = a.source || 'rithmic', key = a.primary || 'CME:ESZ6';
  const atUs = a.at ? chicagoUs(a.at) : chicagoUs(day + ' 11:58:00'), tick = Number(a.tick || 0.25), TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'];
  const ses = sessionStartUs(atUs), prevSes = sessionStartUs(ses - 1), from = prevSes - 3 * 86400e6; // the previous session (a weekend: Friday's)
  const { records } = await readRecords(store, { source, key, fromUs: from, toUs: atUs + 15 * 60e6, types: TYPES });
  const all = tapeFrom(records, atUs + 15 * 60e6, { source }).rows, rows = all.filter(r => r.t < atUs), cur = rows.filter(r => r.t >= ses), prev = rows.filter(r => r.t < ses);
  const T = p => toTick(p, tick), P = k => k == null ? null : +(k * tick).toFixed(6), iso = us => us == null ? null : new Date(us / 1000).toISOString();
  const out = { note: 'Expected values for the manual chart steps (docs/ACCEPTANCE.md), re-derived from the recording files only. Prices in price units.', store, source, instrument: key, target: iso(atUs), sessionStart: iso(ses), tickSize: tick };
  const lastPrev = prev.at(-1), firstCur = cur[0];
  out.F06_06_prevClose = lastPrev ? { previousSessionLastTrade: P(T(lastPrev.price)), at: iso(lastPrev.t), changeAtTarget: P(T(cur.at(-1)?.price ?? 0) - T(lastPrev.price)) } : 'no earlier session recorded: the readout reads "prev close: not loaded" on a tick-only chart; with minute history it uses the provider\'s Friday close (check by eye)';
  out.F08_09_gapDetectorETH = lastPrev && firstCur ? { priorClose: P(T(lastPrev.price)), open: P(T(firstCur.price)), gapTicks: T(firstCur.price) - T(lastPrev.price), filledAt: iso((cur.find(r => (T(firstCur.price) >= T(lastPrev.price) ? T(r.price) <= T(lastPrev.price) : T(r.price) >= T(lastPrev.price))) || {}).t ?? null) } : 'needs the previous session in the recording';
  if (prev.length) { const va = valueArea(volumeProfile(prev.filter(r => r.t >= prevSes), tick), 70); const touch = cur.find(r => T(r.price) === va.poc);
    out.F09_05_nakedPoc = { previousSession: iso(prevSes), poc: P(va.poc), vah: P(va.vah), val: P(va.val), firstTradedAgain: iso(touch?.t ?? null) }; }
  else out.F09_05_nakedPoc = 'needs the previous session in the recording';
  const tEval = Math.floor((rows.at(-1)?.t ?? atUs) / 1e6) * 1e6; out.F08_06_tdPace = { evaluatedAt: iso(tEval), ...paceAt(rows, tEval, 10), note: 'r in contracts/s, P = pressure; events need the 30-min baseline (definition steps 2–7)' };
  const rth = sameDayAt(atUs, 8, 30), ib = initialBalance(rows, rth, 60); out.F09_06_ib60 = { rthOpen: iso(rth), high: ib.high, low: ib.low, complete: ib.complete };
  const after = all.filter(r => r.t > atUs).slice(0, 1); out.F08_08_nextPrint = after[0] ? { at: iso(after[0].t), price: after[0].price } : null;
  console.log(JSON.stringify(out, null, 2));
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) && process.argv.includes('--print-expected')) await printExpected();
