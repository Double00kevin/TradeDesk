// Full-day replay (fix/full-day-replay): memory that grew with the day's size on a full market-by-order day, and the seek
// work that grew with it. Expected values come from the order book as of main 787510b (tests/helpers/reference-787510b),
// driven through the same calls, and from counting what the inputs contain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OrderBook, TOUCH_KEEP_US, TOUCH_KEEP_MAX } from '../src/core/book.mjs';
import { ReferenceOrderBook } from './helpers/reference-787510b/book.mjs';
import { Market } from '../server/desk/market.mjs';
import { copyState, registerStateClass } from '../server/desk/checkpoint.mjs';

registerStateClass(ReferenceOrderBook); // its checkpoint size is compared below

/** Deterministic pseudo-random numbers. */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

/**
 * A market-by-order stream: N/C/X updates at `perSecond` for `seconds`, with images (I entries of the resting orders, a few
 * updates racing them) at the given offsets. Order ids are numeric strings as Rithmic sends them. Times in µs.
 * opts.lateDeleted: also list in each image some orders deleted 30 s / 2 min before it (the case the rules may differ on).
 */
function stream({ seed = 1, seconds = 600, perSecond = 200, images = [], startUs = 1792756800e6, lateDeleted = false, imageEnds = true }) {
  const r = rng(seed), ops = [], resting = new Map(), list = [], deleted = []; let next = 6883913206000, t = startUs;
  const add = (id, o) => { resting.set(id, o); o.at = list.length; list.push(id); };
  const remove = id => { const o = resting.get(id); resting.delete(id); const last = list.pop(); if (last !== id) { list[o.at] = last; resting.get(last).at = o.at; } };
  const plain = o => ({ side: o.side, tick: o.tick, size: o.size, priority: o.priority });
  const at = new Set(images.map(s => Math.round(s)));
  for (let s = 0; s < seconds; s++) {
    if (at.has(s)) {
      ops.push(['begin', t]);
      const shown = [...resting.entries()].map(([id, o]) => [id, plain(o)]);
      for (let i = 0; i < shown.length; i++) {
        const [id, o] = shown[i];
        ops.push(['I', id, o.side, o.tick, o.size, o.priority, t]);
        if (i % 7 === 3) { const k = shown[(i * 13) % shown.length][0]; if (resting.has(k)) { ops.push(['X', k, 0, 0, -1, '', t + 1]); remove(k); deleted.push([k, t + 1]); } } // a live delete racing the image
        if (i % 11 === 5) { const k = shown[(i * 7) % shown.length][0]; const o2 = resting.get(k); if (o2) { o2.size += 1; ops.push(['C', k, o2.side, o2.tick, o2.size, o2.priority, t + 2]); } }
      }
      if (lateDeleted) for (const [k, dt] of deleted) if (t - dt > 25e6 && t - dt < 200e6 && !resting.has(k) && !ops.some(p => p[0] === 'N' && p[1] === k)) ops.push(['I', k, 0, 100, 1, '9', t]);
      if (imageEnds) ops.push(['end', t]);
    }
    for (let n = 0; n < perSecond; n++) {
      t += 1e6 / perSecond;
      const u = r();
      // Adds slightly outnumber deletes at a small book, and the book stays near a few thousand orders.
      if (u < (list.length < 3000 ? 0.45 : 0.4) || list.length < 20) { const id = String(next++), o = { side: r() < 0.5 ? 0 : 1, tick: 100 + Math.floor(r() * 40), size: 1 + Math.floor(r() * 9), priority: String(next) }; add(id, o); ops.push(['N', id, o.side, o.tick, o.size, o.priority, t]); }
      else if (u < 0.6) { const id = list[Math.floor(r() * list.length)], o = resting.get(id); o.size = 1 + Math.floor(r() * 9); ops.push(['C', id, o.side, o.tick, o.size, o.priority, t]); }
      else { const id = list[Math.floor(r() * list.length)]; remove(id); deleted.push([id, t]); ops.push(['X', id, 0, 0, -1, '', t]); }
    }
  }
  return ops;
}
/** Drive a book as Market.apply does ('begin' = a GAP's restart, 'end' = DE; the first D of an empty book starts a rebuild). */
function drive(book, ops, events = []) {
  book.onEvent = (kind, order, previous, time, id) => events.push([kind, id, order && { ...order }, previous && { ...previous }, time]);
  for (const o of ops) {
    if (o[0] === 'begin') { if (book.state !== 'empty') book.beginRebuild(); continue; }
    if (o[0] === 'end') { book.endRebuild(); continue; }
    if (book.state === 'empty' || (o[0] === 'I' && book.state === 'ready')) book.beginRebuild();
    book.apply(...o);
  }
  return events;
}
const view = b => JSON.stringify({ state: b.state, orders: [...b.orders].sort(([a], [c]) => (a < c ? -1 : 1)), bid: [...b.bidSize].sort(), ask: [...b.askSize].sort(), bidN: [...b.bidCount].sort(), askN: [...b.askCount].sort(), n: [b.adds, b.changes, b.deletes, b.unknownSize] });

test('order book: the bounded rebuild bookkeeping decides exactly as main did (images racing updates, restarts, a book rebuilding for hours)', () => {
  for (const [seed, opts] of [[1, { images: [5, 200, 410] }], [2, { images: [0, 300], imageEnds: false }], [3, { images: [120, 121, 500] }], [4, { seconds: 3600, perSecond: 60, images: [3000] }]]) {
    const ops = stream({ seed, ...opts }), a = new ReferenceOrderBook(), b = new OrderBook();
    const ea = drive(a, ops), eb = drive(b, ops);
    assert.equal(view(b), view(a), 'seed ' + seed);
    assert.deepEqual(eb, ea, 'seed ' + seed + ': lifecycle events');
    assert.ok(ops.some(o => o[0] === 'I'), 'images present');
  }
});

test('order book: a book rebuilding for a whole day keeps memory bounded by the book, not by the updates (main kept every id)', () => {
  // 6 hours of 400 updates a second with no image after the start (a replay range that starts without one).
  const ops = stream({ seed: 9, seconds: 6 * 3600, perSecond: 400, images: [] }), a = new ReferenceOrderBook(), b = new OrderBook();
  let maxDeleted = 0, maxQueue = 0;
  b.onEvent = a.onEvent = null;
  for (const o of ops) {
    for (const book of [a, b]) { if (book.state === 'empty') book.beginRebuild(); book.apply(...o); }
    if (b.deletedAt.size > maxDeleted) maxDeleted = b.deletedAt.size;
    if (b.deletedIds.length > maxQueue) maxQueue = b.deletedIds.length;
  }
  assert.equal(a.state, 'rebuilding'); assert.equal(b.state, 'rebuilding');
  const ids = new Set(ops.map(o => o[1])).size;
  assert.equal(a.touched.size, ids, 'main: every id updated since the start is kept');
  // Deletions: 400/s × 0.4 = 160/s → about 9,600 within 60 s; the queue at most twice that plus 4,096 before it is compacted.
  assert.ok(maxDeleted <= 160 * TOUCH_KEEP_US / 1e6 * 1.2 && maxDeleted < TOUCH_KEEP_MAX, 'deleted kept ' + maxDeleted);
  assert.ok(maxQueue <= 2 * maxDeleted + 4097, 'queue ' + maxQueue);
  assert.ok(b.imageIds.size === 0 && ids > 3_000_000, 'ids ' + ids);
  assert.equal(view(b), view(a));
  // The checkpoint copy of the book is small now (main: every id).
  assert.ok(copyState(b).bytes < copyState(a).bytes / 50, copyState(b).bytes + ' vs ' + copyState(a).bytes);
});

test('order book: the stated difference — an image entry for an order deleted more than 60 s before it is applied (main skipped it)', () => {
  const ops = stream({ seed: 5, seconds: 400, perSecond: 50, images: [0, 380], lateDeleted: true });
  const late = ops.filter((o, i) => o[0] === 'I' && o[6] > ops[0][1] + 300e6 && ops.slice(0, i).some(p => p[0] === 'X' && p[1] === o[1]));
  assert.ok(late.length > 0, 'the stream lists deleted orders in its second image');
  const a = new ReferenceOrderBook(), b = new OrderBook(); drive(a, ops); drive(b, ops);
  // Expected: the late entries are the only difference — present in the new book, absent in main's.
  const extra = [...b.orders.keys()].filter(id => !a.orders.has(id)).sort();
  const lateOld = [...new Set(late.filter(o => { const x = ops.filter(p => p[1] === o[1] && p[0] === 'X').at(-1); return o[6] - x[6] > TOUCH_KEEP_US; }).map(o => o[1]))].sort();
  assert.deepEqual(extra, lateOld);
  for (const [id, o] of a.orders) assert.deepEqual(b.orders.get(id), o);
});

test('order book: a state saved with the earlier bookkeeping (touched) continues as the bounded one', () => {
  const ops = stream({ seed: 7, seconds: 120, perSecond: 100, images: [60] }), cut = Math.floor(ops.length * 0.4);
  const a = new ReferenceOrderBook(); drive(a, ops.slice(0, cut));
  a.onEvent = null; const saved = () => structuredClone({ ...a }); // the state as main saved it (own copies)
  const b = Object.assign(new OrderBook(), saved()); for (const k of ['imageIds', 'deletedAt', 'deletedIds', 'deletedTimes', 'deletedHead', 'clock']) delete b[k];
  b.upgrade();
  assert.equal(b.touched, undefined);
  const ra = Object.assign(new ReferenceOrderBook(), saved());
  drive(ra, ops.slice(cut)); drive(b, ops.slice(cut));
  assert.equal(view(b), view(ra));
});

test('market: a replay range that starts without an image — the market state equals main\'s book in the same market, its checkpoint stays small', () => {
  const key = 'CME:MNQZ6', start = 1792713600e6, ops = stream({ seed: 11, seconds: 1800, perSecond: 300, images: [], startUs: start });
  const mk = ref => { const m = new Market(key, { depth: true, mbo: true }); m.useReplayTime(); if (ref) { const b = new ReferenceOrderBook(); b.onEvent = m.mbo.onEvent; m.mbo = b; } return m; };
  const a = mk(true), b = mk(false);
  let g = Math.ceil(start / 250e3) * 250e3;
  for (const o of ops) {
    const t = o[6];
    while (g < t) { for (const m of [a, b]) { m.replayTime(g); m.sampleHeat(g / 1000); } g += 250e3; }
    const line = ['D', key, o[0], o[2] ? 'A' : 'B', o[0] === 'X' ? null : o[3] * 0.25, o[4], o[1], o[5], null, t, 'U'];
    for (const m of [a, b]) { m.replayTime(t); m.apply(line); }
  }
  assert.equal(b.mbo.state, 'rebuilding');
  assert.equal(b.stateDigest(), a.stateDigest());
  const ca = a.checkpoint().bytes, cb = b.checkpoint().bytes;
  assert.ok(cb < ca / 5, 'checkpoint ' + cb + ' vs main ' + ca);
});

test('calendar: a futures replay of today with Schwab market hours installed runs in worker threads (main kept it on the desk thread) and reaches the same state', async () => {
  const { serverCalendar, calendarIdentity, calendarGroupsFor } = await import('../server/desk/exchange-calendar.mjs');
  const { replayCalendar } = await import('../server/desk/service.mjs');
  const { H13, A, B, MIN = 60e6, temp, deskWithoutKeyframes, shutdown, digests, sameState, recordSimulated } = await import('./helpers/replay-fixtures.mjs');
  const { rm } = await import('node:fs/promises'); const { join } = await import('node:path');
  const cal = serverCalendar().calendar, now = cal.now;
  // A provider like SchwabHoursProvider: it answers the US equities group only ("normal day" = null), for every date.
  const provider = { covers: g => g === 'us-equities', hoursFor: g => (g === 'us-equities' ? null : undefined) };
  const runtime = await temp();
  try {
    cal.now = () => H13 / 1000 + 600e3; cal.setLiveHours(provider); // "today" is the recording's day: the provider answers it
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + 3 * 3600e6 };
    assert.notEqual(calendarIdentity(range.fromUs / 1000, range.toUs / 1000).live, null, 'every group: the provider\'s answers count (main)');
    assert.deepEqual(calendarGroupsFor([A, B]), ['cme-equity']);
    assert.equal(replayCalendar({ opts: range }).live, null, 'the futures groups: no live answer');
    assert.notEqual(replayCalendar({ opts: { ...range, keys: ['US:QQQ'] } }).live, null, 'a stock replay still depends on them');
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const one = deskWithoutKeyframes(runtime), par = deskWithoutKeyframes(runtime);
    one.settings.replayWorkers = false; par.parallelMinLinesOverride = 0; par.replayWorkers = 2;
    try {
      const r = { ...range, toUs: endUs + MIN }, o1 = await one.openReplay(r), o2 = await par.openReplay(r), r1 = one.replays.get(o1.group), r2 = par.replays.get(o2.group);
      assert.equal(par.parallelSeekOn(r2, { kind: 'fresh' }), true);
      for (const t of [H13 + 40 * MIN, endUs - 5 * MIN]) {
        await one.controlReplay({ id: o1.id, action: 'seek', value: t }); await par.controlReplay({ id: o2.id, action: 'seek', value: t });
        assert.ok(r2.lastRebuild?.parallel?.workers === 2, 'seek to ' + t + ' ran in workers');
        sameState(digests(one, r1), digests(par, r2));
      }
    } finally { await shutdown(one, par); }
  } finally { cal.setLiveHours(null); cal.now = now; await rm(runtime, { recursive: true, force: true }); }
});

test('parallel seek: each decoded market replaces its old one at once (one full-day set held, not two); windows are not flushed mid-swap; same state as the desk thread', async () => {
  const { H13, A, B, MIN = 60e6, temp, deskWithoutKeyframes, shutdown, digests, sameState, recordSimulated } = await import('./helpers/replay-fixtures.mjs');
  const { rm } = await import('node:fs/promises'); const { join } = await import('node:path');
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const one = deskWithoutKeyframes(runtime), par = deskWithoutKeyframes(runtime);
    one.settings.replayWorkers = false; par.parallelMinLinesOverride = 0; par.replayWorkers = 2;
    try {
      const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
      const o1 = await one.openReplay(range), o2 = await par.openReplay(range), r1 = one.replays.get(o1.group), r2 = par.replays.get(o2.group);
      for (const d of [one, par]) await d.controlReplay({ id: (d === one ? o1 : o2).id, action: 'seek', value: H13 + 40 * MIN });
      // Seek on from a replay that holds its markets: record, at each new market's install, which old markets are still held.
      const old = r2.ids.map(id => par.markets.get(id)), seen = [], flushed = [];
      const wire = par.wireReplayMarket.bind(par);
      par.wireReplayMarket = (r, session, market, i, fresh) => {
        if (market.swapping && par.markets.get(r.ids[i]) !== market) { seen.push(old.map(m => [...par.markets.values()].includes(m))); par.flush(); } // (installReplay then wires each again)
        return wire(r, session, market, i, fresh);
      };
      const flush = Market.prototype.flush; Market.prototype.flush = function () { if (this.swapping) flushed.push(this.key); return flush.call(this); };
      try {
        await one.controlReplay({ id: o1.id, action: 'seek', value: endUs - 5 * MIN });
        await par.controlReplay({ id: o2.id, action: 'seek', value: endUs - 5 * MIN });
      } finally { Market.prototype.flush = flush; }
      assert.ok(r2.lastRebuild?.parallel?.workers === 2, 'ran in workers');
      // Expected: before market i is installed, the old markets 0 … i−1 are gone and i … n−1 are still held.
      assert.deepEqual(seen, [[true, true], [false, true]]);
      assert.deepEqual(flushed, [], 'no window flush of a market being replaced');
      assert.ok(r2.ids.every(id => par.markets.get(id).swapping === undefined), 'flags cleared');
      sameState(digests(one, r1), digests(par, r2));
    } finally { await shutdown(one, par); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a closed replay\'s markets are freed while its queued seek-index builds still run (main kept them until the builds ended)', async () => {
  const { H13, A, B, MIN = 60e6, temp, deskFor, shutdown, recordSimulated } = await import('./helpers/replay-fixtures.mjs');
  const { rm } = await import('node:fs/promises'); const { join } = await import('node:path');
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const d = deskFor(runtime); d.durableDelayMs = 0;
    let release, gating = false; const gate = new Promise(res => { release = res; }), building = [];
    const build = d.indexSegmentsFor.bind(d);
    d.indexSegmentsFor = async (r, cp) => { if (gating) { building.push(r); await gate; } return build(r, cp); }; // a long build (a full MBO hour takes seconds)
    let freed = 0; const reg = new FinalizationRegistry(() => { freed++; });
    await (async () => {
      const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN });
      await d.controlReplay({ id: o.id, action: 'seek', value: endUs - 5 * MIN });
      for (const id of o.ids) reg.register(d.markets.get(id), id);
      await d.controlReplay({ id: o.id, action: 'pause' });
      const r = d.replays.get(o.group); while (r.keyframeBusy) await r.keyframeWrite; await r.durableWrite; await d.segmentIndexing;
      gating = true; d.scheduleSegmentIndex(r, { position: d.currentPosition(r.session), identity: r.session.trace.snapshot() }); // as a pause's write-behind queues it
      await d.controlReplay({ id: o.id, action: 'close' });
    })();
    for (let i = 0; i < 20 && freed < 2; i++) { globalThis.gc?.(); await new Promise(res => setTimeout(res, 50)); }
    assert.ok(building.length > 0, 'a seek-index build was queued');
    assert.ok(building.every(r => !r.markets && !r.session), 'the queued build holds only the range');
    if (globalThis.gc) assert.equal(freed, 2, 'both markets freed while the build waits');
    release(); await d.segmentIndexing; await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('platform harness: the expected tape of a day with BB lines kept as times equals the reading that kept every record (also across a receive-time step back)', async () => {
  const { Expected } = await import('../scripts/acceptance/checks/platform.mjs');
  const { forEachRecord, tapeFrom } = await import('../scripts/acceptance/lib/recording.mjs');
  const { recordLines, temp } = await import('./helpers/replay-fixtures.mjs');
  const { rm } = await import('node:fs/promises'); const { join } = await import('node:path');
  const day = '2026-10-23', d0 = Date.parse(day + 'T00:00:00Z') * 1000, key = 'CME:MNQZ6';
  for (const stepBack of [false, true]) {
    const runtime = await temp(), store = join(runtime, 'live-store');
    try {
      const lines = []; let t = d0 + 1e6;
      for (let i = 0; i < 3000; i++) {
        t += 1000 + (i % 7) * 300;
        if (i % 5 === 0) lines.push([t, ['T', key, 'U', t - 200, 29000 + (i % 9) * 0.25, 1 + (i % 3), i % 2 ? 'B' : 'S', '', '', '', t - 100, 0, 0, 0]]);
        else lines.push([t, ['BB', key, i % 2 ? 'B' : 'A', 29000, 3, 1, 0, t - 50, 'U']]);
        if (stepBack && i === 1500) lines.push([t - 5000, ['BB', key, 'B', 29000, 2, 1, 0, t - 5000, 'U']]);
      }
      await recordLines(store, lines, 'rithmic');
      // The earlier reading: every record kept ([receiveUs, TYPE] for BB), then tapeFrom.
      const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'], all = [];
      await forEachRecord(store, { source: 'rithmic', key, fromUs: d0, toUs: t + 1e6, types: TYPES }, r => { all.push(['T', 'TC', 'HTO', 'HTE', 'HTF'].includes(r[1]) ? r : [r[0], r[1]]); });
      const exp = new Expected(store, 'rithmic', day);
      for (const at of [d0, d0 + 1e6 + 5000, lines[777][0], lines[1500][0] - 1, lines[1501][0], lines[2999][0], t + 1e6]) {
        const want = tapeFrom(all.filter(r => r[0] <= t + 1e6), at, { source: 'rithmic' }), got = await exp.tape(key, t + 1e6).then(() => exp.tape(key, at));
        assert.deepEqual(got, want, (stepBack ? 'step back, ' : '') + 'at ' + at);
      }
      assert.equal(Boolean((await exp.records(key, t + 1e6)).bb), !stepBack, 'BB times kept apart only without a step back');
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});

test('kept checkpoints use only the heap below half the budget that the rest of the hub leaves; the replay state is the same', async () => {
  const { H13, A, B, MIN = 60e6, temp, deskWithoutKeyframes, shutdown, digests, sameState, recordSimulated } = await import('./helpers/replay-fixtures.mjs');
  const { HEAP_BUDGET_BYTES, CHECKPOINT_ROOM } = await import('../server/desk/replay-budgets.mjs');
  const { rm } = await import('node:fs/promises'); const { join } = await import('node:path');
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN };
    const calm = deskWithoutKeyframes(runtime), full = deskWithoutKeyframes(runtime);
    calm.parallelMinLinesOverride = full.parallelMinLinesOverride = Infinity; // desk thread: checkpoints are taken
    let rf = null;
    // "Everything else" holds the room minus 1 MB: one checkpoint of these small markets still fits beside it, two do not.
    full.memorySource = () => ({ heapUsed: CHECKPOINT_ROOM * HEAP_BUDGET_BYTES - 2 ** 20 + (rf?.checkpointBytes || 0), rss: 0 });
    const oc = await calm.openReplay(range), of = await full.openReplay(range), rc = calm.replays.get(oc.group); rf = full.replays.get(of.group);
    await calm.controlReplay({ id: oc.id, action: 'seek', value: endUs - 5 * MIN }); await full.controlReplay({ id: of.id, action: 'seek', value: endUs - 5 * MIN });
    assert.ok(rc.checkpoints.length >= 3 && rc.checkpointBytes > 2 * 2 ** 20, 'calm keeps ' + rc.checkpoints.length + ' (' + rc.checkpointBytes + ' bytes)');
    assert.ok(rf.checkpointBytes <= 2 ** 20 && rf.checkpoints.length < rc.checkpoints.length && rf.memoryThinned > 0, 'kept ' + rf.checkpoints.length + ' (' + rf.checkpointBytes + ' bytes)');
    sameState(digests(full, rf), digests(calm, rc));
    await calm.controlReplay({ id: oc.id, action: 'seek', value: H13 + 20 * MIN }); await full.controlReplay({ id: of.id, action: 'seek', value: H13 + 20 * MIN });
    sameState(digests(full, rf), digests(calm, rc));
    await shutdown(calm, full);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
