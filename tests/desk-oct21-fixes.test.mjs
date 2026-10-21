// October 21 acceptance fix batch (STATUS "Acceptance — fix batch and step 4 on the desk", list "Next fix batch"; rules in
// docs/CHART.md). Runs the actual chart / panel code on the minimal in-process DOM (tests/helpers/fake-dom.mjs). Every
// expected value is worked by hand in the comments (dates and zone offsets: CDT = UTC−5 in October 2026; CME sessions open
// 17:00 CT = 22:00Z the evening before their trading date), never taken from the functions under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const { doc, win } = installFakeDom();
doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {}; // the menu's click-away listener (ui.menu)
const { Chart } = await import('../src/desk/chart/chart.ts');
const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
const { MarketStore } = await import('../src/desk/store.ts');

const us = iso => Date.parse(iso) * 1000;
const iso = u => new Date(u / 1000).toISOString();
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const P = price => price / 0.25; // price → ticks
const settle = () => new Promise(r => setTimeout(r, 0));
const tapeOf = trades => { const t = new Tape(4); for (const [w, price, size, side] of trades) t.push(us(w), P(price), size, side, 0); return t; };
/** A provider daily row (Rithmic shape): side flags set with zero aggressor volumes unless given. */
const daily = (date, o, h, l, c, v, buy = 0, sell = 0) => ['BAR', 1, 'CME:ESZ6', 'daily', us(prevDay(date) + 'T22:00:00Z'), us(date + 'T21:00:00Z'), o, h, l, c, v, 1000, buy, sell, 0, 0, date.replace(/-/g, ''), null];
function prevDay(date) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() === 1 ? 3 : 1)); return d.toISOString().slice(0, 10); } // the session opens the evening before (Friday for a Monday)

// Monday 2026-10-12 (session opened Sunday 10-11 17:00 CDT = 22:00Z). Tape: 7873.00 ×3 buy (09:00 CDT), 7887.00 ×2 buy,
// 7849.50 ×5 sell, 7852.50 ×4 sell → O 7873.00 H 7887.00 L 7849.50 C 7852.50, V 14, buy 5, sell 9, Δ −4.
const MONDAY = [['2026-10-12T14:00:00Z', 7873.00, 3, 1], ['2026-10-12T14:30:00Z', 7887.00, 2, 1], ['2026-10-12T15:00:00Z', 7849.50, 5, -1], ['2026-10-12T16:00:00Z', 7852.50, 4, -1]];
// Daily history (trading dates): Thu 10-08 and Fri 10-09 (10-09: O 7820.50 H 7870.50 L 7817.00 C 7866.00, 1.08 M — the desk's values).
const DAILY = [daily('2026-10-08', 7800.00, 7830.00, 7790.00, 7821.00, 950000), daily('2026-10-09', 7820.50, 7870.50, 7817.00, 7866.00, 1080000)];

function chartOf(tape, extra, host) {
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: P(7900), tickPx: 2 }, ...extra }, { onConfig() {}, ...host });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape, ready: true, version: 1 });
  c.setStore(store); c.frame();
  return { c, store };
}

test('fix 1: changing the bar type requests the new type\'s history once; the day bars and the previous close are back', async () => {
  const calls = [];
  const { c } = chartOf(tapeOf(MONDAY), { spec: { kind: 'time', seconds: 1800 }, historyDays: 3, periodDays: 10 },
    { requestHistory: async (s, days, seconds, end) => { calls.push([days, seconds, end]); return seconds === 86400 ? DAILY : []; } });
  try {
    await settle();
    // History ends at the session's open, 10-11 22:00Z = 1791756000 s (epoch seconds checked with Python datetime).
    assert.deepEqual(calls, [[3, 1800, 1791756000]]);
    c.setConfig({ spec: { kind: 'period', unit: 'day', count: 1 } }); // 30 m → 1D
    await settle(); c.frame(); c.frame();
    // One request for the daily rows over the period window (10 days); no repeat on later frames.
    assert.deepEqual(calls, [[3, 1800, 1791756000], [10, 86400, 1791756000]]);
    // Day bars start at 00:00 CDT of their trading date (05:00Z): 10-08 and 10-09 from history, 10-12 from the tape.
    assert.deepEqual(c.bars.map(b => [iso(b.start), b.history]), [['2026-10-08T05:00:00.000Z', true], ['2026-10-09T05:00:00.000Z', true], ['2026-10-12T05:00:00.000Z', false]]);
    // Previous close = 10-09's close 7866.00; last 7852.50 − 7866.00 = −13.50; −13.50 / 7866.00 = −0.1716 % → −0.17 %.
    c.clock = () => us('2026-10-12T16:30:00Z');
    assert.ok(c.markerSpans(2).some(([, t]) => t === 'vs prev close 7866.00 (10-09): −13.50 (−0.17%)'), JSON.stringify(c.markerSpans(2)));
    // 1D → 1W → 1Mo: each asks once more (same window, other type), none twice.
    c.setConfig({ spec: { kind: 'period', unit: 'week', count: 1 } }); await settle(); c.frame();
    c.setConfig({ spec: { kind: 'period', unit: 'month', count: 1 } }); await settle(); c.frame(); c.frame();
    assert.deepEqual(calls.map(x => x[1]), [1800, 86400, 86400, 86400]);
    // Month: October = 10-08 + 10-09 (history) + 10-12 (tape), one mixed bar starting 10-01 05:00Z.
    assert.deepEqual(c.bars.map(b => [iso(b.start), b.mixed, b.volume]), [['2026-10-01T05:00:00.000Z', true, 950000 + 1080000 + 14]]);
    // A bar type and a history window changed together: one request.
    c.setConfig({ spec: { kind: 'time', seconds: 1800 }, historyDays: 5 }); await settle();
    assert.deepEqual(calls.at(-1).slice(0, 2), [5, 1800]); assert.equal(calls.length, 5);
    // A store reset of the same session (a snapshot after corrections): same window, no new request.
    c.store.resets++; c.store.version++; c.frame(); await settle();
    assert.equal(calls.length, 5);
  } finally { c.dispose(); }
});

test('fix 2: a history reload while following ends at the newest bar; a view that does not follow keeps its right-edge time', async () => {
  // The provider returns the daily rows that start inside [end − days × 86400, end): end = 10-11 22:00Z.
  // Sessions open 22:00Z the evening before the trading date (Friday evening for Monday).
  const dates = ['2026-09-28', '2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];
  const rows = dates.map((d, k) => daily(d, 7800 + k, 7810 + k, 7790 + k, 7805 + k, 1000 + k));
  const calls = [];
  const { c } = chartOf(tapeOf(MONDAY), { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 10 },
    { requestHistory: async (s, days, seconds, end) => { calls.push(days); return rows.filter(r => r[4] >= (end - days * 86400) * 1e6); } });
  try {
    await settle(); c.frame();
    // 10 days back: from 10-01 22:00Z → rows 10-02 (opened 10-01 22:00Z), 10-05 … 10-09 = 6, plus the tape's 10-12 = 7 bars.
    assert.equal(c.bars.length, 7); assert.equal(c.view.follow, true);
    const margin = () => Math.max(0.6, c.config.rightMargin / c.view.spacing); // docs/CHART.md#navigation: newest bar + right margin
    assert.ok(Math.abs(c.view.rightIndex - (6 + margin())) < 1e-9);
    c.setConfig({ periodDays: 3 }); await settle(); c.frame();
    // 3 days back: from 10-08 22:00Z → only 10-09 (opened 10-08 22:00Z) → 2 bars; the newest (index 1) at the right margin.
    // (Before the fix: 7 + margin with 2 bars — a blank chart.)
    assert.deepEqual(calls, [10, 3]); assert.equal(c.bars.length, 2);
    assert.ok(Math.abs(c.view.rightIndex - (1 + margin())) < 1e-9, 'rightIndex ' + c.view.rightIndex);
    // The desk's exact path: "Intraday history" days changed on a 1D chart — not part of a day bar's request: nothing is
    // dropped or requested again and the view stays at the newest bar.
    c.setConfig({ historyDays: 10 }); c.setConfig({ historyDays: 3 }); await settle(); c.frame();
    assert.deepEqual(calls, [10, 3]); assert.equal(c.bars.length, 2);
    assert.ok(Math.abs(c.view.rightIndex - (1 + margin())) < 1e-9, 'rightIndex ' + c.view.rightIndex);
    // Not following, 10-09 at the right edge (index 0, a quarter bar past its start): 3 → 10 days keeps 10-09 there
    // (now index 5: 10-02, 10-05, 10-06, 10-07, 10-08 before it) → 5.25. (Before: 0.25 + 6 = 6.25, the newest bar.)
    c.view.follow = false; c.view.rightIndex = 0.25;
    c.setConfig({ periodDays: 10 }); await settle(); c.frame();
    assert.equal(c.bars.length, 7); assert.equal(c.view.rightIndex, 5.25); assert.equal(iso(c.bars[5].start), '2026-10-09T05:00:00.000Z');
    assert.equal(c.view.follow, false);
  } finally { c.dispose(); }
});

test('fix 3: daily history without reported sides reads ΔV "—" (not +0); the mixed month names its tape part\'s delta', async () => {
  const { dailySidesMissing, periodHistoryBars } = await import('../src/desk/bars.ts');
  // Zero buy and sell on 950,000 contracts: not reported. Real sides (600 / 350) stay. A minute row keeps its zeros.
  assert.deepEqual([dailySidesMissing(DAILY[0]), dailySidesMissing(daily('2026-10-08', 1, 1, 1, 1, 950, 600, 350)), dailySidesMissing(['BAR', 1, 'k', 'minute', 0, 0, 1, 1, 1, 1, 10, 1, 0, 0])], [true, false, false]);
  const hist = periodHistoryBars(DAILY, 0.25, 'day', 1, 'CME');
  assert.deepEqual(hist.map(b => b.noAggressor), [true, true]);
  const { c } = chartOf(tapeOf(MONDAY), { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 10 }, { requestHistory: async () => DAILY });
  try {
    await settle(); c.frame();
    const readoutAt = i => { c.hover = { x: c.x(i), y: 20 }; c.updateReadout(); return c.readout.innerHTML; };
    // 10-09 (daily history): "ΔV —", never "+0".
    assert.match(readoutAt(1), /ΔV <b class="chart-delta-unknown" title="unknown: no aggressor sides">—<\/b>/);
    assert.doesNotMatch(readoutAt(1), /\+0</);
    // 10-12 (tape): buy 5 − sell 9 = −4, shown as a delta.
    assert.match(readoutAt(2), /ΔV <b style="color:[^"]+">-4<\/b>/);
    // Inspection of the history bar: sides unknown.
    const h = c.inspect(1); assert.deepEqual([h.buy, h.sell, h.delta, h.source], [null, null, null, 'daily history']);
    // Month: October joins 10-08, 10-09 (no sides) and the tape: "—" with the tape part in the hover text and the inspection.
    c.setConfig({ spec: { kind: 'period', unit: 'month', count: 1 } }); await settle(); c.frame();
    assert.equal(c.bars.length, 1); assert.equal(c.bars[0].mixed, true);
    assert.match(readoutAt(0), /ΔV <b class="chart-delta-unknown" title="unknown: the history part has no aggressor sides; tape part Δ -4 of 14">—<\/b>/);
    const m = c.inspect(0);
    assert.deepEqual([m.delta, m.tapePart], [null, { volume: 14, buy: 5, sell: 9, delta: -4 }]);
    const { inspectionHtml } = await import('../src/desk/chart/inspect.ts');
    assert.match(inspectionHtml(m, String), /Δ —<br>tape part: Vol 14 · buy 5 · sell 9 · Δ -4<br>/);
  } finally { c.dispose(); }
});

// ---- Inspector (fixes 4–6) --------------------------------------------------------------------------------------------
const { DeskContext } = await import('../src/desk/context.ts');
const { createChartPanel } = await import('../src/desk/panels/chart-panel.ts');
const { createInspectorPanel } = await import('../src/desk/panels/inspector-panel.ts');

/** A real chart panel on the minimal DOM; ctx.openPanel creates the Inspector panel the menu asks for. */
function deskOf(link, tape) {
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape, ready: true, version: 1 });
  const stores = { status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {}, watch: () => ({ store, release() {} }) };
  const ctx = new DeskContext({ request: async () => ({ rows: [] }), onState: () => () => {} }, stores);
  const opened = [];
  ctx.openPanel = (kind, state) => { const p = createInspectorPanel(ctx, state, doc, () => {}); doc.body.append(p.element); opened.push({ kind, state, p }); };
  const panel = createChartPanel(ctx, { marketId: 'sim|CME:ESZ6', link, config: { historyDays: 0, spec: { kind: 'time', seconds: 300 } } }, doc, () => {});
  doc.body.append(panel.element);
  const area = panel.element.querySelector('.chart-area'); area.clientWidth = 900; area.clientHeight = 500;
  win.runFrames(); win.runFrames();
  const menuItem = label => {
    panel.element.querySelector('.chart-toolbar').children[0].click(); // the Chart menu button
    const item = doc.body.querySelectorAll('.menu-item').find(r => r.querySelector('.menu-label')?.textContent === label);
    assert.ok(item, 'menu item ' + label); item.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} });
  };
  const hover = x => { area.querySelector('.chart-overlay').dispatchEvent({ type: 'pointermove', offsetX: x, offsetY: 100 }); win.runFrames(); };
  return { ctx, panel, opened, menuItem, hover, chart: () => panel, area };
}
// 5 m bars: 09:00 (7873.00 ×3 buy, 09:03 7874.00 ×1 sell) and 09:55–09:57:57.050 (the forming bar of the desk's case: last print
// 177.05 s after its 09:55:00 start).
const FIVE = [['2026-10-12T14:00:00Z', 7873.00, 3, 1], ['2026-10-12T14:03:00Z', 7874.00, 1, -1], ['2026-10-12T14:55:12.107Z', 7852.00, 49, -1], ['2026-10-12T14:57:57.050Z', 7853.00, 2, 1]];

test('fix 4: an unlinked chart opens an Inspector bound to that chart; it shows only that chart and keeps the binding', async () => {
  const d = deskOf('none', tapeOf(FIVE));
  try {
    d.menuItem('Open an Inspector for this chart (unlinked)');
    assert.equal(d.opened.length, 1);
    const ins = d.opened[0].p, body = ins.element.querySelector('.inspector-body');
    assert.equal(d.opened[0].state.link, 'none'); assert.match(body.dataset.channel, /^chart:c/);
    // Opens on the chart's newest bar: 09:55 (14:55Z), Vol 49 + 2 = 51.
    assert.equal(body.dataset.start, String(us('2026-10-12T14:55:00Z'))); assert.match(body.innerHTML, /Vol 51 · buy 2 · sell 49/);
    // Hover the older bar (09:00): the Inspector follows this chart. Nothing reaches the green group.
    let green = 0; d.ctx.joinInspect('green', i => { if (i) green++; });
    d.hover(20);
    assert.equal(body.dataset.start, String(us('2026-10-12T14:00:00Z'))); assert.match(body.innerHTML, /Vol 4 · buy 3 · sell 1/);
    assert.equal(green, 0);
    // The saved state carries the binding; a restored Inspector rejoins the same chart.
    const st = ins.state(); assert.equal(st.link, 'none'); assert.equal(st.chart, d.chart().state().inspectId);
    const again = createInspectorPanel(d.ctx, st, doc, () => {}), body2 = again.element.querySelector('.inspector-body');
    assert.equal(body2.dataset.channel, body.dataset.channel); assert.equal(body2.dataset.start, String(us('2026-10-12T14:00:00Z')));
    again.dispose(); ins.dispose();
  } finally { d.panel.dispose(); }
});

test('fix 5: a linked chart\'s Inspector receives the hovered bar with "Bar details on hover" off, and starts on the newest bar', async () => {
  const d = deskOf('green', tapeOf(FIVE));
  try {
    assert.equal(d.panel.state().config.hoverDetail, false);
    d.menuItem('Open an Inspector for this link group');
    const body = d.opened[0].p.element.querySelector('.inspector-body');
    assert.equal(d.opened[0].state.link, 'green');
    assert.equal(body.dataset.start, String(us('2026-10-12T14:55:00Z')), 'starts on the newest bar');
    d.hover(20);
    assert.equal(body.dataset.start, String(us('2026-10-12T14:00:00Z')), 'hover reaches the Inspector without bar details');
    // An empty Inspector says that bar details are not needed.
    const fresh = createInspectorPanel(new DeskContext({}, {}), { link: 'blue' }, doc, () => {});
    assert.match(fresh.element.querySelector('.inspector-body').textContent, /Bar details on hover is not needed/);
    fresh.dispose(); d.opened[0].p.dispose();
  } finally { d.panel.dispose(); }
});

test('fix 6: a forming 5 m bar shows its period as the period and the grid\'s duration (bar start to last print)', async () => {
  const { c } = chartOf(tapeOf(FIVE), { spec: { kind: 'time', seconds: 300 }, historyDays: 0 }, { requestHistory: async () => [] });
  try {
    c.clock = () => us('2026-10-12T14:58:00Z'); // 09:58: the 09:55 bar is forming
    const x = c.inspect(1);
    // Period 300 s; grid duration 09:57:57.050 − 09:55:00 = 177.05 s (studies.ts barStats: (end − start) / 1e6).
    const { barStats } = await import('../src/desk/studies.ts');
    assert.deepEqual([x.state, x.periodUs, x.spanUs, x.durationUs], ['forming', 300e6, 177.05e6, 300e6]);
    assert.equal(barStats(c.bars[1], c.store.tape).duration, 177.05);
    const { inspectionHtml } = await import('../src/desk/chart/inspect.ts');
    const html = inspectionHtml(x, String);
    assert.match(html, /trades 2 · orders 2 · period 300 s · start to last print 177\.1 s<br>/);
    assert.doesNotMatch(html, /300\.0 s/);
    // A tick bar: no period, the duration only (first print 09:00:00 to last 09:03:00 = 180 s).
    c.setConfig({ spec: { kind: 'tick', count: 2 } }); c.frame();
    const t = c.inspect(0);
    assert.deepEqual([t.periodUs, t.spanUs], [null, 180e6]);
    assert.match(inspectionHtml(t, String), /orders 2 · start to last print 180\.0 s<br>/);
  } finally { c.dispose(); }
});

test('fix 7: the image caption wraps to the chart width; every part, the note included, is drawn and the strip grows', async () => {
  const { captionText, captionLines, composeImage } = await import('../src/desk/chart/export.ts');
  const note = 'open drive failed at the overnight high';
  const caption = captionText({ instrument: 'CME:ESZ6', spec: '1m', zone: 'CME exchange', dataUs: us('2026-10-12T16:48:11Z'), exchange: 'CME', note, replay: true });
  assert.equal(caption, 'CME:ESZ6 · 1m · CME exchange time · replay at 2026-10-12 11:48:11 CME · ' + note + ' · TradeDesk');
  // A 6 px per character measure on the desk's 335 px chart (6 px padding each side → 323 px → 53 characters a line):
  // "CME:ESZ6 · 1m · CME exchange time ·" (35) can't take "replay at 2026-10-12 11:48:11 CME" (33) → break;
  // "replay at 2026-10-12 11:48:11 CME ·"; the 39-character note does not fit after it (33 + 3 + 39 = 75) → its own line;
  // "TradeDesk" fits after the note (39 + 3 + 9 = 51 ≤ 53).
  const lines = captionLines(caption, 323, t => t.length * 6);
  assert.deepEqual(lines, ['CME:ESZ6 · 1m · CME exchange time ·', 'replay at 2026-10-12 11:48:11 CME ·', note + ' · TradeDesk']);
  // A part wider than a line breaks between words; a word wider than a line between characters.
  assert.deepEqual(captionLines('aaaa bbbb · cc', 30, t => t.length * 6), ['aaaa', 'bbbb ·', 'cc']);
  assert.deepEqual(captionLines('abcdefghijk', 30, t => t.length * 6), ['abcde', 'fghij', 'k']);
  // composeImage on a 335 × 1050 chart (dpr 1): 3 lines → strip 3 × 16 + 6 = 54 px (one line keeps 22); each line drawn.
  const drawn = [], ctx2d = { measureText: t => ({ width: t.length * 6 }), fillRect() {}, drawImage() {}, fillText: (t, x, y) => drawn.push([t, x, y]) };
  const fakeDoc = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx2d }) };
  const out = composeImage(fakeDoc, { width: 335, height: 1050 }, caption, { bg: '#000', text: '#fff' }, 1);
  assert.deepEqual([out.width, out.height], [335, 1050 + 54]);
  // Lines at 1050 + 3 + 8, + 16, + 32 (middle of each 16 px line below a 3 px top margin).
  assert.deepEqual(drawn, [[lines[0], 6, 1061], [lines[1], 6, 1077], [lines[2], 6, 1093]]);
  assert.ok(drawn.some(([t]) => t.includes(note)), 'the note is in the image');
  // A short caption: one line in the 22 px strip, centred (1050 + 11).
  drawn.length = 0; const one = composeImage(fakeDoc, { width: 335, height: 1050 }, 'X · 5m', { bg: '#000', text: '#fff' }, 1);
  assert.deepEqual([one.height, drawn], [1072, [['X · 5m', 6, 1061]]]);
});

// ---- fix 8: a scrolled-back view and the late history of a rebound replay -----------------------------------------
test('investigation 8: a 30 m view scrolled back to the previous session survives a rebound replay\'s late (and repeated) history', async () => {
  // 30-minute history rows over [end − days × 86400, end), every 30 minutes (UTC-aligned bars; no gaps, for counting).
  const rowsFor = (days, end) => { const out = []; for (let t = end - days * 86400; t < end; t += 1800) out.push(['BAR', 1, 'CME:ESZ6', 'minute', t * 1e6, (t + 1800) * 1e6, 7850, 7851, 7849, 7850, 10, 2, 5, 5, 0, 0, '', null]); return out; };
  const gates = []; const requests = [];
  const host = { requestHistory: (s, days, seconds, end) => { requests.push([s.id, end]); return new Promise(r => gates.push(() => r(rowsFor(days, end)))); } };
  const { c } = chartOf(tapeOf(MONDAY), { spec: { kind: 'time', seconds: 1800 }, historyDays: 3 }, host);
  try {
    gates.shift()(); await settle(); c.frame();
    // replay-1: history 10-08 22:00Z … 10-11 21:30Z = 3 × 48 = 144 bars, then the tape's 30 m bars 14:00, 14:30, 15:00, 16:00Z.
    assert.equal(c.bars.length, 148);
    // The user scrolls back to Friday 10-09 10:00 CDT (15:00Z): index (15:00Z 10-09 − 22:00Z 10-08) / 30 min = 34; half a bar past it.
    const FRI = us('2026-10-09T15:00:00Z');
    c.view.follow = false; c.view.rightIndex = 34.5; assert.equal(c.bars[34].start, FRI);
    // Reopened (workspace.rebindReplays → setStore keepView). The new store first holds only its seed: its first recorded event,
    // Friday 15:30 CDT (20:30Z, the session that opened 10-08 22:00Z) — history to that session's open is requested.
    const b = new MarketStore('replay-3|CME:ESZ6');
    Object.assign(b, { inst: ES, sessionStart: us('2026-10-09T20:30:00Z'), tape: new Tape(4), ready: true, version: 1 });
    c.setStore(b, { keepView: true }); c.frame();
    assert.equal(c.bars.length, 0, 'the previous store\'s bars are not drawn (nor used to place the view) while the new tape is empty');
    assert.deepEqual(requests.at(-1), ['replay-3|CME:ESZ6', 1791496800]); // 10-08 22:00Z
    gates.shift()(); await settle(); c.frame();
    // That history (10-05 22:00Z … 10-08 21:30Z, 144 bars) does not reach Friday: the view waits at its last bar, 143.5.
    assert.equal(c.bars.length, 144); assert.equal(c.view.rightIndex, 143.5);
    // The first print establishes the session (10-11 22:00Z): history to that open is requested again, and arrives late.
    const t = tapeOf(MONDAY); Object.assign(b, { tape: t, sessionStart: us('2026-10-11T22:00:00Z') }); b.version++; c.frame();
    assert.deepEqual(requests.at(-1), ['replay-3|CME:ESZ6', 1791756000]);
    gates.shift()(); await settle(); c.frame();
    // Friday 15:00Z is index 34 again: the view is back where the user left it (before the fix: 143.5 + 0 = 143.5 — the last
    // history bar, 10-11 21:30Z, just before the newest bars).
    assert.equal(c.bars.length, 148); assert.equal(c.view.rightIndex, 34.5); assert.equal(c.bars[34].start, FRI); assert.equal(c.view.follow, false);
    // A user pan while history is due replaces the kept time: the late history no longer moves the view.
    const b2 = new MarketStore('replay-4|CME:ESZ6'); Object.assign(b2, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape: tapeOf(MONDAY), ready: true, version: 1 });
    c.setStore(b2, { keepView: true }); c.frame(); assert.equal(c.bars.length, 4);
    c.runAction('panLeft'); const right = c.view.rightIndex;
    gates.shift()(); await settle(); c.frame();
    assert.equal(c.bars.length, 148); assert.equal(c.view.rightIndex, right + 144, 'history prepended: the same bars stay at the right edge');
  } finally { c.dispose(); }
});
