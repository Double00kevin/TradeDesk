// A book that arrives as periodic whole images (Schwab's NYSE and Nasdaq books: one 'QI' a second, never a 'Q' level update)
// is not stale while images keep arriving, and does not restart the book trackers at every image (Kevin, 2026-11-16).
// Before: the hub counted book activity only for 'Q' / 'D' lines and marked every applied image as a rebuild, so on a Schwab
// book every heat column had speed e = 0 ("stale book (no updates ≥ 5 s)" for ever) and the TD Regime restarted every second.
// A book that sends an image and then level updates (Rithmic) must behave exactly as before: its expected columns below are
// worked out by hand from the old rule (a 'Q' is one event, an image is none and marks the next column). Synthetic fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Market, IMAGE_BOOK_SOURCES } from '../server/desk/market.mjs';
import { RegimeTracker, heatGaps } from '../src/core/regime.mjs';
import { FlowTracker } from '../src/core/heat-flow.mjs';

const T = Date.parse('2026-10-07T14:00:00Z'); // a whole minute; ms
const market = (key, source) => { const m = new Market(key); m.source = source; return m; };
const es = (bid, ask) => ['QI', 'CME:ESZ6', 0, 0, [[5000, bid, 3]], [[5000.25, ask, 4]]];
const spy = (bids, asks, ms) => ['QI', 'US:SPY', 0, ms * 1000, bids.map(([p, s]) => [p, s, 1, 0, []]), asks.map(([p, s]) => [p, s, 1, 0, []]), {}];
const fineE = m => m.fine.columns.map(c => c.e), fineI = m => m.fine.columns.map(c => c.i ?? 0);

test('the list of snapshot-book sources: Schwab only', () => {
  assert.deepEqual([...IMAGE_BOOK_SOURCES], ['schwab']);
  assert.equal(market('US:SPY', 'schwab').imageBook(), true);
  for (const s of ['rithmic', 'sim', undefined]) assert.equal(market('CME:ESZ6', s).imageBook(), false);
});

test('Rithmic (image, then level updates): the same heat columns as before — a level update is one event, an image is none and marks the next column', () => {
  const run = source => {
    const m = market('CME:ESZ6', source);
    m.apply(es(10, 12)); m.sampleHeat(T); // the first image
    m.apply(['Q', 'CME:ESZ6', 'B', 5000, 11, 3]); m.apply(['Q', 'CME:ESZ6', 'A', 5000.25, 13, 4]); m.apply(['Q', 'CME:ESZ6', 'A', 5000.5, 7, 1]); m.sampleHeat(T + 250);
    m.apply(es(20, 22)); m.sampleHeat(T + 500); // a rebuild image (the source sends one after a resubscription)
    m.apply(['Q', 'CME:ESZ6', 'B', 5000, 21, 3]); m.sampleHeat(T + 750);
    m.sampleHeat(T + 1000); // nothing arrived
    m.apply(['GAP', 'CME:ESZ6']); m.apply(['Q', 'CME:ESZ6', 'B', 5000, 99, 3]); assert.equal(m.sampleHeat(T + 1250), null); // waiting for the image: no column, the update dropped
    m.apply(es(30, 32)); m.sampleHeat(T + 1500); m.sampleHeat(T + 2000);
    return m;
  };
  const m = run('rithmic');
  // By hand from the old rule. Events between columns: 0 (first column: no interval), 3 Q, 0 (image), 1 Q, 0, then the dropped Q
  // (counted, as before) over the 500 ms to the next column, 0. Speed = events × 1000 ÷ interval ms.
  assert.deepEqual(fineE(m), [0, 12, 0, 4, 0, 2, 0]);
  assert.deepEqual(fineI(m), [1, 0, 1, 0, 0, 1, 0]); // every image marks its column
  assert.deepEqual(m.coarse.columns.map(c => [c.t - T, c.i ?? 0]), [[0, 1], [2000, 1]]); // the rebuilds since the first coarse column, on the next one
  assert.equal(m.bookEvents, 5); assert.equal(m.counters.droppedBeforeImage, 1);
  // The simulator and a market with no source named take the same path.
  for (const s of ['sim', undefined]) { const o = run(s); assert.deepEqual([fineE(o), fineI(o), o.bookEvents], [fineE(m), fineI(m), 5]); }
});

test('a snapshot book (Schwab): each image is book activity, only the first is a restart; e is not 0 while images arrive', () => {
  const m = market('US:SPY', 'schwab'), B = [[762.60, 500], [762.59, 300]], A = [[762.62, 400], [762.63, 200]];
  m.apply(spy(B, A, T)); // the first image after the (re)start
  for (let t = T; t <= T + 2000; t += 250) {
    if (t === T + 1000) m.apply(spy(B, A, t)); // the same book again: still an update (the book is alive)
    if (t === T + 2000) m.apply(spy([[762.60, 550], [762.59, 300]], [[762.62, 400], [762.63, 200], [762.64, 100]], t)); // one size changed, one level added
    m.sampleHeat(t);
  }
  // Columns every 250 ms: the first carries the restart; an unchanged image is 1 event (4 a second over 250 ms), two changed levels are 2 (8 a second).
  assert.deepEqual(fineE(m), [0, 0, 0, 0, 4, 0, 0, 0, 8]);
  assert.deepEqual(fineI(m), [1, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(m.bookEvents, 4); // 1 (first image) + 1 + 2
  assert.equal(m.book.images, 3); assert.equal(m.book.state, 'ready');
});

/** A Schwab-like run: an image every second from 0 to `untilS` (sizes changing a little), heat sampled every 250 ms to `endS`; extra lines by second. */
function snapshots(m, { untilS, endS = untilS, extra = {}, prints = false }) {
  for (let ms = 0; ms <= endS * 1000; ms += 250) {
    const s = ms / 1000;
    if (Number.isInteger(s)) {
      if (prints && s % 5 === 0) m.apply(['LP', m.key, s % 10 ? 762.62 : 762.61, (T + ms) * 1000]);
      for (const line of extra[s] || []) m.apply(line);
      if (s <= untilS) m.apply(m.key === 'US:SPY' ? spy([[762.60, 500 + (s % 3) * 10], [762.59, 300]], [[762.62, 400], [762.63, 200]], T + ms) : es(500 + (s % 3) * 10, 400));
    }
    m.sampleHeat(T + ms);
  }
  return m;
}

test('a snapshot book is not stale while images arrive, and is stale when they stop for 5 s; a book that sends an image and no updates still reads stale under the unchanged rule', () => {
  const live = snapshots(market('US:SPY', 'schwab'), { untilS: 30 });
  assert.deepEqual(heatGaps(live.fine.columns), []); assert.deepEqual(heatGaps(live.coarse.columns), []);
  assert.ok(live.coarse.columns.slice(1).every(c => c.e > 0), 'every 2 s column saw book activity');
  assert.deepEqual(live.fine.columns.filter(c => c.i).map(c => c.t - T), [0]); // only the first image is a restart
  // Liquidity flow reads the same columns: no gap after the first.
  const flow = new FlowTracker({}); flow.addColumns(live.coarse.columns, live.coarse.base); assert.deepEqual(flow.steps.filter(x => x.gap), []);
  // The images stop at 10 s and the hub keeps sampling: stale from the last column with activity, as on any book.
  const stopped = snapshots(market('US:SPY', 'schwab'), { untilS: 10, endS: 20 });
  assert.deepEqual(heatGaps(stopped.fine.columns), [{ from: T + 10000, to: T + 20000, kind: 'stale' }]);
  // The same lines under the unchanged rule (a source that is not a snapshot book): no update ever counts, stale all along,
  // and every image restarts the trackers. This is what the Schwab books showed before.
  const old = snapshots(market('CME:ESZ6', 'rithmic'), { untilS: 30 });
  assert.deepEqual(heatGaps(old.fine.columns).map(g => g.kind), ['stale']); assert.equal(heatGaps(old.fine.columns)[0].from, T);
  assert.equal(old.fine.columns.filter(c => c.i).length, 31);
});

test('a snapshot book: the image after a feed gap, after a subscription or source stop, and after the source said the book was gone is a restart; the "book gone" image itself is an update', () => {
  const gone = spy([], [], T + 12000), m = snapshots(market('US:SPY', 'schwab'), { untilS: 20, extra: { 5: [['GAP', 'US:SPY']], 12: [gone] } });
  // Second 5: the gap, then that second's image → restart. Second 12: the empty image (an update: every level left), then
  // that second's image onto the empty book → restart.
  assert.deepEqual(m.fine.columns.filter(c => c.i).map(c => c.t - T), [0, 5000, 12000]);
  assert.equal(m.counters.gaps, 1);
  // A live subscription or a source stop (DeskService calls awaitBookImage): the next image is the restart.
  const s = snapshots(market('US:SPY', 'schwab'), { untilS: 3 }); s.awaitBookImage('schwab relogin'); assert.equal(s.book.state, 'rebuilding');
  assert.equal(s.sampleHeat(T + 3250), null); // no column while it waits
  s.apply(spy([[762.60, 500]], [[762.62, 400]], T + 4000)); s.sampleHeat(T + 4000);
  assert.deepEqual(s.fine.columns.filter(c => c.i).map(c => c.t - T), [0, 4000]); assert.equal(s.bookRebuilt.reason, 'schwab relogin');
  // The book goes and stays gone: the empty image is the last activity; stale 5 s later (the columns, centred on the last
  // price, show an empty book).
  const left = snapshots(market('US:SPY', 'schwab'), { untilS: 3, endS: 12, extra: { 4: [spy([], [], T + 4000)] }, prints: true });
  assert.deepEqual(heatGaps(left.fine.columns), [{ from: T + 4000, to: T + 12000, kind: 'stale' }]);
  assert.deepEqual(left.fine.columns.filter(c => c.i).map(c => c.t - T), [0]);
});

test('TD Regime forms on a snapshot book: 14 minutes of one-second images and prints give classified minutes and a confirmed regime; under the unchanged rule the same lines never leave "no data"', () => {
  const regime = m => { const r = new RegimeTracker(); assert.equal(r.addColumns(m.coarse.columns, m.coarse.base), true); return r.evaluate(m.tape); };
  const ev = regime(snapshots(market('US:SPY', 'schwab'), { untilS: 14 * 60, prints: true }));
  assert.equal(ev.mode, 'book'); assert.deepEqual(ev.gaps, []);
  assert.deepEqual(ev.minutes.map(x => x.status), [...Array(10).fill('warming'), 'ok', 'ok', 'ok', 'ok']); // 10 minutes of medians, then classified
  assert.equal(ev.regime, 'Normal'); assert.equal(ev.confirmedAt, T + 12 * 60000); // two Normal minutes in a row (10 and 11)
  const last = ev.minutes.at(-1);
  assert.equal(last.depth, 1410); // ±10 ticks of the mid: 500 + 10 (the median second) + 300 + 400 + 200
  assert.ok(last.u > 0 && last.uRatio > 0.9 && last.uRatio < 1.1, 'book speed is measured and steady: ' + last.u); assert.equal(last.d, 1);
  // The unchanged rule on the same kind of feed (what the Schwab books got before): every image restarts the regime.
  const old = regime(snapshots(market('CME:ESZ6', 'rithmic'), { untilS: 14 * 60, prints: true }));
  assert.ok(old.minutes.every(x => x.status === 'no data')); assert.equal(old.regime, null);
});

test('replay as live: a saved state restored half-way gives the same columns and state as an uninterrupted run', () => {
  const whole = snapshots(market('US:SPY', 'schwab'), { untilS: 40, extra: { 20: [['GAP', 'US:SPY']] }, prints: true });
  const first = snapshots(market('US:SPY', 'schwab'), { untilS: 15, prints: true });
  const second = Market.restore(first.checkpoint().value); assert.equal(second.imageBook(), true); // the source travels with the state
  for (let ms = 15250; ms <= 40000; ms += 250) {
    const s = ms / 1000;
    if (Number.isInteger(s)) {
      if (s % 5 === 0) second.apply(['LP', 'US:SPY', s % 10 ? 762.62 : 762.61, (T + ms) * 1000]);
      if (s === 20) second.apply(['GAP', 'US:SPY']);
      second.apply(spy([[762.60, 500 + (s % 3) * 10], [762.59, 300]], [[762.62, 400], [762.63, 200]], T + ms));
    }
    second.sampleHeat(T + ms);
  }
  assert.equal(second.stateDigest(), whole.stateDigest());
  assert.deepEqual(whole.fine.columns.filter(c => c.i).map(c => c.t - T), [0, 20000]);
});
