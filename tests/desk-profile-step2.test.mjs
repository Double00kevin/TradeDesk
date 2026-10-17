// Profile step 2 remainder — session volume profiles (PROJECT F09.04 / F09.05; src/desk/profiles.ts and the chart's
// "Session volume profiles" study): the ratio and imbalance display modes, levels (naked POC / VAH / VAL and nodes) on every
// scope, and the fixed profile column. Expected values come from the rules in docs/STUDIES.md#profile-layouts, worked by
// hand in the comments from the raw trades — never from the functions under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { anchorText } from '../src/core/vwap.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { sessionLevels, firstTouch, timeBoundary } = await import('../src/desk/levels.ts');
const { finishProfile } = await import('../src/desk/studies.ts');
const { profileLayout, rangesLayout, barsProfile, layoutLevels, rowRatio, rowImbalances, variantRows, defaultLayoutSettings, readLayoutSettings } = await import('../src/desk/profiles.ts');

const us = iso => Date.parse(iso) * 1000;
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side] of trades) t.push(us(iso), tick, size, side, 0); return t; };
const barsOf = (spec, tape, s0) => { const b = new BarBuilder(spec, s0); b.update(tape); return b.bars; };
const set = x => ({ ...defaultLayoutSettings(), ...x });
const seg = u => segmentStart('CME', u / 1000); // ms keys, as the chart's segmentOf
const profileOf = rows => { const m = new Map(); let total = 0; for (const [t, r] of rows) { m.set(t, [...r]); total += r[0] + r[1] + r[2]; } return finishProfile(m, total, 0.7); };

// Three CME trading sessions (CDT, UTC−5), one trade a minute — the profile-scopes fixture:
//  A (trading date 10-06, opens 10-05 17:00 CDT = 22:00Z): 22:10 100×5 sell, 22:20 101×2 buy, 22:30 100×3 buy, 23:00 102×10 sell
//  B (10-07): 10-06 22:05 105×4 buy, 22:06 106×4 sell, 10-07 14:00 104×1 no side
//  C (10-08): 10-07 22:01 103×2 sell, 10-08 13:00 102×1 buy, 13:01 107×1 buy
// One-minute bars: A = bars 0–3, B = 4–6, C = 7–9 (10-08 13:00 is bar 8).
const S0 = us('2026-10-05T22:00:00Z');
const TRADES = [['2026-10-05T22:10:00Z', 100, 5, -1], ['2026-10-05T22:20:00Z', 101, 2, 1], ['2026-10-05T22:30:00Z', 100, 3, 1], ['2026-10-05T23:00:00Z', 102, 10, -1],
  ['2026-10-06T22:05:00Z', 105, 4, 1], ['2026-10-06T22:06:00Z', 106, 4, -1], ['2026-10-07T14:00:00Z', 104, 1, 0],
  ['2026-10-07T22:01:00Z', 103, 2, -1], ['2026-10-08T13:00:00Z', 102, 1, 1], ['2026-10-08T13:01:00Z', 107, 1, 1]];

test('ratio rows by hand: larger side ÷ smaller toward the larger, (ratio − 1) ÷ (cap − 1) of the half width, one-sided full, no side nothing', () => {
  // ask 12, bid 3 → ask 4.0: at cap 4 full; at cap 7 (4 − 1) / (7 − 1) = 0.5.
  assert.deepEqual(rowRatio({ sell: 3, buy: 12 }, 4), { side: 'ask', ratio: 4, len: 1 });
  assert.deepEqual(rowRatio({ sell: 3, buy: 12 }, 7), { side: 'ask', ratio: 4, len: 0.5 });
  // bid 5, ask 4 → bid 1.25 → 0.25 / 3 = 1/12 at cap 4.
  const r = rowRatio({ sell: 5, buy: 4 }, 4); assert.equal(r.side, 'bid'); assert.equal(r.ratio, 1.25); assert.ok(Math.abs(r.len - 1 / 12) < 1e-12);
  // Above the cap: still full (at most the half width).
  assert.deepEqual(rowRatio({ sell: 1, buy: 30 }, 4), { side: 'ask', ratio: 30, len: 1 });
  assert.deepEqual(rowRatio({ sell: 4, buy: 4 }, 4), { side: null, ratio: 1, len: 0 }); // equal: nothing drawn
  assert.deepEqual(rowRatio({ sell: 0, buy: 3 }, 4), { side: 'ask', ratio: Infinity, len: 1 }); // one-sided
  assert.deepEqual(rowRatio({ sell: 2, buy: 0 }, 4), { side: 'bid', ratio: Infinity, len: 1 });
  assert.deepEqual(rowRatio({ sell: 0, buy: 0 }, 4), { side: null, ratio: null, len: 0 }); // unknown side only
});

test('imbalances on profile rows by hand: the footprint\'s diagonal rule, one display row apart, stacked runs, zero opposite cells', () => {
  const rows = p => variantRows(profileOf(p), 1);
  // STUDIES worked example (ratio 3, minimum 5): 101 bid 2 ask 9; 100 bid 3 ask 1 → 101 buy (9 ≥ 5 and 9 ≥ 3 × 3); 100 bid 3 < 5 → none.
  let x = rowImbalances(rows([[101, [2, 9, 0]], [100, [3, 1, 0]]]), 1, 3, 5, 3);
  assert.deepEqual([[...x.buy], [...x.sell], x.stackedBuy, x.stackedSell], [[101], [], [], []]);
  // Stacked: 103 ask 20 vs bid(102) 2 → 20 ≥ 6 ✓; 102 ask 18 vs bid(101) 4 → 18 ≥ 12 ✓; 101 ask 15 vs bid(100) 5 → 15 ≥ 15 ✓;
  // 100 ask 1 < 5. Sell at 100: bid 5 vs ask(101) 15 → 5 < 45. Three consecutive buy rows → one stacked run 101–103.
  x = rowImbalances(rows([[103, [1, 20, 0]], [102, [2, 18, 0]], [101, [4, 15, 0]], [100, [5, 1, 0]]]), 1, 3, 5, 3);
  assert.deepEqual([[...x.buy].sort(), [...x.sell], x.stackedBuy], [[101, 102, 103], [], [[101, 103]]]);
  // A zero opposite cell counts only when the volume alone reaches minimum × ratio (15): 105 ask 10 over nothing → none; ask 15 → buy.
  assert.deepEqual([...rowImbalances(rows([[105, [0, 10, 0]]]), 1, 3, 5, 3).buy], []);
  assert.deepEqual([...rowImbalances(rows([[105, [0, 15, 0]]]), 1, 3, 5, 3).buy], [105]);
  // Unknown-side volume is in neither side: 101 ask 4 + 50 unknown is not ≥ 5.
  assert.deepEqual([...rowImbalances(rows([[101, [0, 4, 50]], [100, [1, 0, 0]]]), 1, 3, 5, 3).buy], []);
  // Rows of 2 ticks: ticks 100 [1,0], 101 [2,1], 102 [2,4], 103 [0,5] → row 100–101 bid 3 ask 1, row 102–103 bid 2 ask 9 → the row
  // below 102 is the 100 row (one display row): 9 ≥ 3 × 3 → buy at 102.
  x = rowImbalances(variantRows(profileOf([[100, [1, 0, 0]], [101, [2, 1, 0]], [102, [2, 4, 0]], [103, [0, 5, 0]]]), 2), 2, 3, 5, 3);
  assert.deepEqual([...x.buy], [102]);
});

test('naked POC / VAH / VAL on session profiles by hand: complete profiles only, until a later trade at the price', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape, S0);
  const ss = sessionLevels(bars, { segmentOf: seg, keyUs: 1000, tape, loadedFromUs: S0, developing: false }).sessions;
  const lay = profileLayout(ss, set({ layout: 'multiple', sessions: 3 }));
  // A: 100 = 8, 101 = 2, 102 = 10 → POC 102; 70 % of 20 = 14: above (103, 104) 0 < below (101, 100) 10 → 20 → VAL 100, VAH 102.
  //    Later trades: 102 at 10-08 13:00 (bar 8, session C) → POC and VAH touched at 8; 100 never again → VAL naked.
  // B: 104 = 1, 105 = 4, 106 = 4 → POC tie 105/106 → lower 105; 70 % of 9 = 6.3: above 106 (+107) 4 > below 104 (+103) 1 → 8 → VAH 106, VAL 105.
  //    C trades 103, 102, 107 only → all three naked.
  // C: developing (the newest session) → none.
  const r = layoutLevels(bars, lay.profiles, { naked: true, kinds: ['poc', 'vah', 'val'], tape, segmentOf: seg });
  assert.deepEqual(r.levels.map(l => l.naked.map(n => [n.kind, n.tick, n.touchedAt])), [
    [['poc', 102, 8], ['vah', 102, 8], ['val', 100, null]],
    [['poc', 105, null], ['vah', 106, null], ['val', 105, null]],
    []]);
  // The composite of all three is developing (holds C): no naked levels, stated.
  const comp = profileLayout(ss, set({ layout: 'composite', sessions: 3 }));
  const rc = layoutLevels(bars, comp.profiles, { naked: true, tape, segmentOf: seg });
  assert.deepEqual(rc.levels[0].naked, []);
  assert.ok(rc.notes.some(n => n.text === 'naked levels: no complete profile yet (a developing profile has none)'));
});

test('naked POC on a typed range ends at the range end, not the session end — a trade after it in the same session counts, on 1- and 60-minute bars', () => {
  // Range 2026-10-05 17:00 → 17:30 CDT = 22:00Z → 22:30Z: 22:10 100×5, 22:20 101×2 → POC 100 (5 > 2); the 22:30 trade is exactly at
  // the (exclusive) end, so it is not in the range — and it is the first trade at 100 at or after the end (same session A): one-minute
  // bar 2; on 60-minute bars it is inside the 22:00 bar (bar 0), which crosses the range end — only its trades from 22:30 on count.
  const tape = tapeOf(TRADES), text = anchorText(us('2026-10-05T22:00:00Z'), 'CME') + ' → ' + anchorText(us('2026-10-05T22:30:00Z'), 'CME');
  for (const [seconds, at] of [[60, 2], [3600, 0]]) {
    const bars = barsOf({ kind: 'time', seconds }, tape, S0);
    const lay = rangesLayout(bars, set({ layout: 'ranges', ranges: text }), { exchange: 'CME', tape, loadedFromUs: S0, fmt: u => anchorText(u, 'CME') });
    assert.deepEqual([lay.profiles.length, lay.profiles[0].profile.poc, lay.profiles[0].developing, lay.profiles[0].boundary], [1, 100, false, { kind: 'time', us: us('2026-10-05T22:30:00Z') }], String(seconds));
    const r = layoutLevels(bars, lay.profiles, { naked: true, tape, segmentOf: seg });
    assert.deepEqual(r.levels[0].naked.map(n => [n.tick, n.touchedAt]), [[100, at]], String(seconds));
  }
  // An open range (the data ends inside it) is developing: no naked levels.
  const bars = barsOf({ kind: 'time', seconds: 60 }, tape, S0), open = anchorText(us('2026-10-08T12:00:00Z'), 'CME') + ' → ' + anchorText(us('2026-10-08T20:00:00Z'), 'CME');
  const lay = rangesLayout(bars, set({ layout: 'ranges', ranges: open }), { exchange: 'CME', tape, loadedFromUs: S0, fmt: u => anchorText(u, 'CME') });
  assert.equal(lay.profiles[0].developing, true);
  assert.deepEqual(layoutLevels(bars, lay.profiles, { naked: true, tape, segmentOf: seg }).levels[0].naked, []);
});

test('naked POC on whole-bar scopes (swing legs, visible bars): the bars after the profile\'s last bar', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape, S0);
  // Bars 0–1: 100×5, 101×2 → POC 100; the next bar trading 100 is bar 2 (22:30).
  // Bars 0–3 (session A's bars): POC 102 → bar 8; VAL 100 → never again after bar 3.
  const d1 = barsProfile(bars, 0, 1, 0.7, false), d2 = barsProfile(bars, 0, 3, 0.7, false);
  assert.deepEqual([d1.boundary, d1.profile.poc, d2.profile.poc, d2.profile.val], [{ kind: 'bars' }, 100, 102, 100]);
  const r = layoutLevels(bars, [d1, d2], { naked: true, kinds: ['poc', 'val'], tape, segmentOf: seg });
  assert.deepEqual(r.levels.map(l => l.naked.map(n => [n.kind, n.tick, n.touchedAt])), [[['poc', 100, 2], ['val', 100, 2]], [['poc', 102, 8], ['val', 100, null]]]);
});

test('the shared touch rule at a time boundary: a history bar crossing the end is not counted (stated), one without price detail is judged by its range', () => {
  // bar 0 before the end (150); bar 1 a history bar 100–200 crossing it; bar 2 a history bar after it without price detail, low 8 – high 12.
  const mk = (start, end, history, extra) => ({ start, end, history, fp: new Map(), volume: 1, trades: history ? 0 : 1, low: 10, high: 10, first: -1, last: -1, fpMissing: false, ...extra });
  const bars = [mk(0, 100, false, { fp: new Map([[10, [1, 0, 0]]]) }), mk(100, 200, true, { fp: new Map([[10, [1, 0, 0]]]) }), mk(200, 300, true, { fpMissing: true, volume: 5, low: 8, high: 12 })];
  assert.deepEqual(firstTouch(bars, 10, 0, timeBoundary(150)), { at: 2, byRange: true, unknown: 1 });
  // With exact price detail at a different price, the range does not count: no touch.
  bars[2] = mk(200, 300, true, { fp: new Map([[11, [0, 5, 0]]]), volume: 5, low: 8, high: 12 });
  assert.deepEqual(firstTouch(bars, 10, 0, timeBoundary(150)), { at: null, byRange: false, unknown: 1 });
});

test('volume nodes on each drawn profile: the documented worked example 1 5 9 5 1 2 8 2 1', () => {
  // STUDIES: no smoothing → HVN at the 9 (tick 102), LVN at the 1 between (104), HVN at the 8 (106); all kept at 10 %.
  const vols = [1, 5, 9, 5, 1, 2, 8, 2, 1], d = { ...barsProfile([], 0, -1, 0.7, false), profile: profileOf(vols.map((v, i) => [100 + i, [v, 0, 0]])) };
  const r = layoutLevels([], [d], { nodes: { smooth: 0, minPct: 10 }, segmentOf: seg });
  assert.deepEqual(r.levels[0].nodes.map(n => [n.kind, n.tick, n.volume, n.prominence]), [['hvn', 102, 9, 8], ['lvn', 104, 1, 7], ['hvn', 106, 8, 7]]);
  // At 80 % (need 7.2) only the top remains.
  assert.deepEqual(layoutLevels([], [d], { nodes: { smooth: 0, minPct: 80 }, segmentOf: seg }).levels[0].nodes.map(n => n.tick), [102]);
});

test('saved settings: older studies get the new defaults; malformed ratio / imbalance / level values are reported and replaced', () => {
  const d = defaultLayoutSettings();
  assert.deepEqual([d.ratioCap, d.imbRatio, d.imbMin, d.imbStack, d.naked, d.nakedVa, d.touched, d.nodes, d.smooth, d.minPct], [4, 3, 5, 3, false, false, false, false, 2, 10]);
  assert.deepEqual(readLayoutSettings({ layout: 'swings', placement: 'column', variant: 'ratio' }).settings, { ...d, layout: 'swings', placement: 'column', variant: 'ratio' });
  const bad = readLayoutSettings({ ratioCap: 1, imbRatio: 50, imbMin: 2.5, imbStack: 1, naked: 'yes', smooth: 21, minPct: 0, placement: 'floating' });
  assert.deepEqual(bad.settings, d);
  assert.equal(bad.problems.length, 8);
});

/** A chart with one session-profiles study and optionally the fixed column, on the minimal DOM. */
async function chartWith(settings, columnWidth) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: columnWidth ? [{ column: 'layouts', width: columnWidth }] : [],
    studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, ...settings } }] }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: tapeOf(TRADES), ready: true, version: 1 });
  c.setStore(store); c.frame();
  return c;
}

test('the fixed column: profiles in equal slices beside the axis (oldest left), nothing on the price plot, hovered there; the newest when they do not fit', async () => {
  let c = await chartWith({ layout: 'multiple', sessions: 3, placement: 'column', variant: 'ratio' }, 160);
  try {
    const r = c.layout.profiles[0], col = JSON.parse(c.canvas.dataset.vplayColumn), plot = JSON.parse(c.canvas.dataset.vprofiles_vp);
    // 160 px: slices of at least 24 px + 2 px gaps → floor((160 − 4 + 2) / 26) = 6 fit; 3 profiles → each (160 − 4 − 2 × 2) / 3 = 152 / 3 px.
    const sw = 152 / 3;
    assert.equal(col.hidden, 0);
    assert.deepEqual(col.slices.map(q => q.i), [0, 1, 2]);
    col.slices.forEach((q, k) => { assert.ok(Math.abs(q.x0 - (r.x + 2 + k * (sw + 2))) < 1e-9 && Math.abs(q.x1 - q.x0 - sw) < 1e-9, JSON.stringify(q)); });
    assert.deepEqual(plot.geom, []); // nothing at the bars
    // Hover session A's row 100 (bid 5, ask 3) in its slice: ratio bid ÷ ask = 5 / 3 = 1.67; row 101 (ask 2 only) is one-sided.
    c.hover = { x: col.slices[0].x0 + 2, y: c.y(100) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /bid 5 · ask 3 · total 8 · Δ -2<br>bid ÷ ask 1\.67$/);
    c.hover = { x: col.slices[0].x0 + 2, y: c.y(101) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>ask only \(one-sided: no finite ratio\)$/);
  } finally { c.dispose(); }
  // 60 px: floor((60 − 4 + 2) / 26) = 2 fit; 3 profiles → the newest 2 − 1 = 1 shown after a 24 px ‹2 marker, 60 − 4 − 24 = 32 px wide.
  c = await chartWith({ layout: 'multiple', sessions: 3, placement: 'column' }, 60);
  try {
    const r = c.layout.profiles[0], col = JSON.parse(c.canvas.dataset.vplayColumn);
    assert.deepEqual([col.hidden, col.slices.map(q => q.i), col.slices[0].x0 - r.x, col.slices[0].x1 - col.slices[0].x0], [2, [2], 26, 32]);
  } finally { c.dispose(); }
  // Column off: nothing drawn, and the study says so.
  c = await chartWith({ layout: 'latest', placement: 'column' }, 0);
  try {
    const plot = JSON.parse(c.canvas.dataset.vprofiles_vp);
    assert.deepEqual(plot.geom, []);
    assert.ok(plot.notes.includes('warn: placed in the fixed profile column, which is off: nothing is drawn — turn on Profile columns → Session profiles (VP-LAY)'));
  } finally { c.dispose(); }
});

test('the chart: naked levels and nodes in the inspection data equal the hand-worked values; imbalance rows hovered with their comparison', async () => {
  const c = await chartWith({ layout: 'multiple', sessions: 3, naked: true, nakedVa: true, nodes: true, smooth: 0, minPct: 10, variant: 'imbalance', imbMin: 1, imbRatio: 2 });
  try {
    const d = JSON.parse(c.canvas.dataset.vprofiles_vp);
    // As the session test above: A POC/VAH 102 touched at bar 8, VAL 100 naked; B all naked; C developing.
    assert.deepEqual(d.levels.map(l => l.naked.map(n => [n[0], n[1], n[2]])), [[['poc', 102, 8], ['vah', 102, 8], ['val', 100, null]], [['poc', 105, null], ['vah', 106, null], ['val', 105, null]], []]);
    // Nodes of A (100 = 8, 101 = 2, 102 = 10; no smoothing): peaks 100 (side minima: none / 2 → prominence 6) and 102 (2 / none → 8), valley 101 (depth min(8, 10) − 2 = 6).
    assert.deepEqual(d.levels[0].nodes, [['hvn', 100], ['lvn', 101], ['hvn', 102]]);
    // Imbalance hover on A (ratio 2, minimum 1): row 101 ask 2 vs bid at 100 = 5 → 2 < 10 → none; row 100 bid 5 vs ask at 101 = 2 → 5 ≥ 4 → sell imbalance.
    const g = c.layoutGeom.find(x => x.i === 0);
    c.hover = { x: g.x0 + 2, y: c.y(100) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>sell imbalance: bid 5 ≥ 2 × ask 2 one row above$/);
    c.hover = { x: g.x0 + 2, y: c.y(101) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>no imbalance \(ratio 2, minimum 1\)$/);
  } finally { c.dispose(); }
});
