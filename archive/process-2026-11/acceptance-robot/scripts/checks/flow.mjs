// acceptance/flow — automated steps of the DOM, tape, heatmap, MBO and order-flow rows of docs/ACCEPTANCE.md (F10–F13, E).
//
// Run by scripts/acceptance/run.mjs with `--suite flow`, after its core checks, on the same replay at the same target:
//   node scripts/acceptance/run.mjs --suite flow --channel chrome --headless
// Each check performs the matrix row's step through the desk's own UI (settings dialogs, menus, panel keys, a column
// header's context menu, the wheel) in the harness's own layout, reads what the desk drew or holds (panel inspection
// data and the read-only `?acceptance=1` hook), and compares it with values re-derived from the recording files by
// ../lib/recording.mjs, ../lib/expect.mjs and ../lib/flow-expect.mjs (never desk code). Results: PASS / FAIL / SKIP with
// shown and expected values. Everything a check changes lives in the harness's own layout and browser profile (cleared by
// the Changes restore); a seek back is sought forward to the target again.
//
// Expected values for the steps that stay manual (and for these checks) without a browser:
//   node scripts/acceptance/checks/flow.mjs --print-expected [--store <live-store>] [--day 2026-10-12] [--source rithmic]
//        [--at "2026-10-12 11:58:00"] [--key CME:ESZ6]
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hook, request, waitFor, sleep } from '../lib/browser.mjs';
import { readRecords, tapeFrom, bboFrom } from '../lib/recording.mjs';
import { sessionStartUs, sessionTotals, timeBars, volumeProfile, valueArea, toTick, zoneTime } from '../lib/expect.mjs';
import { booksAt, streamRecords, sizeText, rawTapeRows, instantSpeed, rawBubbles, sweepsFrom, icebergEvidence, deepDeltaBars, nearestRank, liquidityFlowSteps, coarseUpdateRates, signalsFrom, speedP95, burstOf } from '../lib/flow-expect.mjs';
import { FLOW2_CHECKS, run2 } from './flow2.mjs';
import { minOf } from '../lib/arrays.mjs';

/** The suite's checks (merged into the matrix's CHECKS by matrix.mjs). Every one is run by run.mjs --suite flow. */
export const FLOW_CHECKS = {
  'FL-TAPE-RAW': { what: 'Time & Sales set to raw prints and a minimum size in its settings dialog: the rows drawn (time, price, size, side) = the newest recorded prints of at least that size' },
  'FL-TAPE-DETAIL': { what: 'Time & Sales: a click on the newest row opens its detail line, which names the print\'s aggressor and passive order ids as recorded' },
  'FL-TAPE-SCROLL': { what: 'Time & Sales ↓ key with the size filter on: view pauses and scrolls back 3 rows per press through the filtered rows = the filtered recorded prints after the skipped rows; End catches up' },
  'FL-TAPE-SPEED': { what: 'Time & Sales header instant speed (prints, then contracts chosen in the dialog) = recorded prints / contracts placed in the last 1 s before the newest print' },
  'FL-BUBBLES-MANUAL': { what: 'Chart big-trade bubbles set in their dialog to one per print, volume, manual minimum: bubbles drawn = recorded prints at or above it from the first visible minute' },
  'FL-BUBBLES-AUTO': { what: 'Same with the automatic threshold (99.5th nearest-rank pct of the trailing 30 min, same session, floor 10, 100 groups minimum): bubbles drawn = independent count' },
  'FL-DOM-SPREAD': { what: 'DOM spread (ticks, state) and the BBO it is taken from = the recorded best bid / offer at the target' },
  'FL-DOM-MBP': { what: 'DOM book source switched with B to MBP only: every visible bid / ask cell = the market-by-price book rebuilt from QI / Q lines (beyond its range: not covered)' },
  'FL-DOM-MBO': { what: 'B again (MBO only): every visible bid / ask cell = the market-by-order level totals rebuilt from D lines' },
  'FL-DOM-MINORDER': { what: 'Book dialog minimum order size 5 (MBO): every visible bid / ask cell = Σ size of the recorded resting orders ≥ 5 at that price' },
  'FL-DOM-COLUMNS': { what: 'DOM column moved (header menu), width changed and a column hidden (Columns dialog); after save and a page reload the DOM draws the same columns and widths' },
  'FL-DOM-PROFILES': { what: 'Two DOM profiles (session; since reset) from the Profiles dialog; the reset profile reset from its header menu: it shows nothing, the session one = the independent session volume per price' },
  'FL-DOM-CONTEXT': { what: 'DOM context line: last, open (provider OP of the session, else first trade), prior close (dated settlement, else previous-session trade), session volume and trades = the recording' },
  'FL-DOM-RECENTER': { what: 'Wheel on the ladder turns follow off and scrolls; C recentres: follow on, last price row inside the middle half' },
  'FL-DOM-FEATURES': { what: 'DOM Sig column (all kinds) and Spread strip turned on from its dialogs, on a replay of a recording: every feature it uses is listed "limited — as recorded" (replays hold only what was recorded), none disabled, no ⊘ header and no "Disabled —" line' },
  'FL-HEAT-BAND': { what: 'Heatmap chart: the newest heat column (time on the 250 ms grid) holds, at every MBP level within ±10 ticks of the best prices, the size of the MBP book rebuilt at that time' },
  'FL-HEAT-SETTINGS': { what: 'Heatmap settings dialog: palette, size filter ≥ 50, depth 20 ticks, 2 ticks per row: legend states each, heat still drawn' },
  'FL-HEAT-SPREAD': { what: 'Bid/ask spread and book speed panes added from the menu, TD Regime strip shown: newest heat column spread = recorded best ask − best bid at its time; panes drawn' },
  'FL-HEAT-CLOCK': { what: 'Heatmaps of two instruments after the seek: both stores at the seek target and their newest heat column at the last 250 ms grid time ≤ the target' },
  'FL-SIG-SWEEPS': { what: 'The hub\'s sweep / stop-run signals (time, side, from, to, levels, size, prints, stop run) = sweeps re-derived from the live prints (aggressor id else time + side, ≥ 3 prices; stop run beyond the session extreme)' },
  'FL-SIG-ABSORPTION': { what: 'The hub\'s absorption signals (time, price, absorbing side, size, prints, threshold, broken) = flows re-derived from the live prints (one level within 10 s, not traded through; threshold max(25, 4 × p99 of closed aggressive orders))' },
  'FL-SIG-ICEBERG': { what: 'Native icebergs filled beyond their displayed peak: size and shown peak = fills naming the order as passive and its largest displayed size in the D lines; MBO panel lists each with its model id / version' },
  'FL-SIG-SEEK': { what: 'Replay sought back 10 min and forward again: no signal later than the clock; the signals held then = those known by then; MBO panel cumulative iceberg / stop = Σ side × size known by then; restored at the target' },
  'FL-DEEPDELTA': { what: 'DOM Deep Delta strip from its dialog (60 s bars, ranges [1,5), [5,20), [20,∞), all sizes): newest bar delta, shadow high / low and no-side volume per range = recorded prints' },
  'FL-LIQFLOW': { what: 'Liquidity added − removed pane from the Heatmap menu: per bar added, removed, removed by executions = independent steps between the 2 s heat samples (10 ticks from the previous best bid / ask; removals linked to prints at that price and side)' },
};
Object.assign(FLOW_CHECKS, FLOW2_CHECKS); // acceptance/flow2 (./flow2.mjs): the remaining flow / DOM steps, run at the end of this suite
for (const c of Object.values(FLOW_CHECKS)) Object.assign(c, { script: 'run', suite: 'flow' });

// ---- UI helpers (real input) ----------------------------------------------------------------------------------------------
const sel = id => '[data-panel-id="' + id + '"]';
async function addPanel(page, kind, state, alone = false) {
  return page.evaluate(([kind, state, alone]) => { const ws = window.tradedesk.workspace; const ref = alone || !ws.api.panels.length ? undefined : { referencePanel: ws.api.panels[0].id, direction: 'within' }; return ws.add(kind, state, ref); }, [kind, state, alone]);
}
async function show(page, id) { await page.evaluate(id => window.tradedesk.workspace.api.getPanel(id)?.api.setActive(), id); }
const panelOf = async (page, id) => (await hook(page, 'panels')).find(p => p.id === id);
/** Wait until the panel drew the store's current state (a second frame for inspection data), return its panel record. */
async function drawn(page, id, marketId, what = 'panel', extra = null) {
  await show(page, id);
  return waitFor(async () => {
    const st = (await hook(page, 'stores')).find(s => s.id === marketId), p = await panelOf(page, id);
    if (!(p?.visible && p.rendered?.ready && st && p.rendered.version >= st.version)) return null;
    if (extra && !(await extra(p))) return null;
    await sleep(300); return panelOf(page, id);
  }, { timeoutMs: 120_000, what: what + ' drawn' });
}
/** Fill the open dialog titled `title`: { 'label text': value } (toggle → boolean, select → option value, number/text), then Save. */
async function dialogSet(page, title, values, button = 'Save') {
  const modal = page.locator('.modal').filter({ has: page.locator('.modal-title', { hasText: title }) }).last();
  await modal.waitFor({ timeout: 10_000 });
  for (const [label, v] of Object.entries(values)) {
    const row = modal.locator('label.form-row').filter({ has: page.locator('.form-label', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) }).first();
    const input = row.locator('input, select').first();
    const tag = await input.evaluate(e => e.tagName + ':' + (e.type || ''));
    if (tag.startsWith('SELECT')) await input.selectOption(String(v));
    else if (tag.endsWith(':checkbox')) await input.setChecked(Boolean(v));
    else await input.fill(String(v));
  }
  await modal.locator('.modal-footer button', { hasText: button }).click();
  await modal.waitFor({ state: 'detached', timeout: 10_000 });
}
/** Click a path of menu items (submenus opened by hover). */
async function menuPath(page, labels) {
  for (let i = 0; i < labels.length; i++) {
    const exact = new RegExp('^' + labels[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$');
    const item = page.locator('.menu-item').filter({ has: page.locator(':scope > .menu-label', { hasText: exact }), visible: true }).first();
    await item.waitFor({ timeout: 10_000 });
    if (i < labels.length - 1) await item.hover(); else await item.click();
  }
}
/** Press a key with focus inside the panel (a click on its toolbar's empty space, as a user gives it focus). */
async function panelKey(page, id, key) {
  await page.locator(sel(id) + ' .panel-toolbar .tb-spacer, ' + sel(id) + ' .panel-toolbar').first().click({ position: { x: 2, y: 2 } }).catch(() => {});
  await page.keyboard.press(key);
}
const domData = p => (p?.data?.dom && typeof p.data.dom === 'object' ? p.data.dom : null);

// ---- the suite --------------------------------------------------------------------------------------------------------
/**
 * ctx (from run.mjs): { page, context, args, report, result, keys, primary, idOf, atUs, fromUs, toUs, source, store, exp, tick, sessionUs, dir, changes }.
 */
export async function run(ctx) {
  const { page, report, result, primary, idOf, atUs, fromUs, source, store, exp } = ctx;
  const pid = idOf[primary], E = exp[primary], rows = E.tape.rows, tick = E.tickSize ?? ctx.tick;
  const add = (id, status, detail) => { report.checks.push({ ...result(id, primary, status, detail), suite: 'flow' }); console.log('[flow] ' + id + ' ' + status + (status === 'PASS' ? '' : ' ' + JSON.stringify(detail).slice(0, 1500))); };
  const guard = async (ids, fn) => { try { await fn(); } catch (e) { for (const id of [].concat(ids)) if (!report.checks.some(c => c.id === id)) add(id, 'FAIL', { error: String(e.message || e).slice(0, 600) }); report.errors.push('flow ' + [].concat(ids).join('/') + ': ' + (e.stack || e)); } };
  // Harness self-test (--perturb-flow <id,…|all>): those checks' expected values are changed on purpose, so each must FAIL.
  const perturbArg = ctx.args.perturbFlow ? String(ctx.args.perturbFlow) : null;
  if (perturbArg && ctx.label === 'desk') throw Error('--perturb-flow is a harness self-test; never on a desk run');
  const P = new Set(perturbArg === 'all' ? Object.keys(FLOW_CHECKS) : perturbArg ? perturbArg.split(',') : []);
  if (P.size) report.perturbedFlow = [...P].join(', ') + ': expected values changed on purpose (harness self-test; results are not about the desk)';
  const bump = (id, x) => (P.has(id) ? (typeof x === 'number' ? x + 1 : x) : x);
  console.log('[flow] ' + primary + ' · ' + rows.length + ' prints to the target');
  await page.evaluate(() => window.tradedesk.workspace.api.clear());
  await page.keyboard.press('Escape').catch(() => {});

  // ---- expected side: books and samples, signals inputs ----------------------------------------------------------------
  // Trade, history-window and session-value lines (held); the books are rebuilt in one streamed pass with a heat sample and a
  // book-update count at every 250 ms grid time of the last 12 minutes (heat band, spread, liquidity flow).
  const lines = [];
  const recs = await streamRecords(store, { source, key: primary, fromUs, toUs: atUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'OP', 'SP'] }, r => lines.push(r));
  const gridMs = Math.floor(atUs / 250e3) * 250, grid = []; // newest heat grid time ≤ the target (ms)
  for (let g = gridMs - 12 * 60e3; g <= gridMs; g += 250) grid.push(g);
  const BK = await booksAt(store, { source, key: primary, fromUs, untilUs: atUs, tickSize: tick, sampleMs: grid, countMs: grid }), books = BK.books;
  // ---- F10: Time & Sales -----------------------------------------------------------------------------------------------
  const sizes = rows.slice(-5000).map(r => r.size), minSize = Math.max(2, nearestRank(sizes, 80) || 2);
  const tapeId = await addPanel(page, 'tape', { link: 'none', marketId: pid }, true);
  await guard(['FL-TAPE-RAW', 'FL-TAPE-SCROLL', 'FL-TAPE-SPEED'], async () => {
    await drawn(page, tapeId, pid, 'Time & Sales');
    await page.locator(sel(tapeId) + ' button[title="Filters and columns"]').click();
    await dialogSet(page, 'Time & Sales', { 'Group prints into aggressive orders': false, 'Minimum size shown': minSize, 'Speed in the header': 'prints' });
    const p = await drawn(page, tapeId, pid, 'Time & Sales raw', async p => p.rendered?.shown && (await page.locator(sel(tapeId) + ' .tape-status').textContent()) !== null);
    const shown = p.rendered.shown, want = rawTapeRows(rows, { minSize: bump('FL-TAPE-RAW', minSize), count: shown.length });
    add('FL-TAPE-RAW', ...compareRows(shown, want, { minSize, tickSize: tick }));
    // Row detail (F10.01): click the newest row; its detail line names the print's aggressor and passive order ids.
    await guard('FL-TAPE-DETAIL', async () => {
      const w0 = want[0], rec = w0 && [...lines].reverse().find(r => (r[1] === 'T' || r[1] === 'TC') && r[3] !== 'H' && r[3] !== 'I' && (r[4] > 0 ? r[4] : r[11]) === w0.srcT && r[5] === w0.price && r[6] === w0.size);
      const box = await page.locator(sel(tapeId) + ' canvas.tape-canvas').boundingBox();
      await page.mouse.click(box.x + 40, box.y + 18 + 8);
      const d = await waitFor(async () => { const x = (await panelOf(page, tapeId))?.data?.detail; return x && typeof x === 'object' ? x : null; }, { timeoutMs: 10_000, what: 'row detail' });
      const agg = rec ? String(rec[8] || '') : null, pas = rec ? String(rec[9] || '') : null, text = (d.text || []).join(' | ');
      const wantText = rec ? ['aggressor order ' + (P.has('FL-TAPE-DETAIL') ? agg + 'x' : agg || '—'), 'passive order ' + (pas || '—')] : [];
      add('FL-TAPE-DETAIL', rec && d.first === shown[0][6] && wantText.every(x => text.includes(x)) ? 'PASS' : 'FAIL', { shown: { first: d.first, grouping: d.grouping, text: d.text }, expected: { first: shown[0][6], contains: wantText, record: rec ? { src: rec[4], price: rec[5], size: rec[6], side: rec[7] } : null } });
      await page.mouse.click(box.x + 40, box.y + 18 + 8); // deselect
    });
    // Scroll back: ↓ twice (3 rows each, pauses), then End.
    await panelKey(page, tapeId, 'ArrowDown'); await panelKey(page, tapeId, 'ArrowDown');
    await sleep(500);
    const q = await panelOf(page, tapeId), status1 = await page.locator(sel(tapeId) + ' .tape-status').textContent();
    const want2 = rawTapeRows(rows, { minSize, skip: bump('FL-TAPE-SCROLL', 6), count: q.rendered.shown.length });
    const [st2, d2] = compareRows(q.rendered.shown, want2, { minSize, skip: 6, tickSize: tick });
    const paused = /PAUSED/.test(status1 || '') && /scrolled back 6 row/.test(status1 || '');
    await panelKey(page, tapeId, 'End'); await sleep(500);
    const status2 = await page.locator(sel(tapeId) + ' .tape-status').textContent(), back = await panelOf(page, tapeId);
    const caught = !/PAUSED/.test(status2 || '') && back.rendered.shown[0]?.[6] === want[0] ? true : !/PAUSED/.test(status2 || '');
    add('FL-TAPE-SCROLL', st2 === 'PASS' && paused && caught ? 'PASS' : 'FAIL', { ...d2, header: status1, afterEnd: status2, paused, caughtUp: caught });
    // Speed: prints, then contracts (dialog).
    const sp = instantSpeed(rows, 'prints'), sc = instantSpeed(rows, 'contracts'), pp = speedP95(rows, 'prints', ctx.sessionUs), pc = speedP95(rows, 'contracts', ctx.sessionUs);
    const readSpeed = async unit => { const t = await page.locator(sel(tapeId) + ' .tape-status').textContent(); const m = new RegExp('^(\\d+) ' + unit + '/s').exec(t || ''), q = /p95 (\d+)/.exec(t || ''); return { text: t, value: m ? Number(m[1]) : null, p95: q ? Number(q[1]) : /warming up/.test(t || '') ? 'warming' : null }; };
    const p95Of = x => (x.warmingUp ? 'warming' : x.p95);
    const v1 = await readSpeed('prints');
    await page.locator(sel(tapeId) + ' button[title="Filters and columns"]').click();
    await dialogSet(page, 'Time & Sales', { 'Speed in the header': 'contracts' });
    await sleep(500); const v2 = await waitFor(async () => { const v = await readSpeed('contracts'); return v.value != null ? v : null; }, { timeoutMs: 10_000, what: 'contracts/s' }).catch(() => ({ value: null }));
    const ok = v1.value === bump('FL-TAPE-SPEED', sp.value) && v2.value === sc.value && v1.p95 === p95Of(pp) && v2.p95 === p95Of(pc);
    add('FL-TAPE-SPEED', ok ? 'PASS' : 'FAIL', { shown: { prints: v1.value, printsP95: v1.p95, contracts: v2.value, contractsP95: v2.p95, header: [v1.text, v2.text] }, expected: { prints: sp.value, printsP95: p95Of(pp), contracts: sc.value, contractsP95: p95Of(pc), samples: pp.samples, nowUs: sp.now },
      rule: 'placement time in (now − 1 s, now], now = newest placement time; p95 of that value every 250 ms of data time over the trailing 30 min (session, first print)' });
  });

  // ---- F10.02 / F10.03: big-trade bubbles ----------------------------------------------------------------------------
  const chartId = await addPanel(page, 'chart', { link: 'none', marketId: pid, config: { spec: { kind: 'time', seconds: 60 }, stats: { enabled: true, rows: ['volume'] }, profiles: [], panes: [] } });
  await guard(['FL-BUBBLES-MANUAL', 'FL-BUBBLES-AUTO'], async () => {
    await drawn(page, chartId, pid, 'chart');
    const bubbleCheck = async (id, threshold, mode = 'volume') => {
      await page.locator(sel(chartId) + ' button[title="Chart menu"]').click();
      await menuPath(page, ['Big trades', 'Big-trade settings…']);
      await dialogSet(page, 'Big trades', { 'Bubble per': 'raw', 'Size by': mode, 'Execution filter: smallest print counted (0 = off)': 0, 'Execution filter: largest print counted (0 = off)': 0, 'Big-trade minimum (0 = automatic)': threshold, 'Visual filter: hide bubbles above (0 = off)': 0 });
      const p = await drawn(page, chartId, pid, 'chart bubbles', async p => p.data?.bubbles != null && p.data?.stats?.from != null);
      // The first visible bar (statistics grid `from`), aligned at the newest bar with independent 1-minute bars; a bar before
      // the recorded tape (chart history without prints) means every recorded print is in view.
      const bars = timeBars(rows, 60), a = p.data.stats.from, j = bars.length - (p.rendered.bars - a);
      const from = j > 0 ? Math.floor(bars[j].start / 60e6) * 60e6 : -Infinity;
      await waitFor(async () => (await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state()?.config?.bubbles?.mode, chartId)) === mode, { timeoutMs: 10_000, what: 'bubble mode ' + mode });
      const q = await drawn(page, chartId, pid, 'chart bubbles ' + mode, async p => p.data?.bubbles != null);
      const want = rawBubbles(rows, from, { threshold: threshold || 'auto', mode, sessionOf: t => sessionStartUs(t) });
      const shownN = Number(q.data.bubbles), wantN = bump(id, want.count);
      return { ok: shownN === wantN, detail: { mode, shown: shownN, expected: want.count, warmingUp: want.warming, ...(threshold ? {} : { thresholdNewestMinute: [...want.thresholds.values()].at(-1) ?? null }) }, a, j, from, bars: p.rendered.bars };
    };
    const manual = Math.max(10, nearestRank(rows.slice(-20000).map(r => r.size), 99) || 20), res = [];
    for (const mode of ['volume', 'delta', 'split']) res.push(await bubbleCheck('FL-BUBBLES-MANUAL', manual, mode));
    { const r0 = res[0]; add('FL-BUBBLES-MANUAL', res.every(r => r.ok) ? 'PASS' : 'FAIL', { threshold: manual, modes: res.map(r => r.detail), fromUs: Number.isFinite(r0.from) ? r0.from : null, firstVisibleBar: r0.a, barsDrawn: r0.bars, note: r0.j <= 0 ? 'first visible bar at or before the first recorded print: every recorded print counted' : undefined }); }
    { const r = await bubbleCheck('FL-BUBBLES-AUTO', 0, 'volume'); add('FL-BUBBLES-AUTO', r.ok ? 'PASS' : 'FAIL', { ...r.detail, fromUs: Number.isFinite(r.from) ? r.from : null, firstVisibleBar: r.a, barsDrawn: r.bars, rule: 'auto: 99.5th nearest-rank pct of the prints placed in the trailing 30 min of the same session, floor 10, ≥ 100 prints' }); }
  });

  // ---- F11: DOM ---------------------------------------------------------------------------------------------------------
  const domId = await addPanel(page, 'dom', { link: 'none', marketId: pid });
  await guard(['FL-DOM-SPREAD', 'FL-DOM-RECENTER', 'FL-DOM-MBP', 'FL-DOM-MBO', 'FL-DOM-MINORDER', 'FL-DOM-CONTEXT'], async () => {
    let p = await drawn(page, domId, pid, 'DOM', async p => domData(p));
    let d = domData(p);
    const bbo = E.bbo || bboFrom((await readRecords(store, { source, key: primary, fromUs, toUs: atUs, types: ['BB'] })).records, atUs);
    const wb = { bid: bbo.bid == null ? null : toTick(bbo.bid, tick), ask: bbo.ask == null ? null : toTick(bbo.ask, tick) };
    const wTicks = wb.bid == null || wb.ask == null ? null : bump('FL-DOM-SPREAD', wb.ask - wb.bid);
    add('FL-DOM-SPREAD', d.spread?.ticks === wTicks && p.rendered.bid === wb.bid && p.rendered.ask === wb.ask ? 'PASS' : 'FAIL', { shown: { spread: d.spread, bid: p.rendered.bid, ask: p.rendered.ask }, expected: { ticks: wTicks, ...wb, state: wTicks == null ? 'one-sided / none' : wTicks > 0 ? 'normal' : wTicks === 0 ? 'locked' : 'crossed' } });
    // Recentre (F11.06): wheel 5 notches away, then C.
    const before = { top: d.top, follow: d.follow };
    await page.locator(sel(domId) + ' canvas.dom-canvas').hover();
    for (let i = 0; i < 5; i++) { await page.mouse.wheel(0, -120); await sleep(60); }
    p = await drawn(page, domId, pid, 'DOM scrolled', async p => domData(p) && domData(p).follow === false); const scrolled = domData(p);
    await panelKey(page, domId, 'c');
    p = await drawn(page, domId, pid, 'DOM recentred', async p => domData(p)?.follow === true); d = domData(p);
    const last = rows.length ? toTick(rows.at(-1).price, tick) : null, i = d.top - last, R = d.rows, q4 = Math.floor(R / 4);
    const centred = last != null && i >= q4 && i < R - q4;
    add('FL-DOM-RECENTER', scrolled.follow === false && scrolled.top !== before.top && d.follow === true && (P.has('FL-DOM-RECENTER') ? !centred : centred) ? 'PASS' : 'FAIL', { before, scrolled: { top: scrolled.top, follow: scrolled.follow }, after: { top: d.top, ladderRows: R, follow: d.follow }, lastTick: last, rowFromTop: i, middleHalf: [q4, R - q4 - 1] });
    // Context line (F11.05).
    add('FL-DOM-CONTEXT', ...contextCheck(d, { rows, lines, sessionUs: ctx.sessionUs, tick, atUs, bump: x => bump('FL-DOM-CONTEXT', x) }));
    // Book source: B → MBP only, B → MBO only (F11.02).
    const range = books.mbpRange(), mboB = books.mboLevels(0), mboA = books.mboLevels(1);
    const cellsOf = d => Object.fromEntries(Object.entries(d.cells || {}).map(([k, c]) => [k, { bid: c.bid ?? null, ask: c.ask ?? null }]));
    const ladder = (d, fn) => { const out = []; for (let r = 0; r < d.rows; r++) { const k = d.top - r; out.push([k, fn(k)]); } return out; };
    const compareLadder = (d, want, id) => { const got = cellsOf(d), bad = []; for (const [k, w] of want) { const g = got[k] || { bid: null, ask: null }; if ((g.bid ?? null) !== w.bid || (g.ask ?? null) !== w.ask) bad.push({ tick: k, shown: g, expected: w }); }
      if (P.has(id) && want.length) bad.push({ tick: 'perturbed' }); return { status: bad.length ? 'FAIL' : 'PASS', detail: { ladderRows: want.length, top: d.top, mismatches: bad.slice(0, 12), mismatchCount: bad.length } }; };
    await panelKey(page, domId, 'b');
    p = await drawn(page, domId, pid, 'DOM MBP', async p => /MBP \d+×\d+ levels/.test(domData(p)?.coverage || '') && /beyond: not covered/.test(domData(p)?.coverage || '')); d = domData(p);
    const mbpWant = ladder(d, k => {
      const inB = range.lo != null && k >= range.lo, inA = range.hi != null && k <= range.hi, b = books.bids.get(k), a = books.asks.get(k);
      return { bid: !inB ? '·' : b ? sizeText(b) : null, ask: !inA ? '·' : a ? sizeText(a) : null };
    });
    { const c = compareLadder(d, mbpWant, 'FL-DOM-MBP'); add('FL-DOM-MBP', c.status, { ...c.detail, coverage: d.coverage, mbpRange: range }); }
    await panelKey(page, domId, 'b');
    p = await drawn(page, domId, pid, 'DOM MBO', async p => /MBO /.test(domData(p)?.coverage || '') && !/MBP \d/.test(domData(p)?.coverage || '') || /showing MBP/.test(domData(p)?.coverage || '')); d = domData(p);
    if (books.mboState !== 'ready' || /showing MBP/.test(d.coverage)) add('FL-DOM-MBO', /showing MBP/.test(d.coverage) && books.mboState !== 'ready' ? 'SKIP' : 'FAIL', { note: 'market-by-order book not ready at the target', expectedState: books.mboState, coverage: d.coverage });
    else { const c = compareLadder(d, ladder(d, k => ({ bid: mboB.get(k)?.size ? sizeText(mboB.get(k).size) : null, ask: mboA.get(k)?.size ? sizeText(mboA.get(k).size) : null })), 'FL-DOM-MBO'); add('FL-DOM-MBO', c.status, { ...c.detail, coverage: d.coverage }); }
    // Minimum order size 5 (MBO only), from the book dialog.
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Book source and order filter…']);
    await dialogSet(page, 'DOM book source', { 'Book': 'mbo', 'Minimum order size (0 = off; needs MBO)': 5 });
    if (books.mboState !== 'ready') add('FL-DOM-MINORDER', 'SKIP', { note: 'market-by-order book not ready at the target', expectedState: books.mboState });
    else {
      const want = ladder(d, k => { const f = (l, s) => { if (!l) return null; let size = 0, unknown = 0; for (const x of l.sizes) { if (!(x > 0)) unknown++; else if (x >= 5) size += x; } return size ? sizeText(size) + (unknown ? '*' : '') : null; }; return { bid: f(mboB.get(k), 0), ask: f(mboA.get(k), 1) }; });
      let last = null;
      const ok = await waitFor(async () => { await sleep(1200); const q = domData(await drawn(page, domId, pid, 'DOM filtered')); last = q; const c = compareLadder(q, ladder(q, k => want.find(w => w[0] === k)?.[1] ?? { bid: null, ask: null }), 'FL-DOM-MINORDER'); return c.status === 'PASS' ? c : null; }, { timeoutMs: 15_000, what: 'filtered levels read' }).catch(() => null);
      const c = ok || compareLadder(last, ladder(last, k => { const x = books.mboLevels(0).get(k), y = books.mboLevels(1).get(k); const f = l => { if (!l) return null; let s = 0; for (const v of l.sizes) if (v >= 5) s += v; return s ? sizeText(s) : null; }; return { bid: f(x), ask: f(y) }; }), 'FL-DOM-MINORDER');
      add('FL-DOM-MINORDER', c.status, { ...c.detail, filter: last?.filter, minOrder: 5 });
    }
    // Back to Auto without a filter (the panel is removed at the end anyway).
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Book source and order filter…']);
    await dialogSet(page, 'DOM book source', { 'Book': 'auto', 'Minimum order size (0 = off; needs MBO)': 0 });
  });

  // ---- F17.03 DOM disabled-feature reasons on a replay (DEFINITIONS #dom-disabled-reasons) ---------------------------------
  await guard(['FL-DOM-FEATURES'], async () => {
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Columns and layout…']);
    await dialogSet(page, 'DOM columns', { 'Show Sig (marks)': true });
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Catalog: big trades, signals, strips…']);
    await dialogSet(page, 'DOM catalog', { 'Spread Bid/Ask strip': true, 'Signals: Absorption (A)': true, 'Signals: Stop Run (S)': true, 'Signals: other sweeps (W)': true, 'Signals: Icebergs (I)': true });
    const p = await drawn(page, domId, pid, 'DOM features', async p => (domData(p)?.columns || []).includes('signals') && domData(p)?.strips?.spread !== undefined); const d = domData(p);
    // Expected (docs/REFERENCE.md#capabilities, independent of the desk's tables): a replay holds only what was recorded, so
    // every capability the source had becomes "recorded" (usable, stated) — each DOM feature in use is limited, none disabled.
    const used = new Set(['dom', 'tape', 'spread', 'iceberg', 'sweep', 'absorption']); for (const c of d.columns) if (['delta', 'sessImb', 'vswing'].includes(c)) used.add('delta');
    const shown = (d.features || []).map(f => ({ feature: f.feature, state: f.state, recorded: /As recorded/.test(f.reason) }));
    const want = [...used].sort().map(f => ({ feature: f, state: P.has('FL-DOM-FEATURES') && f === 'iceberg' ? 'disabled' : 'limited', recorded: true }));
    const got = shown.filter(x => used.has(x.feature)).sort((a, b) => a.feature.localeCompare(b.feature));
    const header = (d.footer || []).join(' ') + ' ' + JSON.stringify(d.cells || {});
    add('FL-DOM-FEATURES', JSON.stringify(got) === JSON.stringify(want) && !shown.some(x => x.state === 'disabled') && !/⊘|Disabled —/.test(header) ? 'PASS' : 'FAIL', { shown, expected: want });
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Catalog: big trades, signals, strips…']);
    await dialogSet(page, 'DOM catalog', { 'Spread Bid/Ask strip': false });
  });

  // ---- F11.03 columns and F11.04 profiles; E01 Deep Delta strip ----------------------------------------------------------
  await guard(['FL-DOM-PROFILES', 'FL-DEEPDELTA', 'FL-DOM-COLUMNS'], async () => {
    // Profiles: 1 = volume / session, 2 = volume / since reset; reset profile 2 from its header menu.
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Profiles…']);
    await dialogSet(page, 'DOM profiles', { 'Profile 1': true, 'Profile 1 shows': 'volume', 'Profile 1 scope': 'session', 'Profile 2': true, 'Profile 2 shows': 'volume', 'Profile 2 scope': 'reset' });
    let p = await drawn(page, domId, pid, 'DOM profiles', async p => (domData(p)?.columns || []).filter(c => c.startsWith('prof:')).length === 2); let d = domData(p);
    const prof = d.columns.filter(c => c.startsWith('prof:')), [p1, p2] = prof;
    const box = await page.locator(sel(domId) + ' canvas.dom-canvas').boundingBox(), xOf = col => { let x = 0; for (const c of d.columns) { if (c === col) return x + d.widths[c] / 2; x += d.widths[c]; } return null; };
    await page.mouse.click(box.x + xOf(p2), box.y + 24, { button: 'right' });
    await menuPath(page, ['Reset this profile (data clock)']);
    p = await drawn(page, domId, pid, 'DOM profile reset', async p => { const q = domData(p); return q && !Object.values(q.cells || {}).some(c => c[p2]); }); d = domData(p);
    const prof1 = volumeProfile(rows, tick, { fromUs: ctx.sessionUs }), bad = [];
    for (let r = 0; r < d.rows; r++) { const k = d.top - r, c = d.cells[k] || {}, w = prof1.get(k) ? sizeText(bump('FL-DOM-PROFILES', prof1.get(k))) : null, wv = prof1.get(k) ? sizeText(prof1.get(k)) : null;
      if ((c[p1] ?? null) !== w || (c.volume ?? null) !== wv || c[p2] != null) bad.push({ tick: k, shown: { [p1]: c[p1] ?? null, [p2]: c[p2] ?? null, VP: c.volume ?? null }, expected: { session: w, reset: null } }); }
    add('FL-DOM-PROFILES', bad.length ? 'FAIL' : 'PASS', { columns: prof, ladderRows: d.rows, mismatches: bad.slice(0, 12), mismatchCount: bad.length, note: 'profile 2 reset at the data clock (replay paused): no trade since → empty; profile 1 and VP = session volume' });

    // Deep Delta strip (E01): 60 s bars, ranges [1,5), [5,20), [20,∞) and range 4 on with no bounds.
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['VWAP and Deep Delta…']);
    const ranges = [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: true, min: 0, max: 0 }];
    await dialogSet(page, 'DOM VWAP and Deep Delta', { 'Deep Delta strip under the ladder': true, 'Deep Delta: seconds per bar': 60, 'Deep Delta: mode': 'ranges', 'Deep Delta: execution unit': 'volume',
      ...Object.fromEntries(ranges.flatMap((r, k) => [['Deep Delta range ' + (k + 1) + ' on', r.enabled], ['Deep Delta range ' + (k + 1) + ' minimum size (≥, 0 = none)', r.min], ['Deep Delta range ' + (k + 1) + ' maximum size (<, 0 = none)', r.max]])) });
    p = await drawn(page, domId, pid, 'DOM Deep Delta', async p => p.data?.dd && typeof p.data.dd === 'object'); const dd = p.data.dd;
    const bars = deepDeltaBars(rows, 60, ranges), lastBar = bars.at(-1);
    const want = lastBar ? lastBar.ranges.map(x => [bump('FL-DEEPDELTA', x.delta), x.max, x.min, x.unknown]) : [];
    const okDd = lastBar && dd.start === lastBar.start && want.every((w, k) => JSON.stringify(dd.values?.[k]) === JSON.stringify(w));
    add('FL-DEEPDELTA', okDd ? 'PASS' : 'FAIL', { shown: { start: dd.start, values: dd.values }, expected: { start: lastBar?.start ?? null, values: want }, compared: '[delta, shadow high, shadow low, no-side volume] per range of the newest bar' });

    // Columns (F11.03): Bought moved left (header menu), Bid width 90 and Δ hidden (Columns dialog), then save and reload.
    d = domData(await drawn(page, domId, pid, 'DOM'));
    await page.mouse.click(box.x + xOf('buyTraded'), box.y + 24, { button: 'right' });
    await menuPath(page, ['Move left']);
    await page.locator(sel(domId) + ' button[title="Columns and settings"]').click();
    await menuPath(page, ['Columns and layout…']);
    await dialogSet(page, 'DOM columns', { 'Show Δ (exec ct)': false, 'Bid width (px)': 90 });
    p = await drawn(page, domId, pid, 'DOM columns', async p => !(domData(p)?.columns || []).includes('delta')); const set = domData(p);
    const expectCols = (() => { const c = d.columns.filter(x => x !== 'delta'), i = c.indexOf('buyTraded'); if (i > 0) { c.splice(i, 1); c.splice(i - 1, 0, 'buyTraded'); } return c; })();
    const savedState = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state(), domId);
    await page.evaluate(() => window.tradedesk.workspace.save());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__tdAcceptance?.ready?.()), null, { timeout: 60_000 });
    const after = domData(await drawn(page, domId, pid, 'DOM after reload', async p => domData(p)));
    const ratio = w => Math.round(w);
    const sameCols = JSON.stringify(after.columns) === JSON.stringify(set.columns), sameW = set.columns.every(c => ratio(after.widths[c]) === ratio(set.widths[c]));
    const asSet = JSON.stringify(set.columns) === JSON.stringify(P.has('FL-DOM-COLUMNS') ? [...expectCols].reverse() : expectCols) && savedState?.widths?.bid === 90;
    add('FL-DOM-COLUMNS', sameCols && sameW && asSet ? 'PASS' : 'FAIL', { set: { columns: set.columns, widths: set.widths }, expected: { columns: expectCols, bidWidth: 90 }, afterReload: { columns: after.columns, widths: after.widths }, savedWidths: savedState?.widths });
  });

  // ---- F12: heatmap -----------------------------------------------------------------------------------------------------
  const other = ctx.keys.find(k => k !== primary && /:(NQ|ES|YM|RTY)Z/.test(k)) || ctx.keys.find(k => k !== primary);
  const heatId = await addPanel(page, 'chart', { link: 'none', marketId: pid, preset: 'heatmap' }); let heatId2 = null;
  await guard(['FL-HEAT-BAND', 'FL-HEAT-CLOCK', 'FL-HEAT-SPREAD', 'FL-HEAT-SETTINGS'], async () => {
    let p = await drawn(page, heatId, pid, 'heatmap', async p => p.data?.heat && typeof p.data.heat === 'object');
    const col = await hook(page, 'heat', [pid, 'fine', 0]), c = col?.column;
    if (!c) { add('FL-HEAT-BAND', 'FAIL', { note: 'no heat column in the store', count: col?.count }); }
    else {
      const s = BK.samples.get(c.t), bad = [], lv = new Map(c.levels.map(([t, b, a]) => [t, [b, a]]));
      const lo = (s?.bestBid ?? 0) - 10, hi = (s?.bestAsk ?? 0) + 10; let compared = 0;
      for (let k = lo; k <= hi; k++) {
        const [wb, wa] = s.level(k), [gb, ga] = lv.get(k) || [0, 0];
        if (!wb && !wa && !gb && !ga) continue; compared++;
        if (gb !== (k === s.bestBid ? bump('FL-HEAT-BAND', wb) : wb) || ga !== wa) bad.push({ tick: k, shown: [gb, ga], expected: [wb, wa] });
      }
      add('FL-HEAT-BAND', s && c.t === gridMs && !bad.length && compared > 0 && p.data.heat.drawn > 0 ? 'PASS' : 'FAIL', { column: { t: c.t, expectedT: gridMs }, bestBid: { tick: s?.bestBid, size: s?.bids.get(s?.bestBid) }, bestAsk: { tick: s?.bestAsk, size: s?.asks.get(s?.bestAsk) }, levelsCompared: compared, mbpRange: s?.range, mboBeyond: s?.mbo, shownRange: c.m, mismatches: bad.slice(0, 10), drawn: p.data.heat.drawn, legend: p.data.heat.legend });
      // Spread (F12.04): the newest column's spread vs the rebuilt book at its time; spread + book speed panes; regime strip.
      await page.locator(sel(heatId) + ' button[title="Chart menu"]').click(); await menuPath(page, ['Lower panes', 'Bid/ask spread']);
      await page.locator(sel(heatId) + ' button[title="Chart menu"]').click(); await menuPath(page, ['Lower panes', 'Book speed']);
      p = await drawn(page, heatId, pid, 'heatmap panes', async p => (p.config?.panes || []).includes('spread') && (p.config?.panes || []).includes('speed'));
      const wantS = s && s.bestBid != null && s.bestAsk != null ? bump('FL-HEAT-SPREAD', s.bestAsk - s.bestBid) : null;
      const strip = p.data.regimeStrip && typeof p.data.regimeStrip === 'object' ? p.data.regimeStrip : null;
      add('FL-HEAT-SPREAD', c.s === wantS && Number(p.data.spreadBars) > 0 && strip ? 'PASS' : 'FAIL', { shown: { spread: c.s, t: c.t, spreadBars: p.data.spreadBars, regime: strip ? { label: strip.label, cells: strip.cells?.length } : null, bookSpeed: c.e }, expected: { spread: wantS } });
    }
    // Liquidity added − removed (F12.03): the pane from the Heatmap menu; per bar values vs independent steps between the 2 s samples.
    await guard('FL-LIQFLOW', async () => {
      await page.locator(sel(heatId) + ' button[title="Chart menu"]').click(); await menuPath(page, ['Heatmap', 'Liquidity added − removed pane']);
      const q = await drawn(page, heatId, pid, 'liquidity flow pane', async p => p.data?.liqflow && typeof p.data.liqflow === 'object' && p.data.liqflow.bars?.length);
      const lf = q.data.liqflow, spec = (q.config?.spec?.seconds) || 15, eb = timeBars(rows, spec), off = q.rendered.bars - eb.length;
      const cmp = lf.bars.filter(b => b.i - off >= 0).slice(-20);
      if (!cmp.length) { add('FL-LIQFLOW', 'SKIP', { note: 'no flow bar inside the recorded tape', barsShown: lf.bars.length }); return; }
      const fromUs = eb[cmp[0].i - off].start, times = (await hook(page, 'heatTimes', [pid, 'coarse'])) || [];
      // From 40 samples before the first compared bar (stale-book state), the desk's coarse sample times; book updates on the 250 ms grid.
      const k0 = Math.max(0, times.findIndex(t => t * 1000 >= fromUs) - 40), use = times.slice(k0).filter(t => t * 1000 <= atUs);
      if (use.some(t => !BK.samples.has(t))) throw Error('heat sample times off the 250 ms grid or older than 12 min: ' + use.filter(t => !BK.samples.has(t)).slice(0, 3).join(', '));
      const rates = coarseUpdateRates(use, BK.counts);
      const steps = liquidityFlowSteps(use.map(t => [t, BK.samples.get(t)]), rows.filter(r => r.t > use[0] * 1000).map(r => ({ ...r, tick: toTick(r.price, tick) })), { depth: lf.depthTicks || 10, rates });
      const starts = eb.map(b => b.start), byBar = new Map();
      for (const st of steps) { const tUs = st.t1 * 1000; let k = -1; for (let j = starts.length - 1; j >= 0; j--) if (starts[j] <= tUs) { k = j; break; } if (k < 0) continue;
        const b = byBar.get(k) || { added: 0, removed: 0, executed: 0, unknown: 0, gap: false }; if (st.gap) b.gap = true; else { b.added += st.added; b.removed += st.removed; b.executed += st.executed; b.unknown += st.unknown; } byBar.set(k, b); }
      const badF = [];
      for (const b of cmp) { const w = byBar.get(b.i - off) || null, wa = w ? bump('FL-LIQFLOW', w.added) : null;
        if (!w || b.added !== wa || b.removed !== w.removed || b.executed !== w.executed || Boolean(b.gap) !== w.gap) badF.push({ bar: starts[b.i - off], shown: { added: b.added, removed: b.removed, executed: b.executed, gap: b.gap }, expected: w }); }
      add('FL-LIQFLOW', badF.length ? 'FAIL' : 'PASS', { barsCompared: cmp.length, samples: use.length, depthTicks: lf.depthTicks, side: lf.side, newestBar: cmp.at(-1), mismatches: badF.slice(0, 8), mismatchCount: badF.length, staleSteps: steps.filter(x => x.gap).length, note: 'sample times = the desk\'s 2 s heat columns; sizes, book update rates (stale gaps) and prints re-derived from the recording' });
    });
    // Clock (F12.05): a heatmap of a second instrument; both at the target, newest heat column on the last grid time.
    if (other) {
      const id2 = heatId2 = await addPanel(page, 'chart', { link: 'none', marketId: idOf[other], preset: 'heatmap' });
      await drawn(page, id2, idOf[other], 'heatmap 2', async p => p.data?.heat);
      const st = await hook(page, 'stores'), out = [];
      for (const [k, id] of [[primary, pid], [other, idOf[other]]]) { const h = await hook(page, 'heat', [id, 'fine', 0]); out.push({ key: k, clockUs: st.find(s => s.id === id)?.replayAt?.clockUs, heatT: h?.column?.t ?? null }); }
      const want = bump('FL-HEAT-CLOCK', gridMs);
      add('FL-HEAT-CLOCK', out.every(x => x.clockUs === atUs && x.heatT === want) ? 'PASS' : 'FAIL', { shown: out, expected: { clockUs: atUs, heatT: gridMs } });
    } else add('FL-HEAT-CLOCK', 'SKIP', { note: 'one instrument in the replay' });
    // Settings and legend (F12.02).
    await show(page, heatId);
    await page.locator(sel(heatId) + ' button[title="Chart menu"]').click(); await menuPath(page, ['Heatmap', 'Heatmap settings…']);
    await dialogSet(page, 'Heatmap settings', { 'Palette': 'viridis', 'Size filter: smallest shown (0 = off)': 50, 'Filtered sizes': 'hide', 'Depth limit: ticks from the best bid / ask (0 = all recorded)': 20, 'Price resolution: ticks per row': 2, 'Legend (units, saturation, filter)': true });
    p = await drawn(page, heatId, pid, 'heatmap settings', async p => (p.data?.heat?.legend || []).some(l => /size filter/.test(l)));
    const legend = p.data.heat.legend || [], need = ['2 ticks per row summed', 'size filter ≥ ' + bump('FL-HEAT-SETTINGS', 50) + ': others hidden', 'depth: 20 ticks from the best bid / ask'];
    const palette = await page.evaluate(id => window.tradedesk.workspace.panels.get(id)?.state()?.config?.heatmap?.palette, heatId);
    add('FL-HEAT-SETTINGS', need.every(n => legend.some(l => l.includes(n))) && palette === 'viridis' && p.data.heat.drawn >= 0 ? 'PASS' : 'FAIL', { legend, palette, expectedInLegend: need, drawn: p.data.heat.drawn });
  });

  // ---- F13 / E14 / E18: the hub's signals --------------------------------------------------------------------------------
  const mboId = await addPanel(page, 'mbo', { link: 'none', marketId: pid });
  await guard(['FL-SIG-SWEEPS', 'FL-SIG-ABSORPTION', 'FL-SIG-ICEBERG', 'FL-SIG-SEEK', 'FL-TAPE-SPEED-EARLIER', 'FL-SIG-CUMTEXT'], async () => {
    // The MBO panel has no draw record: it renders its signal list once a second; wait for its inspection data.
    const mboData = async () => { await show(page, mboId); return waitFor(async () => { const p = await panelOf(page, mboId); return p?.visible && p.data?.signals !== undefined && p.data?.cumulative !== undefined ? p : null; }, { timeoutMs: 60_000, what: 'MBO panel signal list' }); };
    const mp = await mboData();
    const sigs = await hook(page, 'signals', pid), sweeps = sigs.filter(s => s.kind === 'sweep');
    const oldest = sigs.length ? minOf(sigs, s => s.time) : Infinity, full = sigs.length < 4000;
    const derived = signalsFrom(lines, { tickSize: tick, sessionStartOf: t => sessionStartUs(t), untilUs: atUs });
    const want = derived.sweeps.filter(s => full || s.time >= oldest);
    const keyOf = s => [s.time, s.side, s.from, s.to, s.levels, s.size, s.prints, Boolean(s.stopRun)].join('|');
    const shownKeys = sweeps.map(s => keyOf({ time: s.time, side: s.side, from: s.detail?.from, to: s.detail?.to, levels: s.detail?.levels, size: s.size, prints: s.detail?.prints, stopRun: s.detail?.stopRun }));
    const wantKeys = want.map(keyOf); if (P.has('FL-SIG-SWEEPS')) wantKeys.push('perturbed');
    const missing = multisetMinus(wantKeys, shownKeys), extra = multisetMinus(shownKeys, wantKeys);
    add('FL-SIG-SWEEPS', !missing.length && !extra.length && want.length > 0 ? 'PASS' : want.length || shownKeys.length ? 'FAIL' : 'SKIP', { shown: sweeps.length, expected: want.length, stopRuns: { shown: sweeps.filter(s => s.detail?.stopRun).length, expected: want.filter(s => s.stopRun).length },
      missing: missing.slice(0, 8), extra: extra.slice(0, 8), missingCount: missing.length, extraCount: extra.length, keyFields: 'time|side|from|to|levels|size|prints|stopRun', signalsHeld: sigs.length });
    // Absorption (E17): the hub's absorption signals = the flows re-derived from the prints.
    { const shownA = sigs.filter(s => s.kind === 'absorption'), wantA = derived.absorptions.filter(s => full || s.time >= oldest);
      const kA = s => [s.time, s.tick, s.side, s.size, s.prints, s.threshold, Boolean(s.broken)].join('|');
      const sk = shownA.map(s => kA({ time: s.time, tick: s.tick, side: s.side, size: s.size, prints: s.detail?.prints, threshold: s.detail?.threshold, broken: s.detail?.broken })), wk = wantA.map(kA);
      if (P.has('FL-SIG-ABSORPTION')) wk.push('perturbed');
      const miss = multisetMinus(wk, sk), ext = multisetMinus(sk, wk);
      add('FL-SIG-ABSORPTION', wk.length || sk.length ? (!miss.length && !ext.length ? 'PASS' : 'FAIL') : 'SKIP', { shown: shownA.length, expected: wantA.length, broken: { shown: shownA.filter(s => s.detail?.broken).length, expected: wantA.filter(s => s.broken).length },
        missing: miss.slice(0, 8), extra: ext.slice(0, 8), missingCount: miss.length, extraCount: ext.length, keyFields: 'time|tick|side (absorbing)|size|prints|threshold|broken', note: wk.length || sk.length ? undefined : 'no absorption at the target' }); }
    // Icebergs filled beyond the displayed peak (native evidence).
    const ice = sigs.filter(s => s.kind === 'iceberg' && s.detail?.overfill && s.detail?.basis === 'native' && s.withdrawn == null);
    const ev = ice.length ? await icebergEvidence(store, { source, key: primary, fromUs, untilUs: atUs }, ice.map(x => x.detail.order)) : new Map(), listed = Array.isArray(mp.data?.signals) ? mp.data.signals : [];
    const bad = [];
    for (const s of ice) { const e = ev.get(String(s.detail.order)); const sz = P.has('FL-SIG-ICEBERG') ? (e?.filled ?? 0) + 1 : e?.filled;
      if (!e || !e.overfill || s.size !== sz || s.detail.shown !== e.peak) bad.push({ id: s.id, order: s.detail.order, shown: { size: s.size, peak: s.detail.shown }, expected: e ? { filled: e.filled, peak: e.peak, overfill: e.overfill } : null }); }
    const noModel = listed.filter(l => !(l.model && l.version != null && l.basis)).map(l => l.id);
    add('FL-SIG-ICEBERG', ice.length ? (!bad.length && !noModel.length ? 'PASS' : 'FAIL') : 'SKIP', { icebergs: sigs.filter(s => s.kind === 'iceberg').length, nativeOverfill: ice.length, verified: ice.length - bad.length, mismatches: bad.slice(0, 8), mismatchCount: bad.length,
      panelListed: listed.length, listedWithoutModel: noModel, models: [...new Set(listed.map(x => x.model + ' v' + x.version))], note: ice.length ? undefined : 'no native over-filled iceberg in the store at the target (needs MBO and passive order ids)' });

    // Seek back 10 min (the Replay panel's own protocol request) and forward again.
    const backUs = atUs - 600e6, before = sigs, rep = (await hook(page, 'status'))?.replays?.find(r => r.ids?.includes(pid));
    // Expected MBO panel totals at C: the signals held at the target, each size as known by C (hist), signed by side, booked in C's session.
    const cumAt = (list, C) => { let ice = 0, stop = 0; const seg = sessionStartUs(C);
      for (const s of list) { const isIce = s.kind === 'iceberg', isStop = s.kind === 'sweep' && s.detail?.stopRun; if (!isIce && !isStop) continue;
        let counted = 0; for (const [t, size] of (s.hist?.length ? s.hist : [[s.at ?? s.time, s.size]])) { if (t > C) break; const dlt = size - counted; counted = size; if (sessionStartUs(t) !== seg) continue; if (isIce) ice += (s.side > 0 ? 1 : -1) * dlt; else stop += (s.side > 0 ? 1 : -1) * dlt; } }
      return { iceberg: ice, stop }; };
    const cumWant = cumAt(before, backUs), cumTarget = cumAt(before, atUs);
    await request(page, 'replay', { id: rep.ids[0], action: 'seek', value: backUs });
    await waitFor(async () => (await hook(page, 'stores')).find(s => s.id === pid)?.replayAt?.clockUs === backUs, { timeoutMs: 600_000, what: 'seek back' });
    await sleep(2500);
    const mp2 = await mboData(), cumText2 = await page.locator(sel(mboId) + ' .sig-cum').textContent().catch(() => null);
    // F10.05 at an earlier clock: the tape header after the seek back = speed / p95 / burst re-derived at that clock.
    await guard('FL-TAPE-SPEED-EARLIER', async () => {
      await drawn(page, tapeId, pid, 'Time & Sales after the seek back');
      const txt = await waitFor(async () => { const t = await page.locator(sel(tapeId) + ' .tape-status').textContent(); return /^\d+ (contracts|prints)\/s/.test(t || '') ? t : null; }, { timeoutMs: 10_000, what: 'tape header' });
      const unit = /contracts\/s/.test(txt) ? 'contracts' : 'prints', { records: rb } = await readRecords(store, { source, key: primary, fromUs, toUs: backUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR'] }), rowsB = tapeFrom(rb, backUs, { source }).rows;
      const v = instantSpeed(rowsB, unit)?.value ?? null, q = speedP95(rowsB, unit, sessionStartUs(backUs)), p95 = q?.warmingUp ? null : q?.p95;
      const m = new RegExp('^(\\d+) ' + unit + '/s').exec(txt), pm = /p95 (\d+)/.exec(txt), burst = /BURST ≥ p95/.test(txt);
      const ok = m && Number(m[1]) === bump('FL-TAPE-SPEED-EARLIER', v) && (q?.warmingUp ? /warming up/.test(txt) : pm && Number(pm[1]) === p95) && burst === burstOf(v, p95);
      add('FL-TAPE-SPEED-EARLIER', ok ? 'PASS' : 'FAIL', { clockUs: backUs, header: txt, expected: { unit, value: v, p95: q?.warmingUp ? 'warming up' : p95, burst: burstOf(v, p95), prints: rowsB.length } });
    });
    const sigs2 = await hook(page, 'signals', pid), future = sigs2.filter(s => s.time > backUs || (s.at ?? s.time) > backUs);
    const knownThen = before.filter(s => (s.at ?? s.time) <= backUs).map(s => s.id), heldThen = sigs2.map(s => s.id);
    const lostOrNew = { missing: multisetMinus(knownThen, heldThen), extra: multisetMinus(heldThen, knownThen) };
    const cum2 = mp2.data?.cumulative ?? null;
    const cumOk = cum2 && cum2.stop === bump('FL-SIG-SEEK', cumWant.stop) && (cum2.iceberg === null ? books.mboState !== 'ready' : cum2.iceberg === cumWant.iceberg);
    await request(page, 'replay', { id: rep.ids[0], action: 'seek', value: atUs });
    await waitFor(async () => (await hook(page, 'stores')).find(s => s.id === pid)?.replayAt?.clockUs === atUs, { timeoutMs: 600_000, what: 'seek forward to the target' });
    await sleep(2500);
    const mp3 = await mboData(), sigs3 = await hook(page, 'signals', pid), cum3 = mp3.data?.cumulative ?? null, cumText3 = await page.locator(sel(mboId) + ' .sig-cum').textContent().catch(() => null);
    // F13.02 as read: the panel's cumulative line (text) at the seek-back clock and back at the target.
    { const fmt = v => v == null ? '—' : (v >= 0 ? '+' : '') + sizeText(v), mboOk = books.mboState === 'ready';
      const line = c => 'iceberg ' + (mboOk ? fmt(c.iceberg) : '—') + ' (', stop = c => 'stop runs ' + fmt(c.stop) + ' (';
      const w2 = { iceberg: cumWant.iceberg, stop: bump('FL-SIG-CUMTEXT', cumWant.stop) }, w3 = cumTarget;
      const ok = (cumText2 || '').includes(line(w2)) && (cumText2 || '').includes(stop(w2)) && (cumText3 || '').includes(line(w3)) && (cumText3 || '').includes(stop(w3));
      add('FL-SIG-CUMTEXT', ok ? 'PASS' : 'FAIL', { afterSeekBack: { text: cumText2, expected: [line(w2), stop(w2)] }, atTarget: { text: cumText3, expected: [line(w3), stop(w3)] } }); }
    const restored = sigs3.length === before.length && cum3?.stop === cumTarget.stop && (cum3?.iceberg === null || cum3?.iceberg === cumTarget.iceberg);
    add('FL-SIG-SEEK', !future.length && !lostOrNew.missing.length && !lostOrNew.extra.length && cumOk && restored ? 'PASS' : 'FAIL', { soughtBackTo: backUs, signalsAtTarget: before.length, signalsAfterSeekBack: sigs2.length, laterThanClock: future.slice(0, 5).map(s => ({ id: s.id, time: s.time, at: s.at })),
      knownByThenMissing: lostOrNew.missing.slice(0, 8), notKnownByThen: lostOrNew.extra.slice(0, 8), cumulative: { afterSeekBack: cum2, expected: cumWant, afterReturn: cum3, expectedAtTarget: cumTarget }, signalsAfterReturn: sigs3.length });
  });
  // ---- acceptance/flow2: the remaining steps (./flow2.mjs), on the same panels and expected inputs ----------------------
  const derived2 = signalsFrom(lines, { tickSize: tick, sessionStartOf: t => sessionStartUs(t), untilUs: atUs });
  await run2(ctx, { page, add, guard, bump, P, show, drawn, dialogSet, menuPath, panelKey, addPanel, panelOf, domData, sel, hook, request, waitFor, sleep,
    pid, primary, atUs, fromUs, store, source, tick, rows, lines, BK, books, derived: derived2, gridMs, idOf, other, id2: other ? heatId2 : null,
    tapeId, chartId, domId, heatId, mboId });
  report.flow = { primary, minSize, lines: recs.records, bookSamples: BK.samples.size, mboState: books.mboState, gridMs, other };
}

/** Rows drawn [src, place, tick, size, side, prints, first] vs expected rows: same multiset of (source time, tick, size, side) except at the oldest placement time shown (a time tie cut by the row count). */
function compareRows(shown, want, { tickSize, ...extra }) {
  const oldest = shown.length ? minOf(shown, r => r[1]) : null;
  const a = shown.filter(r => r[1] !== oldest).map(r => [r[0], r[2], r[3], r[4]].join('|')), b = want.filter(r => r.t !== oldest).map(r => [r.srcT, toTick(r.price, tickSize), r.size, r.side].join('|'));
  const missing = multisetMinus(b, a), extraRows = multisetMinus(a, b), raw = shown.every(r => r[5] === 1), sizeOk = shown.every(r => r[3] >= (extra.minSize || 0));
  const ok = !missing.length && !extraRows.length && raw && sizeOk && shown.length === want.length && shown.length > 0;
  const w0 = want[0];
  return [ok ? 'PASS' : 'FAIL', { rowsShown: shown.length, rowsExpected: want.length, newestShown: shown[0] ?? null, newestExpected: w0 ? [w0.srcT, w0.t, toTick(w0.price, tickSize), w0.size, w0.side] : null, missing: missing.slice(0, 6), extra: extraRows.slice(0, 6), allRaw: raw, ...extra,
    compared: 'source time|tick|size|side of every row drawn (rows at the oldest placement time drawn excluded: a time tie cut by the row count)' }];
}
function multisetMinus(a, b) { const m = new Map(); for (const x of b) m.set(x, (m.get(x) || 0) + 1); const out = []; for (const x of a) { const n = m.get(x) || 0; if (n) m.set(x, n - 1); else out.push(x); } return out; }

/** F11.05 expected context: provider open (OP of the current session) else first trade; prior close: settlement dated before the trading date, else the previous session's last trade on the tape. */
function contextCheck(d, { rows, lines, sessionUs, tick, atUs, bump }) {
  const cx = d.context || {}, tot = sessionTotals(rows, sessionUs, tick);
  let op = null, sp = null;
  for (const r of lines) { if (r[0] > atUs) break; if (r[1] === 'OP' && r[3] != null && r[4] >= sessionUs) op = toTick(r[3], tick); if (r[1] === 'SP' && r[3] != null) sp = { tick: toTick(r[3], tick), date: String(r[5] ?? '') }; }
  const trading = (() => { const x = new Date(sessionUs / 1000 + 86400e3 - 6 * 3600e3); return x.toISOString().slice(0, 10); })();
  const spDate = sp && /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(sp.date);
  let prior = spDate && (spDate[1] + '-' + spDate[2] + '-' + spDate[3]) < trading ? sp.tick : null, priorFrom = prior != null ? 'settlement' : null;
  if (prior == null) { const prev = rows.filter(r => r.t < sessionUs).at(-1); if (prev && sessionStartUs(prev.t) === sessionStartUs(sessionUs - 1)) { prior = toTick(prev.price, tick); priorFrom = 'tape'; } }
  const open = op ?? (tot.open == null ? null : toTick(tot.open, tick));
  const want = { open: bump(open), prior, priorFrom, volume: tot.volume, trades: tot.trades, last: tot.last == null ? null : toTick(tot.last, tick) };
  const text = cx.text || '', volText = 'vol ' + sizeText(tot.volume) + (tot.unknown ? ' (?' + sizeText(tot.unknown) + ')' : '') + ' · ' + sizeText(tot.trades) + ' trades';
  const ok = (cx.open?.tick ?? null) === want.open && (cx.prior?.tick ?? null) === want.prior && text.includes(volText) && /price limits: not supplied/.test(text);
  return [ok ? 'PASS' : 'FAIL', { shown: { open: cx.open, prior: cx.prior, priorNote: cx.priorNote, text }, expected: { ...want, volumeText: volText, tradingDate: trading } }];
}

// ---- --print-expected: the values the manual steps and these checks are judged against, without a browser ---------------
export async function printExpected({ store, day = '2026-10-12', source = 'rithmic', at = null, key = 'CME:ESZ6', tickSize = null }) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(at || day + ' 11:58:00');
  const atUs = zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) }), fromUs = Date.parse(day + 'T00:00:00Z') * 1000;
  const tick = tickSize || ({ ES: 0.25, MES: 0.25, NQ: 0.25, MNQ: 0.25, YM: 1, RTY: 0.1, CL: 0.01, GC: 0.1, '6E': 0.00005, ZN: 1 / 64, ZB: 1 / 32, '6J': 0.0000005 })[key.split(':')[1].replace(/[FGHJKMNQUVXZ]\d+$/, '')] || 0.25;
  const { records } = await readRecords(store, { source, key, fromUs, toUs: atUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'] });
  const rows = tapeFrom(records, atUs, { source }).rows, sUs = sessionStartUs(atUs), lines = [];
  await streamRecords(store, { source, key, fromUs, toUs: atUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF', 'D'] }, r => { if (r[1] !== 'D' || r[3] !== 'I') lines.push(r); });
  const gridMs = Math.floor(atUs / 250e3) * 250, { books, samples } = await booksAt(store, { source, key, fromUs, untilUs: atUs, tickSize: tick, sampleMs: [gridMs] });
  const s = samples.get(gridMs), bbo = bboFrom(records, atUs), tot = sessionTotals(rows, sUs, tick), va = valueArea(volumeProfile(rows, tick, { fromUs: sUs }), 70);
  const sig = signalsFrom(lines, { tickSize: tick, sessionStartOf: t => sessionStartUs(t), untilUs: atUs }), sweeps = sig.sweeps;
  const bars = deepDeltaBars(rows, 60, [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: true, min: 0, max: 0 }]);
  const newestMinute = rows.length ? Math.floor(rows.at(-1).t / 60e6) * 60e6 : null, auto = rows.length ? rawBubbles(rows, newestMinute, { threshold: 'auto', sessionOf: t => sessionStartUs(t) }) : null;
  const pp = speedP95(rows, 'prints', sUs), pc = speedP95(rows, 'contracts', sUs);
  const out = {
    note: 'Expected values re-derived from the recording files (scripts/acceptance/lib); compare with the desk on the manual steps of docs/ACCEPTANCE.md.', key, at: new Date(atUs / 1000).toISOString(), atUs, tickSize: tick,
    tape: { prints: rows.length, last: rows.at(-1) ?? null, speed: { prints: instantSpeed(rows, 'prints')?.value, printsP95: pp?.warmingUp ? 'warming up' : pp?.p95, contracts: instantSpeed(rows, 'contracts')?.value, contractsP95: pc?.warmingUp ? 'warming up' : pc?.p95 } },
    bubbleAutoThreshold: auto ? { minuteUs: newestMinute, minute: new Date(newestMinute / 1000).toISOString(), threshold: auto.thresholds.get(newestMinute) ?? 'warming up', bubblesInMinute: auto.count, rule: 'one bubble per print, volume, 99.5th nearest-rank pct of the trailing 30 min, same session, floor 10, ≥ 100 prints' } : null,
    session: { start: new Date(sUs / 1000).toISOString(), volume: tot.volume, buy: tot.buy, sell: tot.sell, unknown: tot.unknown, trades: tot.trades, open: tot.open, high: tot.high, low: tot.low, vwap: tot.vwap, profile: { pocTick: va.poc, vahTick: va.vah, valTick: va.val, poc: va.poc * tick, vah: va.vah * tick, val: va.val * tick, total: va.total, pocTies: va.tied } },
    bbo: { bid: bbo.bid, ask: bbo.ask, spreadTicks: bbo.bid != null && bbo.ask != null ? toTick(bbo.ask, tick) - toTick(bbo.bid, tick) : null },
    book: { mboState: books.mboState, mbpRange: books.mbpRange(), bestBid: { tick: s?.bestBid, size: s?.bids.get(s?.bestBid) }, bestAsk: { tick: s?.bestAsk, size: s?.asks.get(s?.bestAsk) }, heatColumnMs: gridMs },
    signals: { sweeps: sweeps.length, stopRuns: sweeps.filter(x => x.stopRun).length, lastSweep: sweeps.at(-1) ?? null, absorptions: sig.absorptions.length, lastAbsorption: sig.absorptions.at(-1) ?? null },
    deepDelta60s: bars.at(-1) ?? null,
  };
  console.log(JSON.stringify(out, null, 2));
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const { args } = await import('../lib/browser.mjs');
  const a = args(), repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  if (!a.printExpected) { console.error('usage: flow.mjs --print-expected [--store <live-store>] [--day YYYY-MM-DD] [--source rithmic] [--at "YYYY-MM-DD HH:MM[:SS]"] [--key EX:SYM] [--tick-size n]'); process.exit(2); }
  await printExpected({ store: resolve(a.store || join(repo, 'runtime', 'live-store')), day: a.day, source: a.source, at: a.at, key: a.key, tickSize: a.tickSize ? Number(a.tickSize) : null });
}
