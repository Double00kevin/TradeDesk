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
const { markGlyph, markTriangle, markShape, markPaths, fitLabelX, LabelSpace, compactLabel, COMPACT_SPAN } = await import('../src/desk/chart/mark-labels.ts');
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
  const rec = { paths: [], texts: [], ops: [] }; let path = [], dash = [];
  c.ctx = new Proxy(c.ctx, { get: (o, k) => k === 'beginPath' ? () => { path = []; } : k === 'moveTo' || k === 'lineTo' ? (x, y) => path.push([x, y])
    : k === 'fill' ? () => { rec.paths.push({ path, how: 'fill', style: o.fillStyle }); rec.ops.push({ op: 'fill', path }); } : k === 'stroke' ? () => { rec.paths.push({ path, how: 'stroke', style: o.strokeStyle, dash: dash.slice(), width: o.lineWidth }); rec.ops.push({ op: 'stroke', path, style: o.strokeStyle, dash: dash.slice() }); }
    : k === 'fillRect' ? (x, y, w, h) => rec.ops.push({ op: 'fillRect', x, y, w, h, style: o.fillStyle })
    : k === 'strokeRect' ? (x, y, w, h) => rec.ops.push({ op: 'strokeRect', x, y, w, h, style: o.strokeStyle, dash: dash.slice() }) : k === 'setLineDash' ? d => { dash = d; }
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
  // Round 4: a mark's label is centred on its own bar over its ▼ (box top = glyph top − 1 − 11: the ▼ centred 8 px over the high
  // spans y − 3 … y + 5). The newest bar sits at x 830 of an 834 px plot: centred (805 … 855) it would cross the price axis, so it
  // is flush with the plot's right edge (832 − 50 = 782), its middle at high − 8 − 3 − 1 − 5.5.
  assert.equal(c.layout.plot.w, 834); assert.equal(c.x(29), 830);
  assert.ok(labels.some(l => l.x === 782 && Math.abs(l.y - (c.y(110) - 8 - 3 - 1 - 5.5)) < 1e-6), 'newest label over its glyph, inside the plot');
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
  // (b) Over the candles: bar 2's body is drawn before the "-50%" label, drawn on a background of the chart colour. Round 4:
  // the label is centred on its own bar (x(1) − 10 … x(1) + 10), over its ▼, clear of bar 2's body (x(2) − 7.2 …): it no
  // longer reads as bar 2's.
  const sp = 20, bw = Math.max(1, Math.min(sp * 0.72, sp - 1)), body2 = rec.ops.findIndex(o => o.op === 'fillRect' && o.x === Math.round(c.x(2) - bw / 2) && o.w === Math.round(bw));
  const lab = at('-50%');
  assert.ok(body2 >= 0, 'bar 2 body drawn'); assert.ok(txt('-50%') > body2, 'the label after (over) the candles');
  assert.equal(lab.x, c.x(1) - 10); assert.ok(lab.x + 20 < Math.round(c.x(2) - bw / 2), 'clear of bar 2\'s body');
  assert.ok(Math.abs(lab.y - (c.y(106) - 8 - 3 - 1 - 5.5)) < 1e-6, 'over its own ▼');
  for (const s of [wall, '-50%', '+50%']) {
    const bg = rec.ops[txt(s) - 1];
    assert.equal(bg.op, 'fillRect', s + ': a background right before it'); assert.match(String(bg.style), /^rgba\(13,13,13,0\.94\)$/);
    assert.ok(bg.x <= at(s).x && bg.x + bg.w >= at(s).x + s.length * 5, s + ': the background covers the text');
  }
  // Every label comes after every candle body and wick of the price plot (nothing of the price series is drawn over a label;
  // the Delta % histogram in the lower pane, below the plot, is drawn later and is not counted).
  const H = c.layout.plot.h, lastCandle = Math.max(...c.bars.map((_, i) => rec.ops.findLastIndex(o => o.op === 'fillRect' && Math.abs(o.x + o.w / 2 - c.x(i)) <= 1 && o.y + o.h <= H && !/^rgba\(13,13,13,0\.(94|92)\)$/.test(String(o.style))))); // not a label background or a glyph's plate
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
  assert.equal(bg.op, 'fillRect'); assert.match(String(bg.style), /^rgba\(13,13,13,0\.94\)$/);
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
  // Delta % fixture of the labels-over-candles test (20 px spacing): bar 1's "-50%" label (20 px) is centred over its ▼
  // (x(1) − 10 … x(1) + 10, y(106) − 23 … y(106) − 12; round 4). A second study (labels off) has a ▼ on bar 1 over 107: x(1) ± 5,
  // y(107) − 8 − 3 … + 5 = y(106) − 21 … y(106) − 13 — in that label's place. The label moves one line (11 px) up, with a leader
  // line down to its own glyph.
  const trades = [['2026-10-07T14:00:01Z', 100, 30, 1], ['2026-10-07T14:00:02Z', 98, 10, -1], ['2026-10-07T14:01:01Z', 104, 30, -1], ['2026-10-07T14:01:02Z', 106, 10, 1],
    ['2026-10-07T14:02:01Z', 105, 10, 1], ['2026-10-07T14:02:02Z', 106, 10, -1]];
  const dp = id => ({ id, type: 'lib:tddeltapct', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tddeltapct'].defaults, threshold: 25 } });
  const { c, draw } = await chartOf(trades, [dp('dp'), { ...dp('dq'), labels: false }], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 20 });
  t.after(() => c.dispose());
  const real = c.studyValues.bind(c);
  c.studyValues = () => { const v = real(); return { ...v, dq: { ...v.dq, values: { ...v.dq.values, _marks: [{ index: 1, known: 1, tick: 107, kind: 'high', confirmed: true, label: 'x' }] } } }; };
  const rec = draw(), lab = rec.ops.find(o => o.op === 'fillText' && o.s === '-50%');
  assert.equal(lab.x, c.x(1) - 10); assert.ok(Math.abs(lab.y - (c.y(106) - 23 - 11 + 5.5)) < 1e-6, 'moved one line up, off the other study\'s glyph');
  // Its leader: from its own ▼'s top (y(106) − 11) up to the label's bottom (y(106) − 23), at their common x.
  assert.ok(rec.paths.some(p => p.how === 'stroke' && p.path.length === 2 && Math.abs(p.path[0][1] - (c.y(106) - 11)) < 1e-6 && Math.abs(p.path[1][1] - (c.y(106) - 23)) < 1e-6), 'a leader line to its glyph');
  // No label background intersects any glyph (outline points' box).
  const glyphs = rec.ops.map((o, i) => [o, i]).filter(([o]) => (o.op === 'fill' || o.op === 'stroke') && rec.paths.some(p => p.path === o.path && p.style !== HALO) && [3, 4].includes(o.path.length) && o.path.every(q => q[1] < c.layout.plot.h));
  const bgs = rec.ops.map((o, i) => [o, i]).filter(([o]) => o.op === 'fillRect' && o.style === 'rgba(13,13,13,0.94)' && o.y < c.layout.plot.h);
  assert.ok(glyphs.length >= 3 && bgs.length >= 2);
  for (const [g] of glyphs) {
    const xs = g.path.map(q => q[0]), ys = g.path.map(q => q[1]), box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    for (const [b] of bgs) assert.ok(!(box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h), 'a label background over a glyph at ' + box.x + ',' + box.y);
  }
  // Drawn last: every glyph after every candle body / wick of the price plot and after every label.
  const H = c.layout.plot.h, lastCandle = Math.max(...c.bars.map((_, i) => rec.ops.findLastIndex(o => o.op === 'fillRect' && Math.abs(o.x + o.w / 2 - c.x(i)) <= 1 && o.y + o.h <= H && !/^rgba\(13,13,13,0\.(94|92)\)$/.test(String(o.style))))); // not a label background or a glyph's plate
  const lastLabel = Math.max(...['-50%', '+50%'].map(s => rec.ops.findIndex(o => o.op === 'fillText' && o.s === s)));
  assert.ok(lastCandle >= 0 && lastLabel >= 0);
  for (const [, i] of glyphs) assert.ok(i > lastCandle && i > lastLabel, 'glyph op ' + i + ' after the candles (' + lastCandle + ') and labels (' + lastLabel + ')');
  // Each glyph is first outlined in the chart colour (it reads on a candle body of its own colour).
  const tri = rec.paths.filter(p => p.path.length === 3 && Math.abs(Math.min(...p.path.map(q => q[0])) - (c.x(1) - 5)) < 1e-6);
  assert.deepEqual(tri.map(p => [p.how, p.style === HALO]), [['stroke', true], ['fill', false], ['stroke', true], ['fill', false]]);
});

// ---- fix/legibility-r4 (round 4 review, replays 2026-10-23 and 2026-10-12; docs/handoff/2026-10-24-fix-legibility-r4.md) ----

/** Replace one study's values as the chart draws them (study output itself unchanged). */
function override(c, id, f) { const real = c.studyValues.bind(c); c.studyValues = () => { const v = real(); return { ...v, [id]: f(v[id]) }; }; }
const deltaFixture = () => {
  const trades = [['2026-10-07T14:00:01Z', 100, 30, 1], ['2026-10-07T14:00:02Z', 98, 10, -1], ['2026-10-07T14:01:01Z', 104, 30, -1], ['2026-10-07T14:01:02Z', 106, 10, 1],
    ['2026-10-07T14:02:01Z', 105, 10, 1], ['2026-10-07T14:02:02Z', 110, 10, -1]];
  for (const m of [3, 4, 5]) trades.push(['2026-10-07T14:0' + m + ':01Z', 107, 10, 1], ['2026-10-07T14:0' + m + ':02Z', 108, 10, -1]);
  return trades;
};
const dpStudy = (extra = {}) => ({ id: 'dp', type: 'lib:tddeltapct', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tddeltapct'].defaults, threshold: 25 }, ...extra });
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** A label as drawn: its box (fake measureText: 5 px a character, 11 px high, text drawn at the box's middle). */
const labelBox = l => ({ x: l.x, y: l.y - 5.5, w: l.s.length * 5, h: 11 });

test('round 4 #1 — TD Pace pane: intensity and its accel / slow guides on their own scale; rate and baseline on a second scale', async t => {
  // DEFINITIONS#td-pace validation fixture: baseline 20 contracts/s. Per bar (the bar's last evaluated second) the rate and
  // baseline reach 20 while the intensity stays within its guides (±2, ±0.75): on one scale (−2 … 20) the histogram and guides
  // would take under a fifth of the pane; with their own scale they take all of it.
  const T = us('2026-10-07T15:00:00Z');
  const { c, draw } = await chartOf(paceTrades(T), [{ id: 'tp', type: 'lib:tdpace', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdpace'].defaults } }], { panes: [{ study: 'study:tp', height: 0.25 }] });
  t.after(() => c.dispose());
  const rec = draw(), v = c.studyValues().tp.values, [a, b] = c.visibleRange(), vis = k => v[k].slice(a, b + 1).filter(x => x != null);
  const sc = JSON.parse(c.canvas.dataset.paneScale_tp);
  const lo = Math.min(...vis('I'), ...vis('P'), -2), hi = Math.max(...vis('I'), ...vis('P'), 2);
  assert.deepEqual(sc.main, [lo, hi], 'intensity, pressure and the guides');
  assert.deepEqual(sc.second, { keys: ['r', 'b'], range: [Math.min(...vis('r'), ...vis('b')), Math.max(...vis('r'), ...vis('b'))] });
  assert.ok(sc.second.range[1] >= 20, 'the baseline (20/s) on the second scale');
  const pane = c.layout.panes[0], yOf = x => pane.y + 6 + (hi - x) / (hi - lo) * (pane.h - 12);
  // The guides at their scale's places (dashed full-width strokes), the accel and slow lines well apart.
  for (const l of [2, 0.75, -0.75, -2]) assert.ok(rec.paths.some(p => p.how === 'stroke' && p.dash.join() === '3,3' && p.path.length === 2 && p.path[0][1] === Math.round(yOf(l)) + 0.5), 'guide ' + l);
  assert.ok(yOf(0.75) - yOf(2) > (pane.h - 12) * 0.2, 'accel and slow guides more than a fifth of the pane apart');
  // The bar with the largest |I|: its histogram bar from the zero line to its value on that scale.
  let k = a; for (let i = a; i <= b; i++) if (v.I[i] != null && Math.abs(v.I[i]) > Math.abs(v.I[k] ?? 0)) k = i;
  const bw = Math.max(1, 40 * 0.6), bar = rec.ops.find(o => o.op === 'fillRect' && o.x === Math.round(c.x(k) - bw / 2) && o.y >= pane.y && o.y < pane.y + pane.h);
  assert.ok(bar, 'the histogram bar'); assert.ok(Math.abs(bar.h - Math.abs(yOf(0) - yOf(v.I[k]))) < 1e-6);
  const shared = Math.abs(v.I[k]) / (Math.max(hi, sc.second.range[1]) - Math.min(lo, sc.second.range[0])) * (pane.h - 12);
  assert.ok(bar.h >= 4 * shared, 'over 4 × as tall as on one scale with the rate (' + bar.h + ' vs ' + shared + ' px)');
});

test('round 4 #2 — a glyph over a candle body is drawn on a plate of the chart colour; a glyph in free space is not', async t => {
  // Bar 0: sold 110 → 100 (down candle, body 100 … 110): a ▼ at 104 sits on the body. Bar 1: 101, 106, 103 (body 101 … 103,
  // wick to 106): a ▼ over 106 is clear of every body.
  const trades = [['2026-10-07T14:00:01Z', 110, 5, -1], ['2026-10-07T14:00:02Z', 100, 5, -1], ['2026-10-07T14:01:01Z', 101, 5, 1], ['2026-10-07T14:01:02Z', 106, 5, 1], ['2026-10-07T14:01:03Z', 103, 5, -1]];
  const { c, draw } = await chartOf(trades, [dpStudy({ labels: false })], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [{ index: 0, known: 0, tick: 104, kind: 'high', confirmed: true, label: '' }, { index: 1, known: 1, tick: 106, kind: 'high', confirmed: true, label: '' }] } }));
  const rec = draw(), PLATE = 'rgba(13,13,13,0.92)';
  const haloAt = x => rec.ops.findIndex(o => o.op === 'stroke' && o.style === HALO && o.path.length === 3 && Math.abs(Math.min(...o.path.map(q => q[0])) - (x - 5)) < 1e-6);
  const h0 = haloAt(c.x(0)), h1 = haloAt(c.x(1)), plate = rec.ops[h0 - 1];
  assert.ok(h0 > 0 && h1 > 0);
  assert.equal(plate.op, 'fillRect'); assert.equal(plate.style, PLATE);
  const box = { x: c.x(0) - 5, y: c.y(104) - 8 - 3, w: 10, h: 8 }; // ▼ centred 8 px over 104: y − 3 … y + 5
  assert.ok(plate.x <= box.x - 2 + 1e-9 && plate.y <= box.y - 2 + 1e-9 && plate.x + plate.w >= box.x + box.w + 2 - 1e-9 && plate.y + plate.h >= box.y + box.h + 2 - 1e-9, 'the plate covers the glyph with a 2 px margin');
  assert.notEqual(rec.ops[h1 - 1].style, PLATE, 'no plate in free space');
  assert.equal(rec.ops.filter(o => o.op === 'fillRect' && o.style === PLATE).length, 1);
});

test('round 4 #3 — TD Pace labels: each centred over (or under) its own glyph at 40 px a bar, none left out', async t => {
  const T = us('2026-10-07T15:00:00Z');
  const { c, draw } = await chartOf(paceTrades(T), [{ id: 'tp', type: 'lib:tdpace', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdpace'].defaults } }], { panes: [{ study: 'study:tp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  // The newest bars in view are 40 px apart; scroll so the event bar is mid-plot.
  const i = c.bars.findLastIndex(b => b.start <= T); c.view.rightIndex = i + 8;
  const rec = draw(), m = c.studyValues().tp.values._marks, x = c.x(i);
  assert.equal(m.length, 3);
  // Round 6: each full label (≥ 25 characters, 125 px) is wider than COMPACT_SPAN × 40 px = 51.2 px: drawn short (glyph and value).
  for (const mk of m) {
    const text = mk.label.length * 5 > COMPACT_SPAN * 40 ? compactLabel(mk.label) : mk.label; assert.ok(text && text.length <= 8, mk.label + ' → ' + text);
    const l = rec.texts.find(q => q.s === text); assert.ok(l, text + ' drawn');
    const bx = labelBox(l);
    assert.ok(Math.abs(bx.x + bx.w / 2 - x) < 1e-6, mk.label + ': centred on its own bar');
    if (mk.kind === 'low') assert.ok(bx.y > c.y(mk.tick), 'under its ▲'); else assert.ok(bx.y + bx.h < c.y(mk.tick), 'over its glyph');
  }
  assert.deepEqual(JSON.parse(c.canvas.dataset.marklabels_tp).hidden, 0);
});

test('round 4 #3 — a crowded frame leaves out level labels before an event\'s value label; a moved label gets a leader line', () => {
  // Unit level: a zone (level) label queued first at the place an event's label wants; the event label (priority mark) is placed
  // there, the zone label moves a line away (and gets a leader line to its band, 11 px off).
  const s = new LabelSpace({ w: 400, h: 200, top: 18 });
  s.pending.push({ text: 'pressure sell', x: 100, y: 100, w: 65, h: 11, dir: -1, color: '#f00', owner: 'z', prio: 2, anchor: { x: 90, y: 112, w: 200, h: 4 }, max: 0 });
  s.pending.push({ text: '▼ I 2.20', x: 110, y: 100, w: 40, h: 11, dir: -1, color: '#f00', owner: 'm', prio: 1, anchor: { x: 125, y: 112, w: 10, h: 8 } });
  const n = s.placePending();
  assert.deepEqual([n.get('m'), n.get('z')], [{ placed: 1, hidden: 0 }, { placed: 0, hidden: 1 }], 'with no room to move, the level label is the one left out');
  assert.deepEqual(s.queue.map(q => [q.text, q.x, q.y, q.leader ?? null]), [['▼ I 2.20', 110, 100, null]]);
  // With room to move: placed one line up, with a leader from its band (top edge y 112) to its bottom (y 100), at their common x.
  const s2 = new LabelSpace({ w: 400, h: 200, top: 18 });
  s2.pending.push({ text: 'pressure sell', x: 100, y: 100, w: 65, h: 11, dir: -1, color: '#f00', owner: 'z', prio: 2, anchor: { x: 90, y: 112, w: 200, h: 4 } });
  s2.pending.push({ text: '▼ I 2.20', x: 110, y: 100, w: 40, h: 11, dir: -1, color: '#f00', owner: 'm', prio: 1, anchor: { x: 125, y: 112, w: 10, h: 8 } });
  s2.placePending();
  assert.deepEqual(s2.queue.map(q => [q.text, q.y, q.leader ?? null]), [['▼ I 2.20', 100, null], ['pressure sell', 89, [132.5, 112, 132.5, 100]]]);
  // A label's alternative places are tried (each with its nudges) when the first and its nudges are all taken; the header band
  // (top 18) is never used: a label wanted at y 5 is kept at 18.
  const s3 = new LabelSpace({ w: 400, h: 200, top: 18 });
  s3.block({ x: 0, y: 0, w: 150, h: 60 });
  s3.pending.push({ text: 'x', x: 10, y: 40, w: 20, h: 11, dir: -1, color: '#fff', owner: 'a', alts: [{ x: 10, y: 70, dir: 1 }] });
  s3.pending.push({ text: 'y', x: 200, y: 5, w: 20, h: 11, dir: 1, color: '#fff', owner: 'b' });
  s3.placePending();
  assert.deepEqual(s3.queue.map(q => [q.text, q.y]), [['x', 70], ['y', 18]]);
});

test('round 4 #3 — chart: an event label keeps its place over level labels of the same frame', async t => {
  // Bar 1's ▼ at 106 carries "▼ I 2.20" (40 px), centred over its glyph: x(1) − 20 … x(1) + 20, y(106) − 23 … − 12. Six open
  // pressure levels at 107 … 112 from bar 0, known at bar 3 (so newer than the event: placed first before round 4), each label
  // "pressure sell" (65 px) wanted just over its band at x(0) − 18 — over the event label's place.
  const { c, draw } = await chartOf(deltaFixture(), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  const zones = [107, 108, 109, 110, 111, 112].map(k => ({ from: 0, to: null, top: k, bottom: k, kind: 'bear', filled: false, known: 3, label: 'pressure sell' }));
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [{ index: 1, known: 1, tick: 106, kind: 'high', confirmed: true, label: '▼ I 2.20' }], _zones: zones } }));
  const rec = draw(), ev = rec.texts.find(x => x.s === '▼ I 2.20');
  assert.ok(ev, 'the event label is drawn');
  assert.equal(ev.x, c.x(1) - 20); assert.ok(Math.abs(ev.y - (c.y(106) - 23 + 5.5)) < 1e-6, 'at its own place over its glyph');
  const info = JSON.parse(c.canvas.dataset.marklabels_dp);
  assert.equal(info.placed + info.hidden, 7); // the level labels moved away (or left out) instead
  const boxes = rec.texts.filter(x => x.s === 'pressure sell' || x.s === '▼ I 2.20').map(labelBox);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!overlap(boxes[i], boxes[j]), 'labels ' + i + ' / ' + j + ' overlap');
});

test('round 4 #4 — TD Wall: no label for a wall off the price axis; a label never in the chart\'s header line', async t => {
  // Price axis: top tick 130, 10 px a tick. A wall at 200 is 700 px above the plot; a wall at 129.5 sits 5 px under the top —
  // its band in view, its label below the header (18 px: the OHLC readout line; the fake DOM measures no readout).
  const { c, draw } = await chartOf(deltaFixture(), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 20 });
  t.after(() => c.dispose());
  const wall = (tick, label) => ({ from: 1, to: null, top: tick, bottom: tick, kind: 'bear', filled: false, known: 1, weight: 2, label });
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [], _zones: [wall(200, 'ask wall off axis'), wall(129.5, 'ask wall near top')] } }));
  const rec = draw();
  assert.equal(c.headerH(), 18);
  assert.equal(rec.texts.filter(x => x.s === 'ask wall off axis').length, 0, 'no label for the wall off the axis');
  const near = rec.texts.find(x => x.s === 'ask wall near top'); assert.ok(near);
  const bx = labelBox(near), wpx = 2 + 12 * 0.25, y1 = c.y(129.5) + wpx / 2;
  assert.ok(bx.y >= 18, 'below the header'); assert.ok(bx.y >= y1, 'under its band (no room above it), not over it');
  JSON.parse(c.canvas.dataset.marklabels_dp); // counted
  for (const l of rec.texts.filter(x => x.y < c.layout.plot.h && /wall|%/.test(x.s))) assert.ok(labelBox(l).y >= 18, l.s + ' clear of the header');
});

test('round 4 #5 — TD Wall bands by state: active strong, ended lighter with an end cap, candidate hollow and dashed; the ended label beside its band', async t => {
  const { c, draw } = await chartOf(deltaFixture(), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  c.view.rightIndex = 12; // room right of the bars
  const z = (from, to, tick, filled, label) => ({ from, to, top: tick, bottom: tick, kind: 'bull', filled, known: from, weight: 2, label });
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [], _zones: [z(0, null, 120, false, 'bid wall 400 · absorbed 10% · thr 200'), z(1, 2, 115, true, 'bid wall 400 · absorbed 60% · held · thr 200'), z(3, null, 125, true, 'wall candidate 300 · absorbed — · thr 200')] } }));
  const rec = draw(), wpx = 2 + 12 * Math.min(1, (2 - 1) / 4); // weight 2 → 5 px
  const band = tick => rec.ops.filter(o => o.op === 'fillRect' && Math.abs(o.y - (c.y(tick) - wpx / 2)) < 1e-6 && Math.abs(o.h - wpx) < 1e-6);
  const outline = tick => rec.ops.filter(o => o.op === 'strokeRect' && Math.abs(o.y - (c.y(tick) - wpx / 2 - 0.5)) < 1e-6);
  const alpha = o => +String(o.style).match(/,([\d.]+)\)$/)[1];
  // Active: filled 0.45, solid outline 0.9.
  assert.deepEqual(band(120).map(alpha), [0.45]); assert.deepEqual(outline(120).map(o => [o.dash.join(), alpha(o)]), [['', 0.9]]);
  // Ended (bar 1 … bar 2): filled 0.22, solid outline 0.55, and a 2 px end cap at its right end (x(2) + 20), 3 px beyond the band each side.
  assert.deepEqual(band(115).map(alpha), [0.22]); assert.deepEqual(outline(115).map(o => [o.dash.join(), alpha(o)]), [['', 0.55]]);
  const x1 = c.x(2) + 20, cap = rec.ops.filter(o => o.op === 'fillRect' && o.w === 2 && Math.abs(o.x - (x1 - 2)) < 1e-6 && Math.abs(o.y - (c.y(115) - wpx / 2 - 3)) < 1e-6);
  assert.equal(cap.length, 1, 'the end cap'); assert.equal(cap[0].h, wpx + 6);
  // Candidate: hollow (no fill) and dashed.
  assert.equal(band(125).length, 0, 'hollow'); assert.deepEqual(outline(125).map(o => o.dash.join()), ['3,2']);
  // The ended band's label beside its end (x1 + 3), its middle on the band: clear of the band.
  const lab = rec.texts.find(x => x.s.includes('held')); assert.ok(lab);
  assert.equal(lab.x, x1 + 3); assert.ok(Math.abs(lab.y - c.y(115)) < 1e-6);
  assert.ok(!overlap(labelBox(lab), { x: c.x(1) - 20, y: c.y(115) - wpx / 2, w: x1 - (c.x(1) - 20), h: wpx }));
  // The active and candidate labels just over their bands (2 px clear), never over them.
  for (const [s, tick] of [['absorbed 10%', 120], ['wall candidate', 125]]) { const l = rec.texts.find(x => x.s.includes(s)); assert.ok(labelBox(l).y + 11 <= c.y(tick) - wpx / 2 - 2 + 1e-9, s + ' over its band'); }
});

test('round 4 #6 — TD Reload: an ended band is at least 10 × 4 px with its label beside it', async t => {
  const { c, draw } = await chartOf(deltaFixture(), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 4 });
  t.after(() => c.dispose());
  c.view.tickPx = 2; c.view.rightIndex = 120; // 4 px bars, 2 px ticks: the band would be 4 × 2 px
  const label = 'reload ×2 · pulled 90 / consumed 20 · inactive';
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [], _zones: [{ from: 2, to: 2, top: 104, bottom: 104, kind: 'bull', filled: true, known: 2, label }] } }));
  const rec = draw(), xc = c.x(2), yc = c.y(104);
  const band = rec.ops.find(o => o.op === 'fillRect' && Math.abs(o.x - (xc - 5)) < 1e-6 && Math.abs(o.y - (yc - 2)) < 1e-6);
  assert.ok(band, 'the band drawn centred on its bar and price'); assert.deepEqual([band.w, band.h], [10, 4]);
  const lab = rec.texts.find(x => x.s === label); assert.ok(lab);
  assert.equal(lab.x, xc + 5 + 3, 'beside the band\'s end'); assert.ok(!overlap(labelBox(lab), band));
  // Round 6: beside the band's end at its middle unless that covers a candle body; then moved just past the bodies (with a leader).
  const [a, b] = c.visibleRange(), bodies = c.bodyBoxes(a, b);
  if (bodies.some(q => overlap(q, { x: lab.x, y: yc - 5.5, w: label.length * 5, h: 11 }))) assert.ok(!bodies.some(q => overlap(q, labelBox(lab))) || Math.abs(lab.y - yc) < 1e-6, 'off the bodies where possible');
  else assert.ok(Math.abs(lab.y - yc) < 1e-6);
});

test('round 4 #7 / #12 — value labels: lines at one price share one label ("Session high · ONH"); each label sits above its line, not struck through', async t => {
  // Important Levels with its session high and overnight high both 110 (27.50) at the newest bar, its PDH at 112 (28.00).
  const imp = { id: 'imp', type: 'lib:tdimportant', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdimportant'].defaults } };
  const { c, draw } = await chartOf(deltaFixture(), [imp], { spacing: 20 });
  t.after(() => c.dispose());
  const n = c.bars.length, col = x => Array(n).fill(x);
  override(c, 'imp', v => ({ ...v, values: { pdh: col(112), high: col(110), onh: col(110) } }));
  const rec = draw(), labs = rec.texts.filter(x => / (27\.50|28\.00)$/.test(x.s)).map(x => x.s).sort();
  assert.deepEqual(labs, ['PDH 28.00', 'Session high · ONH 27.50']);
  for (const [s, tick] of [['PDH 28.00', 112], ['Session high · ONH 27.50', 110]]) {
    const l = rec.texts.find(x => x.s === s), b = labelBox(l);
    assert.ok(b.y + b.h <= c.y(tick) - 1 + 1e-9, s + ' above its line'); assert.equal(l.x, c.layout.plot.w - 4 - s.length * 5, s + ' at the right edge');
    const bg = rec.ops[rec.ops.findIndex(o => o.op === 'fillText' && o.s === s) - 1]; assert.equal(bg.op, 'fillRect'); assert.equal(bg.style, 'rgba(13,13,13,0.94)');
  }
  assert.deepEqual(JSON.parse(c.canvas.dataset.ovl_imp).labels, ['PDH 28.00', 'Session high 27.50', 'ONH 27.50'], 'each output\'s own label in the inspection hook');
  // Confluence: "Strongest confluence" over its line (fixture of the round 3 test: band at 30705).
  const cf = { id: 'cf', type: 'lib:tdconfluence', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdconfluence'].defaults } };
  const early = await chartOf(confluenceTrades(false), [cf], { spacing: 20 }); t.after(() => early.c.dispose());
  const r2 = early.draw(), s = r2.texts.find(x => x.s === 'Strongest confluence 7676.25');
  assert.ok(s); assert.ok(labelBox(s).y + 11 <= early.c.y(30705) - 1 + 1e-9, 'not struck through by its line');
});

test('round 4 #8 — Unfinished auction tracker: levels at the tick\'s centre (a high at P and a low at P + 1 on different rows), on a halo', async t => {
  const { c, draw } = await chartOf(deltaFixture(), [{ id: 'ua', type: 'uatracker', enabled: true, settings: { openOnly: false } }], { spacing: 20 });
  t.after(() => c.dispose());
  override(c, 'ua', () => [{ from: 1, to: 2, tick: 106, side: 1 }, { from: 2, to: 3, tick: 107, side: -1 }]);
  const rec = draw(), drawn = JSON.parse(c.canvas.dataset.ua_ua);
  assert.deepEqual(drawn, [[1, 106, 1, Math.round(c.y(106)) + 0.5], [2, 107, -1, Math.round(c.y(107)) + 0.5]]);
  assert.equal(c.y(106) - c.y(107), 10, 'one tick (10 px) apart');
  // Each line: a halo stroke of the chart colour first, then the line (highs dashed 5/3, lows dotted), alpha 0.6 for a short line.
  for (const [tick, dash] of [[106, '5,3'], [107, '1.5,2.5']]) {
    const y = Math.round(c.y(tick)) + 0.5, ops = rec.ops.filter(o => o.op === 'stroke' && o.path.length >= 2 && o.path[0][1] === y && o.path[1][1] === y);
    assert.equal(ops[0].style, 'rgba(13,13,13,0.85)', 'halo first'); assert.ok(ops.some(o => o.dash.join() === dash && /0\.6\)$/.test(String(o.style))), tick + ' line');
  }
});

test('round 4 #9 — mark labels (On Candle Stats, Delta %) stay on their own bar inside the plot; a bar outside the plot has none', async t => {
  const trades = [...Array(30).keys()].map(i => ['2026-10-07T14:' + String(i).padStart(2, '0') + ':01Z', 110, 1, 1]);
  const { c, draw } = await chartOf(trades, [{ id: 'cs', type: 'lib:tdcandlestats', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdcandlestats'].defaults } }], { spacing: 60 });
  t.after(() => c.dispose());
  c.view.rightIndex = 29.6; // the leftmost bar in view is cut by the plot's left edge
  const rec = draw(), W = c.layout.plot.w, labels = rec.texts.filter(x => x.s.startsWith('V 1'));
  assert.ok(labels.length >= 12);
  for (const l of labels) {
    const b = labelBox(l), i = c.bars.findIndex((_, j) => c.x(j) >= b.x - 1e-6 && c.x(j) <= b.x + b.w + 1e-6 && Math.abs(c.x(j) - (b.x + b.w / 2)) <= b.w / 2);
    assert.ok(i >= 0 && c.x(i) >= 0 && c.x(i) <= W, 'over its own bar, in the plot'); assert.ok(b.x >= 2 && b.x + b.w <= W - 2, 'inside the plot');
    assert.ok(Math.abs(b.x + b.w / 2 - c.x(i)) < 1e-6 || b.x === 2 || b.x + b.w === W - 2, 'centred on its bar (or flush with an edge)');
  }
  const cut = c.bars.findIndex((_, j) => c.x(j) < 0 && c.x(j) > -30);
  assert.ok(cut >= 0); assert.ok(!labels.some(l => Math.abs(labelBox(l).x + 25 - c.x(cut)) < 1), 'no label for the bar outside the plot');
});

test('round 4 #10 — price axis: the countdown sits under the last-price tag (and a bid tag next to it); no grid price under either', async t => {
  const trades = [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:01:01Z', 104, 5, 1]];
  const { c, draw } = await chartOf(trades, [], { spacing: 20 });
  t.after(() => c.dispose());
  c.clock = () => us('2026-10-07T14:01:30Z'); // the newest bar forming
  c.view.top = 110; // last 104 at y 60; grid prices every few ticks
  let rec = draw(); const ax = c.layout.axis.x;
  let tags = JSON.parse(c.canvas.dataset.axisTags); const ly = c.y(104);
  assert.deepEqual(tags.tags, [ly]); assert.equal(tags.countdown, ly + 16, 'directly under the last-price tag');
  const grid = (r, tagged = ['26.00']) => r.texts.filter(x => x.x === ax + 6 && /^\d+\.\d\d$/.test(x.s) && !tagged.includes(x.s)); // grid prices (not the tags' own)
  assert.ok(grid(rec).length > 3);
  for (const g of grid(rec)) assert.ok(g.y + 6 <= ly - 8 || g.y - 6 >= tags.countdown + 7, 'grid price ' + g.s + ' clear of the tag and countdown');
  // A bid one tick under the last price (tick 10 px ≥ 6: tags drawn): the countdown moves under the bid tag.
  // Round 6: the bid tag (one tick, 10 px, under the last price) is stacked a whole tag height (16 px) under the last-price tag.
  c.store.bbo = { bid: 103, ask: 104 }; rec = draw(); tags = JSON.parse(c.canvas.dataset.axisTags);
  assert.equal(tags.countdown, ly + 16 + 8 + 8, 'under the bid tag'); 
  for (const g of grid(rec, ['26.00', '25.75'])) assert.ok(g.y + 6 <= ly - 8 || g.y - 6 >= tags.countdown + 7, 'grid price ' + g.s + ' clear');
  // Near the plot's bottom: above the tags instead.
  c.view.top = 104 + Math.floor((c.layout.plot.h - 10) / 10); c.store.bbo = {}; rec = draw(); tags = JSON.parse(c.canvas.dataset.axisTags);
  assert.equal(tags.countdown, c.y(104) - 16, 'above the tag near the bottom');
});

test('round 4 #11 — the chart readout (header line: OHLC, regime) is drawn on chips of the chart colour', async () => {
  const { readFile } = await import('node:fs/promises');
  const css = await readFile(new URL('../src/desk/desk.css', import.meta.url), 'utf8');
  assert.match(css, /\.chart-readout > span \{[^}]*background: color-mix\(in srgb, var\(--chartBg\) \d+%, transparent\)/);
  assert.match(css, /\.chart-readout \{[^}]*text-shadow: 0 0 2px var\(--chartBg\), 0 0 4px var\(--chartBg\)/);
});

// ---- fix/legibility-r6 (round 6 review; docs/handoff/2026-10-24-fix-legibility-r6.md) ----------------------------------------

test('round 6 #1 — compactLabel: an event mark\'s label shortened to its glyph and value; labels without a glyph or value kept', () => {
  assert.equal(compactLabel('▲ pace 3.3× (b 20.0/s, P 0.69)'), '▲ 3.3×');
  assert.equal(compactLabel('▼ pace 2.4× (b 20.0/s, P -0.69) · withdrawn (correction)'), '▼ 2.4×');
  assert.equal(compactLabel('◇ slowdown 0.60×'), '◇ 0.60×');
  assert.equal(compactLabel('✕ exhaustion 1.25×'), '✕ 1.25×');
  assert.equal(compactLabel('⚡ Δ +40 (med |Δ| 10)'), '⚡ +40');
  assert.equal(compactLabel('V 1 · Δ +1'), null, 'no leading glyph: kept in full');
  assert.equal(compactLabel('-50%'), null);
  assert.equal(compactLabel('▲ shift'), null, 'no value: kept in full');
});

/** Bars 0 and 2 up candles 100 → `top` (bodies 100 … top), bar 1 101 / 102 / 101 (body one tick, high 102), 40 px apart. */
const bodyFixture = top => [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:00:02Z', top, 5, 1], ['2026-10-07T14:01:01Z', 101, 5, 1], ['2026-10-07T14:01:02Z', 102, 5, 1], ['2026-10-07T14:01:03Z', 101, 5, -1],
  ['2026-10-07T14:02:01Z', 100, 5, 1], ['2026-10-07T14:02:02Z', top, 5, 1]];

test('round 6 #1 — a mark label wider than its bar keeps off the neighbours\' candle bodies (moved outwards, with a leader); past MAX_CLEAR it stays as before', async t => {
  // Bar 1's ▼ is centred 8 px over its high 102 (box y(102) − 11 … − 3). Its label "wide label text" (75 px, no glyph: not
  // shortened) centred on x(1) spans x(1) ± 37.5 — into bars 0 and 2 (bodies x ± 14.4, i.e. from x(1) − 25.6 and to x(1) + 25.6).
  // Round 4's place, y(102) − 23 … − 12, lies inside those bodies (100 … 104: top y(104.5) = y(102) − 25). One line up
  // (− 34 … − 23) still does; two lines up (− 45 … − 34) is clear: placed there, joined to its ▼ by a leader line.
  const mk = [{ index: 1, known: 1, tick: 102, kind: 'high', confirmed: true, label: 'wide label text' }];
  const { c, draw } = await chartOf(bodyFixture(104), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: mk, _zones: [] } }));
  let rec = draw(); const y = c.y(102), bodies = c.bodyBoxes(0, 2);
  assert.equal(bodies.length, 3); assert.ok(Math.abs(bodies[0].y - (y - 25)) < 1e-6);
  let l = rec.texts.find(x => x.s === 'wide label text'); assert.ok(l);
  assert.equal(l.x, c.x(1) - 37.5); assert.ok(Math.abs(l.y - (y - 45 + 5.5)) < 1e-6, 'two lines up: clear of the bodies');
  for (const b of bodies) assert.ok(!overlap(b, labelBox(l)), 'off every body');
  assert.ok(rec.paths.some(p => p.how === 'stroke' && p.path.length === 2 && Math.abs(p.path[0][1] - (y - 11)) < 1e-6 && Math.abs(p.path[1][1] - (y - 34)) < 1e-6), 'a leader line to its glyph');
  // Bodies to 112 (top y(102) − 105): clear only 82 px up (> MAX_CLEAR 48) — the label keeps round 4's place over them (not left out).
  const tall = await chartOf(bodyFixture(112), [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => tall.c.dispose());
  override(tall.c, 'dp', v => ({ ...v, values: { ...v.values, _marks: mk, _zones: [] } }));
  rec = tall.draw(); l = rec.texts.find(x => x.s === 'wide label text');
  assert.ok(l && Math.abs(l.y - (tall.c.y(102) - 23 + 5.5)) < 1e-6, 'as before'); assert.deepEqual(JSON.parse(tall.c.canvas.dataset.marklabels_dp), { placed: 1, hidden: 0 });
});

test('round 6 #1 — TD Pace at 40 px a bar: labels drawn short ("▲ 2.4×"), the full text in the bar\'s inspection', async t => {
  const T = us('2026-10-07T15:00:00Z');
  const { c, draw } = await chartOf(paceTrades(T), [{ id: 'tp', type: 'lib:tdpace', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdpace'].defaults } }], { panes: [{ study: 'study:tp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  const i = c.bars.findLastIndex(b => b.start <= T); c.view.rightIndex = i + 8;
  const rec = draw(), m = c.studyValues().tp.values._marks;
  assert.deepEqual(m.map(x => rec.texts.some(q => q.s === x.label)), [false, false, false], 'no full label drawn');
  assert.deepEqual(m.map(x => rec.texts.filter(q => q.s === compactLabel(x.label)).length), [1, 1, 1]);
  assert.match(m[0].label, /^▲ pace 2\.4× /); assert.ok(rec.texts.some(q => q.s === '▲ 2.4×'));
  // Wider bars (200 px: 1.28 × 200 = 256 px ≥ every label): full text.
  c.view.spacing = 200; c.view.rightIndex = i + 1; const r2 = draw();
  assert.ok(m.every(x => r2.texts.some(q => q.s === x.label)), 'full labels at a wide zoom');
  const { inspectionHtml } = await import('../src/desk/chart/inspect.ts');
  const at = c.studiesAt(i).find(s => s.label.startsWith('TD Pace'));
  assert.deepEqual(at.marks, m.map(x => x.label));
  assert.ok(inspectionHtml(c.inspect(i), String).includes('marks: ' + m.map(x => x.label).join(' | ')));
});

test('round 6 #1 — no label chip comes within GLYPH_CLEAR (1 px) of a glyph; the glyph keeps its full size', async () => {
  const { GLYPH_CLEAR } = await import('../src/desk/chart/mark-labels.ts');
  assert.equal(GLYPH_CLEAR, 1);
  const s = new LabelSpace({ w: 400, h: 300 });
  s.glyph({ shape: 'triangle', runs: [markTriangle(105, 104, 'low')], color: '#0f0', hollow: false, box: { x: 100, y: 99, w: 10, h: 8 } });
  s.pending.push({ text: 'a', x: 95, y: 107.5, w: 20, h: 11, dir: 1, color: '#fff', owner: 'a', max: 0, alts: [] }); // 0.5 px under the glyph: taken
  s.pending.push({ text: 'b', x: 200, y: 50, w: 20, h: 11, dir: 1, color: '#fff', owner: 'b' });
  s.pending.push({ text: 'c', x: 95, y: 108, w: 20, h: 11, dir: 1, color: '#fff', owner: 'c', max: 0 }); // 1 px under it: free
  const n = s.placePending();
  assert.deepEqual([n.get('a'), n.get('c')], [{ placed: 0, hidden: 1 }, { placed: 1, hidden: 0 }]);
  assert.deepEqual(s.glyphs[0].runs[0], [[105, 99], [100, 107], [110, 107]], 'the ▲ itself unchanged (10 × 8 px)');
});

test('round 6 #2 — price axis: bid / ask tags one tick from the last price stack beside its tag; the crosshair label keeps the last price readable', async t => {
  const trades = [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:01:01Z', 104, 5, 1]];
  const { c, draw } = await chartOf(trades, [], { spacing: 20 });
  t.after(() => c.dispose());
  c.clock = () => us('2026-10-07T14:01:30Z'); c.view.top = 110; c.store.bbo = { bid: 103, ask: 105 };
  const rec = draw(), ly = c.y(104), ax = c.layout.axis.x, tags = JSON.parse(c.canvas.dataset.axisTags);
  // Ticks 10 px apart, tags 16 px tall: the ask moves up a tag height from the last-price tag, the bid down; the last stays.
  assert.deepEqual(tags.tags, [ly + 16, ly - 16, ly]); assert.deepEqual(tags.at, [ly + 10, ly - 10, ly]);
  const box = y => [y - 8, y + 8], clear = (p, q) => p[1] <= q[0] || q[1] <= p[0];
  for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) assert.ok(clear(box(tags.tags[i]), box(tags.tags[j])), 'tags ' + i + ' / ' + j + ' apart');
  for (const [s, y] of [['25.75', ly + 16], ['26.25', ly - 16], ['26.00', ly]]) assert.ok(rec.texts.some(x => x.s === s && x.x === ax + 6 && x.y === y), s + ' readable at ' + y);
  for (const y of [ly + 10, ly - 10]) assert.ok(rec.ops.some(o => o.op === 'fillRect' && o.x === ax && o.w === 4 && o.y === Math.round(y) - 1), 'a notch at its own price');
  // The countdown (round 4) stays clear: under the moved bid tag.
  assert.equal(tags.countdown, ly + 16 + 8 + 8); assert.ok(clear([tags.countdown - 7, tags.countdown + 7], box(ly + 16)));
  // Crosshair 6 px under the last price: its label (ly − 2 … ly + 14, on top) covers the last-price tag, which is drawn again
  // just above it (ly − 10), in its own colours.
  const orec = []; c.octx = new Proxy(c.octx, { get: (o, k) => k === 'fillText' ? (s, x, y) => orec.push({ op: 'text', s: String(s), x, y }) : k === 'fillRect' ? (x, y, w, h) => orec.push({ op: 'rect', x, y, w, h, style: o.fillStyle }) : typeof o[k] === 'function' ? o[k].bind(o) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.hover = { x: 100, y: ly + 6 }; c.renderOverlay();
  assert.equal(c.overlay.dataset.crosshairLast, String(ly - 10));
  const ci = orec.findIndex(o => o.op === 'text' && o.s === '25.75' && o.y === ly + 6), li = orec.findIndex(o => o.op === 'text' && o.s === '26.00' && o.y === ly - 10);
  assert.ok(ci >= 0 && li > ci, 'the last price drawn after (beside) the crosshair label');
  assert.ok(orec[li - 1].op === 'rect' && orec[li - 1].y === ly - 18 && orec[li - 1].h === 16 && !/^rgba/.test(String(orec[li - 1].style)), 'on its own (opaque) tag colour');
  // Far from the last price: nothing extra.
  orec.length = 0; c.hover = { x: 100, y: ly + 60 }; c.renderOverlay(); assert.equal(c.overlay.dataset.crosshairLast, '');
});

test('round 6 #3 — drawing labels (fib levels, measure) are drawn over the candles, each on a chip of the chart colour', async t => {
  const { c, draw } = await chartOf(deltaFixture(), [], { spacing: 20 });
  t.after(() => c.dispose());
  const b = c.bars;
  c.config.drawings = [{ id: 'f', type: 'fib', points: [{ time: b[0].start, tick: 98 }, { time: b[5].start, tick: 110 }], color: '#ff8800', width: 1, dash: 0 },
    { id: 'm', type: 'measure', points: [{ time: b[1].start, tick: 104 }, { time: b[3].start, tick: 108 }], color: '#00aaff', width: 1, dash: 0 }];
  const rec = draw(), dl = JSON.parse(c.canvas.dataset.drawingLabels), H = c.layout.plot.h;
  assert.ok(dl.length >= 6 && dl.some(([s]) => /^61\.8%/.test(s)) && dl.some(([s]) => /ticks/.test(s)));
  const lastCandle = Math.max(...c.bars.map((_, i) => rec.ops.findLastIndex(o => o.op === 'fillRect' && Math.abs(o.x + o.w / 2 - c.x(i)) <= 1 && o.y + o.h <= H && !/^rgba\(13,13,13,0\.(94|92)\)$/.test(String(o.style)))));
  for (const [s] of dl) {
    const ti = rec.ops.findIndex(o => o.op === 'fillText' && o.s === s), txt = rec.ops[ti], bg = rec.ops[ti - 1];
    assert.ok(ti > lastCandle, s + ' after every candle');
    assert.equal(bg.op, 'fillRect'); assert.equal(bg.style, 'rgba(13,13,13,0.94)', s + ' on a chip');
    assert.ok(bg.x <= txt.x && bg.x + bg.w >= txt.x + s.length * 5 && bg.y <= txt.y - 8 && bg.y + bg.h >= txt.y + 2, s + ': the chip covers its text');
  }
});

test('round 6 #4 — TD Pace pane: values named (I / P / rate / baseline) on an opaque chip; each axis readout captioned with its scale', async t => {
  const T = us('2026-10-07T15:00:00Z');
  const { c, draw } = await chartOf(paceTrades(T), [{ id: 'tp', type: 'lib:tdpace', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdpace'].defaults } }], { panes: [{ study: 'study:tp', height: 0.25 }] });
  t.after(() => c.dispose());
  const rec = draw(), pane = c.layout.panes[0], vals = c.canvas.dataset.pane_tp.split('|').map(Number), f = x => x.toFixed(2);
  const ti = rec.ops.findIndex(o => o.op === 'fillText' && o.s.startsWith('TD Pace')), st = rec.ops[ti], bg = rec.ops[ti - 1];
  assert.ok(st.s.endsWith(' · I ' + f(vals[0]) + ' · P ' + f(vals[1]) + ' · rate ' + f(vals[2]) + ' · baseline ' + f(vals[3])), st.s);
  assert.equal(bg.op, 'fillRect'); assert.equal(bg.style, 'rgba(13,13,13,0.94)'); assert.ok(bg.x + bg.w >= st.x + st.s.length * 5);
  const sc = JSON.parse(c.canvas.dataset.paneScale_tp), axis = rec.texts.filter(x => x.x === pane.w + 6 && x.y > pane.y && x.y < pane.y + pane.h).map(x => x.s);
  assert.deepEqual(axis, ['I ' + sc.main[1].toFixed(2), 'I ' + sc.main[0].toFixed(2), 'rate ' + sc.second.range[1].toFixed(sc.second.range[1] >= 100 ? 0 : 1), 'rate ' + sc.second.range[0].toFixed(1)]);
});

test('round 6 #5 — time axis: a time label that would reach the bottom-right "1m · CME time" caption is left out', async t => {
  // 31 one-minute bars (09:00 … 09:30 CT) 8 px apart: a label every 5 bars. With the newest bar (09:30) at x 830, its label
  // centred at 826 would run to 838.5 (fake measure: 5 px a character) — past the plot's right edge (834) into the caption at
  // 838; left out. Scrolled 2 bars left (its label at 810 … 822.5) it fits.
  const trades = [...Array(31).keys()].map(i => ['2026-10-07T14:' + String(i).padStart(2, '0') + ':01Z', 110, 1, 1]);
  const { c, draw } = await chartOf(trades, [], { spacing: 8 });
  t.after(() => c.dispose());
  let rec = draw(); const W = c.layout.plot.w, cap = rec.texts.find(x => x.s === '1m · CME time');
  // Round 7: the caption (65 px with the fake measure) is wider than the 66 px axis column allows from W + 4, so it ends 2 px
  // inside the column's right edge (W + 64) and starts at W − 1; a time label must end 2 px before it (by W − 3).
  assert.ok(cap); assert.equal(cap.x, W + 66 - 2 - 65); assert.equal(c.x(30), 830);
  assert.deepEqual(JSON.parse(c.canvas.dataset.timeCaption), ['1m · CME time', W - 1, 65]);
  assert.deepEqual(c.canvas.dataset.timeLabels.split('|'), ['09:05', '09:10', '09:15', '09:20', '09:25']);
  c.view.rightIndex = 32; rec = draw();
  assert.deepEqual(c.canvas.dataset.timeLabels.split('|'), ['09:05', '09:10', '09:15', '09:20', '09:25', '09:30']);
  for (const l of rec.texts.filter(x => /^09:\d\d$/.test(x.s) && x.y > c.layout.plot.h)) assert.ok(l.x + l.s.length * 5 / 2 <= W - 3, l.s + ' clear of the caption');
});

test('round 6 #6 — a TD Wall label flush with the plot\'s right edge reads over a later candle\'s wick: an opaque chip drawn after the wick', async t => {
  // Bar 1 has a long wick (100 … 115, body 100 … 101); a wall band from bar 2 (the newest) at 108 has its 51-character label
  // flush with the plot's right edge (577 … 832) just over the band — across bar 1's wick, clear of every body.
  const trades = [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:00:02Z', 101, 5, 1], ['2026-10-07T14:01:01Z', 100, 5, 1], ['2026-10-07T14:01:02Z', 115, 5, 1], ['2026-10-07T14:01:03Z', 101, 5, -1],
    ['2026-10-07T14:02:01Z', 100, 5, 1], ['2026-10-07T14:02:02Z', 101, 5, 1]];
  const { c, draw } = await chartOf(trades, [dpStudy()], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 20 });
  t.after(() => c.dispose());
  const wall = 'bid wall 579 · absorbed 0% · pulled (mbo) · thr 200';
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [], _zones: [{ from: 2, to: null, top: 108, bottom: 108, kind: 'bull', filled: true, known: 2, weight: 1.3, label: wall }] } }));
  const rec = draw(), ti = rec.ops.findIndex(o => o.op === 'fillText' && o.s === wall), chip = rec.ops[ti - 1], txt = rec.ops[ti];
  assert.equal(txt.x, 834 - 2 - wall.length * 5);
  const wick = rec.ops.findIndex(o => o.op === 'fillRect' && o.x === Math.round(c.x(1)) - 0.5 && o.w === 1);
  assert.ok(wick >= 0 && wick < ti - 1, 'the wick drawn before the chip');
  const wk = rec.ops[wick]; assert.ok(wk.y < txt.y - 5.5 && wk.y + wk.h > txt.y + 5.5 && chip.x < wk.x && chip.x + chip.w > wk.x + 1, 'the wick runs under the label');
  assert.equal(chip.style, 'rgba(13,13,13,0.94)', 'opaque enough: the wick shows at 6 % under the text');
});

// ---- fix/desk-r7 (round 7 review, replays 2026-10-23 and 2026-10-12; docs/handoff/2026-10-24-fix-desk-r7.md) ----------------

test('round 7 #1 — label space: a glyph on a bar is moved outwards (whole 12 px steps) until 2 px clear of every glyph already on that bar', async () => {
  const { GLYPH_GAP } = await import('../src/desk/chart/mark-labels.ts');
  assert.equal(GLYPH_GAP, 2);
  const s = new LabelSpace({ w: 400, h: 300 }), boxAt = kind => y => ({ x: 95, y: kind === 'high' ? y - 3 : y - 5, w: 10, h: 8 });
  s.glyph({ shape: 'triangle', runs: [markTriangle(100, 92, 'high')], color: '#f00', hollow: false, box: boxAt('high')(92), bar: 3 }); // ▼ box 89 … 97
  // A ▲ of the same bar wanted at 98 (box 93 … 101) overlaps it: moved down 12 → 110 (box 105 … 113, 8 px clear).
  assert.equal(s.stackGlyph(3, 98, 1, boxAt('low')), 110);
  // At 104 (box 99 … 107: 2 px from 97) it stays; on another bar nothing moves.
  assert.equal(s.stackGlyph(3, 104, 1, boxAt('low')), 104); assert.equal(s.stackGlyph(4, 98, 1, boxAt('low')), 98);
  // A ▼ wanted at 92 again (same place) is moved up by a step: 80 (box 77 … 85).
  assert.equal(s.stackGlyph(3, 92, -1, boxAt('high')), 80);
});

test('round 7 #1 — a ▼ and a ▲ at close prices on one bar (two studies, over a candle body): both glyphs whole, apart, every plate under every glyph, each leader to its own glyph', async t => {
  // Bar 0 sold 110 → 100 (down candle, body 100 … 110). Study dp: ▼ at 104 (centre y(104) − 8, box y(104) − 11 … − 3). Study
  // dq: ▲ at 105, wanted at y(105) + 8 = y(104) − 2 (box y(104) − 7 … + 1) — inside the ▼'s box (round 7 review: the ▼'s plate
  // hid it). It is moved down a whole step: y(104) + 10 (box + 5 … + 13). Both lie on the body: each on a plate, drawn first.
  const trades = [['2026-10-07T14:00:01Z', 110, 5, -1], ['2026-10-07T14:00:02Z', 100, 5, -1], ['2026-10-07T14:01:01Z', 101, 5, 1], ['2026-10-07T14:01:02Z', 103, 5, 1]];
  const { c, draw } = await chartOf(trades, [dpStudy(), { ...dpStudy(), id: 'dq' }], { panes: [{ study: 'study:dp', height: 0.15 }], spacing: 40 });
  t.after(() => c.dispose());
  override(c, 'dp', v => ({ ...v, values: { ...v.values, _marks: [{ index: 0, known: 0, tick: 104, kind: 'high', confirmed: true, label: '▼ sell' }], _zones: [] } }));
  const real = c.studyValues.bind(c);
  c.studyValues = () => { const v = real(); return { ...v, dq: { ...v.dq, values: { ...v.dq.values, _marks: [{ index: 0, known: 0, tick: 105, kind: 'low', confirmed: true, label: '▲ accel' }], _zones: [] } } }; };
  const rec = draw(), x = c.x(0), y = c.y(104), PLATE = 'rgba(13,13,13,0.92)';
  const tri = rec.ops.map((o, i) => [o, i]).filter(([o]) => o.op === 'fill' && o.path.length === 3 && Math.abs(Math.min(...o.path.map(q => q[0])) - (x - 5)) < 1e-6);
  assert.equal(tri.length, 2, 'both triangles drawn');
  const boxOf = path => { const xs = path.map(q => q[0]), ys = path.map(q => q[1]); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
  const [down, up] = tri.map(([o]) => boxOf(o.path)).sort((p, q) => p.y - q.y);
  assert.ok(Math.abs(down.y - (y - 11)) < 1e-6 && Math.abs(up.y - (y + 5)) < 1e-6, 'the ▲ moved a whole step down, the ▼ in place');
  assert.ok(up.y - (down.y + down.h) >= 2, 'at least GLYPH_GAP apart');
  // Plates: one per glyph (both on the body), every one drawn before any glyph op, none over the other glyph.
  const plates = rec.ops.map((o, i) => [o, i]).filter(([o]) => o.op === 'fillRect' && o.style === PLATE), firstGlyph = rec.ops.findIndex(o => o.op === 'stroke' && o.style === HALO && o.path.length === 3);
  assert.equal(plates.length, 2); assert.ok(plates.every(([, i]) => i < firstGlyph), 'plates under every glyph');
  for (const [p] of plates) { const own = overlap(p, down) ? down : up, other = own === down ? up : down; assert.ok(!overlap(p, other), 'a plate over the other glyph'); }
  // Labels: never over either glyph; a leader (if any) starts on its own glyph's box.
  for (const [s, own] of [['▼ sell', down], ['▲ accel', up]]) {
    const l = rec.texts.find(q => q.s === s); assert.ok(l, s + ' drawn'); const lb = labelBox(l);
    assert.ok(!overlap(lb, down) && !overlap(lb, up), s + ' clear of both glyphs');
    for (const p of rec.paths.filter(q => q.how === 'stroke' && q.path.length === 2 && !q.dash.length && Math.hypot(q.path[1][0] - q.path[0][0], q.path[1][1] - q.path[0][1]) < 60)) {
      const [x2, y2] = p.path[1]; if (!(x2 >= lb.x - 1e-6 && x2 <= lb.x + lb.w + 1e-6 && y2 >= lb.y - 1e-6 && y2 <= lb.y + lb.h + 1e-6)) continue;
      const [x1, y1] = p.path[0]; assert.ok(x1 >= own.x - 1e-6 && x1 <= own.x + own.w + 1e-6 && y1 >= own.y - 1e-6 && y1 <= own.y + own.h + 1e-6, s + '\'s leader to its own glyph');
    }
  }
});

/** The overlay context of chart `c` recording rects (with fill colour) and texts. */
const recordOverlay = c => { const orec = []; c.octx = new Proxy(c.octx, { get: (o, k) => k === 'fillText' ? (s, x, y) => orec.push({ op: 'text', s: String(s), x, y }) : k === 'fillRect' ? (x, y, w, h) => orec.push({ op: 'rect', x, y, w, h, style: o.fillStyle }) : typeof o[k] === 'function' ? o[k].bind(o) : o[k], set: (o, k, v) => { o[k] = v; return true; } }); return orec; };

test('round 7 #4 — price axis: the crosshair\'s and a linked crosshair\'s price labels stack with the tags — last price readable, countdown never covered', async t => {
  const trades = [['2026-10-07T14:00:01Z', 100, 5, 1], ['2026-10-07T14:01:01Z', 104, 5, 1]];
  const { c, draw } = await chartOf(trades, [], { spacing: 20 });
  t.after(() => c.dispose());
  c.clock = () => us('2026-10-07T14:01:30Z'); c.view.top = 110; draw();
  const ly = c.y(104), tags = JSON.parse(c.canvas.dataset.axisTags), ax = c.layout.axis.x;
  assert.equal(tags.countdown, ly + 16, 'the countdown directly under the last-price tag');
  const cd = c.canvas.dataset.progress; assert.ok(cd);
  // Linked crosshair (F07.04) at the last price: its label (ly ± 8) on the last-price tag. The tag moves to its price's side
  // (down: ly + 16), so the countdown moves under it (ly + 24 + 7 = ly + 31); both originals cleared first.
  let orec = recordOverlay(c); c.hover = null; c.setCrosshairTime(c.bars[1].start, { key: c.instKey(), tick: 104 }); c.renderOverlay();
  assert.deepEqual(JSON.parse(c.overlay.dataset.axisStack), [['last', ly + 16], ['countdown', ly + 31]]);
  assert.equal(c.overlay.dataset.linkedLast, String(ly + 16));
  const drawn = (r, s) => r.filter(o => o.op === 'text' && o.s === s && o.x >= ax);
  assert.deepEqual(drawn(orec, '26.00').map(o => o.y), [ly, ly + 16], 'the linked label at its price, the last price beside it');
  assert.deepEqual(drawn(orec, cd).map(o => o.y), [ly + 31]);
  // Nothing drawn after the countdown's own chip covers it, and its chip covers no other label.
  const chipAt = (r, yc, h) => r.findIndex(o => o.op === 'rect' && o.x === ax + 1 && o.y === yc - h / 2 && o.h === h && o.style !== 'rgba(13,13,13,1)');
  const covers = (o, y0, y1) => o.op === 'rect' && o.x <= ax + 10 && o.x + o.w >= ax + 2 && o.y < y1 && o.y + o.h > y0;
  const cdi = orec.findIndex(o => o.op === 'text' && o.s === cd);
  assert.ok(orec.slice(cdi + 1).every(o => !covers(o, ly + 31 - 7, ly + 31 + 7)), 'countdown not covered');
  assert.ok(chipAt(orec, ly + 16, 16) >= 0 && chipAt(orec, ly + 31, 14) >= 0, 'each on its own chip');
  // The pointer 6 px under the last price (round 6 case): its label ly − 2 … ly + 14 covers the tag and the countdown (ly + 9 …
  // ly + 23). The last price goes over the label (ly − 10), the countdown under it (ly + 14 + 7 = ly + 21).
  c.setCrosshairTime(null); orec = recordOverlay(c); c.hover = { x: 100, y: ly + 6 }; c.renderOverlay();
  assert.deepEqual(JSON.parse(c.overlay.dataset.axisStack), [['last', ly - 10], ['countdown', ly + 21]]);
  assert.equal(c.overlay.dataset.crosshairLast, String(ly - 10));
  const ci = orec.findIndex(o => o.op === 'text' && o.s === cd);
  assert.ok(ci >= 0 && orec[ci].y === ly + 21 && orec.slice(ci + 1).every(o => !covers(o, ly + 14, ly + 28)), 'countdown readable under the crosshair label');
  const crossLabel = orec.findIndex(o => o.op === 'text' && o.y === ly + 6 && o.x === ax + 6);
  assert.ok(crossLabel >= 0 && orec.slice(crossLabel + 1).every(o => !covers(o, ly - 2, ly + 14)), 'nothing over the crosshair label');
});

test('round 7 #5 — TD Reload pane: every axis readout fits the axis column, its caption shortened alike for both readouts of a scale', async t => {
  const { c, draw } = await chartOf(deltaFixture(), [{ id: 'rl', type: 'lib:tdreload', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdreload'].defaults } }], { panes: [{ study: 'study:rl', height: 0.25 }], spacing: 20 });
  t.after(() => c.dispose());
  const n = c.bars.length;
  const { OWN_FLOW_STUDIES } = await import('../src/core/ownstudies.mjs');
  override(c, 'rl', v => ({ ...v, error: undefined, def: v?.def ?? OWN_FLOW_STUDIES.tdreload, p: v?.p ?? {}, values: { reloads: Array(n).fill(1), pulled: Array.from({ length: n }, (_, i) => 40 + 30 * i), threshold: Array.from({ length: n }, (_, i) => 640 + i * 10), _marks: [], _zones: [] } }));
  draw();
  const sc = JSON.parse(c.canvas.dataset.paneScale_rl), ro = JSON.parse(c.canvas.dataset.paneAxis_rl);
  assert.ok(sc.second, 'a second scale (threshold far above the pulled histogram)');
  // Fake measure: 5 px a character; room AXIS_W − 8 = 58 px → at most 11 characters. "pulled 280.00" (13) → "pul. 280.00";
  // "threshold 720" (13) → "thres. 720" … the longest prefix with which both readouts of the scale fit.
  assert.ok(ro.every(s => s.length * 5 <= 58), ro.join(' | '));
  const [mHi, mLo, sHi, sLo] = ro, pre = s => s.split(' ')[0];
  assert.equal(pre(mHi), pre(mLo)); assert.equal(pre(sHi), pre(sLo)); assert.ok('pulled'.startsWith(pre(mHi).replace('.', '')) && 'threshold'.startsWith(pre(sHi).replace('.', '')));
  assert.ok(mHi.endsWith(' ' + sc.main[1].toFixed(2)) && sHi.endsWith(' ' + sc.second.range[1].toFixed(sc.second.range[1] >= 100 ? 0 : 1)), 'values whole');
  // A caption that fits stays whole (TD Pace's "I" / "rate": round 6 #4 test).
});

test('round 7 #6 — Confluence Identifier: band label over its band (not inside), members with prices in the hover / Inspector, price on its own pane scale', async t => {
  const cf = (extra = {}) => ({ id: 'cf', type: 'lib:tdconfluence', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdconfluence'].defaults, ...extra } });
  const { c, draw } = await chartOf(confluenceTrades(false), [cf()], { spacing: 20 });
  t.after(() => c.dispose());
  const rec = draw(), z = c.studyValues().cf.values._zones;
  assert.equal(z.length, 1); assert.deepEqual([z[0].bottom, z[0].top], [30705, 30706]);
  // (a) The band spans y(30706.5) … y(30704.5); its label just over it (2 px clear), never inside.
  const l = rec.texts.find(q => q.s === z[0].label); assert.ok(l, z[0].label);
  const lb = labelBox(l), y0 = c.y(30706.5), y1 = c.y(30704.5);
  assert.ok(lb.y + lb.h <= y0 - 2 + 1e-9 || lb.y >= y1 + 2 - 1e-9, 'beside (over / under) the band, not inside');
  // (b) The members of the band at bar 1, sorted by price, with their prices (VWAP 30705.33 ticks → 7676.33).
  const at = c.studiesAt(1).find(s => s.label.startsWith('Confluence'));
  assert.deepEqual(at.bands, [{ label: z[0].label, members: [['IB L', 30705], ['dev POC', 30705], ['VWAP', 30705 + 1 / 3], ['IB H', 30706]] }]);
  const { inspectionHtml } = await import('../src/desk/chart/inspect.ts');
  assert.ok(inspectionHtml(c.inspect(1), String).includes('bands: ' + z[0].label + ' — members IB L 7676.25, dev POC 7676.25, VWAP 7676.33, IB H 7676.50'));
  // (c) In a pane: price (≈ 7676) and score / count (0 … 4) on separate scales, the price scale captioned in its colour.
  const p = await chartOf(confluenceTrades(), [cf({ place: 'pane' })], { panes: [{ study: 'study:cf', height: 0.25 }], spacing: 20 });
  t.after(() => p.c.dispose());
  p.draw();
  const sc = JSON.parse(p.c.canvas.dataset.paneScale_cf), ro = JSON.parse(p.c.canvas.dataset.paneAxis_cf);
  // One price in view (7676.25): its scale is widened ± 1 as every flat pane scale (scaleOf).
  assert.deepEqual(sc.second, { keys: ['price'], range: [7675.25, 7677.25] }); assert.deepEqual(sc.main, [0, 4]);
  assert.deepEqual(ro.slice(0, 2), ['score 4.00', 'score 0.00']);
  assert.deepEqual(ro.slice(2), ['pr. 7677.25', 'pr. 7675.25'], 'captioned, shortened alike to fit ("price 7677.25" is 65 px)');
});

// ---- looks round 8 review (October 25; STATUS Wave 1 "Confluence hover member list"): the hover at a band names its members ----

// The round-8 harness read the hover at the band's price on the newest bar and got the bar's own row ("7676.50 Bid 84 × Ask 71 …")
// or nothing: the members were only in the bar details (hoverDetail, off by default, and shown only where no other hover is) and
// the Inspector. Now the band under the pointer names them first. Expected values by hand: confluenceTrades(false) gives bar 0
// (13:30: 30705 ×10 buy, ×10 sell) and bar 1 (13:31: 30706 ×10 buy); the band 30705–30706 (IB L, dev POC, VWAP 30705.33, IB H) is
// drawn from the session start to the newest bar. With a third bar at 30720 (13:32, inside the IB window) the levels at bar 2 are
// IB L 30705, dev POC 30705, VWAP (30705·20 + 30706·10 + 30720) / 31 = 30705.806 and IB H 30720: one cluster of three types
// {IB L, dev POC, VWAP} (score 3, provisional: VWAP develops) 30705–30705.81, outside bar 2's own range 30719–30721.
test('round 8 #1 — Confluence Identifier: the band under the pointer names its members in the hover, over a bar and beside it', async t => {
  const cf = { id: 'cf', type: 'lib:tdconfluence', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdconfluence'].defaults } };
  const { c, draw } = await chartOf(confluenceTrades(false), [cf], { spacing: 20 });
  t.after(() => c.dispose());
  draw(); const z = c.studyValues().cf.values._zones; assert.equal(z.length, 1);
  const band = '<b>Confluence ' + z[0].label + '</b> · members IB L 7676.25, dev POC 7676.25, VWAP 7676.33, IB H 7676.50';
  const lines = () => c.tooltip.style.display === 'none' ? null : c.tooltip.innerHTML.split('<br>');
  // Over bar 1 at the band's top (its own price range): the band first, then the bar's row — hoverDetail off (the default).
  c.hover = { x: c.x(1), y: c.y(30706) }; c.renderOverlay();
  assert.deepEqual(lines(), [band, '<b>7676.50</b>', 'Bid 0 × Ask 10', 'Δ +10 · Vol 10']);
  // Over bar 0 at the band's top (one tick over its only price, still the row's ± 1): the band, then an empty row.
  c.hover = { x: c.x(0), y: c.y(30706) }; c.renderOverlay();
  assert.deepEqual(lines(), [band, '<b>7676.50</b>', 'Bid 0 × Ask 0', 'Δ +0 · Vol 0']);
  // Two ticks under the band, outside bar 1's range: nothing (as before).
  c.hover = { x: c.x(1), y: c.y(30703) }; c.renderOverlay();
  assert.equal(lines(), null);
  // A renamed instance names itself.
  c.setConfig({ studies: [{ ...cf, name: 'My levels' }] }); draw();
  c.hover = { x: c.x(1), y: c.y(30705) }; c.renderOverlay();
  assert.equal(lines()[0], band.replace('<b>Confluence ', '<b>My levels '));
  // The band beside a bar's range: its members alone (bar 2 at 30720; the band 30705–30705.81 holds tick 30705 only).
  const late = await chartOf([...confluenceTrades(false), ['2026-10-07T13:32:01Z', 30720, 1, 1]], [cf], { spacing: 20 });
  t.after(() => late.c.dispose());
  late.draw(); const z2 = late.c.studyValues().cf.values._zones; assert.equal(z2.length, 1);
  assert.deepEqual([z2[0].bottom, Math.round(z2[0].top * 1000) / 1000], [30705, 30705.806]); assert.match(z2[0].label, /^×3 (IB L, dev POC|dev POC, IB L), VWAP \(provisional\)$/); // the label's tie order is the study's
  late.c.hover = { x: late.c.x(2), y: late.c.y(30705) }; late.c.renderOverlay();
  assert.deepEqual(late.c.tooltip.innerHTML.split('<br>'), ['<b>Confluence ' + z2[0].label + '</b> · members IB L 7676.25, dev POC 7676.25, VWAP 7676.45']); // members by price (stable: IB L before dev POC)
  late.c.hover = { x: late.c.x(2), y: late.c.y(30706) }; late.c.renderOverlay(); // tick 30706 lies inside the drawn band (to top + 0.5 = 30706.31)
  assert.deepEqual(late.c.tooltip.innerHTML.split('<br>'), ['<b>Confluence ' + z2[0].label + '</b> · members IB L 7676.25, dev POC 7676.25, VWAP 7676.45']);
  late.c.hover = { x: late.c.x(2), y: late.c.y(30707) }; late.c.renderOverlay(); // over the drawn band, beside the bar: nothing
  assert.equal(late.c.tooltip.style.display, 'none');
  // A hidden instance (computed, not drawn) has no band on screen: the bar's row alone.
  late.c.setConfig({ studies: [{ ...cf, hidden: true }] }); late.draw();
  late.c.hover = { x: late.c.x(1), y: late.c.y(30706) }; late.c.renderOverlay();
  assert.deepEqual(late.c.tooltip.innerHTML.split('<br>'), ['<b>7676.50</b>', 'Bid 0 × Ask 10', 'Δ +10 · Vol 10']);
});
