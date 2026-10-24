// Replay book warm-up (fix/replay-mbo-warmup; server/desk/book-warmup.mjs, docs/LIVE_PROTOCOL.md#replay-book-warmup).
//
// Desk defect, October 24 (main 8cc1feb): a replay of the Replay panel's whole UTC day 2026-10-23 had ESZ6's order book
// "rebuilding" at 11:58 CT — the range starts at 00:00 UTC, after the recording's image, and an empty book's first message was
// not one. Expected values come from replays that start at or before the image (a range from before the recording: no warm-up,
// the classic replay started at the image), from replays with the warm-up removed (everything that is not book state), and
// from the acceptance harness's own reader (scripts/acceptance/lib/flow-expect.mjs, which imports nothing from server/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { temp, deskFor, deskWithoutKeyframes, digests, sameState, shutdown, recordLines, H13, HOUR, A, B } from './helpers/replay-fixtures.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { Recorder, hourIndex, hourSegments, scanHour } from '../server/desk/recorder.mjs';
import { Market } from '../server/desk/market.mjs';
import { readRange } from '../server/desk/recorder.mjs';
import { findBookImages, warmUpBooks, segmentBookEvents, bookEventsPath, WARMUP_LOOKBACK_US } from '../server/desk/book-warmup.mjs';
import { DayKeyframes, dayRange, dayContext } from '../server/desk/day-keyframes.mjs';
import { readKeyframe, keyframeTimes, REPLAY_ENGINE_VERSION } from '../server/desk/keyframes.mjs';
import { booksAt } from '../scripts/acceptance/lib/flow-expect.mjs';

const MIN = 60e6, store = runtime => join(runtime, 'live-store');

/**
 * ES and NQ subscribed at startUs + 5 s (the simulator sends each book's image then: QI, D op I …, DE), then `minutes` of live
 * data: one recorder run, as the desk records a subscription.
 */
async function recordSession(root, { startUs = H13, minutes = 40, seed = 5, drop = null } = {}) {
  let now = startUs + 5e6;
  const sim = new Simulator({ seed, rate: 1.2, historyHours: 0.2, clock: () => now });
  const rec = new Recorder(root);
  sim.onLine(l => { if (!drop?.(l, now)) rec.write('sim', l, now); });
  for (const [i, k] of [A, B].entries()) { sim.send({ op: 'sub', id: 10 + i, ex: 'CME', sym: k.split(':')[1] }); sim.send({ op: 'trades', id: 20 + i, ex: 'CME', sym: k.split(':')[1], start: 0 }); }
  for (let t = startUs + 6e6; t <= startUs + minutes * MIN; t += 1e6) { now = t; sim.pump(t); }
  await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
}
/** Everything that is book state (the warm-up's only effect): both books, their bookkeeping, BBO. */
function bookView(m) {
  const sorted = x => [...x].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const b = m.mbo;
  return JSON.stringify({ mbo: b.state, orders: sorted(b.orders), bid: sorted(b.bidSize), ask: sorted(b.askSize), bidN: sorted(b.bidCount), askN: sorted(b.askCount), n: [b.adds, b.changes, b.deletes, b.unknownSize],
    clock: b.clock, imageIds: [...b.imageIds].sort(), deleted: sorted(b.deletedAt),
    mbp: m.book.state, bids: sorted(m.book.bids), asks: sorted(m.book.asks), bidOrders: sorted(m.book.bidOrders), askOrders: sorted(m.book.askOrders), wait: m.bookWait ?? null,
    bbo: { bid: m.bbo.bid, bidSize: m.bbo.bidSize, ask: m.bbo.ask, askSize: m.bbo.askSize, time: m.bbo.time } });
}
const books = (d, r) => r.ids.map(id => bookView(d.markets.get(id)));
/** A desk whose replays never warm their books up (the behaviour before fix/replay-mbo-warmup), for comparisons. */
function coldDesk(runtime) { const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false; d.warmReplayBooks = async () => null; return d; }

test('a replay range starting after the image holds the books a replay started at the image holds, at the range start and at every later time', async () => {
  const runtime = await temp();
  try {
    await recordSession(store(runtime));
    const fromUs = H13 + 20 * MIN + 500e3, toUs = H13 + HOUR; // between two pumps: no line at the range start itself
    const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
    const ref = deskWithoutKeyframes(runtime); ref.settings.replayWorkers = false;
    const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), r = d.replays.get(o.group);
    const p = await ref.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs }), q = ref.replays.get(p.group); // starts before the recording: the image is in range
    assert.equal(q.warmup.keys[A].mbo, null, 'the reference replay has nothing before its range to warm up from');
    // Found: the subscription's images at 13:00:05.
    for (const k of [A, B]) { assert.equal(r.warmup.keys[k].mbo.us, H13 + 5e6); assert.equal(r.warmup.keys[k].mbp.us, H13 + 5e6); assert.ok(r.warmup.keys[k].lines > 1000); }
    // At the range start (nothing of the range applied yet): ready books, equal to the reference's at that time.
    for (const id of r.ids) { const m = d.markets.get(id); assert.equal(m.mbo.state, 'ready'); assert.equal(m.book.state, 'ready'); assert.ok(m.mbo.orders.size > 100); }
    await ref.controlReplay({ id: p.id, action: 'seek', value: fromUs });
    assert.deepEqual(books(d, r), books(ref, q));
    // Nothing from before the range start is an output: no print, heat column, signal, counter or book update counted.
    for (const id of r.ids) {
      const m = d.markets.get(id);
      assert.equal(m.tape.length, 0); assert.equal(m.fine.base + m.fine.columns.length, 0); assert.equal(m.coarse.base + m.coarse.columns.length, 0);
      assert.deepEqual([m.counters.trades, m.counters.quotes, m.counters.dbo, m.counters.gaps, m.bookEvents], [0, 0, 0, 0, 0]);
      assert.equal(m.signals.list.length, 0); assert.equal(m.imageFine || 0, 0); assert.equal(m.bookRebuilt ?? null, null);
    }
    // Later times: the books equal the reference's; everything else equals a replay of the range without the warm-up.
    const plain = coldDesk(runtime), x = await plain.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), y = plain.replays.get(x.group);
    for (const t of [fromUs + 1e6, H13 + 25 * MIN, H13 + 33 * MIN + 250e3, H13 + 40 * MIN]) {
      for (const [desk, id] of [[d, o.id], [ref, p.id], [plain, x.id]]) await desk.controlReplay({ id, action: 'seek', value: t });
      assert.deepEqual(books(d, r), books(ref, q), 'books at ' + new Date(t / 1000).toISOString());
      assert.deepEqual(r.ids.map(id => d.markets.get(id).mbo.state), ['ready', 'ready']);
      const prints = (desk, rr) => rr.ids.map(id => { const m = desk.markets.get(id); return [m.tape.length, m.tape.time[0], m.metaDigest()]; });
      assert.deepEqual(prints(d, r), prints(plain, y), 'prints, tape and their fields do not depend on the warm-up');
      assert.equal(plain.markets.get(y.ids[0]).mbo.state, 'rebuilding', 'without the warm-up the order book never becomes ready (the defect)');
    }
    for (const [desk, id] of [[d, o.id], [ref, p.id], [plain, x.id]]) await desk.controlReplay({ id, action: 'close' });
    await shutdown(d, ref, plain);
  } finally { /* temp folders are left to the OS */ }
});

test('worker threads, keyframes, kept checkpoints and a reopen reach the same states as the desk thread (warm-up included)', async () => {
  const runtime = await temp();
  await recordSession(store(runtime), { minutes: 45 });
  const fromUs = H13 + 15 * MIN + 500e3, toUs = H13 + HOUR, t1 = H13 + 30 * MIN, t2 = H13 + 42 * MIN;
  // Desk thread, no keyframes: the expected states.
  const a = deskWithoutKeyframes(runtime); a.settings.replayWorkers = false;
  const oa = await a.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), ra = a.replays.get(oa.group);
  await a.controlReplay({ id: oa.id, action: 'seek', value: t1 }); const want1 = digests(a, ra), meta1 = ra.ids.map(id => a.markets.get(id).metaDigest());
  await a.controlReplay({ id: oa.id, action: 'seek', value: t2 }); const want2 = digests(a, ra);
  assert.equal(a.markets.get(ra.ids[0]).mbo.state, 'ready');
  // Worker threads from the range start (a parallel seek warms each market in its worker), writing keyframes.
  const w = deskFor(runtime); w.replayWorkers = 2; w.parallelMinLinesOverride = 0;
  const ow = await w.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), rw = w.replays.get(ow.group);
  await w.controlReplay({ id: ow.id, action: 'seek', value: t1 });
  assert.ok(rw.lastRebuild?.parallel, 'ran in worker threads'); sameState(digests(w, rw), want1);
  assert.deepEqual(rw.ids.map(id => w.markets.get(id).metaDigest()), meta1);
  await w.controlReplay({ id: ow.id, action: 'pause' }); while (rw.keyframeBusy) await rw.keyframeWrite;
  // Back to the range start (a rebuild: warmed again), forward from a kept checkpoint, then from a keyframe of another replay.
  await w.controlReplay({ id: ow.id, action: 'seek', value: fromUs });
  assert.equal(w.markets.get(rw.ids[0]).mbo.state, 'ready', 'rebuilt from the range start: warmed again');
  await w.controlReplay({ id: ow.id, action: 'seek', value: t2 }); sameState(digests(w, rw), want2);
  await w.saveReplays(); const group = rw.group; await w.controlReplay({ id: ow.id, action: 'pause' }); while (rw.keyframeBusy) await rw.keyframeWrite;
  const k = deskFor(runtime); k.settings.replayWorkers = false;
  const ok = await k.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), rk = k.replays.get(ok.group);
  await k.controlReplay({ id: ok.id, action: 'seek', value: t1 });
  assert.equal(rk.lastRebuild?.from, 'keyframe'); sameState(digests(k, rk), want1);
  // A reopen of the saved position on a new desk (no durable checkpoint): rebuilt from the range start or a keyframe.
  await shutdown(w); w.replays.clear();
  const n = deskWithoutKeyframes(runtime); n.settings.replayWorkers = false;
  const re = await n.reopenSaved(group); sameState(digests(n, n.replays.get(re.group)), want2);
  for (const [desk, id] of [[a, oa.id], [k, ok.id], [n, re.id]]) await desk.controlReplay({ id, action: 'close' });
  await shutdown(a, k, n);
});

test('day keyframes: a day whose image is on the previous UTC day is built warmed up and serves a cold seek with the same states', async () => {
  const runtime = await temp(), root = store(runtime), day = '2026-10-06', { fromUs, toUs } = dayRange(day);
  // Subscribed 23:00:05 on 10-05, recorded to 00:40 on 10-06; NQ's lines of 00:00–00:07 are missing, so NQ's first message of the
  // day (its day set's seed) is later than a replay of both has: its set must be proven for ES's seed, with warmed books.
  await recordSession(root, { startUs: fromUs - HOUR, minutes: 100, drop: (l, now) => l.includes(B) && now >= fromUs && now < fromUs + 7 * MIN });
  // The cold replay of the whole day on the desk thread (no keyframes) at 00:30: the expected state; ready from the range start.
  const c = deskWithoutKeyframes(runtime); c.settings.replayWorkers = false;
  const oc = await c.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), rc = c.replays.get(oc.group);
  assert.deepEqual(rc.ids.map(id => c.markets.get(id).mbo.state), ['ready', 'ready'], 'warmed from the previous day\'s image');
  assert.equal(rc.warmup.keys[A].mbo.us, fromUs - HOUR + 5e6);
  await c.controlReplay({ id: oc.id, action: 'seek', value: fromUs + 30 * MIN }); const want = digests(c, rc);
  await c.controlReplay({ id: oc.id, action: 'close' }); await shutdown(c);
  // The day's job (worker thread) builds the set; its 00:30 keyframe is that state, and a cold seek is served from it.
  const d = deskFor(runtime); d.dayKeyframes = new DayKeyframes(d, { startDelayMs: 0, quietMs: 0, now: () => toUs / 1000 + 86400e3 }); await d.dayKeyframes.idle();
  const ctx = dayContext({ source: 'sim', key: A, fromUs, toUs, settings: d.settings, signals: d.replaySignalOptions() });
  assert.equal(ctx.engine, REPLAY_ENGINE_VERSION);
  assert.ok((await keyframeTimes(root, ctx)).includes(fromUs + 30 * MIN));
  const kf = await readKeyframe(root, ctx, fromUs + 30 * MIN);
  assert.equal(Market.adopt(kf.state).stateDigest(), want[0], 'the day keyframe holds the warmed-up replay\'s state');
  assert.ok(kf.identity.segments.some(s => s.hourUs < fromUs), 'its read identity includes the warm-up\'s reads of the previous day');
  d.settings.replayWorkers = false;
  const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), r = d.replays.get(o.group);
  await d.controlReplay({ id: o.id, action: 'seek', value: fromUs + 30 * MIN });
  assert.equal(r.lastSeek.kind, 'day-keyframe'); sameState(digests(d, r), want);
  // NQ's set (its own seed 00:07) proves ES's earlier seed: before its first line of the day a market samples no heat, so its
  // warmed books give no column that depends on the instruments opened with it.
  const nq = JSON.parse(await readFile(join((await import('../server/desk/keyframes.mjs')).keyframeDir(root, dayContext({ source: 'sim', key: B, fromUs, toUs, settings: d.settings, signals: d.replaySignalOptions() })), 'day.json'), 'utf8'));
  assert.ok(nq.seedUs >= fromUs + 7 * MIN, 'NQ\'s own seed'); assert.deepEqual(Object.values(nq.seeds), [true], 'ES\'s seed proven for NQ\'s set');
  assert.equal(d.markets.get(r.ids[1]).fine.columns[0]?.t >= nq.seedUs / 1000, true, 'NQ\'s first heat column follows its first line');
  await d.controlReplay({ id: o.id, action: 'close' }); await shutdown(d);
});

test('no image before the range start (or only one older than 24 h): the books start as before', async () => {
  const runtime = await temp(), root = store(runtime);
  const D = (t, op, id, price, size, side = 'B') => [t, ['D', A, op, side, price, size, id, String(id), null, t, op === 'I' ? 'I' : 'U']];
  const lines = [];
  // An image at 10:00 on day 1, then one order update every 20 minutes for 30 hours — and no other image.
  const t0 = H13 - 3 * HOUR;
  lines.push([t0, ['INC', 7, A, 0, [[null, 'None', null, 'None', 0.25, 2]]]], [t0, ['QI', A, 0, t0, [[6000, 5, 1]], [[6000.25, 7, 1]]]], D(t0, 'I', 1, 6000, 5), D(t0, 'I', 2, 6000.25, 7, 'A'), [t0, ['DE', A, 0]]);
  for (let k = 1, id = 10; k <= 90; k++) lines.push(D(t0 + k * 20 * MIN, 'N', id++, 5999.75, 1), [t0 + k * 20 * MIN, ['Q', A, 'B', 5999.75, k, 1, 0, 'S', 'U', t0 + k * 20 * MIN]]);
  await recordLines(root, lines);
  const within = t0 + 23 * HOUR + 10 * MIN + 1, beyond = t0 + 24 * HOUR + 10 * MIN + 1;
  const f1 = await findBookImages(root, 'sim', A, within), f2 = await findBookImages(root, 'sim', A, beyond);
  assert.equal(f1.mbo.us, t0); assert.equal(f1.mbp.us, t0);
  assert.equal(f2.mbo, null, 'the image is more than ' + WARMUP_LOOKBACK_US / HOUR + ' h before the range start'); assert.equal(f2.mbp, null);
  const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
  const plain = coldDesk(runtime);
  const o = await d.openReplay({ source: 'sim', keys: [A], fromUs: beyond, toUs: beyond + 5 * HOUR }), r = d.replays.get(o.group);
  const p = await plain.openReplay({ source: 'sim', keys: [A], fromUs: beyond, toUs: beyond + 5 * HOUR }), q = plain.replays.get(p.group);
  const w = r.warmup.keys[A];
  assert.deepEqual({ ...w, ms: 0, note: null }, { mbo: null, mbp: null, lines: 0, ms: 0, chain: null, note: null });
  assert.match(w.note, /^order and price books: no day keyframe to carry them over \(day keyframes are off\) and no image in the 24 h before the range start — the order book rebuilds until its next image/, 'the replay says why (fix/book-warmup-chain)');
  for (const [desk, id] of [[d, o.id], [plain, p.id]]) await desk.controlReplay({ id, action: 'seek', value: beyond + 3 * HOUR });
  sameState(digests(d, r), digests(plain, q));
  assert.equal(d.markets.get(r.ids[0]).mbo.state, 'rebuilding', 'today\'s behaviour: rebuilding until an image');
  // Within 24 h: warmed (ready, holding the image's two orders and every order added since).
  const o2 = await d.openReplay({ source: 'sim', keys: [A], fromUs: within, toUs: within + HOUR }), m2 = d.markets.get(d.replays.get(o2.group).ids[0]);
  assert.equal(m2.mbo.state, 'ready'); assert.equal(m2.mbo.orders.size, 2 + 69); assert.equal(m2.book.bids.get(m2.tick(5999.75)), 69);
  for (const [desk, id] of [[d, o.id], [plain, p.id], [d, o2.id]]) await desk.controlReplay({ id, action: 'close' });
  await shutdown(d, plain);
});

test('where an order book rebuild starts: after a rebuild end or a subscription, at a feed gap; an image already under way does not count', async () => {
  const runtime = await temp(), root = store(runtime), T = H13 + 30 * MIN;
  const D = (t, op, id, size = 1) => [t, ['D', A, op, 'B', 6000, size, id, String(id), null, t, op === 'I' ? 'I' : 'U']];
  const lines = [
    D(T - 29 * MIN, 'I', 1), D(T - 29 * MIN, 'I', 2), [T - 29 * MIN, ['DE', A, 0]], // an image whose start lies before the window: not counted
    [T - 25 * MIN, ['INC', 7, A, 0, [[null, 'None', null, 'None', 0.25, 2]]]], D(T - 25 * MIN + 1, 'I', 3), D(T - 25 * MIN + 2, 'N', 4), D(T - 25 * MIN + 3, 'I', 5), [T - 25 * MIN + 4, ['DE', A, 0]],
    [T - 20 * MIN, ['GAP', A, 'shed']], D(T - 20 * MIN + 1, 'N', 6), D(T - 18 * MIN, 'I', 7), [T - 18 * MIN + 1, ['DE', A, 0]],
    D(T - 10 * MIN, 'I', 8), D(T - 10 * MIN, 'I', 9), [T - 10 * MIN + 1, ['DE', A, 0]], // a second image on a ready book (resubscription without a GAP)
    D(T - 5 * MIN, 'C', 9, 4), D(T + MIN, 'N', 10),
  ];
  await recordLines(root, lines);
  const at = async (fromUs, lookbackUs) => (await findBookImages(root, 'sim', A, fromUs, { lookbackUs })).mbo;
  assert.deepEqual((await at(T, HOUR)), { seg: 0, line: 12, us: T - 10 * MIN, code: 'I' });
  assert.deepEqual((await at(T - 15 * MIN, HOUR)), { seg: 0, line: 8, us: T - 20 * MIN, code: 'G' }, 'a feed gap starts the rebuild its image ends');
  assert.deepEqual((await at(T - 22 * MIN, HOUR)), { seg: 0, line: 4, us: T - 25 * MIN + 1, code: 'I' }, 'the first image entry after a subscription (an update racing the image does not end it)');
  assert.equal(await at(T - 27 * MIN, HOUR), null, 'the 29-minute image: nothing before it says where it began (the window starts with it)');
  // The warmed book equals a fresh market fed every recorded line from that start (what a replay started there holds).
  for (const [fromUs, start] of [[T, 12], [T - 15 * MIN, 8], [T - 22 * MIN, 4]]) {
    const m = new Market(A, { depth: true, mbo: true }), ref = new Market(A, { depth: true, mbo: true });
    await warmUpBooks(m, { root, source: 'sim', key: A, fromUs });
    let i = 0; for await (const l of readRange(root, 'sim', A, H13 - HOUR, fromUs - 1)) if (i++ >= start) ref.apply(l.slice(1));
    const mboOnly = v => { const x = JSON.parse(v); for (const k of ['mbp', 'bids', 'asks', 'bidOrders', 'askOrders', 'wait', 'bbo']) delete x[k]; return x; }; // no price-book image here: that book starts as before
    assert.deepEqual(mboOnly(bookView(m)), mboOnly(bookView(ref)), 'from line ' + start);
    assert.equal(m.book.state, 'empty'); assert.equal(m.bookWait ?? null, null);
  }
});

test('book events: the recorder\'s hour index, the index scan and the derived sidecar scan list the same events', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordSession(root, { minutes: 12 });
  const [seg] = await hourSegments(root, '2026-10-06', 'sim', A, 13), idx = await hourIndex(seg.file);
  assert.ok(Array.isArray(idx.book) && idx.book.length >= 3, 'written by the recorder');
  const scanned = await scanHour(seg.file); assert.deepEqual(scanned.book, idx.book);
  // An index without them (written before this batch): scanned once into the sidecar, then read from it.
  const { book: _b, bookVersion: _v, ...older } = idx;
  const events = await segmentBookEvents(root, '2026-10-06', 'sim', A, seg, older);
  assert.deepEqual(events, idx.book);
  const side = JSON.parse(await readFile(bookEventsPath(root, '2026-10-06', 'sim', A, seg.name), 'utf8'));
  assert.deepEqual(side.events, idx.book); assert.equal(side.size, (await stat(seg.file)).size);
  assert.deepEqual(await segmentBookEvents(root, '2026-10-06', 'sim', A, seg, older), idx.book);
});

test('the acceptance harness\'s own warm-up gives the desk\'s books at the range start', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordSession(root, { minutes: 25 });
  const fromUs = H13 + 18 * MIN + 500e3;
  const d = deskWithoutKeyframes(runtime); d.settings.replayWorkers = false;
  const o = await d.openReplay({ source: 'sim', keys: [A], fromUs, toUs: H13 + HOUR }), m = d.markets.get(d.replays.get(o.group).ids[0]);
  const { books: bk } = await booksAt(root, { source: 'sim', key: A, fromUs, untilUs: fromUs, tickSize: m.inst.tickSize });
  assert.equal(bk.mboState, 'ready'); assert.equal(bk.warmup.mbo, H13 + 5e6);
  assert.deepEqual([...bk.bids].sort((a, b) => a[0] - b[0]), [...m.book.bids].sort((a, b) => a[0] - b[0]));
  assert.deepEqual([...bk.asks].sort((a, b) => a[0] - b[0]), [...m.book.asks].sort((a, b) => a[0] - b[0]));
  assert.equal(bk.orders.size, m.mbo.orders.size);
  for (const side of [0, 1]) for (const [t, l] of bk.mboLevels(side)) assert.equal((side ? m.mbo.askSize : m.mbo.bidSize).get(t), l.size);
  assert.equal(bk.updates, 0, 'no update counted for the warm-up');
  await d.controlReplay({ id: o.id, action: 'close' }); await shutdown(d);
});

test('a keyframe built on a warm-up is refused when the recording before the range start changes', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordSession(root, { startUs: H13 - 30 * MIN, minutes: 60 }); // the image at 12:30:05, the range from 13:10 (its reads start in the 13:00 hour)
  const fromUs = H13 + 10 * MIN + 500e3, toUs = H13 + HOUR;
  const d = deskFor(runtime); d.settings.replayWorkers = false;
  const o = await d.openReplay({ source: 'sim', keys: [A], fromUs, toUs }), r = d.replays.get(o.group);
  await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 25 * MIN }); await d.controlReplay({ id: o.id, action: 'pause' }); while (r.keyframeBusy) await r.keyframeWrite;
  await d.controlReplay({ id: o.id, action: 'close' });
  assert.ok(await d.findKeyframe(r, H13 + 25 * MIN, { load: false }), 'written');
  // Only the warm-up read the 12:00 segment: a change there (its first bytes) refuses the keyframe.
  const [seg] = await hourSegments(root, '2026-10-06', 'sim', A, 12), buf = await readFile(seg.file); buf[40] ^= 0xff; await writeFile(seg.file, buf);
  assert.equal(await d.findKeyframe(r, H13 + 25 * MIN, { load: false }), null);
  await shutdown(d);
});
