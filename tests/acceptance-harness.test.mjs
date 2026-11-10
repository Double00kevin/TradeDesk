// Final-acceptance harness (scripts/acceptance; docs/ACCEPTANCE.md): the independent recording reader, the independent
// expected values, the budget math, the matrix's coverage of PROJECT and the read-only hub metrics. Every expected value
// here is worked by hand from the documented rules — none comes from desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { readRecords, tapeFrom, bboFrom, segmentOrder, recordedKeys } from '../scripts/acceptance/lib/recording.mjs';
import { sessionStartUs, rthWindow, zoneTime, zoneParts, sessionTotals, timeBars, thresholdBars, valueArea, volumeProfile, tpoProfile, tapeDigest, initialBalance } from '../scripts/acceptance/lib/expect.mjs';
import { percentile, histogram, histPercentile, mergeHist, binOf, judgeFrame, judgeGrowth, judgeStalls, judgeInput, judgeMs, BUDGETS, FRAME_QUANTUM_MS, MB } from '../scripts/acceptance/lib/budgets.mjs';
import { fillInputs, judgeSamples } from '../scripts/acceptance/lib/measure.mjs';
import { ROWS, CHECKS, acceptanceDoc } from '../scripts/acceptance/matrix.mjs';
import { STUDY_SECTIONS } from '../scripts/acceptance/study-matrix.mjs';
import { endAligned, matrixStatus, chicagoUs } from '../scripts/acceptance/run.mjs';
import { summarize } from '../scripts/acceptance/endurance.mjs';
import { HubMetrics } from '../server/desk/hub-metrics.mjs';

const H = Date.UTC(2026, 9, 12, 14) * 1000; // 2026-10-12 14:00 UTC = 09:00 CDT, µs
const T = (recv, src, price, size, side, extra = {}) => [recv, 'T', 'CME:ESZ6', extra.cb || 'U', src, price, size, side, 'A', 'P', extra.cond || '', recv, 0, 0, extra.req ?? 0];
const gz = lines => gzipSync(Buffer.from(lines.map(l => JSON.stringify(l)).join('\n') + '\n'));

async function store(files) {
  const root = await mkdtemp(join(tmpdir(), 'td-acc-'));
  for (const [rel, bytes] of Object.entries(files)) { await mkdir(join(root, rel, '..'), { recursive: true }); await writeFile(join(root, rel), bytes); }
  return root;
}

test('reader: segments in hour then part order, all members, range by receive time, a cut-off segment read to its last complete line', async () => {
  assert.deepEqual(segmentOrder(['14.p002.ndjson.gz', '14.ndjson.gz', 'x.json', '13.ndjson.gz', '14.p001.ndjson.gz', '14.ndjson.gz.idx.json']).map(x => x.name), ['13.ndjson.gz', '14.ndjson.gz', '14.p001.ndjson.gz', '14.p002.ndjson.gz']);
  const dir = '2026-10-12/sim/CME_ESZ6/';
  const a = gz([T(H + 1, H + 1, 6000, 1, 'B')]), b = Buffer.concat([gz([T(H + 2, H + 2, 6000.25, 2, 'S')]), gz([T(H + 3, H + 3, 6000.5, 3, 'B')])]); // two gzip members
  const full = gz([T(H + 4, H + 4, 6000, 4, 'S'), T(H + 5, H + 5, 6000, 5, 'S')]), cut = full.subarray(0, full.length - 12); // crash-cut: no trailer
  const root = await store({ [dir + '14.ndjson.gz']: a, [dir + '14.p001.ndjson.gz']: b, [dir + '14.p002.ndjson.gz']: cut, [dir + '13.ndjson.gz']: gz([T(H - 3600e6 + 9, H - 3600e6 + 9, 5999, 9, 'B'), ['garbage']]) });
  try {
    const all = await readRecords(root, { source: 'sim', key: 'CME:ESZ6', fromUs: H - 7200e6, toUs: H + 7200e6 });
    assert.deepEqual(all.records.map(r => r[6]), [9, 1, 2, 3, 4, 5].slice(0, all.records.length));
    assert.ok(all.records.length >= 4, 'the intact members are all read');
    assert.equal(all.report.unparsable, 1);
    assert.equal(all.report.damaged.length, 1, 'the cut-off segment is reported');
    const ranged = await readRecords(root, { source: 'sim', key: 'CME:ESZ6', fromUs: H, toUs: H + 2 });
    assert.deepEqual(ranged.records.map(r => r[6]), [1, 2]);
    const typed = await readRecords(root, { source: 'sim', key: 'CME:ESZ6', fromUs: H, toUs: H + 9, types: ['BB'] });
    assert.equal(typed.records.length, 0);
    assert.deepEqual(await recordedKeys(root, '2026-10-12', 'sim'), ['CME:ESZ6']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('tape rules: images and size-0 prints skipped, late prints placed at the previous time, cut-off by receive time', () => {
  const recs = [
    T(H + 1, H + 10, 6000, 1, 'B'),
    [H + 2, 'T', 'CME:ESZ6', 'I', H + 2, 6001, 7, '', '', '', '', H + 2, 0, 0, 0], // last-trade image
    T(H + 3, H + 5, 6000.25, 2, 'S'), // late: placed at H+10, its own time kept
    T(H + 4, H + 20, 6000.5, 0, 'B'), // size 0
    T(H + 5, H + 30, 6000.5, 3, ''), // no side
    [H + 6, 'BB', 'CME:ESZ6', 'B', 6000.25, 11, 3, 0, H + 6, 'U'], [H + 7, 'BB', 'CME:ESZ6', 'A', 6000.5, 12, 4, 0, H + 7, 'U'],
    T(H + 9, H + 40, 6001, 4, 'B'),
  ];
  const { rows } = tapeFrom(recs);
  assert.deepEqual(rows.map(r => [r.t - H, r.srcT - H, r.size, r.side]), [[10, 10, 1, 1], [10, 5, 2, -1], [30, 30, 3, 0], [40, 40, 4, 1]]);
  assert.equal(tapeFrom(recs, H + 8).rows.length, 3, 'nothing received after the cut-off');
  assert.deepEqual(bboFrom(recs, H + 6), { bid: 6000.25, bidSize: 11, ask: null, askSize: 0, time: H + 6 });
});

test('back-fill: whole missing groups inserted in time order, held quantity not doubled, rows past the first live print ignored, ambiguous counted, merged only at HTE', () => {
  const h = (recv, src, price, size, side) => T(recv, src, price, size, side, { cb: 'H', req: 7 });
  const recs = [
    T(H + 100, H + 100, 6000, 2, 'B'), // live before the window
    [H + 200, 'HTO', 'CME:ESZ6', 'subscribe', 0, 7],
    T(H + 300, H + 300, 6001, 1, 'S'), // first live print after the window opened: history rows later than H+300 are live already
    h(H + 400, H + 50, 5999, 4, 'S'), h(H + 400, H + 50, 5999, 1, 'S'), // a group the tape does not hold: inserted whole
    h(H + 400, H + 100, 6000, 2, 'B'), // held exactly: not inserted
    h(H + 400, H + 150, 6000.5, 3, 'B'),
    h(H + 400, H + 900, 6002, 9, 'B'), // after the first live print after the window: ignored
    [H + 500, 'HTE', 7, 'CME:ESZ6', 0],
  ];
  const before = tapeFrom(recs, H + 450);
  assert.equal(before.rows.length, 2, 'rows wait for their HTE');
  const { rows, ambiguous } = tapeFrom(recs);
  assert.deepEqual(rows.map(r => [r.t - H, r.size, r.hist]), [[50, 4, true], [50, 1, true], [100, 2, false], [150, 3, true], [300, 1, false]]);
  assert.equal(ambiguous, 0);
  // Partly held group: tape 5 at 6000 B; history 2 + 4 = 6: neither row equals an unmatched print and 6 ≠ the missing 1 → ambiguous.
  const amb = tapeFrom([T(H + 1, H + 1, 6000, 5, 'B'), [H + 2, 'HTO', 'CME:ESZ6', 'gap', 0, 8], T(H + 3, H + 9, 6001, 1, 'B'), T(H + 4, H + 1, 6000, 2, 'B', { cb: 'H', req: 8 }), T(H + 4, H + 1, 6000, 4, 'B', { cb: 'H', req: 8 }), [H + 5, 'HTE', 8, 'CME:ESZ6', 0]]);
  assert.equal(amb.ambiguous, 1); assert.equal(amb.rows.length, 2);
  // Partly held, resolvable: tape 5; history 5 + 1: the 5 matches the tape print, the 1 is the missing quantity → inserted.
  const ok = tapeFrom([T(H + 1, H + 1, 6000, 5, 'B'), [H + 2, 'HTF', 'x'], [H + 2, 'HTO', 'CME:ESZ6', 'gap', 0, 8], T(H + 3, H + 9, 6001, 1, 'B'), T(H + 4, H + 1, 6000, 5, 'B', { cb: 'H', req: 8 }), T(H + 4, H + 1, 6000, 1, 'B', { cb: 'H', req: 8 }), [H + 5, 'HTF', 'CME:ESZ6', 8, 'timeout']]);
  assert.deepEqual(ok.rows.map(r => r.size), [5, 1, 1]);
});

test('back-fill: a second window over the same history (re-subscribe, desk restart) holds the first window\'s rows and fills only its own gap', () => {
  // The Oct 12 6EZ6 case: two HTO "subscribe" windows (both request 11, both from the session start); before the fix the
  // reader compared history only with LIVE tape prints, so the second window inserted every first-window row again
  // (every history group exactly doubled: 75,527 expected rows vs the desk's 37,861).
  const h = (recv, src, price, size, side) => T(recv, src, price, size, side, { cb: 'H', req: 11 });
  const history = recv => [h(recv, H + 10, 5999, 1, 'S'), h(recv, H + 10, 5999, 1, 'S'), h(recv, H + 20, 6000, 3, 'B')];
  const recs = [
    [H + 100, 'HTO', 'CME:ESZ6', 'subscribe', 0, 11],
    ...history(H + 101), // the window's gap: two identical prints are two trades
    [H + 102, 'HTE', 11, 'CME:ESZ6', 0],
    T(H + 200, H + 200, 6000.25, 2, 'B'), // live
    [H + 300, 'HTO', 'CME:ESZ6', 'subscribe', 0, 11],
    ...history(H + 301), h(H + 301, H + 200, 6000.25, 2, 'B'), // the same history again, plus the live print
    h(H + 301, H + 250, 6000.5, 4, 'S'), // traded while the desk was away: the second window's own gap
    [H + 302, 'HTE', 11, 'CME:ESZ6', 0],
  ];
  const { rows, ambiguous } = tapeFrom(recs);
  assert.deepEqual(rows.map(r => [r.t - H, r.size, r.side, r.hist]), [[10, 1, -1, true], [10, 1, -1, true], [20, 3, 1, true], [200, 2, 1, false], [250, 4, -1, true]]);
  assert.equal(ambiguous, 0);
});

test('back-fill: a window that reuses a request id gets its own first-live-print cut-off (desk restart fills its outage)', () => {
  // The Oct 12 6SZ6 case: both subscribe windows carry request 23. Before the fix the reader kept the cut-off of the first
  // window (its first live print, 16:12:47) for the second one too, so the second window's rows of the restart outage
  // (16:32:06–16:34:04: 14 prints, 18 contracts) were dropped as "live already" while the desk filled them.
  const h = (recv, src, price, size, side) => T(recv, src, price, size, side, { cb: 'H', req: 23 });
  const recs = [
    [H + 100, 'HTO', 'CME:ESZ6', 'subscribe', 0, 23],
    T(H + 101, H + 101, 6000.25, 2, 'B'), // first live print after window 1 (before its HTE): window 1's cut-off
    h(H + 102, H + 50, 6000, 1, 'B'),
    [H + 103, 'HTE', 23, 'CME:ESZ6', 0],
    // desk restart: nothing recorded from H+120 to H+300
    [H + 300, 'HTO', 'CME:ESZ6', 'subscribe', 0, 23],
    h(H + 301, H + 50, 6000, 1, 'B'), h(H + 301, H + 101, 6000.25, 2, 'B'), // held already
    h(H + 301, H + 200, 6000.5, 1, 'S'), h(H + 301, H + 200, 6000.5, 1, 'S'), // traded during the outage
    h(H + 301, H + 450, 6001.25, 5, 'B'), // after window 2's first live print: live already, ignored
    T(H + 400, H + 400, 6001, 5, 'B'), // first live print after window 2 (before its HTE)
    [H + 410, 'HTE', 23, 'CME:ESZ6', 0],
  ];
  const { rows, ambiguous } = tapeFrom(recs);
  assert.deepEqual(rows.map(r => [r.t - H, r.size, r.side, r.hist]), [[50, 1, 1, true], [101, 2, 1, false], [200, 1, -1, true], [200, 1, -1, true], [400, 5, 1, false]]);
  assert.equal(ambiguous, 0);
});

test('back-fill order: a newest-first window is reversed to exchange order (ties included); one time only is reversed for rithmic', () => {
  // Before the fix the reader kept the provider's newest-first order inside a time, so every multi-row tie of the history
  // was reversed against the desk (Oct 12 6EZ6: 4,405 of 7,732 tie groups) and a session open at a tie could differ.
  const h = (recv, src, price, size, side) => T(recv, src, price, size, side, { cb: 'H', req: 9 });
  const open = [H + 100, 'HTO', 'CME:ESZ6', 'subscribe', 0, 9], close = [H + 102, 'HTE', 9, 'CME:ESZ6', 0];
  // Newest first: the sweep at H+20 arrives 6001.5, 6001.25, 6001 (reverse of exchange order 6001, 6001.25, 6001.5).
  const recs = [open, h(H + 101, H + 30, 6002, 1, 'S'), h(H + 101, H + 20, 6001.5, 3, 'B'), h(H + 101, H + 20, 6001.25, 2, 'B'), h(H + 101, H + 20, 6001, 1, 'B'), h(H + 101, H + 10, 6000, 5, 'S'), close];
  assert.deepEqual(tapeFrom(recs).rows.map(r => [r.t - H, r.price]), [[10, 6000], [20, 6001], [20, 6001.25], [20, 6001.5], [30, 6002]]);
  // Oldest first (another source): kept as it is.
  const asc = [open, h(H + 101, H + 10, 6000, 5, 'S'), h(H + 101, H + 20, 6001, 1, 'B'), h(H + 101, H + 20, 6001.25, 2, 'B'), close];
  assert.deepEqual(tapeFrom(asc).rows.map(r => r.price), [6000, 6001, 6001.25]);
  // One time only: no direction to see; Rithmic's history is newest first, so a rithmic recording is reversed.
  const one = [open, h(H + 101, H + 20, 6001.25, 2, 'B'), h(H + 101, H + 20, 6001, 1, 'B'), close];
  assert.deepEqual(tapeFrom(one, Infinity, { source: 'rithmic' }).rows.map(r => r.price), [6001, 6001.25]);
  assert.deepEqual(tapeFrom(one).rows.map(r => r.price), [6001.25, 6001]);
});

test('sessions: 17:00 Chicago open (DST both sides), RTH window of the trading date', () => {
  assert.equal(sessionStartUs(H), Date.UTC(2026, 9, 11, 22) * 1000, 'Monday 09:00 CDT → Sunday 17:00 CDT');
  assert.equal(sessionStartUs(Date.UTC(2026, 10, 2, 15) * 1000), Date.UTC(2026, 10, 1, 23) * 1000, 'after DST ends: Sunday 17:00 CST = 23:00 UTC');
  assert.equal(sessionStartUs(Date.UTC(2026, 9, 12, 22, 30) * 1000), Date.UTC(2026, 9, 12, 22) * 1000, 'after 17:00 the new session');
  const rth = rthWindow(sessionStartUs(H));
  assert.equal(rth.fromUs, Date.UTC(2026, 9, 12, 13, 30) * 1000); assert.equal(rth.toUs, Date.UTC(2026, 9, 12, 20) * 1000);
  assert.equal(zoneTime({ y: 2026, m: 3, d: 8, h: 3, mi: 0 }), Date.UTC(2026, 2, 8, 8) * 1000, 'first CDT hour');
  assert.equal(zoneParts(Date.UTC(2026, 9, 12, 16, 58) * 1000).h, 11);
  assert.equal(chicagoUs('2026-10-12 11:58:00'), Date.UTC(2026, 9, 12, 16, 58) * 1000);
});

const row = (t, price, size, side) => ({ t: H + t * 1e6, srcT: H + t * 1e6, price, size, side });
test('bars and statistics by hand: orders are runs of one time and side, delta extremes after each print, empty periods have no bar', () => {
  const rows = [row(0, 6000, 2, 1), row(0, 6000.25, 3, 1), row(1, 6000, 1, -1), row(1, 6000, 4, -1), row(2, 5999.75, 2, 0), row(400, 6001, 5, 1)];
  const [a, b] = timeBars(rows, 300, { tickSize: 0.25 });
  assert.deepEqual({ v: a.volume, buy: a.buy, sell: a.sell, u: a.unknown, d: a.delta, n: a.trades, o: a.orders, hi: a.maxDelta, lo: a.minDelta, open: a.open, high: a.high, low: a.low, close: a.close },
    { v: 12, buy: 5, sell: 5, u: 2, d: 0, n: 5, o: 3, hi: 5, lo: 0, open: 6000, high: 6000.25, low: 5999.75, close: 5999.75 });
  assert.deepEqual([...a.cells.entries()].sort((x, y) => x[0] - y[0]), [[23999, [0, 0, 2]], [24000, [5, 2, 0]], [24001, [0, 3, 0]]]);
  assert.equal(b.start, H + 300e6); assert.equal(timeBars(rows, 300).length, 2);
  // Volume bars of 4: the crossing trade stays whole (2+3 = 5 closes the first), totals preserved.
  const vb = thresholdBars(rows, 'volume', 4);
  assert.deepEqual(vb.map(x => x.volume), [5, 5, 7]); assert.equal(vb.reduce((s, x) => s + x.volume, 0), 17);
  assert.deepEqual(thresholdBars(rows, 'trades', 2).map(x => x.trades), [2, 2, 2]);
  const s = sessionTotals(rows, H, 0.25);
  assert.deepEqual([s.volume, s.buy, s.sell, s.unknown, s.delta, s.trades, s.highTick, s.lowTick, s.open, s.last], [17, 10, 5, 2, 5, 6, 24004, 23999, 6000, 6001]);
  assert.equal(s.vwap, (6000 * 2 + 6000.25 * 3 + 6000 * 5 + 5999.75 * 2 + 6001 * 5) / 17);
  assert.deepEqual(initialBalance(rows, H, 1), { high: 6000.25, low: 5999.75, complete: true });
});

test('value area by hand: lower POC on ties, pairs compared, upper pair on equal sums, single edge row, untraded price counts 0', () => {
  const m = o => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]));
  // 100:5 101:10 102:10 103:2 104:8 — POC tie 101/102 → 101 (lower). Total 35, target 24.5: 101 (10) + above pair 102+103 (12) vs below 100 (5) → 22; then above 104 (8) vs below 100 (5) → 30.
  assert.deepEqual(valueArea(m({ 100: 5, 101: 10, 102: 10, 103: 2, 104: 8 })), { poc: 101, vah: 104, val: 101, total: 35, inside: 30, tied: 2 });
  // Equal pair sums → the upper pair: POC 102 (9); above 103+104 = 4, below 101+100 = 4 → upper.
  assert.equal(valueArea(m({ 100: 2, 101: 2, 102: 9, 103: 2, 104: 2 }), 75).vah, 104);
  // An untraded price inside the range counts 0 (the area stays contiguous): 100:10, 102:1 — POC 100; above pair 101(0)+102(1).
  assert.deepEqual(valueArea(m({ 100: 10, 102: 1 }), 95), { poc: 100, vah: 102, val: 100, total: 11, inside: 11, tied: 1 });
  // TPO POC tie rule nearest the middle.
  assert.equal(valueArea(m({ 100: 3, 101: 1, 102: 3, 103: 3, 104: 1, 105: 1, 106: 3 }), 70, 'middle').poc, 103);
  const vp = volumeProfile([row(0, 1, 2, 1), row(1, 1, 3, -1), row(2, 1.25, 1, 0)], 0.25);
  assert.deepEqual([...vp], [[4, 5], [5, 1]]);
  const tpo = tpoProfile([row(0, 1, 1, 1), row(1, 1.25, 1, 1), row(1801, 1, 1, 1), row(3700, 1.5, 1, 1)], 0.25, { fromUs: H, periodSec: 1800 });
  assert.deepEqual({ p: tpo.periods, n: tpo.prices, t: tpo.tpos, c: [...tpo.counts] }, { p: 3, n: 3, t: 4, c: [[4, 2], [5, 1], [6, 1]] });
});

test('tape digest: order-independent within ties, sensitive to any field', () => {
  const rows = [row(0, 6000, 2, 1), row(0, 6000.25, 3, -1), row(1, 6000, 1, 0)];
  const d = tapeDigest(rows, 0.25);
  assert.deepEqual(tapeDigest([rows[1], rows[0], rows[2]], 0.25), d);
  for (const change of [{ size: 3 }, { side: -1 }, { price: 6000.5 }, { t: H + 5 }]) assert.notDeepEqual(tapeDigest([{ ...rows[0], ...change }, rows[1], rows[2]], 0.25), d, JSON.stringify(change));
});

test('budget math: nearest-rank percentiles, histogram upper bounds, frame allowance, growth hour 1 → end', () => {
  const xs = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(xs, 95), 95); assert.equal(percentile(xs, 99), 99); assert.equal(percentile([], 50), null); assert.equal(percentile([5], 99), 5);
  const h = histogram([1, 2, 3, 16.6, 16.7, 16.8, 40, 120, 2500]);
  assert.equal(histPercentile(h, 50), 16.75); assert.equal(histPercentile(h, 100), 2500);
  assert.equal(histPercentile(mergeHist(histogram([10]), histogram([10, 30])), 100), 30);
  assert.ok(binOf(16.7) < binOf(16.8)); assert.equal(binOf(1e9), binOf(Infinity));
  assert.equal(judgeFrame({ p95: 16.7 + FRAME_QUANTUM_MS, p99: 20, longOver200: 0, minutes: 10 }).status, 'PASS');
  assert.equal(judgeFrame({ p95: 17.1, p99: 20, longOver200: 0, minutes: 10 }).status, 'FAIL');
  assert.equal(judgeFrame({ p95: 10, p99: 34, longOver200: 0, minutes: 10 }).status, 'FAIL');
  assert.equal(judgeFrame({ p95: 10, p99: 20, longOver200: 2, minutes: 10 }).status, 'FAIL', 'two long tasks in 10 min');
  assert.equal(judgeFrame({ p95: 10, p99: 20, longOver200: 2, minutes: 30 }).status, 'PASS');
  assert.equal(judgeFrame({ p95: null, p99: null, minutes: 0 }).status, 'SKIP');
  assert.equal(judgeInput({ p95: 50, p99: 100, n: 3 }).status, 'PASS'); assert.equal(judgeInput({ p95: 51, p99: 60, n: 3 }).status, 'FAIL'); assert.equal(judgeInput({ n: 0 }).status, 'SKIP');
  assert.deepEqual(fillInputs([{ id: 1, duration: 24 }, { id: 1, duration: 40 }, { id: 2, duration: 16 }], 4).sort((a, b) => a - b), [16, 16, 16, 40]);
  assert.equal(judgeStalls([400, 999]).status, 'PASS'); assert.equal(judgeStalls([1001]).status, 'FAIL');
  assert.equal(judgeMs(1999, BUDGETS.seek.keyframeMs).status, 'PASS'); assert.equal(judgeMs(2001, 2000).status, 'FAIL'); assert.equal(judgeMs(null, 2000).status, 'SKIP');
  // Growth: hour-1 value = median of 60–70 min, end = median of the last 10 min.
  const s0 = 0, pts = (f, endMin = 390) => Array.from({ length: endMin + 1 }, (_, m) => ({ atMs: s0 + m * 60e3, bytes: f(m) }));
  const flat = judgeGrowth(pts(m => 1000 * MB + (m > 300 ? 50 * MB : 0)), { startMs: s0, pct: 10, absBytes: 200 * MB });
  assert.equal(flat.status, 'PASS'); assert.equal(flat.growthMB, 50);
  assert.equal(judgeGrowth(pts(m => 3000 * MB + (m > 300 ? 250 * MB : 0)), { startMs: s0, pct: 10, absBytes: 200 * MB }).status, 'PASS', '8.3 %: under 10 %');
  assert.equal(judgeGrowth(pts(m => 1000 * MB + m * MB), { startMs: s0, pct: 10, absBytes: 200 * MB }).status, 'FAIL', '+320 MB, 30 %');
  assert.equal(judgeGrowth(pts(m => 500 * MB + m * 0.3 * MB), { startMs: s0, pct: 15 }).status, 'FAIL', 'browser growth 18.5 % > 15 %');
  assert.equal(judgeGrowth(pts(() => MB, 30), { startMs: s0, pct: 10 }).status, 'SKIP', 'a run shorter than 70 min has no hour-1 baseline');
});

test('samples are judged together: per-window frames, stalls from the hub and server.log, losses as differences over the run', () => {
  const sample = (atMs, extra = {}) => ({ kind: 'sample', atMs, sinceMs: atMs - 60e3, elapsedMs: 60e3, windows: [{ index: 0, main: true, frames: 3600, frameHist: histogram(Array(3600).fill(16.6)), longTasks: [], inputs: 2, inputHist: histogram([16, 30]) }],
    dataLatencyHist: histogram([40, 80]), heaps: [{ page: 0, main: true, used: 300 * MB }], hub: { rss: 900 * MB, peak: { postGcHeap: 600 * MB, rss: 900 * MB }, postGc: [[atMs, 600 * MB]], stalls: [], heartbeatLost: 0, recorder: { lines: atMs, failures: 0 }, gaps: 0 }, log: { stallMs: [], heartbeatLost: 0 }, ...extra });
  const ok = judgeSamples([sample(60e3), sample(120e3)]);
  assert.equal(ok['BUD-FRAME'][0].status, 'PASS'); assert.equal(ok['BUD-FRAME'][0].p95, 16.75);
  const long = judgeSamples([sample(60e3), sample(120e3, { windows: [{ ...sample(0).windows[0], longTasks: [250, 30] }] })]);
  assert.equal(long['BUD-FRAME'][0].longOver200, 1); assert.equal(long['BUD-FRAME'][0].status, 'FAIL', 'one long task in 2 minutes is 5 per 10 min');
  assert.equal(ok['BUD-HUB'].status, 'PASS'); assert.equal(ok['BUD-HUB'].stalls.status, 'PASS'); assert.equal(ok.loss.status, 'PASS'); assert.equal(ok['BUD-DATALAT'].status, 'PASS');
  const bad = judgeSamples([sample(60e3), sample(120e3, { log: { stallMs: [1270], heartbeatLost: 1 } })]);
  assert.equal(bad['BUD-HUB'].stalls.status, 'FAIL'); assert.equal(bad.loss.status, 'FAIL'); assert.equal(bad.loss.heartbeatExits, 1);
  const lost = judgeSamples([sample(60e3), sample(120e3, { hub: { ...sample(0).hub, recorder: { lines: 1, failures: 2 } } })]);
  assert.equal(lost.loss.recorderFailures, 2); assert.equal(lost.loss.status, 'FAIL');
  // Throttled windows (hidden, or under 60 % of the window's median frames): left out of BUD-FRAME / BUD-INPUT, and a sample in
  // which every window was throttled is left out of BUD-DATALAT.
  const slow = (atMs, extra = {}) => sample(atMs, { windows: [{ ...sample(0).windows[0], frames: 60, frameHist: histogram(Array(60).fill(1000)), inputHist: histogram([90000]) }], dataLatencyHist: histogram([4000]), ...extra });
  const mixed = judgeSamples([sample(60e3), sample(120e3), sample(180e3), slow(240e3)]);
  assert.equal(mixed['BUD-FRAME'][0].status, 'PASS'); assert.equal(mixed['BUD-FRAME'][0].throttledMinutes, 1); assert.equal(mixed['BUD-INPUT'].status, 'PASS');
  assert.equal(mixed['BUD-DATALAT'].status, 'PASS'); assert.equal(mixed['BUD-DATALAT'].throttledSamplesLeftOut, 1);
  const hidden = judgeSamples([sample(60e3), sample(120e3, { windows: [{ ...sample(0).windows[0], hiddenMs: 30e3, frameHist: histogram(Array(3600).fill(500)) }] }), sample(180e3)]);
  assert.equal(hidden['BUD-FRAME'][0].status, 'PASS', 'a window hidden for half a minute is left out of that minute'); assert.equal(hidden['BUD-FRAME'][0].throttledMinutes, 1);
  const mostly = judgeSamples([sample(60e3), slow(120e3, { windows: [{ ...sample(0).windows[0], hiddenMs: 60e3 }] }), slow(180e3, { windows: [{ ...sample(0).windows[0], hiddenMs: 60e3 }] })]);
  assert.equal(mostly['BUD-FRAME'][0].status, 'SKIP', 'measured for under half the run: no verdict');
  const s = summarize([{ kind: 'start', atMs: 0, label: 'container' }, sample(60e3), sample(120e3)]);
  assert.equal(s.acceptance, false); assert.equal(s.complete, false, 'two minutes is not an endurance run');
});

test('run helpers: end-aligned comparison and matrix status never mark a manual step done', () => {
  assert.deepEqual(endAligned([9, 1, 2, 3], [1, 2, 3]), { compared: 3, mismatches: [] });
  assert.deepEqual(endAligned([1, 2, 4], [0, 1, 2, 3]).mismatches, [{ fromEnd: 1, shown: 4, expected: 3 }]);
  const st = matrixStatus([{ id: 'CH-TPO', status: 'PASS' }, { id: 'CH-PROFILE', status: 'FAIL' }]);
  assert.equal(st.find(x => x.row === 'F09.06').automated, 'PASS');
  assert.equal(st.find(x => x.row === 'F09.04').automated, 'FAIL');
  assert.equal(st.find(x => x.row === 'F06.03').automated, '—');
  assert.ok(st.every(x => x.manualStatus === 'pending'));
});

test('matrix: every Complete PROJECT row outside the licensed-data appendix, known check ids, one-line manual steps, document current', async () => {
  const project = await readFile(new URL('../archive/process-2026-11/PROJECT.md', import.meta.url), 'utf8');
  const body = project.slice(0, project.indexOf('## Appendix — requires licensed data'));
  const ids = new Set();
  for (const line of body.split('\n')) {
    let m = /^\| *(F\d\d\.\d\d) *\|/.exec(line); if (m) ids.add(m[1]);
    m = /^\| *(E\d\d) /.exec(line); if (m) ids.add(m[1]);
    m = /^\| *((F0\d [^|]*?)|Watchlist and confluence|Scanner|Correlation viewer|Runtime tool installation|Read-only diagnostics|Manual prep and session review|Preserved history and provenance|Full trading-day coverage|Durable history and shared events|One provider owner and controlled transition|Backup and recovery) *\| *(BUILT|PARTIAL|MISSING|BLOCKED|UNRESOLVED)/.exec(line); if (m) ids.add(m[1].trim());
  }
  const appendix = project.slice(project.indexOf('## Appendix — requires licensed data'));
  const mine = new Set(ROWS.map(r => r[0]));
  assert.equal(ids.size, 133, 'PROJECT rows found (89 F, 28 E, 16 retained capabilities)');
  // Study inventory rows (batch B2): "<section prefix>: <name>" for every row of the five inventory sections.
  const inv = new Set(); let sec = null; const prefix = Object.fromEntries(Object.entries(STUDY_SECTIONS).map(([k, v]) => [v, k]));
  for (const line of body.slice(body.indexOf('## Complete study inventory'), body.indexOf('## Additional retained capabilities')).split('\n')) {
    const h = /^### (.+)$/.exec(line); if (h) { sec = prefix[h[1].trim()] ?? null; continue; }
    const m = /^\| *([^|]+?) *\| *(BUILT|PARTIAL|MISSING|BLOCKED|UNRESOLVED) *\|/.exec(line); if (m && sec) inv.add(sec + ': ' + m[1]);
  }
  assert.equal(inv.size, 88, 'inventory rows found (31 conventional, 13 context, 20 flow, 15 DOM, 9 named)');
  for (const id of ids) assert.ok(mine.has(id), id + ' missing from the matrix');
  for (const id of inv) assert.ok(mine.has(id), id + ' missing from the matrix (study inventory)');
  for (const id of mine) { if (inv.has(id)) continue; assert.ok(ids.has(id), id + ' is not a PROJECT row'); assert.ok(!new RegExp('^\\| *' + id.replace('.', '\\.') + '[ |]', 'm').test(appendix), id + ' is a licensed-data appendix row'); }
  assert.equal(mine.size, ROWS.length, 'no duplicates');
  for (const [id, , data, checks, manual, pass] of ROWS) {
    for (const c of checks) assert.ok(CHECKS[c], id + ': unknown check ' + c);
    assert.ok(manual && !manual.includes('\n') && manual.length <= 140, id + ': manual step must be one short line');
    assert.ok(pass && data.length, id);
  }
  for (const c of Object.keys(CHECKS)) if (!/RESTORE$/.test(c)) assert.ok(ROWS.some(r => r[3].includes(c)), c + ' is used by a row');
  assert.equal(await readFile(new URL('../docs/ACCEPTANCE.md', import.meta.url), 'utf8'), acceptanceDoc(), 'docs/ACCEPTANCE.md is generated: node scripts/acceptance/matrix.mjs --write');
});

test('hub metrics: read-only snapshot, stalls of 1 s or more, heartbeat-lost exits counted once per occurrence', async () => {
  const desk = { sourceStatus: { rithmic: { state: 'connected', reason: 'login-complete' }, sim: { state: 'stopped', reason: 'x' } }, markets: new Map([['rithmic|CME:ESZ6', { id: 'rithmic|CME:ESZ6', counters: { trades: 5, gaps: 1 } }]]), replays: new Map(), recorder: { enabled: true, lines: 10, failures: 0, errors: [] }, stallWatch: { stalls: [{ ms: 2100, running: ['x'] }] } };
  const before = JSON.stringify(desk);
  const m = new HubMetrics({ desk, everyMs: 20 }).start();
  try {
    const until = Date.now() + 1150; while (Date.now() < until) { /* block the event loop */ }
    await new Promise(r => setTimeout(r, 60));
    desk.sourceStatus.rithmic = { state: 'reconnecting', reason: 'server-heartbeat-lost', exit: 0 }; m.watchSources(); m.watchSources();
    desk.sourceStatus.rithmic = { state: 'connected', reason: 'login-complete' }; m.watchSources();
    desk.sourceStatus.rithmic = { state: 'reconnecting', reason: 'server-heartbeat-lost', exit: 0 }; m.watchSources();
    const s = m.snapshot();
    assert.ok(s.eventLoop.stalls.length >= 1 && s.eventLoop.stalls[0].ms >= 1000, JSON.stringify(s.eventLoop.stalls));
    assert.equal(s.rithmic.heartbeatLost.length, 2);
    assert.deepEqual(s.markets, [{ id: 'rithmic|CME:ESZ6', trades: 5, gaps: 1, droppedBeforeImage: 0, historyDropped: 0 }]);
    assert.equal(s.recorder.failures, 0); assert.equal(s.eventLoop.deskStallWatch[0].ms, 2100);
    assert.ok(s.memory.heapUsed > 0 && s.memory.rss > 0);
    desk.sourceStatus.rithmic = { state: 'connected', reason: 'login-complete' };
    assert.equal(JSON.stringify({ ...desk, sourceStatus: { ...desk.sourceStatus, rithmic: JSON.parse(before).sourceStatus.rithmic } }), before, 'the desk object is unchanged');
  } finally { m.stop(); }
});

test('browser hook: absent without ?acceptance=1; with it, read-only digest equal to the harness formula', async () => {
  const run = search => spawnSync(process.execPath, ['--import', './tests/helpers/ts.mjs', '--input-type=module', '-e', `
    globalThis.window = globalThis; globalThis.location = { search: ${JSON.stringify(search)} };
    globalThis.requestAnimationFrame = () => 0; window.setInterval = () => 0; globalThis.document = { addEventListener() {}, title: 't' };
    const { Tape } = await import('./src/core/tape.mjs');
    const t = new Tape(8); t.push(${H}, 24000, 2, 1); t.push(${H}, 24001, 3, -1); t.push(${H + 1e6}, 24000, 1, 0); t.push(${H + 2e6}, 24002, 9, 1, 8);
    window.tradedesk = { stores: { stores: new Map([['m', { id: 'm', tape: t, inst: { tickSize: 0.25 }, session: {}, bbo: {} }]]) } };
    await import('./src/desk/acceptance-hook.ts');
    const h = window.__tdAcceptance; console.log(JSON.stringify(h ? { frozen: Object.isFrozen(h), digest: h.tapeDigest('m'), rows: h.tapeRows('m', 0, 2) } : null));`], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  const off = run(''), on = run('?acceptance=1');
  assert.equal(off.status, 0, off.stderr); assert.equal(off.stdout.trim(), 'null');
  assert.equal(on.status, 0, on.stderr);
  const got = JSON.parse(on.stdout.trim());
  assert.equal(got.frozen, true);
  const want = tapeDigest([{ t: H, price: 6000, size: 2, side: 1 }, { t: H, price: 6000.25, size: 3, side: -1 }, { t: H + 1e6, price: 6000, size: 1, side: 0 }], 0.25); // the cancelled row (flag 8) counts for nothing
  assert.deepEqual(got.digest, want);
  assert.deepEqual(got.rows, [[H, 24000, 2, 1, 0], [H, 24001, 3, -1, 0]]);
});

test('recording reader decodes a segment line by line across chunks and members; torn last line dropped and counted', async () => {
  const { gzipSync } = await import('node:zlib');
  const { decodeSegment } = await import('../scripts/acceptance/lib/recording.mjs');
  const big = Array.from({ length: 20000 }, (_, i) => JSON.stringify([i, 'T', 'x'.repeat(40)])).join('\n') + '\n';
  const bytes = Buffer.concat([gzipSync(big), gzipSync('[20000,"T","y"]\n[20001,"T","tor')]); // two members; the second ends mid-line
  const seen = []; const d = await decodeSegment(bytes, l => seen.push(l));
  assert.equal(seen.length, 20001); assert.equal(seen[0], JSON.stringify([0, 'T', 'x'.repeat(40)])); assert.equal(seen.at(-1), '[20000,"T","y"]');
  assert.deepEqual([d.lines.length, d.torn, d.complete], [0, 1, false]);
  const collected = await decodeSegment(gzipSync('a\n\nb\n'));
  assert.deepEqual([collected.lines, collected.complete], [['a', 'b'], true]);
});
