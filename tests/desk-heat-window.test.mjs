// Heat sampling without materializing every book level (Oct 12 twelve-market seek profile): the columns must
// equal the previous algorithm exactly — values, keyframes and the order of levels in each column. The
// reference below is the earlier implementation (levels() filtered to the window; delta over one combined set).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Market } from '../server/desk/market.mjs';

function referenceSeries(res, half) {
  let lastT = 0, sinceKey = 40, prevBid = new Map(), prevAsk = new Map();
  return (t, levels, center) => {
    if (lastT && t - lastT < res) return null;
    lastT = t;
    const lo = center - half, hi = center + half, bid = new Map(), ask = new Map();
    for (const [tick, b, a] of levels) { if (tick < lo || tick > hi) continue; if (b > 0) bid.set(tick, b); if (a > 0) ask.set(tick, a); }
    const key = sinceKey >= 40, r = [];
    if (key) { for (const tick of [...new Set([...bid.keys(), ...ask.keys()])].sort((x, y) => x - y)) r.push(tick, bid.get(tick) || 0, ask.get(tick) || 0); sinceKey = 1; }
    else {
      for (const tick of new Set([...bid.keys(), ...ask.keys(), ...prevBid.keys(), ...prevAsk.keys()])) {
        const b = bid.get(tick) || 0, a = ask.get(tick) || 0;
        if (b !== (prevBid.get(tick) || 0) || a !== (prevAsk.get(tick) || 0)) r.push(tick, b, a);
      }
      sinceKey++;
    }
    prevBid = bid; prevAsk = ask;
    return [t, key ? 1 : 0, r];
  };
}
function referenceLevels(m) { // levels() as it was: MBP inside its covered range, MBO beyond
  const mbpBid = m.book.bids, mbpAsk = m.book.asks; let lowBid = Infinity, highAsk = -Infinity;
  for (const t of mbpBid.keys()) if (t < lowBid) lowBid = t;
  for (const t of mbpAsk.keys()) if (t > highAsk) highAsk = t;
  const useMbo = m.mbo.state === 'ready', ticks = new Set([...mbpBid.keys(), ...mbpAsk.keys()]), out = [];
  if (useMbo) { for (const t of m.mbo.bidSize.keys()) ticks.add(t); for (const t of m.mbo.askSize.keys()) ticks.add(t); }
  for (const t of ticks) out.push((t >= lowBid && t <= highAsk) || !useMbo ? [t, mbpBid.get(t) || 0, mbpAsk.get(t) || 0] : [t, m.mbo.bidSize.get(t) || 0, m.mbo.askSize.get(t) || 0]);
  return out;
}

test('heat columns equal the previous sampler: random MBP/MBO books, levels leaving and entering the window, both series', () => {
  let seed = 12345; // mulberry32
  const rnd = n => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return (((x ^ (x >>> 14)) >>> 0) % n); };
  for (const mboReady of [true, false]) {
    const m = new Market('CME:ESZ6', { heatHalfWindow: 30 });
    m.book.state = 'ready'; m.mbo.state = mboReady ? 'ready' : 'empty';
    const fine = referenceSeries(m.fine.res, m.fine.half), coarse = referenceSeries(m.coarse.res, m.coarse.half);
    let compared = 0, columns = 0, emptied = 0, t = 1791820800000;
    for (let step = 0; step < 3000; step++) {
      const mid = 1000 + Math.round(20 * Math.sin(step / 50)) + rnd(5);
      for (let i = 0; i < 12; i++) { // changes: MBP near the inside, MBO deeper and on both sides (crossing MBP's range), removals, zero sizes
        const side = rnd(2), mbo = rnd(3) === 0, tick = mid + ((mbo ? rnd(2) : side) ? 1 : -1) * (1 + rnd(mbo ? 80 : 15)), size = rnd(6) === 0 ? 0 : rnd(50); // MBO levels of either side anywhere
        const map = mbo ? (side ? m.mbo.askSize : m.mbo.bidSize) : (side ? m.book.asks : m.book.bids);
        if (rnd(4) === 0) map.delete(tick); else map.set(tick, size);
      }
      m.lastTick = mid;
      t += 100 + rnd(300); // uneven sampling: some steps are not due for the fine (250 ms) or coarse series
      const levels = referenceLevels(m), center = m.center();
      const want = [fine(t, levels, center), coarse(t, levels, center)];
      const fEnd = m.fine.end, cEnd = m.coarse.end; m.sampleHeat(t);
      const got = [m.fine.end > fEnd ? m.fine.columns.at(-1) : null, m.coarse.end > cEnd ? m.coarse.columns.at(-1) : null].map(c => c && [c.t, c.k, c.r]);
      assert.deepEqual(got, want, 'step ' + step + ' mbo ' + mboReady);
      compared++; columns += want.filter(Boolean).length; if (want[0] && !want[0][1]) for (let i = 0; i < want[0][2].length; i += 3) if (!want[0][2][i + 1] && !want[0][2][i + 2]) emptied++;
    }
    assert.equal(compared, 3000); assert.ok(columns > 2000 && columns < 3000, 'fine columns when due plus coarse columns: ' + columns);
    assert.ok(emptied > 1000, 'levels that empty or leave the window are exercised: ' + emptied);
  }
});

test('coarse book speed (e) = the mean of the fine columns of its 2 s, as the browser builds it (FL-LIQFLOW, October 22)', () => {
  const m = new Market('CME:ESZ6', { heatHalfWindow: 30 });
  m.book.state = 'ready'; m.mbo.state = 'empty'; m.lastTick = 1000;
  for (let i = 1; i <= 10; i++) { m.book.bids.set(1000 - i, 5); m.book.asks.set(1000 + i, 5); }
  let t = 1791820800000, seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) >>> 0) % n;
  let checked = 0, quietLast = 0;
  for (let step = 0; step < 2000; step++) {
    t += 250;
    // Bursty book: busy for a while, then a quiet last instant before some coarse samples.
    m.bookEvents += step % 8 === 7 ? 0 : rnd(40);
    const cEnd = m.coarse.end; m.sampleHeat(t);
    if (m.coarse.end > cEnd) {
      const c = m.coarse.columns.at(-1), fine = m.fine.columns.filter(x => x.t > t - m.coarse.res && x.t <= t && x.e != null);
      const mean = fine.length ? Math.round(fine.reduce((s, x) => s + x.e, 0) / fine.length) : 0;
      assert.equal(c.e, mean, 'coarse column at ' + t);
      if (fine.at(-1)?.e === 0 && mean > 0) quietLast++;
      checked++;
    }
  }
  assert.ok(checked > 200 && quietLast > 20, 'coarse columns checked ' + checked + ', with a quiet last fine column ' + quietLast);
});
