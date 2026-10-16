// History back-fill planning without building string keys (item 5, Oct 16): planHistory must equal the previous
// implementation exactly — inserts (positions, rows, order), ambiguous and side-conflict counts and the group count — on
// random tapes with late prints, corrected rows, split and duplicate prints, both aggressor sides and history windows
// placed anywhere. The reference below is the earlier implementation, verbatim apart from its name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape, planHistory } from '../src/core/tape.mjs';

function observed(tape, i) {
  const o = tape.originals.get(i);
  return [tape.lateSource.get(i) ?? tape.time[i], o ? o[1] : tape.tick[i], o ? o[2] : tape.size[i], o ? o[3] : tape.side[i]];
}
function subsetSum(sizes, target) {
  if (sizes.length > 64 || target > 200000) return null;
  const from = new Map([[0, -1]]), via = new Map();
  for (let j = 0; j < sizes.length; j++) {
    for (const [sum] of [...from]) { const next = sum + sizes[j]; if (next <= target && !from.has(next)) { from.set(next, sum); via.set(next, j); } }
    if (from.has(target)) break;
  }
  if (!from.has(target)) return null;
  const pick = []; for (let sum = target; sum > 0; sum = from.get(sum)) pick.push(via.get(sum));
  return pick.reverse();
}
function upperBound(tape, t) { let lo = 0, hi = tape.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (tape.time[mid] <= t) lo = mid + 1; else hi = mid; } return lo; }
function referencePlan(rows, tape, index) {
  const before = index > 0 ? tape.time[index - 1] : -Infinity;
  const after = index < tape.length ? tape.time[index] : Infinity;
  const groups = new Map(), keyOf = (t, tick, side) => t + ':' + tick + ':' + side, place = new Map();
  rows.forEach((h, order) => {
    if (h[0] > after) return;
    const k = keyOf(h[0], h[1], h[3]); let g = groups.get(k);
    if (!g) groups.set(k, g = { time: h[0], tick: h[1], side: h[3], history: [], tape: [] });
    g.history.push([h, order]);
    const p = h[0] + ':' + h[1]; if (!place.has(p)) place.set(p, { history: new Map(), tape: new Map() });
    const q = place.get(p).history; q.set(h[3], (q.get(h[3]) || 0) + h[2]);
  });
  if (groups.size) for (let i = 0; i < tape.length; i++) {
    const [t, tick, size, side] = observed(tape, i), p = place.get(t + ':' + tick);
    if (!p) continue;
    p.tape.set(side, (p.tape.get(side) || 0) + size);
    const g = groups.get(keyOf(t, tick, side)); if (g) g.tape.push(size);
  }
  const inserts = []; let ambiguous = 0, sideConflicts = 0;
  const sum = a => a.reduce((x, y) => x + y, 0);
  for (const g of groups.values()) {
    const missing = sum(g.history.map(([h]) => h[2])) - sum(g.tape);
    if (missing <= 0) continue;
    const left = [...g.history];
    for (const size of g.tape) { const j = left.findIndex(([h]) => h[2] === size); if (j >= 0) left.splice(j, 1); }
    let keep = null;
    if (sum(left.map(([h]) => h[2])) === missing) keep = left;
    else { const pick = subsetSum(left.map(([h]) => h[2]), missing); ambiguous++; if (pick) keep = pick.sort((a, b) => a - b).map(j => left[j]); }
    if (!keep) continue;
    const p = place.get(g.time + ':' + g.tick); let surplus = 0;
    for (const [side, qty] of p.tape) if (side !== g.side) surplus += Math.max(0, qty - (p.history.get(side) || 0));
    sideConflicts += Math.min(surplus, sum(keep.map(([h]) => h[2])));
    const position = g.time <= before ? Math.min(upperBound(tape, g.time), index) : index;
    for (const [h, order] of keep) inserts.push([position, h, order]);
  }
  inserts.sort((a, b) => a[0] - b[0] || a[1][0] - b[1][0] || a[2] - b[2]);
  return { inserts: inserts.map(([position, h]) => [position, h]), ambiguous, sideConflicts, groups: groups.size };
}

test('planHistory equals the previous implementation on random tapes, late prints, corrections and history windows', () => {
  let seed = 4242;
  const rnd = n => { seed = (seed + 0x6D2B79F5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return (((x ^ (x >>> 14)) >>> 0) % n); };
  let withInserts = 0, withAmbiguous = 0, withConflicts = 0, withLate = 0, withCorrected = 0;
  for (let round = 0; round < 400; round++) {
    const tape = new Tape(64), n = 20 + rnd(200), prints = [];
    let t = 1_000_000;
    for (let i = 0; i < n; i++) {
      t += rnd(4) === 0 ? 0 : 1 + rnd(3) * 1000; // ties are common
      const p = [t, 100 + rnd(6), 1 + rnd(5), [1, -1, 0][rnd(3)]]; prints.push(p);
      tape.push(p[0], p[1], p[2], p[3], 0);
    }
    for (let k = rnd(4); k > 0; k--) { const i = rnd(n); tape.lateSource.set(i, tape.time[i] - 1 - rnd(3000)); withLate++; } // late prints: observed earlier than placed
    for (let k = rnd(4); k > 0; k--) { const i = rnd(n); tape.originals.set(i, [tape.time[i], 100 + rnd(6), 1 + rnd(5), [1, -1, 0][rnd(3)], 0]); withCorrected++; } // corrected rows
    const index = rnd(n + 1), rows = [];
    for (const p of prints) {
      if (rnd(3) === 0) continue;                                                     // the history misses some prints (none held)
      if (rnd(5) === 0 && p[2] > 1) { const a = 1 + rnd(p[2] - 1); rows.push([p[0], p[1], a, p[3], 1], [p[0], p[1], p[2] - a, p[3], 1]); } // a split print
      else rows.push([p[0], p[1], p[2] + (rnd(8) === 0 ? 1 : 0), rnd(10) === 0 ? -p[3] : p[3], 1]); // sometimes more, sometimes the other side
      if (rnd(10) === 0) rows.push([p[0], p[1], 1 + rnd(3), p[3], 1]);                // an extra genuine print
    }
    for (let k = rnd(6); k > 0; k--) rows.push([t + 1 + rnd(5000), 100 + rnd(6), 1 + rnd(5), [1, -1, 0][rnd(3)], 1]); // after the window
    rows.sort((x, y) => x[0] - y[0]);
    const want = referencePlan(rows, tape, index), got = planHistory(rows, tape, index);
    assert.deepEqual(got, want, 'round ' + round);
    if (want.inserts.length) withInserts++; if (want.ambiguous) withAmbiguous++; if (want.sideConflicts) withConflicts++;
  }
  // The random cases exercise every branch.
  assert.ok(withInserts > 300 && withAmbiguous > 50 && withConflicts > 50 && withLate > 100 && withCorrected > 100, JSON.stringify({ withInserts, withAmbiguous, withConflicts, withLate, withCorrected }));
});
