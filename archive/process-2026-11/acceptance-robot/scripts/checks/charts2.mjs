// Final acceptance — chart suite, second batch (acceptance/charts2; run with `run.mjs --suite charts`): the remaining chart
// steps of docs/ACCEPTANCE.md — period and delta bars, navigation, handle drag, roll paste, zoom cancel, reload, MBO input,
// rolling / percent VWAP, Deep Delta "Order", TD Pace events, footprint modes, prev close / naked POC / composite / session
// levels / Session Marker on a two-session replay, FX overlay, journal scenario from a drawing, copied image, correlation
// captions — and pixel probes for the "look" steps (Renko / P&F, series modes, HTF, footprint numbers / colours / dominant
// side, TPO split, reset lines, bubbles). Driven through the desk's real UI on run.mjs's replay; expected values from the
// recording files and the docs only (lib/recording.mjs, lib/expect*.mjs; never desk code). Each check restores what it
// changed; CHARTS-RESTORE (charts.mjs) checks the rest.
import { join } from 'node:path';
import { readdir, writeFile } from 'node:fs/promises';
import { sleep, waitFor, request, hook } from '../lib/browser.mjs';
import { readRecords, tapeFrom, folderOf } from '../lib/recording.mjs';
import { streamRecords, streamWarmup } from '../lib/flow-expect.mjs';
import { toTick, timeBars, sessionStartUs, valueArea, volumeProfile, zoneTime, tpoProfile } from '../lib/expect.mjs';
import { renkoBricks, pnfColumns, vwapOf, sma, sameDayAt } from '../lib/expect-charts.mjs';
import { perMinute, periodBars, deltaBars, rollingVwap, envelope, sessionMarks, sessionLevelsOf, nakedPoc, paceEvents, OrderRowBuilder, orderDelta, icebergBooked, compactCount, sampleWindow, decodePng, rgbOf, blend, close, tradingDateOf } from '../lib/expect-charts2.mjs';
import { clearSpan } from '../lib/expect-charts2.mjs';
import { drawChart, place, plan, settings, studyAt, val, rowsOfBar, compareBars, near, STAT_ROWS } from './charts.mjs';
import { paceRestartAt } from './studies.mjs';

const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR']; // the tape's lines (no BB: these checks need no best bid / offer)
const iso = us => us == null ? null : new Date(us / 1000).toISOString();
const chicagoUs = text => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim()); if (!m) throw Error('--two-at must be "YYYY-MM-DD HH:MM[:SS]" (Chicago time)'); return zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) }); };
/** A Templates-bar button by its exact label ("OF-Δ" is not "OF-ΔV"). */
/**
 * Harness self-test (--perturb-charts <id,…|all>, never on a desk run): those checks' expected values are changed on purpose,
 * so each must FAIL — proof that a check can fail. Results of a perturbed run are not about the desk.
 */
export const CHARTS2_IDS = ['CH-PERIODBARS', 'CH-HISTWINDOW', 'CH-DELTABARS', 'CH-NAV', 'DRAW-HANDLE', 'DRAW-ROLLPASTE', 'CH-ZOOMESC', 'STUDY-MBOINPUT', 'STUDY-VWAP-ROLLING', 'STUDY-DD-ORDER', 'STUDY-PACE-EVENTS', 'FP-MODES',
  'CH-PREVCLOSE', 'STUDY-SESSIONLEVELS', 'PROF-NAKED', 'PROF-COMPOSITE2', 'CH-SESSMARK', 'CH-OVERLAY-FX', 'JRNL-RR-SCENARIO', 'CH-COPYIMAGE', 'CORR-CAPTIONS',
  'LOOK-RENKO-PNF', 'LOOK-SERIES', 'LOOK-HTF', 'LOOK-FP-FORMAT', 'LOOK-FP-DOMINANT', 'LOOK-TPO-SPLIT', 'LOOK-RESET-LINES', 'LOOK-BUBBLES', 'STUDY-RELOAD', 'DRAW-DEFAULTSTYLE'];
export function pert(S, id) {
  if (!S.pertSet) {
    const arg = S.a?.perturbCharts ? String(S.a.perturbCharts) : null;
    if (arg && S.label === 'desk') throw Error('--perturb-charts is a harness self-test; never on a desk run');
    S.pertSet = new Set(arg === 'all' ? CHARTS2_IDS : arg ? arg.split(',') : []);
    if (S.pertSet.size) S.report.perturbedCharts = [...S.pertSet].join(', ') + ': expected values changed on purpose (harness self-test; results are not about the desk)';
  }
  return S.pertSet.has(id);
}
const tplButton = (S, id, label) => S.ui.panel(id).locator('button.tpl').filter({ hasText: new RegExp('^\\s*' + label.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '\\s*$') }).first();
const dist = (a, b) => a && b ? Math.max(...[0, 1, 2].map(k => Math.abs(a[k] - b[k]))) : Infinity;
const T = (S, p) => toTick(p, S.tick);
const ohlcTicks = (S, b) => ({ ...b, open: T(S, b.open), high: T(S, b.high), low: T(S, b.low), close: T(S, b.close) });
/** Theme colours as RGB. */
async function colours(S, ...keys) { const t = await S.ui.theme(...keys); return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, rgbOf(v)])); }
async function shot(S, id, name) { await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'charts2-' + name + '.png') }).catch(() => {}); }
/** Press a chart key (plot focused) and wait for the draw. */
async function key(S, id, k) { const before = await S.ui.draws(id); await S.ui.focusPlot(id); await S.ui.page.keyboard.press(k); return S.ui.redrawn(id, before, { timeoutMs: 15_000 }).catch(() => S.ui.info(id, false)); }
/** Bar index i drawn wholly inside the plot (its slot [x − spacing / 2, x + spacing / 2] within the canvas's plot area). */
const inside = g => i => g.x(i) - g.r.spacing / 2 >= g.box.x && g.x(i) + g.r.spacing / 2 <= g.box.x + g.plotW;
/** Zoom in with '+' until the chart's spacing reaches `px` (at most 25 presses). */
/** Then End (scroll to the newest bar): '+' keeps the right edge's bar index, so the right margin a fit-all view set in bars widens
 * with the zoom (434 Renko bricks at 1.5 px → 18 px pushed every brick out of the plot on the desk's recording). */
async function zoomTo(S, id, px) { for (let k = 0; k < 25; k++) { const r = (await S.ui.info(id, false)).rendered; if (r.spacing >= px) break; await key(S, id, '+'); } await key(S, id, 'End'); return (await S.ui.info(id, false)).rendered; }

// ---- two-session replay (prev close, naked POC, composite, session levels, Session Marker, period bars) --------------------------
/**
 * A second replay of the primary holding the previous recorded session and the target's session up to the target (the
 * 2026-10-12 recording has the previous session where its day folder exists; `--two-at` chooses another target). null with
 * the reason when no earlier session is recorded within 6 days.
 */
async function twoSession(S) {
  if (S.two !== undefined) return S.two;
  S.two = null; S.twoWhy = null;
  const at = S.a.twoAt ? chicagoUs(S.a.twoAt) : S.atUs, ses = sessionStartUs(at), atDay = new Date(at / 1000).toISOString().slice(0, 10);
  let days = []; try { days = (await readdir(S.store)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && d < atDay && d >= new Date((ses - 6 * 86400e6) / 1000).toISOString().slice(0, 10)).sort().reverse(); } catch { /* no store */ }
  let lastPrev = null;
  for (const d of days) {
    try { await readdir(join(S.store, d, S.source, folderOf(S.primary))); } catch { continue; }
    const from = Date.parse(d + 'T00:00:00Z') * 1000, { records } = await readRecords(S.store, { source: S.source, key: S.primary, fromUs: from, toUs: Math.min(ses - 1, from + 86400e6 - 1), types: TYPES });
    const rows = tapeFrom(records, ses - 1, { source: S.source }).rows.filter(r => r.t < ses);
    if (rows.length) { lastPrev = rows.at(-1); break; }
  }
  if (!lastPrev) { S.twoWhy = 'no earlier session of ' + S.primary + ' recorded in the 6 days before ' + iso(ses) + ' (' + S.source + '); run with --two-at "<a later target>" whose previous session is recorded'; return null; }
  const prevSes = sessionStartUs(lastPrev.t), fromUs = prevSes, toUs = at + 60e6;
  const { records } = await readRecords(S.store, { source: S.source, key: S.primary, fromUs, toUs: at, types: TYPES });
  const rows = tapeFrom(records, at, { source: S.source }).rows;
  const t0 = Date.now(), opened = await request(S.page, 'replay-open', { source: S.source, keys: [S.primary], fromUs, toUs, speed: 1 });
  S.changes.openedReplay(opened.group); S.twoGroup = opened.group;
  const id = opened.ids[0]; await request(S.page, 'replay', { id, action: 'seek', value: at });
  const seekMs = Date.now() - t0;
  S.two = { group: opened.group, id, at, ses, prevSes, rows, prev: rows.filter(r => r.t < ses), cur: rows.filter(r => r.t >= ses), seekMs };
  console.log('[charts2] two-session replay ' + opened.group + ': previous session ' + iso(prevSes) + ' (' + S.two.prev.length + ' prints), target ' + iso(at) + ' (' + S.two.cur.length + '), open + seek ' + seekMs + ' ms');
  return S.two;
}
/** A chart on the two-session replay (tick tape only), drawn once its store is at the target. */
async function twoChart(S, config = {}) {
  const two = S.two;
  const id = await S.ui.add('chart', { link: 'none', marketId: two.id, config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: STAT_ROWS }, studies: [], historyPrecision: 'tick', ...config } }, S.anchor, S.anchor ? 'within' : 'right');
  if (!S.anchor) S.anchor = id; S.opened.push(id);
  await waitFor(async () => { const s = await S.ui.store(two.id); return s?.ready && s.replayAt?.clockUs === two.at; }, { timeoutMs: 600_000, what: 'two-session replay at the target' });
  await S.ui.show(id); return id;
}
const twoSkip = (S, ids) => { for (const id of ids) S.out(id, 'SKIP', { note: S.twoWhy }); };
async function closeTwo(S) {
  if (!S.twoGroup) return;
  const st = await hook(S.page, 'status').catch(() => null), r = (st?.replays || []).find(x => x.group === S.twoGroup);
  if (r) await request(S.page, 'replay', { id: r.ids[0], action: 'close' }).catch(() => {});
  // Closed: gone from the hub's status (sent once a second); run.mjs's restore then has nothing left to close.
  await waitFor(async () => !((await hook(S.page, 'status').catch(() => null))?.replays || []).some(x => x.group === S.twoGroup), { timeoutMs: 15_000, what: 'two-session replay closed' }).catch(() => {});
  S.changes.replays?.delete?.(S.twoGroup); S.twoClosed = true;
}

// ---- F06.01 day / week / month bars; history windows ----------------------------------------------------------------------------
export async function periodBarsCheck(S) {
  const two = await twoSession(S), rows = two ? two.rows : S.rows, where = two ? 'two-session replay' : 'run replay';
  const id = two ? await twoChart(S) : await drawChart(S), res = [];
  for (const [label, unit] of [['1D', 'day'], ['1W', 'week'], ['1Mo', 'month']]) {
    const before = await S.ui.draws(id); await S.ui.spec(id, label); await S.ui.redrawn(id, before);
    await S.fitAll(id);
    const { bars: shown } = await S.exportCsv(id), want = periodBars(rows, S.tick, unit);
    if (pert(S, 'CH-PERIODBARS')) want[0].volume += 1;
    const cmp = compareBars(shown, want, ['start', 'open', 'high', 'low', 'close', 'volume', 'buy', 'sell', 'trades']);
    res.push({ spec: label, shown: shown.length, expected: want.length, dates: want.map(b => b.date), compared: cmp.compared, mismatches: cmp.mismatches.slice(0, 6), ok: shown.length === want.length && cmp.compared === want.length && !cmp.mismatches.length });
  }
  await shot(S, id, 'period');
  S.out('CH-PERIODBARS', res.every(r => r.ok) ? 'PASS' : 'FAIL', { on: where, specs: res, rule: 'trades grouped by trading date (17:00 CT session → next day); week Monday–Sunday; month calendar; start 00:00 CT (docs/CHART.md#bars)' });
  await S.closeAll();
}
/** F06.01 history window menu: a window change asks the history of that window once; the same window is never asked again. */
export async function historyWindow(S) {
  const id = await S.chart({ historyPrecision: 'minute', historyDays: 3 }), spy = await S.ui.spyRequests(), res = [];
  try {
    const ask = async (path, n) => { const t0 = Date.now(); await S.ui.chart(id, ...path); await sleep(1500); return (await spy.read('bars')).filter(x => x.at >= t0).slice(0, n + 1); };
    const m5 = await ask(['History', 'Intraday history: 5 days'], 1), m5b = await ask(['History', 'Intraday history: 5 days'], 1);
    const minute = m5[0]?.args, wantDays = pert(S, 'CH-HISTWINDOW') ? 6 : 5;
    res.push({ step: 'Intraday history: 5 days (time bars)', requests: m5.length, type: minute?.type, days: minute ? (minute.end - minute.start) / 86400 : null, ok: m5.length === 1 && minute?.type === 'minute' && minute.end - minute.start === wantDays * 86400 });
    res.push({ step: 'same window again', requests: m5b.length, ok: m5b.length === 0 });
    const before = await S.ui.draws(id); await S.ui.spec(id, '1D'); await S.ui.redrawn(id, before); await sleep(800);
    const y1 = await ask(['History', 'Day / week / month history: 2 years'], 1), daily = y1[0]?.args;
    res.push({ step: '1D: Day / week / month history 2 years', requests: y1.length, type: daily?.type, days: daily ? (daily.end - daily.start) / 86400 : null, ok: y1.length === 1 && daily?.type === 'daily' && daily.end - daily.start === 730 * 86400 });
    const cfg = (await S.ui.state(id)).config;
    res.push({ step: 'saved', historyDays: cfg.historyDays, periodDays: cfg.periodDays, ok: cfg.historyDays === 5 && cfg.periodDays === 730 });
  } finally { await spy.stop(); }
  S.out('CH-HISTWINDOW', res.every(r => r.ok) ? 'PASS' : 'FAIL', { steps: res, note: 'the desk\'s own history request (protocol "bars") read as it is sent; a replay has no provider, so what it returns is not judged (the band is CH-PRECISION)' });
  await S.closeAll();
}

// ---- F06.02 delta bars: overshoot readout, no-side note --------------------------------------------------------------------------
export async function deltaBarsCheck(S) {
  const id = await drawChart(S), rows = S.rows, sizes = rows.map(r => r.size).sort((a, b) => a - b);
  // A threshold giving a few dozen bars: N = round(|session delta path| / 40), at least 20 contracts and the largest print.
  const N = Math.max(20, sizes.at(-1), Math.round(rows.reduce((a, r) => a + r.size, 0) / 400));
  const before = await S.ui.draws(id); await S.ui.spec(id, N + 'Δ'); await S.ui.redrawn(id, before); await S.fitAll(id);
  const { bars: shown } = await S.exportCsv(id), want = deltaBars(rows, S.tick, N);
  if (pert(S, 'CH-DELTABARS')) want.at(-1).volume += 1;
  const cmp = compareBars(shown, want, ['open', 'high', 'low', 'close', 'volume', 'buy', 'sell', 'trades']);
  // Readout over completed bars: overshoot = |Δ| − N when above 0; "without aggressor side" when a bar has no-side volume.
  const g = await S.ui.geom(id), n = g.r.bars, probes = [], vis = Math.floor(g.plotW / g.r.spacing);
  for (let k = 1; k <= Math.min(8, n - 1, vis - 1); k++) {
    const i = n - 1 - k, w = want[want.length - 1 - k]; await S.ui.hoverBar(id, i);
    const r = await S.ui.panel(id).evaluate(el => ({ over: el.querySelector('.chart-readout .chart-overshoot')?.textContent ?? null, sides: el.querySelector('.chart-readout .chart-sides')?.textContent ?? null, start: Number(el.querySelector('.chart-readout')?.dataset.barStart) }));
    const overOk = w.overshoot > 0 ? r.over?.startsWith('overshoot ') && r.over.includes('trades are never split') : r.over == null;
    const overVal = r.over ? Number(/overshoot ([\d.]+)/.exec(r.over)?.[1]) : 0;
    probes.push({ bar: w.start, overshoot: { shown: r.over, expected: w.overshoot }, noSide: { shown: r.sides, expected: w.noSide }, ok: overOk && (w.overshoot < 1000 ? overVal === w.overshoot : true) && (w.noSide > 0 ? Boolean(r.sides?.includes('without aggressor side')) : r.sides == null) });
  }
  await S.ui.page.mouse.move(2, 2);
  const noSideBars = want.filter(b => b.noSide > 0).length;
  const ok = cmp.compared > 0 && !cmp.mismatches.length && shown.length <= want.length && probes.length > 0 && probes.every(p => p.ok);
  S.out('CH-DELTABARS', ok ? 'PASS' : 'FAIL', { spec: N + 'Δ', barsShown: shown.length, barsExpected: want.length, compared: cmp.compared, mismatches: cmp.mismatches.slice(0, 6), readout: probes, noSideBarsExpected: noSideBars, note: noSideBars ? undefined : 'every print of this replay has a side: the no-side note is checked as absent' });
  await S.closeAll();
}

// ---- F06.07 navigation local to one chart ---------------------------------------------------------------------------------------
export async function navCheck(S) {
  const a = await drawChart(S), b = await drawChart(S, {}, a, 'below'); await S.ui.activate(a); await sleep(400);
  const view = async id => { const r = (await S.ui.info(id, false)).rendered; return { spacing: r.spacing, rightIndex: r.rightIndex, top: r.top, follow: r.follow, bars: r.bars }; };
  const clock0 = (await S.ui.store(S.pid)).replayAt.clockUs, B0 = await view(b), steps = [];
  const cfg = (await S.ui.state(a)).config, g0 = await S.ui.geom(a);
  const step = async (name, act, judge) => { const before = await view(a); await act(); await sleep(400); const after = await view(a), other = await view(b); steps.push({ step: name, before, after, otherUnchanged: JSON.stringify(other) === JSON.stringify(B0), ok: judge(before, after) && JSON.stringify(other) === JSON.stringify(B0) }); };
  // Drag the plot 6 bars to the right (older bars come in): rightIndex − 6, follow off.
  await step('drag plot', async () => { const g = await S.ui.geom(a), m = S.ui.page.mouse, x = g.box.x + g.plotW / 2, y = g.box.y + g.box.height / 3, dx = 6 * g.r.spacing; await m.move(x, y); await m.down(); await m.move(x + dx / 2, y, { steps: 3 }); await m.move(x + dx, y, { steps: 3 }); await m.up(); },
    (p, q) => near(q.rightIndex, p.rightIndex - (pert(S, 'CH-NAV') ? 7 : 6), 0.6) && q.follow === false);
  await step('wheel (zoom)', async () => { const g = await S.ui.geom(a); await S.ui.page.mouse.move(g.box.x + g.plotW / 2, g.box.y + g.box.height / 3); await S.ui.page.mouse.wheel(0, -240); }, (p, q) => Math.abs(q.spacing - p.spacing) > 0.01);
  await step('PageUp (one page left)', () => key(S, a, 'PageUp'), (p, q) => q.rightIndex < p.rightIndex - 0.5 * (g0.plotW / p.spacing) && near(q.spacing, p.spacing, 1e-9));
  await step('End (return to latest)', () => key(S, a, 'End'), (p, q) => near(q.rightIndex, q.bars - 1 + Math.max(0.6, cfg.rightMargin / q.spacing), 0.01));
  await step('F (fit all bars)', () => key(S, a, 'f'), (p, q) => near(q.spacing, Math.max(1, Math.min(400, (g0.plotW - cfg.rightMargin) / q.bars)), 0.02) && near(q.rightIndex, q.bars - 1 + Math.max(0.6, cfg.rightMargin / q.spacing), 0.01));
  const clock1 = (await S.ui.store(S.pid)).replayAt.clockUs;
  S.out('CH-NAV', steps.every(s => s.ok) && clock1 === clock0 ? 'PASS' : 'FAIL', { steps, otherChartView: B0, replayClock: { before: clock0, after: clock1 }, rightMargin: cfg.rightMargin, rule: 'docs/CHART.md#navigation: view changes of one chart; no other chart, clock or replay moves' });
  await S.closeAll();
}

// ---- F07.01 drag one handle moves one anchor; body drag moves all ----------------------------------------------------------------
export async function handleDrag(S) {
  const id = await drawChart(S), P = await plan(S, id), bars = S.bars5(), { i, mid, span } = P;
  const d = await place(S, id, 'trend', [[i(12), mid - span], [i(4), mid + span]]); await S.ui.page.keyboard.press('Escape');
  const g = await S.ui.geom(id), m = S.ui.page.mouse, p0 = d.points[0], p1 = d.points[1], i1 = bars.findIndex(b => b.start === p1.time);
  // Select it (click its middle), then drag handle B two bars right and three ticks down.
  const midX = (g.x(i(12)) + g.x(i(4))) / 2, midY = (g.y(p0.tick) + g.y(p1.tick)) / 2;
  await m.click(midX, midY); await sleep(200);
  const to = [i1 + 2, p1.tick - 3];
  await m.move(g.x(i1), g.y(p1.tick)); await m.down(); await m.move(g.x(to[0]) - 4, g.y(to[1]) + 2, { steps: 4 }); await m.move(g.x(to[0]), g.y(to[1]), { steps: 2 }); await m.up(); await sleep(250);
  const after = (await S.ui.state(id)).config.drawings.find(x => x.id === d.id);
  const handleOk = after && after.points[0].time === p0.time && after.points[0].tick === p0.tick && after.points[1].time === bars[to[0] + (pert(S, 'DRAW-HANDLE') ? 1 : 0)]?.start && Math.abs(after.points[1].tick - to[1]) <= 1;
  // Body drag: both points move by the same bar and tick offsets.
  const g2 = await S.ui.geom(id), a0 = after.points[0], a1 = after.points[1], j0 = bars.findIndex(b => b.start === a0.time), j1 = bars.findIndex(b => b.start === a1.time);
  const bx = (g2.x(j0) + g2.x(j1)) / 2, by = (g2.y(a0.tick) + g2.y(a1.tick)) / 2;
  await m.move(bx, by); await m.down(); await m.move(bx - g2.r.spacing, by + 2 * g2.r.tickPx, { steps: 4 }); await m.move(bx - 2 * g2.r.spacing, by + 4 * g2.r.tickPx, { steps: 3 }); await m.up(); await sleep(250);
  const moved = (await S.ui.state(id)).config.drawings.find(x => x.id === d.id), dt0 = moved.points[0].time - a0.time, dt1 = moved.points[1].time - a1.time, dk0 = moved.points[0].tick - a0.tick, dk1 = moved.points[1].tick - a1.tick;
  const bodyOk = dt0 === dt1 && dk0 === dk1 && dt0 !== 0 && dk0 !== 0;
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument'); await sleep(150);
  S.out('DRAW-HANDLE', handleOk && bodyOk ? 'PASS' : 'FAIL', { placed: d.points, handleDrag: { to: { time: bars[to[0]]?.start, tick: to[1] }, after: after?.points, onePointMoved: handleOk }, bodyDrag: { before: after?.points, after: moved?.points, sameOffsets: bodyOk } });
  await S.closeAll();
}

// ---- F07.03 paste onto another contract of the same product (roll transform question) -------------------------------------------
export async function rollPaste(S) {
  const root = s => /^([A-Z0-9]+?)[FGHJKMNQUVXZ]\d{1,2}$/.exec(s)?.[1] ?? null, [ex, sym] = S.primary.split(':');
  const other = S.keys.find(k => k !== S.primary && k.split(':')[0] === ex && root(k.split(':')[1]) === root(sym) && S.exp[k]?.tickSize === S.tick);
  if (!other) { S.out('DRAW-ROLLPASTE', 'SKIP', { note: 'needs another contract of ' + root(sym) + ' in the replay (e.g. --keys …,' + ex + ':' + root(sym) + 'H7): none of ' + S.keys.join(', ') }); return; }
  const a = await drawChart(S), P = await plan(S, a), { i, mid, span } = P;
  await place(S, a, 'hline', [[i(5), mid + span]]); await place(S, a, 'trend', [[i(12), mid - span], [i(3), mid + span]]);
  const src = (await S.ui.state(a)).config.drawings; await S.ui.chart(a, 'Drawings', 'Copy all drawings (2)');
  const c = await S.ui.add('chart', { link: 'none', marketId: S.idOf[other], config: { spec: { kind: 'time', seconds: 300 }, profiles: [], panes: [], stats: { enabled: false, rows: STAT_ROWS }, studies: [], historyPrecision: 'tick' } }, a, 'below'); S.opened.push(c); await S.ui.show(c);
  const asked = () => S.ui.seenDialogs.at(-1)?.message || '';
  // Empty answer: cancelled, nothing placed.
  S.ui.answer({ value: '' }); await S.ui.chart(c, 'Drawings', 'Paste drawings'); await sleep(300); const cancelled = (await S.ui.state(c)).config.drawings.length, q1 = asked();
  // "same": same prices.
  S.ui.answer({ value: 'same' }); await S.ui.chart(c, 'Drawings', 'Paste drawings'); await sleep(300); const same = (await S.ui.state(c)).config.drawings;
  const sameOk = same.length === 2 && same.every((d, k) => d.points.every((p, j) => p.tick === src[k].points[j].tick));
  S.ui.answer({}); await S.ui.chart(c, 'Drawings', 'Delete all drawings on this instrument'); await sleep(150);
  // "back" with a difference of 4 ticks: every tick + 4.
  const diff = 4 * S.tick; S.ui.answer({ value: 'back' }, { value: String(diff) }); await S.ui.chart(c, 'Drawings', 'Paste drawings'); await sleep(300); const back = (await S.ui.state(c)).config.drawings;
  const shift = pert(S, 'DRAW-ROLLPASTE') ? 5 : 4, backOk = back.length === 2 && back.every((d, k) => d.points.every((p, j) => p.tick === src[k].points[j].tick + shift));
  for (const id of [a, c]) { S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument').catch(() => {}); await sleep(150); }
  const ok = cancelled === 0 && /same product, another contract/.test(q1) && sameOk && backOk;
  S.out('DRAW-ROLLPASTE', ok ? 'PASS' : 'FAIL', { from: S.primary, to: other, question: q1.slice(0, 200), cancelledLeft: cancelled, same: sameOk, back: { diff, ok: backOk, shown: back.map(d => d.points.map(p => p.tick)), expected: src.map(d => d.points.map(p => p.tick + 4)) } });
  await S.closeAll();
}

// ---- F07.04 Escape cancels a zoom box in progress ---------------------------------------------------------------------------------
export async function zoomEscape(S) {
  const id = await drawChart(S), P = await plan(S, id), g = await S.ui.geom(id), m = S.ui.page.mouse;
  const view = async () => { const r = (await S.ui.info(id, false)).rendered; return { spacing: r.spacing, rightIndex: r.rightIndex, top: r.top, tickPx: r.tickPx, autoScale: r.autoScale }; };
  const v0 = await view(), x0 = g.x(P.i(14)), x1 = g.x(P.i(6)), y0 = g.y(P.mid + P.span), y1 = g.y(P.mid - P.span);
  await S.ui.focusPlot(id);
  await S.ui.page.keyboard.down('Alt'); await m.move(x0, y0); await m.down(); await m.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 3 }); await m.move(x1, y1, { steps: 3 });
  await S.ui.page.keyboard.press('Escape'); await m.up(); await S.ui.page.keyboard.up('Alt'); await sleep(400);
  const v1 = await view();
  // Control: the same box without Escape zooms (so the cancel is what kept the view).
  await S.ui.page.keyboard.down('Alt'); await m.move(x0, y0); await m.down(); await m.move(x1, y1, { steps: 4 }); await m.up(); await S.ui.page.keyboard.up('Alt'); await sleep(400);
  const v2 = await view();
  const want = pert(S, 'CH-ZOOMESC') ? { ...v0, spacing: v0.spacing + 1 } : v0, ok = JSON.stringify(v1) === JSON.stringify(want) && Math.abs(v2.spacing - v0.spacing) > 0.5;
  S.out('CH-ZOOMESC', ok ? 'PASS' : 'FAIL', { before: v0, afterEscape: v1, withoutEscape: v2, rule: 'docs/CHART.md#inspection: the zoom box, Escape cancels' });
  await S.closeAll();
}

// ---- F08.02 a study of the MBO-derived iceberg input ------------------------------------------------------------------------------
export async function mboInput(S) {
  const st = await S.ui.store(S.pid);
  // Like STUDY-DD-ORDER: the iceberg input needs the replay's MBO book (the desk's 2026-10-23 replay was still `rebuilding`).
  if (st?.mboState !== 'ready') { S.out('STUDY-MBOINPUT', 'SKIP', { mboState: st?.mboState ?? null, note: 'the replay market has no MBO book (mboState ' + st?.mboState + '): the MBO-derived iceberg input needs market-by-order data' }); return; }
  const id = await drawChart(S);
  let options = null;
  await S.ui.studies(id, async d => { const r = await d.add('lib:ma'); options = await d.options(r, 'Input'); await d.fill(r, [['Length (bars)', 3], ['Input', 'mbo:iceberg']]); await d.name(r, 'MA of icebergs'); });
  await sleep(1500);
  const bars = S.bars5(), sigs = await hook(S.page, 'signals', S.pid) || [], ends = bars.map(b => ({ start: b.start, end: b.start + 300e6 }));
  // Chart input (docs/STUDIES.md#chart-inputs): a time bar ends at start + period, the newest one too — it books the increases
  // known so far (only other bar types leave the newest unknown); every increase is known by the clock, before that end.
  const lastComplete = bars.at(-1).start + 300e6;
  const booked = icebergBooked(sigs, ends, lastComplete); if (pert(S, 'STUDY-MBOINPUT')) for (let q = 0; q < booked.length; q++) if (booked[q] != null) booked[q] += 3;
  const want = sma(booked, 3), res = [];
  for (const k of [1, 2, 3, 5]) {
    const j = bars.length - 1 - k; if (j < 0) continue;
    const { inspection: x } = await S.ui.barCursor(id, k); const got = val(studyAt(x, /^MA of icebergs/), 'ma');
    res.push({ bar: iso(bars[j].start), shown: got, expected: want[j], booked: booked.slice(Math.max(0, j - 2), j + 1), ok: want[j] == null ? got == null : near(got, want[j], 1e-9) });
  }
  const { inspection: newest } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const newestVal = val(studyAt(newest, /^MA of icebergs/), 'ma');
  const offered = Array.isArray(options) && options.some(o => o[0] === 'mbo:iceberg' && /MBO-derived/.test(o[1]));
  const ice = sigs.filter(s => s.kind === 'iceberg'), mbo = st?.mboState;
  const newestOk = want.at(-1) == null ? newestVal == null : near(newestVal, want.at(-1), 1e-9);
  const ok = offered && res.length > 0 && res.every(r => r.ok) && newestOk;
  const gaps = ice.filter(s => Array.isArray(s.histGap)).map(s => ({ id: s.id, size: s.size, histGap: s.histGap.map(iso) }));
  S.out('STUDY-MBOINPUT', ok ? 'PASS' : 'FAIL', { inputOffered: offered, mboState: mbo, icebergSignals: ice.length, histGaps: gaps.slice(0, 6), values: res, newestBar: { shown: newestVal, expected: want.at(-1), forming: bars.at(-1).start + 300e6 > S.atUs },
    note: 'expected side: the booking rule of docs/PATTERN.md#mbo with the chart\'s bar ends (STUDIES.md#chart-inputs; each size increase once, in the first bar ending after it was known) applied to the hub\'s published iceberg size histories (FL-SIG-ICEBERG checks those sizes against the recording), then SMA 3' });
  await S.closeAll();
}

// ---- F08.04 + Session VWAP and deviation bands: rolling 30 min and percent envelopes ------------------------------------------------
export async function rollingVwapCheck(S) {
  const id = await drawChart(S), bars = S.bars5();
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Rolling VWAP 30 minutes'); await S.ui.redrawn(id, before); }
  // A second instance: session VWAP with percent envelopes 0.1 % and 0.25 % (Studies dialog).
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Session VWAP + envelopes'); await S.ui.redrawn(id, before); }
  await S.ui.studies(id, async d => { const r = (await d.row(/VWAP session/))[0]; await d.fill(r, [['Envelopes', 'percent'], ['Envelope 1 (0 = off)', 0.1], ['Envelope 2 (0 = off)', 0.25], ['Envelope 3 (0 = off)', 0]]); await d.name(r, 'VWAP pct'); });
  await sleep(500);
  const at = S.rel(3), j = bars.findLastIndex(b => b.start <= at), back = bars.length - 1 - j;
  const { inspection: x } = await S.ui.barCursor(id, back); await S.ui.escape(id);
  const lastT = rowsOfBar(S, bars[j]).at(-1).t, roll = rollingVwap(S.rows, S.tick, lastT, 30 * 60e6), ses = vwapOf(S.sessionRows, S.tick, S.sessionUs, bars[j].start + 300e6);
  if (pert(S, 'STUDY-VWAP-ROLLING')) roll.vwap += 1;
  const rs = x?.studies?.find(s => /^VWAP \(minutes\)/.test(s.label)), ps = x?.studies?.find(s => /^VWAP pct/.test(s.label));
  const e1 = envelope(roll, 1), e2 = envelope(roll, 2), p1 = envelope(ses, 0.1, 'percent'), p2 = envelope(ses, 0.25, 'percent');
  const checks = [['rolling VWAP', val(rs, ''), roll.vwap], ['rolling +1σ', val(rs, '+1'), e1.upper], ['rolling −1σ', val(rs, '−1'), e1.lower], ['rolling +2σ', val(rs, '+2'), e2.upper],
    ['session VWAP', val(ps, ''), ses.vwap], ['+0.1 %', val(ps, '+1'), p1.upper], ['−0.1 %', val(ps, '−1'), p1.lower], ['+0.25 %', val(ps, '+2'), p2.upper], ['−0.25 %', val(ps, '−2'), p2.lower]]
    .map(([name, shown, want]) => ({ name, shown, expected: want, ok: near(shown, want, 1e-6) }));
  const coverOk = S.rows[0].t <= lastT - 30 * 60e6; // the window lies inside the tape (else the desk says it starts late)
  S.out('STUDY-VWAP-ROLLING', coverOk ? (checks.every(c => c.ok) ? 'PASS' : 'FAIL') : 'SKIP', { bar: iso(bars[j].start), lastTrade: iso(lastT), labels: [rs?.label, ps?.label], values: checks, units: 'ticks (× tick size = price)', note: coverOk ? undefined : 'the 30-minute window reaches before the replay\'s first print' });
  await S.closeAll();
}

// ---- F08.05 Deep Delta "Order" unit (per-order feed, replay played forward) ----------------------------------------------------
export async function deepDeltaOrder(S) {
  const st0 = await S.ui.store(S.pid); if (st0?.mboState !== 'ready') { S.out('STUDY-DD-ORDER', 'SKIP', { note: 'the replay market has no MBO book (mboState ' + st0?.mboState + '): the Order unit needs market-by-order data' }); return; }
  // A 1-minute chart (October 24): the feed starts at the paused target, so the bar that starts there is covered from its first
  // line; on a 5-minute chart the first whole bar began up to 5 min later and a busy full day's feed (50,000 rows) had already
  // dropped its start when the check judged (2026-10-23 ESZ6: feed from 17:00:04Z, bar 17:00 → the desk rightly showed unknown).
  const BAR = 60e6, id = await S.chart({ historyPrecision: 'tick', spec: { kind: 'time', seconds: BAR / 1e6 } }), R = [[0, 0], [1, 5], [5, 0]];
  await S.ui.studies(id, async d => { const r = await d.add('deepdelta'); await d.fill(r, [['Mode', 'ranges'], ['Execution unit', 'order'], ...R.flatMap(([mn, mx], k) => [['Range ' + (k + 1) + ' on', true], ['Range ' + (k + 1) + ' minimum size (≥, 0 = none)', mn], ['Range ' + (k + 1) + ' maximum size (<, 0 = none)', mx]]), ['Range 4 on', false]]); });
  const dd = (await S.ui.state(id)).config.studies.find(x => x.type === 'deepdelta'), key = 'dd_' + dd.id.replace(/[^a-zA-Z0-9]/g, '_');
  // The feed covers from the moment the study asks (a replay seek restarts it): play until the first 1-minute bar starting at or after `from` has run 55 s (still inside it).
  const from = await waitFor(() => S.page.evaluate(id => window.tradedesk.stores.stores.get(id)?.orders?.from ?? null, S.pid), { timeoutMs: 30_000, what: 'order feed' }).catch(() => null);
  if (from == null) { S.out('STUDY-DD-ORDER', 'FAIL', { note: 'no per-order feed arrived for the chart\'s Order unit within 30 s' }); await S.closeAll(); return; }
  const firstBar = Math.ceil(from / BAR) * BAR, until = firstBar + 55e6;
  const rp = await S.ui.add('replay', { group: S.pid.split('|')[0] }, id, 'below'); S.opened.push(rp); await S.ui.activate(rp); await sleep(1200);
  // Played at 10× and paused as soon as either the market's clock or the order feed reaches `until` (October 23: on the desk's
  // twelve-instrument day at 60× the market stream ran ~2 min of data behind the order feed, so waiting on the market clock
  // overshot by minutes and the feed's 50,000-row window had already dropped the bar's start). After the pause the page is
  // given time to settle: the market clock and the feed's `through` stop moving.
  const feedAt = () => S.page.evaluate(id => { const m = window.tradedesk.stores.stores.get(id); const o = m?.orders; return { clock: m?.replayAt?.clockUs ?? 0, from: o?.from ?? null, through: o?.through ?? 0 }; }, S.pid);
  const panel = S.ui.panel(rp); await panel.locator('select.replay-speed').selectOption('10'); await sleep(300); await panel.locator('button.replay-play').click();
  const reached = await waitFor(async () => { const f = await feedAt(); return Math.max(f.clock, f.through) >= until ? f : null; }, { timeoutMs: 300_000, everyMs: 100, what: 'replay played past the first covered bar' }).catch(() => null);
  await panel.locator('button.replay-pause').click();
  const settle = []; let prevF = null, still = 0;
  for (let k = 0; k < 120 && still < 6; k++) { await sleep(500); const f = await feedAt(); settle.push([+(k * 0.5 + 0.5).toFixed(1), iso(f.clock), iso(f.through)]); still = prevF && prevF.clock === f.clock && prevF.through === f.through ? still + 1 : 0; prevF = f; }
  await S.ui.activate(id); await sleep(800);
  const clock = (await S.ui.store(S.pid))?.replayAt?.clockUs, shown = await S.ui.data(id, key), orders = await S.page.evaluate(id => { const o = window.tradedesk.stores.stores.get(id)?.orders; return o ? { from: o.from, through: o.through } : null; }, S.pid);
  // Expected: the recording's D / T lines from the feed's start (receive time ≥ the seek target) to the clock.
  // Streamed from the replay's start (a desk day holds millions of D lines): the resting book up to the target, then the rows.
  const builder = new OrderRowBuilder(S.atUs); let rebuilt = false;
  // The order book the replay's range starts with (docs/LIVE_PROTOCOL.md#replay-book-warmup): the warm-up's market-by-order lines first.
  await streamWarmup(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs }, (r, _p, o) => { if (o && (r[1] === 'D' || r[1] === 'DE')) builder.add(r); });
  await streamRecords(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs, toUs: Math.max(clock ?? 0, orders?.through ?? 0) + 2e6, types: ['D', 'DE', 'T', 'TC'] }, r => { if (r[1] === 'DE' && r[0] > S.atUs) rebuilt = true; builder.add(r); });
  const { rows } = builder.result(), through = orders?.through ?? null, barStart = shown?.start;
  const want = barStart != null && through != null ? R.map(r => orderDelta(rows, barStart, Math.min(barStart + BAR - 1, through), r)) : null;
  if (want && pert(S, 'STUDY-DD-ORDER')) want[0] += 1;
  const got = shown?.values?.map(v => v ? v[0] : null) ?? null, alt = barStart != null && through != null ? R.map(r => orderDelta(rows, barStart, Math.min(barStart + BAR - 1, through), r, { increaseBy: 'new' })) : null;
  // Replay back to the target (the desk's own seek), as run.mjs left it.
  await request(S.page, 'replay', { id: S.pid, action: 'seek', value: S.atUs });
  await waitFor(async () => (await S.ui.store(S.pid))?.replayAt?.clockUs === S.atUs, { timeoutMs: 600_000, what: 'replay back at the target' });
  // The newest bar must start inside the feed's window as it is now (the feed keeps 50,000 rows / 10 min, so a busy day trims its start).
  const covered = barStart != null && orders?.from != null && barStart >= orders.from;
  const status = rebuilt ? 'SKIP' : want && got && covered && want.every((w, k) => got[k] === w) ? 'PASS' : 'FAIL';
  S.out('STUDY-DD-ORDER', status, { ranges: R, feed: { from: iso(orders?.from ?? from), through: iso(through), firstFrom: iso(from) }, until: iso(until), reached: reached && { clock: iso(reached.clock), through: iso(reached.through) }, settle: settle.slice(0, 4).concat(settle.length > 4 ? [settle.at(-1)] : []), clock: iso(clock), bar: iso(barStart), covered, shown: got, expected: want, orderRows: rows.length, increasesInBar: rows.filter(x => x.newSize != null && x.t >= barStart && x.t <= through).length,
    ...(status === 'FAIL' && alt && got && alt.every((w, k) => got[k] === w) ? { cause: 'the shown values equal the same rule with an in-place increase filtered by the order\'s new displayed size instead of the size added (docs/STUDIES.md#deep-delta: "added: the size added")', byNewSize: alt } : {}),
    rule: 'per bar (bid added − bid pulled) − (ask added − ask pulled) from the D lines, fills (prints naming the order as passive, also within 1 s after a decrease) excluded; size range on the order size (DEFINITIONS F08.05 / H7, LIVE_PROTOCOL#order-events)', note: rebuilt ? 'an MBO rebuild (DE) inside the played window restarts the feed' : undefined });
  await S.closeAll();
}

// ---- F08.06 TD Pace & Pressure: acceleration / slowdown / exhaustion marks and per-bar values ---------------------------------
export async function paceEventsCheck(S) {
  const id = await drawChart(S);
  await S.ui.studies(id, async d => { await d.add('lib:tdpace'); }); await sleep(800);
  const st = (await S.ui.state(id)).config.studies.find(x => x.type === 'lib:tdpace');
  // Restarts (C7), as ST-E08: the newest of the page's heat-column gaps / book images / stale book / session starts, else the
  // tape's first print (studies.mjs paceRestartAt) — not a look-back start, which made a false restart (2026-10-23: 10:43:00).
  const W = 10e6, B = 30 * 60e6, { restart } = await paceRestartAt(S);
  const compareFrom = restart + B + W + 60e6, rows = S.rows.filter(r => r.t > restart);
  if (compareFrom > S.rows.at(-1).t - 5 * 60e6) { S.out('STUDY-PACE-EVENTS', 'SKIP', { restart: iso(restart), note: 'fewer than 5 minutes after the 30-min baseline is full (needs the baseline without gaps; DEFINITIONS #td-pace-acceptance)' }); await S.closeAll(); return; }
  const want = paceEvents(rows, S.tick, restart);
  const marks = (await hook(S.page, 'studyMarks', id))?.find(x => x.id === st.id)?.marks ?? null;
  const bars = S.bars5(), barOf = t => bars.findLastIndex(b => b.start <= t), inWin = t => t >= compareFrom;
  const kindOf = l => l.startsWith('▲') ? ['accel', 1] : l.startsWith('▼') ? ['accel', -1] : l.startsWith('◇') ? ['slowdown', 0] : l.startsWith('✕') ? ['exhaustion', 0] : [null, 0];
  const wantMarks = want.events.filter(e => inWin(e.t)).map(e => ({ kind: e.kind, d: e.kind === 'accel' ? e.d : 0, bar: bars[barOf(e.t)]?.start, I: e.I }));
  if (pert(S, 'STUDY-PACE-EVENTS')) wantMarks.push({ kind: 'perturbed', d: 9, bar: bars.at(-1).start, I: 9 });
  const shownMarks = (marks || []).filter(mk => mk.start >= bars[barOf(compareFrom)]?.start).map(mk => { const [kind, d] = kindOf(mk.label); return { kind, d, bar: mk.start, label: mk.label }; });
  const key = m => m.kind + '|' + m.d + '|' + m.bar;
  const missing = wantMarks.filter(w => !shownMarks.some(s => key(s) === key(w))), extra = shownMarks.filter(s => s.bar > bars[barOf(compareFrom)].start && !wantMarks.some(w => key(w) === key(s)));
  // Per-bar values (last evaluated second in the bar): I signed by P, r, P, b.
  const vals = [], firstBar = barOf(compareFrom) + 1;
  for (let j = Math.max(firstBar, bars.length - 6); j < bars.length; j++) {
    const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j), p = studyAt(x, /^TD Pace/), tEnd = Math.min(bars[j].start + 300e6 - 1e6, Math.floor(S.rows.at(-1).t / 1e6) * 1e6), w = want.seconds.get(tEnd);
    const Is = w?.I == null ? null : w.P == null ? w.I : w.I * (w.P < 0 ? -1 : 1);
    vals.push({ bar: iso(bars[j].start), second: iso(tEnd), shown: { I: val(p, 'I'), r: val(p, 'r'), P: val(p, 'P'), b: val(p, 'b') }, expected: { I: Is, r: w?.r, P: w?.P, b: w?.b },
      ok: !!w && near(val(p, 'r'), w.r, 1e-9) && (w.b == null ? val(p, 'b') == null : near(val(p, 'b'), w.b, 1e-9)) && (Is == null ? val(p, 'I') == null : near(val(p, 'I'), Is, 1e-9)) && (w.P == null ? val(p, 'P') == null : near(val(p, 'P'), w.P, 1e-9)) });
  }
  await S.ui.escape(id);
  const ok = marks != null && !missing.length && !extra.length && vals.length > 0 && vals.every(v => v.ok);
  S.out('STUDY-PACE-EVENTS', ok ? 'PASS' : 'FAIL', { restart: iso(restart), compareFrom: iso(compareFrom), events: { expected: wantMarks.length, shown: shownMarks.length, missing: missing.slice(0, 8), extra: extra.slice(0, 8), sample: wantMarks.slice(0, 6) }, values: vals,
    note: marks == null ? 'the chart gave no study marks (acceptance hook studyMarks)' : 'pass rule: DEFINITIONS #td-pace-acceptance' });
  await S.closeAll();
}

// ---- F09.01 footprint modes and boxes ↔ histograms ------------------------------------------------------------------------------
export async function fpModes(S) {
  const id = await drawChart(S, { style: 'footprint' }), bars = S.bars5(), res = [];
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 1], ['Candle strip in footprint', false]]);
  for (const [btn, mode] of [['OF-B/A', 'bidask'], ['OF-ΔV', 'deltaVolume'], ['OF-VP', 'volume'], ['OF-Δ', 'delta'], ['OF-P', 'profile']]) {
    const before = await S.ui.draws(id); await tplButton(S, id, btn).click(); await S.ui.redrawn(id, before);
    const fp = await S.ui.data(id, 'footprint'); let bad = 0, n = 0;
    for (const b of fp?.bars || []) { const c = new Map(); for (const r of rowsOfBar(S, bars[b.i])) { const k = T(S, r.price), x = c.get(k) || [0, 0, 0]; x[r.side < 0 ? 0 : r.side > 0 ? 1 : 2] += r.size; c.set(k, x); } if (pert(S, 'FP-MODES') && n === 0) { const [k0, v0] = [...c][0]; c.set(k0, [v0[0] + 1, v0[1], v0[2]]); } n++; const shown = new Map((b.rows || []).map(r => [r[0], [r[1], r[2], r[3]]])); if (shown.size !== c.size || [...c].some(([k, v]) => (shown.get(k) || []).join() !== v.join())) bad++; }
    res.push({ button: btn, mode: fp?.mode, display: fp?.display, bars: n, mismatching: bad, ok: fp?.mode === mode && n > 0 && !bad });
  }
  // Boxes ↔ histograms (Bid × Ask): rows short enough to hide the numbers, then each row's sell span from the centre = ½ × sell ÷ the largest side (docs/STUDIES.md#footprint "Presentation").
  const before = await S.ui.draws(id); await tplButton(S, id, 'OF-B/A').click(); await S.ui.redrawn(id, before);
  // Zoom first, then the row size from the tick height of the zoomed view (zooming re-scales prices: a row size taken
  // before it left 1-tick rows ~2 px high on the desk, so the probes fell into the neighbouring rows — October 23).
  // Spacing 18–36 px: the footprint is drawn (≥ 18) without its numbers (a column narrower than 34 px shows none), so a probe never lands on a digit.
  await settings(S, id, [['Footprint presentation', 'histogram'], ['Cell background', 'none']]); await zoomTo(S, id, 24); for (let k = 0; k < 10 && (await S.ui.info(id, false)).rendered.spacing >= 37; k++) await key(S, id, '-'); await key(S, id, 'End');
  const r0 = (await S.ui.info(id, false)).rendered, rt = Math.max(1, Math.floor(8 / r0.tickPx));
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', rt]]);
  const fp = await S.ui.data(id, 'footprint'), g = await S.ui.geom(id), th = await colours(S, 'profileSell', 'profileBuy', 'chartBg'), probes = [];
  let maxSide = 1; for (const b of fp?.bars || []) for (const r of b.rows || []) maxSide = Math.max(maxSide, r[1], r[2]);
  for (const b of (fp?.bars || []).slice(-3)) {
    const x = g.x(b.i), cellW = Math.max(2, g.r.spacing - 3);
    for (const r of (b.rows || []).filter(r => Math.max(r[1], r[2]) / maxSide * cellW / 2 >= 3).slice(0, 6)) {
      const rowH = g.y(r[0] - 0.5) - g.y(r[0] + rt - 0.5); if (rowH < 4) continue; // a row too low to probe without touching its neighbours
      // The middle of the row's bar (drawn [top, top + rowH − 1)): clear of the POC outline on the row's edges; no numbers at this spacing.
      const y = g.y(r[0] + rt - 0.5) + (rowH - 1) / 2, ws = r[1] / maxSide * cellW / 2, wb = r[2] / maxSide * cellW / 2;
      const [inSell, inBuy, outSell, outBuy] = await S.ui.pixels(id, [[x - ws / 2, y], [x + wb / 2, y], [x - ws - 3, y], [x + wb + 3, y]]);
      // Each side's bar covers its span and stops there (a side under 3 px is only checked as ending).
      const sellOk = (ws < 3 || close(inSell, th.profileSell, 4)) && (ws + 3 >= cellW / 2 - 1 || !close(outSell, th.profileSell, 4)), buyOk = (wb < 3 || close(inBuy, th.profileBuy, 4)) && (wb + 3 >= cellW / 2 - 1 || !close(outBuy, th.profileBuy, 4));
      probes.push({ bar: b.i, row: r[0], sellPx: +ws.toFixed(1), buyPx: +wb.toFixed(1), ok: sellOk && buyOk, ...(sellOk && buyOk ? {} : { px: { inSell, inBuy, outSell, outBuy }, want: { sell: th.profileSell, buy: th.profileBuy }, y: +y.toFixed(1), rowH: +rowH.toFixed(1) }) });
    }
  }
  const histOk = fp?.display === 'histogram' && probes.length > 0 && probes.every(p => p.ok);
  await shot(S, id, 'fp-histogram');
  await settings(S, id, [['Footprint presentation', 'boxes']]); const back = await S.ui.data(id, 'footprint');
  S.out('FP-MODES', res.every(r => r.ok) && histOk && back?.display === 'boxes' ? 'PASS' : 'FAIL', { modes: res, histogram: { rowTicks: rt, tickPx: +r0.tickPx.toFixed(2), spacing: r0.spacing, maxSide, probes: probes.length, bad: probes.filter(p => !p.ok).slice(0, 6), sample: probes.slice(0, 4), probesOk: histOk }, boxesAgain: back?.display });
  await S.closeAll();
}

// ---- two-session checks: F06.06 prev close, Session levels, Session Marker, F09.05 naked POC, F09.04 composite ---------------
export async function twoSessionChecks(S) {
  const ids = ['CH-PREVCLOSE', 'STUDY-SESSIONLEVELS', 'PROF-NAKED', 'PROF-COMPOSITE2'], two = await twoSession(S);
  if (!two) { twoSkip(S, ids); return; }
  const tick = S.tick, Tk = p => toTick(p, tick), dec = Math.max(2, (String(tick).split('.')[1] || '').length), pr = k => (k * tick).toFixed(dec);
  const id = await twoChart(S); const bars = timeBars(two.rows, 300, { tickSize: tick }), last = bars.at(-1);
  // Previous close (docs/CHART.md#markers): last price − the previous session's last trade, and its percentage.
  { const r = await S.ui.readout(id), pc = two.prev.at(-1), d = Tk(last.close) - Tk(pc.price), date = tradingDateOf(pc.t).slice(5);
    const want = (pert(S, 'CH-PREVCLOSE') ? 'perturbed ' : '') + 'vs prev close ' + pr(Tk(pc.price)) + ' (' + date + '): ' + (d >= 0 ? '+' : '−') + pr(Math.abs(d)) + ' (' + (d >= 0 ? '+' : '−') + Math.abs(d / Tk(pc.price) * 100).toFixed(2) + '%)';
    S.out('CH-PREVCLOSE', r?.prevClose === want ? 'PASS' : 'FAIL', { shown: r?.prevClose, expected: want, previousSessionLastTrade: { at: iso(pc.t), price: pc.price } }); }
  // Session levels: PDH / PDL / PDC and Open / SH / SL at the newest bar.
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Session levels'); await S.ui.redrawn(id, before);
    const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
    const sl = studyAt(x, /^Session levels/), got = sl ? Object.fromEntries(sl.values) : null, want = sessionLevelsOf(two.prev, two.cur, tick); if (pert(S, 'STUDY-SESSIONLEVELS')) want.PDH += 1; const bad = Object.keys(want).filter(k => got?.[k] !== want[k]);
    S.out('STUDY-SESSIONLEVELS', got && !bad.length ? 'PASS' : 'FAIL', { shown: got, expected: want, mismatches: bad, units: 'ticks' }); }
  // Naked POC of the previous session (Profile levels, defaults: naked POCs on): listed at every current-session bar until the first trade at it.
  { await S.ui.studies(id, async d => { await d.add('plevels'); }); await sleep(500);
    const n = nakedPoc(two.prev, two.cur, tick); if (pert(S, 'PROF-NAKED')) n.poc += 1; const firstCur = bars.findIndex(b => b.start >= two.ses), res = [];
    const touchBar = n.touchedAt == null ? Infinity : bars.findLastIndex(b => b.start <= n.touchedAt);
    const probe = [firstCur + 1, Math.min(touchBar, bars.length - 1), Math.min(touchBar + 1, bars.length - 1), bars.length - 1].filter((j, k, a) => j > firstCur && j < bars.length && a.indexOf(j) === k);
    for (const j of probe) { const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j), lv = studyAt(x, /^Profile levels/), np = lv?.values.find(v => /^nPOC/.test(v[0]));
      const naked = j <= touchBar; res.push({ bar: iso(bars[j].start), shown: np ?? null, expected: naked ? n.poc : null, ok: naked ? np?.[1] === n.poc : np == null }); }
    await S.ui.escape(id);
    S.out('PROF-NAKED', res.length && res.every(r => r.ok) ? 'PASS' : 'FAIL', { previousSession: { start: iso(two.prevSes), poc: n.poc, vah: n.vah, val: n.val, firstTradedAgain: iso(n.touchedAt) }, probes: res, rule: 'docs/STUDIES.md#profile-levels: naked until a later trade at that price (shown while untraded at that bar)' }); }
  // Composite of the last 2 sessions (VP-LAY): POC / VAH / VAL of both sessions' trades.
  { await S.ui.studies(id, async d => { const r = await d.add('vprofiles'); await d.fill(r, [['Layout', 'composite'], ['N sessions / swing legs', 2], ['Placement', 'start']]); }); await sleep(600);
    const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
    const sp = studyAt(x, /^Session profile/), got = sp ? Object.fromEntries(sp.values) : null, va = valueArea(volumeProfile(two.rows.filter(r => r.t >= two.prevSes), tick), 70); if (pert(S, 'PROF-COMPOSITE2')) va.poc += 1;
    const ok = got && got.POC === va.poc && got.VAH === va.vah && got.VAL === va.val;
    await shot(S, id, 'two-session');
    S.out('PROF-COMPOSITE2', ok ? 'PASS' : 'FAIL', { label: sp?.label, shown: got, expected: { POC: va.poc, VAH: va.vah, VAL: va.val, total: va.total }, sessions: [iso(two.prevSes), iso(two.ses)] }); }
  await S.closeAll();
}
/** Session Marker: ETH open, RTH open and RTH close lines before the right bars, labelled with the trading date (two-session replay when recorded; else the run's replay). */
export async function sessionMarkerCheck(S) {
  const two = await twoSession(S), rows = two ? two.rows : S.rows;
  const id = two ? await twoChart(S) : await drawChart(S);
  // F06.06 / docs/CHART.md#markers: a dashed session break before the first bar of each session (17:00 CT) — probed before the marker study draws its own line there.
  let brk = null;
  if (two) { await S.fitAll(id); const g = await S.ui.geom(id), b5 = timeBars(rows, 300, { tickSize: S.tick }), k = b5.findIndex(b => b.start >= two.ses), th = await colours(S, 'chartBg');
    const xb = g.box.x + Math.round(g.x(k) - g.box.x - g.r.spacing / 2) + 0.5, px = await S.ui.pixels(id, [...Array(40).keys()].map(q => [xb, g.box.y + 10 + q * 5])); brk = { bar: iso(b5[k]?.start), nonBackgroundPixels: px.filter(p => !close(p, th.chartBg, 2)).length, of: px.length }; }
  await S.ui.studies(id, async d => { const r = await d.add('sessmark'); await d.fill(r, [['Session (ETH) open', true], ['RTH open', true], ['RTH close', true], ['Label', 'date']]); }); await sleep(500);
  const st = (await S.ui.state(id)).config.studies.find(x => x.type === 'sessmark'), shown = await S.ui.data(id, 'sessmark_' + st.id.replace(/[^a-zA-Z0-9]/g, '_'));
  const bars = timeBars(rows, 300, { tickSize: S.tick }), want = sessionMarks(bars); if (pert(S, 'CH-SESSMARK')) want.push({ kind: 'rthClose', start: bars.at(-1).start, label: 'perturbed' }); const got = (shown || []).map(([i, kind]) => ({ start: bars[i]?.start, kind }));
  const key = m => m.kind + '@' + m.start, ok = Array.isArray(shown) && want.length > 0 && JSON.stringify(got.map(key).sort()) === JSON.stringify(want.map(key).sort()) && (!brk || brk.nonBackgroundPixels >= 8);
  await shot(S, id, 'sessmark');
  S.out('CH-SESSMARK', ok ? 'PASS' : want.length ? 'FAIL' : 'SKIP', { on: two ? 'two-session replay' : 'run replay (no earlier session: RTH boundaries only)', sessionBreakAtTheOpen: brk, shown: got.map(m => ({ kind: m.kind, bar: iso(m.start) })), expected: want.map(m => ({ kind: m.kind, bar: iso(m.start), label: m.label })), rule: 'docs/STUDIES.md#context-studies Session Marker' });
  await S.closeAll();
}

// ---- F17.05 overlay mapped by FX: refused until rate, source and as-of; label names them -----------------------------------------
async function pickOverlay(S, id, key) {
  await S.ui.chart(id, /^Overlay symbol/); const pk = S.ui.modal(); await pk.waitFor({ timeout: 10_000 }); const [ex, sym] = key.split(':');
  await pk.locator('select').filter({ has: S.page.locator('option[value="' + ex + '"]') }).first().selectOption(ex).catch(() => {});
  await pk.locator('input[type="search"]').fill(sym); await pk.locator('.pick-row.typed').first().click(); await sleep(300);
}
export async function overlayFx(S) {
  const other = S.keys.find(k => k !== S.primary && S.exp[k]?.tickSize) ; if (!other) { S.out('CH-OVERLAY-FX', 'SKIP', { note: 'needs a second instrument in the replay' }); return; }
  const id = await drawChart(S), res = [];
  const overlay = async () => waitFor(async () => (await S.ui.data(id, 'overlay')) || null, { timeoutMs: 30_000, what: 'overlay drawn' }).catch(() => null);
  // 1. FX without a rate / source / as-of (same-currency pair: refused either way, saying why).
  await pickOverlay(S, id, other); await S.ui.fill([['Scale', 'fx'], ['FX rate (1 unit of "from" = rate units of "to")', 0], ['FX rate source', '']]); await S.ui.button('Save'); await sleep(800);
  const o1 = await overlay(), toast1 = (await S.ui.toasts()).find(t => /FX mapping needs/.test(t)) ?? null;
  res.push({ step: 'fx, no rate / source / as-of', overlay: o1, toast: toast1, ok: o1?.ok === false && /FX mapping needs|no FX mapping needed/.test(o1.reason || '') && Boolean(toast1) });
  // 2. FX with rate, currencies, source and as-of: on another currency the line is mapped and the label names them; on the same currency still refused.
  const curOf = async k => S.page.evaluate(id => window.tradedesk.stores.stores.get(id)?.inst?.currency ?? null, S.idOf[k]);
  const fxKey = (await Promise.all(S.keys.filter(k => k !== S.primary).map(async k => [k, await curOf(k)]))).find(([, c]) => c && c !== 'USD')?.[0] ?? null;
  const target = fxKey || other, from = fxKey ? await curOf(fxKey) : 'USD';
  await pickOverlay(S, id, target); await S.ui.fill([['Scale', 'fx'], ['FX rate (1 unit of "from" = rate units of "to")', 1.1], ['FX from currency', from], ['FX to currency (the chart\'s)', 'USD'], ['FX rate source', 'ECB reference'], ['FX rate as of (YYYY-MM-DD HH:MM UTC)', '2026-10-09 14:00']]); await S.ui.button('Save'); await sleep(1500);
  const o2 = await overlay();
  if (fxKey) {
    const lastP = S.exp[fxKey]?.tape?.rows.at(-1)?.price, m = /→ ([\d.]+)/.exec(o2?.latest?.text || '');
    res.push({ step: 'fx ' + from + '→USD 1.1 on ' + fxKey, overlay: o2, ok: o2?.ok === true && /× 1\.1 \(EUR→USD|× 1\.1 \(/.test(o2.label) && o2.label.includes('ECB reference') && o2.label.includes('as of') && (!m || !lastP || near(Number(m[1]), lastP * (pert(S, 'CH-OVERLAY-FX') ? 1.2 : 1.1), 1e-6 * lastP)) });
  } else res.push({ step: 'fx on a same-currency instrument (' + target + ')', overlay: o2, ok: o2?.ok === false && /no FX mapping needed/.test(o2.reason || '') && !pert(S, 'CH-OVERLAY-FX'), note: 'no instrument in another currency in this replay: the mapped case needs one (e.g. --keys …,EUREX:FDAXZ6)' });
  await shot(S, id, 'overlay-fx');
  await S.ui.chart(id, /^Overlay symbol/); const pk = S.ui.modal(); await pk.waitFor({ timeout: 10_000 }); await S.ui.page.keyboard.press('Escape'); await sleep(200);
  S.out('CH-OVERLAY-FX', res.every(r => r.ok) ? 'PASS' : 'FAIL', { overlay: [other, fxKey], steps: res, rule: 'DEFINITIONS H6: mapped by FX multiplies by a stated rate (currencies, source and as-of required; refused when the currencies do not need it)' });
  await S.closeAll();
}

// ---- F16.04 journal scenario from a copied reward / risk drawing (read, never saved) ---------------------------------------------
export async function rrScenario(S) {
  const id = await drawChart(S), P = await plan(S, id), e = P.i(8), entry = P.mid, stop = P.mid - Math.max(2, Math.round(P.span / 2)), target = P.mid + P.span;
  const d = await place(S, id, 'rr', [[e, entry], [e, stop], [e, target]]); await sleep(200);
  // Select it (click its entry line), Drawings → Copy selected drawing.
  const g = await S.ui.geom(id); await S.ui.page.mouse.click(g.x(e) + 3, g.y(d.points[0].tick)); await sleep(200);
  await S.ui.chart(id, 'Drawings', 'Copy selected drawing'); await sleep(200);
  const j = await S.ui.add('journal', {}, id, 'below'); S.opened.push(j); await S.ui.activate(j); await sleep(1500);
  await S.ui.menuPath(S.ui.panel(j).locator('button.journal-hypo-menu'), ['Scenario from the copied reward/risk drawing…']);
  const m = S.ui.modal(); await m.waitFor({ timeout: 10_000 });
  const read = async c => m.locator('input.' + c).inputValue().catch(() => null), sym = await read('sc-symbol'), got = { entry: await read('sc-entry'), stop: await read('sc-stop'), target: await read('sc-target'), tick: await read('sc-tick') };
  const text = await m.locator('.sc-result').innerText().catch(() => ''), title = await m.locator('.modal-title').innerText().catch(() => '');
  await S.ui.button('Close'); await sleep(200);
  const [pe, ps, pt] = d.points.map(p => Number((p.tick * S.tick).toFixed(10))), want = { entry: pe + (pert(S, 'JRNL-RR-SCENARIO') ? S.tick : 0), stop: ps, target: pt, tick: S.tick };
  const riskTicks = Math.abs(d.points[0].tick - d.points[1].tick), rewardTicks = Math.abs(d.points[2].tick - d.points[0].tick);
  const ok = sym === S.primary.split(':')[1] && ['entry', 'stop', 'target', 'tick'].every(k => Number(got[k]) === want[k]) && /hypothetical/i.test(title + text) && text.includes(riskTicks + ' tick') && text.includes(rewardTicks + ' tick');
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument').catch(() => {});
  S.out('JRNL-RR-SCENARIO', ok ? 'PASS' : 'FAIL', { symbol: sym, shown: got, expected: want, riskTicks, rewardTicks, dialog: { title, lines: text.split('\n').slice(0, 6) }, note: 'the scenario dialog is closed without saving: the journal is not changed' });
  await S.closeAll();
}

// ---- F19.06 copied image: the caption strip is in the PNG -------------------------------------------------------------------------
export async function copyImage(S) {
  const id = await drawChart(S); await S.fitAll(id);
  try { await S.context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(S.page.url()).origin }); } catch { /* not every browser */ }
  const t0 = Date.now(); await S.ui.chart(id, 'Export', 'Copy image to the clipboard'); await sleep(1500);
  const b64 = await S.page.evaluate(async () => { try { const items = await navigator.clipboard.read(); for (const it of items) if (it.types.includes('image/png')) { const b = new Uint8Array(await (await it.getType('image/png')).arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); } return null; } catch (e) { return 'refused: ' + e.message; } });
  const toasts = await S.ui.toasts();
  if (!b64 || b64.startsWith('refused')) { S.out('CH-COPYIMAGE', 'SKIP', { clipboard: b64, toasts: toasts.slice(-3), note: 'the browser refused clipboard reading here: copy and paste into Paint by hand' }); await S.closeAll(); return; }
  const png = decodePng(Buffer.from(b64, 'base64')); await writeFile(join(S.dir, 'screens', 'charts2-copied.png'), Buffer.from(b64, 'base64'));
  const canvas = await S.ui.panel(id).locator('canvas.chart-canvas').evaluate(c => ({ w: c.width, h: c.height, dpr: window.devicePixelRatio || 1, rows: [10, Math.floor(c.height / 2), c.height - 5].map(y => Array.from(c.getContext('2d').getImageData(0, y, c.width, 1).data)) }));
  const th = await colours(S, 'chartBg', 'text'), strip = png.height - canvas.h, lineOk = strip === Math.round(22 * canvas.dpr) || (strip - Math.round(6 * canvas.dpr)) % Math.round(16 * canvas.dpr) === 0;
  let textPx = 0; for (let y = canvas.h; y < png.height; y++) for (let x = 0; x < png.width; x++) { const o = (y * png.width + x) * 4; if (dist([png.rgba[o], png.rgba[o + 1], png.rgba[o + 2]], th.text) <= 60) textPx++; }
  const sameChart = [10, Math.floor(canvas.h / 2), canvas.h - 5].every((y, k) => { const row = canvas.rows[k]; for (let x = 0; x < canvas.w; x++) for (let c = 0; c < 3; c++) if (Math.abs(row[x * 4 + c] - png.rgba[(y * png.width + x) * 4 + c]) > 2) return false; return true; });
  const ok = png.width === canvas.w + (pert(S, 'CH-COPYIMAGE') ? 1 : 0) && strip > 0 && lineOk && textPx > 50 && sameChart;
  S.out('CH-COPYIMAGE', ok ? 'PASS' : 'FAIL', { png: { width: png.width, height: png.height }, canvas: { width: canvas.w, height: canvas.h, dpr: canvas.dpr }, captionStrip: { px: strip, linesRule: lineOk, textPixels: textPx }, chartPixelsEqual: sameChart, toasts: toasts.slice(-2), file: 'screens/charts2-copied.png' });
  await S.closeAll();
}

// ---- Correlation viewer: scale selector captions state the mapping -----------------------------------------------------------------
export async function corrCaptions(S) {
  const other = S.keys.find(k => /:NQZ?\w*$/.test(k) && !/MNQ/.test(k)) || S.keys.find(k => k !== S.primary && S.exp[k]?.tickSize);
  if (!other) { S.out('CORR-CAPTIONS', 'SKIP', { note: 'needs a second instrument' }); return; }
  const id = await S.ui.add('correlation', { ids: [S.pid, S.idOf[other]], link: 'none', bucket: 60, window: 1800, windowMode: 'time', returns: 'log', missing: 'ffill', scale: 'percent' }, S.anchor, S.anchor ? 'within' : 'right'); S.opened.push(id); await S.ui.activate(id); await sleep(2500);
  const P = S.ui.panel(id), sel = P.locator('select[title="Overlay scale"]'), cap = async () => (await P.locator('.corr-caption').textContent())?.trim() ?? '';
  const w = sampleWindow([S.rows, S.exp[other].tape.rows], 60, 1800), at = w.anchorUs == null ? '—' : iso(w.anchorUs + (pert(S, 'CORR-CAPTIONS') ? 60e6 : 0)).slice(11, 19) + ' UTC', [sa, sb] = [S.primary, other].map(k => k.split(':')[1]);
  const factor = w.anchor < 0 ? null : w.prices[0][w.anchor] / w.prices[1][w.anchor], res = [];
  for (const [mode, test] of [['percent', c => c === '% change from anchor · anchor ' + at], ['indexed', c => c === 'index (anchor = 100) · anchor ' + at],
    ['ratio', c => c.startsWith(sa + ' price') && c.endsWith(sb + ' × ' + factor.toPrecision(6) + ' (anchor ' + at + ')')], ['price', c => c.includes(sa + ' price') && c.includes(sb + ' price') && c.endsWith('each instrument on its own scale; no comparability implied')], ['fx', c => c === '']]) {
    await sel.selectOption(mode); await sleep(1300); const c = await cap(); res.push({ scale: mode, caption: c, ok: test(c) });
  }
  await sel.selectOption('percent'); await sleep(300);
  S.out('CORR-CAPTIONS', res.every(r => r.ok) ? 'PASS' : 'FAIL', { pair: [S.primary, other], anchor: at, ratio: factor && factor.toPrecision(6), captions: res, rule: 'docs/SCANNER.md#correlation sampling (1 min, 30 min, forward-fill); the caption states unit, anchor and mapping; FX on one currency is refused (no caption)' });
  await S.closeAll();
}

// ---- LOOKS: pixel probes ---------------------------------------------------------------------------------------------------------
/** F06.03 Renko bodies (empty bricks too) in their direction's colour; P&F columns drawn as X (crossing at each box centre) / O (open centre). */
export async function lookRenkoPnf(S) {
  const id = await drawChart(S), th = await colours(S, 'candleUp', 'candleDown', 'chartBg'), res = {};
  // Fit all, then zoomed in to ≥ 16 px per bar (October 23: at the desk's fit-all spacing of 2–3 px a probe at the bar's x hits
  // the brick's anti-aliased edge or the gap between bricks); only bricks / columns wholly inside the plot are probed.
  { const before = await S.ui.draws(id); await S.ui.spec(id, '4Rk'); await S.ui.redrawn(id, before); await S.fitAll(id); await zoomTo(S, id, 16);
    const want = renkoBricks(S.rows, S.tick, 4), g = await S.ui.geom(id), n = g.r.bars, probes = [], seen = inside(g);
    const vis = [...Array(Math.max(0, n - 1)).keys()].filter(seen), skipped = { noBrick: 0, low: 0, lastPrice: 0 }, lastTick = T(S, S.rows.at(-1).price);
    for (const i of vis.slice(-40)) { const b = want[want.length - n + i]; if (!b) { skipped.noBrick++; continue; } const up = b.close >= b.open, y0 = g.y(b.open + (up ? -0.5 : 0.5)), y1 = g.y(b.close + (up ? 0.5 : -0.5)); if (Math.abs(y1 - y0) < 4) { skipped.low++; continue; }
      if (lastTick >= Math.min(b.open, b.close) - 1 && lastTick <= Math.max(b.open, b.close) + 1) { skipped.lastPrice++; continue; } // the last-price line crosses this brick
      const [px] = await S.ui.pixels(id, [[Math.round(g.x(i)), (y0 + y1) / 2]]), upC = pert(S, 'LOOK-RENKO-PNF') ? !up : up; probes.push({ i, empty: !b.trades, up, px, ok: close(px, upC ? th.candleUp : th.candleDown, 3) }); }
    res.renko = { spacing: g.r.spacing, tickPx: g.r.tickPx, bars: n, bricks: want.length, visible: vis.length, skipped, probes: probes.length, emptyBricks: probes.filter(p => p.empty).length, bad: probes.filter(p => !p.ok).slice(0, 5), ok: probes.length > 0 && probes.every(p => p.ok) };
    await shot(S, id, 'renko'); }
  { const before = await S.ui.draws(id); await S.ui.spec(id, '4x3PF'); await S.ui.redrawn(id, before); await S.fitAll(id); await zoomTo(S, id, 16);
    const want = pnfColumns(S.rows, S.tick, 4, 3), g = await S.ui.geom(id), n = g.r.bars, probes = [], seen = inside(g);
    for (const i of [...Array(n).keys()].filter(seen).slice(-30)) { const c = want[want.length - n + i]; if (!c || c.dir === 0) continue; const x = g.x(i);
      // A box is probed when its mark is large enough for an open centre: radius min(0.8 × spacing, box height) ÷ 2 − 1 ≥ 3 px (docs/CHART.md#bars P&F drawing).
      for (let k = c.bottom; k <= c.top; k++) { const yc = (g.y((k + 1) * 4 - 0.5) + g.y(k * 4 - 0.5)) / 2, h = Math.abs(g.y(k * 4 - 0.5) - g.y((k + 1) * 4 - 0.5)); if (h < 8 || Math.min(0.8 * g.r.spacing, h) / 2 - 1 < 3) continue;
        const [ctr] = await S.ui.pixels(id, [[x, yc]]); const want1 = c.dir > 0 ? th.candleUp : th.chartBg; probes.push({ i, box: k, dir: c.dir, px: ctr, ok: c.dir > 0 ? dist(ctr, th.candleUp) < dist(ctr, th.chartBg) : close(ctr, want1, 6) }); } }
    res.pnf = { spacing: g.r.spacing, probes: probes.length, bad: probes.filter(p => !p.ok).slice(0, 5), ok: probes.length > 0 && probes.filter(p => p.ok).length >= 0.9 * probes.length, rule: 'X boxes: the strokes cross at the box centre (up colour); O boxes: a ring, the centre is background' };
    await shot(S, id, 'pnf'); }
  S.out('LOOK-RENKO-PNF', res.renko.ok && res.pnf.ok ? 'PASS' : 'FAIL', res);
  await S.closeAll();
}
/** F06.05 each mode drawn as named: candles / body / bars / line / hidden; colour by delta (up / down / neutral); width by volume. */
export async function lookSeries(S) {
  // Fit all, then zoomed in to ≥ 14 px per bar (October 23: at the desk's fit-all spacing of 2.7 px a body is 2 px wide, so the
  // probe beside the centre line sat on its anti-aliased edge and widths by volume were 1–2 px); bars wholly inside the plot only.
  const id = await drawChart(S, { showGrid: false }); await S.fitAll(id); await zoomTo(S, id, 14);
  const th = await colours(S, 'candleUp', 'candleDown', 'unknown', 'chartBg', 'studyC'), bars = S.bars5().map(b => ohlcTicks(S, b)), res = {};
  const g = await S.ui.geom(id), n = g.r.bars, seen = inside(g), idx = [...Array(n).keys()].filter(i => { const b = bars[i]; return b && seen(i) && Math.abs(g.y(b.open) - g.y(b.close)) >= 5; }).slice(-12);
  // Inside the body, left of the bar's centre line (where OHLC bars draw their stem): a fifth of the spacing.
  const body = i => [Math.round(g.x(i)) - Math.max(1, Math.round(0.2 * g.r.spacing)), (g.y(bars[i].open) + g.y(bars[i].close)) / 2];
  const mode = async (label, judge, extra = null) => { const before = await S.ui.draws(id); if (extra) await extra(); else await S.ui.style(id, label); await S.ui.redrawn(id, before); const px = await S.ui.pixels(id, idx.map(body)); return idx.map((i, k) => ({ i, px: px[k], ok: judge(i, px[k]) })); };
  const dir = i => (bars[i].close >= bars[i].open) !== pert(S, 'LOOK-SERIES') ? th.candleUp : th.candleDown;
  res.candles = await mode('candles', (i, p) => close(p, dir(i), 3));
  res.body = await mode('body only', (i, p) => close(p, dir(i), 3));
  res.bars = await mode('bars', (i, p) => !close(p, dir(i), 3)); // OHLC bars: no body fill between open and close at the centre line's side
  { const before = await S.ui.draws(id); await S.ui.style(id, 'bars'); await S.ui.redrawn(id, before).catch(() => {}); const px = await S.ui.pixels(id, idx.map(i => [Math.round(g.x(i)) + 0.5, (g.y(bars[i].high) + g.y(bars[i].low)) / 2])); res.barsStem = idx.map((i, k) => ({ i, px: px[k], ok: close(px[k], dir(i), 3) })); }
  res.hidden = await mode('hidden (studies only)', (i, p) => close(p, th.chartBg, 3));
  res.line = await mode('line', () => true);
  { const seg = idx.filter(i => i > 0 && seen(i - 1)), px = await S.ui.pixels(id, seg.map(i => [(g.x(i - 1) + g.x(i)) / 2, (g.y(bars[i - 1].close) + g.y(bars[i].close)) / 2])); res.line = seg.map((i, k) => ({ i, px: px[k], ok: dist(px[k], th.studyC) < dist(px[k], th.chartBg) })); }
  // Colour by delta (candles): up when buy − sell > 0, down < 0, neutral 0.
  res.delta = await mode('candles', (i, p) => close(p, bars[i].delta > 0 ? th.candleUp : bars[i].delta < 0 ? th.candleDown : th.unknown, 3), async () => { await S.ui.style(id, 'candles'); await sleep(300); await S.ui.chart(id, 'View', 'Colour bars by delta (else by direction)'); });
  // Width by volume: the widest visible body is the largest volume; no body narrower than 20 % of the widest; order follows volume.
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'View', 'Bar width by volume'); await S.ui.redrawn(id, before);
    // The visible bars (wholly inside the plot): width ÷ the widest = clamp(volume ÷ the largest visible volume, 0.2, 1) (±1.5 px).
    const shown = [...Array(n).keys()].filter(i => bars[i] && seen(i)), vis = shown.filter(i => Math.abs(g.y(bars[i].open) - g.y(bars[i].close)) >= 3), maxV = Math.max(...shown.map(i => bars[i].volume)), widths = [];
    for (const i of vis) { const y = (g.y(bars[i].open) + g.y(bars[i].close)) / 2, x = g.x(i), row = await S.ui.pixelRow(id, x - g.r.spacing / 2, x + g.r.spacing / 2, y); const c = bars[i].delta > 0 ? th.candleUp : bars[i].delta < 0 ? th.candleDown : th.unknown; widths.push({ i, vol: bars[i].volume, px: row.px.filter(p => close(p, c, 3)).length / row.ratio }); }
    const maxW = Math.max(...widths.map(w => w.px)), judged = widths.map(w => ({ ...w, want: maxW * Math.max(0.2, Math.min(1, w.vol / maxV)) }));
    res.volumeWidth = { maxVisibleVolume: maxV, visibleBars: shown.length, widestPx: maxW, spacing: g.r.spacing, widths: judged.slice(-12).map(w => [w.vol, +w.px.toFixed(1), +w.want.toFixed(1)]), ok: judged.length > 2 && judged.every(w => Math.abs(w.px - w.want) <= 1.5) && judged.some(w => w.vol / maxV > 0.25 && w.vol < maxV) }; }
  await shot(S, id, 'series');
  const sum = Object.fromEntries(Object.entries(res).map(([k, v]) => [k, Array.isArray(v) ? { probes: v.length, bad: v.filter(x => !x.ok).slice(0, 3) } : v]));
  const ok = idx.length > 0 && Object.values(res).every(v => Array.isArray(v) ? v.length > 0 && v.every(x => x.ok) : v.ok);
  S.out('LOOK-SERIES', ok ? 'PASS' : 'FAIL', { bars: idx.length, modes: sum, rule: 'docs/CHART.md#series: candles / body filled in the direction colour; OHLC bars a stem, no body; hidden draws no series; line through the closes; colour by delta up / down / neutral; width ∝ volume, ≥ 20 %' });
  await S.closeAll();
}
/** F07.06 vertical HTF 30 m, newest 3, prior extended: separators of the shown candles, none for older ones, prior OHLC lines across the current period. */
export async function lookHtf(S) {
  const id = await drawChart(S, { showGrid: false });
  await S.ui.studies(id, async d => { const row = await d.add('htf'); await d.fill(row, [['Period (anchored to the session open)', '1800'], ['Drawn as', 'vertical'], ['Show only the newest N HTF candles (0 = all)', 3], ["Extend the previous completed candle's open / high / low / close across the current period", true]]); });
  await S.fitAll(id); await sleep(400);
  const st = (await S.ui.state(id)).config.studies.find(x => x.type === 'htf'), data = await S.ui.data(id, 'htf_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')), h30 = timeBars(S.rows, 1800, { tickSize: S.tick }).map(b => ohlcTicks(S, b)); if (pert(S, 'LOOK-HTF')) h30.at(-1).open += 1;
  const shownOk = Array.isArray(data) && data.length === Math.min(3, h30.length) && data.every((x, k) => { const w = h30[h30.length - data.length + k]; return x[0] === w.start && x[1] === w.open && x[2] === w.high && x[3] === w.low && x[4] === w.close; }) && data.at(-1)[5] === (S.atUs < h30.at(-1).start + 1800e6);
  const g = await S.ui.geom(id), bars = S.bars5(), th = await colours(S, 'chartBg'), firstOf = s => bars.findIndex(b => b.start >= s);
  const column = async s => { const i = firstOf(s), x = g.box.x + Math.round(g.x(i) - g.box.x - g.r.spacing / 2) + 0.5, ys = [...Array(30).keys()].map(k => [x, g.box.y + 20 + k * 6]); const px = await S.ui.pixels(id, ys); return px.filter(p => !close(p, th.chartBg, 2)).length; };
  const seps = []; for (const c of h30.slice(-4)) seps.push({ start: iso(c.start), shown: h30.indexOf(c) >= h30.length - 3, marked: await column(c.start) });
  const sepOk = seps.every(s => s.shown ? s.marked >= 8 : s.marked <= 3);
  const prev = h30.at(-2), cur = h30.at(-1), x0 = g.x(firstOf(cur.start)) - g.r.spacing / 2, lines = [];
  for (const [label, tk] of [['pO', prev.open], ['pH', prev.high], ['pL', prev.low], ['pC', prev.close]]) { const row = await S.ui.pixelRow(id, x0 + 2, g.box.x + g.plotW - 80, g.box.y + Math.round(g.y(tk) - g.box.y) + 0.5); lines.push({ label, tick: tk, nonBg: row.px.length ? +(row.px.filter(p => !close(p, th.chartBg, 2)).length / row.px.length).toFixed(2) : 0 }); }
  const linesOk = h30.length < 2 || lines.every(l => l.nonBg >= 0.3);
  await shot(S, id, 'htf');
  S.out('LOOK-HTF', shownOk && sepOk && linesOk ? 'PASS' : 'FAIL', { shownCandles: data, expectedNewest3: h30.slice(-3).map(b => [b.start, b.open, b.high, b.low, b.close]), separators: seps, priorLines: lines, rule: 'docs/CHART.md#inspection F07.06: vertical period separators of the newest N, prior O/H/L/C dashed across the current period' });
  await S.closeAll();
}
/** F09.02 numbers compact / full in the footprint hover; chosen bid / ask colours drawn. */
export async function lookFpFormat(S) {
  const id = await drawChart(S, { style: 'footprint' }), bars = S.bars5(), res = {};
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 4], ['Candle strip in footprint', false]]); await zoomTo(S, id, 60);
  // The largest row of the second-newest drawn bar whose hover point is inside the plot. Compact differs from full only from
  // 10,000 (docs/STUDIES.md#footprint "Numbers"): when no 4-tick row reaches it, coarser rows (16, 64, 400 ticks) are tried so a
  // row of ≥ 10,000 is hovered where the recording has one (the desk's 2026-10-12 4-tick rows peak near 1,700).
  let rt = 4, bar = null, row = null, hoverTick = null; const tried = [];
  for (const size of [4, 16, 64, 400]) {
    if (size !== 4) await settings(S, id, [['Footprint row size (ticks, 0 = auto)', size]]);
    const fp = await S.ui.data(id, 'footprint'), g0 = await S.ui.geom(id), b = (fp?.bars || []).at(-2) ?? fp?.bars?.at(-1); if (!b) break;
    const tb = ohlcTicks(S, bars[b.i]), mid = r => { const lo = Math.max(r[0], tb.low), hi = Math.min(r[0] + size - 1, tb.high); return lo <= hi ? (lo + hi) / 2 : null; };
    const plotH = g0.r.layout?.plot?.h ?? g0.box.height * 0.7, inPlot = r => { const m = mid(r); if (m == null) return false; const y = g0.y(m); return y > g0.box.y + 10 && y < g0.box.y + plotH - 10; };
    const best = (b.rows || []).filter(inPlot).reduce((a, r) => !a || r[1] + r[2] + r[3] > a[1] + a[2] + a[3] ? r : a, null);
    tried.push([size, best ? best[1] + best[2] + best[3] : null, (b.rows || []).length, +g0.r.tickPx.toFixed(3)]);
    if (best && (!row || best[1] + best[2] + best[3] > row[1] + row[2] + row[3])) { rt = size; bar = b; row = best; hoverTick = mid(best); }
    if (row && row[1] + row[2] + row[3] >= 10000) break;
  }
  if (tried.at(-1)?.[0] !== rt) await settings(S, id, [['Footprint row size (ticks, 0 = auto)', rt]]); // hover in the row size the chosen row came from
  let vol = row ? row[1] + row[2] + row[3] : null;
  const tips = [], tip = async () => { const g = await S.ui.geom(id); await S.ui.page.mouse.move(2, 2); await S.ui.page.mouse.move(g.x(bar.i) + 2, g.y(hoverTick), { steps: 3 }); await sleep(400); const t = await S.ui.panel(id).locator('.chart-tooltip').innerText().catch(() => ''); tips.push(t.split('Vol')[0].slice(0, 60)); await S.ui.page.mouse.move(2, 2); return /Vol ([\d.,]+[KMB]?)/.exec(t)?.[1] ?? null; };
  await settings(S, id, [['Footprint numbers', 'compact']]); const compactText = await tip();
  await settings(S, id, [['Footprint numbers', 'full']]); const fullText = await tip();
  if (pert(S, 'LOOK-FP-FORMAT') && vol != null) vol += 1;
  const compactOk = compactText != null && compactText === compactCount(vol) && (vol < 10000 || compactText !== String(vol));
  res.numbers = { row: row?.[0], rowTicks: rt, tried, volume: vol, compact: compactText, expectedCompact: vol == null ? null : compactCount(vol), full: fullText, tooltips: tips, ok: fullText === String(vol) && compactOk, note: vol >= 10000 ? undefined : 'largest row < 10,000 even in 400-tick rows: both formats read the same number' };
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 4]]);
  // Chosen colours: Footprint bid / ask (View → Series and footprint colours…), Buy/Sell profile: sell part and buy part of a row.
  await S.ui.chart(id, 'View', 'Series and footprint colours…'); const labels = await S.ui.modal().locator('label.form-row .form-label').allTextContents();
  const bidL = labels.find(l => /^Footprint: .*bid/i.test(l) && !/use the theme/.test(l)), askL = labels.find(l => /^Footprint: .*ask/i.test(l) && !/use the theme/.test(l));
  const useBid = labels.find(l => /^Footprint: bid — use the theme/.test(l)), useAsk = labels.find(l => /^Footprint: ask — use the theme/.test(l));
  await S.ui.fill([[bidL, '#ff8800'], [askL, '#00a0ff'], [useBid, false], [useAsk, false]]); { const before = await S.ui.draws(id); await S.ui.button('Save'); await S.ui.redrawn(id, before).catch(() => {}); }
  { const before = await S.ui.draws(id); await tplButton(S, id, 'OF-P').click(); await S.ui.redrawn(id, before); }
  const fp2 = await S.ui.data(id, 'footprint'), g = await S.ui.geom(id), probes = [], lastTick = T(S, S.rows.at(-1).price); let maxVol = 1; for (const b of fp2?.bars || []) for (const r of b.rows || []) maxVol = Math.max(maxVol, r[1] + r[2] + r[3]);
  // The probe height inside a row (October 24, desk 2026-10-23 replay): the row's middle is where its volume number is drawn
  // (theme text, 12 px, at rows ≥ 9 px and columns ≥ 34 px: here 4 ticks ≈ 36 px × 57 px), and probes on the digits read the
  // side's colour blended with the text ([37, 170, 249] = #00a0ff + 17 % of #d9d9d9). Probes stay clear of the number's line,
  // the POC outline on the row's edges, the bar's unfinished-auction marks at its high / low and the last-price line; a row
  // without 3 clear px is not probed (reported as `rowsWithoutClearHeight`).
  const rowPx = 4 * g.r.tickPx, numbersDrawn = rowPx >= 9 && g.r.spacing - 3 >= 34, fontPx = Math.max(8, Math.min(12, Math.floor(rowPx - 2))), lastY = g.y(lastTick);
  let unclear = 0; const clearY = (b, r) => {
    const y0 = g.y(r[0] + 4 - 0.5), y1 = g.y(r[0] - 0.5), bottom = y0 + Math.max(1, y1 - y0 - (rowPx > 6 ? 1 : 0)), ym = (y0 + y1) / 2, tb = ohlcTicks(S, bars[b.i]), hiY = g.y(tb.high + 0.5), loY = g.y(tb.low - 0.5);
    return clearSpan(y0, bottom, [[y0 - 1, y0 + 2], [bottom - 2, bottom + 1], [lastY - 2, lastY + 2], [hiY - 3, hiY + 1], [loY - 1, loY + 3], ...(numbersDrawn ? [[ym - fontPx * 0.75, ym + fontPx * 0.75]] : [])], 3); };
  for (const b of (fp2?.bars || []).slice(-3)) { const cellX = g.x(b.i) - g.r.spacing / 2 + 1.5, cellW = Math.max(2, g.r.spacing - 3);
    // Rows holding the last price (± 1 tick) are skipped: the chart's last-price line crosses them.
    for (const r of (b.rows || []).filter(r => lastTick < r[0] - 1 || lastTick > r[0] + 4).slice(0, 6)) { const v = r[1] + r[2] + r[3], len = cellW * v / maxVol, sellW = v ? len * r[1] / v : 0; if (sellW < 4 || len - sellW < 4) continue;
      const y = clearY(b, r); if (y == null) { unclear++; continue; }
      const [ps, pb] = await S.ui.pixels(id, [[cellX + sellW / 2, y], [cellX + sellW + (len - sellW) / 2, y]]); probes.push({ bar: b.i, row: r[0], y: +y.toFixed(1), sell: ps, buy: pb, ok: close(ps, [255, 136, 0], 3) && close(pb, [0, 160, 255], 3) }); } }
  res.colours = { chosen: { bid: '#ff8800', ask: '#00a0ff' }, fields: [bidL, askL], probes: probes.length, rowsWithoutClearHeight: unclear, rowPx: +rowPx.toFixed(1), numbersDrawn, bad: probes.filter(p => !p.ok).slice(0, 6), sample: probes.slice(0, 3), ok: probes.length > 0 && probes.every(p => p.ok) };
  await shot(S, id, 'fp-colours');
  S.out('LOOK-FP-FORMAT', res.numbers.ok && res.colours.ok ? 'PASS' : 'FAIL', res);
  await S.closeAll();
}
/** F09.03 Highlight → dominant side: per row the larger side (data) and its number drawn in its side's colour, the other side plain. */
export async function lookFpDominant(S) {
  const id = await drawChart(S, { style: 'footprint' }), bars = S.bars5();
  await settings(S, id, [['Footprint row size (ticks, 0 = auto)', 1], ['Candle strip in footprint', false], ['Highlight', 'dominant'], ['Cell background', 'none'], ['Cell text colour', 'imbalance']]);
  await zoomTo(S, id, 80); let r = (await S.ui.info(id, false)).rendered;
  if (r.tickPx < 12) { const rt = Math.ceil(12 / r.tickPx); await settings(S, id, [['Footprint row size (ticks, 0 = auto)', rt]]); }
  const fp = await S.ui.data(id, 'footprint'), g = await S.ui.geom(id), th = await colours(S, 'imbalanceAsk', 'imbalanceBid'), rt = fp?.rowTicks || 1, dataBad = [], probes = [];
  for (const b of fp?.bars || []) { const want = new Map(); for (const x of rowsOfBar(S, bars[b.i])) { const k = Math.floor(T(S, x.price) / rt) * rt, c = want.get(k) || [0, 0]; if (x.side < 0) c[0] += x.size; else if (x.side > 0) c[1] += x.size; want.set(k, c); }
    for (const [k, d] of b.dominant || []) { const w = want.get(k) || [0, 0], e = (w[1] > w[0] ? 1 : w[0] > w[1] ? -1 : 0) * (pert(S, 'LOOK-FP-DOMINANT') ? -1 : 1); if (d !== e) dataBad.push({ bar: b.i, row: k, shown: d, expected: e }); } }
  const showText = g.r.tickPx * rt >= 9 && g.r.spacing - 3 >= 34, fontPx = Math.max(8, Math.min(12, Math.floor(g.r.tickPx * rt - 2)));
  if (showText) for (const b of (fp?.bars || []).slice(-2)) for (const [k, d] of (b.dominant || []).filter(x => x[1] !== 0).slice(0, 6)) {
    // Three pixel rows through the number (the last-price line can run along the middle one).
    const x = g.x(b.i), ym = (g.y(k + rt - 0.5) + g.y(k - 0.5)) / 2, ys = [ym - 2, ym, ym + 2], has = async (x0, x1, c) => { for (const y of ys) if ((await S.ui.pixelRow(id, x0, x1, y)).px.some(p => close(p, c, 40))) return true; return false; };
    const hasBuy = await has(x + 3, x + 3 + fontPx * 3, th.imbalanceAsk), hasSell = await has(x - 3 - fontPx * 3, x - 3, th.imbalanceBid);
    probes.push({ bar: b.i, row: k, dominant: d, buyColoured: hasBuy, sellColoured: hasSell, ok: d > 0 ? hasBuy && !hasSell : hasSell && !hasBuy });
  }
  await shot(S, id, 'fp-dominant');
  const ok = fp?.bars?.length && !dataBad.length && (showText ? probes.length > 0 && probes.every(p => p.ok) : true);
  S.out('LOOK-FP-DOMINANT', ok ? 'PASS' : 'FAIL', { rowsChecked: (fp?.bars || []).reduce((a, b) => a + (b.dominant?.length || 0), 0), dataMismatches: dataBad.slice(0, 6), textProbes: probes.slice(0, 8), numbersDrawn: showText, rule: 'docs/STUDIES.md#footprint Highlight: at every row the larger of sell and buy bold in its side\'s colour (equal: neither)' });
  await S.closeAll();
}
/**
 * Whether the TPO column DREW letters (its inspection record's `shown`), not only has them set: the desk falls back to blocks on
 * rows < 9 px (run-191533's charts2-tpo-letters.png showed blocks with the setting at letters; LOOK-TPO-SPLIT passed on the setting).
 */
export const tpoLettersDrawn = (tpo, rendered) => tpo?.settings?.display === 'letters' && tpo?.shown === 'letters' && (rendered?.tickPx ?? 0) >= 9;
/** F09.06 TPO split layout: one column per period; blocks drawn at the prices each period traded (pixel row at the POC), letters otherwise. */
export async function lookTpoSplit(S) {
  const rth = sameDayAt(S.atUs, 8, 30), ses = S.atUs > rth + 60 * 60e6 ? 'rth' : 'eth', anchor = ses === 'rth' ? rth : S.sessionUs;
  const id = await drawChart(S, { profiles: [{ column: 'tpo', width: 260 }], showGrid: false });
  const set = async (display) => { await S.ui.panel(id).locator('button.tpl', { hasText: 'TPO' }).click({ button: 'right' }); await S.ui.fill([['Session', ses], ['Period length (minutes from the session or RTH open)', 10], ['Periods', 'split'], ['Display', display], ['Initial balance on the TPO', false]]); const before = await S.ui.draws(id); await S.ui.button('Save'); await S.ui.redrawn(id, before); };
  await set('blocks');
  const t = await S.ui.data(id, 'tpo'), prof = tpoProfile(S.rows, S.tick, { fromUs: anchor, periodSec: 600 }), g = await S.ui.geom(id), th = await colours(S, 'chartBg');
  // The column right of the price axis; blocks start 3 px in (one cell further when earlier periods are hidden: "‹N").
  const n = t?.split?.columns ?? 0, hidden = t?.split?.hidden ?? 0, colX = g.box.x + g.plotW + 66, cell = Math.max(2, Math.min(8, Math.floor((260 - 6) / Math.max(1, n)))), x0 = colX + 3 + (hidden ? cell : 0);
  const periodsAt = tick => { let c = 0; const P = 600e6; const seen = new Set(); for (const r of S.rows) if (r.t >= anchor && T(S, r.price) === tick) seen.add(Math.floor((r.t - anchor) / P)); for (const p of seen) if (p >= hidden) c++; return c; };
  const probes = [];
  const tpoPoc = valueArea(prof.counts, 70, 'middle').poc;
  for (const tick of [tpoPoc, tpoPoc + 2, tpoPoc - 2].filter(k => prof.counts.has(k))) {
    const y = g.y(tick), row = await S.ui.pixelRow(id, x0, x0 + n * cell, y), on = row.px.map(p => !close(p, th.chartBg, 6)); let runs = 0, prev = false; for (const v of on) { if (v && !prev) runs++; prev = v; }
    probes.push({ tick, blocks: runs, periods: periodsAt(tick), ok: cell >= 4 ? Math.abs(runs - periodsAt(tick)) <= 0 : runs >= 1 });
  }
  await shot(S, id, 'tpo-blocks');
  // Letters: the desk draws them only on rows ≥ 9 px (docs/STUDIES.md TPO Display; shorter rows fall back to blocks and the label
  // says "blocks (zoom for letters)" / "blk (zoom)"). On the desk's ESZ6 day auto scale gave rows < 9 px, so the screenshot showed
  // blocks (run-191533): zoom the price axis at the TPO POC to 12 px rows first, and judge what was drawn (shown), not the setting.
  await set('letters'); const rz = await S.ui.zoomPrice(id, tpoPoc, 12); const t2 = await S.ui.data(id, 'tpo'); await shot(S, id, 'tpo-letters');
  const lettersOk = tpoLettersDrawn(t2, rz);
  const ok = t?.settings?.layout === 'split' && n === prof.periods + (pert(S, 'LOOK-TPO-SPLIT') ? 1 : 0) && probes.length > 0 && probes.every(p => p.ok) && lettersOk;
  S.out('LOOK-TPO-SPLIT', ok ? 'PASS' : 'FAIL', { session: ses, columns: { shown: n, expectedPeriods: prof.periods, hidden }, cellPx: cell, rowProbes: probes, letters: { setting: t2?.settings?.display, drawn: t2?.shown, rowPx: rz.tickPx }, note: 'blocks: one cell per period that traded the price (pixel runs along the price row); letters: price axis zoomed to ≥ 12 px rows at the POC, drawn as letters (screenshot charts2-tpo-letters.png)' });
  await S.closeAll();
}
/** F09.08 VWAP and CVD restart at the RTH split; the session break is drawn at the split. */
export async function lookResetLines(S) {
  const rth = sameDayAt(S.atUs, 8, 30), bars = S.bars5(), k = bars.findIndex(b => b.start >= rth);
  if (k <= 0 || k >= bars.length) { S.out('LOOK-RESET-LINES', 'SKIP', { note: 'the RTH open is not inside the replay\'s tape bars' }); return; }
  const id = await drawChart(S, { showGrid: false, panes: [{ study: 'cvdh', height: 0.18 }] });
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'VWAP + bands'); await S.ui.redrawn(id, before); }
  { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', /^Session reset/, 'RTH split (overnight / regular hours / post-close)'); await S.ui.redrawn(id, before); }
  await S.fitAll(id);
  const res = [];
  for (const j of [k - 1, k, Math.min(k + 1, bars.length - 1)]) {
    const { inspection: x } = await S.ui.barCursor(id, bars.length - 1 - j), vw = x?.studies?.find(s => /^VWAP/.test(s.label)), segFrom = j >= k ? rth : S.sessionUs, want = vwapOf(S.rows, S.tick, segFrom, bars[j].start + 300e6); if (pert(S, 'LOOK-RESET-LINES')) want.vwap += 1;
    res.push({ bar: iso(bars[j].start), vwap: { shown: val(vw, ''), expected: want?.vwap }, ok: near(val(vw, ''), want?.vwap, 1e-6) });
  }
  await S.ui.escape(id);
  const cvdh = String(await S.ui.data(id, 'cvdh') ?? '').split('|').map(v => v === '' ? null : Number(v)), g = await S.ui.geom(id), th = await colours(S, 'chartBg');
  const cum = j => { let d = 0; for (let q = j; q >= 0 && q >= (j >= k ? k : 0); q--) d += bars[q].delta; return d; };
  const cvdRes = [k - 1, k, Math.min(k + 1, bars.length - 1)].map(j => ({ bar: iso(bars[j].start), shown: cvdh[j - (bars.length - cvdh.length)] ?? null, expected: cum(j) })), cvdOk = cvdh.length > 0 && cvdRes.every(c => c.shown === c.expected);
  const xb = g.box.x + Math.round(g.x(k) - g.box.x - g.r.spacing / 2) + 0.5, px = await S.ui.pixels(id, [...Array(40).keys()].map(q => [xb, g.box.y + 10 + q * 5])), marked = px.filter(p => !close(p, th.chartBg, 2)).length;
  await shot(S, id, 'reset-lines');
  const ok = res.every(r => r.ok) && marked >= 8 && cvdOk;
  S.out('LOOK-RESET-LINES', ok ? 'PASS' : 'FAIL', { rthOpen: iso(rth), vwap: res, cvd: cvdRes, sessionBreak: { x: xb, nonBackgroundPixels: marked, of: px.length }, rule: 'docs/STUDIES.md#session-reset: overlays restart at the RTH split; dashed session break at each reset segment' });
  await S.closeAll();
}
/** F10.02 bubbles: delta mode coloured by sign; split mode pies of buy / sell shares (pixel probes inside non-overlapping bubbles). */
export async function lookBubbles(S) {
  const W = 1000, opacity = 0.5, rows = S.rows, sesOf = perMinute(sessionStartUs), groups = [];
  let g0 = null; for (const r of rows) { const key = Math.floor(r.srcT / (W * 1000)) + ':' + sesOf(r.srcT); if (!g0 || g0.key !== key) { g0 = { key, place: r.t, buy: 0, sell: 0, unknown: 0, volume: 0, pv: 0 }; groups.push(g0); } g0.volume += r.size; g0.pv += r.size * T(S, r.price); if (r.side > 0) g0.buy += r.size; else if (r.side < 0) g0.sell += r.size; else g0.unknown += r.size; }
  for (const g of groups) g.tick = Math.round(g.pv / g.volume);
  const done = groups.slice(0, -1), qs = done.map(g => g.volume).sort((a, b) => b - a), N = Math.max(1, qs[Math.min(qs.length - 1, 40)]);
  const id = await drawChart(S, { style: 'hidden', showGrid: false, bubbles: { enabled: true, group: 'window', windowMs: W, mode: 'delta', threshold: N, opacity, outline: 0, showText: false } });
  await S.fitAll(id);
  const th = await colours(S, 'bubbleBuy', 'bubbleSell', 'bubbleUnknown', 'chartBg'), bars = S.bars5(), res = {};
  for (const mode of ['delta', 'split']) {
    await S.ui.chart(id, 'Big trades', 'Big-trade settings…'); await S.ui.fill([['Size by', mode]]); { const before = await S.ui.draws(id); await S.ui.button('Save'); await S.ui.redrawn(id, before).catch(() => {}); }
    const g = await S.ui.geom(id), qOf = b => mode === 'delta' ? (b.buy + b.sell ? Math.abs(b.buy - b.sell) : null) : b.volume;
    const list = done.filter(b => qOf(b) != null && qOf(b) >= N).map(b => { const i = bars.findLastIndex(x => x.start <= b.place), f = Math.min(1, Math.max(0, (b.place - bars[i].start) / 300e6)); return { ...b, q: qOf(b), x: g.x(i) - g.r.spacing / 2 + f * g.r.spacing, y: g.y(b.tick), r: Math.max(3, Math.min(40, 6 * Math.sqrt(qOf(b) / N))) }; });
    const free = list.filter(b => b.r >= 6 && b.x > g.box.x + b.r && b.x < g.box.x + g.plotW - b.r && b.y > g.box.y + b.r && list.every(o => o === b || Math.hypot(o.x - b.x, o.y - b.y) > o.r + b.r + 2)), probes = [];
    for (const b of free.slice(0, 12)) {
      if (mode === 'delta') { const c = (b.buy > b.sell) !== pert(S, 'LOOK-BUBBLES') ? th.bubbleBuy : th.bubbleSell, [p] = await S.ui.pixels(id, [[b.x + b.r * 0.5, b.y]]); probes.push({ place: iso(b.place), q: b.q, px: p, expected: blend(c, opacity, th.chartBg), ok: close(p, blend(c, opacity, th.chartBg), 6) }); }
      else { const wedges = [['buy', b.buy, th.bubbleBuy], ['sell', b.sell, th.bubbleSell], ['unknown', b.unknown, th.bubbleUnknown]]; let start = -Math.PI / 2;
        for (const [name, v, c] of wedges) { if (!v) continue; const span = 2 * Math.PI * v / b.volume, mid = start + span / 2; start += span; if (span < 0.6) continue;
          const [p] = await S.ui.pixels(id, [[b.x + 0.6 * b.r * Math.cos(mid), b.y + 0.6 * b.r * Math.sin(mid)]]); probes.push({ place: iso(b.place), wedge: name, share: +(v / b.volume).toFixed(2), px: p, ok: close(p, blend(c, opacity, th.chartBg), 6) }); } }
    }
    res[mode] = { threshold: N, bubbles: list.length, judged: probes.length, bad: probes.filter(p => !p.ok).slice(0, 4), ok: probes.length >= 3 && probes.every(p => p.ok) };
    await shot(S, id, 'bubbles-' + mode);
  }
  S.out('LOOK-BUBBLES', res.delta.ok && res.split.ok ? 'PASS' : 'FAIL', { ...res, settings: { group: 'window ' + W + ' ms', opacity, outline: 0, text: 'off', style: 'hidden (no series under the bubbles)' }, rule: 'docs/TAPE.md#bubbles: delta coloured by sign; split = pie of buy / sell / no-side shares from the top, clockwise' });
  await S.closeAll();
}

// ---- F08.01 instances after a desk page reload; F19.03 a type's default style used by a new drawing after a reload ---------------
export async function reloadChecks(S) {
  const id = await drawChart(S);
  for (let k = 0; k < 2; k++) { const before = await S.ui.draws(id); await S.ui.chart(id, 'Studies', 'Add VWAP configuration', 'Session VWAP + envelopes'); await S.ui.redrawn(id, before); }
  await S.ui.studies(id, async d => { const v = await d.row(/VWAP session/); await d.name(v[0], 'VWAP A'); await d.name(v[1], 'VWAP B'); await d.flag(v[1], 'Hidden', true); await d.move(v[0], 1); const ma = await d.add('lib:ma'); await d.fill(ma, [['Length (bars)', 5], ['Show (a study of volume, counts or other non-price input is always in a lower pane)', 'pane']]); });
  await sleep(400);
  // A drawing style made the default for horizontal lines (Drawing styles… → Default for…).
  const name = 'acceptance-style-' + Date.now().toString(36), P = await plan(S, id), h1 = await place(S, id, 'hline', [[P.i(4), P.mid]]);
  const gg = await S.ui.geom(id); await S.ui.page.mouse.dblclick(gg.x(P.i(8)), gg.y(h1.points[0].tick)); await S.ui.modal().waitFor({ timeout: 10_000 });
  await S.ui.fill([['Color', '#22aa88'], ['Width', 4], ['Save these values as style (name)', name]]); await S.ui.button('Save');
  await S.ui.chart(id, 'Drawings', 'Drawing styles…'); let m = S.ui.modal(); await m.waitFor();
  S.ui.answer({ value: 'hline' }); await m.locator('.form-row', { hasText: name }).locator('button', { hasText: 'Default for…' }).click(); await sleep(200); await S.ui.button('Close');
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument'); await sleep(200);
  const before = (await S.ui.state(id)).config.studies;
  // Reload the desk page (the harness's own profile keeps its layout): the chart comes back with the same instances.
  await S.page.evaluate(() => window.tradedesk.workspace.save());
  await S.page.reload({ waitUntil: 'domcontentloaded' }); await S.page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 120_000 });
  await waitFor(async () => S.page.evaluate(id => Boolean(window.tradedesk.workspace?.hosts?.get(id)?.panel), id), { timeoutMs: 120_000, what: 'chart restored after the reload' });
  await S.ui.show(id, { timeoutMs: 600_000 });
  const after = (await S.ui.state(id)).config.studies, strip = list => list.map(x => [x.id, x.type, x.name ?? null, !!x.hidden, x.enabled !== false, JSON.stringify(x.settings)]);
  const instOk = JSON.stringify(strip(after)) === JSON.stringify(strip(before)) && after.filter(x => x.type === 'vwapx').length === 2;
  const { inspection: x } = await S.ui.barCursor(id, 0); await S.ui.escape(id);
  const wantV = vwapOf(S.sessionRows, S.tick, S.sessionUs, S.bars5().at(-1).start + 300e6).vwap + (pert(S, 'STUDY-RELOAD') ? 1 : 0), valsOk = near(val(studyAt(x, /^VWAP A/), ''), wantV, 1e-6) && near(val(studyAt(x, /^VWAP B \(hidden\)/), ''), wantV, 1e-6);
  S.out('STUDY-RELOAD', instOk && valsOk ? 'PASS' : 'FAIL', { before: strip(before).map(r => r.slice(1, 5)), after: strip(after).map(r => r.slice(1, 5)), identical: instOk, values: { A: val(studyAt(x, /^VWAP A/), ''), B: val(studyAt(x, /^VWAP B/), ''), expected: wantV } });
  // A new horizontal line after the reload takes the default style's values.
  const P2 = await plan(S, id), h2 = await place(S, id, 'hline', [[P2.i(4), P2.mid + 2]]);
  const styleOk = h2?.color === '#22aa88' && h2?.width === (pert(S, 'DRAW-DEFAULTSTYLE') ? 5 : 4) && h2?.style === name;
  const lib = await S.page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/drawingStyles/i.test(k)) { try { const v = JSON.parse(localStorage.getItem(k)); return { key: k, format: v.format, version: v.version, items: Object.keys(v.items || {}).length }; } catch { return { key: k }; } } return null; });
  // Restore: delete the style (its default goes with it) and the drawing.
  await S.ui.chart(id, 'Drawings', 'Drawing styles…'); m = S.ui.modal(); await m.waitFor();
  S.ui.answer({}); await m.locator('.form-row', { hasText: name }).locator('button', { hasText: 'Delete' }).click(); await sleep(200); const left = await m.locator('.form-row', { hasText: name }).count(); await S.ui.button('Close');
  S.ui.answer({}); await S.ui.chart(id, 'Drawings', 'Delete all drawings on this instrument'); await sleep(150);
  S.out('DRAW-DEFAULTSTYLE', styleOk && left === 0 && lib?.format && lib.version ? 'PASS' : 'FAIL', { style: name, newDrawing: h2 && { color: h2.color, width: h2.width, style: h2.style }, library: lib, deletedAfter: left === 0, rule: 'docs/CHART.md#drawings Styles and #workspace-objects F19.03: a default style per drawing type is used for new drawings; libraries { format, version, items }' });
  await S.closeAll();
}

/** The checks of this batch in run order (charts.mjs CHECK_ORDER places them before the drawing alert, which plays the replay). */
export async function closeTwoSession(S) { await closeTwo(S); }
/** A function (hoisted), so charts.mjs can build its CHECK_ORDER whichever of the two modules is evaluated first. */
export function charts2Checks() {
  return [periodBarsCheck, twoSessionChecks, sessionMarkerCheck, closeTwoSession, historyWindow, deltaBarsCheck, navCheck, handleDrag, rollPaste, zoomEscape, mboInput, rollingVwapCheck, paceEventsCheck, fpModes,
  overlayFx, rrScenario, copyImage, corrCaptions, lookRenkoPnf, lookSeries, lookHtf, lookFpFormat, lookFpDominant, lookTpoSplit, lookResetLines, lookBubbles, deepDeltaOrder, reloadChecks];
}
export { twoSession, closeTwo };

/** Matrix entries of this batch's checks (scripts/acceptance/matrix.mjs spreads them into CHECKS; run.mjs --suite charts). */
export const CHARTS2_CHECKS = {
  'CH-PERIODBARS': { what: '1D / 1W / 1Mo (Bar type menu, CSV): start (00:00 CT of the trading date / its Monday / the 1st), OHLC, volume, buy, sell, trades = trades grouped by trading date (two-session replay when recorded)' },
  'CH-HISTWINDOW': { what: 'History → Intraday history 5 days: one "bars" request of the 5-day minute window, none when chosen again; 1D → Day / week / month history 2 years: one daily request of 730 days; saved with the chart' },
  'CH-DELTABARS': { what: 'delta bars NΔ (CSV): OHLC, volume, buy, sell, trades = |buy − sell| closes once reached, no trade split; readout over completed bars: overshoot |Δ| − N, no-side note when a bar has no-side volume' },
  'CH-NAV': { what: 'drag (rightIndex − 6 bars, follow off), wheel zoom, PageUp, End (newest at the right margin), F (fit all) on one chart: another chart\'s view and the replay clock unchanged' },
  'DRAW-HANDLE': { what: 'a selected trend line: dragging its second handle moves only that anchor (bar start, whole tick); dragging the body moves both by the same bars and ticks' },
  'DRAW-ROLLPASTE': { what: 'drawings pasted on another contract of the same product: the roll question (empty = cancelled), "same" keeps ticks, "back" with a 4-tick difference shifts every tick by 4' },
  'CH-ZOOMESC': { what: 'Alt-drag zoom box, Escape before release: the view (spacing, right index, top, scale) unchanged; the same box without Escape zooms' },
  'STUDY-MBOINPUT': { what: 'SMA 3 of the input "MBO-derived: icebergs" (Studies dialog offers it): per bar = SMA of iceberg contracts booked per bar (PATTERN.md#mbo, time bars end at start + period: STUDIES.md#chart-inputs) from the published size histories' },
  'STUDY-VWAP-ROLLING': { what: 'Rolling VWAP 30 minutes (menu) ±1/2σ and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar = trades in (t − 30 min, t] and VWAP × (1 ± k/100)' },
  'STUDY-DD-ORDER': { what: 'Deep Delta unit Order, ranges all / [1,5) / [5,∞) on a 1-minute chart, replay played 10× from the target until 55 s into the first bar the order feed covers from its start: that bar = (bid added − pulled) − (ask added − pulled) from the D lines, fills excluded (LIVE_PROTOCOL#order-events)' },
  'STUDY-PACE-EVENTS': { what: 'TD Pace & Pressure: acceleration / slowdown / exhaustion marks (kind, direction, bar) and per-bar I, r, P, b once the 30-min baseline is full = DEFINITIONS #td-pace-acceptance from the prints' },
  'FP-MODES': { what: 'footprint OF-B/A, OF-ΔV, OF-VP, OF-Δ, OF-P: mode set and every drawn bar\'s cells = raw prints; Bid × Ask histograms: each side\'s bar from the centre ∝ side ÷ largest side (pixels); boxes again' },
  'CH-PREVCLOSE': { what: 'two-session replay: readout "vs prev close" = the previous session\'s last trade, its trading date, change and % (docs/CHART.md#markers)' },
  'STUDY-SESSIONLEVELS': { what: 'two-session replay, Studies → Session levels: PDH / PDL / PDC and Open / SH / SL at the newest bar = the previous and current sessions\' trades' },
  'PROF-NAKED': { what: 'two-session replay, Profile levels: the previous session\'s naked POC listed at each current bar until the first trade at that price, gone after it' },
  'PROF-COMPOSITE2': { what: 'two-session replay, VP-LAY composite of the last 2 sessions: POC / VAH / VAL = both sessions\' trades (70 %, desk POC rule)' },
  'CH-SESSMARK': { what: 'Session Marker (ETH open, RTH open / close): marker bars = session and RTH boundaries of the bars; two-session replay: the dashed session break at the 17:00 CT open drawn (pixels)' },
  'CH-OVERLAY-FX': { what: 'Overlay symbol mapped by FX: refused (reason, toast) without rate / source / as-of or for one currency; with EUR→USD 1.1, source, as-of on a EUR market: label names them, value = price × 1.1' },
  'JRNL-RR-SCENARIO': { what: 'reward / risk drawing → Copy selected drawing → Journal Hypothetical ▾ → Scenario from the copied drawing: symbol, entry, stop, target, tick and risk / reward ticks carried over (closed, not saved)' },
  'CH-COPYIMAGE': { what: 'Export → Copy image: the clipboard PNG (decoded) = the chart canvas pixels with a caption strip (22 px, or 16 px lines + 6) holding text below' },
  'CORR-CAPTIONS': { what: 'Correlation panel (1 min, 30 min, forward-fill) scale selector: % change / indexed name the anchor time, ratio the factor at the anchor, own scales say no comparability, FX on one currency refused' },
  'LOOK-RENKO-PNF': { what: 'pixels: every Renko body (empty bricks too) in its direction\'s colour at its brick levels; P&F X boxes drawn through the box centre, O boxes with an open centre' },
  'LOOK-SERIES': { what: 'pixels: candles / body only filled in the direction colour, OHLC bars a stem and no body, hidden draws no series, line through the closes, colour by delta up / down / neutral, width ∝ volume (≥ 20 %)' },
  'LOOK-HTF': { what: 'HTF 30 m vertical, newest 3, prior extended: shown candles = the newest three 30 m bars (forming flagged); separators drawn for those three only; prior O / H / L / C lines across the current period (pixels)' },
  'LOOK-FP-FORMAT': { what: 'footprint numbers compact / full in the hover (Vol); chosen bid / ask colours (Series and footprint colours…) drawn in the Buy/Sell profile rows (pixels)' },
  'LOOK-FP-DOMINANT': { what: 'Highlight → dominant side: per row the larger side (inspection) = raw prints; its number drawn in its side\'s colour and the other side plain (pixels)' },
  'LOOK-TPO-SPLIT': { what: 'TPO Periods split, blocks then letters (10 min): one column per period; along a price row one block per period that traded it (pixels); letters drawn — price axis zoomed to ≥ 12 px rows, the column\'s drawn display = letters (rows < 9 px fall back to blocks)' },
  'LOOK-RESET-LINES': { what: 'Session reset RTH split: VWAP and the CVD histogram restart at the RTH open bar (values); a dashed session break drawn at the split (pixels)' },
  'LOOK-BUBBLES': { what: 'big trades (1 s windows, manual threshold, style hidden): delta mode coloured by sign; split mode pies of buy / sell / no-side shares from the top, clockwise (pixels inside non-overlapping bubbles)' },
  'STUDY-RELOAD': { what: 'two VWAP instances (named, one hidden, reordered) and an MA in a pane, page reloaded: the same instances, order, flags and settings; values = session VWAP' },
  'DRAW-DEFAULTSTYLE': { what: 'a style saved from a drawing and made the horizontal-line default (Drawing styles… → Default for…), page reloaded: a new horizontal line takes its colour, width and name; library { format, version }' },
};
for (const c of Object.values(CHARTS2_CHECKS)) Object.assign(c, { script: 'run', suite: 'charts' });
