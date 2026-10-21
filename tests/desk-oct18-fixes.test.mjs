// October 18 acceptance fix batch (STATUS#oct18-acceptance, "Next fix batch"). Expected values are worked by hand in the
// comments; the chart runs on the minimal DOM with a recording canvas context that keeps the clip stack, so what a draw
// call can actually paint is the call's rectangle intersected with the active clip.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const us = iso => Date.parse(iso) * 1000;

/** A canvas context that records fillRect / fillText with the fill colour and the clip in force (intersection of nested clips). */
function recordingCtx() {
  const calls = [], stack = []; let clip = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity }, path = null;
  const state = { fillStyle: '#000', font: '', textAlign: 'left', textBaseline: 'alphabetic', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1 };
  const api = {
    save() { stack.push({ clip, s: { ...state } }); },
    restore() { const top = stack.pop(); if (top) { clip = top.clip; Object.assign(state, top.s); } },
    beginPath() { path = null; },
    rect(x, y, w, h) { path = { x0: x, y0: y, x1: x + w, y1: y + h }; },
    clip() { if (path) clip = { x0: Math.max(clip.x0, path.x0), y0: Math.max(clip.y0, path.y0), x1: Math.min(clip.x1, path.x1), y1: Math.min(clip.y1, path.y1) }; },
    fillRect(x, y, w, h) { calls.push({ op: 'rect', x0: Math.max(x, clip.x0), y0: Math.max(y, clip.y0), x1: Math.min(x + w, clip.x1), y1: Math.min(y + h, clip.y1), color: state.fillStyle }); },
    fillText(text, x, y) { calls.push({ op: 'text', text: String(text), x, y, color: state.fillStyle, clip: { ...clip }, align: state.textAlign }); },
    measureText: () => ({ width: 7 }),
  };
  const ctx = new Proxy(state, { get: (o, k) => k in api ? api[k] : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  return { ctx, calls };
}

/** 40 one-minute bars (CME ESZ6, tick 0.25), one buy and one sell print each, on a candle chart with the statistics grid and a volume pane. */
async function statsChart(extra = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4);
  for (let m = 0; m < 40; m++) { const t = us('2026-10-07T14:00:00Z') + m * 60e6; tape.push(t + 1e6, 100 + (m % 5), 3 + m, 1); tape.push(t + 2e6, 99 + (m % 5), 2, -1); }
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [{ study: 'volume', height: 0.16 }], profiles: [{ column: 'session', width: 90 }], studies: [], autoScale: false,
    scaleView: { top: 112, tickPx: 14 }, stats: { enabled: true, rows: ['volume', 'delta', 'trades'] }, ...extra }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: us('2026-10-06T22:00:00Z'), tape, ready: true, version: 1 });
  const rec = recordingCtx(); c.ctx = rec.ctx;
  c.setStore(store); c.frame();
  return { c, rec };
}
/** Scroll so the plot's right edge falls inside bar `i` (fractional right index), and redraw with a fresh call list. */
function scrollTo(c, rec, rightIndex) { c.view.follow = false; c.view.rightIndex = rightIndex; rec.calls.length = 0; c.invalidate(); c.frame(); }

test('statistics grid and lower pane: scrolled back, no cell or bar paints right of the plot; the row labels are drawn on a clear axis', async () => {
  const { c, rec } = await statsChart();
  try {
    const { theme } = await import('../src/desk/theme.ts');
    const L = c.layout, S = L.stats, P = L.panes[0], bg = theme().chartBg;
    assert.ok(S && P && c.bars.length === 40);
    // Scrolled back to bar 20.4: visibleRange keeps bars up to ceil(20.4) + 1 = 22, whose centres are right of the plot's edge
    // (x(21) = plot.w + 0.6 × spacing − spacing/2 > plot.w), so before the fix their cells and pane bars painted into the axis.
    scrollTo(c, rec, 20.4);
    assert.ok(c.x(21) - c.view.spacing / 2 < L.plot.w && c.x(22) - c.view.spacing / 2 > L.plot.w, 'bar 22 lies wholly right of the plot');
    const inside = (r, R) => r.op === 'rect' && r.x1 > r.x0 && r.y1 > r.y0 && r.y0 >= R.y && r.y1 <= R.y + R.h;
    for (const [name, R] of [['stats', S], ['pane', P]]) {
      // A paint counts unless the clip removed it or a later opaque background fill covers it wholly (painted over).
      const covered = (r, k) => rec.calls.slice(k + 1).some(o => o.op === 'rect' && o.color === bg && o.x0 <= Math.max(r.x0, L.plot.w + 1) && o.x1 >= r.x1 && o.y0 <= r.y0 && o.y1 >= r.y1);
      const right = rec.calls.filter((r, k) => inside(r, R) && r.x1 > L.plot.w + 1 && r.color !== bg && !covered(r, k));
      assert.deepEqual(right, [], name + ': nothing but the background is painted right of the plot');
    }
    // The grid's statistics still cover bars up to the edge: its inspection data starts at the first visible bar.
    const s = JSON.parse(c.canvas.dataset.stats);
    assert.equal(s.values.volume.length, 22 - s.from + 1);
    // Bar 21 (minute 21): volume 3 + 21 + 2 = 26, delta +22, 2 trades — partly visible, so its cell is drawn up to the edge.
    assert.deepEqual([s.values.volume.at(-2), s.values.delta.at(-2), s.values.trades.at(-2)], [26, 22, 2]);
    // Row labels: one per row at the axis, after (and not under) any cell; never clipped away.
    const labels = rec.calls.filter(r => r.op === 'text' && r.x === L.plot.w + 6 && r.y > S.y && r.y < S.y + S.h);
    assert.deepEqual(labels.map(r => r.text), ['ΣV', 'ΔV', 'Trades']);
    for (const l of labels) assert.ok(l.clip.x1 >= L.plot.w + 6 + 20, 'label not clipped');
    const lastCell = rec.calls.findLastIndex(r => inside(r, S) && r.color !== bg), firstLabel = rec.calls.indexOf(labels[0]);
    assert.ok(firstLabel > lastCell, 'labels after the cells');
    // The pane's value labels likewise sit on a cleared axis column.
    const paneLabels = rec.calls.filter(r => r.op === 'text' && r.x === L.plot.w + 6 && r.y > P.y && r.y < P.y + P.h);
    assert.ok(paneLabels.length >= 1);
  } finally { c.dispose(); }
});

test('statistics grid at the latest bar is unchanged: every visible bar has a cell and the newest cell ends at its bar', async () => {
  const { c, rec } = await statsChart();
  try {
    scrollTo(c, rec, 39);
    const s = JSON.parse(c.canvas.dataset.stats);
    // Newest bar 39: volume 3 + 39 + 2 = 44, delta +40.
    assert.deepEqual([s.values.volume.at(-1), s.values.delta.at(-1)], [44, 40]);
  } finally { c.dispose(); }
});

// ---- item 2: bridge diagnosability (no process, provider or live call: lines are handed to DeskService.handle) ----
test('source status keeps the SDK alert text and code until the next status; chip and dialog wording', async () => {
  const { DeskService } = await import('../server/desk/service.mjs');
  const { sourceStatusText, sourceAlertText } = await import('../src/core/source-status.mjs');
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const logged = [], log = console.log; console.log = (...a) => logged.push(a.join(' '));
  try {
    desk.handle('rithmic', ['S', 'connected', 'login-complete', 'direct-feed']);
    assert.deepEqual([desk.sourceStatus.rithmic.message, desk.sourceStatus.rithmic.code], [null, null]);
    desk.handle('rithmic', ['S', 'degraded', 'service-error', 'market-data', 'market depth not permitted', 13]);
    const r = desk.sourceStatus.rithmic;
    assert.deepEqual([r.state, r.reason, r.detail, r.message, r.code], ['degraded', 'service-error', 'market-data', 'market depth not permitted', 13]);
    assert.equal(sourceStatusText(r), 'degraded — service-error (market-data): "market depth not permitted" (rp 13)');
    assert.equal(desk.status().sources.rithmic.message, 'market depth not permitted'); // what the browser receives (1 Hz status)
    // One log line per change, not per repeat.
    desk.handle('rithmic', ['S', 'degraded', 'service-error', 'market-data', 'market depth not permitted', 13]);
    assert.deepEqual(logged, ['[desk] rithmic degraded — service-error (market-data): "market depth not permitted" (rp 13)']);
    // A later status without an alert clears them (they belong to the status they came with).
    desk.handle('rithmic', ['S', 'connected', 'relogin', 'market-data']);
    assert.deepEqual([desk.sourceStatus.rithmic.message, desk.sourceStatus.rithmic.code], [null, null]);
    assert.equal(sourceStatusText(desk.sourceStatus.rithmic), 'connected — relogin (market-data)');
    // Code without text, text without code, neither.
    assert.deepEqual([sourceAlertText({ code: 0 }), sourceAlertText({ message: 'x' }), sourceAlertText({}), sourceAlertText(null)], ['rp 0', '"x"', '', '']);
  } finally { console.log = log; }
});

test('a refused market-by-price image (rp ≠ 0, no rows) stays on the live market; the DOM says "price book refused (rp N)"', async () => {
  const { DeskService } = await import('../server/desk/service.mjs');
  const { bookStateText } = await import('../src/core/source-status.mjs');
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const K = 'CME:ESZ6', m = desk.marketFor('rithmic|' + K);
  const stale = []; desk.resnapshot = market => stale.push(market.id);
  const snap = () => desk.snapshotMessage(m);
  assert.equal(snap().bookRefused, null);
  // Oct 16–18 recordings: QI rp 13 with no rows, twice per instrument. The book stays empty; the rp is kept, once.
  desk.handle('rithmic', ['QI', K, 13, 1791676800000000, [], []]);
  desk.handle('rithmic', ['QI', K, 13, 1791676800100000, [], []]);
  assert.deepEqual([m.book.state, m.bookRefused, snap().bookRefused, stale.length], ['empty', 13, 13, 1]);
  assert.equal(bookStateText(snap().book.state, snap().bookRefused), 'price book refused (rp 13)');
  // rp 0 without rows is an answered (empty) image, not a refusal: the book is ready with no levels.
  desk.handle('rithmic', ['QI', K, 0, 1791676801000000, [], []]);
  assert.deepEqual([m.bookRefused, bookStateText(m.book.state, m.bookRefused)], [null, 'book ready']);
  // The text itself: empty and not refused stays "book empty".
  assert.equal(bookStateText('empty', null), 'book empty');
  desk.handle('rithmic', ['QI', K, 13, 1791676802000000, [], []]);
  desk.handle('rithmic', ['QI', K, 0, 1791676803000000, [[6486, 40, 12, 0]], [[6486.25, 7, 3, 0]]]);
  assert.deepEqual([m.book.state, m.bookRefused, bookStateText(m.book.state, m.bookRefused)], ['ready', null, 'book ready']);
  // A refused rp with rows (rows win: the book is not empty) is not a refusal.
  desk.handle('rithmic', ['QI', K, 7, 1791676804000000, [[6486, 40, 12, 0]], []]);
  assert.equal(m.bookRefused, null);
  // Refused, then the bridge process ends: cleared (a new process asks for the book again).
  desk.handle('rithmic', ['QI', K, 13, 1791676805000000, [], []]);
  assert.equal(m.bookRefused, 13);
  desk.handle('rithmic', ['S', 'stopped', 'operator-stop', null]);
  assert.deepEqual([m.book.state, m.bookRefused], ['empty', null]);
  // The browser store takes it from the snapshot.
  installFakeDom();
  const { MarketStore } = await import('../src/desk/store.ts');
  desk.handle('rithmic', ['QI', K, 13, 1791676806000000, [], []]);
  const s = new MarketStore('rithmic|' + K); s.snapshot(JSON.parse(JSON.stringify(snap())));
  assert.deepEqual([s.bookState, s.bookRefused], ['empty', 13]);
});

// ---- item 3: VP-LAY fixed column marker and the imbalance hover's zero rule ----
// The profile-step-2 fixture (tests/desk-profile-step2.test.mjs): three CME sessions, one trade a minute.
//  A: 22:10 100×5 sell, 22:20 101×2 buy, 22:30 100×3 buy, 23:00 102×10 sell (10-05)
//  B: 10-06 22:05 105×4 buy, 22:06 106×4 sell, 10-07 14:00 104×1 no side
//  C: 10-07 22:01 103×2 sell, 10-08 13:00 102×1 buy, 13:01 107×1 buy
const S0 = us('2026-10-05T22:00:00Z');
const TRADES = [['2026-10-05T22:10:00Z', 100, 5, -1], ['2026-10-05T22:20:00Z', 101, 2, 1], ['2026-10-05T22:30:00Z', 100, 3, 1], ['2026-10-05T23:00:00Z', 102, 10, -1],
  ['2026-10-06T22:05:00Z', 105, 4, 1], ['2026-10-06T22:06:00Z', 106, 4, -1], ['2026-10-07T14:00:00Z', 104, 1, 0],
  ['2026-10-07T22:01:00Z', 103, 2, -1], ['2026-10-08T13:00:00Z', 102, 1, 1], ['2026-10-08T13:01:00Z', 107, 1, 1]];
async function vplayChart(settings, columnWidth) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4); for (const [iso, tick, size, side] of TRADES) tape.push(us(iso), tick, size, side, 0);
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: columnWidth ? [{ column: 'layouts', width: columnWidth }] : [],
    studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, ...settings } }] }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 });
  const rec = recordingCtx(); c.ctx = rec.ctx;
  c.setStore(store); c.frame();
  return { c, rec };
}

test('VP-LAY fixed column: "‹N" sits at the column\'s bottom-left on its own background, clear of the readout row along the top', async () => {
  // 60 px: 3 sessions, 2 fit → ‹2 and the newest one (profile-step-2 test).
  const { c, rec } = await vplayChart({ layout: 'multiple', sessions: 3, placement: 'column' }, 60);
  try {
    const r = c.layout.profiles[0], col = JSON.parse(c.canvas.dataset.vplayColumn);
    assert.equal(col.hidden, 2);
    const mark = rec.calls.find(x => x.op === 'text' && x.text === '‹2');
    assert.ok(mark, 'drawn');
    // The readout (CSS top 4 px, 11 px text) occupies roughly the top 20 px; the marker's baseline is 5 px above the bottom.
    assert.deepEqual([mark.x, mark.y], [r.x + 3, r.h - 5]);
    assert.ok(mark.y - 11 > 24, 'below the readout row');
    const k = rec.calls.indexOf(mark), bg = rec.calls.slice(0, k).reverse().find(x => x.op === 'rect');
    assert.ok(bg.x0 <= mark.x && bg.x1 >= mark.x + 7 && bg.y0 <= mark.y - 9 && bg.y1 >= mark.y, 'its own background under it');
  } finally { c.dispose(); }
});

test('VP-LAY imbalance hover: an empty opposite row names the zero rule ("zero: minimum rule"), as the footprint hover does', async () => {
  // Ratio 2, minimum 1 (zero rule "minimum": a side against an empty row needs 1 × 2 = 2).
  // Session B rows: 104 [bid 0, ask 0, no side 1], 105 [0, 4, 0], 106 [4, 0, 0]. Buy 105: ask 4 vs bid at 104 = 0 → 4 ≥ 2: buy, zero.
  // Sell 106: bid 4 vs ask at 107 — no row → 0 → 4 ≥ 2: sell, zero. Session A row 100: bid 5 vs ask at 101 = 2 → 5 ≥ 4: sell, not zero.
  const { c } = await vplayChart({ layout: 'multiple', sessions: 3, variant: 'imbalance', imbMin: 1, imbRatio: 2 });
  try {
    const gB = c.layoutGeom.find(x => x.i === 1), gA = c.layoutGeom.find(x => x.i === 0);
    c.hover = { x: gB.x0 + 2, y: c.y(105) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>buy imbalance: ask 4 ≥ 2 × bid 0 one row below \(zero: minimum rule\)$/);
    c.hover = { x: gB.x0 + 2, y: c.y(106) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>sell imbalance: bid 4 ≥ 2 × ask 0 one row above \(zero: minimum rule\)$/);
    c.hover = { x: gA.x0 + 2, y: c.y(100) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>sell imbalance: bid 5 ≥ 2 × ask 2 one row above$/);
  } finally { c.dispose(); }
});

// ---- item 4: repaint after Save on a paused replay chart (attempted offline reproduction) ----
test('paused replay chart: a study change saved from a dialog is drawn on the next animation frame, with no data change and no pointer event', async () => {
  const { win } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4); for (const [iso, tick, size, side] of TRADES) tape.push(us(iso), tick, size, side, 0);
  const root = document.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; document.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, studies: [] }, { requestHistory: async () => [], onConfig() {} });
  // A replay store paused at a position: version and tape never change below.
  const store = new MarketStore('replay-1|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 7, replayAt: { clockUs: us('2026-10-08T13:02:00Z') } });
  try {
    c.setStore(store); win.runFrames();
    let renders = 0; const render = c.render.bind(c); c.render = () => { renders++; render(); };
    win.runFrames(); win.runFrames();
    assert.equal(renders, 0, 'nothing to draw while paused');
    assert.equal(c.canvas.dataset.vprofiles_vp, undefined);
    // What the Studies dialog's Save does (chart-panel studiesDialog → apply → chart.setConfig), then one frame.
    c.setConfig({ studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, layout: 'multiple', sessions: 3 } }] });
    win.runFrames();
    assert.equal(renders, 1, 'drawn on the next frame');
    // The new study is on the canvas: one drawn profile per session A, B, C.
    const d = JSON.parse(c.canvas.dataset.vprofiles_vp);
    assert.equal(d.geom.length, 3);
  } finally { c.dispose(); }
});
