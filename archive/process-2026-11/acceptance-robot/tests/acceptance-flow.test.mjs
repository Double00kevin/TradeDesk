// acceptance/flow expected side (scripts/acceptance/lib/flow-expect.mjs): hand-worked examples of the independent
// re-derivations the flow suite (scripts/acceptance/checks/flow.mjs) compares the desk with. Imports no desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { Books, booksAt, rawTapeRows, instantSpeed, speedP95, rawBubbles, signalsFrom, liquidityFlowSteps, deepDeltaBars, coarseUpdateRates, icebergEvidence, sizeText, nearestRank } from '../scripts/acceptance/lib/flow-expect.mjs';
import { FLOW_CHECKS } from '../scripts/acceptance/checks/flow.mjs';
import { CHECKS, ROWS } from '../scripts/acceptance/matrix.mjs';

const K = 'CME:ESZ6';
const T = (rx, src, price, size, side, agg = '', pas = '', cb = 'U') => [rx, 'T', K, cb, src, price, size, side, agg, pas, '', rx, 0, 0, 0];

test('books: MBP image / level / gap, MBO image / new / change / delete / size not supplied, heat level source, BBO', () => {
  const b = new Books(0.25);
  b.apply([1, 'QI', K, 0, 1, [[100, 5, 2, 0], [99.75, 7, 1, 0]], [[100.25, 4, 1, 0], [100.5, 9, 3, 0]]]);
  assert.deepEqual([b.bestBid(), b.bestAsk(), b.bids.get(400), b.asks.get(402)], [400, 401, 5, 9]);
  b.apply([2, 'Q', K, 'B', 100, 0, 0, 0, 'U', 'U', 2]); assert.equal(b.bestBid(), 399); // size 0 removes
  b.apply([3, 'GAP', K, 5]); b.apply([4, 'Q', K, 'B', 100, 50, 1, 0, 'U', 'U', 4]); assert.equal(b.bids.get(400), undefined, 'dropped until the next image');
  b.apply([5, 'QI', K, 0, 5, [[100, 6, 1, 0]], [[100.25, 3, 1, 0]]]); assert.deepEqual([b.bids.get(400), b.asks.get(401)], [6, 3]);
  // MBO: the first D starts a rebuild; image lines then a live change of the same id (touched): the live one stays.
  b.apply([6, 'D', K, 'I', 'B', 99.5, 10, 'a', '1', null, 6, 'I']);
  b.apply([7, 'D', K, 'C', 'B', 99.5, 12, 'b', '2', null, 7, 'U']);
  b.apply([8, 'D', K, 'I', 'B', 99.5, 99, 'b', '2', null, 8, 'I']); // image entry for an order a live update touched: ignored
  b.apply([9, 'DE', K, 0]); assert.equal(b.mboState, 'ready');
  b.apply([10, 'D', K, 'N', 'A', 101, 8, 'c', '3', null, 10, 'U']);
  b.apply([11, 'D', K, 'C', 'A', 101, -1, 'c', '4', null, 11, 'U']); // size not supplied: previous kept
  b.apply([12, 'D', K, 'X', 'B', 99.5, -1, 'a', '1', null, 12, 'U']);
  assert.deepEqual([...b.mboLevels(0)].map(([k, l]) => [k, l.size, l.count]), [[398, 12, 1]]);
  assert.deepEqual([...b.mboLevels(1)].map(([k, l]) => [k, l.size, l.count]), [[404, 8, 1]]);
  const s = b.mbpCopy(); // MBP range 400–401: inside MBP, beyond MBO
  assert.deepEqual([s.level(400), s.level(401), s.level(398), s.level(404)], [[6, 0], [0, 3], [12, 0], [0, 8]]);
  assert.equal(b.updates, 1 + 1 + 1 + 3, 'Q lines (also while waiting) and D lines that are not image lines');
  b.apply([13, 'BB', K, 'B', 100, 6, 1, 0, 13, 'U']); b.apply([14, 'BB', K, 'A', null, 0, 0, 0, 14, 'U']);
  assert.deepEqual(b.bbo, { bid: 400, bidSize: 6, ask: null, askSize: 0 });
});

test('books from a recording: samples on grid times after every line at or before them; update counts; iceberg evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-')), day = '2026-10-12', base = Date.parse(day + 'T14:00:00Z') * 1000;
  try {
    const lines = [[base + 1, 'QI', K, 0, base, [[100, 5, 1, 0]], [[100.25, 4, 1, 0]]], [base + 250e3, 'Q', K, 'B', 100, 7, 2, 0, 'U', 'U', base], [base + 300e3, 'Q', K, 'B', 100, 9, 2, 0, 'U', 'U', base],
      [base + 310e3, 'D', K, 'N', 'A', 100.25, 4, 'ice', '1', null, base, 'U'], T(base + 320e3, base + 320e3, 100.25, 3, 'B', 'x', 'ice'), [base + 330e3, 'D', K, 'C', 'A', 100.25, 4, 'ice', '2', null, base, 'U'], T(base + 340e3, base + 340e3, 100.25, 4, 'B', 'y', 'ice')];
    const folder = join(dir, day, 'rithmic', 'CME_ESZ6'); await mkdir(folder, { recursive: true });
    await writeFile(join(folder, '14.ndjson.gz'), gzipSync(lines.map(l => JSON.stringify(l)).join('\n') + '\n'));
    const t0 = base / 1000, r = await booksAt(dir, { source: 'rithmic', key: K, fromUs: base, untilUs: base + 1e6, tickSize: 0.25, sampleMs: [t0 + 250, t0 + 500], countMs: [t0, t0 + 250, t0 + 500] });
    assert.equal(r.samples.get(t0 + 250).bids.get(400), 7, 'the line at the grid time is in its sample');
    assert.equal(r.samples.get(t0 + 500).bids.get(400), 9);
    assert.deepEqual([...r.counts], [[t0, 0], [t0 + 250, 1], [t0 + 500, 4]]);
    assert.deepEqual(coarseUpdateRates([t0 + 500], new Map([[t0, 0], [t0 + 250, 1], [t0 + 500, 4]])), new Map([[t0 + 500, Math.round((4 + 12) / 2)]]));
    const ev = await icebergEvidence(dir, { source: 'rithmic', key: K, fromUs: base, untilUs: base + 1e6 }, ['ice']);
    assert.deepEqual(ev.get('ice'), { filled: 7, peak: 4, overfill: true });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('tape rows, instant speed and its p95, raw bubbles (manual, delta, automatic)', () => {
  const rows = [{ t: 1e6, size: 2, side: 1 }, { t: 1.5e6, size: 7, side: -1 }, { t: 2.2e6, size: 1, side: 0 }, { t: 2.4e6, size: 9, side: 1 }];
  assert.deepEqual(rawTapeRows(rows, { minSize: 2 }).map(r => r.size), [9, 7, 2]);
  assert.deepEqual(rawTapeRows(rows, { minSize: 2, skip: 1 }).map(r => r.size), [7, 2]);
  assert.deepEqual(instantSpeed(rows, 'prints'), { now: 2.4e6, value: 3 }); // (1.4 s, 2.4 s]
  assert.equal(instantSpeed(rows, 'contracts').value, 17);
  const p = speedP95(rows, 'prints', 0, { minSpanUs: 0 }); // samples at 2.25 s and 2.0 s: 2 prints and 1 print
  assert.deepEqual(p, { p95: 2, samples: 2, warmingUp: false });
  assert.equal(speedP95(rows, 'prints', 0).warmingUp, true);
  assert.equal(nearestRank([1, 2, 3, 4], 50), 2);
  assert.equal(rawBubbles(rows, 0, { threshold: 2, sessionOf: () => 0 }).count, 3);
  assert.equal(rawBubbles(rows, 0, { threshold: 1, mode: 'delta', sessionOf: () => 0 }).count, 3, 'a print without a side has no delta bubble');
  // Automatic: minute M uses the prints of [M − 30 min, M) of its session; floor and minimum sample.
  const M = 60e6 * 100, many = Array.from({ length: 200 }, (_, i) => ({ t: M - 60e6 + i * 1e5, size: 1 + (i % 20), side: 1 })), now = [{ t: M + 1e6, size: 20, side: 1 }, { t: M + 2e6, size: 19, side: 1 }];
  const auto = rawBubbles([...many, ...now], M, { threshold: 'auto', sessionOf: () => 0 });
  assert.equal(auto.thresholds.get(M), 20); // 99.5th nearest rank of 1…20 ×10 = 20
  assert.equal(auto.count, 1);
  assert.equal(rawBubbles([...many, ...now], M, { threshold: 'auto', minSample: 500, sessionOf: () => 0 }).warming, 2);
  assert.equal(rawBubbles([...many, ...now], M, { threshold: 'auto', sessionOf: t => (t >= M ? 1 : 0) }).warming, 2, 'other session: no reference');
  assert.equal(sizeText(12345), '12.3K'); assert.equal(sizeText(999), '999');
});

test('signals: sweeps by id and by time + side, idle split, stop run against merged history, absorption threshold and break', () => {
  const s0 = Date.parse('2026-10-12T14:00:00Z') * 1000, sess = () => 1;
  const recs = [[s0 - 10, 'HTO', K, 'subscribe', 0, 7], T(s0 - 5, s0 - 100e6, 102, 1, 'B', '', '', 'H').map((x, i) => i === 14 ? 7 : x), [s0 - 1, 'HTE', 7, K, 0],
    T(s0 + 1, s0 + 1, 100, 1, 'B', 'a'), T(s0 + 2, s0 + 1, 100.25, 1, 'B', 'a'), T(s0 + 3, s0 + 1, 100.5, 1, 'B', 'a'), // sweep a: 3 levels, not past the history high 102
    T(s0 + 10e3, s0 + 10e3, 100, 2, 'S'), T(s0 + 10e3 + 1, s0 + 10e3, 99.75, 2, 'S'), T(s0 + 10e3 + 2, s0 + 10e3, 99.5, 2, 'S'), // time + side sweep: a new low → stop run
    T(s0 + 20e3, s0 + 20e3, 101, 1, 'B', 'b'), T(s0 + 20e3 + 1, s0 + 20e3, 101.25, 1, 'B', 'b'), T(s0 + 200e3, s0 + 200e3, 101.5, 1, 'B', 'b'), // idle split: two orders, no sweep
  ];
  const out = signalsFrom(recs, { tickSize: 0.25, sessionStartOf: sess });
  assert.deepEqual(out.sweeps.map(x => [x.side, x.from, x.to, x.levels, x.size, x.grouping, x.stopRun]), [[1, 400, 402, 3, 3, 'order-id', false], [-1, 400, 398, 3, 6, 'time-side', true]]);
  // Absorption: four separate 10-lot sell orders into 100.00 within 10 s; from the second print the threshold is
  // max(25, 4 × p99 of the closed orders (10)) = 40, reached by the fourth; a sell below the level then breaks it.
  const a = [T(s0, s0, 100, 10, 'S', 'p'), T(s0 + 1e6, s0 + 1e6, 100, 10, 'S', 'q'), T(s0 + 2e6, s0 + 2e6, 100, 10, 'S', 'r'), T(s0 + 3e6, s0 + 3e6, 100, 10, 'S', 's'), T(s0 + 4e6, s0 + 4e6, 99.75, 1, 'S', 'u')];
  const ab = signalsFrom(a, { tickSize: 0.25, sessionStartOf: sess }).absorptions;
  assert.deepEqual(ab.map(x => [x.time, x.tick, x.side, x.size, x.prints, x.threshold, x.broken]), [[s0 + 3e6, 400, 1, 40, 4, 40, true]]);
  // The level's flow ends 10 s after it started: no signal when the prints are spread wider.
  assert.equal(signalsFrom(a.slice(0, 4).map((r, i) => T(s0 + i * 4e6, s0 + i * 4e6, 100, 10, 'S', 'o' + i)), { tickSize: 0.25, sessionStartOf: sess }).absorptions.length, 0);
});

test('liquidity flow steps and Deep Delta ranges', () => {
  const sample = (bids, asks) => ({ bids: new Map(bids), asks: new Map(asks), level: k => [new Map(bids).get(k) || 0, new Map(asks).get(k) || 0] });
  const s1 = sample([[400, 10], [399, 5]], [[401, 8]]), s2 = sample([[400, 4], [399, 9]], [[401, 8], [402, 3]]);
  const rows = [{ t: 1500e3, tick: 400, size: 5, side: -1 }, { t: 1600e3, tick: 400, size: 2, side: 0 }];
  assert.deepEqual(liquidityFlowSteps([[1000, s1], [3000, s2]], rows, { depth: 2 }), [{ t0: 1000, t1: 3000, gap: false, added: 7, removed: 6, executed: 5, unknown: 1 }]);
  assert.equal(liquidityFlowSteps([[1000, s1], [7000, s2]], rows)[0].gap, true);
  assert.equal(liquidityFlowSteps([[1000, s1], [3000, s2], [5000, s2], [7000, s2]], rows, { rates: new Map([[3000, 0], [5000, 0], [7000, 0]]) })[2].gap, true, 'no book update for 6 s');
  const bars = deepDeltaBars([{ t: 1, size: 3, side: 1 }, { t: 2, size: 6, side: -1 }, { t: 3, size: 4, side: 0 }, { t: 4, size: 2, side: -1 }], 60, [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 0 }]);
  assert.deepEqual(bars[0].ranges, [{ delta: 1, max: 3, min: 0, unknown: 4 }, { delta: -6, max: 0, min: -6, unknown: 0 }]);
});

test('flow checks are in the matrix, run by run.mjs --suite flow, each used by a row', () => {
  for (const id of Object.keys(FLOW_CHECKS)) { assert.equal(CHECKS[id]?.suite, 'flow', id); assert.equal(CHECKS[id].script, 'run'); assert.ok(ROWS.some(r => r[3].includes(id)), id + ' used'); }
});
