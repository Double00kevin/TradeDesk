// Chart acceptance, second batch (scripts/acceptance/checks/charts2.mjs, acceptance/charts2): the independent expected side,
// hand-worked from the documented rules (docs/CHART.md, docs/STUDIES.md, docs/DEFINITIONS.md #charts2-acceptance,
// docs/PATTERN.md, docs/SCANNER.md, docs/LIVE_PROTOCOL.md), and the suite's registration in the matrix. No desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zoneTime } from '../scripts/acceptance/lib/expect.mjs';
import { tradingDateOf, perMinute, periodBars, deltaBars, rollingVwap, envelope, sessionMarks, sessionLevelsOf, nakedPoc, paceEvents, orderRows, orderDelta, icebergBooked, compactCount, sampleWindow, decodePng, rgbOf, blend, close } from '../scripts/acceptance/lib/expect-charts2.mjs';
import { CHARTS2_CHECKS, CHARTS2_IDS, charts2Checks, pert } from '../scripts/acceptance/checks/charts2.mjs';
import { CHECK_ORDER } from '../scripts/acceptance/checks/charts.mjs';
import { ROWS, CHECKS } from '../scripts/acceptance/matrix.mjs';
import { makeFixture } from '../scripts/acceptance/make-fixture.mjs';

const CT = (y, m, d, h, mi = 0, s = 0) => zoneTime({ y, m, d, h, mi, s });
const row = (t, price, size, side) => ({ t, srcT: t, price, size, side });

test('trading dates and day / week / month bars: the 17:00 CT session counts toward the next day; starts at 00:00 CT', () => {
  assert.equal(tradingDateOf(CT(2026, 10, 11, 18)), '2026-10-12', 'Sunday 18:00 CT belongs to Monday');
  assert.equal(tradingDateOf(CT(2026, 10, 9, 13)), '2026-10-09');
  assert.equal(tradingDateOf(CT(2026, 10, 8, 17)), '2026-10-09', 'Thursday 17:00 CT opens Friday');
  const rows = [row(CT(2026, 10, 9, 9), 6500, 2, 1), row(CT(2026, 10, 9, 10), 6501, 3, -1), row(CT(2026, 10, 11, 18), 6499.5, 1, 1), row(CT(2026, 10, 12, 9), 6502, 4, 0)];
  const day = periodBars(rows, 0.25, 'day');
  assert.deepEqual(day.map(b => [b.date, b.start, b.open, b.high, b.low, b.close, b.volume, b.buy, b.sell, b.trades]), [
    ['2026-10-09', CT(2026, 10, 9, 0), 26000, 26004, 26000, 26004, 5, 2, 3, 2],
    ['2026-10-12', CT(2026, 10, 12, 0), 25998, 26008, 25998, 26008, 5, 1, 0, 2]]);
  assert.deepEqual(periodBars(rows, 0.25, 'week').map(b => [b.date, b.volume]), [['2026-10-05', 5], ['2026-10-12', 5]], 'weeks start Monday');
  assert.deepEqual(periodBars(rows, 0.25, 'month').map(b => [b.date, b.volume, b.start]), [['2026-10-01', 10, CT(2026, 10, 1, 0)]]);
  let calls = 0; const f = perMinute(us => { calls++; return us; }); f(60e6 + 5); f(60e6 + 59e6); f(120e6); assert.equal(calls, 2, 'memoised per minute');
});

test('delta bars: closes once |buy − sell| reached N (checked before each trade), no trade split, overshoot, no-side volume kept', () => {
  const t0 = 1e15, r = (k, size, side) => row(t0 + k, 100 + k * 0.25, size, side);
  const bars = deltaBars([r(0, 3, 1), r(1, 1, 0), r(2, 4, 1), r(3, 2, -1), r(4, 1, 1), r(5, 6, -1), r(6, 2, -1)], 0.25, 5);
  // bar 1: +3, (no side), +4 → |Δ| 7 ≥ 5: closed after the third trade (overshoot 2); bar 2: −2, +1, −6 → −7 (overshoot 2); bar 3: −2 (forming).
  assert.deepEqual(bars.map(b => [b.delta, b.volume, b.noSide, b.trades, b.overshoot]), [[7, 8, 1, 3, 2], [-7, 9, 0, 3, 2], [-2, 2, 0, 1, 0]]);
  assert.deepEqual(bars.map(b => [b.open, b.close]), [[400, 402], [403, 405], [406, 406]]);
});

test('rolling VWAP over (t − W, t] and percent envelopes', () => {
  const T = 1e15, rows = [row(T - 31 * 60e6, 100, 9, 1), row(T - 30 * 60e6, 100, 5, 1), row(T - 10e6, 101, 1, -1), row(T, 102, 2, 1)];
  const w = rollingVwap(rows, 1, T, 30 * 60e6); // the print exactly 30 min back is out (half-open window)
  assert.equal(w.volume, 3); assert.equal(w.vwap, (101 + 204) / 3);
  assert.ok(Math.abs(w.sigma - Math.sqrt((101 ** 2 + 2 * 102 ** 2) / 3 - w.vwap ** 2)) < 1e-12);
  assert.deepEqual(envelope({ vwap: 200, sigma: 4 }, 0.25, 'percent'), { upper: 200.5, lower: 199.5 });
  assert.deepEqual(envelope({ vwap: 200, sigma: 4 }, 2), { upper: 208, lower: 192 });
});

test('session marker, session levels, naked POC of the previous session', () => {
  const bars = [CT(2026, 10, 9, 12, 0), CT(2026, 10, 9, 15, 5), CT(2026, 10, 11, 17, 0), CT(2026, 10, 12, 8, 25), CT(2026, 10, 12, 8, 30), CT(2026, 10, 12, 15, 0)].map(start => ({ start }));
  assert.deepEqual(sessionMarks(bars).map(m => [m.index, m.kind, m.label]), [[1, 'rthClose', 'RTH close'], [2, 'eth', '2026-10-12'], [4, 'rthOpen', 'RTH'], [5, 'rthClose', 'RTH close']]);
  const prev = [row(1, 100, 1, 1), row(2, 103, 5, 1), row(3, 99, 2, -1), row(4, 101, 1, 1)], cur = [row(10, 100.5, 1, 1), row(11, 102, 1, 1), row(12, 103, 1, 1), row(13, 100, 1, 1)];
  assert.deepEqual(sessionLevelsOf(prev, cur, 0.5), { PDH: 206, PDL: 198, PDC: 202, Open: 201, SH: 206, SL: 200 });
  const n = nakedPoc(prev, cur, 0.5);
  assert.equal(n.poc, 206, 'the largest volume row'); assert.equal(n.touchedAt, 12, 'first later trade at exactly that price');
  assert.equal(nakedPoc(prev, cur.slice(0, 2), 0.5).touchedAt, null);
});

test('TD Pace & Pressure acceptance reading (DEFINITIONS #td-pace-acceptance): acceleration, slowdown, exhaustion', () => {
  const S = 1e6, t = 1e15 + 3600 * S, rows = [];
  const second = (s, parts) => parts.forEach(([price, size, side], k) => rows.push(row(s - S + (k + 1) * 1000, price, size, side)));
  for (let s = t - 2400 * S; s <= t - 20 * S; s += S) second(s, [[5000, 10, 1], [5000, 10, -1]]); // 20 contracts each second, balanced
  for (let s = t - 19 * S; s <= t - 10 * S; s += S) second(s, [[5000, 13, 1], [5000, 12, -1]]); // (t − 20, t − 10]: 250
  second(t - 9 * S, [[5009, 6, -1], [5010, 14, 1]]);
  for (let s = t - 8 * S; s <= t - 1 * S; s += S) second(s, [[5010, 11, 1], [5010, 5, -1], [5010, 1, 0], [5010, 3, -1]]); // 8 × (11 buy, 8 sell, 1 unknown)
  second(t, [[5010, 98, 1], [5011, 150, 1], [5012, 30, 1], [5010, 22, 0]]); // buy 278, unknown 22: in all buy 380 (5010: 200, 5011: 150, 5012: 30), sell 70, unknown 30
  for (let s = t + S; s <= t + 20 * S; s += S) second(s, [[5010, 10, 1], [5010, 10, -1]]);
  second(t + 40 * S, [[5010, 1, 1]]); // the data clock reaches t + 40
  const window = rows.filter(r => r.t > t - 10 * S && r.t <= t), by = side => window.filter(r => r.side === side).reduce((a, r) => a + r.size, 0);
  assert.deepEqual([by(1), by(-1), by(0)], [380, 70, 30], 'the definition\'s window');
  const { seconds, events } = paceEvents(rows, 1, rows[0].t - 1);
  const at = seconds.get(t); assert.equal(at.r, 48); assert.equal(at.b, 20); assert.equal(at.I, 2.4); assert.ok(Math.abs(at.P - 310 / 450) < 1e-12);
  assert.deepEqual(events.map(e => [e.kind, (e.t - t) / S, e.d, +e.I.toFixed(4)]), [['accel', 0, 1, 2.4], ['slowdown', 23, 1, 0.7], ['exhaustion', 23, 1, 0.7]]);
  assert.equal(events[0].extreme, 5012);
  assert.equal(seconds.get(t - S).I < 2, true, 'not one second earlier');
});

test('Deep Delta "Order" rows from D / T lines (DEFINITIONS #dd-order-acceptance)', () => {
  const k = 'CME:ESZ6', D = (recv, op, side, price, size, id, src) => [recv, 'D', k, op, side, price, size, id, '1', null, src, 'U'];
  const Tp = (recv, src, price, size, pid) => [recv, 'T', k, 'U', src, price, size, 'S', 'A9', pid, '', recv, 0, 0, 0];
  const recs = [
    D(5, 'N', 'B', 100, 10, 'old', 5), // before the feed
    D(20, 'N', 'B', 100, 7, 'b1', 20), D(21, 'C', 'B', 100, 4, 'b1', 21), D(22, 'N', 'A', 101, 5, 'a1', 22), // H7: (7 − 3) − 5 = −1
    Tp(30, 30, 100, 4, 'old'), D(31, 'C', 'B', 100, 6, 'old', 31), // 4 filled before the decrease 10 → 6: fill 4, pull 0
    D(40e6, 'C', 'B', 100, 2, 'old', 40e6), Tp(40.5e6, 40.5e6, 100, 4, 'old'), // decrease 6 → 2 (4), then a print of 4 0.5 s later: pull → fill
    D(50e6, 'N', 'A', 101, 5, 'a2', 50e6), D(51e6, 'C', 'A', 101, 8, 'a2', 51e6), // an increase 5 → 8 (3 added)
  ];
  const { rows } = orderRows(recs, 10, Infinity);
  assert.equal(orderDelta(rows, 0, 25, [0, 0]), -1, 'H7 validation');
  const dec = rows.filter(r => r.fill || r.pull);
  assert.deepEqual(dec.map(r => [r.t, r.fill, r.pull, r.size]), [[21, 0, 3, 7], [31, 4, 0, 10], [40e6, 4, 0, 6]]);
  assert.equal(orderDelta(rows, 26, 45e6, [0, 0]), 0, 'fills are not pulls');
  assert.equal(orderDelta(rows, 50e6, 52e6, [1, 5]), -3, 'the increase counts by the size added (3) in [1, 5)');
  assert.equal(orderDelta(rows, 51e6, 52e6, [5, 0]), 0, '… and not in [5, ∞)');
  assert.equal(orderDelta(rows, 51e6, 52e6, [5, 0], { increaseBy: 'new' }), -3, 'the other reading (new displayed size 8) differs');
});

test('MBO-derived iceberg booking (docs/PATTERN.md#mbo hand-worked example)', () => {
  const m = 60e6, bars = [0, 1, 2].map(k => ({ start: k * m, end: (k + 1) * m }));
  const sigs = [{ kind: 'iceberg', side: 1, hist: [[30e6, 3], [50e6, 7], [80e6, 10]] }, { kind: 'iceberg', side: -1, hist: [[150e6, 5]] }, { kind: 'sweep', side: -1, hist: [[70e6, 20]] }];
  assert.deepEqual(icebergBooked(sigs, bars, 2 * m), [7, 3, null], 'bars 0, 1 complete; 2 forming; B known after the last complete bar');
  assert.deepEqual(icebergBooked(sigs, bars, 3 * m), [7, 3, -5], 'with bar 2 complete');
  // A size history with a gap (histGap) makes the bar where a change inside it is booked unknown (PATTERN.md#mbo "Booking").
  const gap = [{ kind: 'iceberg', side: 1, hist: [[30e6, 3], [100e6, 9], [130e6, 12]], histGap: [50e6, 100e6] }];
  assert.deepEqual(icebergBooked(gap, bars, 3 * m), [3, null, 3], 'the change at 100 s (inside the gap) is booked in bar 1: unknown');
  assert.deepEqual(icebergBooked([{ ...gap[0], histGap: undefined }], bars, 3 * m), [3, 6, 3], 'the same history without a gap');
});

test('footprint compact numbers (docs/STUDIES.md#footprint "Numbers": 12,345 → 12.3K)', () => {
  assert.deepEqual([999, 1661, 9999, 10000, 12345, -12345, 1234567, 2.5e9].map(compactCount), ['999', '1661', '9999', '10.0K', '12.3K', '-12.3K', '1.23M', '2.50B']);
});

test('correlation window sampling: forward-filled last price per interval and the anchor', () => {
  const T = 1e15, a = [row(T - 200e6, 10, 1, 1), row(T - 90e6, 11, 1, 1), row(T, 12, 1, 1)], b = [row(T - 30e6, 20, 1, 1)];
  const w = sampleWindow([a, b], 60, 180); // intervals of 60 s from T − 180 s: [−180,−120) [−120,−60) [−60,0)
  assert.deepEqual(w.prices, [[10, 11, 11], [null, null, 20]]);
  assert.equal(w.anchor, 2); assert.equal(w.anchorUs, T - 60e6);
});

test('PNG decoding (all five row filters) and colour helpers', () => {
  const W = 3, H = 5, px = (x, y) => [(x * 70 + y * 13) & 255, (y * 50 + 7) & 255, (x * y * 31) & 255, 255 - x * 20];
  const raw = []; let prev = Array(W * 4).fill(0);
  for (let y = 0; y < H; y++) {
    const cur = []; for (let x = 0; x < W; x++) cur.push(...px(x, y));
    const f = y % 5; raw.push(f);
    for (let i = 0; i < cur.length; i++) {
      const a = i >= 4 ? cur[i - 4] : 0, b = prev[i], c = i >= 4 ? prev[i - 4] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c), pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw.push((cur[i] - [0, a, b, (a + b) >> 1, pr][f]) & 255);
    }
    prev = cur;
  }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(raw))), chunk('IEND', Buffer.alloc(0))]);
  const d = decodePng(png); assert.equal(d.width, W); assert.equal(d.height, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) assert.deepEqual([...d.rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)], px(x, y));
  assert.deepEqual(rgbOf('#13d813'), [19, 216, 19]); assert.deepEqual(rgbOf('#abc'), [170, 187, 204]); assert.deepEqual(rgbOf('rgba(1, 2, 3, 0.5)'), [1, 2, 3]);
  assert.deepEqual(blend([255, 0, 0], 0.5, [13, 13, 13]), [134, 7, 7]);
  assert.ok(close([10, 10, 10, 255], [12, 8, 10], 3)); assert.ok(!close([10, 10, 10], [14, 10, 10], 3));
});

test('suite registration: every charts2 check in the matrix (suite charts), used by a row, run before the drawing alert; self-test refused on the desk', () => {
  assert.deepEqual(Object.keys(CHARTS2_CHECKS).sort(), [...CHARTS2_IDS].sort());
  for (const id of CHARTS2_IDS) { assert.equal(CHECKS[id]?.suite, 'charts', id); assert.equal(CHECKS[id].script, 'run'); assert.ok(ROWS.some(r => r[3].includes(id)), id + ' used by a row'); }
  const names = CHECK_ORDER.map(f => f.name), fns = charts2Checks();
  assert.ok(fns.every(f => typeof f === 'function' && names.includes(f.name)));
  assert.ok(names.indexOf('reloadChecks') < names.indexOf('drawingAlert') && names.indexOf('closeTwoSession') > names.indexOf('twoSessionChecks'));
  for (const row of ['F06.01', 'F06.02', 'F06.07', 'F09.01', 'F10.02', 'F16.04', 'F17.05', 'F19.03', 'F19.06', 'Correlation viewer'])
    assert.ok(ROWS.find(r => r[0] === row)[3].some(c => CHARTS2_IDS.includes(c)), row + ' has a charts2 check');
  assert.throws(() => pert({ a: { perturbCharts: 'all' }, label: 'desk', report: {} }, 'CH-NAV'), /never on a desk run/);
  const S = { a: { perturbCharts: 'CH-NAV,LOOK-HTF' }, label: 'container', report: {} };
  assert.equal(pert(S, 'CH-NAV'), true); assert.equal(pert(S, 'CH-PERIODBARS'), false); assert.match(S.report.perturbedCharts, /CH-NAV, LOOK-HTF/);
});

test('fixture: an earlier session and extra instruments for the two-session and roll / FX checks', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-fx2-'));
  try {
    const r = await makeFixture({ runtime, minutes: 1, instruments: 1, rate: 2, extra: ['CME:ESH7'], prev: { day: '2026-10-09', from: '18:00', minutes: 1 } });
    assert.deepEqual(r.keys, ['CME:ESZ6', 'CME:ESH7']); assert.ok(r.prev && r.prev.startUs < r.startUs);
    assert.deepEqual((await readdir(join(runtime, 'live-store'))).sort(), ['2026-10-09', '2026-10-12']);
    assert.deepEqual((await readdir(join(runtime, 'live-store', '2026-10-09', 'sim'))).sort(), ['CME_ESH7', 'CME_ESZ6']);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
