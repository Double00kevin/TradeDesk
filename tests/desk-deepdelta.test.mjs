// Deep Delta (F08.05 / E01; src/core/deepdelta.mjs, docs/STUDIES.md#deep-delta): classic and up to four
// filtered size ranges, three execution units, unknown-side disclosure, intrabar shadow, threshold
// markers. Expected values are worked by hand in the comments or recomputed by a brute-force scan.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { deepDelta, inRange, activeRanges } from '../src/core/deepdelta.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const S = 1e6;
function tapeOf(rows) { const t = new Tape(4); for (const [time, tick, size, side, flags = 0] of rows) t.push(time, tick, size, side, flags); return t; }
const barsOf = (tape, spec = { kind: 'time', seconds: 60 }) => { const b = new BarBuilder(spec, 0); b.update(tape); return b.bars; };
const pick = x => x && [x.delta, x.max, x.min, x.unknown];
// Bar 0 (0–60 s): 1 B; 5 B and 3 B at the same time (one aggressive order of 8); 4 S; 2 with no side; 10 S.
// Bar 1 (60–120 s): three separate 1-lot sells, then a 20-lot buy.
const ROWS = [[0, 100, 1, 1], [10 * S, 101, 5, 1], [10 * S, 101, 3, 1], [20 * S, 100, 4, -1], [30 * S, 100, 2, 0], [40 * S, 99, 10, -1],
  [60 * S, 99, 1, -1], [61 * S, 98, 1, -1], [62 * S, 98, 1, -1], [63 * S, 100, 20, 1]];
const R1 = { enabled: true, min: 1, max: 5 }, R2 = { enabled: true, min: 5, max: 0 }, ALL = { enabled: true, min: 0, max: 0 };

test('classic and size ranges on volume, aggregated orders and trade counts — worked by hand', () => {
  const tape = tapeOf(ROWS), bars = barsOf(tape);
  // Classic, volume: +1 +5 +3 −4 (2 unknown) −10 = −5; running 1, 6, 9, 5, −5 → max 9, min −5; unknown 2.
  assert.deepEqual(pick(deepDelta(bars, tape, { mode: 'classic', input: 'volume' }).series[0][0]), [-5, 9, -5, 2]);
  // Ranges, volume: [1, 5) takes 1 B, 3 B, 4 S, 2 ? → 0 (running 1, 4, 0: max 4, min 0; unknown 2); [5, ∞) takes 5 B, 10 S → −5 (5, −5).
  const v = deepDelta(bars, tape, { mode: 'ranges', input: 'volume', ranges: [R1, R2] });
  assert.deepEqual([pick(v.series[0][0]), pick(v.series[1][0])], [[0, 4, 0, 2], [-5, 5, -5, 0]]);
  // Aggregated orders: 1 B, 8 B (5 + 3), 4 S, 2 ?, 10 S. [1, 5): 1 B, 4 S, 2 ? → −3 (1, −3). [5, ∞): 8 B, 10 S → −2 (8, −2).
  const a = deepDelta(bars, tape, { mode: 'ranges', input: 'aggregate', ranges: [R1, R2] });
  assert.deepEqual([pick(a.series[0][0]), pick(a.series[1][0])], [[-3, 1, -3, 2], [-2, 8, -2, 0]]);
  // Trade counts: [1, 5): +1 +1 −1, one unknown → 1 (1, 2, 1); [5, ∞): +1 −1 → 0 (1, 0).
  const c = deepDelta(bars, tape, { mode: 'ranges', input: 'trades', ranges: [R1, R2] });
  assert.deepEqual([pick(c.series[0][0]), pick(c.series[1][0])], [[1, 2, 0, 1], [0, 1, 0, 0]]);
  // Bar 1, volume: [1, 5) three 1-lot sells → −3; [5, ∞) the 20-lot buy → +20.
  assert.deepEqual([v.series[0][1].delta, v.series[1][1].delta], [-3, 20]);
});

test('overlapping ranges are independent filters (never summed); disabled or invalid ranges are left out; boundaries are [min, max)', () => {
  const tape = tapeOf(ROWS), bars = barsOf(tape);
  // A third range [0, ∞) overlaps both: it equals classic, and R1 + R2 is not presented as a total anywhere.
  const r = deepDelta(bars, tape, { mode: 'ranges', input: 'volume', ranges: [R1, R2, ALL, { enabled: false, min: 0, max: 0 }] });
  assert.equal(r.series.length, 3);
  assert.deepEqual(r.series[2].map(pick), deepDelta(bars, tape, { mode: 'classic', input: 'volume' }).series[0].map(pick));
  assert.deepEqual(Object.keys(r), ['series', 'ranges', 'markers']);
  assert.deepEqual([inRange(4, R1), inRange(5, R1), inRange(5, R2), inRange(1e9, R2), inRange(0, R1)], [true, false, true, true, false]);
  assert.deepEqual(activeRanges([R1, { enabled: true, min: 5, max: 5 }, { enabled: true, min: -1, max: 0 }, { enabled: false, min: 1, max: 2 }]).map(x => x.index), [0]); // max ≤ min, negative min, disabled
});

test('threshold markers: two-sided push in one bar; highest range against a lower one with opposite signs', () => {
  const tape = tapeOf(ROWS), bars = barsOf(tape);
  // T = 5: classic bar 0 reached +9 and −5 → two-sided; bar 1 path −1, −2, −3, +17 → max 17 but min −3 > −5 → no.
  assert.deepEqual(deepDelta(bars, tape, { mode: 'classic', input: 'volume', threshold: 5 }).markers, [{ twoSided: [0], opposite: [] }, { twoSided: [], opposite: [] }]);
  // T = 3, ranges: bar 0: [5, ∞) reached +5 / −5 → two-sided (range 2, index 1); [1, 5) max 4, min 0 → no. Opposite: −5 vs 0 → no.
  // Bar 1: the highest range (+20) and [1, 5) (−3) have opposite signs, both ≥ 3 → opposite [1, 0].
  assert.deepEqual(deepDelta(bars, tape, { mode: 'ranges', input: 'volume', ranges: [R1, R2], threshold: 3 }).markers, [{ twoSided: [1], opposite: [] }, { twoSided: [], opposite: [1, 0] }]);
  // Same signs are not "opposite": aggregated orders, T = 2, bar 0: [1, 5) −3 and [5, ∞) −2 → no opposite marker.
  assert.deepEqual(deepDelta(bars, tape, { mode: 'ranges', input: 'aggregate', ranges: [R1, R2], threshold: 2 }).markers[0].opposite, []);
  assert.deepEqual(deepDelta(bars, tape, { mode: 'ranges', input: 'volume', ranges: [R1, R2], threshold: 0 }).markers.map(m => m.twoSided.length + m.opposite.length), [0, 0]); // 0 = markers off
});

test('cancelled prints count for nothing; history bars: classic from the source buy/sell volume, ranges unknown; empty Renko bricks are zero', () => {
  const tape = tapeOf([[0, 100, 3, 1], [5 * S, 100, 0, -1, FLAG.CANCELLED], [6 * S, 101, 2, -1, FLAG.CORRECTED]]), bars = barsOf(tape);
  assert.deepEqual(pick(deepDelta(bars, tape, { mode: 'classic', input: 'volume' }).series[0][0]), [1, 3, 0, 0]);
  assert.deepEqual(pick(deepDelta(bars, tape, { mode: 'classic', input: 'trades' }).series[0][0]), [0, 1, 0, 0]); // a cancelled print is not a trade either: +1 −1
  // Two bars claiming the same tape row (an older builder's bars): each row is consumed once.
  const bar = (first, last) => ({ start: first, end: first, first, last, history: false, volume: 1, fp: new Map() });
  assert.deepEqual(deepDelta([bar(0, 2), bar(2, 2)], tape, { mode: 'classic', input: 'volume' }).series[0].map(x => x.delta), [1, 0]);
  const row = (m, buy, sell) => ['BAR', 1, 'CME:ESZ6', 'minute', m * 60 * S - 600 * S, (m + 1) * 60 * S - 600 * S, 25, 25, 25, 25, buy + sell, 2, buy, sell, null, null, '', [[25, 0, buy, sell]]];
  const hist = historyBars([row(0, 7, 3), ['BAR', 1, 'CME:ESZ6', 'minute', -480 * S, -420 * S, 25, 25, 25, 25, 4, 1, -1, -1, null, null, '', [[25, 4, 0, 0]]]], 0.25, 60, 0);
  const all = [...hist, ...bars];
  assert.deepEqual(pick(deepDelta(all, tape, { mode: 'classic', input: 'volume' }).series[0][0]), [4, null, null, 0]); // 7 − 3; no intrabar path
  assert.equal(deepDelta(all, tape, { mode: 'classic', input: 'volume' }).series[0][1], null); // no aggressor sides: unknown
  assert.deepEqual(deepDelta(all, tape, { mode: 'ranges', input: 'volume', ranges: [R1] }).series[0].slice(0, 2), [null, null]);
  assert.equal(deepDelta(all, tape, { mode: 'classic', input: 'trades' }).series[0][0], null); // counts need prints
  // Renko: a 9-tick jump leaves empty intermediate bricks (zero delta, nothing traded in them); every print counted once.
  const rk = tapeOf([[0, 100, 1, 1], [S, 109, 2, 1], [2 * S, 110, 1, -1]]), rb = barsOf(rk, { kind: 'renko', ticks: 3 });
  const d = deepDelta(rb, rk, { mode: 'classic', input: 'volume' }).series[0];
  assert.equal(d.reduce((s, x) => s + x.delta, 0), 1 + 2 - 1);
  assert.ok(rb.some((b, i) => b.last < 0 && d[i].delta === 0));
});

test('brute force on random prints: every bar of time, tick and Renko bars equals an independent scan; prefixes give the same values (causal)', () => {
  let seed = 9; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 2000;
  for (let i = 0; i < 3000; i++) {
    t += rnd() < 0.3 ? 0 : Math.floor(rnd() * 2 * S); tick += Math.round((rnd() - 0.5) * 6);
    const c = rnd() < 0.02, side = rnd() < 0.08 ? 0 : rnd() < 0.5 ? 1 : -1;
    rows.push([t, tick, c ? 0 : 1 + Math.floor(rnd() ** 3 * 40), side, c ? FLAG.CANCELLED : 0]);
  }
  const tape = tapeOf(rows), ranges = [{ enabled: true, min: 1, max: 3 }, { enabled: true, min: 3, max: 10 }, { enabled: true, min: 10, max: 0 }, { enabled: true, min: 2, max: 20 }];
  const scan = (b, input, r) => {
    const units = [];
    for (let i = b.first; i <= b.last; i++) { if ((tape.flags[i] & FLAG.CANCELLED) || !(tape.size[i] > 0)) continue; const last = units.at(-1); if (input === 'aggregate' && last && last.t === tape.time[i] && last.s === tape.side[i]) last.q += tape.size[i]; else units.push({ t: tape.time[i], s: tape.side[i], q: tape.size[i] }); }
    let d = 0, mx = 0, mn = 0, un = 0;
    for (const u of units) { if (u.q < r.min || (r.max > 0 && u.q >= r.max)) continue; const w = input === 'trades' ? 1 : u.q; if (!u.s) { un += w; continue; } d += u.s * w; mx = Math.max(mx, d); mn = Math.min(mn, d); }
    return [d, mx, mn, un];
  };
  for (const spec of [{ kind: 'time', seconds: 30 }, { kind: 'tick', count: 41 }, { kind: 'renko', ticks: 5 }]) {
    const bars = barsOf(tape, spec);
    for (const input of ['volume', 'aggregate', 'trades']) {
      const got = deepDelta(bars, tape, { mode: 'ranges', input, ranges });
      bars.forEach((b, i) => { if (b.last < 0) return; ranges.forEach((r, k) => assert.deepEqual(pick(got.series[k][i]), scan(b, input, r), `${JSON.stringify(spec)} ${input} range ${k} bar ${i}`)); });
      const cut = 1999, prefix = tapeOf(rows.slice(0, cut)), pb = barsOf(prefix, spec), part = deepDelta(pb, prefix, { mode: 'ranges', input, ranges });
      for (let i = 0; i < pb.length - 1; i++) ranges.forEach((_, k) => assert.deepEqual(part.series[k][i], got.series[k][i], `prefix ${input} ${k} ${i}`));
    }
  }
});

test('incremental updates: resuming after the completed bars equals the full calculation; a new tape or settings start over', () => {
  let seed = 21; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 500;
  for (let i = 0; i < 2500; i++) { t += rnd() < 0.3 ? 0 : Math.floor(rnd() * 3 * S); tick += Math.round((rnd() - 0.5) * 8); const c = rnd() < 0.02; rows.push([t, tick, c ? 0 : 1 + Math.floor(rnd() * 15), rnd() < 0.1 ? 0 : rnd() < 0.5 ? 1 : -1, c ? FLAG.CANCELLED : 0]); }
  const cfg = { mode: 'ranges', input: 'aggregate', ranges: [R1, R2, ALL], threshold: 4 };
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'tick', count: 25 }, { kind: 'renko', ticks: 4 }]) {
    const tape = new Tape(4), b = new BarBuilder(spec, 0), cache = {}; let resumed = 0;
    for (let k = 0; k < rows.length; k += 1 + Math.floor(rnd() * 50)) {
      for (const r of rows.slice(tape.length, k)) tape.push(...r);
      b.update(tape); const before = cache.done;
      assert.deepEqual(deepDelta(b.bars, tape, cfg, cache), deepDelta(b.bars, tape, cfg), JSON.stringify(spec) + ' at ' + tape.length);
      if (before && cache.tape === tape) resumed++;
    }
    assert.ok(resumed > 20, 'resumed ' + resumed);
    const t2 = tapeOf(rows.map((r, i) => i < 30 ? [r[0], r[1], r[2] + 7, r[3], r[4]] : r));
    assert.deepEqual(deepDelta(b.bars, t2, cfg, cache), deepDelta(b.bars, t2, cfg), 'same bars, another tape');
    deepDelta(b.bars, tape, cfg, cache); // cache this tape and settings again, then change only the settings
    const cfg2 = { ...cfg, input: 'volume' }; assert.deepEqual(deepDelta(b.bars, tape, cfg2, cache), deepDelta(b.bars, tape, cfg2), 'other settings');
  }
});

test('chart settings: Deep Delta is its own lower pane; the form maps to the calculation; wording', async () => {
  const { STUDY_DEFS, studySettings, deepDeltaConfig, syncStudyPanes, addStudy } = await import('../src/desk/chart/study-defs.ts');
  const def = STUDY_DEFS.deepdelta, set = v => studySettings('deepdelta', { ...def.defaults, ...v });
  const s = set({ input: 'aggregate', r2On: false, r4On: true, r4Min: '50', r4Max: '', marker: '25', upper: '100' });
  assert.deepEqual(deepDeltaConfig(s), { mode: 'ranges', input: 'aggregate', ranges: [{ enabled: true, min: 1, max: 5 }, { enabled: false, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: true, min: 50, max: 0 }], threshold: 25 });
  assert.equal(def.describe(s), 'Deep Delta 1–5, 20+, 50+ · aggregate');
  assert.equal(def.describe(set({ mode: 'classic' })), 'Deep Delta classic · volume');
  assert.equal(set({ input: 'order' }).input, 'order'); // "Order" offered since feat/residuals-final (DEFINITIONS H7; the calculation is hub2's)
  assert.deepEqual(syncStudyPanes([], addStudy([], 'deepdelta', 'd1')).map(p => p.study), ['study:d1']);
  assert.equal(def.multiple, true);
});
