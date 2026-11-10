// acceptance/flow2 — the remaining flow / DOM acceptance steps (docs/ACCEPTANCE.md; plan batch B3 of
// docs/handoff/2026-10-22-remaining-rows-plan.md). Run as part of `run.mjs --suite flow` (called at the end of
// ./flow.mjs run(), on the same replay at the same target, with that suite's panels and expected inputs).
//
// Each check performs a matrix row's step through the desk's own UI (dialogs, menus, the pointer over a canvas, a header
// drag, pop-out windows, a click in the MBO panel, replay play / pause) and compares what the desk shows — panel
// inspection data, the tooltip text, canvas pixels at coordinates computed from the drawn view — with values re-derived
// from the recording files by ../lib/flow-expect.mjs and ../lib/expect.mjs (never desk code). Pass rules the docs did not
// state are written in docs/DEFINITIONS.md#acceptance-flow2 (TradeDesk's own; Kevin may change them).
import { readRecords, tapeFrom } from '../lib/recording.mjs';
import { sessionStartUs, rthWindow, timeBars, toTick, zoneTime, zoneParts, valueArea } from '../lib/expect.mjs';
import { ChartUI } from '../lib/chart-ui.mjs';
import { withAggressorIds, aggressiveOrders, lowerIndex, bigTradeRowsExp, deltaBarsExp, cvdExp, bookSpeedExp, spreadStripExp, iceStopExp, pocDynamicExp, sessionImbalanceExp, tickBars, volumeSwingExp, vwapPeriodExp, signalMarksExp, burstOf, rawBubbles, deepDeltaBars, sizeText, nearestRank, icebergEvidence, speedP95, instantSpeed } from '../lib/flow-expect.mjs';

/** The checks this file adds to the flow suite (merged into FLOW_CHECKS by ./flow.mjs, and so into the matrix). */
export const FLOW2_CHECKS = {
  'FL-TAPE-BURST': { what: 'Time & Sales header at the target, contracts then prints: BURST shown exactly when the instant value is > 0 and ≥ the p95 re-derived from the recording (else "p95 n" / warming up)' },
  'FL-TAPE-SPEED-EARLIER': { what: 'Time & Sales header after the seek back 10 min (FL-SIG-SEEK): instant speed, p95 and BURST = re-derived from the recording at that clock (the F10.05 "earlier time" step)' },
  'FL-BUBBLE-HOVER': { what: 'Pointer over the newest automatic-threshold bubble at its computed position: the tooltip names the print\'s price and "auto 99.5th pct of N groups … = X" with N and X = the trailing-30-min reference re-derived for its minute' },
  'FL-DEEPDELTA-CHART': { what: 'Chart Deep Delta study (Studies dialog: ranges [1,5), [5,20), [20,∞), all; volume unit) on 1-min bars: newest bar delta, shadow high / low and no-side volume per range = recorded prints' },
  'FL-DOM-RESIZE': { what: 'DOM Bid column header edge dragged 30 px right with the pointer: width = drag ÷ the panel\'s width scale (saved); after a page reload the same width is drawn' },
  'FL-DOM-PROFILE-PLAY': { what: 'Replay playing at 10×: "Reset this profile" from the header menu, then pause: the reset profile = volume per price of the prints placed at or after the saved reset time up to the paused clock; the session profile = session volume (recording read to that clock)' },
  'FL-DOM-BIGTRADES': { what: 'DOM Big Trades column (Catalog: minimum = p99 of order sizes, last 10 minutes): count · largest per price = aggressive orders (aggressor id, else source time + side; no-side print alone) at their volume-weighted tick, re-derived; footer grouping counts' },
  'FL-DOM-SIGCOL': { what: 'DOM Signals column (lookback 600 s): A at re-derived absorption levels, S / W at re-derived sweeps\' last price (stop run / other), I at the hub\'s native icebergs (detection: FL-SIG-ICEBERG) = every visible row\'s marks' },
  'FL-DOM-POC': { what: 'DOM POC Dynamic column: developing POC / VAH / VAL (70 %) and the minute path of POCs, and the POC / VAH / VAL / p1–p3 marks of the visible rows = the session prints re-derived' },
  'FL-DOM-SESSIMB': { what: 'DOM Session Imbalance column: buy / sell imbalance prices (ratio 3, minimum 50, zero opposite skipped), stacked runs of 3, session ratio and no-side volume = the session prints re-derived' },
  'FL-DOM-VSWING': { what: 'DOM Volume Swing column (60 s bars, reversal 20 ticks): the last four marks (H / L leg volume at the ending swing, developing leg h / l … at its extreme) = Zig Zag legs re-derived from the session\'s bars' },
  'FL-DOM-DELTABAR': { what: 'DOM Delta Bar strip (30 s, 20 bars): each bar\'s start, delta and no-side volume = the session prints re-derived' },
  'FL-DOM-CVD': { what: 'DOM CVD strip (30 s points): prints ≥ the p80 print size (at least 2), then aggressive orders ≥ 2 × that: value, no-side volume and every point = re-derived with the same filter' },
  'FL-DOM-BOOKSPEED': { what: 'DOM Book Speed strip (60 s, 4-column mean): current value, gaps and coverage (columns, %, text) = book updates per 250 ms column re-derived from the recorded lines at the desk\'s column times' },
  'FL-DOM-SPREADSTRIP': { what: 'DOM Spread strip (60 s, EMA 4): newest raw spread, smoothed value, min / max / mean and gaps = the rebuilt book\'s best ask − best bid at the desk\'s column times' },
  'FL-DOM-ICESTOP': { what: 'DOM Cumulative Iceberg / Stop strip (E19, 60 s points): bucket starts and cumulative iceberg / stop values = the E19 ledger of the hub\'s signals (size histories) re-booked independently' },
  'FL-DOM-VWAP-PERIODS': { what: 'DOM VWAP column for each period (session, RTH, week, month, anchored 60 min back, rolling 300 s / 15 min / 500 orders; ±1 / ±2 σ, then 0.1 / 0.25 %): VWAP and envelopes (ticks) = re-derived from the prints the period selects' },
  'FL-HEAT-PIXELS': { what: 'Heatmap (1 tick per row, size filter 50 hide): at computed pixels of the last 30 s, levels held ≥ 50 are drawn (colour ≠ background) and levels held below 50 are not (background), resting sizes from the rebuilt book' },
  'FL-LIQFLOW-DRAW': { what: 'Liquidity added − removed pane: each of the last 10 bars is drawn at its computed x in the up colour when net > 0, the down colour when net < 0, nothing for a gap; net = added − removed and removed by executions ≤ removed in the inspection data' },
  'FL-REGIME-STRIP': { what: 'TD Regime strip directly under the price plot (never over it): every classified minute cell drawn at its x (colour ≠ background); its label in the readout; spread and book-speed panes drawn' },
  'FL-HEAT-POPOUT': { what: 'Both heatmaps popped out: each draws in its own window at the shared replay clock (store at the target, newest heat column on the last grid time ≤ target, heat pixels drawn); returned to the main window afterwards' },
  'FL-SIG-EVIDENCE': { what: 'MBO panel: a click on an iceberg / sweep / absorption row opens model id and version (td-iceberg / td-sweep / td-stop-run / td-absorption v3), evidence lines with the re-derived order id, fills, peak / levels, prints, size / threshold, and the invalidation line exactly when broken' },
  'FL-SIG-CUMTEXT': { what: 'MBO panel cumulative line (text the user reads) before and after the seek back: iceberg and stop-run totals = the ledger of the signals known by each clock' },
};

/**
 * PROJECT "Exact DOM catalog names and variants" rows (study inventory; plan batch B2 adds them to matrix.mjs, the plan calls
 * them "DOM <name>") → the checks of this suite that perform their step. Until those rows exist the checks sit on F08.04,
 * F11.03, F12.04, E17 and E19.
 */
export const FLOW2_INVENTORY = {
  'Absorption': ['FL-SIG-ABSORPTION', 'FL-DOM-SIGCOL'], 'Big Trades': ['FL-DOM-BIGTRADES'], 'Book Speed': ['FL-DOM-BOOKSPEED'],
  'Cumulative Iceberg/Stop': ['FL-DOM-ICESTOP', 'FL-SIG-CUMTEXT'], 'Cumulative Volume Delta': ['FL-DOM-CVD'], 'Delta Bar': ['FL-DOM-DELTABAR'], 'POC Dynamic': ['FL-DOM-POC'],
  'Session Imbalance': ['FL-DOM-SESSIMB'], 'Spread Bid/Ask': ['FL-DOM-SPREADSTRIP'], 'Volume Swing': ['FL-DOM-VSWING'], 'VWAP + Envelopes': ['DOM-VWAP', 'FL-DOM-VWAP-PERIODS'],
};

const near = (a, b, eps = 1e-6) => a == null || b == null ? a == null && b == null : Math.abs(a - b) <= eps;
const rgbOf = hex => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(String(hex).trim()); return m ? [1, 2, 3].map(i => parseInt(m[i], 16)) : null; };
const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const mix = (c, bg, alpha) => c.map((v, i) => Math.round(alpha * v + (1 - alpha) * bg[i]));

/** Pixels [r, g, b] of a panel's canvas at CSS-px points [[x, y]] (relative to the canvas; works in pop-out windows). */
async function pixels(page, panelId, canvasSel, pts) {
  return page.evaluate(([id, cs, pts]) => {
    const el = window.tradedesk.workspace.hosts.get(id)?.element, c = el?.querySelector(cs); if (!c) return null;
    const dpr = c.width / Math.max(1, c.clientWidth), g = c.getContext('2d');
    return pts.map(([x, y]) => { const d = g.getImageData(Math.max(0, Math.floor(x * dpr)), Math.max(0, Math.floor(y * dpr)), 1, 1).data; return [d[0], d[1], d[2]]; });
  }, [panelId, canvasSel, pts]);
}
const cssColor = (page, key) => page.evaluate(k => getComputedStyle(document.documentElement).getPropertyValue('--' + k).trim(), key);

/**
 * The drawn view of a chart panel: bar index ↔ independent bars (aligned at the newest), x of a time and y of a tick in
 * CSS px of its canvas (chart.ts xForTime / y: a bar's slot is spacing wide, centred at plotW − (rightIndex − i)·spacing − spacing/2).
 */
function viewOf(rendered, starts, periodUs) {
  const r = rendered, W = r.layout.plot.w, n = r.bars, off = n - starts.length;
  const xc = i => W - (r.rightIndex - i) * r.spacing - r.spacing / 2;
  const jOf = t => { let lo = 0, hi = starts.length - 1, j = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (starts[m] <= t) { j = m; lo = m + 1; } else hi = m - 1; } return j; };
  return { W, H: r.layout.plot.h, xc, index: j => j + off, xOfTime: t => { const j = jOf(t); if (j < 0) return null; const f = Math.min(1, Math.max(0, (t - starts[j]) / periodUs)); return xc(j + off) - r.spacing / 2 + f * r.spacing; }, y: tick => (r.top - tick) * r.tickPx };
}

export async function run2(ctx, S) {
  const { page, add, guard, bump, P, show, drawn, dialogSet, menuPath, panelKey, addPanel, panelOf, domData, sel, hook, request, waitFor, sleep } = S;
  const { pid, primary, atUs, fromUs, store, source, tick, rows, lines, BK, derived, gridMs } = S;
  const sessUs = ctx.sessionUs, ui = new ChartUI(page, ctx.context);
  const T = withAggressorIds(rows, lines, tick), R = T.rows; // rows with tick and aggressor id
  const PERT = id => P.has(id);

  // ---- F10.05: burst state at the target ---------------------------------------------------------------------------------
  await guard('FL-TAPE-BURST', async () => {
    await drawn(page, S.tapeId, pid, 'Time & Sales');
    const res = [];
    for (const unit of ['contracts', 'prints']) {
      await page.locator(sel(S.tapeId) + ' button[title="Filters and columns"]').click();
      await dialogSet(page, 'Time & Sales', { 'Speed in the header': unit });
      const text = await waitFor(async () => { const t = await page.locator(sel(S.tapeId) + ' .tape-status').textContent(); return new RegExp('^\\d+ ' + unit + '/s').test(t || '') ? t : null; }, { timeoutMs: 10_000, what: unit + '/s header' });
      const v = instantSpeed(rows, unit)?.value ?? null, p = speedP95(rows, unit, sessUs), p95 = p?.warmingUp ? null : p?.p95, want = PERT('FL-TAPE-BURST') ? !burstOf(v, p95) : burstOf(v, p95);
      const shownBurst = /BURST ≥ p95/.test(text), warming = /warming up/.test(text);
      res.push({ unit, header: text, shownBurst, expectedBurst: want, value: v, p95, ok: shownBurst === want && warming === Boolean(p?.warmingUp) });
    }
    add('FL-TAPE-BURST', res.every(r => r.ok) ? 'PASS' : 'FAIL', { units: res, rule: 'BURST when the instant value > 0 and ≥ p95 (docs/TAPE.md#speed)' });
  });

  // ---- F10.03: bubble hover threshold --------------------------------------------------------------------------------------
  await guard('FL-BUBBLE-HOVER', async () => {
    const p = await drawn(page, S.chartId, pid, 'chart', async p => p.data?.bubbles != null && p.rendered?.layout);
    const bars = timeBars(rows, 60), starts = bars.map(b => b.start), v = viewOf(p.rendered, starts, 60e6);
    // The newest prints at or above their own minute's automatic threshold (last 10 minutes), newest first: hovered one by
    // one until the tooltip shows a bubble (another bubble may cover one).
    const newest = Math.floor(rows.at(-1).t / 60e6) * 60e6, from = newest - 9 * 60e6, auto = rawBubbles(rows, from, { threshold: 'auto', mode: 'volume', sessionOf: t => sessionStartUs(t) });
    const minuteOf = t => Math.floor(t / 60e6) * 60e6, thOf = t => auto.thresholds.get(minuteOf(t));
    const cands = rows.filter(r => r.t >= from && thOf(r.t) != null && r.size >= thOf(r.t)).reverse().slice(0, 8), box = await page.locator(sel(S.chartId) + ' canvas.chart-canvas').boundingBox();
    if (!cands.length) { add('FL-BUBBLE-HOVER', 'SKIP', { note: 'no print at or above its automatic threshold in the last 10 minutes (or warming up)' }); return; }
    let got = null, probe = null, th = null, n = null, minute = null;
    for (const r of cands) {
      const x = v.xOfTime(r.t), y = v.y(toTick(r.price, tick)); if (x == null || x < 0 || x > v.W || y < 0 || y > v.H) continue;
      await page.mouse.move(box.x + x, box.y + y, { steps: 3 }); await sleep(250);
      const t = await page.locator(sel(S.chartId) + ' .chart-tooltip').evaluate(e => e.style.display === 'block' && e.dataset.bubble === '1' ? e.innerText : null).catch(() => null);
      if (t) { got = t; probe = { place: r.t, price: r.price, size: r.size, x: Math.round(x), y: Math.round(y) }; minute = minuteOf(r.t); th = auto.thresholds.get(minute); n = auto.refs.get(minute); break; }
    }
    await page.mouse.move(box.x + 5, box.y + box.height - 5);
    const wantTh = th == null ? null : bump('FL-BUBBLE-HOVER', th), m = /auto ([\d.]+)th pct of (\d+) groups, trailing (\d+) min \(same session\) = ([\d.,KMB]+)/.exec(got || '');
    const ok = Boolean(m) && m[1] === '99.5' && Number(m[2]) === n && m[3] === '30' && m[4] === sizeText(wantTh);
    add('FL-BUBBLE-HOVER', ok ? 'PASS' : 'FAIL', { tooltip: got, probe, expected: { threshold: th, referencePrints: n, minute: minute == null ? null : new Date(minute / 1000).toISOString() }, candidates: cands.length });
  });

  // ---- E01: chart Deep Delta study -----------------------------------------------------------------------------------------
  await guard('FL-DEEPDELTA-CHART', async () => {
    const R4 = [[1, 5], [5, 20], [20, 0], [0, 0]];
    await show(page, S.chartId);
    await ui.studies(S.chartId, async d => { const r = await d.add('deepdelta'); await d.fill(r, [['Mode', 'ranges'], ['Execution unit', 'volume'], ...R4.flatMap(([mn, mx], k) => [['Range ' + (k + 1) + ' on', true], ['Range ' + (k + 1) + ' minimum size (≥, 0 = none)', mn], ['Range ' + (k + 1) + ' maximum size (<, 0 = none)', mx]])]); });
    const st = (await ui.state(S.chartId)).config.studies.filter(x => x.type === 'deepdelta').at(-1), key = 'dd_' + st.id.replace(/[^a-zA-Z0-9]/g, '_');
    const shown = await waitFor(async () => ui.data(S.chartId, key), { timeoutMs: 20_000, what: 'chart Deep Delta values' });
    const last = deepDeltaBars(rows, 60, R4.map(([min, max]) => ({ enabled: true, min, max }))).at(-1);
    const want = last.ranges.map(x => [bump('FL-DEEPDELTA-CHART', x.delta), x.max, x.min, x.unknown]);
    const ok = shown?.start === last.start && want.every((w, k) => JSON.stringify(shown.values?.[k]) === JSON.stringify(w));
    add('FL-DEEPDELTA-CHART', ok ? 'PASS' : 'FAIL', { shown: { start: shown?.start, values: shown?.values }, expected: { start: last.start, values: want }, compared: '[delta, shadow high, shadow low, no-side] per range of the newest 1-min bar' });
  });

  // ---- DOM catalog: a second DOM with the catalog columns and strips -----------------------------------------------------------
  const catId = await addPanel(page, 'dom', { link: 'none', marketId: pid });
  await guard(['FL-DOM-BIGTRADES', 'FL-DOM-SIGCOL', 'FL-DOM-POC', 'FL-DOM-SESSIMB', 'FL-DOM-VSWING', 'FL-DOM-DELTABAR', 'FL-DOM-CVD', 'FL-DOM-BOOKSPEED', 'FL-DOM-SPREADSTRIP', 'FL-DOM-ICESTOP'], async () => {
    await drawn(page, catId, pid, 'catalog DOM', async p => domData(p));
    const cols = { 'Show P/S (Δ rest ct)': false, 'Show Sold (exec ct)': false, 'Show Bought (exec ct)': false, 'Show VP (exec ct)': false, 'Show Δ (exec ct)': false, 'Show #Ord (orders)': false,
      'Show Big (orders)': true, 'Show Sig (marks)': true, 'Show POC (mark)': true, 'Show S.Imb (marks)': true, 'Show V.Swing (leg ct)': true };
    await page.locator(sel(catId) + ' button[title="Columns and settings"]').click(); await menuPath(page, ['Columns and layout…']);
    await dialogSet(page, 'DOM columns', { ...cols, 'Row height (px)': 12 });
    // Big Trades minimum: p99 (nearest rank) of the aggressive orders' sizes in the last 10 minutes, at least 2.
    const bigFrom = Math.max(sessUs, Math.floor(atUs / 1e6) * 1e6 - 10 * 60e6), recent = aggressiveOrders(R, lowerIndex(R, bigFrom)).map(o => o.volume);
    const bigMin = Math.max(2, nearestRank(recent, 99) || 2), lookback = 600, sizes = rows.filter(r => r.t >= sessUs).map(r => r.size), cvdMin = Math.max(2, nearestRank(sizes, 80) || 2);
    await page.locator(sel(catId) + ' button[title="Columns and settings"]').click(); await menuPath(page, ['Catalog: big trades, signals, strips…']);
    await dialogSet(page, 'DOM catalog', { 'Big Trades: minimum aggressive order (contracts)': bigMin, 'Big Trades: scope': 'minutes', 'Big Trades: minutes': 10, 'Signals: lookback (seconds)': lookback,
      'Signals: Absorption (A)': true, 'Signals: Stop Run (S)': true, 'Signals: other sweeps (W)': true, 'Signals: Icebergs (I)': true,
      'Delta Bar strip': true, 'Delta Bar: seconds per bar': 30, 'Delta Bar: bars': 20, 'CVD strip': true, 'CVD: seconds per point': 30, 'CVD: points': 20, 'CVD: size filter applies to': 'print', 'CVD: minimum size (0 = none)': cvdMin, 'CVD: maximum size (0 = none)': 0,
      'Book Speed strip': true, 'Book Speed: window (seconds)': 60, 'Book Speed: smoothing (columns of 250 ms)': 4, 'Spread Bid/Ask strip': true, 'Spread: window (seconds)': 60, 'Spread: smoothing (restarts after a gap)': 'ema', 'Spread: smoothing length (columns of 250 ms)': 4,
      'Cumulative Iceberg / Stop strip (E19)': true, 'Cumulative Iceberg / Stop: seconds per point': 60, 'Cumulative Iceberg / Stop: points': 30, 'POC Dynamic column: profile from': 'session', 'POC Dynamic: value area (%)': 70, 'Volume Swing column: seconds per bar': 60, 'Volume Swing: Zig Zag reversal (ticks)': 20 });
    const p = await drawn(page, catId, pid, 'catalog DOM strips', async p => { const d = domData(p); return d?.strips?.iceStop && d.strips.cvd && d.strips.deltaBar && d.strips.bookSpeed && d.strips.spread && d.columns.includes('vswing') ? d : null; });
    const d = domData(p), visible = []; for (let r = 0; r < d.rows; r++) visible.push(d.top - r);
    const cell = (k, c) => d.cells?.[k]?.[c] ?? null;
    const nowUs = atUs;

    // Big Trades.
    { const exp = bigTradeRowsExp(R, bigFrom, bigMin), bad = PERT('FL-DOM-BIGTRADES') ? [{ perturbed: true }] : [];
      for (const k of visible) { const r = exp.rows.get(k), w = r ? (r.buy + r.sell + r.unknown) + ' · ' + sizeText(r.largest) : null; if (cell(k, 'bigTrades') !== w) bad.push({ tick: k, shown: cell(k, 'bigTrades'), expected: w }); }
      const g = d.bigGrouping, gOk = !g ? exp.rows.size === 0 || ![...exp.rows.keys()].some(k => visible.includes(k)) : g.id === exp.grouping.id && g.time === exp.grouping.time;
      const oldest = lowerIndex(R, bigFrom) < R.length - 50000;
      add('FL-DOM-BIGTRADES', !bad.length && gOk ? 'PASS' : 'FAIL', { minimum: bigMin, fromUs: bigFrom, rowsCompared: visible.length, rowsWithBig: [...exp.rows.keys()].filter(k => visible.includes(k)).length, mismatches: bad.slice(0, 10), mismatchCount: bad.length, grouping: { shown: g, expected: exp.grouping },
        idsZip: { liveRows: T.live, livePrints: T.ids }, note: oldest ? 'window reaches before the newest 50,000 prints: their ids count as absent (browser rule)' : undefined }); }

    // Signals column: A from re-derived absorption, S / W from re-derived sweeps (last price), I from the hub's native icebergs.
    { const hub = await hook(page, 'signals', pid), list = [
        ...derived.absorptions.map(a => ({ kind: 'A', time: a.time, tick: a.tick })), ...derived.sweeps.map(s => ({ kind: s.stopRun ? 'S' : 'W', time: s.time, tick: s.to })),
        ...hub.filter(s => s.kind === 'iceberg').map(s => ({ kind: 'I', time: s.time, tick: s.tick }))];
      const exp = signalMarksExp(list, nowUs, lookback * 1e6), bad = PERT('FL-DOM-SIGCOL') ? [{ perturbed: true }] : [];
      for (const k of visible) { const w = exp.get(k) ?? null; if (cell(k, 'signals') !== w) bad.push({ tick: k, shown: cell(k, 'signals'), expected: w }); }
      const inView = [...exp.keys()].filter(k => visible.includes(k)).length;
      add('FL-DOM-SIGCOL', bad.length ? 'FAIL' : inView || list.length ? 'PASS' : 'SKIP', { lookbackSeconds: lookback, rowsCompared: visible.length, rowsWithMarks: inView, marksInLookback: exp.size, mismatches: bad.slice(0, 10), mismatchCount: bad.length, note: 'I marks are the hub\'s icebergs (their evidence is FL-SIG-ICEBERG)' }); }

    // POC Dynamic.
    { const e = pocDynamicExp(R, sessUs, nowUs, 70, valueArea), dv = d.variants?.dpoc;
      const marks = new Map(), put = (t, s) => { if (t == null) return; marks.set(t, marks.has(t) ? marks.get(t) + ' ' + s : s); };
      put(e.poc, 'POC'); if (e.vah !== e.poc) put(e.vah, 'VAH'); if (e.val !== e.poc) put(e.val, 'VAL');
      const earlier = []; for (let i = e.path.length - 1; i >= 0 && earlier.length < 3; i--) { const t = e.path[i].from; if (t != null && t !== e.poc && !earlier.includes(t)) earlier.push(t); } earlier.forEach((t, i) => put(t, 'p' + (i + 1)));
      const bad = []; for (const k of visible) { const w = marks.get(k) ?? null; if (cell(k, 'dpoc') !== w) bad.push({ tick: k, shown: cell(k, 'dpoc'), expected: w }); }
      const wantPoc = bump('FL-DOM-POC', e.poc), same = dv && dv.poc === wantPoc && dv.vah === e.vah && dv.val === e.val && JSON.stringify(dv.path) === JSON.stringify(e.path);
      add('FL-DOM-POC', same && !bad.length ? 'PASS' : 'FAIL', { shown: dv && { poc: dv.poc, vah: dv.vah, val: dv.val, pathLength: dv.path?.length, pathTail: dv.path?.slice(-3) }, expected: { poc: e.poc, vah: e.vah, val: e.val, pathLength: e.path.length, pathTail: e.path.slice(-3) },
        pathEqual: dv ? JSON.stringify(dv.path) === JSON.stringify(e.path) : false, markMismatches: bad.slice(0, 8), markMismatchCount: bad.length }); }

    // Session Imbalance.
    { const e = sessionImbalanceExp(R, sessUs), dv = d.variants?.sessImb, bad = [];
      for (const k of visible) { const b = e.buy.includes(k), s = e.sell.includes(k), w = b || s ? (b ? 'B' : '') + (s ? 'S' : '') : null; if (cell(k, 'sessImb') !== w) bad.push({ tick: k, shown: cell(k, 'sessImb'), expected: w }); }
      const wantBuy = PERT('FL-DOM-SESSIMB') ? [...e.buy, -1] : e.buy;
      const same = dv && JSON.stringify(dv.buy) === JSON.stringify(wantBuy) && JSON.stringify(dv.sell) === JSON.stringify(e.sell) && JSON.stringify(dv.stackedBuy) === JSON.stringify(e.stackedBuy) && JSON.stringify(dv.stackedSell) === JSON.stringify(e.stackedSell) && near(dv.ratio, e.ratio, 1e-12) && dv.unknown === e.unknown;
      add('FL-DOM-SESSIMB', same && !bad.length ? 'PASS' : 'FAIL', { shown: dv && { buy: dv.buy?.length, sell: dv.sell?.length, stackedBuy: dv.stackedBuy, stackedSell: dv.stackedSell, ratio: dv.ratio, unknown: dv.unknown }, expected: { buy: e.buy.length, sell: e.sell.length, stackedBuy: e.stackedBuy, stackedSell: e.stackedSell, ratio: e.ratio, unknown: e.unknown },
        sameSets: dv ? { buy: JSON.stringify(dv.buy) === JSON.stringify(e.buy), sell: JSON.stringify(dv.sell) === JSON.stringify(e.sell) } : null, markMismatches: bad.slice(0, 8), markMismatchCount: bad.length }); }

    // Volume Swing.
    { const bars = tickBars(R, sessUs, 60), e = volumeSwingExp(bars, 20), dv = d.variants?.vswing || [];
      const shownLegs = dv.map(x => ({ tick: x.tick, kind: x.kind, confirmed: x.confirmed })), wantLegs = e.marks.map(x => ({ tick: x.tick, kind: x.kind, confirmed: x.confirmed }));
      const byTick = new Map(); for (const m of e.marks) byTick.set(m.tick, byTick.has(m.tick) ? byTick.get(m.tick) + ' ' + m.text : m.text);
      const bad = PERT('FL-DOM-VSWING') ? [{ perturbed: true }] : []; for (const k of visible) { const w = byTick.get(k) ?? null; if (cell(k, 'vswing') !== w) bad.push({ tick: k, shown: cell(k, 'vswing'), expected: w }); }
      add('FL-DOM-VSWING', JSON.stringify(shownLegs) === JSON.stringify(wantLegs) && !bad.length ? 'PASS' : 'FAIL', { shown: dv, expected: e.marks, swings: e.swings.length, bars: bars.length, markMismatches: bad.slice(0, 8), markMismatchCount: bad.length }); }

    // Delta Bar.
    { const e = deltaBarsExp(R, sessUs, nowUs, 30, 20), shown = d.strips.deltaBar.bars, want = PERT('FL-DOM-DELTABAR') ? e.map(([s, x, u]) => [s, x == null ? 1 : x + 1, u]) : e;
      add('FL-DOM-DELTABAR', JSON.stringify(shown) === JSON.stringify(want) ? 'PASS' : 'FAIL', { shown: shown.slice(-4), expected: e.slice(-4), bars: e.length, equalBars: shown.filter((b, i) => JSON.stringify(b) === JSON.stringify(e[i])).length }); }

    // CVD: prints ≥ p80 (at least 2), then aggressive orders ≥ 2 × that.
    { const res = [];
      const one = (shown, f) => { const e = cvdExp(R, sessUs, nowUs, 30, 20, f), v = bump('FL-DOM-CVD', e.value); const ok = shown && shown.value === v && shown.unknown === e.unknown && JSON.stringify(shown.points) === JSON.stringify(e.points); res.push({ filter: f, ok, shown: shown && { value: shown.value, unknown: shown.unknown, filter: shown.filter, pointsTail: shown.points?.slice(-3) }, expected: { value: e.value, unknown: e.unknown, pointsTail: e.points.slice(-3) } }); };
      one(d.strips.cvd, { unit: 'print', min: cvdMin, max: 0 });
      await page.locator(sel(catId) + ' button[title="Columns and settings"]').click(); await menuPath(page, ['Catalog: big trades, signals, strips…']);
      await dialogSet(page, 'DOM catalog', { 'CVD: size filter applies to': 'order', 'CVD: minimum size (0 = none)': 2 * cvdMin });
      const q = domData(await drawn(page, catId, pid, 'catalog DOM CVD orders', async p => /orders/.test(domData(p)?.strips?.cvd?.filter || '')));
      one(q.strips.cvd, { unit: 'order', min: 2 * cvdMin, max: 0 });
      add('FL-DOM-CVD', res.every(r => r.ok) ? 'PASS' : 'FAIL', { filters: res, rule: 'band [min, max] inclusive, 0 = none; no-side prints / groups filtered alike and shown (?n)' }); }

    // Book Speed and Spread: the desk's 250 ms column times, values re-derived (updates per column, rebuilt book spread).
    { const times = (await hook(page, 'heatTimes', [pid, 'fine'])) || [], nowMs = Math.floor(nowUs / 1000);
      const eOf = t => { const a = BK.counts.get(t - 250), b = BK.counts.get(t); return a == null || b == null ? undefined : Math.round((b - a) * 1000 / 250); };
      const inWin = times.filter(t => t <= nowMs && t > nowMs - 60000), missing = inWin.filter(t => eOf(t) === undefined || !BK.samples.has(t));
      if (missing.length) throw Error('desk heat column times off the 250 ms grid / older than 12 min: ' + missing.slice(0, 3).join(', '));
      const e = bookSpeedExp(inWin.map(t => ({ t, e: eOf(t) })), nowMs, 60000, 4), bs = d.strips.bookSpeed;
      const ok = bs && near(bs.current, e.current == null ? null : bump('FL-DOM-BOOKSPEED', e.current), 1e-9) && bs.gaps === e.gaps && bs.coverage?.covered === e.coverage.covered && bs.coverage?.expected === e.coverage.expected && bs.coverage?.gaps === e.coverage.gaps && bs.coverage?.text === e.coverage.text && (bs.coverage?.startsAt ?? null) === e.coverage.startsAt;
      add('FL-DOM-BOOKSPEED', ok ? 'PASS' : 'FAIL', { shown: bs && { current: bs.current, gaps: bs.gaps, coverage: bs.coverage }, expected: { current: e.current, gaps: e.gaps, coverage: e.coverage }, columns: inWin.length });
      const sOf = t => { const s = BK.samples.get(t); return s && s.bestBid != null && s.bestAsk != null ? s.bestAsk - s.bestBid : null; };
      const sp = spreadStripExp(inWin.map(t => ({ t, s: sOf(t) })), nowMs, 60000, { kind: 'ema', n: 4 }), ss = d.strips.spread;
      const ok2 = ss && ss.current === (sp.last == null ? null : bump('FL-DOM-SPREADSTRIP', sp.last)) && near(ss.smoothed, sp.current, 1e-9) && ss.min === sp.min && ss.max === sp.max && near(ss.mean, sp.mean, 1e-9) && ss.gaps === sp.gaps;
      add('FL-DOM-SPREADSTRIP', ok2 ? 'PASS' : 'FAIL', { shown: ss && { current: ss.current, smoothed: ss.smoothed, min: ss.min, max: ss.max, mean: ss.mean, gaps: ss.gaps }, expected: { current: sp.last, smoothed: sp.current, min: sp.min, max: sp.max, mean: sp.mean, gaps: sp.gaps }, columns: inWin.length }); }

    // Cumulative Iceberg / Stop (E19 on the DOM).
    { const sigs = await hook(page, 'signals', pid), mbo = (await hook(page, 'stores')).find(s => s.id === pid)?.mboState === 'ready';
      const e = iceStopExp(sigs, sessUs, nowUs, 60, 30, mbo), sh = d.strips.iceStop, wantStop = PERT('FL-DOM-ICESTOP') ? e.stop.map(x => x + 1) : e.stop;
      const ok = sh && JSON.stringify(sh.starts) === JSON.stringify(e.starts) && JSON.stringify(sh.ice) === JSON.stringify(e.ice) && JSON.stringify(sh.stop) === JSON.stringify(wantStop) && sh.iceNow === e.iceNow && sh.stopNow === e.stopNow;
      add('FL-DOM-ICESTOP', ok ? 'PASS' : 'FAIL', { shown: sh && { iceNow: sh.iceNow, stopNow: sh.stopNow, points: sh.starts?.length, revised: sh.revised }, expected: { iceNow: e.iceNow, stopNow: e.stopNow, points: e.starts.length }, mbo, signals: sigs.length, note: 'signals (with their size histories) are the hub\'s; the ledger is re-booked here (detection: FL-SIG-*)' }); }
  });

  // ---- DOM VWAP + Envelopes periods --------------------------------------------------------------------------------------------
  await guard('FL-DOM-VWAP-PERIODS', async () => {
    await page.locator(sel(catId) + ' button[title="Columns and settings"]').click(); await menuPath(page, ['Columns and layout…']);
    await dialogSet(page, 'DOM columns', { 'Show VWAP (mark)': true });
    const ex = zoneParts(atUs - 3600e6), anchorText = ex.y + '-' + String(ex.m).padStart(2, '0') + '-' + String(ex.d).padStart(2, '0') + ' ' + String(ex.h).padStart(2, '0') + ':' + String(ex.mi).padStart(2, '0') + ':00';
    const anchorUs = zoneTime({ y: ex.y, m: ex.m, d: ex.d, h: ex.h, mi: ex.mi, s: 0 });
    const rthStart = us => { const s = sessionStartUs(us), w = rthWindow(s); return us < w.fromUs ? s : us < w.toUs ? w.fromUs : w.toUs; };
    const tradingDate = us => { const p = zoneParts(sessionStartUs(us) + 86400e6); return p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0'); };
    const cases = [['session', 30, 'sd', [1, 2, 0]], ['rth', 30, 'sd', [1, 2, 0]], ['week', 30, 'sd', [1, 0, 0]], ['month', 30, 'sd', [1, 0, 0]], ['anchored', 30, 'sd', [1, 2, 0]], ['seconds', 300, 'sd', [1, 0, 0]], ['minutes', 15, 'sd', [1, 0, 0]], ['orders', 500, 'sd', [1, 0, 0]], ['session', 30, 'percent', [0.1, 0.25, 0]]];
    const res = [];
    for (const [mode, value, envelope, bands] of cases) {
      await page.locator(sel(catId) + ' button[title="Columns and settings"]').click(); await menuPath(page, ['VWAP and Deep Delta…']);
      await dialogSet(page, 'DOM VWAP and Deep Delta', { 'VWAP column: period': mode, 'VWAP column: rolling length (seconds, minutes or orders)': value, 'VWAP column: anchor (exchange time, YYYY-MM-DD HH:MM[:SS])': anchorText, 'VWAP column: envelopes': envelope, 'VWAP envelope 1 (0 = off)': bands[0], 'VWAP envelope 2 (0 = off)': bands[1], 'VWAP envelope 3 (0 = off)': bands[2] });
      await sleep(400);
      const w = vwapPeriodExp(R, { mode, value, anchorUs, envelope, bands, nowUs: atUs, sessionStartOf: t => sessionStartUs(t), rthSegmentStartOf: rthStart, tradingDateOf: tradingDate });
      const q = await waitFor(async () => { const p = await panelOf(page, catId), v = p?.data?.vwap, f = domData(p)?.footer?.[0] || ''; return typeof v === 'string' || /VWAP —/.test(f) ? p : null; }, { timeoutMs: 15_000, what: 'DOM VWAP ' + mode }).catch(() => null);
      const parts = typeof q?.data?.vwap === 'string' && q.data.vwap ? q.data.vwap.split('|').map(x => x === '' ? null : Number(x)) : null, on = bands.filter(b => b > 0).length;
      const shown = parts ? { mid: parts[0], upper: parts.slice(1, 1 + on), lower: parts.slice(1 + on, 1 + 2 * on) } : null;
      const wantMid = w && PERT('FL-DOM-VWAP-PERIODS') ? w.mid + 1 : w?.mid;
      const ok = w == null ? shown == null : Boolean(shown) && near(shown.mid, wantMid) && shown.upper.every((u, i) => near(u, w.upper[i])) && shown.lower.every((l, i) => near(l, w.lower[i])) && shown.upper.length === on;
      res.push({ mode, value, envelope, bands: bands.filter(b => b > 0), ok, shown, expected: w && { mid: w.mid, upper: w.upper, lower: w.lower, sigma: w.sigma, rows: w.rows }, coverage: q?.data?.vwapCoverage ?? null, footer: (domData(q)?.footer?.[0] || '').replace(/^.*?( · VWAP)/, '$1').slice(0, 120) });
    }
    add('FL-DOM-VWAP-PERIODS', res.every(r => r.ok) ? 'PASS' : 'FAIL', { periods: res, anchor: anchorText, units: 'ticks (× tick size = price)', note: 'week / month cover only the prints the replay holds (coverage reported, not judged)' });
  });

  // ---- F12: heatmap pixels, liquidity-flow pane, regime strip ----------------------------------------------------------------
  await guard(['FL-HEAT-PIXELS', 'FL-LIQFLOW-DRAW', 'FL-REGIME-STRIP'], async () => {
    await show(page, S.heatId);
    await page.locator(sel(S.heatId) + ' button[title="Chart menu"]').click(); await menuPath(page, ['Heatmap', 'Heatmap settings…']);
    await dialogSet(page, 'Heatmap settings', { 'Palette': 'viridis', 'Size filter: smallest shown (0 = off)': 50, 'Filtered sizes': 'hide', 'Depth limit: ticks from the best bid / ask (0 = all recorded)': 0, 'Price resolution: ticks per row': 1, 'Legend (units, saturation, filter)': true });
    const p = await drawn(page, S.heatId, pid, 'heatmap pixels', async p => p.rendered?.layout && (p.data?.heat?.legend || []).some(l => /size filter ≥ 50/.test(l)) && !(p.data?.heat?.legend || []).some(l => /2 ticks per row/.test(l)));
    const bg = rgbOf(await cssColor(page, 'chartBg')), grid = rgbOf(await cssColor(page, 'grid')), up = rgbOf(await cssColor(page, 'candleUp')), down = rgbOf(await cssColor(page, 'candleDown'));
    const spec = p.config?.spec?.seconds || 15, hb = timeBars(rows, spec), v = viewOf(p.rendered, hb.map(b => b.start), spec * 1e6);
    // Probe times in the last 30 s; levels whose size (either side, as the heat columns hold them) is the same at every
    // 250 ms sample of [t − 45 s, target] — so the colour does not depend on which column or bucket covers the pixel.
    const tProbe = [gridMs - 25000, gridMs - 15000, gridMs - 6000], samples = [...BK.samples.entries()].filter(([t]) => t >= gridMs - 45000 && t <= gridMs).map(([, s]) => s);
    const lo = Math.ceil(p.rendered.bottom) + 1, hi = Math.floor(p.rendered.top) - 1, nearTrade = new Set();
    for (const r of rows) if (r.t >= (gridMs - 60000) * 1000) for (let d = -2; d <= 2; d++) nearTrade.add(toTick(r.price, tick) + d);
    const sigTicks = new Set((await hook(page, 'signals', pid)).filter(s => s.time >= (gridMs - 120000) * 1000).flatMap(s => [s.tick - 1, s.tick, s.tick + 1]));
    const big = [], small = [];
    for (let k = lo; k <= hi; k++) {
      if (nearTrade.has(k) || sigTicks.has(k)) continue;
      const vals = samples.map(s => s.level(k)), [b0, a0] = vals[0] || [0, 0];
      if (!vals.length || !vals.every(([b, a]) => b === b0 && a === a0)) continue;
      const size = b0 || a0; if (b0 && a0) continue;
      const y = v.y(k); if (y < 150 || y > v.H - 10) continue; // below the readout, legend and coverage labels
      if (size >= 50) big.push({ tick: k, size }); else if (size > 0) small.push({ tick: k, size });
    }
    const pick = (xs, n) => xs.length <= n ? xs : Array.from({ length: n }, (_, i) => xs[Math.floor(i * xs.length / n)]);
    const probes = [...pick(big, 6).map(x => ({ ...x, want: 'drawn' })), ...pick(small, 6).map(x => ({ ...x, want: 'hidden' }))];
    const pts = []; for (const pr of probes) for (const t of tProbe) { const x = v.xOfTime(t * 1000); if (x != null && x > 2 && x < v.W - 2) pts.push([pr, x, v.y(pr.tick)]); }
    const px = pts.length ? await pixels(page, S.heatId, 'canvas.chart-canvas', pts.map(([, x, y]) => [x, y])) : [], judged = [];
    pts.forEach(([pr, x, y], i) => { const c = px[i], dBg = dist(c, bg), dGrid = dist(c, grid), want = PERT('FL-HEAT-PIXELS') ? (pr.want === 'drawn' ? 'hidden' : 'drawn') : pr.want, isDrawn = dBg > 30 && dGrid > 30; judged.push({ tick: pr.tick, size: pr.size, x: Math.round(x), y: Math.round(y), rgb: c, want, ok: want === 'drawn' ? isDrawn : !isDrawn }); });
    const okH = judged.length > 0 && judged.every(j => j.ok) && big.length > 0;
    add('FL-HEAT-PIXELS', !big.length && !small.length ? 'SKIP' : okH ? 'PASS' : 'FAIL', { probes: judged.length, drawnProbes: judged.filter(j => j.want === 'drawn').length, hiddenProbes: judged.filter(j => j.want === 'hidden').length, failed: judged.filter(j => !j.ok).slice(0, 8), candidates: { atLeast50: big.length, below50: small.length }, background: bg, legend: p.data.heat.legend, rule: 'distance from background and grid colour > 30 (sum |ΔRGB|) = drawn' });

    // Liquidity added − removed pane (FL-LIQFLOW added it): the last 10 bars' colour by sign at their computed x.
    await guard('FL-LIQFLOW-DRAW', async () => {
      const q = await drawn(page, S.heatId, pid, 'liquidity flow pane', async p => p.data?.liqflow?.bars?.length && p.rendered?.layout?.panes?.some(x => x.study === 'liqflow'));
      const pane = q.rendered.layout.panes.find(x => x.study === 'liqflow'), lf = q.data.liqflow.bars.filter(b => b.i <= q.rendered.bars - 1).slice(-10), alpha = 0.7;
      const cUp = mix(up, bg, alpha), cDown = mix(down, bg, alpha), out = [];
      for (const b of lf) {
        const x = v.xc(b.i); if (x < 2 || x > v.W - 2) continue;
        const ys = []; for (let y = pane.y + 2; y < pane.y + pane.h - 2; y += 1) ys.push([x, y]);
        const col = await pixels(page, S.heatId, 'canvas.chart-canvas', ys), hasUp = col.some(c => dist(c, cUp) <= 40), hasDown = col.some(c => dist(c, cDown) <= 40);
        const net = b.added - b.removed, want = b.gap ? 'none' : net > 0 ? 'up' : net < 0 ? 'down' : 'none', wantP = PERT('FL-LIQFLOW-DRAW') ? (want === 'up' ? 'down' : 'up') : want;
        const shownC = hasUp && !hasDown ? 'up' : hasDown && !hasUp ? 'down' : !hasUp && !hasDown ? 'none' : 'both';
        out.push({ i: b.i, added: b.added, removed: b.removed, executed: b.executed, net: b.net, gap: Boolean(b.gap), drawn: shownC, expected: wantP, ok: shownC === wantP && b.net === net && b.executed <= b.removed });
      }
      add('FL-LIQFLOW-DRAW', out.length && out.every(o => o.ok) ? 'PASS' : out.length ? 'FAIL' : 'SKIP', { bars: out, pane: { y: pane.y, h: pane.h }, colours: { up: cUp, down: cDown, alpha }, rule: 'a pixel within 40 (sum |ΔRGB|) of candleUp / candleDown at 70 % over the background in the bar\'s column of the pane' });
    });

    // Regime strip and the spread / book-speed panes (FL-HEAT-SPREAD added them).
    await guard('FL-REGIME-STRIP', async () => {
      const q = await drawn(page, S.heatId, pid, 'regime strip', async p => p.data?.regimeStrip && typeof p.data.regimeStrip === 'object' && p.rendered?.layout);
      const st = q.data.regimeStrip, L = q.rendered.layout, readout = (await ui.readout(S.heatId))?.text || '';
      const classified = (st.cells || []).filter(c => c[2] !== 'warming' && c[2] !== 'no data'), cellsIn = classified.filter(c => c[1] + 3 < v.W);
      const cpx = cellsIn.length ? await pixels(page, S.heatId, 'canvas.chart-canvas', cellsIn.map(c => [c[1] + 2, st.y + st.h / 2])) : [];
      const cellsBad = cellsIn.filter((c, i) => dist(cpx[i], bg) <= 30).map((c, i) => ({ start: c[0], x: c[1], cls: c[2], rgb: cpx[i] }));
      const under = L.regime && L.regime.y === L.plot.y + L.plot.h && st.y === L.regime.y && (PERT('FL-REGIME-STRIP') ? false : true);
      const paneDrawn = {};
      for (const study of ['spread', 'speed']) { const pn = L.panes.find(x => x.study === study); if (!pn) { paneDrawn[study] = false; continue; } const pts = []; for (let x = 4; x < pn.w - 4; x += 3) pts.push([x, pn.y + pn.h / 2]); for (let y = pn.y + 2; y < pn.y + pn.h - 2; y += 2) pts.push([v.xc(q.rendered.bars - 1), y]); const c = await pixels(page, S.heatId, 'canvas.chart-canvas', pts); paneDrawn[study] = c.some(x => dist(x, bg) > 30 && dist(x, grid) > 30); }
      const labelShown = st.label && readout.includes(st.label.replace(/ · range only.*$/, ''));
      add('FL-REGIME-STRIP', under && !cellsBad.length && labelShown && paneDrawn.spread && paneDrawn.speed ? 'PASS' : 'FAIL', { strip: { y: st.y, h: st.h, label: st.label, cells: (st.cells || []).length, classified: classified.length, probed: cellsIn.length }, plot: L.plot, regimeBand: L.regime, directlyUnderPlot: under, cellsNotDrawn: cellsBad.slice(0, 6), labelInReadout: Boolean(labelShown), readout: readout.slice(0, 200), panesDrawn: paneDrawn });
    });
  });

  // ---- F12.05: both heatmaps popped out --------------------------------------------------------------------------------------
  if (S.id2) await guard('FL-HEAT-POPOUT', async () => {
    const out = [], context = ctx.context;
    for (const [id, market] of [[S.heatId, pid], [S.id2, S.idOf[S.other]]]) {
      const before = context.pages().length;
      await page.evaluate(id => window.tradedesk.workspace.popout(id), id);
      await waitFor(async () => context.pages().length > before, { timeoutMs: 20_000, what: 'pop-out window' }).catch(() => null);
      out.push({ id, market });
    }
    await sleep(2500);
    for (const pg of context.pages().slice(1)) await pg.bringToFront().catch(() => {});
    const res = [];
    for (const o of out) {
      const r = await waitFor(async () => {
        const p = await panelOf(page, o.id), st = (await hook(page, 'stores')).find(s => s.id === o.market);
        return p && p.window > 0 && p.rendered?.ready && st && p.rendered.version >= st.version && p.rendered.layout ? { p, st } : null;
      }, { timeoutMs: 30_000, what: 'pop-out heatmap drawn' }).catch(() => null);
      const h = await hook(page, 'heat', [o.market, 'fine', 0]), L = r?.p.rendered.layout;
      const pts = []; if (L) for (let k = 1; k < 12; k++) for (let j = 1; j < 8; j++) pts.push([L.plot.w * k / 12, L.plot.h * j / 8]);
      const bg = rgbOf(await cssColor(page, 'chartBg')), px = pts.length ? await pixels(page, o.id, 'canvas.chart-canvas', pts) : [], painted = px.filter(c => dist(c, bg) > 30).length;
      const wantT = bump('FL-HEAT-POPOUT', gridMs);
      res.push({ id: o.id, window: r?.p.window ?? null, clockUs: r?.st.replayAt?.clockUs ?? null, heatT: h?.column?.t ?? null, draws: r?.p.rendered.draws ?? null, paintedProbes: painted, probes: pts.length, ok: Boolean(r) && r.st.replayAt?.clockUs === atUs && h?.column?.t === wantT && painted > 0 });
    }
    for (const pg of context.pages().slice(1)) await pg.close().catch(() => {});
    await sleep(2000);
    const back = await hook(page, 'panels', [false]), returned = out.map(o => back.find(x => x.id === o.id)?.window === 0);
    add('FL-HEAT-POPOUT', res.every(r => r.ok) && returned.every(Boolean) && new Set(res.map(r => r.window)).size === res.length ? 'PASS' : 'FAIL', { windows: res, returnedToMain: returned, expected: { clockUs: atUs, heatT: gridMs } });
  });

  // ---- F13.01 / F13.06 / E14: signal evidence in the MBO panel ---------------------------------------------------------------
  await guard('FL-SIG-EVIDENCE', async () => {
    await show(page, S.mboId);
    const list = await waitFor(async () => { const p = await panelOf(page, S.mboId); return p?.visible && Array.isArray(p.data?.signals) ? p.data.signals : null; }, { timeoutMs: 30_000, what: 'MBO signal list' });
    const sigs = await hook(page, 'signals', pid), byId = new Map(sigs.map(s => [s.id, s]));
    const pickKinds = [['iceberg', s => s.kind === 'iceberg'], ['sweep', s => s.kind === 'sweep' && !s.detail?.stopRun], ['stopRun', s => s.kind === 'sweep' && s.detail?.stopRun], ['absorption', s => s.kind === 'absorption']], res = [];
    const ice = sigs.filter(s => s.kind === 'iceberg'), ev = ice.length ? await icebergEvidence(store, { source, key: primary, fromUs, untilUs: atUs }, ice.map(s => s.detail?.order)) : new Map();
    const models = { iceberg: 'td-iceberg', sweep: 'td-sweep', stopRun: 'td-stop-run', absorption: 'td-absorption' }, VERSION = 3;
    for (const [kind, is] of pickKinds) {
      const k = list.findIndex(l => is(byId.get(l.id) || {})); if (k < 0) { res.push({ kind, listed: false }); continue; }
      const s = byId.get(list[k].id), rowsLoc = page.locator(sel(S.mboId) + ' .mbo-signals > .sig-row, ' + sel(S.mboId) + ' .mbo-signals > .sig-open > .sig-row');
      await rowsLoc.nth(k).click(); await sleep(1300);
      const text = await page.locator(sel(S.mboId) + ' .sig-open').first().innerText().catch(() => '');
      const want = [], model = 'Model ' + models[kind] + ' v' + (PERT('FL-SIG-EVIDENCE') ? VERSION + 1 : VERSION);
      want.push(model);
      let broken = null;
      if (kind === 'iceberg') { const e = ev.get(String(s.detail?.order)); want.push('order id ' + s.detail?.order + ' (from the feed)'); if (e && s.detail?.basis === 'native' && s.detail?.overfill) want.push('filled ' + e.filled + ' · largest displayed ' + e.peak, 'filled beyond its displayed peak'); else want.push('filled ' + s.size + ' · largest displayed ' + (s.detail?.shown || 0)); }
      else if (kind === 'sweep' || kind === 'stopRun') { const w = derived.sweeps.find(x => x.time === s.time && x.to === s.tick && x.side === s.side); if (w) want.push(w.levels + ' levels, ' + w.prints + ' prints, ' + w.size + ' contracts'); else want.push('(no re-derived sweep at ' + s.time + ')'); if (kind === 'stopRun') want.push('took out the session ' + (s.side > 0 ? 'high' : 'low'), 'stop origin: not supplied by the feed'); }
      else { const w = derived.absorptions.find(x => x.time === s.time && x.tick === s.tick && x.side === s.side); if (w) { want.push(w.size + ' contracts in ' + w.prints + ' prints', 'threshold ' + w.threshold); broken = w.broken; } else want.push('(no re-derived absorption at ' + s.time + ')'); }
      const hasInvalid = /Invalidated — broken: price later traded through the level/.test(text), missing = want.filter(x => !text.includes(x));
      res.push({ kind, listed: true, id: s.id, missing, invalidation: { shown: hasInvalid, expected: broken }, ok: !missing.length && (broken == null || hasInvalid === broken) && /Known at \d\d:\d\d:\d\d/.test(text), text: text.slice(0, 600) });
      await rowsLoc.nth(k).click().catch(() => {}); await sleep(300); // close it again
    }
    const listed = res.filter(r => r.listed);
    add('FL-SIG-EVIDENCE', listed.length ? (listed.every(r => r.ok) ? 'PASS' : 'FAIL') : 'SKIP', { kinds: res, note: 'iceberg fills / peak re-derived from the D and T lines (native over-fill); sweeps and absorption re-derived from the prints' });
  });

  // ---- F11.03: drag a DOM header edge ------------------------------------------------------------------------------------------
  await guard('FL-DOM-RESIZE', async () => {
    let p = await drawn(page, catId, pid, 'catalog DOM', async p => domData(p)); let d = domData(p);
    const st0 = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state(), catId);
    const base0 = st0.widths?.bid ?? 64, shown0 = d.widths.bid, sx = shown0 / base0, cols = d.columns;
    const box = await page.locator(sel(catId) + ' canvas.dom-canvas').boundingBox(); let x = 0; for (const c of cols) { if (c === 'bid') break; x += d.widths[c]; }
    // The canvas draws columns at their scaled widths; the right edge of Bid is at x + its width (±1 px of rounding).
    const edge = x + d.widths.bid - 1, hy = 10, dx = 30;
    await page.mouse.move(box.x + edge, box.y + hy); await page.mouse.down(); await page.mouse.move(box.x + edge + dx / 2, box.y + hy, { steps: 3 }); await page.mouse.move(box.x + edge + dx, box.y + hy, { steps: 3 }); await page.mouse.up();
    await sleep(500);
    const st1 = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state(), catId), want = Math.round(Math.min(240, Math.max(24, base0 + dx / sx)));
    p = await drawn(page, catId, pid, 'DOM resized'); d = domData(p); const drawnW = d.widths.bid;
    await page.evaluate(() => window.tradedesk.workspace.save());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
    const after = domData(await drawn(page, catId, pid, 'DOM after reload', async p => domData(p))), st2 = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state(), catId);
    const wantW = PERT('FL-DOM-RESIZE') ? want + 5 : want;
    const ok = Math.abs((st1.widths?.bid ?? 0) - wantW) <= 1 && st2.widths?.bid === st1.widths?.bid && after.widths.bid === drawnW;
    add('FL-DOM-RESIZE', ok ? 'PASS' : 'FAIL', { before: { saved: base0, drawn: shown0, scale: sx }, drag: { fromX: Math.round(edge), dx }, after: { saved: st1.widths?.bid, drawn: drawnW }, expectedSaved: want, afterReload: { saved: st2.widths?.bid, drawn: after.widths.bid }, tolerance: '±1 px (pointer position rounding)' });
  });

  // ---- F11.04: reset a profile while the replay plays -----------------------------------------------------------------------
  await guard('FL-DOM-PROFILE-PLAY', async () => {
    const domId = S.domId, rep = (await hook(page, 'status'))?.replays?.find(r => r.ids?.includes(pid));
    let d = domData(await drawn(page, domId, pid, 'DOM', async p => (domData(p)?.columns || []).filter(c => c.startsWith('prof:')).length === 2));
    const prof = d.columns.filter(c => c.startsWith('prof:')), [p1, p2] = prof, box = await page.locator(sel(domId) + ' canvas.dom-canvas').boundingBox();
    const xOf = col => { let x = 0; for (const c of d.columns) { if (c === col) return x + d.widths[c] / 2; x += d.widths[c]; } return null; };
    await request(page, 'replay', { id: rep.ids[0], action: 'speed', value: 10 });
    await request(page, 'replay', { id: rep.ids[0], action: 'play' });
    await waitFor(async () => ((await hook(page, 'stores')).find(s => s.id === pid)?.replayAt?.clockUs ?? 0) > atUs + 2e6, { timeoutMs: 30_000, what: 'replay playing' });
    await sleep(1500);
    await page.mouse.click(box.x + xOf(p2), box.y + 24, { button: 'right' });
    // The data clock the DOM showed when the item is chosen: the store's replay position (what its prints are complete through).
    const shownBefore = (await hook(page, 'stores')).find(s => s.id === pid)?.replayAt?.clockUs, statusBefore = (await hook(page, 'status'))?.replays?.find(r => r.ids?.includes(pid))?.clockUs;
    await menuPath(page, ['Reset this profile (data clock)']);
    await sleep(2500);
    await request(page, 'replay', { id: rep.ids[0], action: 'pause' });
    await sleep(1500);
    const st = (await hook(page, 'stores')).find(s => s.id === pid), C = st.replayAt.clockUs;
    const state = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state(), domId), resetUs = state.profiles?.find(x => 'prof:' + x.id === p2)?.resetUs;
    d = domData(await drawn(page, domId, pid, 'DOM after play'));
    const { records } = await readRecords(store, { source, key: primary, fromUs, toUs: C, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR'] }), rowsC = tapeFrom(records, C, { source }).rows;
    const vol = from => { const m = new Map(); for (const r of rowsC) if (r.t >= from) { const k = toTick(r.price, tick); m.set(k, (m.get(k) || 0) + r.size); } return m; };
    const sess = vol(sessUs), reset = PERT('FL-DOM-PROFILE-PLAY') ? sess : vol(resetUs), bad = [];
    for (let i = 0; i < d.rows; i++) { const k = d.top - i, c = d.cells[k] || {}, w1 = sess.get(k) ? sizeText(sess.get(k)) : null, w2 = reset.get(k) ? sizeText(reset.get(k)) : null; if ((c[p1] ?? null) !== w1 || (c[p2] ?? null) !== w2) bad.push({ tick: k, shown: { session: c[p1] ?? null, reset: c[p2] ?? null }, expected: { session: w1, reset: w2 } }); }
    const later = rowsC.filter(r => r.t >= resetUs).length;
    // Back to the target for the rest of the run (and the harness restore).
    await request(page, 'replay', { id: rep.ids[0], action: 'speed', value: 1 }).catch(() => {});
    await request(page, 'replay', { id: rep.ids[0], action: 'seek', value: atUs });
    await waitFor(async () => (await hook(page, 'stores')).find(s => s.id === pid)?.replayAt?.clockUs === atUs, { timeoutMs: 600_000, what: 'seek back to the target' });
    add('FL-DOM-PROFILE-PLAY', resetUs >= shownBefore && resetUs <= C && later > 0 && !bad.length ? 'PASS' : 'FAIL', { resetUs, storeClockAtPress: shownBefore, statusClockAtPress: statusBefore, pausedAtUs: C,
      rule: 'the reset time is the data clock at the press (≥ the store\'s replay position just before it): prints already shown are not counted', printsAfterReset: later, ladderRows: d.rows, mismatches: bad.slice(0, 10), mismatchCount: bad.length });
  });
}
