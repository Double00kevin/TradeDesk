// PROJECT ordered-plan step 4, part 2 — drawings, styles, copy / import / export and reward / risk (F07.01–F07.03, F07.07),
// and the versioned libraries they are saved in (F19.03). Rules: docs/CHART.md#drawings, #workspace-objects. Expected
// values are worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';

const D = await import('../src/desk/chart/drawings.ts');
const { Bar } = await import('../src/desk/bars.ts');
const us = iso => Date.parse(iso) * 1000;
const close = (a, b) => Math.abs(a - b) < 1e-9;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };

test('geometry by hand: Fibonacci retracement and projection, parallel channel, price fan', () => {
  const A = { time: 0, tick: 100 }, B = { time: 10, tick: 140 }, C = { time: 5, tick: 130 };
  // Retracement A 100 → B 140: 100 + 40 × 0.236 = 109.44; × 0.618 = 124.72.
  const r = D.fibRetracement(A, B);
  assert.deepEqual(r.map(x => x.ratio), [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
  assert.ok(close(r[1].tick, 109.44) && close(r[4].tick, 124.72) && r[6].tick === 140);
  // Projection from C 120: 120 + 40 × 0.618 = 144.72; × 1.618 = 184.72; × 2.618 = 224.72.
  const p = D.fibProjection(A, B, { time: 20, tick: 120 });
  assert.ok(close(p[1].tick, 144.72) && p[2].tick === 160 && close(p[3].tick, 184.72) && close(p[4].tick, 224.72));
  // Channel: line A–B at C's time 5 is 120; C is at 130 → offset 10 → the parallel runs (0, 110)–(10, 150).
  assert.equal(D.lineTickAt(A, B, 5), 120);
  assert.deepEqual(D.channelLine(A, B, C), [{ time: 0, tick: 110 }, { time: 10, tick: 150 }]);
  // Fan A 100 → B 130: rays through B's time at 100 + 30 × 1/3 = 110, × 1/2 = 115, × 2/3 = 120, × 1 = 130.
  const f = D.fanRays({ time: 0, tick: 100 }, { time: 10, tick: 130 });
  assert.deepEqual(f.map(x => [x.to.time, Math.round(x.to.tick * 1e9) / 1e9]), [[10, 110], [10, 115], [10, 120], [10, 130]]);
});

test('reward / risk per contract and which side traded first (exact prints; history bars per bar)', () => {
  // ES: tick 0.25, $12.50 a tick. Long 100 / stop 92 / target 124: risk 8 ticks = 2.00 = $100, reward 24 = 6.00 = $300, 3.00.
  assert.deepEqual(D.rewardRisk(100, 92, 124, ES), { side: 'long', riskTicks: 8, rewardTicks: 24, ratio: 3, risk: 2, reward: 6, riskValue: 100, rewardValue: 300 });
  // Short 100 / stop 104 / target 90: risk 4 = 1.00 = $50, reward 10 = 2.50 = $125, 2.5.
  assert.deepEqual(D.rewardRisk(100, 104, 90, ES), { side: 'short', riskTicks: 4, rewardTicks: 10, ratio: 2.5, risk: 1, reward: 2.5, riskValue: 50, rewardValue: 125 });
  assert.deepEqual(D.rewardRisk(100, 104, 110, ES), { error: 'the stop must be below the entry for a long' });
  assert.deepEqual(D.rewardRisk(100, 90, 100, ES), { error: 'target equals entry' });
  // Tape after the entry (14:00): 101, 97, a cancelled 104, 103, 104 → the target 104 trades first at 14:00:05 (97 > stop 96).
  const t0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  for (const [k, tick, flags] of [[0, 99, 0], [1, 101, 0], [2, 97, 0], [3, 104, FLAG.CANCELLED], [4, 103, 0], [5, 104, 0]]) tape.push(t0 + k * 1e6, tick, 1, 1, flags);
  assert.deepEqual(D.firstTouch('long', 96, 104, t0 + 1e6, tape, []), { first: 'target', time: t0 + 5e6, exact: true });
  assert.deepEqual(D.firstTouch('long', 98, 104, t0 + 1e6, tape, []), { first: 'stop', time: t0 + 2e6, exact: true }); // 97 ≤ 98
  assert.deepEqual(D.firstTouch('long', 90, 110, t0, tape, []), { first: 'neither', time: null, exact: true });
  // A minute-history bar after the entry and before the tape reaching both: order unknown.
  const h = new Bar(); h.history = true; h.start = t0 - 120e6; h.high = 105; h.low = 95;
  assert.deepEqual(D.firstTouch('long', 96, 104, t0 - 180e6, tape, [h]), { first: 'both-in-bar', time: t0 - 120e6, exact: false });
});

test('volume profile of a time / price box: trades inside both bounds, minute history before the tape, POC ties low', () => {
  const t0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  // Inside [14:00:00, 14:01:00) and 100–102: 100 ×4 sell, 101 ×3 buy, 102 ×4 no side, 101 ×1 sell; outside: 103 (price), 14:01:00 (time), cancelled.
  for (const [s, tick, size, side, flags] of [[0, 100, 4, -1, 0], [10, 101, 3, 1, 0], [20, 102, 4, 0, 0], [30, 101, 1, -1, 0], [40, 103, 9, 1, 0], [60, 100, 9, 1, 0], [50, 100, 9, 1, FLAG.CANCELLED]]) tape.push(t0 + s * 1e6, tick, size, side, flags);
  const p = D.boxProfile({ time: t0, tick: 102 }, { time: t0 + 60e6, tick: 100 }, tape, []);
  // Rows: 100 [4,0,0] = 4, 101 [1,3,0] = 4, 102 [0,0,4] = 4 → total 12; three-way tie → the lowest, 100.
  assert.deepEqual([[...p.rows].sort((a, b) => a[0] - b[0]), p.total, p.poc, p.history], [[[100, [4, 0, 0]], [101, [1, 3, 0]], [102, [0, 0, 4]]], 12, 100, false]);
  // A minute-history bar inside the box before the tape adds its profile rows inside the price bounds (row 99 is outside).
  const h = new Bar(); h.history = true; h.start = t0 - 60e6; h.fp.set(101, [0, 5, 0]); h.fp.set(99, [7, 0, 0]);
  const q = D.boxProfile({ time: t0 - 60e6, tick: 100 }, { time: t0 + 60e6, tick: 102 }, tape, [h]);
  assert.deepEqual([q.total, q.poc, q.history, q.rows.get(101)], [17, 101, true, [1, 8, 0]]);
});

test('annotation file and copy between charts: same instrument as is; another only at the same prices on its tick grid; bad records reported', () => {
  const ids = (() => { let n = 0; return () => 'n' + ++n; })();
  const drawings = [{ id: 'a', type: 'hline', points: [{ time: 1, tick: 26000 }], color: '#ff0000', width: 2, dash: 0 },
    { id: 'b', type: 'channel', points: [{ time: 1, tick: 26000 }, { time: 5, tick: 26010 }, { time: 3, tick: 26020 }], color: '#00ff00', width: 1, dash: 1, fill: 0.1 }];
  const text = D.exportAnnotations(drawings, ES, Date.parse('2026-10-21T12:00:00Z'));
  const j = JSON.parse(text);
  // 26000 ticks × 0.25 = 6500.00; 26010 → 6502.50.
  assert.deepEqual([j.format, j.version, j.exportedAt, j.instrument, j.drawings[0].prices, j.drawings[1].prices], ['tradedesk-annotations', 1, '2026-10-21T12:00:00.000Z', { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2 }, [6500], [6500, 6502.5, 6505]]);
  const parsed = D.parseAnnotations(text);
  assert.deepEqual([parsed.problems, parsed.drawings.map(d => [d.type, d.points.map(p => p.tick), d.fill ?? null])], [[], [['hline', [26000], null], ['channel', [26000, 26010, 26020], 0.1]]]);
  // Same instrument: placed as they are, with new ids.
  const same = D.placeDrawings(parsed.drawings, parsed.instrument, ES, false, ids);
  assert.deepEqual([same.problems, same.transformed, same.drawings.map(d => d.id), same.drawings[1].points], [[], false, ['n1', 'n2'], drawings[1].points]);
  // Another contract (ESH7, same tick): refused unless "keep prices"; with it the same ticks.
  const ESH7 = { ...ES, key: 'CME:ESH7', symbol: 'ESH7' };
  assert.equal(D.placeDrawings(parsed.drawings, parsed.instrument, ESH7, false, ids).drawings.length, 0);
  assert.deepEqual(D.placeDrawings(parsed.drawings, parsed.instrument, ESH7, true, ids).drawings.map(d => d.points.map(p => p.tick)), [[26000], [26000, 26010, 26020]]);
  // Tick 0.5 target: 6500 → 13000 and 6502.50 → 13005 are on the grid; a 6500.25 anchor (26001) is not → refused.
  const half = { key: 'X:Y', exchange: 'X', symbol: 'Y', tickSize: 0.5 };
  assert.deepEqual(D.placeDrawings(parsed.drawings, parsed.instrument, half, true, ids).drawings.map(d => d.points.map(p => p.tick)), [[13000], [13000, 13005, 13010]]);
  const off = D.placeDrawings([{ ...drawings[0], points: [{ time: 1, tick: 26001 }] }], ES, half, true, ids);
  assert.deepEqual([off.drawings, off.problems], [[], ['price 6500.25 is not on X:Y\'s tick grid (0.5): refused']]);
  // Malformed records are reported with their position, never dropped silently; file-level refusals.
  const bad = JSON.parse(text); bad.drawings.push({ type: 'spiral', points: [] }, { type: 'trend', points: [{ time: 1, tick: 2 }] });
  assert.deepEqual(D.parseAnnotations(JSON.stringify(bad)).problems, ['drawing 3: unknown drawing type "spiral"', 'drawing 4: trend: needs 2 points with numeric time and tick']);
  assert.deepEqual(D.parseAnnotations(JSON.stringify({ ...j, version: 2 })), { error: 'file version 2 is newer than this desk reads (1)' });
  assert.deepEqual(D.parseAnnotations('{"format":"other"}'), { error: 'not a TradeDesk annotation file' });
  assert.deepEqual(D.parseAnnotations('x'), { error: 'not a JSON file' });
});

test('versioned libraries: legacy templates migrated keeping the original; unreadable kept as a backup; a newer version is not used', async () => {
  installFakeDom();
  const L = await import('../src/desk/library.ts');
  const mem = new Map(), s = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, v) };
  mem.set('tradedesk.desk.templates.v1', JSON.stringify({ Scalp: { style: 'footprint' } }));
  let r = L.loadLibrary('templates', s);
  assert.deepEqual([r.problems, r.lib.version, r.lib.items.Scalp], [[], 1, { body: { style: 'footprint' }, saved: null, original: { style: 'footprint' } }]);
  assert.equal(mem.get('tradedesk.desk.templates.v1'), JSON.stringify({ Scalp: { style: 'footprint' } }), 'the legacy key is left untouched');
  L.putItem('templates', 'Swing', { style: 'candles' }, s, Date.parse('2026-10-21T00:00:00Z'));
  r = L.loadLibrary('templates', s);
  assert.deepEqual(Object.keys(r.lib.items).sort(), ['Scalp', 'Swing']);
  assert.equal(r.lib.items.Swing.saved, '2026-10-21T00:00:00.000Z');
  mem.set('tradedesk.desk.library.indicators', '{broken');
  r = L.loadLibrary('indicators', s);
  assert.equal(r.problems.length, 1); assert.ok([...mem.keys()].some(k => k.startsWith('tradedesk.desk.library.indicators.unreadable-')));
  mem.set('tradedesk.desk.library.shortcuts', JSON.stringify({ format: 'tradedesk.shortcuts', version: 9, items: {} }));
  assert.deepEqual(L.loadLibrary('shortcuts', s).problems, ['shortcuts: saved by a newer desk (version 9); left unchanged and not used']);
});

// ---- the chart: placement, editing and the keyboard ----

async function chartOf(extra = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tools = await import('../src/desk/panels/drawing-tools.ts');
  const t0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  for (let k = 0; k < 30; k++) tape.push(t0 + k * 60e6 + 1e6, 100 + (k % 5), 1, 1, 0); // 30 one-minute bars
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const configs = [];
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 120, tickPx: 10 }, ...extra },
    { requestHistory: async () => [], onConfig: cfg => configs.push(cfg.drawings.length), drawingStyle: t => tools.defaultStyleFor(t) });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: ES, sessionStart: t0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = 29; c.view.follow = false; c.invalidate(); c.frame();
  return { c, t0, configs, tools };
}
const down = (c, x, y, extra = {}) => c.pointerDown({ offsetX: x, offsetY: y, pointerId: 1, ...extra });
const move = (c, x, y) => c.pointerMove({ offsetX: x, offsetY: y });
const up = c => c.pointerUp({ pointerId: 1 });

test('placement: anchors on bar starts and whole ticks; a three-point channel is dragged A→B then clicked; moved by bars and ticks; nudged; undone', async () => {
  const { c, t0 } = await chartOf();
  try {
    // x(i) = plot.w − (29 − i) × 20 − 10; tick at y = 120 − y / 10.
    const W = c.layout.plot.w, X = i => W - (29 - i) * 20 - 10;
    assert.deepEqual(c.anchorAt(X(10) + 6, 205), { time: t0 + 10 * 60e6, tick: 100 }); // 120 − 20.5 = 99.5 → 100 (round half up)
    assert.deepEqual(c.anchorAt(X(29) + 60, 300), { time: t0 + 32 * 60e6, tick: 90 }); // three slots past the newest bar
    c.setTool('channel');
    down(c, X(5), 200); move(c, X(15), 100); up(c);                  // A (bar 5, 100) → B (bar 15, 110)
    move(c, X(10), 50); down(c, X(10), 50); up(c);                   // C (bar 10, 115): the line at bar 10 is 105 → offset 10
    assert.equal(c.config.drawings.length, 1);
    const d = c.config.drawings[0];
    assert.deepEqual([d.type, d.points], ['channel', [{ time: t0 + 5 * 60e6, tick: 100 }, { time: t0 + 15 * 60e6, tick: 110 }, { time: t0 + 10 * 60e6, tick: 115 }]]);
    c.invalidate(); c.frame(); assert.deepEqual(JSON.parse(c.canvas.dataset.drawings)[d.id], { offset: 10 });
    // Hit on the parallel line at bar 12 (110 + 10 × 0.7 = 117 → y 30); between the lines (112 → y 80): nothing.
    assert.equal(c.hitDrawing(X(12), 30)?.handle, -1); assert.equal(c.hitDrawing(X(12), 80), null);
    // Drag the body by 2 bars and −3 ticks (40 px right, 30 px down): every point moves by exactly that.
    down(c, X(12), 30); move(c, X(12) + 40, 60); up(c);
    assert.deepEqual(c.config.drawings[0].points, [{ time: t0 + 7 * 60e6, tick: 97 }, { time: t0 + 17 * 60e6, tick: 107 }, { time: t0 + 12 * 60e6, tick: 112 }]);
    // Selected: ↑ one tick, Shift+↓ ten, → one bar.
    c.key({ key: 'ArrowUp' }); c.key({ key: 'ArrowDown', shiftKey: true }); c.key({ key: 'ArrowRight' });
    assert.deepEqual(c.config.drawings[0].points.map(p => [(p.time - t0) / 60e6, p.tick]), [[8, 88], [18, 98], [13, 103]]);
    // Undo the three nudges and the move: back to where it was placed.
    for (let k = 0; k < 4; k++) c.undoDrawings();
    assert.deepEqual(c.config.drawings[0].points.map(p => [(p.time - t0) / 60e6, p.tick]), [[5, 100], [15, 110], [10, 115]]);
    // Escape during a three-point draft cancels it.
    c.setTool('fibext'); down(c, X(2), 200); move(c, X(6), 100); up(c); c.key({ key: 'Escape' }); assert.equal(c.config.drawings.length, 1);
    // Locked: not hit, not nudged.
    c.editDrawings([{ ...c.config.drawings[0], locked: true }]); c.selected = c.config.drawings[0].id;
    assert.equal(c.hitDrawing(X(5), 200), null); c.key({ key: 'ArrowUp' }); assert.equal(c.config.drawings[0].points[0].tick, 100);
    // Delete with the drawing selected (unlocked again).
    c.editDrawings([{ ...c.config.drawings[0], locked: false }]); c.selected = c.config.drawings[0].id; c.key({ key: 'Delete' }); assert.equal(c.config.drawings.length, 0);
  } finally { c.dispose(); }
});

test('each new type is drawn with its hand-worked levels and hit where specified; reward / risk and the box profile on the chart', async () => {
  const { c, t0 } = await chartOf();
  try {
    const W = c.layout.plot.w, X = i => W - (29 - i) * 20 - 10, T = i => t0 + i * 60e6, Y = tick => (120 - tick) * 10;
    c.editDrawings([
      { id: 'f', type: 'fibext', points: [{ time: T(2), tick: 100 }, { time: T(6), tick: 104 }, { time: T(8), tick: 102 }], color: '#ffffff', width: 1, dash: 0 },
      { id: 'n', type: 'fan', points: [{ time: T(10), tick: 100 }, { time: T(16), tick: 106 }], color: '#ffffff', width: 1, dash: 0 },
      { id: 'r', type: 'rr', points: [{ time: T(20), tick: 102 }, { time: T(20), tick: 100 }, { time: T(20), tick: 106 }], color: '#ffffff', width: 1, dash: 0 },
      { id: 'v', type: 'vprange', points: [{ time: T(0), tick: 103 }, { time: T(5), tick: 101 }], color: '#ffffff', width: 1, dash: 0 },
    ]);
    c.selected = null; c.invalidate(); c.frame();
    const info = JSON.parse(c.canvas.dataset.drawings);
    // Projection from 102 by (104 − 100) × r: 102, 104.472, 106, 108.472, 112.472.
    assert.deepEqual(info.f.map(([r, t]) => [r, Math.round(t * 1000) / 1000]), [[0, 102], [0.618, 104.472], [1, 106], [1.618, 108.472], [2.618, 112.472]]);
    // Fan from 100 over 6 ticks: 102, 103, 104, 106 at bar 16.
    assert.deepEqual(info.n.map(([r, t]) => Math.round(t * 1e9) / 1e9), [102, 103, 104, 106]);
    // Reward / risk: long 102 / 100 / 106: risk 2 ticks = 0.50 = $25, reward 4 = 1.00 = $50, 2.0. Bars after 14:20 trade 100–104
    // (k % 5): bar 20 trades 100 at 14:20:01 → the stop (≤ 100) trades first, exact.
    assert.deepEqual([info.r.side, info.r.riskTicks, info.r.rewardTicks, info.r.ratio, info.r.riskValue, info.r.rewardValue, info.r.first, info.r.firstAt, info.r.exact], ['long', 2, 4, 2, 25, 50, 'stop', T(20) + 1e6, true]);
    // Box 14:00–14:05, 101–103: bars 0–4 trade 100, 101, 102, 103, 104 once each → rows 101, 102, 103 (1 each); POC the lowest, 101.
    assert.deepEqual([info.v.total, info.v.poc, info.v.rows.map(r => r[0])], [3, 101, [101, 102, 103]]);
    // Hits: the projection's box (from bar 2 to the right edge, ticks 102–112.47), a fan ray, an rr line, the box.
    assert.equal(c.hitDrawing(X(20), Y(108))?.drawing.id, 'f');
    assert.equal(c.hitDrawing(X(13), Y(101.5))?.drawing.id, 'n'); // the 1/2 ray reaches 101.5 at bar 13
    assert.equal(c.hitDrawing(X(22), Y(106))?.drawing.id, 'r');
    assert.equal(c.hitDrawing(X(3), Y(102))?.drawing.id, 'v');
  } finally { c.dispose(); }
});

test('drawing styles: saved, applied by copying, default per type for new drawings; zoom selection by hand', async () => {
  const { c, tools } = await chartOf();
  try {
    tools.saveStyle('Key level', { color: '#ff8800', width: 3, dash: 2, fill: 0.2, extend: true });
    assert.deepEqual(tools.styleNames(), ['Key level']);
    tools.setDefaultStyle('rect', 'Key level');
    const W = c.layout.plot.w, X = i => W - (29 - i) * 20 - 10;
    c.setTool('rect'); down(c, X(3), 100); move(c, X(6), 150); up(c);
    const r = c.config.drawings[0];
    assert.deepEqual([r.color, r.width, r.dash, r.fill, r.extend, r.style], ['#ff8800', 3, 2, 0.2, true, 'Key level']);
    // Applying a style copies its values; changing the style later leaves the drawing as it was.
    const t = tools.withStyle({ id: 'x', type: 'trend', points: [], color: '#000000', width: 1, dash: 0 }, 'Key level');
    tools.saveStyle('Key level', { color: '#00ff00', width: 1, dash: 0 });
    assert.deepEqual([t.color, t.width, t.extend, t.style], ['#ff8800', 3, true, 'Key level']);
    // Zoom selection from bar 10's left edge to bar 20's left edge (10 bars) and ticks 110 → 100: spacing = plot width / 10,
    // the box's right edge at the plot's right edge; 10 ticks fill the plot height.
    const x0 = X(10) - 10, x1 = X(20) - 10;
    c.zoomTo({ x0, y0: 100, x1, y1: 200 });
    assert.ok(close(c.view.spacing, W / 10)); assert.ok(close(c.x(19) + c.view.spacing / 2, W));
    assert.ok(close(c.view.top, 110) && close(c.view.tickPx, c.layout.plot.h / 10)); assert.equal(c.config.autoScale, false);
  } finally { c.dispose(); }
});

test('panel clipboard: copy, then paste on the same instrument, another (needs keep prices) and an off-grid one', async () => {
  installFakeDom();
  const tools = await import('../src/desk/panels/drawing-tools.ts');
  const ids = (() => { let n = 0; return () => 'p' + ++n; })();
  const d = [{ id: 'a', type: 'hray', points: [{ time: 5, tick: 26002 }], color: '#ff0000', width: 2, dash: 0 }];
  assert.equal(tools.copyDrawings(d, ES), true);
  assert.deepEqual(tools.incoming(tools.clipboardText(), ES, false, ids).drawings.map(x => [x.id, x.points]), [['p1', [{ time: 5, tick: 26002 }]]]);
  const NQ = { key: 'CME:NQZ6', exchange: 'CME', symbol: 'NQZ6', tickSize: 0.25 };
  const r = tools.incoming(tools.clipboardText(), NQ, false, ids);
  assert.deepEqual([r.drawings.length, r.needsKeepPrices, r.from.key], [0, true, 'CME:ESZ6']);
  assert.deepEqual(tools.incoming(tools.clipboardText(), NQ, true, ids).drawings[0].points, [{ time: 5, tick: 26002 }]);
  // 6500.50 on a 1.0 grid: not on the grid.
  assert.deepEqual(tools.incoming(tools.clipboardText(), { ...NQ, tickSize: 1 }, true, ids).problems, ['price 6500.5 is not on CME:NQZ6\'s tick grid (1): refused']);
  assert.deepEqual(tools.incoming(null, ES, false, ids).problems, ['nothing to paste']);
});
