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
const { markGlyph, markTriangle, LabelSpace } = await import('../src/desk/chart/mark-labels.ts');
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
  const rec = { paths: [], texts: [] }; let path = [];
  c.ctx = new Proxy(c.ctx, { get: (o, k) => k === 'beginPath' ? () => { path = []; } : k === 'moveTo' || k === 'lineTo' ? (x, y) => path.push([x, y])
    : k === 'fill' ? () => rec.paths.push({ path, how: 'fill', style: o.fillStyle }) : k === 'stroke' ? () => rec.paths.push({ path, how: 'stroke', style: o.strokeStyle })
    : k === 'fillText' ? (s, x, y) => rec.texts.push({ s: String(s), x, y, baseline: o.textBaseline }) : k === 'measureText' ? s => ({ width: String(s).length * 5 }) : o[k],
  set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame(); c.view.spacing = spacing; c.view.rightIndex = c.bars.length - 1; c.view.follow = false;
  const draw = () => { rec.paths.length = 0; rec.texts.length = 0; c.invalidate(); c.frame(); return rec; };
  return { c, draw };
}
/** The triangle drawn centred on x (three points spanning x − 5 … x + 5). */
const triangleAt = (rec, x) => rec.paths.filter(p => p.path.length === 3 && Math.abs(Math.min(...p.path.map(q => q[0])) - (x - 5)) < 1e-6 && Math.abs(Math.max(...p.path.map(q => q[0])) - (x + 5)) < 1e-6);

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
  // The newest bar's label is drawn at its own place (next to its glyph, 8 px over the high).
  assert.ok(labels.some(l => l.x === c.x(29) + 7 && Math.abs(l.y - (c.y(110) - 8)) < 1e-6), 'newest label in place');
  // Zoomed in (60 px per bar, 10 bars in view): every visible label fits.
  c.view.spacing = 60; const r2 = draw(), i2 = JSON.parse(c.canvas.dataset.marklabels_cs);
  assert.equal(i2.hidden, 0); assert.ok(r2.texts.filter(x => x.s.startsWith('V 1')).length >= 10);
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
