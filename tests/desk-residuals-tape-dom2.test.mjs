// Batch feat/residuals-tape-dom2: order grouping by aggressor order id (F10.01, F10.05, Big Trades, bubbles), TD execution
// structure, the DOM variants POC Dynamic / Session Imbalance / Volume Swing, the DOM Cumulative Iceberg/Stop strip (E19),
// CVD size filters, Book Speed coverage, Spread smoothing, treasury change in 32nds (F11.05), the incremental order filter
// (F11.02), Stop Spotter swing pools in the MBO panel and the non-chart panel shortcuts (F19.04). Rules:
// docs/DEFINITIONS.md#tape-dom-residuals. Every expected value is worked by hand in the comments from the inputs written
// here, through the real paths (MarketStore, tapeflow, dom.ts, domstudies, the panels on the minimal DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { groupPrints, tapeRows, SpeedIndex, instantSpeed, bigTradeBubbles, orderKey, orderStructure, structureText, TAPEFLOW_VERSION } from '../src/core/tapeflow.mjs';
import { PocDynamic, pocMarks, sessionImbalanceRows, volumeSwingMarks, iceStopBuckets, CvdFlow, bookSpeedCoverage, spreadSmoothed, OrderFilterCache } from '../src/core/domstudies.mjs';
import { studyParams } from '../src/core/studylib.mjs';

const dom = await import('../src/desk/dom.ts');
const { MarketStore } = await import('../src/desk/store.ts');
const { BarBuilder } = await import('../src/desk/bars.ts');
const sc = await import('../src/desk/shortcuts.ts');
const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, description: 'E-mini S&P', type: 'future', currency: 'USD', pointValue: 50, display: '', root: 'ES', source: 'sim' };
const SESSION = us('2026-10-06T22:00:00Z');
function snapshotMsg(tape, extra = {}) {
  return { inst: ES, source: 'sim', tapeLength: tape.length, tape: tape.encode(), tapeNotes: {}, book: { bids: [[20003, 10, 4], [20002, 7, 0]], asks: [[20005, 12, 3], [20006, 9, 0]], state: 'ready' },
    bbo: { bid: 20003, bidSize: 10, ask: 20005, askSize: 12 }, stats: {}, mbo: { levels: [], state: 'empty' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 },
    history: 'none', sessionStart: SESSION, signals: [], ...extra };
}
/** A tape from [timeUs, tick, size, side, flags?] rows. */
function tapeOf(rows) { const t = new Tape(64); for (const [time, tick, size, side, flags = 0] of rows) t.push(time, tick, size, side, flags); return t; }

// ---- R1 order grouping by aggressor order id -------------------------------------------------------------------------

const T = us('2026-10-07T14:00:00Z');
/** The validation tape of DEFINITIONS #td-order-grouping: [time, tick, size, side, aggressor id, passive id]. */
const R1 = [[T, 100, 5, 1, 'A', 'P1'], [T, 100, 3, 1, 'A', 'P2'], [T, 101, 4, 1, 'B', 'P3'], [T, 101, 2, 1, '', ''], [T, 101, 1, 1, '', ''], [T + 1000, 99, 6, -1, 'C', 'P4'], [T + 2000, 98, 2, -1, 'C', 'P5'], [T + 2000, 98, 9, 0, 'D', '']];
/** The R1 prints through the store: a snapshot with the first two (their ids in tapeNotes) and a tick with the rest (ids in `meta`). */
function r1Store() {
  const s = new MarketStore('sim|CME:ESZ6'), first = tapeOf(R1.slice(0, 2).map(r => r.slice(0, 4))), full = tapeOf(R1.map(r => r.slice(0, 4)));
  s.snapshot(snapshotMsg(first, { tapeNotes: { meta: R1.slice(0, 2).map((r, i) => [i, [r[4], r[5], null, '']]) } }));
  s.tick({ from: 2, trades: full.encode(2, full.length), prevTime: full.time[1], prevTick: full.tick[1], meta: R1.slice(2).map((r, k) => [k + 2, r[4], r[5], null, '']).filter(m => m[1] || m[2]) });
  return s;
}

test('R1 grouping: aggressor order id first, time + side fallback for id-less prints (never joined to an id), no side never grouped; labelled', () => {
  const s = r1Store(), t = s.tape;
  assert.equal(TAPEFLOW_VERSION, 2);
  // A = 5 + 3 (2 prints, by id); B = 4 at the same time and side but another id → its own order; the two id-less prints at the
  // same time and side → one fallback order of 3; C = 6 + 2 at two exchange times, one id → one order of 8; D has no side → a print.
  assert.deepEqual(groupPrints(t, 0, t.length, { group: 'order' }).groups.map(g => [g.volume, g.prints, g.side, g.grouping]),
    [[8, 2, 1, 'id'], [4, 1, 1, 'id'], [3, 2, 1, 'time'], [8, 2, -1, 'id'], [9, 1, 0, null]]);
  // The same prints without ids (all fallback): 5 + 3 + 4 + 2 + 1 = 15 at one time and side; 6; 2; 9.
  const bare = tapeOf(R1.map(r => r.slice(0, 4)));
  assert.deepEqual(groupPrints(bare, 0, bare.length, { group: 'order' }).groups.map(g => [g.volume, g.grouping]), [[15, 'time'], [6, 'time'], [2, 'time'], [9, null]]);
  assert.deepEqual([orderKey(t, 0), orderKey(t, 3), orderKey(t, 7)], ['iA:1', 't' + T + ':1', null]);
  // Time & Sales order rows, newest first: D 9 (no side, null), C 8 at its furthest price 98, fallback 3 at 101, B 4, A 8.
  assert.deepEqual(tapeRows(t, t.length, { group: 'order' }).rows.map(r => [r.size, r.prints, r.tick, r.grouping]), [[9, 1, 98, null], [8, 2, 98, 'id'], [3, 2, 101, 'time'], [4, 1, 101, 'id'], [8, 2, 100, 'id']]);
  // Speed in aggressive orders: A, B, fallback, C = 4 in the second ending at T + 2 ms (3 without ids).
  assert.equal(instantSpeed(new SpeedIndex(t), 'orders', T + 2000).value, 4);
  assert.equal(instantSpeed(new SpeedIndex(bare), 'orders', T + 2000).value, 3);
  // Bubbles ≥ 4 (volume): A, B, C and D's print (9, no side): grouped by id 3, by time 0.
  const b = bigTradeBubbles(t, T, { threshold: 4 });
  assert.deepEqual([b.bubbles.map(x => x.q), b.status.groupedBy], [[8, 4, 8, 9], { id: 3, time: 0 }]);
  // With the tape ending at C's second print (data clock T + 2 ms), C is the newest order and its newest print is at the clock →
  // provisional (it may still grow), although its first print (T + 1 ms) is older than the clock.
  assert.deepEqual(bigTradeBubbles(t, T, { threshold: 4 }, { to: 7, dataClockUs: T + 2000 }).bubbles.map(x => [x.q, x.provisional]), [[8, false], [4, false], [8, true]]);
});

test('R1 edges: an id dropped (older than kept) falls back; a correction regroups; a resnapshot keeps ids; incremental Big Trades equals fresh', () => {
  const s = r1Store(), t = s.tape;
  // Print 0's source fields no longer kept → it is a fallback print of its own (5, time); A continues as 3 (id).
  const kept = t.meta.get(0); t.meta.delete(0);
  assert.deepEqual(groupPrints(t, 0, 3, { group: 'order' }).groups.map(g => [g.volume, g.grouping]), [[5, 'time'], [3, 'id'], [4, 'id']]);
  t.meta.set(0, kept);
  // Print 1 cancelled: A = 5 in 1 print; the cancelled print does not split anything.
  t.amend(1, 100, 0, 1, FLAG.CANCELLED);
  assert.deepEqual(groupPrints(t, 0, 3, { group: 'order' }).groups.map(g => [g.volume, g.prints]), [[5, 1], [4, 1]]);
  // A resnapshot (correction / seek) with the ids in tapeNotes groups exactly as before.
  const s2 = new MarketStore('sim|CME:ESZ6'), all = tapeOf(R1.map(r => r.slice(0, 4)));
  s2.snapshot(snapshotMsg(all, { tapeNotes: { meta: R1.map((r, i) => [i, [r[4], r[5], null, '']]).filter(([, m]) => m[0] || m[1]) } }));
  assert.deepEqual(groupPrints(s2.tape, 0, 8, { group: 'order' }).groups.map(g => g.volume), [8, 4, 3, 8, 9]);
  // DOM Big Trades ≥ 3: A 8 at round(800 / 8) = 100 buy; B 4 at 101 buy; fallback 3 at 101 buy; C 8 at round((594 + 196) / 8 = 98.75) = 99 sell;
  // D 9 at 98, no side. By id 3, by time + side 1.
  const by = { id: 0, time: 0 }, rows = dom.bigTradeRows(s2.tape, 0, 3, s2.tape.length, by), sorted = m => [...m].sort((a, b) => a[0] - b[0]);
  assert.deepEqual(sorted(rows), [[98, { buy: 0, sell: 0, unknown: 1, largest: 9, largestSide: 0 }], [99, { buy: 0, sell: 1, unknown: 0, largest: 8, largestSide: -1 }],
    [100, { buy: 1, sell: 0, unknown: 0, largest: 8, largestSide: 1 }], [101, { buy: 2, sell: 0, unknown: 0, largest: 4, largestSide: 1 }]]);
  assert.deepEqual(by, { id: 3, time: 1 }); assert.equal(dom.groupingText(by), 'grouped by aggressor id 3, by time + side 1');
  // Incremental, print by print (C's second print arrives in a later update and joins C by its id).
  const g = new Tape(16), acc = new dom.BigTradesSince();
  R1.forEach((r, i) => { g.push(r[0], r[1], r[2], r[3]); if (r[4] || r[5]) g.meta.set(i, [r[4], r[5], null, '']); const fresh = { id: 0, time: 0 };
    assert.deepEqual(sorted(acc.update(g, 0, 3, 'k')), sorted(dom.bigTradeRows(g, 0, 3, g.length, fresh)), 'after print ' + i); assert.deepEqual(acc.grouping, fresh, 'grouping after print ' + i); });
});

test('R2 TD execution structure: single / block / sweep with passive orders from the ids; fallback rows say passive ids missing', () => {
  const s = r1Store(), t = s.tape;
  // A: 5 from P1 + 3 from P2 at 100 → block, 2 passive orders, largest 5. C: 6 from P4 at 99, 2 from P5 at 98 → sweep, 2 levels.
  assert.deepEqual(orderStructure(t, 0, 1), { cls: 'block', prints: 2, size: 8, levels: 1, passive: 2, passiveKnown: 2, largestPassive: 5 });
  assert.deepEqual(orderStructure(t, 5, 6), { cls: 'sweep', prints: 2, size: 8, levels: 2, passive: 2, passiveKnown: 2, largestPassive: 6 });
  assert.deepEqual(orderStructure(t, 3, 4), { cls: 'block', prints: 2, size: 3, levels: 1, passive: null, passiveKnown: 0, largestPassive: null });
  const rows = tapeRows(t, t.length, { group: 'order' }).rows;
  assert.equal(structureText(rows[1], orderStructure(t, rows[1].first, rows[1].last)), 'order by aggressor id · sweep, 2 levels, 2 passive orders (largest 6)');
  assert.equal(structureText(rows[2], orderStructure(t, rows[2].first, rows[2].last)), 'order by exchange time + side (no aggressor id) · block, passive ids not supplied');
  assert.equal(structureText(rows[0], orderStructure(t, 7, 7)), 'no aggressor side: a print of its own, never an order');
});

test('R1 tape panel: header names the grouping rule; the detail line shows the row\'s grouping and structure', async t => {
  const { win, doc } = installFakeDom(); sc.resetShortcutCache(null);
  const { createTapePanel } = await import('../src/desk/panels/tape-panel.ts');
  const store = r1Store();
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn({}); return () => {}; }, status: {} }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null };
  const p = createTapePanel(ctx, { marketId: store.id, minSize: 0 }, doc, () => {}); t.after(() => p.dispose()); doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.tape-canvas'); canvas.clientWidth = 400; canvas.clientHeight = 300;
  win.runFrames();
  // Shown order rows: D (no side), C id, fallback (time), B id, A id → by id 3, by time + side 1.
  assert.match(p.element.querySelector('.tape-status').textContent, /orders by id 3 · by time\+side 1/);
  // Click the second row (C, y 18 + 16): its detail.
  canvas.dispatchEvent({ type: 'click', offsetY: 18 + 16 + 2 }); win.runFrames();
  const d = JSON.parse(canvas.dataset.detail);
  assert.deepEqual([d.first, d.last, d.grouping, d.structure.cls], [5, 6, 'id', 'sweep']);
  assert.equal(d.text[2], 'order by aggressor id · sweep, 2 levels, 2 passive orders (largest 6)');
  // Shortcut g: raw view (no grouping counts in the header); Space pauses.
  p.element.dispatchEvent({ type: 'keydown', key: 'g', target: p.element, preventDefault() {} }); win.runFrames();
  assert.doesNotMatch(p.element.querySelector('.tape-status').textContent, /orders by/);
  p.element.dispatchEvent({ type: 'keydown', key: ' ', target: p.element, preventDefault() {} }); win.runFrames();
  assert.match(p.element.querySelector('.tape-status').textContent, /PAUSED · 0 new print\(s\)/);
});

// ---- DOM variants -----------------------------------------------------------------------------------------------------

/**
 * Session Imbalance validation rows (DEFINITIONS #session-imbalance) as prints: ticks 20000–20003 bid (sell aggressor) / ask
 * (buy aggressor): 400/300, 100/1,350, 120/500, 90/420 — 20000's in the 14:00 minute, the rest in 14:01 — plus 7 contracts
 * without a side at 20001 (14:01).
 */
function imbStore(extra = {}) {
  const m0 = us('2026-10-07T14:00:10Z'), m1 = us('2026-10-07T14:01:10Z');
  const tape = tapeOf([[m0, 20000, 400, -1], [m0, 20000, 300, 1], [m1, 20001, 100, -1], [m1, 20001, 1350, 1], [m1, 20001, 7, 0], [m1, 20002, 120, -1], [m1, 20002, 500, 1], [m1, 20003, 90, -1], [m1, 20003, 420, 1]]);
  const s = new MarketStore('replay-1|CME:ESZ6'); s.snapshot(snapshotMsg(tape, { at: { lines: 40, clockUs: us('2026-10-07T14:02:30Z') }, ...extra })); return s;
}
async function domPanel(t, store, state, clockUs, request = async () => ({ orders: [] }), extraCtx = {}) {
  const { win, doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {}; sc.resetShortcutCache(null);
  const { createDomPanel } = await import('../src/desk/panels/dom-panel.ts');
  const status = { replays: [{ group: 'replay-1', clockUs, state: 'paused' }], markets: [], sources: {} };
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn(status); return () => {}; }, status }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null,
    replayOf: id => id?.startsWith('replay-') ? status.replays[0] : null, conn: { request }, ...extraCtx };
  const st = { marketId: store.id, ...state };
  const p = createDomPanel(ctx, st, doc, () => {}); t.after(() => p.dispose());
  doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.dom-canvas'); canvas.clientWidth = 700; canvas.clientHeight = 500;
  canvas._ctx = new Proxy({}, { get: (o, k) => k === 'measureText' ? () => ({ width: 7 }) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const frame = () => { win.runFrames(); return JSON.parse(canvas.dataset.dom || 'null'); };
  const key = (k, extra = {}) => p.element.dispatchEvent({ type: 'keydown', key: k, target: p.element, preventDefault() {}, ...extra });
  return { p, st, doc, win, canvas, status, frame, key };
}

test('R3/R4 DOM POC Dynamic and Session Imbalance columns: hand-worked marks, path by minute, ratio and no-side contracts', async t => {
  // POC: after 14:00 only 20000 (700) → POC 20000 (path at 14:01:00). By 14:02: 20000 700, 20001 1,457, 20002 620, 20003 510 → POC 20001
  // (path 14:02:00, from 20000). Value area 70 % of 3,287 = 2,300.9: from 1,457 the pair above (620 + 510 = 1,130) ≥ the pair below (700) → 2,587 → VAH 20003, VAL 20001.
  const r = new PocDynamic().update(imbStore().tape, SESSION, us('2026-10-07T14:02:30Z'), 'k');
  assert.deepEqual(r, { poc: 20001, vah: 20003, val: 20001, total: 3287, path: [{ at: us('2026-10-07T14:01:00Z'), from: null, to: 20000 }, { at: us('2026-10-07T14:02:00Z'), from: 20000, to: 20001 }] });
  assert.deepEqual([...pocMarks(r)].sort(), [[20000, 'p1'], [20001, 'POC'], [20003, 'VAH']]);
  // Before the data clock passes 14:02:00 the 14:01 minute's entry is not final: only the 14:01:00 entry.
  assert.deepEqual(new PocDynamic().update(imbStore().tape, SESSION, us('2026-10-07T14:01:59Z'), 'k').path.map(x => x.to), [20000]);
  // Incremental (print by print) equals fresh at every print.
  const full = imbStore().tape, g = new Tape(16), acc = new PocDynamic(), clock = us('2026-10-07T14:02:30Z');
  for (let i = 0; i < full.length; i++) { g.push(full.time[i], full.tick[i], full.size[i], full.side[i]); assert.deepEqual(acc.update(g, SESSION, clock, 'k'), new PocDynamic().update(g, SESSION, clock, 'k'), 'print ' + i); }
  // Session Imbalance: buys at 20001 (1,350 ≥ 3 × 400), 20002 (500 ≥ 300), 20003 (420 ≥ 360) → stacked 20001–20003; no sells;
  // ratio (2,570 − 710) ÷ 3,280 = 0.567; the 7 no-side contracts never compared, counted apart.
  const rows = dom.tradedRows(imbStore().tape, SESSION).rows, si = sessionImbalanceRows(rows, studyParams('tdsessimb'));
  assert.deepEqual([[...si.buy].sort(), [...si.sell], si.stackedBuy, +si.ratio.toFixed(3), si.unknown], [[20001, 20002, 20003], [], [[20001, 20003]], 0.567, 7]);
  // Through the panel.
  const x = await domPanel(t, imbStore(), { columns: ['dpoc', 'sessImb', 'bid', 'price', 'ask'], showContext: false }, us('2026-10-07T14:02:30Z'));
  const d = x.frame();
  assert.deepEqual([d.cells[20001].dpoc, d.cells[20003].dpoc, d.cells[20000].dpoc, d.cells[20001].sessImb, d.cells[20003].sessImb, d.cells[20000].sessImb], ['POC', 'VAH', 'p1', 'B', 'B', undefined]);
  assert.match(d.footer[0], /POC 5000\.25 \(moved 2×\) · session imb ratio 0\.567 \(\?7 no side\)/);
  assert.deepEqual(d.variants.sessImb.stackedBuy, [[20001, 20003]]);
});

test('R5 DOM Volume Swing: the E04 example on the DOM\'s 1-minute bars → L 800 at the swing low, the developing leg provisional', async t => {
  // Bars (H/L ticks above 20000): b0 10/8, b1 14/11, b2 13/9 (volume 300), b3 12/7 (500), b4 12/10; reversal 4.
  // Swing high b1 (14) confirmed at b2 (14 − 9 ≥ 4); swing low b3 (7) confirmed at b4 (12 − 7 ≥ 4): completed leg b2–b3 = 300 + 500 = 800,
  // marked "L 800" at 20007; the developing leg after b3 (b4, volume 2) at its high so far 20012: "h 2…".
  const m = i => us('2026-10-07T14:0' + i + ':05Z'), B = 20000;
  const tape = tapeOf([[m(0), B + 10, 1, 1], [m(0), B + 8, 1, -1], [m(1), B + 14, 1, 1], [m(1), B + 11, 1, -1], [m(2), B + 13, 150, 1], [m(2), B + 9, 150, -1], [m(3), B + 12, 250, 1], [m(3), B + 7, 250, -1], [m(4), B + 12, 1, 1], [m(4), B + 10, 1, -1]]);
  const bb = new BarBuilder({ kind: 'time', seconds: 60 }, SESSION); bb.update(tape);
  const r = volumeSwingMarks(bb.bars, studyParams('tdvolswing', { reversal: 4 }));
  assert.deepEqual(r.marks.get(B + 7).map(x => [x.text, x.confirmed]), [['L 800', true]]);
  assert.deepEqual(r.marks.get(B + 12).map(x => [x.text, x.confirmed]), [['h 2…', false]]);
  const s = new MarketStore('replay-1|CME:ESZ6'); s.snapshot(snapshotMsg(tape, { at: { lines: 10, clockUs: us('2026-10-07T14:04:30Z') } }));
  const x = await domPanel(t, s, { columns: ['vswing', 'bid', 'price', 'ask'], showContext: false, variants: { swingSeconds: 60, swingReversal: 4 } }, us('2026-10-07T14:04:30Z'));
  const d = x.frame();
  assert.deepEqual([d.cells[B + 7].vswing, d.cells[B + 12].vswing], ['L 800', 'h 2…']);
});

test('R6 DOM Cumulative Iceberg/Stop strip: the E19 example (A counted once, B corrected) on 1-minute buckets; unavailable without MBO', async t => {
  // Iceberg A (bid, +) 40 at 15:00:05, grows to 70 at 15:01:10; iceberg B (ask, −) 50 at 15:01:30, corrected to 35 at 15:02:05;
  // sell stop run 120 at 15:00:40. Iceberg cum: 15:00 → +40; 15:01 → 40 + 30 − 50 = 20; 15:02 → +15 = 35. Stop cum −120.
  const at = x => us('2026-10-07T15:' + x + 'Z');
  const sigs = [{ id: 'A', kind: 'iceberg', time: at('00:05'), at: at('00:05'), tick: 20000, side: 1, size: 70, hist: [[at('00:05'), 40], [at('01:10'), 70]], detail: {} },
    { id: 'B', kind: 'iceberg', time: at('01:30'), at: at('01:30'), tick: 20004, side: -1, size: 35, hist: [[at('01:30'), 50]], revisions: [[at('02:05'), 35]], detail: {} },
    { id: 'S', kind: 'sweep', time: at('00:40'), at: at('00:40'), tick: 19998, side: -1, size: 120, hist: [[at('00:40'), 120]], detail: { stopRun: true, from: 20000, to: 19997, levels: 4 } }];
  const r = iceStopBuckets(sigs, SESSION, at('02:30'), 60e6, 3, true);
  assert.deepEqual([r.ice, r.stop, r.iceNow, r.stopNow, r.revisedCount], [[40, 20, 35], [-120, -120, -120], 35, -120, 1]);
  // At 15:01:20 (before B and its correction were known): 40, 70 — no future data.
  assert.deepEqual(iceStopBuckets(sigs, SESSION, at('01:20'), 60e6, 2, true).ice, [40, 70]);
  assert.deepEqual(iceStopBuckets(sigs, SESSION, at('02:30'), 60e6, 3, false).ice, [null, null, null]);
  // Through the panel (MBO ready → iceberg line; strip label).
  const tape = tapeOf([[at('00:01'), 20000, 1, 1]]);
  const s = new MarketStore('replay-1|CME:ESZ6'); s.snapshot(snapshotMsg(tape, { signals: sigs, mbo: { levels: [], state: 'ready' }, at: { lines: 5, clockUs: at('02:30') } }));
  const x = await domPanel(t, s, { columns: ['bid', 'price', 'ask'], strips: { iceStop: true }, flow: { iceBucket: 60, iceCount: 5 } }, at('02:30'));
  const d = x.frame();
  // Five points (the strip's minimum): 14:58 and 14:59 carry nothing yet (0, a real zero from the session start), then 40, 20, 35.
  assert.deepEqual([d.strips.iceStop.ice, d.strips.iceStop.stop, d.strips.iceStop.revised], [[0, 0, 40, 20, 35], [0, 0, -120, -120, -120], 1]);
});

test('R7 DOM CVD size filter: per print or per aggressive order (ids), [min, max]; incremental equals fresh', async t => {
  // One second: buy 5 (id A), buy 3 (A), sell 12 (B), buy 2 (C), no side 7. Minimum 4 — prints: +5 − 12 = −7, unknown 7;
  // orders: A 8 − B 12 = −4 (C 2 left out), unknown 7. Maximum 10 per print: 5 + 3 + 2 = +10 (12 left out), unknown 7.
  const S0 = us('2026-10-07T14:00:01Z'), rows = [[S0, 100, 5, 1, 'A'], [S0, 100, 3, 1, 'A'], [S0, 99, 12, -1, 'B'], [S0, 100, 2, 1, 'C'], [S0, 100, 7, 0, '']];
  const tp = tapeOf(rows.map(r => r.slice(0, 4))); rows.forEach((r, i) => { if (r[4]) tp.meta.set(i, [r[4], '', null, '']); });
  const cvd = f => dom.cvdSeries(new CvdFlow().update(tp, SESSION, 60e6, f, 'k'), SESSION, S0, 60e6, 1);
  assert.deepEqual([cvd({ unit: 'print', min: 4 }), cvd({ unit: 'order', min: 4 }), cvd({ unit: 'print', max: 10 })].map(c => [c.value, c.unknown]), [[-7, 7], [-4, 7], [10, 7]]);
  // Incremental, print by print, order unit: equals a fresh calculation each time (A's second print joins A).
  const g = new Tape(8), acc = new CvdFlow(), f = { unit: 'order', min: 4 };
  rows.forEach((r, i) => { g.push(...r.slice(0, 4)); if (r[4]) g.meta.set(i, [r[4], '', null, '']); assert.deepEqual([...acc.update(g, SESSION, 60e6, f, 'k')], [...new CvdFlow().update(g, SESSION, 60e6, f, 'k')], 'print ' + i); });
  const s = new MarketStore('replay-1|CME:ESZ6'); s.snapshot(snapshotMsg(tp, { tapeNotes: { meta: [...tp.meta] }, at: { lines: 5, clockUs: S0 } }));
  const x = await domPanel(t, s, { columns: ['bid', 'price', 'ask'], strips: { cvd: true }, flow: { cvdBucket: 60, cvdCount: 2, cvdUnit: 'order', cvdMin: 4 } }, S0);
  const d = x.frame();
  assert.deepEqual([d.strips.cvd.value, d.strips.cvd.unknown, d.strips.cvd.filter], [-4, 7, 'orders ≥ 4']);
});

test('R8/R9 Book Speed coverage and Spread smoothing (EMA / SMA restart after a gap; one-sided samples do not advance)', async t => {
  // Window (90 000, 100 000] ms of 250 ms columns = 40 expected. Present: 92 000 … 95 750 (16, each with a count), then a gap, then
  // 99 000, 99 250, 99 500 (no count), 99 750, 100 000 → 20 covered = 50 %, 1 gap, data starts at 92 000 (> 2 columns after 90 000).
  const fine = []; for (let k = 0; k < 16; k++) fine.push({ t: 92000 + k * 250, e: 3 }); for (const tt of [99000, 99250, 99500, 99750, 100000]) fine.push(tt === 99500 ? { t: tt } : { t: tt, e: 1 });
  assert.deepEqual(bookSpeedCoverage(fine, 100000, 10000, 250), { expected: 40, covered: 20, pct: 50, gaps: 1, startsAt: 92000, text: 'coverage 50% of 10 s, 1 gap' });
  // Spread 1, 1, 3, one-sided, 5, gap, 3, 1. EMA 3 (α 0.5): 1, 1, 2, —, 2 + 0.5 × 3 = 3.5, gap, restart 3, 3 − 1 = 2.
  const sp = [{ t: 1000, s: 1 }, { t: 1250, s: 1 }, { t: 1500, s: 3 }, { t: 1750, s: null }, { t: 2000, s: 5 }, { t: 3000, s: 3 }, { t: 3250, s: 1 }];
  const e = spreadSmoothed(sp, 3250, 5000, 250, { kind: 'ema', n: 3 });
  assert.deepEqual([e.points, e.current, e.last, e.min, e.max, +e.mean.toFixed(4), e.gaps], [[1, 1, 2, null, 3.5, null, 3, 2], 2, 1, 1, 5, 2.3333, 1]);
  // SMA 2: —, 1, 2, —, 4, gap, — (restart: one value), 2.
  assert.deepEqual(spreadSmoothed(sp, 3250, 5000, 250, { kind: 'sma', n: 2 }).points, [null, 1, 2, null, 4, null, null, 2]);
  assert.deepEqual(spreadSmoothed(sp, 3250, 5000, 250).points, [1, 1, 3, null, 5, null, 3, 1]);
  // Through the panel: Book Speed label and inspection carry the coverage; the Spread strip its smoothing.
  const t0 = Date.parse('2026-10-07T14:00:29.5Z'), cols = [{ t: t0, k: 1, r: [], e: 6, s: 2 }, { t: t0 + 250, k: 0, r: [], e: 10, s: 1 }, { t: t0 + 500, k: 0, r: [], e: 2, s: 1 }];
  const s = new MarketStore('replay-1|CME:ESZ6'); s.snapshot(snapshotMsg(tapeOf([[us('2026-10-07T14:00:00Z'), 20004, 3, 1]]), { heat: { fine: cols, coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 3, coarseEnd: 0 }, at: { lines: 3, clockUs: us('2026-10-07T14:00:30Z') } }));
  const x = await domPanel(t, s, { columns: ['bid', 'price', 'ask'], strips: { bookSpeed: true, spread: true }, flow: { speedWindow: 10, speedSmooth: 1, spreadWindow: 10, spreadSmooth: 'ema', spreadN: 3 } }, us('2026-10-07T14:00:30Z'));
  const d = x.frame();
  // 3 of 40 columns (window 10 s) = 7.5 %; the data starts at 14:00:29.5, inside the window. Spread EMA 3: 2, 1.5, 1.25.
  assert.deepEqual([d.strips.bookSpeed.coverage.covered, d.strips.bookSpeed.coverage.expected, d.strips.bookSpeed.coverage.pct, d.strips.bookSpeed.coverage.startsAt], [3, 40, 7.5, t0]);
  assert.deepEqual([d.strips.spread.points, d.strips.spread.smoothed, d.strips.spread.current], [[2, 1.5, 1.25], 1.25, 1]);
});

test('R10 treasury change in 32nds (F11.05): price units in the instrument\'s notation; ticks and percent unchanged; decimals elsewhere', async t => {
  // ZN tick 1/64: +3 ticks = 3/64 = 1.5/32 → +0'01.5; −40 ticks = 20/32 → −0'20; +70 ticks = 1 + 3/32 → +1'03. ES +3 ticks = +0.75.
  assert.deepEqual([3, -40, 70].map(d => dom.changeFrom(7000 + d, 7000, 'price', 1 / 64, 6, 'treasury')), ['+0\'01.5', '−0\'20', '+1\'03']);
  assert.deepEqual([dom.changeFrom(7003, 7000, 'ticks', 1 / 64, 6, 'treasury'), dom.changeFrom(20003, 20000, 'price', 0.25, 2, '')], ['+3', '+0.75']);
  const ZN = { ...ES, key: 'CBOT:ZNZ6', symbol: 'ZNZ6', exchange: 'CBOT', tickSize: 1 / 64, priceDecimals: 6, display: 'treasury', root: 'ZN' };
  const tape = tapeOf([[us('2026-10-07T14:00:00Z'), 7203, 5, 1]]);
  const s = new MarketStore('replay-1|CBOT:ZNZ6');
  s.snapshot({ ...snapshotMsg(tape, { stats: { settle: 7200, settleDate: '20261006' }, at: { lines: 2, clockUs: us('2026-10-07T14:00:30Z') } }), inst: ZN,
    book: { bids: [[7202, 10, 1]], asks: [[7204, 10, 1]], state: 'ready' }, bbo: { bid: 7202, bidSize: 10, ask: 7204, askSize: 10 } });
  const x = await domPanel(t, s, { columns: ['chgClose', 'bid', 'price', 'ask'], chgUnit: 'price' }, us('2026-10-07T14:00:30Z'));
  const d = x.frame();
  // Prior settlement 7200 (112'16 at 1/64 = 112.5); last 7203 → +0'01.5; the row 7204 → +0'02 (4/64 = 2/32).
  assert.equal(d.cells[7204].chgClose, '+0\'02'); assert.equal(d.cells[7203].chgClose, '+0\'01.5');
  assert.match(d.context.text, /vs prior settlement 2026-10-06 112'16: \+0'01\.5 \(/);
});

test('R11 order filter (F11.02) incremental: a changed MBO level is read again at once, unchanged ones are not; stale reads never shown', async t => {
  const C = us('2026-10-07T14:00:30Z');
  const tape = tapeOf([[us('2026-10-07T14:00:00Z'), 20004, 3, 1]]);
  const store = new MarketStore('replay-1|CME:ESZ6'); store.snapshot(snapshotMsg(tape, { mbo: { levels: [[20003, 10, 0, 4, 0], [20005, 0, 12, 0, 2]], state: 'ready' }, at: { lines: 2, clockUs: C } }));
  let bid = [{ size: 5 }, { size: 1 }, { size: 4 }, { size: 0 }]; const asked = [];
  const x = await domPanel(t, store, { columns: ['orders', 'bid', 'price', 'ask'], minOrder: 4 }, C, async (op, f) => { asked.push([f.side, f.tick]); return { orders: f.side ? [{ size: 10 }, { size: 2 }] : bid }; });
  x.frame(); await x.canvas.fetchOrders(); let d = x.frame();
  // Minimum 4: bid 5 + 4 = 9 in 2 (+1 size unknown, partial *); ask 10 in 1. Each level read once.
  assert.deepEqual([d.cells[20003].bid, d.cells[20003].orders, d.cells[20005].ask, asked.length], ['9*', '2+?1', '10', 2]);
  // The bid level changes (an order of 6 joins: size 16, 5 orders). The next frame shows the unfiltered MBO total (dim, pending), never
  // the stale 9, and reads only that level; the reply gives 5 + 4 + 6 = 15 in 3 (+?1).
  bid = [...bid, { size: 6 }]; store.tick({ mbo: [[20003, 16, 0, 5, 0]], at: { lines: 3, clockUs: C } });
  d = x.frame(); assert.equal(d.cells[20003].bid, '16');
  // That frame already asked for the level (no timer involved: the fake window's intervals never run); its reply lands next.
  assert.deepEqual(asked.slice(2), [[0, 20003]]);
  await new Promise(r => setImmediate(r)); d = x.frame();
  assert.deepEqual([d.cells[20003].bid, d.cells[20003].orders, asked.slice(2)], ['15*', '3+?1', [[0, 20003]]]);
  // The cache rule itself: unchanged levels are read again only after 5 s.
  const c = new OrderFilterCache(5000, 80), lv = () => ({ size: 10, count: 4 });
  assert.deepEqual(c.plan([20003], lv, 0), [[0, 20003], [1, 20003]]); c.put(0, 20003, [], 10, 4, 0); c.put(1, 20003, [], 10, 4, 0);
  assert.deepEqual([c.plan([20003], lv, 4999), c.plan([20003], lv, 5000)], [[], [[0, 20003], [1, 20003]]]);
});

// ---- Stop Spotter swing pools in the MBO panel (R12) ----------------------------------------------------------------

test('R12 MBO Stop Spotter: swing-point pools from the linked chart\'s bars; none without a linked chart of the market', async t => {
  // Overnight (02:00 CT, no IB). 1-minute bar highs: b0 20040, b1 20010, b2 20012, b3 20020, b4 20015, b5 20012, b6 20013. Swing high
  // b3 (20020 > the two before and after) confirmed when b5 completes, known from b6's start. 20 small sweeps (10) set the p95 = 10;
  // then a buy sweep 20019 → 20022 (4 levels, 380) in b6: the session high 20040 is not within 2 ticks; the swing high 20020 is → pool "swing high".
  const m = i => us('2026-10-07T07:0' + i + ':10Z'), highs = [20040, 20010, 20012, 20020, 20015, 20012, 20013];
  const tape = tapeOf(highs.flatMap((hi, i) => [[m(i), hi, 1, 1], [m(i), hi - 5, 1, -1]]));
  const small = [...Array(20).keys()].map(k => ({ id: 'w' + k, kind: 'sweep', time: m(0) + 20e6 + k * 1000, tick: 20007, side: 1, size: 10, detail: { from: 20005, to: 20007, levels: 3 } }));
  const big = { id: 'big', kind: 'sweep', time: m(6) + 20e6, tick: 20022, side: 1, size: 380, detail: { from: 20019, to: 20022, levels: 4 } };
  const store = new MarketStore('sim|CME:ESZ6'); store.snapshot(snapshotMsg(tape, { signals: [...small, big] }));
  const { installFakeDom: fake } = await import('./helpers/fake-dom.mjs');
  const open = async (panels, link = 'green') => {
    const { doc } = fake(); const { createMboPanel } = await import('../src/desk/panels/mbo-panel.ts');
    const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn({}); return () => {}; }, status: {} }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null,
      conn: { request: async () => ({ orders: [] }) }, workspace: { panels: new Map(panels.map((p, i) => [String(i), p])) } };
    const p = createMboPanel(ctx, { marketId: store.id, link }, doc, () => {}); t.after(() => p.dispose()); return p.element.querySelector('.mbo-signals');
  };
  const chart = (spec, link = 'green', marketId = store.id) => ({ kind: 'chart', state: () => ({ link, marketId, config: { spec } }) });
  let box = await open([chart({ kind: 'time', seconds: 60 })]);
  assert.deepEqual(JSON.parse(box.dataset.stopSpotter).map(e => [e.id, e.pool]), [['big', 'swing high']]);
  assert.match(JSON.parse(box.dataset.swingPools).note, /linked chart's 1m bars/);
  // No chart of this market in the group (another group, another market) → no swing pool → no stop run.
  box = await open([chart({ kind: 'time', seconds: 60 }, 'red'), chart({ kind: 'time', seconds: 60 }, 'green', 'sim|CME:NQZ6')]);
  assert.deepEqual(JSON.parse(box.dataset.stopSpotter), []);
  assert.match(JSON.parse(box.dataset.swingPools).note, /Swing-point pools off/);
  const { linkedChartSpec } = await import('../src/desk/panels/mbo-panel.ts');
  assert.equal(linkedChartSpec([chart({ kind: 'time', seconds: 60 })], 'none', store.id), null); // an unlinked panel has no linked chart
});

// ---- Non-chart panel shortcuts (R13, F19.04) ------------------------------------------------------------------------

test('R13 shortcut sets: defaults per panel, conflicts and reserved keys refused, saved sets read safely; the chart\'s key names', async () => {
  installFakeDom(); sc.resetShortcutCache(null);
  const { keyCombo: chartCombo } = await import('../src/desk/chart/chart.ts');
  for (const e of [{ key: 'C' }, { key: 'F6', ctrlKey: true, shiftKey: true }, { key: '?', shiftKey: true }, { key: ' ' }, { key: 'ArrowUp', altKey: true }]) assert.equal(sc.keyCombo(e), chartCombo(e));
  assert.equal(sc.defaultPanelKeymap('dom').c, 'center'); assert.equal(sc.defaultPanelKeymap('tape')[' '], 'pause');
  // Every default set has one key per action and no reserved key.
  for (const k of sc.PANEL_KINDS_WITH_SHORTCUTS) { const km = sc.defaultPanelKeymap(k); assert.equal(Object.keys(km).length, sc.PANEL_SHORTCUTS[k].actions.length, k); for (const key of Object.keys(km)) assert.ok(!sc.RESERVED_PANEL_KEYS.has(key), k + ' ' + key); }
  const km = sc.defaultPanelKeymap('dom');
  assert.deepEqual(sc.assignPanelShortcut('dom', km, 'center', 'r'), { error: 'r is already used by "Reset traded columns (data clock)"' });
  assert.deepEqual(sc.assignPanelShortcut('dom', km, 'center', 'Ctrl+F6'), { error: 'Ctrl+F6 is reserved (dialogs, editing, moving between panels)' });
  const ok = sc.assignPanelShortcut('dom', km, 'center', 'q'); assert.equal(ok.keymap.q, 'center'); assert.equal(ok.keymap.c, undefined);
  assert.deepEqual(sc.readPanelShortcuts({ dom: { keymap: { q: 'center', Tab: 'up', z: 'nope' } } }, 'dom'), { keymap: { q: 'center' }, problems: ['DOM shortcut Tab is reserved', 'DOM shortcut z: unknown action nope'] });
  // Saving one panel's set keeps the others'.
  sc.savePanelKeymap('dom', { q: 'center' }); sc.savePanelKeymap('tape', { p: 'pause' }); sc.resetShortcutCache(null);
  assert.deepEqual([sc.panelKeymap('dom').keymap, sc.panelKeymap('tape').keymap], [{ q: 'center' }, { p: 'pause' }]);
  // The list: every panel's actions with their keys.
  const rows = sc.shortcutRows(['mbo']); assert.deepEqual(rows.map(r => r.key), ['l', 'e', 'r', '?']);
});

test('R13 DOM keys: C recentres, R resets traded at the replay clock, ↑ scrolls (follow off), B cycles the book source; typing is ignored; custom keys', async t => {
  const C = us('2026-10-07T14:00:30Z');
  const tape = tapeOf([[us('2026-10-07T14:00:00Z'), 20004, 3, 1], [us('2026-10-07T14:00:20Z'), 20005, 25, 1]]);
  const store = new MarketStore('replay-1|CME:ESZ6'); store.snapshot(snapshotMsg(tape, { at: { lines: 2, clockUs: C } }));
  const x = await domPanel(t, store, { columns: ['bid', 'price', 'ask', 'buyTraded'], showContext: false }, C);
  let d = x.frame(); const top = d.top;
  x.key('ArrowUp'); d = x.frame(); assert.deepEqual([d.top, d.follow], [top + 3, false]);
  x.key('c'); d = x.frame(); assert.deepEqual([d.top, d.follow], [top, true]);
  assert.equal(d.cells[20005].buyTraded, '25');
  x.key('r'); assert.equal(x.st.tradedFrom, C); d = x.frame(); assert.equal(d.cells[20005].buyTraded, undefined);
  x.key('b'); assert.equal(x.st.source, 'mbp'); x.key('b'); assert.equal(x.st.source, 'mbo');
  // In a text field nothing happens; with a modifier the key is another combination.
  x.p.element.dispatchEvent({ type: 'keydown', key: 'b', target: { tagName: 'INPUT' }, preventDefault() {} }); assert.equal(x.st.source, 'mbo');
  x.key('b', { ctrlKey: true }); assert.equal(x.st.source, 'mbo');
  // A custom set: Q centres, C does nothing.
  sc.resetShortcutCache({ dom: { keymap: { q: 'center', ArrowUp: 'up' } } });
  x.key('ArrowUp'); x.key('c'); d = x.frame(); assert.equal(d.follow, false); x.key('q'); d = x.frame(); assert.equal(d.follow, true);
  sc.resetShortcutCache(null);
});

test('R13 MBO, gamma and journal keys cycle their selectors as a click would', async t => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {}; sc.resetShortcutCache(null);
  const key = (el, k) => el.dispatchEvent({ type: 'keydown', key: k, target: el, preventDefault() {} });
  const base = { stores: { watch: () => ({ store: null, release() {} }), onStatus: fn => { fn({}); return () => {}; }, status: { markets: [] }, watchGex: () => () => {}, onGex: () => () => {}, gex: new Map(), requestChain: async () => null, conn: { request: async () => ({}) }, stores: new Map() },
    joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null, setMarkers() {}, conn: { request: async op => op === 'journal-get' ? {} : ({}) } };
  const { createMboPanel } = await import('../src/desk/panels/mbo-panel.ts');
  const mbo = createMboPanel(base, { levels: 2 }, doc, () => {}); t.after(() => mbo.dispose());
  key(mbo.element, 'l'); key(mbo.element, 'e');
  assert.deepEqual([mbo.state().levels, mbo.state().evidence], [3, 'native']);
  const { createGammaPanel } = await import('../src/desk/panels/gamma-panel.ts');
  const gamma = createGammaPanel(base, { view: 'profile' }, doc, () => {}); t.after(() => gamma.dispose());
  key(gamma.element, 'v'); assert.equal(gamma.state().view, 'hedging'); key(gamma.element, 'v'); key(gamma.element, 'v'); assert.equal(gamma.state().view, 'profile');
  const { createJournalPanel } = await import('../src/desk/panels/journal-panel.ts');
  const journal = createJournalPanel(base, {}, doc, () => {}); t.after(() => journal.dispose());
  await new Promise(r => setImmediate(r));
  const show = journal.state().show; key(journal.element, 'x'); assert.equal(journal.state().show, !show);
  assert.equal(journal.element.getAttribute('data-shortcuts'), 'journal');
});
