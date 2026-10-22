// Batch fix/residuals-hub2 (docs/handoff/2026-10-22-residuals-hub2.md): per-order MBO feed and its consumers (item 1), signals
// revised by trade corrections (item 2), book images marked in heat columns (item 3), synthetic icebergs and settable detection
// parameters (item 4), band ticks on variable-tick instruments (item 7), and the grain session group on the hub market.
// Hand-worked values through the real call paths; synthetic lines only (offline evidence, never acceptance).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Market } from '../server/desk/market.mjs';
import { OrderFeed, RECONCILE_US } from '../server/desk/order-feed.mjs';
import { normaliseSignalSettings, signalOptions } from '../server/desk/signal-settings.mjs';
import { SIGNAL_DEFAULTS } from '../server/desk/signals.mjs';
import { OrderMirror, OrderCursor, orderDeltaBars } from '../src/core/orderfeed.mjs';
import { deepDelta, ORDER_UNIT_REASON } from '../src/core/deepdelta.mjs';
import { WallTracker, ReloadTracker, LiquidityScan, scanSample, SCAN_DEFAULTS } from '../src/core/bookstudies.mjs';
import { heatGaps } from '../src/core/regime.mjs';
import { cumulativeIceStop, stopSpotter } from '../src/core/flowstudies.mjs';
import { signalEvidence } from '../src/core/signal-models.mjs';
import { gridBands, bandOffset, bandTicks } from '../src/core/instrument.mjs';
import { Tape } from '../src/core/tape.mjs';

const K = 'CME:ESZ6', px = tick => tick * 0.25, S = 1e6;
const T = (time, tick, size, side, agg = '', passive = '', tradeId = '') => ['T', K, 'U', time, px(tick), size, side, agg, passive, '', time, 0, 0, 0, tradeId];
const D = (op, side, tick, size, id, prio, time) => ['D', K, op, side, px(tick), size, id, String(prio), null, time, 'U'];
function market(signals) { const m = new Market(K, { signals }); m.apply(['QI', K, 0, 0, [[px(100), 10, 1]], [[px(101), 20, 1]]]); m.apply(['DE', K, 0]); return m; }
const plain = x => JSON.parse(JSON.stringify(x));

// ---- item 4: synthetic icebergs (DEFINITIONS #td-synthetic-iceberg) -----------------------------------------------------

function synthetic(signals, { cAt = 1.3, cSize = 10, bId = 'B' } = {}) {
  const m = market(signals);
  m.apply(D('N', 'B', 100, 10, 'A', 1, 0.05 * S));
  m.apply(T(0.10 * S, 100, 6, 'S', 'g1', 'A')); m.apply(T(0.10 * S, 100, 4, 'S', 'g2', 'A')); m.apply(D('X', 'B', 100, 0, 'A', 1, 0.10 * S)); // A filled out
  m.apply(D('N', 'B', 100, 10, bId, 2, 0.25 * S));                                                                              // replacement 1
  m.apply(T(1.0 * S, 100, 10, 'S', 'g3', bId)); m.apply(D('X', 'B', 100, 0, bId, 2, 1.0 * S));                                   // B filled out
  m.apply(D('N', 'B', 100, cSize, 'C', 3, cAt * S));                                                                             // replacement 2
  m.apply(T(2.0 * S, 100, 7, 'S', 'g4', 'C'));
  return m.signals.list.filter(s => s.kind === 'iceberg');
}
test('synthetic iceberg (DEF example): A filled out, B and C new ids of 10 within 0.5 s → signal at 1.30 s, size 20 → 27, bid, chain A → B → C', () => {
  const ice = synthetic({ synthetic: true });
  assert.equal(ice.length, 1);
  const s = ice[0];
  assert.deepEqual([s.detail.basis, s.time, s.side, s.tick, s.size, s.detail.orders, s.detail.reloads], ['synthetic', 1.3 * S, 1, 100, 27, ['A', 'B', 'C'], 2]);
  assert.deepEqual(s.hist, [[1.3 * S, 20], [2.0 * S, 27]]);
  assert.match(signalEvidence(s).label, /synthetic \(hypothesis\)/);
});
test('synthetic iceberg: off by default; a late (0.70 s), oversized (40 > 2 × 10) or same-id replacement gives none', () => {
  assert.equal(synthetic(undefined).length, 0);
  assert.equal(synthetic({ synthetic: true }, { cAt: 1.7 }).length, 0);
  assert.equal(synthetic({ synthetic: true }, { cSize: 40 }).length, 0);
  assert.equal(synthetic({ synthetic: true }, { bId: 'A' }).filter(s => s.detail.basis === 'synthetic').length, 0);
});

// ---- item 4: settable detection parameters --------------------------------------------------------------------------

test('signal settings: validated, defaults dropped, applied as options; stop-run ticks and sweep levels change detection (defaults unchanged)', () => {
  assert.deepEqual(normaliseSignalSettings({ sweepLevels: 3, absorption: 'auto' }), {}); // the defaults themselves
  assert.deepEqual(normaliseSignalSettings({ sweepLevels: 4, absorption: 40, synthetic: true }), { sweepLevels: 4, absorption: 40, synthetic: true });
  assert.deepEqual(normaliseSignalSettings({ sweepLevels: null }, { sweepLevels: 4 }), {});
  for (const bad of [{ sweepLevels: 1 }, { sweepLevels: 2.5 }, { absorption: 'x' }, { absorptionWindowUs: 500e3 }, { synthetic: 'yes' }, { nope: 1 }, { synthMaxRatio: 1, synthMinRatio: 1.1 }]) assert.throws(() => normaliseSignalSettings(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(signalOptions({ sweepLevels: 4 }), { ...SIGNAL_DEFAULTS, sweepLevels: 4 });
  // A buy sweep 101 → 103 after a session high of 102: one tick beyond it.
  const run = signals => { const m = market(signals); m.apply(T(0.5 * S, 102, 1, 'B', 'h')); for (const k of [101, 102, 103]) m.apply(T(1 * S, k, 5, 'B', 'S1')); m.apply(T(1.1 * S, 103, 1, 'S', 'z')); return m.signals.list.filter(s => s.kind === 'sweep'); };
  assert.deepEqual(run(undefined).map(s => [s.size, s.detail.stopRun]), [[15, true]]);
  assert.deepEqual(run({ stopRunTicks: 2 }).map(s => [s.size, s.detail.stopRun]), [[15, false]]);
  assert.deepEqual(run({ sweepLevels: 4 }), []);
});

test('signal settings: the settings message applies to live markets from then on and to replays opened later (their keyframe context)', async () => {
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const { DeskService } = await import('../server/desk/service.mjs');
  const runtime = await mkdtemp(join(tmpdir(), 'td-hub2-'));
  try {
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
    const m = new Market(K); m.id = 'sim|' + K; desk.markets.set(m.id, m);
    const sent = []; const client = { ws: { bufferedAmount: 0, send: t => sent.push(JSON.parse(t)) }, watching: new Set(), stale: new Set(), send: v => sent.push(v) };
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 1, patch: { signals: { sweepLevels: 4, stopRunTicks: 2 } } }));
    assert.equal(sent.at(-1).ok, true); assert.deepEqual(sent.at(-1).settings.signals, { sweepLevels: 4, stopRunTicks: 2 });
    assert.equal(m.signals.o.sweepLevels, 4); assert.equal(m.signals.o.stopRunTicks, 2);
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 2, patch: { signals: { sweepLevels: 1 } } }));
    assert.ok(sent.at(-1).error, 'a wrong value is refused with its reason'); assert.equal(m.signals.o.sweepLevels, 4);
    const rep = new Market('CME:NQZ6'); rep.id = 'replay-1|CME:NQZ6'; rep.replayClock = () => 0; desk.markets.set(rep.id, rep);
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 3, patch: { signals: { sweepLevels: 5 } } }));
    assert.equal(rep.signals.o.sweepLevels, 3, 'an open replay keeps the settings it was opened with'); assert.equal(m.signals.o.sweepLevels, 5);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- item 2: signals revised by trade corrections ---------------------------------------------------------------------

const TX = (tradeId, at) => ['TX', K, 'U', at, tradeId, 'bust', at];
const TR = (tradeId, at, tick, size, side) => ['TR', K, 'U', at, tradeId, px(tick), size, side, 'fix', at];
function sweepMarket() {
  const m = market();
  m.apply(T(0.5 * S, 102, 1, 'B', 'h', '', 'h1')); // session high 102 before the sweep
  m.apply(T(1 * S, 101, 5, 'B', 'S1', '', 's1')); m.apply(T(1 * S, 102, 5, 'B', 'S1', '', 's2')); m.apply(T(1 * S, 103, 5, 'B', 'S1', '', 's3'));
  m.apply(T(1.1 * S, 103, 1, 'S', 'z', '', 'z1')); // another order: the sweep closes
  return m;
}
test('corrections (C6): a cancel that leaves a sweep two levels withdraws it at the correction time; a correction reinstates it; E19 rebooks', () => {
  const m = sweepMarket(), sw = m.signals.list.find(s => s.kind === 'sweep');
  assert.deepEqual([sw.size, sw.detail.levels, sw.detail.stopRun], [15, 3, true]);
  m.apply(TX('s3', 2 * S));
  assert.deepEqual([sw.withdrawn, sw.detail.status, sw.detail.levels], [2 * S, 'withdrawn (correction)', 2]);
  assert.deepEqual(m.corrections.at(-1).signals, [sw.id]);
  assert.equal(signalEvidence(sw).invalidation, 'withdrawn (correction) at 2000000 µs: the corrected prints no longer meet the rule');
  // E19: bar 0 [0, 1.5 s) books +15 (buy stop run), bar 1 −15 at the withdrawal, marked revised.
  const bars = [{ start: 0 }, { start: 1.5 * S }, { start: 2.5 * S }];
  let e = cumulativeIceStop(m.signals.list, bars);
  assert.deepEqual([e.stopInc, e.stopCum, e.revised], [[15, -15, 0], [15, 0, 0], [false, true, false]]);
  m.apply(TR('s3', 3 * S, 103, 5, 'B')); // the print is back: reinstated
  assert.deepEqual([sw.withdrawn, sw.size, sw.revisions], [null, 15, [[2 * S, 0], [3 * S, 15]]]);
  e = cumulativeIceStop(m.signals.list, bars);
  assert.deepEqual(e.stopCum, [15, 0, 15]);
});
test('corrections: a smaller print revises the sweep; a print moved below the prior high withdraws only its stop-run reading', () => {
  const m = sweepMarket(), sw = m.signals.list.find(s => s.kind === 'sweep');
  m.apply(TR('s2', 2 * S, 102, 2, 'B'));
  assert.deepEqual([sw.size, sw.revisions, sw.withdrawn ?? null, sw.detail.status], [12, [[2 * S, 12]], null, 'revised (correction)']);
  m.apply(TR('s3', 3 * S, 100, 5, 'B')); // now 101, 102, 100: three levels, but never beyond the high of 102
  assert.deepEqual([sw.size, sw.detail.levels, sw.detail.stopRun, sw.detail.stopRunWithdrawn], [12, 3, true, 3 * S]);
  const e = cumulativeIceStop(m.signals.list, [{ start: 0 }, { start: 2.5 * S }]);
  assert.deepEqual([e.stopInc, e.stopCum], [[12, -12], [12, 0]], '+15 at the sweep and −3 at the revision (bar 0), −12 when it stopped being a stop run (bar 1)');
});
test('corrections: absorption and a native iceberg are withdrawn when the corrected volume no longer meets the rule', () => {
  const m = market({ absorption: 30 });
  for (let i = 1; i <= 10; i++) m.apply(T(i * 0.1 * S, 100, 3, 'S', 'a' + i, '', 'a' + i));
  const ab = m.signals.list.find(s => s.kind === 'absorption'); assert.equal(ab.size, 30);
  m.apply(TX('a10', 2 * S)); assert.deepEqual([ab.withdrawn, ab.size], [2 * S, 30]);
  const n = market(); n.apply(D('N', 'B', 100, 10, 'X1', 1, 1));
  n.apply(T(2, 100, 6, 'S', 'b1', 'X1', 'i1')); n.apply(T(3, 100, 6, 'S', 'b2', 'X1', 'i2'));
  const ice = n.signals.list.find(s => s.kind === 'iceberg'); assert.deepEqual([ice.size, ice.detail.overfill], [12, true]);
  n.apply(TX('i2', 5)); assert.deepEqual([ice.withdrawn, ice.detail.status], [5, 'withdrawn (correction)']);
});
test('corrections: a correction that arrives before its trade is applied when the trade comes (applied-late) and still revises the signal', () => {
  const m = market({ absorption: 30 });
  m.apply(TX('a10', 0.5 * S)); // waiting for a10
  for (let i = 1; i <= 10; i++) m.apply(T(i * 0.1 * S, 100, 3, 'S', 'a' + i, '', 'a' + i));
  // The tenth print is cancelled at once: the flow reaches only 27 → no absorption ever confirmed from cancelled volume? It was
  // emitted by the print, then withdrawn by the waiting cancel in the same apply.
  const ab = m.signals.list.find(s => s.kind === 'absorption');
  assert.equal(m.corrections[0].status, 'applied-late'); assert.equal(ab.withdrawn, 1.0 * S);
});
test('Stop Spotter: a withdrawn sweep is listed as withdrawn, never qualifies and is not a sweep size', () => {
  const tape = new Tape(64); tape.push(0.5 * S, 102, 1, 1, 0);
  const sw = (id, size, extra = {}) => ({ id, kind: 'sweep', time: 1 * S, at: 1 * S, side: 1, size, tick: 103, detail: { from: 101, to: 103, levels: 3, stopRun: true }, ...extra });
  const ev = stopSpotter([sw('a', 100, { withdrawn: 2 * S }), { ...sw('b', 50), time: 1.2 * S }], tape, [], () => 0, 'CME', { minSweeps: 1, follow: 1000 });
  assert.deepEqual(ev.map(e => [e.id, e.status, e.qualifies, e.p95]), [['a', 'withdrawn (correction)', false, null], ['b', null, false, null]]);
});

// ---- item 3: book images marked in heat columns ----------------------------------------------------------------------

test('book image (QI) and MBO rebuild end (DE) mark the next fine and coarse heat columns; trackers restart there (C7)', () => {
  const m = new Market(K);
  m.apply(['QI', K, 0, 0, [[px(100), 10, 1]], [[px(101), 20, 1]]]);
  const c1 = m.sampleHeat(1000); assert.equal(c1.i, 1); assert.equal(m.coarse.columns.at(-1).i, 1);
  const c2 = m.sampleHeat(1250); assert.equal(c2.i, undefined);
  m.apply(['D', K, 'I', 'B', px(99), 5, 'O1', '1', null, 1, 'I']); m.apply(['DE', K, 0]);
  const c3 = m.sampleHeat(1500); assert.equal(c3.i, 2); assert.equal(m.coarse.columns.at(-1).t, 1000);
  m.sampleHeat(3000); assert.equal(m.coarse.columns.at(-1).i, 2, 'the coarse column carries an image since the previous coarse column');
  assert.deepEqual(heatGaps([{ t: 0, e: 1 }, { t: 250, e: 1, i: 1 }], { images: true }), [{ from: 250, to: 250, kind: 'book image' }]);
  assert.deepEqual(heatGaps([{ t: 0, e: 1 }, { t: 250, e: 1, i: 1 }]), [], 'the heatmap coverage view is unchanged');
});

const Tms = 36000 * 1000, Tus = Tms * 1000;
const tapeOf = rows => { const t = new Tape(64); for (const r of rows) t.push(...r); return t; };
function columnsOf(t0, t1, stepMs, book, extra = () => ({})) { const out = []; for (let t = t0; t <= t1 + 1e-9; t = Math.round((t + stepMs) * 1000) / 1000) { const r = []; for (const [k, b, a] of book(t)) r.push(k, b, a); out.push({ t, k: 1, r, e: 10, ...extra(t) }); } return out; }
function reloadFixture(imageAt = null) {
  const size = s => s < 0.4 ? 150 : s < 2 ? 40 : s < 10 ? 120 : s < 13 ? 20 : 90;
  const book = t => { const s = (t - Tms) / 1000, lv = []; for (let k = 4981; k <= 4999; k++) lv.push([k, 30, 0]); lv.push([5000, size(s), 0]); for (let k = 5001; k <= 5021; k++) lv.push([k, 0, 30]); return lv; };
  const cols = columnsOf(Tms, Tms + 30000, 100, book, t => (imageAt != null && t === Tms + imageAt * 1000 ? { i: 1 } : {}));
  return { cols, tape: tapeOf([[Tus + 0.3 * S, 5000, 20, -1], [Tus + 31 * S, 5001, 1, 1]]) };
}
test('TD Reload DEF example: a book image marked in the 11 s column (hub flag, not a given time) leaves no band', () => {
  const a = reloadFixture(), r = new ReloadTracker({ threshold: 90 }).update(a.cols, 0, a.tape).result();
  assert.deepEqual(r.bands.map(b => (b.from - Tms) / 1000), [13]);
  const b = reloadFixture(11), g = new ReloadTracker({ threshold: 90 }).update(b.cols, 0, b.tape).result();
  assert.deepEqual(g.bands, []); assert.deepEqual(g.reloads.map(x => (x.t - Tms) / 1000), [2]);
});

// ---- item 1: the per-order feed (hub) ----------------------------------------------------------------------------------

test('order feed (hub): adds, decreases split into fill / pull by passive order id, a late fill moves pull to fill, rows final after 1 s', () => {
  const m = market(); m.orderFeed = new OrderFeed(m);
  m.apply(D('N', 'B', 100, 10, 'O1', 1, 1.0 * S));
  m.apply(T(1.1 * S, 100, 4, 'S', 'g1', 'O1')); m.apply(D('C', 'B', 100, 6, 'O1', 1, 1.1 * S)); // fill first: 4 filled
  m.apply(D('C', 'B', 100, 2, 'O1', 1, 1.2 * S)); m.apply(T(1.25 * S, 100, 1, 'S', 'g2', 'O1'));  // decrease 4, then a fill of 1 for it
  m.apply(D('X', 'B', 100, 0, 'O1', 1, 1.3 * S));
  assert.deepEqual(m.orderFeed.drain(), [], 'nothing is final before the data clock is 1 s past it');
  m.orderFeed.advance(1.3 * S + RECONCILE_US);
  const rows = m.orderFeed.drain().map(r => r.slice(1, 10));
  assert.deepEqual(rows, [
    ['A', 1.0 * S, 'O1', 0, 100, 10, 10, 0, 0],
    ['C', 1.1 * S, 'O1', 0, 100, 6, -4, 4, 0],
    ['C', 1.2 * S, 'O1', 0, 100, 2, -4, 1, 3],
    ['X', 1.3 * S, 'O1', 0, 100, 0, -2, 0, 2]]);
});
test('order feed: the window (base + rows) rebuilds the hub book; the window is bounded and its trimmed rows move into the base', () => {
  const m = market();
  m.apply(D('N', 'A', 105, 7, 'K1', 1, 0.5 * S));
  const f = m.orderFeed = new OrderFeed(m, { keep: 2 });
  for (let i = 0; i < 5; i++) m.apply(D('N', 'B', 99 - i, 3 + i, 'N' + i, 1, (1 + i) * S));
  m.apply(D('C', 'B', 99, 1, 'N0', 1, 6 * S)); m.apply(D('X', 'A', 105, 0, 'K1', 1, 6 * S));
  f.advance(8 * S); f.drain();
  const snap = f.snapshot(); assert.equal(snap.rows.length, 2);
  const mirror = new OrderMirror(); mirror.reset(snap);
  const book = new Map([...m.mbo.orders].map(([id, o]) => [id, [o.side, o.tick, o.size]]));
  assert.deepEqual(new Map([...mirror.now].map(([id, o]) => [id, o.slice(0, 3)])), book);
  // A cursor rebuilds the resting orders at a time inside the window (the base is the book before the kept rows).
  const c = new OrderCursor(mirror).advance(5.5 * S);
  assert.deepEqual(c.level(1, 105), [{ size: 7, since: 0.5 * S }]); assert.deepEqual(c.level(0, 95), [{ size: 7, since: 5 * S }]);
  c.advance(6 * S); assert.deepEqual([c.level(1, 105), c.level(0, 99)], [[], [{ size: 1, since: 1 * S }]]);
});
test('order feed (hub service): orders-watch sends a window, flushes send final rows, a replaced market restarts the window, unwatch ends the feed', async () => {
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const { DeskService } = await import('../server/desk/service.mjs');
  const runtime = await mkdtemp(join(tmpdir(), 'td-hub2-'));
  try {
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
    const m = market(); m.id = 'sim|' + K; desk.markets.set(m.id, m);
    m.apply(D('N', 'B', 100, 10, 'O1', 1, 1 * S));
    const got = []; const client = { ws: { bufferedAmount: 0, send: t => got.push(JSON.parse(t)) }, watching: new Set(), stale: new Set(), send: v => got.push(v) };
    await desk.clientMessage(client, JSON.stringify({ op: 'orders-watch', rid: 1, id: m.id }));
    const first = got.find(x => x.t === 'orders'); assert.equal(first.reset, true); assert.deepEqual(first.base, [['O1', 0, 100, 10, 1 * S]]);
    m.apply(D('N', 'A', 101, 4, 'O2', 1, 2 * S)); m.apply(T(3.5 * S, 101, 1, 'B', 'x')); desk.flushOrders();
    const rows = got.filter(x => x.t === 'orders' && x.rows).flatMap(x => x.rows); assert.deepEqual(rows.map(r => [r[1], r[3]]), [['A', 'O2']]);
    const m2 = market(); m2.id = m.id; desk.markets.set(m.id, m2); desk.flushOrders(); // a replay seek replaces the market object
    assert.equal(got.at(-1).reset, true); assert.ok(m2.orderFeed);
    await desk.clientMessage(client, JSON.stringify({ op: 'orders-unwatch', rid: 2, id: m.id }));
    assert.equal(m2.orderFeed, null); assert.equal(desk.orderSubs.size, 0);
    // The feed is not replay state: a checkpoint leaves it out, a digest ignores it.
    m2.orderFeed = new OrderFeed(m2); const before = m2.stateDigest(); assert.equal(Market.restore(m2.checkpoint().value).orderFeed, undefined); m2.orderFeed = null; assert.equal(m2.stateDigest(), before);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- item 1: consumers (browser) ---------------------------------------------------------------------------------------

const mirrorOf = (fromUs, throughUs, base = [], rows = []) => { const o = new OrderMirror(); o.reset({ from: fromUs, through: throughUs, base, rows }); return o; };
test('TD Liquidity Scan, minimum order age (DEF): with 5 s an order added 2 s ago is excluded → B = 170 (not 203.3); outside the feed: unknown', () => {
  const t = Tms + 60000, us = t * 1000, old = us - 60 * S;
  const base = [['O1', 0, 100, 100, old], ['O2', 0, 100, 50, us - 2 * S], ['O3', 0, 99, 60, old], ['O4', 0, 98, 90, old], ['P1', 1, 101, 50, old], ['P2', 1, 102, 120, old], ['P3', 1, 103, 30, old]];
  const col = tt => ({ t: tt, k: 1, r: [100, 150, 0, 99, 60, 0, 98, 90, 0, 101, 0, 50, 102, 0, 120, 103, 0, 30], e: 10 });
  const o = { depth: 3, weighting: 'linear', smoothing: 1, reference: 'peak', minAge: 5 };
  const s = new LiquidityScan(o).update([col(t - 30000), col(t)], 0, mirrorOf(us - 10 * S, us + 1 * S, base));
  assert.deepEqual([s.B[0], s.A[0]], [null, null], 'before the feed covers: unknown, never 0');
  assert.ok(Math.abs(s.B[1] - 170) < 1e-9 && Math.abs(s.A[1] - 140) < 1e-9 && Math.abs(s.diff[1] - 30) < 1e-9, JSON.stringify([s.B, s.A]));
  const noAge = new LiquidityScan({ ...o, minAge: 0 }).update([col(t)], 0); assert.ok(Math.abs(noAge.B[0] - (150 + 40 + 30)) < 1e-9);
  assert.throws(() => new LiquidityScan(o).update([col(t)], 0, null), /needs per-order market-by-order/);
  // A column past the feed's complete rows waits (no result yet).
  const w = new LiquidityScan(o).update([col(t), col(t + 2000)], 0, mirrorOf(us - 10 * S, us + 1 * S, base)); assert.equal(w.t.length, 1);
});
function wallFixture() {
  const book = t => { const s = (t - Tms) / 1000, lv = [[5002, 40, 0], [5001, 40, 0], [5000, s < 11.75 ? 260 : 40, 0]]; for (let k = 4999; k >= 4990; k--) lv.push([k, 40, 0]); for (let k = 5005; k <= 5014; k++) lv.push([k, 0, 40]); return lv; };
  const rows = [[Tus + 11.5 * S, 5000, 20, -1]]; for (let k = 0; k <= 52; k++) rows.push([Tus + k * 0.5 * S + 0.1 * S, 5005, 1, 1]);
  return { cols: columnsOf(Tms, Tms + 25000, 250, book), tape: tapeOf(rows.sort((a, b) => a[0] - b[0])) };
}
test('TD Wall pull rule: MBP 260 → 40 with 20 traded is pulled; with the order feed, pulled only when deletes not matched to fills exceed the filled part', () => {
  const { cols, tape } = wallFixture();
  const end = w => w.walls.filter(x => x.side === 0).map(x => [x.tick, x.end, x.end ? (x.endAt - Tms) / 1000 : null, x.pullBasis]);
  assert.deepEqual(end(new WallTracker().update(cols, 0, tape).result()), [[5000, 'pulled', 12, 'MBP']]);
  const row = (fill, pull) => [1, 'C', Tus + 11.75 * S, 'W1', 0, 5000, 40, -220, fill, pull, Tus];
  const covered = (fill, pull) => mirrorOf(Tus - 100 * S, Tus + 40 * S, [['W1', 0, 5000, 260, Tus]], [row(fill, pull)]);
  assert.deepEqual(end(new WallTracker().update(cols, 0, tape, covered(220, 0)).result()), [[5000, null, null, null]], 'all fills (MBO): not pulled');
  assert.deepEqual(end(new WallTracker().update(cols, 0, tape, covered(20, 200)).result()), [[5000, 'pulled', 12, 'MBO']]);
});
test('TD Reload "refresh": a reload whose adds include an order id removed in the removal second; the band counts it', () => {
  const { cols, tape } = reloadFixture();
  const rows = [[1, 'X', Tus + 0.4 * S, 'R1', 0, 5000, 0, -110, 20, 90, Tus], [2, 'A', Tus + 1.5 * S, 'R1', 0, 5000, 80, 80, 0, 0, Tus + 1.5 * S],
    [3, 'X', Tus + 10 * S, 'R2', 0, 5000, 0, -100, 0, 100, Tus], [4, 'A', Tus + 12 * S, 'R3', 0, 5000, 70, 70, 0, 0, Tus + 12 * S]];
  const r = new ReloadTracker({ threshold: 90 }).update(cols, 0, tape, mirrorOf(Tus - 5 * S, Tus + 40 * S, [], rows)).result();
  assert.deepEqual(r.reloads.map(x => [(x.t - Tms) / 1000, x.refresh]), [[2, true], [13, false]]);
  assert.deepEqual(r.bands.map(b => [(b.from - Tms) / 1000, b.reloads, b.refresh]), [[13, 2, 1]]);
  const noFeed = new ReloadTracker({ threshold: 90 }).update(cols, 0, tape).result();
  assert.deepEqual(noFeed.reloads.map(x => x.refresh), [null, null], 'MBP only: unknown');
});
test('Deep Delta "Order" unit (DEF F08.05): (bid added − bid pulled) − (ask added − ask pulled), fills excluded, ranges on order size; outside the feed null', () => {
  const rows = [[1, 'A', 1 * S, 'a', 0, 100, 10, 10, 0, 0, 1 * S], [2, 'C', 2 * S, 'a', 0, 100, 6, -4, 1, 3, 1 * S], [3, 'A', 3 * S, 'b', 1, 101, 5, 5, 0, 0, 3 * S], [4, 'X', 4 * S, 'c', 1, 102, 0, -2, 0, 2, 0]];
  const mirror = mirrorOf(0, 120 * S, [['c', 1, 102, 2, 0]], rows);
  const bars = [{ start: -60 * S, first: -1, last: -1 }, { start: 0, first: -1, last: -1 }, { start: 60 * S, first: -1, last: -1 }];
  assert.deepEqual(orderDeltaBars(bars, mirror), [null, { delta: 4, max: 10, min: 0, unknown: 0, buy: 7, sell: 3 }, { delta: 0, max: 0, min: 0, unknown: 0, buy: 0, sell: 0 }]);
  const tape = new Tape(64); tape.orders = mirror;
  const r = deepDelta(bars, tape, { mode: 'ranges', input: 'order', ranges: [{ enabled: true, min: 5, max: 0 }] });
  assert.deepEqual(r.series[0][1], { delta: 2, max: 10, min: 0, unknown: 0, buy: 7, sell: 5 }); // the 2-lot ask pull is below the range
  let asked = 0; const bare = new Tape(64); bare.wantOrders = () => asked++;
  assert.throws(() => deepDelta(bars, bare, { mode: 'classic', input: 'order' }), new RegExp(ORDER_UNIT_REASON.slice(0, 40).replace(/[()]/g, '.')));
  assert.equal(asked, 1, 'the store is asked for the feed (subscribe-on-demand)');
});

// ---- item 7: band ticks ------------------------------------------------------------------------------------------------

const OZN = { tickSize: 0.000625, increments: [[0, '>=', 0.05, '<', 0.005, 3], [0.05, '>=', null, '', 0.015625, 6]] };
test('band ticks: grid bands of a variable-tick instrument; offsets and counts across the band edge; fixed tick is the identity', () => {
  const b = gridBands(OZN);
  assert.deepEqual(b, [{ lo: 0, hi: 80, step: 8 }, { lo: 80, hi: null, step: 25 }]);
  assert.deepEqual([bandOffset(b, 64, 3), bandOffset(b, 105, -3), bandTicks(b, 64, 105), bandTicks(b, 105, 64)], [105, 64, 3, -3]); // 0.04 → 0.045 → 0.05 → 0.065625
  assert.equal(gridBands({ tickSize: 0.25 }), null); assert.deepEqual([bandOffset(null, 10, -3), bandTicks(null, 3, 10)], [7, 7]);
  // Liquidity Scan depth 2 (flat) on the 0.005 band: the second tick below the best bid is 8 grid units down.
  const levels = new Map([[64, [10, 0]], [63, [99, 0]], [56, [7, 0]], [72, [0, 5]], [80, [0, 6]], [73, [0, 50]]]);
  const x = scanSample(levels, { ...SCAN_DEFAULTS, depth: 2, weighting: 'flat', bands: b });
  assert.deepEqual([x.B, x.A], [17, 11]);
  assert.deepEqual(plain(scanSample(levels, { ...SCAN_DEFAULTS, depth: 2, weighting: 'flat' })), { B: 109, A: 55, diff: 54, ratio: 109 / 164 }, 'no bands: index steps, as before');
});
test('heat window: ±400 BAND ticks on a variable-tick market (a level 1.0 away in the 1/64 band is sampled); fixed tick unchanged at ±400', () => {
  const k = 'CME:OZNZ6', m = new Market(k);
  m.setIncrements(OZN.increments); assert.equal(m.inst.tickSize, 0.000625); // the hub's INC handling (DeskService) calls this
  m.apply(['QI', k, 0, 0, [[0.5, 3, 1]], [[0.515625, 4, 1], [1.5, 9, 1], [8.0, 2, 1]]]);
  const col = m.sampleHeat(1000), ticks = []; for (let i = 0; i < col.r.length; i += 3) ticks.push(col.r[i] * 0.000625);
  assert.deepEqual(ticks.map(x => +x.toFixed(6)).sort((a, b) => a - b), [0.5, 0.515625, 1.5], '1.5 is 64 band ticks away (inside ±400); 8.0 is 480 (outside)');
  const es = new Market(K); es.apply(['QI', K, 0, 0, [[px(1000), 3, 1]], [[px(1001), 4, 1], [px(1400), 1, 1], [px(1402), 1, 1]]]);
  const c = es.sampleHeat(1000), t2 = []; for (let i = 0; i < c.r.length; i += 3) t2.push(c.r[i]);
  assert.deepEqual(t2.sort((a, b) => a - b), [1000, 1001, 1400], 'centre 1000 (mid rounded): ±400 grid ticks, as before');
});

// ---- item 6 on the hub market: grain session group --------------------------------------------------------------------

test('hub market: a CBOT corn contract follows the grain session group (opens 19:00 CT), not CBOT rates (17:00 CT)', () => {
  const m = new Market('CBOT:ZCZ6'), ct = (d, h, mi) => Date.UTC(2026, 9, d, h + 5, mi) * 1000; // October: CT = UTC − 5
  m.apply(['T', 'CBOT:ZCZ6', 'U', ct(6, 19, 5), 420, 1, 'B', '', '', '', ct(6, 19, 5), 0, 0, 0]);
  assert.equal(m.sessionStart, ct(6, 19, 0));
  const r = new Market('CBOT:ZNZ6'); r.apply(['T', 'CBOT:ZNZ6', 'U', ct(6, 19, 5), 112, 1, 'B', '', '', '', ct(6, 19, 5), 0, 0, 0]);
  assert.equal(r.sessionStart, ct(6, 17, 0));
});

test('a market-by-order image on a ready book (resubscription without a GAP) rebuilds it: stale orders go, the same orders keep their peak (FL-SIG-ICEBERG)', () => {
  const m = new Market(K, { mbo: true });
  // First image and live changes: O1 (peak 5, then 3 left), O2 resting.
  m.apply(['D', K, 'I', 'B', px(99), 5, 'O1', '1', null, 1, 'I']); m.apply(['D', K, 'I', 'A', px(102), 4, 'O2', '2', null, 1, 'I']); m.apply(['DE', K, 0]);
  m.apply(D('C', 'B', 99, 3, 'O1', 1, 10));
  assert.equal(m.mbo.state, 'ready'); assert.equal(m.mbo.orders.get('O1').peak, 5);
  // A new subscription's image, no GAP before it: O1 still resting (same price and priority), O2 gone, O3 new.
  m.apply(['D', K, 'I', 'B', px(99), 3, 'O1', '1', null, 20, 'I']); m.apply(['D', K, 'I', 'B', px(98), 7, 'O3', '3', null, 20, 'I']); m.apply(['DE', K, 0]);
  assert.equal(m.mbo.state, 'ready');
  assert.deepEqual([...m.mbo.orders.keys()].sort(), ['O1', 'O3'], 'the stale order O2 is gone');
  assert.equal(m.mbo.orders.get('O1').peak, 5, 'the same resting order keeps its largest shown size');
  assert.equal(m.mbo.orders.get('O3').size, 7, 'an order known only from the new image is in the book');
  assert.equal(m.mbo.askSize.get(102) ?? 0, 0);
});
