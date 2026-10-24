// Book warm-up chain through the day keyframes (fix/book-warmup-chain; server/desk/book-warmup.mjs, docs/LIVE_PROTOCOL.md#book-warmup-chain).
//
// Kevin's desk runs for days without a restart; its recording holds book images only at a (re)subscription or a feed-gap
// rebuild, so the 24 h image window of v17 leaves most days' replays with a "rebuilding" order book. The fixture: the
// simulator subscribed once, on 2026-10-06 at 23:00:05 (the recording's only images), then recorded without a break to the
// end of 2026-10-09. Expected books come from a replay whose range starts before that subscription and runs through (no
// warm-up, no keyframes: the image is in its range); expected outputs other than books from the same replay without the chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile, rm, rename } from 'node:fs/promises';
import { temp, deskFor, deskWithoutKeyframes, digests, sameState, shutdown, client, A, B } from './helpers/replay-fixtures.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { Recorder, hourSegments } from '../server/desk/recorder.mjs';
import { DayKeyframes, dayRange, dayContext } from '../server/desk/day-keyframes.mjs';
import { readDayManifest, keyframeDir, keyframeTimes, contextHash } from '../server/desk/keyframes.mjs';
import { findBookImages, findChainAnchor } from '../server/desk/book-warmup.mjs';
import { booksAt } from '../scripts/acceptance/lib/flow-expect.mjs';

const MIN = 60e6, HOUR = 3600e6, DAY_US = 86400e6;
const D = ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'], D5 = '2026-10-10';
const at = (day, h, m = 0) => Date.parse(day + 'T00:00:00Z') * 1000 + h * HOUR + m * MIN;
const store = runtime => join(runtime, 'live-store');

/** ES and NQ subscribed at 2026-10-06 23:00:05 (QI, D op I …, DE: the only images), then recorded every 10 s to `endUs`. */
async function recordDays(root, endUs = at(D5, 0), { resubAt = null } = {}) {
  const startUs = at(D[0], 23);
  let now = startUs + 5e6;
  const sim = new Simulator({ seed: 11, rate: 0.05, historyHours: 0.1, clock: () => now });
  const rec = new Recorder(root);
  sim.onLine(l => rec.write('sim', l, now));
  for (const [i, k] of [A, B].entries()) { sim.send({ op: 'sub', id: 10 + i, ex: 'CME', sym: k.split(':')[1] }); sim.send({ op: 'trades', id: 20 + i, ex: 'CME', sym: k.split(':')[1], start: 0 }); }
  for (let t = startUs + 6e6; t < endUs; t += 10e6) {
    if (resubAt != null && t - 10e6 < resubAt && t >= resubAt) { now = resubAt; for (const [i, k] of [A, B].entries()) sim.send({ op: 'sub', id: 30 + i, ex: 'CME', sym: k.split(':')[1] }); } // a desk restart: the images again
    now = t; sim.pump(t);
  }
  await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
}
/** Everything that is book state: both books, their bookkeeping, BBO (as tests/desk-replay-book-warmup.test.mjs). */
function bookView(m) {
  const sorted = x => [...x].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const b = m.mbo;
  return JSON.stringify({ mbo: b.state, orders: sorted(b.orders), bid: sorted(b.bidSize), ask: sorted(b.askSize), bidN: sorted(b.bidCount), askN: sorted(b.askCount), n: [b.adds, b.changes, b.deletes, b.unknownSize],
    clock: b.clock, imageIds: [...b.imageIds].sort(), deleted: sorted(b.deletedAt),
    mbp: m.book.state, bids: sorted(m.book.bids), asks: sorted(m.book.asks), bidOrders: sorted(m.book.bidOrders), askOrders: sorted(m.book.askOrders), wait: m.bookWait ?? null,
    bbo: { bid: m.bbo.bid, bidSize: m.bbo.bidSize, ask: m.bbo.ask, askSize: m.bbo.askSize, time: m.bbo.time } });
}
const books = (d, r) => r.ids.map(id => bookView(d.markets.get(id)));
const deskThread = runtime => { const d = deskFor(runtime); d.settings.replayWorkers = false; return d; };
const ctxOf = (d, day, key = A) => dayContext({ source: 'sim', key, ...dayRange(day), settings: d.settings, signals: d.replaySignalOptions() });
/** The day-keyframe job of desk d with "now" at `nowMs` (window: the newest `days` complete days). */
async function buildSets(d, nowMs, opts = {}) { d.dayKeyframes = new DayKeyframes(d, { startDelayMs: 0, quietMs: 0, now: () => nowMs, ...opts }); await d.dayKeyframes.idle(); return d.dayKeyframes; }
/** The through-run: a replay from before the subscription (its image in range), sought to `t`. */
async function throughRun(runtime, toUs) {
  const ref = deskWithoutKeyframes(runtime); ref.settings.replayWorkers = false;
  const p = await ref.openReplay({ source: 'sim', keys: [A, B], fromUs: at(D[0], 22), toUs }), q = ref.replays.get(p.group);
  return { ref, p, q, at: async t => { await ref.controlReplay({ id: p.id, action: 'seek', value: t }); return books(ref, q); } };
}

test('a day three days after the only image: its replay\'s books are carried over the day keyframes, ready, and equal to a replay run through from the image', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordDays(root);
  // The image window of the 9th (and of the 8th) holds no image: v17 alone left both books cold.
  assert.equal((await findBookImages(root, 'sim', A, at(D[3], 0))).mbo, null);
  assert.equal((await findBookImages(root, 'sim', A, at(D[2], 0))).mbo, null);
  // The job (now = 10-09 06:00: the 6th–8th complete) builds oldest first: the 6th cold (nothing before it), the 7th from the
  // image (23:00 on the 6th), the 8th carried over from the 7th's last day keyframe.
  const d = deskThread(runtime);
  const job = await buildSets(d, at(D[3], 6) / 1000);
  assert.deepEqual(await job.windowDays(), [D[0], D[1], D[2]], 'oldest first');
  const m = await Promise.all(D.slice(0, 3).map(day => readDayManifest(root, ctxOf(d, day))));
  assert.deepEqual(m.map(x => [x.books.mbo, x.books.mbp]), [[null, null], ['image', 'image'], ['chain', 'chain']]);
  assert.deepEqual(m[2].books.anchor, { day: D[1], ctx: contextHash(m[1].context), atUs: m[1].times.at(-1) });
  assert.equal(m[1].times.at(-1), at(D[1], 23, 30));
  // A replay of the 9th (not complete: no set of its own) — the books at its range start come from the 8th's 23:30 keyframe.
  const fromUs = at(D[3], 0), toUs = at(D[3], 6);
  const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), r = d.replays.get(o.group);
  for (const k of [A, B]) {
    const w = r.warmup.keys[k];
    assert.deepEqual([w.mbo.from, w.mbp.from, w.chain.day, w.chain.atUs, w.note], ['chain', 'chain', D[2], at(D[2], 23, 30), null]);
    assert.ok(w.chain.lines > 0, 'the book lines of 23:30–24:00 applied');
  }
  assert.deepEqual(r.ids.map(id => d.markets.get(id).mbo.state), ['ready', 'ready']);
  assert.deepEqual(o.books[A], { mbo: 'chain', mbp: 'chain', anchor: { day: D[2], ctx: contextHash(ctxOf(d, D[2])), atUs: at(D[2], 23, 30) }, note: null });
  // Equal to the through-run at the range start and at later times; nothing before the range start is an output.
  const ref = await throughRun(runtime, toUs);
  assert.deepEqual(books(d, r), await ref.at(fromUs), 'books at the range start');
  // The acceptance harness's own warm-up (imports nothing from server/): streamed from the 6th's image, 2 days 1 hour back.
  for (const [i, k] of [A, B].entries()) {
    const m = d.markets.get(r.ids[i]), { books: bk } = await booksAt(root, { source: 'sim', key: k, fromUs, untilUs: fromUs, tickSize: m.inst.tickSize });
    assert.equal(bk.mboState, 'ready'); assert.ok(bk.warmup.mbo >= at(D[0], 23) && bk.warmup.mbo < at(D[0], 23, 1), 'from the only image');
    assert.deepEqual([...bk.bids].sort((a, b) => a[0] - b[0]), [...m.book.bids].sort((a, b) => a[0] - b[0]));
    assert.deepEqual([...bk.asks].sort((a, b) => a[0] - b[0]), [...m.book.asks].sort((a, b) => a[0] - b[0]));
    assert.equal(bk.orders.size, m.mbo.orders.size);
    for (const side of [0, 1]) for (const [t, l] of bk.mboLevels(side)) assert.equal((side ? m.mbo.askSize : m.mbo.bidSize).get(t), l.size);
  }
  for (const id of r.ids) { const x = d.markets.get(id); assert.equal(x.tape.length, 0); assert.deepEqual([x.counters.dbo, x.counters.quotes, x.bookEvents], [0, 0, 0]); assert.equal(x.signals.list.length, 0); }
  const want = [];
  for (const t of [at(D[3], 0, 40), at(D[3], 2, 15), at(D[3], 5, 59)]) {
    await d.controlReplay({ id: o.id, action: 'seek', value: t });
    assert.deepEqual(books(d, r), await ref.at(t), 'books at ' + new Date(t / 1000).toISOString());
    want.push(digests(d, r));
  }
  // Prints, tape and their fields do not depend on the chain (a replay of the range with the books cold).
  const cold = deskWithoutKeyframes(runtime); cold.settings.replayWorkers = false;
  const oc = await cold.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), rc = cold.replays.get(oc.group);
  await cold.controlReplay({ id: oc.id, action: 'seek', value: at(D[3], 5, 59) });
  const prints = (desk, rr) => rr.ids.map(id => { const x = desk.markets.get(id); return [x.tape.length, x.tape.time[0], x.metaDigest()]; });
  assert.deepEqual(prints(d, r), prints(cold, rc));
  assert.equal(cold.markets.get(rc.ids[0]).mbo.state, 'rebuilding', 'without the chain: rebuilding (the defect)');
  // Worker threads from the range start (each warms its own market up, chain included): the same states.
  const w = deskFor(runtime); w.replayWorkers = 2; w.parallelMinLinesOverride = 0;
  const ow = await w.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), rw = w.replays.get(ow.group);
  await w.controlReplay({ id: ow.id, action: 'seek', value: at(D[3], 5, 59) });
  assert.ok(rw.lastRebuild?.parallel, 'ran in worker threads'); sameState(digests(w, rw), want[2]);
  assert.equal(rw.warmup.keys[A].mbo.from, 'chain');
  // The 8th's own day keyframe serves a cold seek of the 8th with the state the desk thread's chained replay reaches.
  const e = deskWithoutKeyframes(runtime); e.settings.replayWorkers = false; e.settings.replayKeyframes = true;
  const oe = await e.openReplay({ source: 'sim', keys: [A, B], ...dayRange(D[2]) }), re = e.replays.get(oe.group);
  e.settings.replayKeyframes = false; // the expected state: replayed from the range start (the chain was taken at the open)
  await e.controlReplay({ id: oe.id, action: 'seek', value: at(D[2], 14) }); const want8 = digests(e, re);
  assert.equal(re.warmup.keys[A].mbo.from, 'chain'); assert.equal(re.warmup.keys[A].chain.day, D[1]);
  const k = deskThread(runtime);
  const ok = await k.openReplay({ source: 'sim', keys: [A, B], ...dayRange(D[2]) }), rk = k.replays.get(ok.group);
  await k.controlReplay({ id: ok.id, action: 'seek', value: at(D[2], 14) });
  assert.equal(rk.lastSeek.kind, 'day-keyframe'); sameState(digests(k, rk), want8);
  for (const [desk, id] of [[d, o.id], [ref.ref, ref.p.id], [cold, oc.id], [w, ow.id], [e, oe.id], [k, ok.id]]) await desk.controlReplay({ id, action: 'close' });
  await shutdown(d, ref.ref, cold, w, e, k);
});

test('a broken chain (a day set missing, another seed, other settings) leaves the books as before and the replay says why; a set built later refuses state built on the cold books', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordDays(root, at(D[3], 3));
  const d = deskThread(runtime);
  await buildSets(d, at(D[3], 3) / 1000);
  const fromUs = at(D[3], 0), toUs = at(D[3], 3);
  const open = async desk => { const o = await desk.openReplay({ source: 'sim', keys: [A], fromUs, toUs }); return { o, r: desk.replays.get(o.group) }; };
  // The 8th's set is not there: rebuilding, with the reason in the warm-up, the open reply and replay-info (the Replay panel's notes).
  const dir8 = keyframeDir(root, ctxOf(d, D[2])), saved = join(runtime, 'saved-8');
  await rm(saved, { recursive: true, force: true });
  await rename(dir8, saved);
  const x = deskFor(runtime); x.settings.replayWorkers = false;
  x.memorySource = () => ({ heapUsed: 0, rss: 0, heapTotal: 0, external: 0, arrayBuffers: 0 }); // kept checkpoints not thinned by this process's heap (the earlier tests')
  const a = await open(x);
  const note = a.r.warmup.keys[A].note;
  assert.equal(a.r.warmup.keys[A].mbo, null);
  assert.match(note, /^order and price books: no day keyframe to carry them over \(2026-10-08: no day keyframes for this engine and settings\) and no image in the 24 h before the range start — the order book rebuilds until its next image/);
  assert.equal(a.o.books[A].note, note);
  const info = await client(x).call('replay-info', { group: a.r.group }); assert.equal(info.books[A].note, note);
  await x.controlReplay({ id: a.o.id, action: 'seek', value: at(D[3], 1) });
  assert.equal(x.markets.get(a.r.ids[0]).mbo.state, 'rebuilding', 'today\'s behaviour');
  const coldBooks = books(x, a.r);
  // Its keyframes and checkpoints carry what the warm-up looked at: once the 8th's set is back, they are refused (the replay is
  // rebuilt by replay, now with the chain), never served with the cold books.
  await x.controlReplay({ id: a.o.id, action: 'pause' }); while (a.r.keyframeBusy) await a.r.keyframeWrite;
  const why = async () => JSON.stringify({ checkpoints: a.r.checkpoints.map(c => c.position.atUs), persisted: a.r.checkpoints.map(c => c.persisted), error: a.r.keyframeError ?? null, times: await keyframeTimes(root, x.keyframeContextFor(a.r, A)), verify: a.r.checkpoints.length ? await x.verifyIdentity('sim', a.r.checkpoints.at(-1).identity) : null });
  assert.ok(await x.findKeyframe(a.r, at(D[3], 1), { load: false }), 'written, and served while nothing changed: ' + await why());
  await rename(saved, dir8);
  assert.equal(await x.findKeyframe(a.r, at(D[3], 1), { load: false }), null, 'refused: a day set appeared where the warm-up found none');
  assert.ok(a.r.checkpoints.length > 0);
  assert.match(await x.verifyIdentity('sim', a.r.checkpoints.at(-1).identity), /book warm-up chain/);
  await x.controlReplay({ id: a.o.id, action: 'seek', value: at(D[3], 0, 30) }); // back: the kept checkpoint is refused, rebuilt from the range start
  await x.controlReplay({ id: a.o.id, action: 'seek', value: at(D[3], 1) });
  assert.equal(x.markets.get(a.r.ids[0]).mbo.state, 'ready', 'rebuilt with the chain');
  assert.notDeepEqual(books(x, a.r), coldBooks);
  const ref = await throughRun(runtime, toUs); assert.deepEqual(books(x, a.r)[0], (await ref.at(at(D[3], 1)))[0]);
  // A keyframe of the 8th from a session seed its manifest does not prove: not used.
  const man = JSON.parse(await readFile(join(dir8, 'day.json'), 'utf8'));
  await writeFile(join(dir8, 'day.json'), JSON.stringify({ ...man, seedUs: man.seedUs + 1, seeds: {} }));
  const bd = deskThread(runtime), b = await open(bd);
  assert.equal(b.r.warmup.keys[A].mbo, null); assert.match(b.r.warmup.keys[A].note, /2026-10-08 23:30Z: not from a proven session seed/);
  await writeFile(join(dir8, 'day.json'), JSON.stringify(man));
  // Other settings (another heat window: other day-set contexts): no set for them.
  const c = deskThread(runtime); c.settings.heatHalfWindow = 300;
  const cc = await open(c); assert.match(cc.r.warmup.keys[A].note, /2026-10-08: no day keyframes for this engine and settings/);
  // The chain needs persisted keyframes: with them off, the books start as before.
  const off = deskWithoutKeyframes(runtime); off.settings.replayWorkers = false;
  const oo = await open(off); assert.match(oo.r.warmup.keys[A].note, /\(day keyframes are off\)/);
  for (const [desk, rr] of [[x, a], [bd, b], [c, cc], [off, oo]]) await desk.controlReplay({ id: rr.o.id, action: 'close' });
  await ref.ref.controlReplay({ id: ref.p.id, action: 'close' });
  await shutdown(x, bd, c, off, ref.ref);
});

test('a day keyframe whose recording changed is never carried over (also a change on a day further back in the chain)', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordDays(root, at(D[3], 2));
  const d = deskThread(runtime);
  await buildSets(d, at(D[3], 2) / 1000);
  const fromUs = at(D[3], 0), toUs = at(D[3], 2);
  const warm = async () => { const desk = deskThread(runtime); const o = await desk.openReplay({ source: 'sim', keys: [A], fromUs, toUs }), r = desk.replays.get(o.group); const w = r.warmup.keys[A]; await desk.controlReplay({ id: o.id, action: 'close' }); await shutdown(desk); return w; };
  assert.equal((await warm()).mbo.from, 'chain');
  const flip = async (day, hour) => { const [seg] = await hourSegments(root, day, 'sim', A, hour), buf = await readFile(seg.file); buf[60] ^= 0xff; await writeFile(seg.file, buf); return async () => { buf[60] ^= 0xff; await writeFile(seg.file, buf); }; };
  // A segment of the 8th (read by its set's run): the 8th's 23:30 keyframe is refused.
  let undo = await flip(D[2], 12);
  let w = await warm();
  assert.equal(w.mbo, null); assert.match(w.note, /2026-10-08 23:30Z: recording changed since the checkpoint/);
  await undo();
  assert.equal((await warm()).mbo.from, 'chain', 'the same bytes again: used');
  // A segment of the 7th: read by the 7th's set, whose last keyframe the 8th's set was carried over from — its identity
  // includes those reads, so the 8th's keyframe is refused too.
  undo = await flip(D[1], 9);
  w = await warm();
  assert.equal(w.mbo, null); assert.match(w.note, /recording changed since the checkpoint/);
  await undo();
  // The anchor's identity: the 8th's reads, the 7th's (inherited through its chain) and the image's segment on the 6th.
  const a = await findChainAnchor(root, 'sim', A, fromUs, { settings: d.settings, signals: d.replaySignalOptions(), need: { mbo: true, mbp: true } });
  const days = new Set(a.header.identity.segments.map(s => new Date(s.hourUs / 1000).toISOString().slice(0, 10)));
  assert.deepEqual([...days].sort(), [D[0], D[1], D[2]]);
  await shutdown(d);
});

test('the job builds the day before the window first when a day needs its set (oldest first; that day keeps its last keyframe), within its bound', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordDays(root); // to the end of the 9th
  // Window of 2 days, now 10-10 01:00: the 8th and 9th. The 8th's books need the 7th's set (no image since 10-07 00:00): the
  // 7th is built first (from its image), then the 8th and 9th carried over.
  const d = deskThread(runtime);
  const job = await buildSets(d, at(D5, 1) / 1000, { days: 2 });
  assert.deepEqual(await job.windowDays(), [D[2], D[3]]);
  const m = async day => readDayManifest(root, ctxOf(d, day));
  const [m7, m8, m9] = [await m(D[1]), await m(D[2]), await m(D[3])];
  assert.equal(await m(D[0]), null, 'not needed: the 7th found its image');
  assert.equal(m7.books.mbo, 'image'); assert.equal(m7.trimmed, true, 'before the window: its last keyframe only');
  assert.deepEqual(m7.times, [at(D[1], 23, 30)]); assert.deepEqual((await keyframeTimes(root, ctxOf(d, D[1]))), [at(D[1], 23, 30)]);
  assert.deepEqual([m8.books.mbo, m8.books.anchor.day, m8.complete], ['chain', D[1], true]);
  assert.deepEqual([m9.books.mbo, m9.books.anchor.day, m9.complete], ['chain', D[2], true]);
  assert.deepEqual(job.status().waiting, []);
  // Without the walk back (bound 0): the 8th's set starts cold and says why; the 9th then has no warm set to carry over.
  const r2 = await temp(); await recordDays(store(r2));
  const e = deskThread(r2);
  const j2 = await buildSets(e, at(D5, 1) / 1000, { days: 2, chainBackDays: 0 });
  const n8 = await readDayManifest(store(r2), ctxOf(e, D[2])), n9 = await readDayManifest(store(r2), ctxOf(e, D[3]));
  assert.equal(n8.books.mbo, null); assert.match(n8.books.note, /2026-10-07: no day keyframes/);
  assert.equal(n9.books.mbo, null); assert.match(n9.books.note, /2026-10-08: its day keyframes began without warmed books/);
  assert.deepEqual(j2.status().withoutChain.map(id => id.split('|')[0]), [D[2], D[2]], 'the 8th (both instruments): its day before is beyond the bound');
  // A set started cold for want of a day set is built again once that set exists (its warm-up's look no longer holds).
  await buildSets(e, at(D5, 1) / 1000, { days: 3 }); // the 7th joins the window: built from its image; the 8th, then the 9th, rebuilt with the chain
  const p8 = await readDayManifest(store(r2), ctxOf(e, D[2])), p9 = await readDayManifest(store(r2), ctxOf(e, D[3]));
  assert.deepEqual([p8.books.mbo, p9.books.mbo], ['chain', 'chain']);
  await shutdown(d, e);
});

test('the chain is taken whenever a day keyframe serves, also with an image in the window: orders resting across a resubscription keep their first-seen time and largest size, as in a replay run through', async () => {
  const runtime = await temp(), root = store(runtime);
  await recordDays(root, at(D[2], 0, 20), { resubAt: at(D[1], 12, 0) + 5e6 }); // a second subscription (desk restart) on the 7th at 12:00:05
  const d = deskThread(runtime);
  await buildSets(d, at(D[2], 1) / 1000); // the 6th (cold) and the 7th (from the 6th's image, run through the 12:00 resubscription)
  const fromUs = at(D[1], 14, 10) + 500e3, toUs = at(D[1], 16);
  assert.equal((await findBookImages(root, 'sim', A, fromUs)).mbo.us > at(D[1], 12), true, 'the 12:00 image is in the window');
  const o = await d.openReplay({ source: 'sim', keys: [A], fromUs, toUs }), r = d.replays.get(o.group);
  assert.deepEqual([r.warmup.keys[A].mbo.from, r.warmup.keys[A].chain.day, r.warmup.keys[A].chain.atUs], ['chain', D[1], at(D[1], 14)], 'the 7th\'s own 14:00 keyframe, not the 12:00 image');
  // Equal to the replay run through from the 6th's image (through the resubscription), at the range start and later.
  const ref = deskWithoutKeyframes(runtime); ref.settings.replayWorkers = false;
  const p = await ref.openReplay({ source: 'sim', keys: [A], fromUs: at(D[0], 22), toUs }), q = ref.replays.get(p.group);
  await ref.controlReplay({ id: p.id, action: 'seek', value: fromUs });
  assert.deepEqual(books(d, r), books(ref, q));
  for (const t of [at(D[1], 14, 40), at(D[1], 15, 55)]) { for (const [desk, id] of [[d, o.id], [ref, p.id]]) await desk.controlReplay({ id, action: 'seek', value: t }); assert.deepEqual(books(d, r), books(ref, q)); }
  // The image scan (no day keyframes) restarts the orders at the 12:00 image: the same orders and levels, other first-seen times.
  const img = deskWithoutKeyframes(runtime); img.settings.replayWorkers = false;
  const oi = await img.openReplay({ source: 'sim', keys: [A], fromUs, toUs }), ri = img.replays.get(oi.group);
  await d.controlReplay({ id: o.id, action: 'seek', value: fromUs });
  assert.equal(ri.warmup.keys[A].mbo.from, 'image');
  const x = d.markets.get(r.ids[0]).mbo, y = img.markets.get(ri.ids[0]).mbo;
  assert.deepEqual([...x.bidSize].sort(), [...y.bidSize].sort()); assert.deepEqual([...x.orders.keys()].sort(), [...y.orders.keys()].sort());
  const older = [...x.orders].filter(([id, a]) => a.born < y.orders.get(id).born);
  assert.ok(older.length > 0 && older.every(([, a]) => a.born < at(D[1], 12)), 'orders resting since before the resubscription keep their first-seen time');
  for (const [desk, id] of [[d, o.id], [ref, p.id], [img, oi.id]]) await desk.controlReplay({ id, action: 'close' });
  await shutdown(d, ref, img);
});
