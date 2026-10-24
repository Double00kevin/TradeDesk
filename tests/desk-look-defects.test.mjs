// fix/look-defects (October 24 visual acceptance review, docs/handoff/2026-10-24-fix-look-defects.md): library-study mark
// glyphs (▲ under the low for buying, ▼ over the high for selling — DEFINITIONS#delta-pct-highlight), the shared label space
// (overlapping labels moved or left out), the newest complete bar's forming-only marks drawn solid, TD Pace's events and
// values restarting together at a C7 gap, the MBO panel's swing-pool note, the DOM VP column's percent unit and the DOM /
// Time & Sales repaint on a theme change. Expected values are worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { tdPaceStudy } from '../src/core/ownflow.mjs';

const sd = await import('../src/desk/chart/study-defs.ts');
const { markGlyph, markTriangle, markShape, markPaths, fitLabelX, LabelSpace } = await import('../src/desk/chart/mark-labels.ts');
const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, description: 'E-mini S&P', type: 'future', currency: 'USD', pointValue: 50, display: '', root: 'ES', source: 'sim' };

// ---- 1. glyphs -------------------------------------------------------------------------------------------------------------

test('mark glyphs: low / bull under the price pointing up (▲), high / bear over it pointing down (▼)', () => {
  assert.deepEqual(['low', 'bull', 'high', 'bear'].map(k => markGlyph(k)), [{ above: false, points: 'up' }, { above: false, points: 'up' }, { above: true, points: 'down' }, { above: true, points: 'down' }]);
  // Canvas y grows downwards: ▲ has its apex (x) above the base; ▼ below it.
  assert.deepEqual(markTriangle(50, 100, 'low'), [[50, 95], [45, 103], [55, 103]]);
  assert.deepEqual(markTriangle(50, 100, 'high'), [[50, 105], [45, 97], [55, 97]]);
});

/** A chart on `trades` ([iso, tick, size, side]) with `studies`; its context records paths (with fill / stroke) and texts. */
async function chartOf(trades, studies, { panes = [], width = 900, spacing = 40 } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(64); for (const [iso, tick, size, side] of trades) tape.push(us(iso), tick, size, side, 0);
  const root = doc.createElement('div'); root.clientWidth = width; root.clientHeight = 600; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes, profiles: [], studies, autoScale: false, scaleView: { top: 130, tickPx: 10 } }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: ES, sessionStart: us('2026-10-07T13:00:00Z'), tape, ready: true, version: 1 });
  const rec = { paths: [], texts: [], ops: [] }; let path = [];
  c.ctx = new Proxy(c.ctx, { get: (o, k) => k === 'beginPath' ? () => { path = []; } : k === 'moveTo' || k === 'lineTo' ? (x, y) => path.push([x, y])
    : k === 'fill' ? () => { rec.paths.push({ path, how: 'fill', style: o.fillStyle }); rec.ops.push({ op: 'fill', path }); } : k === 'stroke' ? () => { rec.paths.push({ path, how: 'stroke', style: o.strokeStyle }); rec.ops.push({ op: 'stroke', path }); }
    : k === 'fillRect' ? (x, y, w, h) => rec.ops.push({ op: 'fillRect', x, y, w, h, style: o.fillStyle })
    : k === 'fillText' ? (s, x, y) => { rec.texts.push({ s: String(s), x, y, baseline: o.textBaseline }); rec.ops.push({ op: 'fillText', s: String(s), x, y }); } : k === 'measureText' ? s => ({ width: String(s).length * 5 }) : o[k],
  set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame(); c.view.spacing = spacing; c.view.rightIndex = c.bars.length - 1; c.view.follow = false;
  const draw = () => { rec.paths.length = 0; rec.texts.length = 0; rec.ops.length = 0; c.invalidate(); c.frame(); return rec; };
  return { c, draw };
}
/** The chart-colour outline each glyph is first stroked with (mark-labels.ts GLYPH_HALO_ALPHA; Deep Dark chart colour 13,13,13). */
const HALO = 'rgba(13,13,13,0.9)';
/** The triangle drawn centred on x (three points spanning x − 5 … x + 5), its outline left out. */
const triangleAt = (rec, x) => rec.paths.filter(p => p.style !== HALO).filter(p => p.path.length === 3 && Math.abs(Math.min(...p.path.map(q => q[0])) - (x - 5)) < 1e-6 && Math.abs(Math.max(...p.path.map(q => q[0])) - (x + 5)) < 1e-6);

test('Delta % Highlight on the chart: the buying bar gets ▲ under its low, the selling bar ▼ over its high', async t => {
  // 14:00 bar: buy 30 @100, sell 10 @98 → Δ% +50 (low 98). 14:01: sell 30 @104, buy 10 @106 → −50 (high 106). 14:02: 10 / 10 → 0.
  const trades = [['2026-10-07T14:00:01Z', 100, 30, 1], ['2026-10-07T14:00:02Z', 98, 10, -1], ['2026-10-07T14:01:01Z', 104, 30, -1], ['2026-10-07T14:01:02Z', 106, 10, 1],
    ['2026-10-07T14:02:01Z', 102, 10, 1], ['2026-10-07T14:02:02Z', 101, 10, -1]];
  const { c, draw } = await chartOf(trades, [{ id: 'dp', type: 'lib:tddeltapct', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tddeltapct'].defaults, threshold: 25 } }], { panes: [{ study: 'study:dp', height: 0.15 }] });
  t.after(() => c.dispose());
  const rec = draw(), m = c.studyValues().dp.values._marks;
  assert.deepEqual(m.map(x => [x.index, x.kind, x.tick, x.label]), [[0, 'low', 98, '+50%'], [1, 'high', 106, '-50%']]);
  const buy = triangleAt(rec, c.x(0)), sell = triangleAt(rec, c.x(1));
  assert.equal(buy.length, 1); assert.equal(sell.length, 1);
  const apex = p => p.path[0]; // markTriangle's first point is the apex
  // Buying: every point below the low's y; apex above the base (pointing up at the bar).
  assert.ok(buy[0].path.every(q => q[1] > c.y(98)), 'under the low'); assert.ok(apex(buy[0])[1] < buy[0].path[1][1], 'points up (▲)');
  assert.ok(sell[0].path.every(q => q[1] < c.y(106)), 'over the high'); assert.ok(apex(sell[0])[1] > sell[0].path[1][1], 'points down (▼)');
  assert.deepEqual([buy[0].how, sell[0].how], ['fill', 'fill']);
});

// ---- 3d. the newest complete bar ----------------------------------------------------------------------------------------

test('On Candle Stats: the newest bar\'s mark is hollow while it forms and solid once the chart shows it complete (forming-only marks)', async t => {
  // Bars 14:00 and 14:01 (newest). Clock 14:01:30 → forming → hollow (stroke); clock 14:02:00 → complete → filled. The study's
  // output is unchanged (confirmed false on the newest bar: "confirmed once a later bar exists"); only the drawing follows the clock.
  const trades = [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:01:01Z', 101, 7, -1]];
  const { c, draw } = await chartOf(trades, [{ id: 'cs', type: 'lib:tdcandlestats', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdcandlestats'].defaults } }]);
  t.after(() => c.dispose());
  c.clock = () => us('2026-10-07T14:01:30Z'); let rec = draw();
  assert.equal(c.studyValues().cs.values._marks.at(-1).confirmed, false);
  assert.deepEqual(triangleAt(rec, c.x(1)).map(p => p.how), ['stroke']); assert.deepEqual(triangleAt(rec, c.x(0)).map(p => p.how), ['fill']);
  c.clock = () => us('2026-10-07T14:02:00Z'); rec = draw();
  assert.deepEqual(triangleAt(rec, c.x(1)).map(p => p.how), ['fill']);
  assert.equal(c.studyValues().cs.values._marks.at(-1).confirmed, false, 'study output unchanged');
  // A study whose provisional marks are not forming-only (Swing Point's "?" on the newest bar) stays hollow at the same clock.
  const sp = await chartOf([0, 1, 2, 3, 4].map(i => ['2026-10-07T14:0' + i + ':01Z', 100 + i, 1, 1]), [{ id: 'sw', type: 'lib:swing', enabled: true, settings: { ...sd.STUDY_DEFS['lib:swing'].defaults } }]);
  t.after(() => sp.c.dispose());
  sp.c.clock = () => us('2026-10-07T14:05:00Z'); const r2 = sp.draw(), prov = sp.c.studyValues().sw.values._marks.filter(m => m.confirmed === false && m.index === 4);
  assert.equal(prov.length, 1); assert.deepEqual(triangleAt(r2, sp.c.x(4)).map(p => p.how), ['stroke']);
});

// ---- 2 / 3e. label space ------------------------------------------------------------------------------------------------

test('label space: a taken place moves the label by whole lines away from its bar, then leaves it out', () => {
  const s = new LabelSpace();
  assert.equal(s.place(0, 100, 50, 11, -1), 100);
  assert.equal(s.place(10, 100, 50, 11, -1), 89); // one line up
  assert.equal(s.place(20, 100, 50, 11, -1), 78); // two lines up
  assert.equal(s.place(30, 100, 50, 11, -1), null); // every place taken: left out
  assert.equal(s.place(30, 100, 50, 11, 1), 111); // downwards (a mark under its bar) is free
  assert.equal(s.place(60, 100, 50, 11, -1), 100); // x 60 … 110 at y 100 … 111 touches no box (0 … 50 ends at x 50; the 89 and 111 rows only meet its edges)
  assert.deepEqual([s.placed, s.hidden], [5, 1]);
});

test('chart: labels of library marks never overlap; the newest keep their places, the rest move or are left out (counted)', async t => {
  // 30 one-minute bars, each high 110 → On Candle Stats labels "V 1 · Δ +1" (10 chars = 50 px) at 8 px spacing: they collide.
  const trades = [...Array(30).keys()].map(i => ['2026-10-07T14:' + String(i).padStart(2, '0') + ':01Z', 110, 1, 1]);
  const { c, draw } = await chartOf(trades, [{ id: 'cs', type: 'lib:tdcandlestats', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdcandlestats'].defaults } }], { spacing: 8 });
  t.after(() => c.dispose());
  const rec = draw(), labels = rec.texts.filter(x => x.s.startsWith('V 1')), info = JSON.parse(c.canvas.dataset.marklabels_cs);
  assert.equal(labels.length, info.placed); assert.equal(info.placed + info.hidden, 30); assert.ok(info.hidden > 0, 'some left out at this zoom');
  const box = l => ({ x: l.x, y: l.y - 5.5, w: l.s.length * 5, h: 11 });
  for (let i = 0; i < labels.length; i++) for (let j = i + 1; j < labels.length; j++) {
    const a = box(labels[i]), b = box(labels[j]);
    assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), 'labels ' + i + ' and ' + j + ' overlap');
  }
  // The newest bar sits at x 830 of an 834 px plot, so its label (50 px) goes on the left of its glyph (830 − 7 − 50 = 773)
  // instead of past the price axis. There, at its glyph's height (8 px over the high), it would lie over bar 28's ▼ (x 822 ± 5,
  // y − 3 … y + 5): glyphs are obstacles (round 3 review), so the newest label — placed first — moves one line (11 px) up.
  assert.equal(c.layout.plot.w, 834); assert.equal(c.x(29), 830);
  assert.ok(labels.some(l => l.x === c.x(29) - 7 - 50 && Math.abs(l.y - (c.y(110) - 8 - 11)) < 1e-6), 'newest label one line over the neighbouring glyph');
  assert.ok(labels.every(l => l.x >= 0 && l.x + l.s.length * 5 <= c.layout.plot.w), 'every label inside the plot');
  // Zoomed in (60 px per bar, 10 bars in view): every visible label fits.
  c.view.spacing = 60; const r2 = draw(), i2 = JSON.parse(c.canvas.dataset.marklabels_cs);
  assert.equal(i2.hidden, 0); assert.ok(r2.texts.filter(x => x.s.startsWith('V 1')).length >= 10);
});

// ---- fix/look-glyphs-labels: TD Pace glyphs on the bar; labels inside the plot and over the candles ------------------------

test('glyph shapes: a mark\'s own glyph (◇ diamond / ✕ cross) is drawn on the bar; without one the ▲ / ▼ triangle', () => {
  assert.deepEqual([{ kind: 'low' }, { kind: 'high' }, { kind: 'high', glyph: 'diamond' }, { kind: 'low', glyph: 'cross' }, { kind: 'low', glyph: 'star' }].map(markShape), ['triangle', 'triangle', 'diamond', 'cross', 'triangle']);
  assert.deepEqual(markPaths(50, 100, { kind: 'high', glyph: 'diamond' }), { shape: 'diamond', runs: [[[50, 95], [55, 100], [50, 105], [45, 100]]] });
  assert.deepEqual(markPaths(50, 100, { kind: 'low', glyph: 'cross' }), { shape: 'cross', runs: [[[46, 96], [54, 104]], [[46, 104], [54, 96]]] });
  assert.deepEqual(markPaths(50, 100, { kind: 'low' }), { shape: 'triangle', runs: [markTriangle(50, 100, 'low')] });
});

test('label x inside the plot: as given when it fits; else on the other side of its glyph; else flush with the right edge', () => {
  // Plot 834 px, pad 2 → a label must end by x 832.
  assert.equal(fitLabelX(700, 50, 834), 700); // 700 … 750
  assert.equal(fitLabelX(800, 50, 834, 830 - 7 - 50), 773); // 800 … 850 crosses the axis → left of the glyph at 830
  assert.equal(fitLabelX(822, 225, 834), 607); // a zone's label (no other side): shifted left to end at 832
  assert.equal(fitLabelX(-20, 50, 834, null), 2); // never left of the plot
  assert.equal(fitLabelX(10, 900, 834), 2); // wider than the plot: starts at the left edge
  // The label space keeps nudged boxes inside the plot's height.
  const s = new LabelSpace({ w: 834, h: 100 });
  assert.equal(s.place(0, -4, 50, 11, -1), 0); // above the top → at the top
  assert.equal(s.place(0, 95, 50, 11, 1), 89); // below the bottom → at the bottom
  assert.deepEqual(s.add('x', 100, 40, 5, 11, 1, '#fff'), 40); assert.deepEqual(s.queue, [{ text: 'x', x: 100, y: 40, w: 5, h: 11, color: '#fff' }]);
});

/** DEFINITIONS#td-pace validation (tests/desk-own-studies-step11a.test.mjs paceFixture), at T = 15:00:00: baseline 20/s, burst before T, slowdown at T + 30 s. */
function paceTrades(T) {
  const S = 1e6, rows = [];
  for (let s = -2400; s <= -11; s++) rows.push([T + s * S + 0.5 * S, 5009, 20, s % 2 ? 1 : -1]);
  rows.push([T - 15 * S + 0.2 * S, 5009, 50, 1]); rows.sort((a, b) => a[0] - b[0]);
  rows.push([T - 0.5 * S, 5009, 70, -1], [T - 0.4 * S, 5010, 200, 1], [T - 0.3 * S, 5011, 150, 1], [T - 0.25 * S, 5011, 30, 0], [T - 0.2 * S, 5012, 30, 1]);
  const after = j => j < 20 ? 20 : j < 28 ? 16 : j === 28 ? 12 : j === 29 ? 0 : 20;
  for (let j = 0; j < 40; j++) if (after(j)) rows.push([T + j * S + 0.5 * S, 5010, after(j), j % 2 ? 1 : -1]);
  return rows.map(([t, k, n, sd]) => [new Date(t / 1000).toISOString(), k, n, sd]);
}

test('TD Pace on the chart: the slowdown is a ◇ and the exhaustion a ✕ on the bar itself (labels off), the acceleration a ▲', async t => {
  // Validation example: buy acceleration at T (the 15:00 bar, ▲ under its low); slowdown and exhaustion at T + 30 s (the same
  // bar, over its high: ◇ 8 px over it, ✕ stacked 12 px further out). With the study's labels off nothing but the glyphs tells them apart.
  const T = us('2026-10-07T15:00:00Z');
  const { c, draw } = await chartOf(paceTrades(T), [{ id: 'tp', type: 'lib:tdpace', enabled: true, labels: false, settings: { ...sd.STUDY_DEFS['lib:tdpace'].defaults } }], { panes: [{ study: 'study:tp', height: 0.15 }] });
  t.after(() => c.dispose());
  const rec = draw(), m = c.studyValues().tp.values._marks, i = c.bars.findLastIndex(b => b.start <= T);
  assert.deepEqual(m.map(x => [x.index, x.kind, x.glyph ?? null, x.label.slice(0, 2)]), [[i, 'low', null, '▲ '], [i, 'high', 'diamond', '◇ '], [i, 'high', 'cross', '✕ ']]);
  assert.deepEqual(c.studyMarks().find(s => s.id === 'tp').marks.map(x => x.glyph), ['triangle', 'diamond', 'cross']);
  const x = c.x(i), hi = c.y(c.bars[i].high), near = (p, q) => Math.abs(p - q) < 1e-6;
  const tri = triangleAt(rec, x), dia = rec.paths.filter(p => p.how === 'stroke' && p.style !== HALO && p.path.length === 4 && near(p.path[0][0], x) && near(p.path[1][0], x + 5) && near(p.path[3][0], x - 5));
  const crs = rec.paths.filter(p => p.how === 'stroke' && p.style !== HALO && p.path.length === 4 && near(p.path[0][0], x - 4) && near(p.path[1][0], x + 4) && near(p.path[0][1], p.path[3][1]));
  assert.equal(tri.length, 1, 'one triangle (the acceleration)'); assert.ok(tri[0].path.every(q => q[1] > c.y(m[0].tick)), '▲ under its price (the window\'s extreme)'); assert.ok(tri[0].path[0][1] < tri[0].path[1][1], 'points up');
  assert.equal(dia.length, 1, 'the slowdown is a diamond'); assert.ok(near(dia[0].path[1][1], hi - 8), '◇ centred 8 px over the high');
  assert.equal(crs.length, 1, 'the exhaustion is a cross'); assert.ok(near((crs[0].path[0][1] + crs[0].path[1][1]) / 2, hi - 20), '✕ stacked 12 px further out');
  assert.equal(rec.texts.filter(x => /pace|slowdown|exhaustion/.test(x.s)).length, 0, 'labels off');
});

test('corrections (C6) keep a mark\'s glyph: ◇ and ✕ on one bar and side are two marks; a withdrawn one comes back with its glyph', async () => {
  const { confirmedSnapshot, diffSnapshots, applyRevisions } = await import('../src/desk/chart/revisions.ts');
  const starts = [0, 60, 120], dia = { index: 1, known: 1, tick: 106, kind: 'high', glyph: 'diamond', label: '◇ slowdown 0.70×' }, crs = { ...dia, glyph: 'cross', label: '✕ exhaustion 0.70×' };
  const before = confirmedSnapshot({ _marks: [dia, crs] }, starts, 1), after = confirmedSnapshot({ _marks: [dia] }, starts, 2);
  assert.equal(before.marks.size, 2, 'both tracked (not one key for the bar and side)');
  const rev = diffSnapshots(before, after), out = applyRevisions({ _marks: [dia] }, starts, rev)._marks;
  assert.deepEqual(out.map(m => [m.glyph, !!m.withdrawn]), [['diamond', false], ['cross', true]]);
});

test('TD Wall label: the absorbed ratio as a percent and the end state (DEFINITIONS#td-wall variant "pulled")', async () => {
  // Bid side best-10 median 40 → threshold 200; 260 at 5000 from 0 s (confirmed 10 s); 20 sold into it at 11.5 s, then 260 → 40
  // at 11.75 s → pulled (on displayed sizes: "(MBP)"). Absorbed 20 / 260 = 7.7 % → "8%".
  const { computeStudy } = await import('../src/core/studylib.mjs');
  const S = 1e6, T = 36000 * S, Tms = T / 1000, cols = [];
  for (let ms = Tms; ms <= Tms + 25000; ms += 250) {
    const s = (ms - Tms) / 1000, r = [5002, 40, 0, 5001, 40, 0, 5000, s < 11.75 ? 260 : 40, 0]; for (let k = 4999; k >= 4990; k--) r.push(k, 40, 0); for (let k = 5005; k <= 5014; k++) r.push(k, 0, 40);
    cols.push({ t: ms, k: 1, r, e: 10 });
  }
  const tape = new Tape(64), rows = [[T + 11.5 * S, 5000, 20, -1]]; for (let k = 0; k <= 52; k++) rows.push([T + k * 0.5 * S + 0.1 * S, 5005, 1, 1]);
  for (const r of rows.sort((a, b) => a[0] - b[0])) tape.push(...r, 0);
  const market = { tape, fine: cols, fineBase: 0, coarse: [], coarseBase: 0, signals: new Map(), mboState: 'empty', inst: { exchange: 'CME', source: 'rithmic' }, resets: 1 };
  const v = computeStudy('tdwall', [{ start: T, first: 0, last: 0, open: 5005, high: 5005, low: 5000, close: 5005, volume: 74 }], { market });
  const bid = v._zones.filter(z => z.kind === 'bull');
  assert.equal(bid.length, 1);
  assert.match(bid[0].label, /^bid wall 260 · absorbed 8% · pulled( \([A-Za-z ]+\))? · thr 200$/);
});

test('labels stay inside the plot and are drawn over the candles on a background (TD Wall band at the right edge, Delta % over the next candle)', async t => {
  // Bars (1 min, 20 px apart): 0 Δ +50 % (buy 30 @100, sell 10 @98); 1 Δ −50 % (sell 30 @104, buy 10 @106: high 106); 2 opens 105
  // and closes 110 (body 105 … 110, Δ 0); 3 … 5 balanced. Bar 1's "-50%" label (20 px) starts 7 px right of its ▼, 8 px over 106 —
  // over bar 2's body (x(2) ± 7.2). A TD Wall band from bar 5 (the newest, x 824 of an 834 px plot) carries a 51-character label (255 px).
  const trades = [['2026-10-07T14:00:01Z', 100, 30, 1], ['2026-10-07T14:00:02Z', 98, 10, -1], ['2026-10-07T14:01:01Z', 104, 30, -1], ['2026-10-07T14:01:02Z', 106, 10, 1],
    ['2026-10-07T14:02:01Z', 105, 10, 1], ['2026-10-07T14:02:02Z', 110, 10, -1]];
  for (const m of [3, 4, 5]) trades.push(['2026-10-07T14:0' + m + ':01Z', 107, 10, 1], ['2026-10-07T14:0' + m + ':02Z', 108, 10, -1]);
  const { c, draw } = await chartOf(trades, [{ id: 'dp', type: 'lib:tddeltapct', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tddeltapct'].defaults, threshold: 25 } }], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 20 });
  t.after(() => c.dispose());
  const wall = 'bid wall 579 · absorbed 0% · pulled (mbo) · thr 200', real = c.studyValues.bind(c);
  c.studyValues = () => { const v = real(); return { ...v, dp: { ...v.dp, values: { ...v.dp.values, _zones: [{ from: 5, to: null, top: 108, bottom: 108, kind: 'bull', filled: true, known: 5, weight: 1.3, label: wall }] } } }; };
  const rec = draw(), W = c.layout.plot.w;
  assert.deepEqual([W, c.bars.length, c.x(5)], [834, 6, 824]);
  assert.deepEqual(c.studyValues().dp.values._marks.map(m => [m.index, m.label]), [[0, '+50%'], [1, '-50%']]);
  const txt = s => rec.ops.findIndex(o => o.op === 'fillText' && o.s === s), at = s => rec.ops[txt(s)];
  // (a) Inside the plot: the wall label, whole, ends by x 832 (it would start at 816 = 824 − 10 + 2 and run to 1071, under the price axis).
  assert.ok(txt(wall) >= 0, 'the whole wall label is drawn'); assert.equal(at(wall).x, 834 - 2 - wall.length * 5);
  for (const o of rec.ops.filter(o => o.op === 'fillText' && (o.s === wall || /%$/.test(o.s)))) assert.ok(o.x >= 0 && o.x + o.s.length * 5 <= W, o.s + ' inside the plot');
  // (b) Over the candles: bar 2's body is drawn before the "-50%" label, which sits over it on a background of the chart colour.
  const sp = 20, bw = Math.max(1, Math.min(sp * 0.72, sp - 1)), body2 = rec.ops.findIndex(o => o.op === 'fillRect' && o.x === Math.round(c.x(2) - bw / 2) && o.w === Math.round(bw));
  const lab = at('-50%');
  assert.ok(body2 >= 0, 'bar 2 body drawn'); assert.ok(txt('-50%') > body2, 'the label after (over) the next candle');
  assert.equal(lab.x, c.x(1) + 7); assert.ok(lab.x + 20 > Math.round(c.x(2) - bw / 2), 'the label reaches over bar 2\'s body');
  const bodyRect = rec.ops[body2], ly = lab.y; assert.ok(ly > bodyRect.y && ly < bodyRect.y + bodyRect.h, 'at a height inside bar 2\'s body');
  for (const s of [wall, '-50%', '+50%']) {
    const bg = rec.ops[txt(s) - 1];
    assert.equal(bg.op, 'fillRect', s + ': a background right before it'); assert.match(String(bg.style), /^rgba\(13,13,13,0\.82\)$/);
    assert.ok(bg.x <= at(s).x && bg.x + bg.w >= at(s).x + s.length * 5, s + ': the background covers the text');
  }
  // Every label comes after every candle body and wick of the price plot (nothing of the price series is drawn over a label;
  // the Delta % histogram in the lower pane, below the plot, is drawn later and is not counted).
  const H = c.layout.plot.h, lastCandle = Math.max(...c.bars.map((_, i) => rec.ops.findLastIndex(o => o.op === 'fillRect' && Math.abs(o.x + o.w / 2 - c.x(i)) <= 1 && o.y + o.h <= H && o.style !== 'rgba(13,13,13,0.82)')));
  assert.ok(lastCandle >= body2);
  assert.ok([wall, '-50%', '+50%'].every(s => txt(s) > lastCandle));
});

// ---- 2. TD Pace: events and values restart together at a gap -------------------------------------------------------------

test('TD Pace at a C7 gap: no event and no intensity during the 10-minute warm-up after it; earlier events keep their pre-gap baseline', () => {
  // Steady 20 contracts/s (alternating sides) from T − 2400 s to T + 60 s, plus buy bursts of 400 at T − 1000 s, T − 600 s and T.
  // Heat columns every 2 s with a hole (T − 900 s, T − 780 s): a C7 gap. Baseline 30 min, minimum 10 min of samples:
  // ready from T − 1800 s; restarted at the gap, ready again only from T − 780 + 10 + 600 = T − 170 s.
  // Burst window (10 s): 9 × 20 + 20 + 400 = 600 → r 60, b 20, I 3.0 ≥ 2, r(t − 10 s) 20 → rise ok, P = 410 / 590 ≥ 0.3 → acceleration.
  // So: T − 1000 → event (b 20.0); T − 600 → inside the warm-up: none; T → event.
  const S = 1e6, T = us('2026-10-07T15:00:00Z'), tape = new Tape(64);
  for (let s = -2400; s <= 60; s++) { tape.push(T + s * S + 0.5 * S, 5000, 20, s % 2 ? 1 : -1, 0); if (s === -1000 || s === -600 || s === 0) tape.push(T + s * S + 0.6 * S, 5001, 400, 1, 0); }
  const coarse = []; for (let ms = (T - 2400 * S) / 1000; ms <= (T + 60 * S) / 1000; ms += 2000) if (!(ms > (T - 900 * S) / 1000 && ms < (T - 780 * S) / 1000)) coarse.push({ t: ms, e: 3 });
  const bars = []; for (let s = -2400; s <= 60; s += 60) bars.push({ start: T + s * S, high: 5001, low: 5000 });
  const market = { inst: ES, tape, coarse, coarseBase: 0, resets: 0 };
  const v = tdPaceStudy({ bars, p: {}, market }), barOf = us0 => bars.findLastIndex(b => b.start <= us0);
  const acc = v._marks.filter(m => /pace/.test(m.label));
  assert.deepEqual(acc.map(m => m.index), [barOf(T - 1000 * S), barOf(T)]);
  assert.match(acc[0].label, /^▲ pace 3\.0× \(b 20\.0\/s/); assert.equal(acc[0].kind, 'low'); // buying: ▲ under the bar
  // Intensity per bar: null on every bar wholly inside the warm-up (T − 780 s … T − 170 s), a value before the gap and after it.
  for (let i = barOf(T - 770 * S); i < barOf(T - 170 * S); i++) assert.equal(v.I[i], null, 'bar ' + i + ' inside the warm-up');
  assert.notEqual(v.I[barOf(T - 1000 * S)], null); assert.notEqual(v.I[barOf(T)], null);
  // Without the hole the T − 600 s burst is an event too (the warm-up is what suppresses it).
  const full = []; for (let ms = (T - 2400 * S) / 1000; ms <= (T + 60 * S) / 1000; ms += 2000) full.push({ t: ms, e: 3 });
  const nog = tdPaceStudy({ bars, p: {}, market: { inst: ES, tape, coarse: full, coarseBase: 0, resets: 0 } });
  assert.deepEqual(nog._marks.filter(m => /pace/.test(m.label)).map(m => m.index), [barOf(T - 1000 * S), barOf(T - 600 * S), barOf(T)]);
});

// ---- 3a. Stop Spotter pools note -----------------------------------------------------------------------------------------

test('MBO Stop Spotter: the pools note names the chart used and any other linked bar types; it follows a changed linked chart', async t => {
  const { swingPoolsNote, linkedChartSpecs } = await import('../src/desk/panels/mbo-panel.ts');
  const m1 = { kind: 'time', seconds: 60 }, m5 = { kind: 'time', seconds: 300 };
  assert.match(swingPoolsNote([m1]), /^Swing-point pools from the linked chart's 1m bars \(rebuilt/);
  assert.match(swingPoolsNote([m5, m1]), /^Swing-point pools from the linked chart's 5m bars \(the first chart of this market in the link group; also linked: 1m\)/);
  assert.match(swingPoolsNote([m1, m1]), /1m bars \(rebuilt/); // the same bar type twice: nothing to add
  assert.match(swingPoolsNote([]), /^Swing-point pools off/);
  const chart = (spec, link = 'blue', marketId = 'sim|CME:ESZ6') => ({ kind: 'chart', state: () => ({ link, marketId, config: { spec } }) });
  assert.deepEqual(linkedChartSpecs([chart(m5), chart(m1, 'red'), chart(m1), chart(m1, 'blue', 'x')], 'blue', 'sim|CME:ESZ6'), [m5, m1]);
  // The panel: signals unchanged (a paused replay), the linked chart switched 5m → 1m → the note re-renders.
  const { doc, win } = installFakeDom(); void win;
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(64); tape.push(us('2026-10-07T07:00:10Z'), 20000, 1, 1, 0);
  const store = new MarketStore('sim|CME:ESZ6');
  store.snapshot({ inst: ES, source: 'sim', tapeLength: tape.length, tape: tape.encode(), tapeNotes: {}, book: { bids: [], asks: [], state: 'ready' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'empty' },
    heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: us('2026-10-06T22:00:00Z'), signals: [] });
  let spec = m5; const panels = new Map([['c', { kind: 'chart', state: () => ({ link: 'blue', marketId: store.id, config: { spec } }) }]]);
  const { createMboPanel } = await import('../src/desk/panels/mbo-panel.ts');
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn({}); return () => {}; }, status: {} }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null,
    conn: { request: async () => ({ orders: [] }) }, workspace: { panels } };
  const p = createMboPanel(ctx, { marketId: store.id, link: 'blue' }, doc, () => {}); t.after(() => p.dispose());
  const box = p.element.querySelector('.mbo-signals');
  assert.match(JSON.parse(box.dataset.swingPools).note, /5m bars/);
  spec = m1; await new Promise(r => setTimeout(r, 1100));
  assert.match(JSON.parse(box.dataset.swingPools).note, /1m bars/);
});

// ---- 3b / 3c. DOM VP unit and theme repaint ------------------------------------------------------------------------------

async function domPanel(t, state) {
  const { win, doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(64); tape.push(us('2026-10-07T14:00:00Z'), 20004, 3, 1, 0); tape.push(us('2026-10-07T14:00:05Z'), 20003, 1, -1, 0);
  const C = us('2026-10-07T14:00:30Z'), store = new MarketStore('replay-1|CME:ESZ6');
  store.snapshot({ inst: ES, source: 'sim', tapeLength: tape.length, tape: tape.encode(), tapeNotes: {}, book: { bids: [[20003, 10, 4]], asks: [[20005, 12, 3]], state: 'ready' }, bbo: { bid: 20003, bidSize: 10, ask: 20005, askSize: 12 },
    stats: {}, mbo: { levels: [], state: 'empty' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: us('2026-10-06T22:00:00Z'), signals: [], at: { lines: 2, clockUs: C } });
  const { createDomPanel } = await import('../src/desk/panels/dom-panel.ts');
  const status = { replays: [{ group: 'replay-1', clockUs: C, state: 'paused' }], markets: [], sources: {} };
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn(status); return () => {}; }, status }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null,
    replayOf: id => id?.startsWith('replay-') ? status.replays[0] : null, conn: { request: async () => ({ orders: [] }) } };
  const p = createDomPanel(ctx, { marketId: store.id, ...state }, doc, () => {}); t.after(() => p.dispose());
  doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.dom-canvas'); canvas.clientWidth = 400; canvas.clientHeight = 300;
  const rec = { texts: [], rects: [] };
  canvas._ctx = new Proxy({}, { get: (o, k) => k === 'fillText' ? s => rec.texts.push(String(s)) : k === 'fillRect' ? (x, y, w, h) => rec.rects.push({ x, y, w, h, style: o.fillStyle }) : k === 'measureText' ? () => ({ width: 7 }) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const frame = () => { rec.texts.length = 0; rec.rects.length = 0; win.runFrames(); return rec; };
  return { p, frame };
}

test('DOM VP column: the unit line says "% session" in percent units and "exec ct" in contracts', async t => {
  let x = await domPanel(t, { columns: ['price', 'volume'], volume: { unit: 'percent' } }), r = x.frame();
  assert.ok(r.texts.includes('% session') && !r.texts.includes('exec ct'), r.texts.slice(0, 12).join('|'));
  assert.ok(r.texts.includes('75.0%')); // 20004: 3 of 4 contracts
  x = await domPanel(t, { columns: ['price', 'volume'] }); r = x.frame();
  assert.ok(r.texts.includes('exec ct') && !r.texts.includes('% session'));
});

test('DOM: a theme change repaints the ladder with the new theme on a paused replay (no data change)', async t => {
  const x = await domPanel(t, { columns: ['bid', 'price', 'ask'] });
  const { applyTheme: apply, DEEP_DARK, HIGH_CONTRAST } = await import('../src/desk/theme.ts');
  const page = { documentElement: { style: { setProperty() {} }, dataset: {} } }, applyTheme = th => apply(th, page);
  applyTheme(DEEP_DARK); t.after(() => applyTheme(DEEP_DARK));
  let r = x.frame(); assert.equal(r.rects[0].style, DEEP_DARK.panelBg);
  r = x.frame(); assert.equal(r.rects.length, 0, 'nothing changed: no repaint');
  applyTheme(HIGH_CONTRAST); r = x.frame();
  assert.ok(r.rects.length > 0, 'repainted'); assert.equal(r.rects[0].style, '#000000');
});

// ---- fix/confluence-status-pace-z (round 3 review, 2026-10-23 replay) -------------------------------------------------------

/**
 * One RTH session (CME ES: 13:30 UTC, initial balance 60 min). 13:30: 10 bought and 10 sold at 30705 (7676.25); 13:31: 10 at
 * 30706. Levels at bar 0: IB H = IB L = VWAP = dPOC = 30705 → one cluster, 4 source types, price 30705 (7676.25), provisional.
 * Bar 1: IB H 30706, IB L 30705, VWAP 30705.33, dPOC 30705 → score 4, price round(30705.33) = 30705. After the IB (14:31): 1000 at
 * 30800 → VWAP 30797.2 and dPOC 30800 (two types), IB H / L 30706 / 30705 (two types): no cluster → count 0, the rest null.
 */
const confluenceTrades = (late = true) => [['2026-10-07T13:30:01Z', 30705, 10, 1], ['2026-10-07T13:30:02Z', 30705, 10, -1], ['2026-10-07T13:31:01Z', 30706, 10, 1],
  ...(late ? [['2026-10-07T14:31:01Z', 30800, 1000, 1], ['2026-10-07T14:32:01Z', 30800, 10, -1]] : [])];

test('Confluence Identifier pane: the status line reads one bar — no band at the newest bar reads "— / — / 0 / —"; prices in tick decimals; text on a background', async t => {
  const cf = { id: 'cf', type: 'lib:tdconfluence', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdconfluence'].defaults, place: 'pane' } };
  const { c, draw } = await chartOf(confluenceTrades(), [cf], { panes: [{ study: 'study:cf', height: 0.2 }], spacing: 20 });
  t.after(() => c.dispose());
  let rec = draw(); const v = c.studyValues().cf.values;
  assert.deepEqual([v.price, v.score, v.count, v.confirmed], [[30705, 30705, null, null], [4, 4, null, null], [1, 1, 0, 0], [0, 0, null, null]]);
  const status = r => r.texts.find(x => x.s.startsWith('Confluence Identifier'));
  // Newest bar (14:32): no cluster → every output read at that bar: price, score, confirmed none; count 0.
  assert.match(status(rec).s, / · — \/ — \/ 0 \/ —$/);
  assert.equal(c.canvas.dataset.pane_cf, '||0|');
  // The keyboard cursor on bar 1 (a cluster): 7676.25 (not "7676"), score 4, count 1, provisional 0.
  c.barCursor(1); rec = draw();
  assert.match(status(rec).s, / · 7676\.25 \/ 4 \/ 1 \/ 0\.00$/);
  // Escape: back to the newest bar.
  c.kbCursor = null; rec = draw(); assert.match(status(rec).s, / · — \/ — \/ 0 \/ —$/);
  // Readable over the pane's own line: a background of the chart colour right before the text, covering it, drawn after the line.
  const ti = rec.ops.findIndex(o => o.op === 'fillText' && o.s.startsWith('Confluence Identifier')), bg = rec.ops[ti - 1], txt = rec.ops[ti];
  assert.equal(bg.op, 'fillRect'); assert.match(String(bg.style), /^rgba\(13,13,13,0\.82\)$/);
  assert.ok(bg.x <= txt.x && bg.x + bg.w >= txt.x + txt.s.length * 5 && bg.y <= txt.y && bg.y + bg.h >= txt.y + 11, 'the background covers the text');
  const pane = c.layout.panes[0], lineOps = rec.ops.map((o, i) => [o, i]).filter(([o]) => o.op === 'stroke' && o.path.length > 1 && o.path.every(q => q[1] >= pane.y && q[1] <= pane.y + pane.h));
  assert.ok(lineOps.length > 0 && lineOps.every(([, i]) => i < ti), 'the plotted lines are drawn before (under) the status text');
});

test('Confluence Identifier on the price pane: no "Strongest confluence" value label when the newest bar has no band; its price in tick decimals when it has one', async t => {
  const cf = () => ({ id: 'cf', type: 'lib:tdconfluence', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdconfluence'].defaults } });
  const late = await chartOf(confluenceTrades(), [cf()], { spacing: 20 }); t.after(() => late.c.dispose());
  let rec = late.draw();
  assert.equal(rec.texts.filter(x => x.s.startsWith('Strongest confluence')).length, 0, 'no label left over from the band that ended');
  assert.deepEqual(JSON.parse(late.c.canvas.dataset.ovl_cf).labels, []);
  const early = await chartOf(confluenceTrades(false), [cf()], { spacing: 20 }); t.after(() => early.c.dispose());
  rec = early.draw();
  assert.deepEqual(rec.texts.filter(x => x.s.startsWith('Strongest confluence')).map(x => x.s), ['Strongest confluence 7676.25']);
});

test('mark glyphs are drawn last (over the candles and every label), and no label lies over another mark\'s glyph (also of a later study)', async t => {
  // Delta % fixture of the labels-over-candles test (20 px spacing): bar 1's "-50%" label (20 px) starts 7 px right of its ▼
  // (x(1) + 7 … x(1) + 27) at 8 px over 106. A second study (labels off) has a ▼ on bar 2 over the same high: x(2) ± 5 =
  // x(1) + 15 … x(1) + 25, y(106) − 8 − 3 … + 5 — under that label's place. The label moves one line (11 px) up.
  const trades = [['2026-10-07T14:00:01Z', 100, 30, 1], ['2026-10-07T14:00:02Z', 98, 10, -1], ['2026-10-07T14:01:01Z', 104, 30, -1], ['2026-10-07T14:01:02Z', 106, 10, 1],
    ['2026-10-07T14:02:01Z', 105, 10, 1], ['2026-10-07T14:02:02Z', 106, 10, -1]];
  const dp = id => ({ id, type: 'lib:tddeltapct', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tddeltapct'].defaults, threshold: 25 } });
  const { c, draw } = await chartOf(trades, [dp('dp'), { ...dp('dq'), labels: false }], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 20 });
  t.after(() => c.dispose());
  const real = c.studyValues.bind(c);
  c.studyValues = () => { const v = real(); return { ...v, dq: { ...v.dq, values: { ...v.dq.values, _marks: [{ index: 2, known: 2, tick: 106, kind: 'high', confirmed: true, label: 'x' }] } } }; };
  const rec = draw(), lab = rec.ops.find(o => o.op === 'fillText' && o.s === '-50%');
  assert.equal(lab.x, c.x(1) + 7); assert.ok(Math.abs(lab.y - (c.y(106) - 8 - 11)) < 1e-6, 'moved one line up, off bar 2\'s glyph');
  // No label background intersects any glyph (outline points' box).
  const glyphs = rec.ops.map((o, i) => [o, i]).filter(([o]) => (o.op === 'fill' || o.op === 'stroke') && rec.paths.some(p => p.path === o.path && p.style !== HALO) && [3, 4].includes(o.path.length) && o.path.every(q => q[1] < c.layout.plot.h));
  const bgs = rec.ops.map((o, i) => [o, i]).filter(([o]) => o.op === 'fillRect' && o.style === 'rgba(13,13,13,0.82)' && o.y < c.layout.plot.h);
  assert.ok(glyphs.length >= 3 && bgs.length >= 2);
  for (const [g] of glyphs) {
    const xs = g.path.map(q => q[0]), ys = g.path.map(q => q[1]), box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    for (const [b] of bgs) assert.ok(!(box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h), 'a label background over a glyph at ' + box.x + ',' + box.y);
  }
  // Drawn last: every glyph after every candle body / wick of the price plot and after every label.
  const H = c.layout.plot.h, lastCandle = Math.max(...c.bars.map((_, i) => rec.ops.findLastIndex(o => o.op === 'fillRect' && Math.abs(o.x + o.w / 2 - c.x(i)) <= 1 && o.y + o.h <= H && o.style !== 'rgba(13,13,13,0.82)')));
  const lastLabel = Math.max(...['-50%', '+50%'].map(s => rec.ops.findIndex(o => o.op === 'fillText' && o.s === s)));
  assert.ok(lastCandle >= 0 && lastLabel >= 0);
  for (const [, i] of glyphs) assert.ok(i > lastCandle && i > lastLabel, 'glyph op ' + i + ' after the candles (' + lastCandle + ') and labels (' + lastLabel + ')');
  // Each glyph is first outlined in the chart colour (it reads on a candle body of its own colour).
  const tri = rec.paths.filter(p => p.path.length === 3 && Math.abs(Math.min(...p.path.map(q => q[0])) - (c.x(2) - 5)) < 1e-6);
  assert.deepEqual(tri.map(p => [p.how, p.style === HALO]), [['stroke', true], ['fill', false]]);
});
