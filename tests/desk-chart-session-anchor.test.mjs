// V1 reconciliation 7A (November 6, 2026; docs/handoff/2026-11-05-v1-evidence-reconciliation-draft.md#a-replay-and-history-correctness):
// time bars of a size that does not divide the hour count from the session start (docs/CHART.md#bars), so
//   A1 — a chart open on a fresh replay before its first print counted every bar from the replay's first recorded event;
//   A2 — a chart left open across a session roll kept the old grid, and its last history bar could overlap its first live bar
//        (that volume counted twice);
//   A3 — a failed, refused, empty or short history reply was not said on the chart.
// Expected bars come from expectBars below: the documented rule applied to the raw rows and prints (never the desk's bar code).
// Seam rule (docs/CHART.md "History precision"): intraday history is kept only before the first loaded trade; a row spanning it
// is left out and reported; history and tape sharing a period are one bar (history + tape), each print counted once.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { client } from './helpers/replay-fixtures.mjs';
import { segmentStart } from '../src/core/session.mjs';

const { doc } = installFakeDom();
doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {};
const { Chart } = await import('../src/desk/chart/chart.ts');
const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
const { MarketStore } = await import('../src/desk/store.ts');
const { historyFetchNotes } = await import('../src/desk/chart/history.ts');

process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const us = iso => Date.parse(iso) * 1000;
const MIN = 60e6;
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const P = price => price / 0.25;
const settle = () => new Promise(r => setTimeout(r, 0));
/** prints: [timeUs, price, size, side] */
const tapeOf = prints => { const t = new Tape(4); for (const [time, price, size, side] of prints) t.push(time, P(price), size, side, 0); return t; };
/** A provider minute-history row (Rithmic shape) of `minutes` from startUs with volume v (all buys). */
const row = (startUs, minutes, v) => ['BAR', 1, 'CME:ESZ6', 'minute', startUs, startUs + minutes * MIN, 7850, 7851, 7849, 7850, v, v, v, 0, 0, 0, '', null];
/** 15-minute rows over [fromIso, toIso), volumes base, base + 1, … */
const rows15 = (fromIso, toIso, base) => { const out = []; for (let t = us(fromIso), k = 0; t < us(toIso); t += 15 * MIN, k++) out.push(row(t, 15, base + k)); return out; };

/**
 * The documented bars: [start, start + size) with start = anchor + ⌊(t − anchor) / size⌋ × size, anchor 0 when the size
 * divides the hour, else the session start; history rows only when they end at or before the first loaded trade (cut);
 * a period with both history and prints is one 'mixed' bar. Returns [start ISO, volume, source] per bar, oldest first.
 */
function expectBars(rows, prints, anchorUs, sizeUs, cutUs) {
  const a = 3600e6 % sizeUs === 0 ? 0 : anchorUs, bucket = t => a + Math.floor((t - a) / sizeUs) * sizeUs, m = new Map();
  const add = (t, v, src) => { const k = bucket(t); const e = m.get(k) ?? { k, v: 0, hist: false, tape: false }; e.v += v; e[src] = true; m.set(k, e); };
  for (const r of rows) if (r[5] <= cutUs) add(r[4], r[10], 'hist');
  for (const [t, , size] of prints) add(t, size, 'tape');
  return [...m.values()].sort((x, y) => x.k - y.k).map(e => [new Date(e.k / 1000).toISOString(), e.v, e.hist && e.tape ? 'mixed' : e.tape ? 'tape' : 'history']);
}
const barsOf = c => c.bars.map(b => [new Date(b.start / 1000).toISOString(), b.volume, b.mixed ? 'mixed' : b.history ? 'history' : 'tape']);
const total = list => list.reduce((s, x) => s + x[1], 0);

function chartOf(store, extra, host) {
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: P(7900), tickPx: 2 }, ...extra }, { onConfig() {}, ...host });
  c.setStore(store); c.frame();
  return c;
}
const storeOf = (sessionStart, tape) => { const s = new MarketStore('sim|CME:ESZ6'); Object.assign(s, { inst: ES, sessionStart, tape, ready: true, version: 1 }); return s; };
/** The host's history: rows inside [end − days, end) (as a provider answers the chart's window). */
const hostOf = (all, requests = []) => ({ requestHistory: async (s, days, seconds, end) => { requests.push([days, seconds, end]); return all.filter(r => r[4] >= (end - days * 86400) * 1e6 && r[5] <= end * 1e6); } });
/** The store changes as the hub's messages would change it, then the chart draws. */
async function advance(c, store, patch) { Object.assign(store, patch); store.version++; c.frame(); await settle(); c.frame(); }

// Monday 2026-10-12's session opened Sunday 10-11 17:00 CDT = 22:00Z (A); Tuesday's at 10-12 22:00Z (B).
const A = us('2026-10-11T22:00:00Z'), B = us('2026-10-12T22:00:00Z');
const FRI = rows15('2026-10-09T13:30:00Z', '2026-10-09T21:00:00Z', 1); // 30 rows, volumes 1 … 30

test('A1: a chart open on a fresh replay before its first print counts its bars and history from the session open, not the first recorded event (75 min and 4 h)', async () => {
  for (const size of [4500, 14400]) {
    // The replay's first recorded event, 27 s after the open, is the store's seed until the first print (service.mjs:1275).
    const store = storeOf(A + 27e6, new Tape(4)), requests = [];
    const c = chartOf(store, { spec: { kind: 'time', seconds: size }, historyDays: 3 }, hostOf(FRI, requests));
    try {
      await settle(); c.frame(); // history arrives before the first print
      assert.equal(c.bars.length > 0, true);
      const prints = [[us('2026-10-11T22:00:05Z'), 7850, 3, 1], [us('2026-10-11T23:15:10Z'), 7851, 2, -1], [us('2026-10-12T00:30:20Z'), 7852, 4, 1], [us('2026-10-12T02:05:00Z'), 7853, 5, 1]];
      await advance(c, store, { tape: tapeOf(prints), sessionStart: A }); // the first print establishes the session (store.ts:128)
      const want = expectBars(FRI, prints, A, size * 1e6, prints[0][0]);
      assert.deepEqual(barsOf(c), want, size + ' s');
      assert.equal(total(barsOf(c)), 465 + 14, 'every row and print counted once');
      assert.equal(requests.length, 1, 'same session open: the history is not asked again, only re-counted');
    } finally { c.dispose(); }
  }
});

test('A2: a 75-minute chart left open across the evening roll — no volume counted twice, bars on the new grid, equal to a chart opened afterwards', async () => {
  // Monday's prints from 13:05 (the tape's first), history rows to Tuesday's open; after the roll, Tuesday's first prints.
  const MON = rows15('2026-10-12T12:00:00Z', '2026-10-12T21:00:00Z', 101); // 12:00 … 20:45, volumes 101 … 136
  const all = [...FRI, ...MON];
  const monPrints = [[us('2026-10-12T13:05:00Z'), 7850, 5, 1], [us('2026-10-12T13:10:00Z'), 7851, 3, -1], [us('2026-10-12T14:10:00Z'), 7852, 3, 1], [us('2026-10-12T16:47:00Z'), 7853, 2, -1], [us('2026-10-12T20:59:00Z'), 7854, 4, 1]];
  const tuePrints = [[us('2026-10-12T22:00:02Z'), 7855, 6, 1], [us('2026-10-12T23:20:00Z'), 7856, 1, -1]];
  const store = storeOf(A, tapeOf(monPrints)), requests = [];
  const c = chartOf(store, { spec: { kind: 'time', seconds: 4500 }, historyDays: 5 }, hostOf(all, requests));
  try {
    await settle(); c.frame();
    assert.deepEqual(barsOf(c), expectBars(all.filter(r => r[5] <= A), monPrints, A, 4500e6, monPrints[0][0]), 'before the roll');
    await advance(c, store, { tape: tapeOf([...monPrints, ...tuePrints]), sessionStart: B });
    assert.deepEqual(requests.map(r => r[2] * 1e6), [A, B], 'history asked again to the new open');
    const prints = [...monPrints, ...tuePrints], want = expectBars(all, prints, B, 4500e6, monPrints[0][0]);
    assert.deepEqual(barsOf(c), want);
    // Every history row ending by the first loaded trade (13:05) and every print, once: FRI 465 + MON 12:00–12:45 (101 + 102 +
    // 103 + 104 = 410) + prints 24. The 13:00–13:15 row (105) spans 13:05 and is left out; later rows are the tape's. The
    // tape holds 5 + 3 = 8 of that row's prints (13:05, 13:10): 105 − 8 = 97 traded before 13:05 and is not shown — said.
    assert.equal(total(barsOf(c)), 465 + 410 + 24);
    assert.ok(c.historyNotes.some(n => /^history row .* spans the first loaded trade \(.*\): 97 of its volume is not in the loaded trades and is not shown \(the row cannot be split\)$/.test(n)), JSON.stringify(c.historyNotes));
    // The same store opened now draws the same bars.
    const fresh = chartOf(storeOf(B, tapeOf(prints)), { spec: { kind: 'time', seconds: 4500 }, historyDays: 5 }, hostOf(all));
    try { await settle(); fresh.frame(); assert.deepEqual(barsOf(fresh), barsOf(c)); } finally { fresh.dispose(); }
  } finally { c.dispose(); }
});

test('A2: a 45-minute chart across a weekend that ends daylight saving (73 h between opens) moves to the new grid; a weekday 4-hour roll gives the same bars as before', async () => {
  // Friday 10-30's session opened Thu 10-29 22:00Z (CDT); the next opens Sun 11-01 17:00 CST = 23:00Z.
  const A2 = us('2026-10-29T22:00:00Z'), B2 = us('2026-11-01T23:00:00Z');
  const fri = [[us('2026-10-30T13:30:00Z'), 7850, 2, 1], [us('2026-10-30T14:20:00Z'), 7851, 3, -1], [us('2026-10-30T19:59:00Z'), 7852, 1, 1]];
  const sun = [[us('2026-11-01T23:00:03Z'), 7853, 4, 1], [us('2026-11-01T23:50:00Z'), 7854, 2, -1]];
  const store = storeOf(A2, tapeOf(fri));
  const c = chartOf(store, { spec: { kind: 'time', seconds: 2700 }, historyDays: 0 }, hostOf([]));
  try {
    assert.deepEqual(barsOf(c), expectBars([], fri, A2, 2700e6, Infinity));
    await advance(c, store, { tape: tapeOf([...fri, ...sun]), sessionStart: B2 });
    // New grid: 13:30Z Friday is 207,000 s before B2 = 76.67 bars → its bar starts at B2 − 77 × 2,700 s = 13:15Z.
    assert.deepEqual(barsOf(c), expectBars([], [...fri, ...sun], B2, 2700e6, Infinity));
    assert.equal(barsOf(c)[0][0], '2026-10-30T13:15:00.000Z');
    assert.equal(barsOf(c).at(-2)[0], '2026-11-01T23:00:00.000Z', 'the new session\'s first bar starts at its open');
  } finally { c.dispose(); }
  // 4 hours across a weekday roll: 24 h is six bars, so the grid is the same before and after.
  const mon = [[us('2026-10-12T13:30:00Z'), 7850, 2, 1], [us('2026-10-12T20:00:00Z'), 7851, 3, -1]], tue = [[us('2026-10-12T22:10:00Z'), 7852, 4, 1]];
  const s4 = storeOf(A, tapeOf(mon)), c4 = chartOf(s4, { spec: { kind: 'time', seconds: 14400 }, historyDays: 0 }, hostOf([]));
  try {
    await advance(c4, s4, { tape: tapeOf([...mon, ...tue]), sessionStart: B });
    assert.deepEqual(barsOf(c4), expectBars([], [...mon, ...tue], A, 14400e6, Infinity));
    assert.deepEqual(barsOf(c4), expectBars([], [...mon, ...tue], B, 14400e6, Infinity));
  } finally { c4.dispose(); }
});

test('seam: history and the first loaded trade sharing a 5-minute period are one bar (history + tape); the spanning row is left out and said; standard sizes keep their bars across a session-start change', async () => {
  const rows = []; for (let k = 0; k < 15; k++) rows.push(row(us('2026-10-12T13:30:00Z') + k * MIN, 1, k + 1)); // 13:30 … 13:44, volumes 1 … 15
  const prints = [[us('2026-10-12T13:37:30Z'), 7850, 4, 1], [us('2026-10-12T13:39:00Z'), 7851, 2, -1], [us('2026-10-12T13:41:00Z'), 7852, 3, 1]];
  const store = storeOf(A, tapeOf(prints));
  const c = chartOf(store, { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, { requestHistory: async () => rows });
  try {
    await settle(); c.frame();
    // 13:30 bar: rows 13:30–13:34 = 1+2+3+4+5 = 15 (history). 13:35 bar: rows 13:35, 13:36 (6 + 7) + prints 4 + 2 = 19 (mixed).
    // 13:40 bar: print 3. Row 13:37–13:38 (8) spans 13:37:30: left out; the tape holds 4 of it, so 8 − 4 = 4 is not shown.
    // Rows from 13:38 on are the tape's.
    assert.deepEqual(barsOf(c), [['2026-10-12T13:30:00.000Z', 15, 'history'], ['2026-10-12T13:35:00.000Z', 19, 'mixed'], ['2026-10-12T13:40:00.000Z', 3, 'tape']]);
    assert.deepEqual(barsOf(c), expectBars(rows, prints, A, 300e6, prints[0][0]));
    assert.ok(c.historyNotes.some(n => /^history row .* spans the first loaded trade \(.*\): 4 of its volume is not in the loaded trades/.test(n)), JSON.stringify(c.historyNotes));
    // A 5-minute chart counts from the clock: a new session start rebuilds nothing.
    const builder = c.builder;
    await advance(c, store, { sessionStart: B });
    assert.equal(c.builder, builder, 'the live bars are not rebuilt');
    assert.deepEqual(barsOf(c), expectBars(rows, prints, A, 300e6, prints[0][0]));
  } finally { c.dispose(); }
});

test('seam: a replay opened mid-session says that nothing is loaded between the session start and its first trade; a first trade minutes after the open says nothing', async () => {
  const late = [[us('2026-10-12T13:30:00Z'), 7850, 1, 1]], early = [[A + 2 * MIN, 7850, 1, 1]];
  const c = chartOf(storeOf(A, tapeOf(late)), { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, hostOf(FRI));
  const c2 = chartOf(storeOf(A, tapeOf(early)), { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, hostOf(FRI));
  try {
    await settle(); c.frame(); c2.frame();
    assert.ok(c.historyNotes.some(n => /^nothing loaded from .* to .* \(between the end of the history, or the session start, and the first loaded trade\)$/.test(n)), JSON.stringify(c.historyNotes));
    assert.equal(c2.historyNotes.some(n => n.startsWith('nothing loaded')), false, JSON.stringify(c2.historyNotes));
    assert.equal(total(barsOf(c)), 465 + 1);
  } finally { c.dispose(); c2.dispose(); }
});

test('tick history: its bars are on the live grid and stop at the first loaded trade; the shared period is one bar, each print once', async () => {
  const fromUs = us('2026-10-09T22:00:00Z'); // the earlier session the provider sent (another grid on 75 minutes)
  const th = [[us('2026-10-12T12:10:00Z'), 7850, 2, 1], [us('2026-10-12T13:01:00Z'), 7851, 3, -1], [us('2026-10-12T13:20:00Z'), 7852, 7, 1]];
  const prints = [[us('2026-10-12T13:05:00Z'), 7853, 1, 1], [us('2026-10-12T13:20:00Z'), 7852, 7, 1], [us('2026-10-12T14:00:00Z'), 7854, 2, -1]];
  const session = { status: 'ok', fromUs, time: th.map(x => x[0]), tick: th.map(x => P(x[1])), size: th.map(x => x[2]), side: th.map(x => x[3]), prints: th.length, condition: 0 };
  const c = chartOf(storeOf(A, tapeOf(prints)), { spec: { kind: 'time', seconds: 4500 }, historyPrecision: 'tick', tickSessions: 1 }, { requestTickHistory: async () => ({ sessions: [session], total: th.length }) });
  try {
    await settle(); c.frame();
    // Tick-history prints before 13:05 (12:10 ×2, 13:01 ×3) plus every tape print, on the grid from A (13:00Z is A + 15 h =
    // 12 bars): bars 11:45 (2) and 13:00 to 14:15 (3 from tick history + 1 + 7 + 2 from the tape = 13).
    assert.deepEqual(barsOf(c).map(([s, v]) => [s, v]), [['2026-10-12T11:45:00.000Z', 2], ['2026-10-12T13:00:00.000Z', 13]]);
    assert.deepEqual(barsOf(c).map(([s, v]) => [s, v]), expectBars([], [...th.filter(x => x[0] < prints[0][0]), ...prints], A, 4500e6, Infinity).map(([s, v]) => [s, v]));
  } finally { c.dispose(); }
});

test('A3: a failed, refused, empty or short history reply is said on the chart', async () => {
  const cases = [
    [async () => { throw Error('timeout'); }, /^minute history failed: timeout — none is shown$/],
    [async () => Object.assign(FRI.slice(0, 4), { refused: 3 }), /^minute history: the provider refused the request \(code 3\) after 4 row\(s\)$/],
    [async () => [], /^no minute history returned for the 3 day\(s\) asked \(a window without trading, such as a weekend or a holiday, has none\)$/],
  ];
  { let n = 0; const c = chartOf(storeOf(A, tapeOf([[A + MIN, 7850, 1, 1]])), { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, { requestHistory: async () => { if (n++ === 0) throw Error('timeout'); return FRI; } });
    try { await settle(); c.frame(); assert.ok(c.historyNotes.some(x => x.startsWith('minute history failed'))); c.setConfig({ historyDays: 4 }); await settle(); c.frame();
      assert.equal(c.historyNotes.some(x => x.includes('failed')), false, JSON.stringify(c.historyNotes)); assert.equal(total(barsOf(c)), 465 + 1); } finally { c.dispose(); } }
  for (const [requestHistory, want] of cases) {
    const c = chartOf(storeOf(A, tapeOf([[A + MIN, 7850, 1, 1]])), { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, { requestHistory });
    try { await settle(); c.frame(); assert.ok(c.historyNotes.some(n => want.test(n)), want + ' in ' + JSON.stringify(c.historyNotes)); assert.ok(c.markerSpans(c.bars.length - 1).some(([, t]) => want.test(t)), 'shown in the readout'); }
    finally { c.dispose(); }
  }
});

test('review B2: after the roll, a tape back-filled from the session open holds the spanning row\'s prints — nothing is said; a row holding more says exactly how much', async () => {
  // The desk back-fills each market's trades from its session open (service.mjs subscribe): the tape's first print is the
  // session's first trade, 4 ms after the 17:00 CT open. After the roll, history to the new open includes that session.
  for (const [firstRowVol, want] of [[5, null], [9, 4]]) {
    const prints = [[A + 4e3, 7850, 2, 1], [A + 30e6, 7851, 3, -1], [A + 5 * MIN + 1e6, 7852, 1, 1], [B + 2e6, 7853, 6, 1]];
    const mon = [row(A, 1, firstRowVol), row(A + 5 * MIN, 1, 1)], all = [...FRI, ...mon];
    const store = storeOf(A, tapeOf(prints.slice(0, 3)));
    const c = chartOf(store, { spec: { kind: 'time', seconds: 300 }, historyDays: 5 }, hostOf(all));
    try {
      await settle(); c.frame();
      await advance(c, store, { tape: tapeOf(prints), sessionStart: B });
      const notes = c.historyNotes.filter(n => n.includes('spans the first loaded trade'));
      if (want === null) assert.deepEqual(notes, [], 'the tape holds the whole row (5 = 2 + 3): nothing is missing');
      else assert.equal(notes.length === 1 && new RegExp(': ' + want + ' of its volume is not in the loaded trades').test(notes[0]), true, JSON.stringify(notes));
      // Every row is left out after the first trade or held by the tape; each print once: FRI 465 + prints 12.
      assert.equal(total(barsOf(c)), 465 + 12);
      assert.deepEqual(barsOf(c), expectBars(all, prints, B, 300e6, prints[0][0]));
    } finally { c.dispose(); }
  }
});

test('review B1: day, week and month charts do not rebuild their history per print; intraday charts only when the first loaded trade moves', async () => {
  const daily = []; for (let k = 0; k < 30; k++) { const d = new Date(Date.UTC(2026, 8, 1 + k)); daily.push(['BAR', 1, 'CME:ESZ6', 'daily', d.getTime() * 1000 - 2 * 3600e6, d.getTime() * 1000 + 22 * 3600e6, 7800, 7810, 7790, 7805, 1000 + k, 1, 0, 0, 0, 0, d.toISOString().slice(0, 10).replace(/-/g, ''), null]); }
  for (const [extra, rows, wantCalls] of [[{ spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 40 }, daily, 2], [{ spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, FRI, 2]]) {
    const store = storeOf(A, tapeOf([[A + MIN, 7850, 1, 1]]));
    const c = chartOf(store, extra, { requestHistory: async () => rows });
    let calls = 0; const orig = c.buildHistory.bind(c); c.buildHistory = () => { calls++; orig(); };
    try {
      await settle(); c.frame(); // the history load
      const prints = [[A + MIN, 7850, 1, 1]]; for (let k = 2; k < 52; k++) { prints.push([A + k * MIN, 7850, 1, 1]); await advance(c, store, { tape: tapeOf(prints) }); }
      // A new first trade (a reset with earlier prints) moves the cut: one more rebuild (day charts use the first trade too).
      await advance(c, store, { tape: tapeOf([[A + 30e6, 7849, 1, -1], ...prints]) });
      assert.equal(calls, wantCalls, JSON.stringify(extra.spec));
    } finally { c.dispose(); }
  }
});

test('review L1: a chart that is not following keeps the time at its right edge across the roll, before the new history arrives', async () => {
  const monPrints = []; for (let k = 0; k < 40; k++) monPrints.push([us('2026-10-12T00:00:00Z') + k * 30 * MIN, 7850, 1, 1]); // Monday, every 30 min
  const gates = [], host = { requestHistory: () => new Promise(r => gates.push(() => r(FRI))) };
  const store = storeOf(A, tapeOf(monPrints)), c = chartOf(store, { spec: { kind: 'time', seconds: 4500 }, historyDays: 5 }, host);
  try {
    gates.shift()(); await settle(); c.frame();
    const k = c.bars.findIndex(b => b.start >= us('2026-10-12T10:00:00Z')); c.view.follow = false; c.view.rightIndex = k + 0.5;
    const before = c.bars[k].start;
    await advance(c, store, { tape: tapeOf([...monPrints, [B + 1e6, 7851, 1, 1]]), sessionStart: B }); // history to the new open still due
    const after = c.bars[Math.floor(c.view.rightIndex)].start;
    assert.ok(Math.abs(after - before) < 4500e6, 'right edge ' + new Date(after / 1000).toISOString() + ' vs ' + new Date(before / 1000).toISOString());
  } finally { c.dispose(); }
});

test('review 2 B1: a Schwab tape (level-1 last prices, no trade sizes) across the roll says nothing about a spanning row', async () => {
  const PO = 4; // FLAG.PRICE_ONLY (src/core/tape.mjs)
  const t = new Tape(4); for (const [time, price] of [[A + 31 * MIN + 17e6, 7850], [A + 40 * MIN, 7851], [B + 1e6, 7852]]) t.push(time, P(price), 0, 0, PO);
  const mon = [row(A + 30 * MIN, 5, 50000), row(A + 35 * MIN, 5, 40000)], all = [...FRI, ...mon];
  const store = storeOf(A, t), c = chartOf(store, { spec: { kind: 'time', seconds: 300 }, historyDays: 5 }, hostOf(all));
  try {
    await settle(); c.frame(); await advance(c, store, { sessionStart: B, tape: t }); await settle(); c.frame();
    assert.deepEqual(c.historyNotes.filter(n => n.includes('span')), [], JSON.stringify(c.historyNotes));
  } finally { c.dispose(); }
});

test('review 2 B2: the window the desk asked (after its 60-day cap) is the one checked — no "starts later" note for the desk\'s own cap', async () => {
  // The chart is set to 120 days; the host (chart-panel) asks a non-Schwab id for 60 and says so in askedDays.
  const end = A / 1e6, rows = []; for (let d = 60; d >= 1; d--) rows.push(row((end - d * 86400) * 1e6 + 14 * 3600e6, 1, 1));
  const c = chartOf(storeOf(A, tapeOf([[A + MIN, 7850, 1, 1]])), { spec: { kind: 'time', seconds: 300 }, historyDays: 120 }, { requestHistory: async () => Object.assign(rows.slice(), { askedDays: 60 }) });
  try { await settle(); c.frame(); assert.deepEqual(c.historyNotes.filter(n => n.includes('window asked began')), [], JSON.stringify(c.historyNotes)); } finally { c.dispose(); }
});

test('review 2 P1: a day chart across the roll counts the closed session once (its daily row is the tape\'s); a Schwab day chart keeps its rows', async () => {
  // Monday's session (trading date 10-12) back-filled from its open: 1,200 contracts in the tape. After the roll the daily
  // history asked to Tuesday's open holds Monday's daily row (1,200) as well.
  const daily = (date, startIso, v) => ['BAR', 1, 'CME:ESZ6', 'daily', us(startIso), us(startIso) + 23 * 3600e6, 7800, 7810, 7790, 7805, v, 1, 0, 0, 0, 0, date.replace(/-/g, ''), null];
  const rowsD = [daily('2026-10-09', '2026-10-08T22:00:00Z', 900), daily('2026-10-12', '2026-10-11T22:00:00Z', 1200)];
  const host = { requestHistory: async (s, days, seconds, end) => rowsD.filter(r => r[5] <= end * 1e6 + 3600e6 || r[16] <= ymdOf(end)) };
  function ymdOf(endS) { return new Date(endS * 1000).toISOString().slice(0, 10).replace(/-/g, ''); } // the request's endDate (UTC date of the open)
  const mon = [[A + 4e3, 7850, 700, 1], [A + 3600e6, 7851, 500, -1]], tue = [[B + 2e6, 7852, 9, 1]];
  const store = storeOf(A, tapeOf(mon)), c = chartOf(store, { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 10 }, host);
  try {
    await settle(); c.frame();
    await advance(c, store, { tape: tapeOf([...mon, ...tue]), sessionStart: B }); await settle(); c.frame();
    const byDay = c.bars.map(b => [new Date(b.start / 1000).toISOString().slice(0, 10), b.volume]);
    // Trading dates (day bars start at 00:00 CT = 05:00Z): 10-09 history 900; 10-12 the tape 1,200 (not 2,400); 10-13 the tape 9.
    assert.deepEqual(byDay, [['2026-10-09', 900], ['2026-10-12', 1200], ['2026-10-13', 9]]);
    assert.deepEqual(c.historyNotes.filter(n => n.startsWith('daily history row')), []);
  } finally { c.dispose(); }
  // The same on a price-only (Schwab) tape: the rows stay (the tape has no sizes to replace them).
  const t = new Tape(4); for (const [time, price] of [[A + 4e3, 7850], [A + 3600e6, 7851], [B + 2e6, 7852]]) t.push(time, P(price), 0, 0, 4);
  const s2 = storeOf(B, t), c2 = chartOf(s2, { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 10 }, host);
  try { await settle(); c2.frame(); const v = c2.bars.find(b => new Date(b.start / 1000).toISOString().startsWith('2026-10-12')); assert.equal(v?.volume, 1200, 'the daily row\'s volume'); } finally { c2.dispose(); }
});

test('review 2 L2 and L3: the gap before the first trade is still said after the roll; a reset that moves the session start re-counts the kept history', async () => {
  const late = [[us('2026-10-12T13:30:00Z'), 7850, 1, 1]], store = storeOf(A, tapeOf(late));
  const gates = [], c = chartOf(store, { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, { requestHistory: () => new Promise(r => gates.push(() => r(FRI))) });
  try {
    gates.shift()(); await settle(); c.frame();
    assert.ok(c.historyNotes.some(n => n.startsWith('nothing loaded from')));
    await advance(c, store, { tape: tapeOf([...late, [B + 1e6, 7851, 1, 1]]), sessionStart: B }); // new history still due
    assert.ok(c.historyNotes.some(n => n.startsWith('nothing loaded from')), JSON.stringify(c.historyNotes));
  } finally { c.dispose(); }
  // L3: a 75-minute chart whose store is reset (a new snapshot) with a later session start.
  const prints = [[A + 4e3, 7850, 2, 1], [A + 80 * MIN, 7851, 3, -1]], s3 = storeOf(A, tapeOf(prints));
  const c3 = chartOf(s3, { spec: { kind: 'time', seconds: 4500 }, historyDays: 5 }, hostOf(FRI));
  try {
    await settle(); c3.frame();
    const later = A + 27e6; Object.assign(s3, { sessionStart: later, tape: tapeOf(prints) }); s3.resets++; s3.version++; c3.frame(); await settle(); c3.frame();
    assert.deepEqual(barsOf(c3), expectBars(FRI, prints, later, 4500e6, prints[0][0]));
  } finally { c3.dispose(); }
});

test('review 3: a reply that cannot be read is said, the earlier load stays, and later frames do not fail', async () => {
  let n = 0; const unhandled = []; const onU = e => unhandled.push(e); process.on('unhandledRejection', onU);
  const store = storeOf(A, tapeOf([[A + MIN, 7850, 1, 1]]));
  const c = chartOf(store, { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, { requestHistory: async () => (n++ === 0 ? FRI : [FRI[0], null]) });
  try {
    await settle(); c.frame(); assert.equal(total(barsOf(c)), 465 + 1);
    await advance(c, store, { sessionStart: B }); await settle(); c.frame(); // the next session: history asked again; a malformed reply (a missing row)
    assert.ok(c.historyNotes.some(x => /^minute history could not be read \(the reply was malformed\) — an earlier load is shown$/.test(x)), JSON.stringify(c.historyNotes));
    for (let k = 2; k < 6; k++) await advance(c, store, { tape: tapeOf([[A + MIN, 7850, 1, 1], [A + k * MIN, 7850, 1, 1]]) }); // frames go on
    assert.equal(total(barsOf(c)), 465 + 2, 'the earlier load is still shown');
    await settle(); assert.deepEqual(unhandled, []);
  } finally { process.off('unhandledRejection', onU); c.dispose(); }
});

test('review 4 L1: a day chart whose tape holds only part of the first loaded date keeps the row\'s prices and its total volume', async () => {
  // Monday's tape starts at 13:05 (back-fill not done): 150 contracts. Monday's daily row: 1,200, O 7700 H 7900 L 7600 C 7805.
  const daily = (date, startIso, v, o, h, l, c) => ['BAR', 1, 'CME:ESZ6', 'daily', us(startIso), us(startIso) + 23 * 3600e6, o, h, l, c, v, 1, 0, 0, 0, 0, date.replace(/-/g, ''), null];
  const rowsD = [daily('2026-10-09', '2026-10-08T22:00:00Z', 900, 7800, 7810, 7790, 7805), daily('2026-10-12', '2026-10-11T22:00:00Z', 1200, 7700, 7900, 7600, 7805)];
  const mon = [[us('2026-10-12T13:05:00Z'), 7850, 100, 1], [us('2026-10-12T15:00:00Z'), 7851, 50, -1]], tue = [[B + 2e6, 7852, 9, 1]];
  const store = storeOf(A, tapeOf(mon)), host = { requestHistory: async (s, days, seconds, end) => rowsD.filter(r => r[4] < end * 1e6) };
  const c = chartOf(store, { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 10 }, host);
  try {
    await settle(); c.frame();
    await advance(c, store, { tape: tapeOf([...mon, ...tue]), sessionStart: B }); await settle(); c.frame();
    const d = c.bars.find(b => new Date(b.start / 1000).toISOString().startsWith('2026-10-12'));
    // Volume 1,200 (1,050 from the row + 150 from the tape); open 7700 and low 7600 from the row, high 7900; close the tape's 7851.
    assert.deepEqual([d.volume, d.open * 0.25, d.high * 0.25, d.low * 0.25, d.close * 0.25, d.mixed], [1200, 7700, 7900, 7600, 7851, true]);
    assert.ok(c.historyNotes.some(n => n === 'daily history row 2026-10-12: 1050 of its volume is not in the loaded trades — added to the day bar (buy / sell unknown); its open, high and low are the row\'s'), JSON.stringify(c.historyNotes));
  } finally { c.dispose(); }
});

test('review 5 B1: a symbol join entered while its history is pending asks once, not every second; no stale failure note', async () => {
  const XYZ = { key: 'US:XYZ', exchange: 'US', symbol: 'XYZ', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD' };
  const day = d => Date.parse(d + 'T13:30:00Z') * 1000;
  const drow = (d, c, v) => ['BAR', 'x', 'k', 'daily', day(d), day(d) + 23400e6, c, c, c, c, v, 5, 10, 20, c, null, d.replace(/-/g, ''), null];
  const rows = [drow('2026-08-27', 100, 900), drow('2026-08-28', 200, 1000)], oldRows = [drow('2026-08-20', 90, 500)];
  const t0 = us('2026-09-01T14:00:00Z'); let actions = [], calls = 0, symCalls = 0; const pending = [];
  const host = { requestHistory: async () => { calls++; return calls === 1 ? rows : new Promise(r => pending.push(() => r(rows))); }, requestSymbolHistory: async () => { symCalls++; return oldRows; }, corporateActions: () => actions };
  const store = new MarketStore('schwab|US:XYZ'), t = new Tape(4); t.push(t0, 10100, 1, 1, 0);
  Object.assign(store, { inst: XYZ, sessionStart: segmentStart('US', t0 / 1000) * 1000, tape: t, ready: true, version: 1 });
  const c = chartOf(store, { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 30 }, host);
  try {
    await settle(); c.frame(); assert.equal(calls, 1);
    actions = [{ type: 'symbol', oldSymbol: 'OLD', newSymbol: 'XYZ', exDate: '2026-08-25' }]; // entered in the Sessions panel
    for (let k = 0; k < 10; k++) { c.corporateCheck = 0; c.frame(); await settle(); } // ten one-second checks, the reply still due
    assert.deepEqual([calls - 1, symCalls], [1, 1], 'one request for the chart and one for OLD');
    pending.forEach(f => f()); await settle(); c.frame();
    assert.equal(c.historyNotes.some(n => n.includes('failed')), false, JSON.stringify(c.historyNotes));
    assert.ok(c.historyNotes.some(n => n.includes('OLD')), 'the join is said: ' + JSON.stringify(c.historyNotes));
  } finally { c.dispose(); }
});

test('historyFetchNotes: refused, empty, starting late or ending early beyond 4 days of slack (hand-worked windows)', () => {
  const day = u => new Date(u / 1000).toISOString().slice(0, 10), o = { what: 'minute history', days: 10, endS: A / 1e6, exchange: 'CME', day };
  // Window asked: [A − 10 days, A) = 2026-10-01 22:00Z … 2026-10-11 22:00Z.
  const r = (fromIso, toIso) => [row(us(fromIso), 1, 1), row(us(toIso) - MIN, 1, 1)];
  assert.deepEqual(historyFetchNotes(r('2026-10-05T13:30:00Z', '2026-10-09T21:00:00Z'), o), []); // starts 3.6 days late, ends 2 days early: within slack
  assert.deepEqual(historyFetchNotes(r('2026-10-06T13:30:00Z', '2026-10-09T21:00:00Z'), o), ['the minute history that came back starts 2026-10-06; the 10-day window asked began 2026-10-01 (nothing earlier came back)']);
  assert.deepEqual(historyFetchNotes(r('2026-10-02T13:30:00Z', '2026-10-07T21:00:00Z'), o), ['the minute history that came back ends 2026-10-07; the window asked ended 2026-10-11 (nothing later came back)']);
  assert.deepEqual(historyFetchNotes([], o), ['no minute history returned for the 10 day(s) asked']);
  assert.deepEqual(historyFetchNotes([], { ...o, exchange: 'FX' }), [], 'currency pairs have their own note');
  assert.deepEqual(historyFetchNotes(Object.assign([], { refused: 5 }), o), ['minute history: the provider refused the request (code 5) after 0 row(s)', 'no minute history returned for the 10 day(s) asked']);
});

test('hub: a refused bars request (rp other than 0 and 7) reaches the chart with its rows and code; rp 7 (no data) and rp 0 do not', async () => {
  const d = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  for (const [rp, refused] of [[3, 3], [7, undefined], [0, undefined]]) {
    d.sources.set('rithmic', { send(cmd) { queueMicrotask(() => { d.handle('rithmic', ['BAR', cmd.id, 'CME:ESZ6', 'minute', A - MIN, A, 7850, 7851, 7849, 7850, 4, 2, 2, 2, 0, 0, '', null]); d.handle('rithmic', ['BARE', cmd.id, 'CME:ESZ6', rp]); }); return true; } });
    const reply = await client(d).call('bars', { id: 'rithmic|CME:ESZ6', type: 'minute', period: 1, start: A / 1e6 - 86400, end: A / 1e6 });
    assert.equal(reply.ok, true); assert.equal(reply.rows.length, 1); assert.equal(reply.refused, refused, 'rp ' + rp);
  }
});
