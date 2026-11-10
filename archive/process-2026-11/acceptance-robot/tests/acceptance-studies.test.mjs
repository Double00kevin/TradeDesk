// Study-inventory acceptance suite (batch B2): the independent expected side (scripts/acceptance/lib/expect-studies.mjs and the
// suite's own helpers in scripts/acceptance/checks/studies.mjs) against hand-worked examples — the validation examples of
// docs/DEFINITIONS.md and docs/STUDIES.md, and small cases worked here by hand. Nothing here comes from desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EMA, RMA, SMA, STDEV, MA, conventional, pivotLevels, zigzagOf, swings, volumeSwingLib, volumeSwingTd, sessionImbalance, shiftCandle, fvgTd, barGaps, ratioHighlight, barPoc, cvdOf, imbalanceTracker,
  unfinished, marketStats, overlayChart, absoluteLevels, deltaPct, profileLevels, nodes, scanOf, wallThreshold, nearDepthOf, reloadSample, paceSeries, sprintSeries, heatGapIntervals, orderCount, divergenceTd, confluenceTd, median, onTradingDate, lastInBar } from '../scripts/acceptance/lib/expect-studies.mjs';
import { within, importantLevels, auctionGap, profileValues, developingLeg, stopSpotterOf, cvdBand, devPoc, GROUP_CHECKS, conventionalCases, sessionCases } from '../scripts/acceptance/checks/studies.mjs';
import { STUDY_CHECKS, STUDY_ROWS, STUDY_ROW_CHECKS } from '../scripts/acceptance/study-matrix.mjs';
import { CHECKS, ROWS } from '../scripts/acceptance/matrix.mjs';
import { zoneTime, sessionStartUs } from '../scripts/acceptance/lib/expect.mjs';

const close = (a, b, e = 1e-9) => assert.ok(a != null && Math.abs(a - b) <= e, a + ' ≠ ' + b);
const bar = (o, h, l, c, extra = {}) => ({ open: o, high: h, low: l, close: c, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 1, delta: 0, cells: new Map(), ...extra });
const cells = rows => new Map(rows.map(([k, bid, ask, none = 0]) => [k, [bid, ask, none]]));
const one = () => 0; // one session

test('averages: EMA seeded with the first value and reported from the n-th; Wilder seeded by the SMA; a null ends a run', () => {
  assert.deepEqual(EMA([1, 2, 3, 4], 3), [null, null, 2.25, 3.125]); // k = 0.5: 1, 1.5, 2.25, 3.125
  assert.deepEqual(RMA([1, 2, 3, 6], 3), [null, null, 2, 3.3333333333333335]); // (1+2+3)/3, then (2·2 + 6)/3
  assert.deepEqual(SMA([1, 2, null, 4, 5], 2), [null, 1.5, null, null, 4.5]);
  close(STDEV([1, 2, 3, 4], 4)[3], Math.sqrt(1.25)); close(STDEV([1, 2, 3, 4], 4, true)[3], Math.sqrt(5 / 3));
  // DEMA 2: E1 = [_, 1.5→…]; values from bar 2(n−1)
  const d = MA([1, 2, 3, 4, 5], 2, 'dema'); assert.equal(d[1], null); assert.ok(d[2] != null);
  // VWMA 2 of closes 10, 20 with volumes 1, 3 → (10 + 60) / 4
  close(MA([10, 20], 2, 'vwma', [{ volume: 1 }, { volume: 3 }])[1], 17.5);
});

test('RSI, linear regression, Aroon, CCI, Momentum / ROC by hand', () => {
  const B = [1, 2, 3, 2].map(c => bar(c, c, c, c));
  assert.deepEqual(conventional('rsi', B, { length: 2 }).rsi, [null, null, 100, 50]); // G 1, L 0; then G 0.5, L 0.5
  assert.deepEqual(conventional('rsi', [1, 1, 1].map(c => bar(c, c, c, c)), { length: 2 }).rsi, [null, null, 50]); // no gains, no losses
  const lr = conventional('linreg', [1, 3, 5].map(c => bar(c, c, c, c)), { length: 3 }); close(lr.value[2], 5); close(lr.slope[2], 2);
  const ar = conventional('aroon', [bar(0, 1, 0, 0), bar(0, 3, 0, 0), bar(0, 2, 0, 0)], { length: 2 }); assert.equal(ar.up[2], 50); // highest 1 bar ago
  const mo = conventional('momentum', [10, 12, 15].map(c => bar(c, c, c, c)), { length: 2 }); assert.equal(mo.mom[2], 5);
  close(conventional('roc', [10, 12, 15].map(c => bar(c, c, c, c)), { length: 2 }).roc[2], 50);
  // CCI 3 of typical prices 1, 2, 3: SMA 2, mean |dev| 2/3 → (3 − 2) / (0.015 × 2/3) = 100
  close(conventional('cci', [1, 2, 3].map(c => bar(c, c, c, c)), { length: 3 }).cci[2], 100);
});

test('Pivot Points: classic, Fibonacci, Camarilla, Woodie of H 110, L 100, C 105', () => {
  assert.deepEqual(pivotLevels(110, 100, 105), { p: 105, r1: 110, r2: 115, r3: 120, s1: 100, s2: 95, s3: 90 });
  const f = pivotLevels(110, 100, 105, 'fibonacci'); close(f.r1, 108.82); close(f.s2, 98.82); close(f.r3, 115);
  const c = pivotLevels(110, 100, 105, 'camarilla'); close(c.r1, 105 + 11 / 12); close(c.s3, 105 - 2.75);
  const w = pivotLevels(110, 100, 105, 'woodie'); close(w.p, 105); close(w.r2, 115);
});

test('Inverse Cyber Cycle two lines: α 0.07 is the single line bar for bar; the cross at the sign change', () => {
  const B = Array.from({ length: 60 }, (_, i) => { const c = 100 + Math.round(10 * Math.sin(i / 4)); return bar(c, c + 1, c - 1, c); });
  const one1 = conventional('icycle', B, {}, { tickSize: 0.25 }).icycle, two = conventional('icycle2', B, { lengthA: 2 / 0.07 - 1, lengthB: 28 }, { tickSize: 0.25 });
  one1.forEach((v, i) => v == null ? assert.equal(two.a[i], null) : close(two.a[i], v, 1e-9));
  assert.equal(one1[1], null); assert.ok(one1[2] != null, 'first value at the third bar of a run');
  for (let i = 1; i < B.length; i++) if (two.signal[i]) assert.notEqual(Math.sign(two.a[i] - two.b[i]), Math.sign(two.a[i - 1] - two.b[i - 1]));
});

test('E04 / Volume Swing: DEFINITIONS example (reversal 4; leg b2–b3 = 800, 7 ticks, 114.29 per tick; developing before b4)', () => {
  const B = [[10, 8], [14, 11], [13, 9], [12, 7], [12, 10]].map(([h, l], i) => bar(l, h, l, l, { volume: [100, 200, 300, 500, 50][i], buy: 1, sell: 0, delta: 1 }));
  const z = zigzagOf(B, 4); assert.deepEqual(z.pivots.slice(1).map(p => [p.kind, p.index, p.at]), [['high', 1, 2], ['low', 3, 4]]);
  const v = volumeSwingTd(B, 4); assert.equal(v.lastVolume[4], 800); assert.equal(v.lastTicks[4], 7); close(v.lastPerTick[4], 800 / 7);
  assert.equal(v.legVolume[3], 800, 'before b4 completes, b2–b3 are the developing leg'); assert.equal(volumeSwingLib(B, 4).lastLeg[4], 800);
  B.forEach((b, i) => { b.cells = cells([[b.low, 0, b.volume]]); void i; });
  assert.equal(developingLeg(B, 4).POC[3], 7); // b2 9 (300) vs b3 7 (500)
  assert.equal(developingLeg(B, 4).POC[4], 10); // after b3's swing is confirmed: b4 only
});

test('Swing Point 2/2 (DEFINITIONS): highs 10, 12, 15, 13, 11 → swing high at bar 2 known at bar 4; equal highs none', () => {
  const B = [10, 12, 15, 13, 11].map(h => bar(h - 1, h, h - 5, h - 1));
  const s = swings(B, 2, 2); assert.deepEqual(s.high, [null, null, null, null, 15]); assert.equal(s.provHigh[3], 15, 'provisional before confirmation');
  assert.deepEqual(swings([10, 12, 15, 15, 11].map(h => bar(h - 1, h, h - 5, h - 1)), 2, 2).high.at(-1), null);
});

test('Session Imbalance, Shift Candle, FVG, bar Gap Detector: DEFINITIONS examples', () => {
  const si = sessionImbalance([bar(0, 0, 0, 0, { buy: 1, sell: 1, cells: cells([[5000, 400, 300], [5001, 100, 1350], [5002, 120, 500], [5003, 90, 420]]) })], one, {});
  assert.equal(si.buyRows[0], 3); assert.equal(si.stackedBuy[0], 1); close(si.ratio[0], 1860 / 3280);
  const down = d => bar(10, 11, 8, 9, { delta: d, buy: 1, sell: 1 }), run = [down(-200), down(-150), down(-250)];
  const prevHigh = run[2].high; // 11
  assert.equal(shiftCandle([...run, bar(9, 13, 9, 12, { delta: 320, buy: 1, sell: 1 })]).signal[3], 1); void prevHigh;
  assert.equal(shiftCandle([...run, bar(9, 13, 9, 12, { delta: 290, buy: 1, sell: 1 })]).signal[3], 0);
  const f = fvgTd([bar(96, 100, 95, 99), bar(99, 108, 99, 107), bar(105, 112, 104, 110), bar(105, 106, 102, 103), bar(103, 104, 100, 101)]);
  assert.deepEqual([f.bullBottom[2], f.bullTop[2], f.mitigated[3], f.count[4]], [100, 104, 1, 0]);
  const g = barGaps([bar(5000, 5005, 5000, 5004), bar(5008, 5010, 5007, 5009), bar(5008, 5009, 5006, 5007), bar(5006, 5007, 5005, 5005)]);
  assert.deepEqual([g.upBottom[1], g.upTop[1], g.upTop[2], g.remaining[2], g.count[3]], [5005, 5007, 5006, 50, 0]);
});

test('register studies: Ratio Highlight, Bar POC, Delta Bar / CVD, Imbalance Tracker, Unfinished Auction (DEFINITIONS examples)', () => {
  const rb = bar(102, 104, 100, 103, { buy: 1, sell: 1, cells: cells([[100, 30, 5], [101, 60, 20], [103, 10, 40], [104, 2, 8]]) });
  const r = ratioHighlight([rb]); close(r.bottom[0], 0.5); close(r.top[0], 0.2); assert.equal(ratioHighlight([rb], 50).top[0], null);
  const pb = bar(100, 102, 100, 102, { buy: 1, sell: 1, cells: cells([[100, 10, 20], [101, 25, 5], [102, 3, 4]]) });
  assert.deepEqual(['low', 'high', 'close'].map(t => barPoc([pb], 'volume', t)[0]), [100, 101, 101]);
  assert.deepEqual(['bid', 'ask', 'delta'].map(b => barPoc([pb], b)[0]), [101, 100, 101]);
  const D = [50, -20, 30, 10].map((d, i) => ({ start: i < 3 ? 0 : 1, delta: d, buy: 1, sell: 1, trades: 1 })), key = us => us;
  assert.deepEqual(cvdOf(D, key), [50, 30, 60, 10]); assert.deepEqual(cvdOf(D, () => 0), [50, 30, 60, 70]); assert.deepEqual(cvdOf(D, key, 'delta'), [50, -20, 30, 10]);
  const band = cvdBand([{ start: 0, delta: 10, buy: 1, sell: 1, trades: 1, maxDelta: 60, minDelta: -5 }], () => 0); assert.deepEqual([band.high[0], band.low[0]], [60, -5]);
  const it = [bar(101, 103, 100, 102, { buy: 1, sell: 1, cells: cells([[100, 10, 0], [101, 10, 40], [102, 10, 40], [103, 5, 40]]) }), bar(110, 115, 110, 112, { buy: 1, sell: 1 }), bar(103, 104, 102, 103, { buy: 1, sell: 1 })];
  assert.deepEqual(imbalanceTracker(it, {}).open, [1, 1, 0]); assert.deepEqual(imbalanceTracker(it, { side: 'sell' }).open, [0, 0, 0]);
  const ua = [bar(100, 105, 101, 104, { cells: cells([[105, 3, 2], [101, 1, 0]]) }), bar(104, 106, 103, 105, { cells: cells([[106, 0, 1]]) })];
  assert.deepEqual(unfinished(ua, 1).openHighs, [1, 0]); assert.deepEqual(unfinished(ua, 3).openHighs, [0, 0]); assert.equal(unfinished(ua, 1).openLows[0], 0);
});

test('Market Statistics, Overlay Chart, Absolute Levels, Delta %, Profile Values (DEFINITIONS examples)', () => {
  const m = marketStats([{ start: 0, lastT: 30e6, volume: 100, buy: 60, sell: 30, unknown: 10, trades: 20 }, { start: 60e6, lastT: 120e6, volume: 50, buy: 10, sell: 40, unknown: 0, trades: 10 }], () => 0);
  assert.deepEqual([m[0].volRate, m[0].delta, m[0].deltaPct, m[0].buySell, m[0].unknownPct], [200, 30, 30, 2, 10]);
  assert.deepEqual([m[1].volRate, m[1].delta, m[1].deltaPct, m[1].buySell, m[1].avgTrade], [75, 0, 0, 1, 5]); close(m[1].unknownPct, 100 / 15);
  const o = overlayChart([[10, 12, 9, 11], [11, 14, 10, 13], [13, 13, 8, 9], [9, 15, 9, 14]].map(([a, b, c, d], i) => ({ start: i * 60e6, open: a, high: b, low: c, close: d })), () => 0, 2);
  assert.deepEqual(o.map(x => x.high), [12, 14, 13, 15]); assert.deepEqual([o[2].open, o[3].low, o[3].close, o[3].prevHigh, o[3].prevLow], [13, 8, 14, 14, 9]);
  assert.deepEqual(absoluteLevels([bar(20030, 20030, 20030, 20030)], 100)[0], { below: 20000, above: 20100, loadedHigh: 20030, loadedLow: 20030 });
  close(deltaPct([{ volume: 200, buy: 130, sell: 70 }])[0], 30);
  const rows = new Map([[100, 10], [101, 30], [102, 50], [103, 20], [104, 40], [105, 5]]), pl = profileLevels(rows);
  assert.deepEqual([pl.poc, pl.vah, pl.val, pl.high, pl.low], [102, 104, 102, 105, 100]); assert.deepEqual(nodes(rows, 102), { hvn: 104, lvn: 103 });
  const pv = profileValues([bar(0, 0, 0, 0, { start: 0, cells: new Map([...rows].map(([k, v]) => [k, [0, v, 0]])) })], one); assert.equal(pv.mid[0], 102.5);
});

test('Important Levels and Auction Gap Tracker (DEFINITIONS examples)', () => {
  const S1 = zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 }), S2 = zoneTime({ y: 2026, m: 10, d: 13, h: 9, mi: 0 });
  const mk = (t, o, h, l, c) => bar(o, h, l, c, { start: t, cells: cells([[c, 0, 1]]) });
  const B = [mk(S1, 12, 20, 10, 15), mk(S1 + 60e6, 15, 25, 14, 22), mk(S2, 21, 24, 18, 22), mk(S2 + 60e6, 23, 30, 23, 29), mk(S2 + 120e6, 28, 28, 26, 27)];
  const L = importantLevels(B, sessionStartUs, { hl: 1 });
  assert.deepEqual([L.pdh[2], L.pdl[2], L.pdc[2], L.open[2]], [25, 10, 22, 21]); assert.deepEqual(L.high.slice(2), [24, 30, 30]); assert.equal(L.low[4], 18);
  const U = importantLevels(B, sessionStartUs, { untilTouched: 1 }); assert.deepEqual(U.pdh.slice(2), [25, 25, null]); assert.deepEqual(U.pdl.slice(2), [10, 10, 10]);
  const on = importantLevels([mk(zoneTime({ y: 2026, m: 10, d: 12, h: 17, mi: 0 }), 25, 30, 20, 25), mk(zoneTime({ y: 2026, m: 10, d: 13, h: 8, mi: 30 }), 30, 35, 25, 30)], sessionStartUs, { on: 1 });
  assert.deepEqual([on.onh[1], on.onl[1]], [30, 20]);
  // Gap: previous RTH close 18000 (4500.00), open 18040 (4510.00), low since open 18016 (4504.00) → 60 %; a later low 17999 → filled.
  const G = [mk(onTradingDate(sessionStartUs(S1), 14, 0), 18000, 18000, 18000, 18000), mk(onTradingDate(sessionStartUs(S2), 8, 30), 18040, 18045, 18016, 18030), mk(onTradingDate(sessionStartUs(S2), 8, 31), 18030, 18031, 17999, 18000)];
  const a = auctionGap(G, sessionStartUs, {}); assert.deepEqual([a.gap[1], a.fillPct[1], a.filled[1], a.fillPct[2], a.filled[2]], [40, 60, 0, 100, 1]);
});

test('book studies: Liquidity Scan (D 3 linear), Wall threshold, Tracker depth, Reload sample (DEFINITIONS examples)', () => {
  const lv = new Map([[100, [100, 0]], [99, [60, 0]], [98, [90, 0]], [101, [0, 50]], [102, [0, 120]], [103, [0, 30]]]);
  const s = scanOf(lv, { D: 3 }); close(s.B, 170); close(s.A, 140); close(s.diff, 30);
  const ema = 10 + 0.5 * (s.diff - 10); assert.equal(ema, 20, 'n = 3 (α 0.5), previous smoothed difference 10 → 20');
  assert.equal(scanOf(new Map([[100, [100, 0]], [98, [90, 0]], [101, [0, 50]]]), { D: 3 }).B, 100 + 90 / 3, 'an empty second tick adds 0');
  const bids = new Map(Array.from({ length: 10 }, (_, i) => [100 - i, [40, 0]])); bids.set(101, [0, 5]);
  assert.equal(wallThreshold(bids, 0), 200); assert.equal(wallThreshold(new Map([[100, [5, 0]], [101, [0, 1]]]), 0), 50, 'floor');
  assert.equal(nearDepthOf(new Map([[100, [10, 0]], [101, [0, 20]], [110, [0, 7]], [111, [0, 9]]]), 10), 37); // mid 100.5 → ticks 91 … 110 (111 is out)
  assert.deepEqual(reloadSample(new Map([[100, [30, 0]], [101, [0, 20]], [130, [0, 99]]]), 20), [30, 20]);
});

test('TD Pace / Sprint baselines restart at C7 gaps (B2 P5, October 23: the desk recording\'s 16:32–16:34 CT gap)', () => {
  const t0 = zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 }), rows = [], M = 60e6;
  for (let s = 0; s < 20 * 60; s++) rows.push({ t: t0 + s * 1e6 + 5e5, size: 10, side: 1 }); // 10 / s for 20 min
  const g0 = t0 + 20 * M, g1 = t0 + 22 * M; // no prints, no heat columns: a recording gap [g0, g1]
  for (let s = 0; s < 15 * 60; s++) rows.push({ t: g1 + s * 1e6 + 5e5, size: 30, side: -1 }); // 30 / s after it
  const gaps = [[g0, g1]], t = g1 + 12 * M, at = (S, s) => S.find(x => x.s === s);
  const p = paceSeries(rows, { gaps }), sp = sprintSeries(rows, { gaps });
  close(at(p, t).b, 30); close(at(p, t).r, 30); close(at(p, t).I, -1); assert.equal(at(sp, t).medV, 300);
  const plain = paceSeries(rows); assert.ok(at(plain, t).b < 30, 'without the restart the baseline still holds the 10 / s samples and the gap\'s empty seconds');
  assert.equal(at(p, g1 + 5e6), undefined, 'no sample while the window reaches back into the gap');
  assert.equal(at(p, g1 + 9 * M).b, null, 'fewer than 10 minutes of samples since the restart');
  assert.equal(at(p, g1 + 11 * M).b, 30);
  close(at(p, g0 - 1e6).b, 10); // before the gap: unchanged
  assert.equal(at(p, g0 + 30e6), undefined, 'inside the gap: no sample');
  // Gap intervals from 2 s heat columns: > 5 s apart, a book image, 5 s without a book update, a session start.
  const col = (t, e = 5, image = false) => ({ t, e, image });
  assert.deepEqual(heatGapIntervals([col(0), col(2000), col(4000), col(12000), col(14000, 5, true), col(16000, 0), col(18000, 0), col(20000, 0), col(22000, 3)]),
    [[4000e3, 12000e3], [14000e3, 14000e3], [14000e3, 20000e3]]);
  assert.deepEqual(heatGapIntervals([col(0), col(2000), col(4000)], us => us >= 3000e3 ? 3000e3 : 0), [[3000e3, 3000e3]]);
});

test('TD Pace & Pressure and Volume / Delta Sprint per second (DEFINITIONS #td-pace and #volume-delta-sprint examples)', () => {
  const t0 = zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 }), rows = [];
  for (let s = 0; s < 11 * 60 - 10; s++) rows.push({ t: t0 + s * 1e6 + 5e5, size: 20, side: s % 2 ? 1 : -1 }); // r = 20 / s for 11 minutes before the window
  const t = t0 + 11 * 60e6; // the window (t − 10 s, t]: buy 380, sell 70, unknown 30
  for (let k = 0; k < 10; k++) { const at = t - 10e6 + (k + 1) * 1e6 - 1; rows.push({ t: at - 2, size: 38, side: 1 }, { t: at - 1, size: 7, side: -1 }, { t: at, size: 3, side: 0 }); }
  rows.push({ t: t + 1, size: 1, side: 1 }); // the clock passes t
  const p = paceSeries(rows).find(x => x.s === t); close(p.r, 48); close(p.b, 20); close(p.I, 2.4); close(p.P, 310 / 450);
  const sp = sprintSeries(rows.map(r => ({ ...r, size: r.size }))).find(x => x.s === t); assert.equal(sp.V, 480); assert.equal(sp.medV, 200); assert.equal(sp.D, 310);
  assert.equal(orderCount([{ srcT: 1, side: 1 }, { srcT: 1, side: 1 }, { srcT: 1, side: 0 }, { srcT: 2, side: -1 }]), 2);
  assert.deepEqual(lastInBar([{ start: 0 }, { start: 10 }], [{ s: 5, v: 1 }, { s: 9, v: 2 }, { s: 10, v: 3 }], x => x.v), [2, 3]);
});

test('Stop Spotter (DEFINITIONS example): session high 5020, buy sweep 5019 → 5022 of 380 against p95 250 qualifies', () => {
  const t0 = zoneTime({ y: 2026, m: 10, d: 12, h: 10, mi: 0 }), rows = [{ t: t0, tick: 5020 }, { t: t0 + 1e6, tick: 5000 }];
  const sizes = [...Array.from({ length: 18 }, (_, i) => 10 + i), 250, 300], sweeps = sizes.map((s, i) => ({ time: t0 + (2 + i) * 1e6, side: -1, from: 5005, to: 5003, size: s }));
  sweeps.push({ time: t0 + 60e6, side: 1, from: 5019, to: 5022, size: 380 });
  const bars = [{ start: t0, high: 5020, low: 5000 }, { start: t0 + 60e6, high: 5022, low: 5019 }];
  const r = stopSpotterOf(rows, sweeps, bars, sessionStartUs, {}); assert.equal(r.runs[1], 380); assert.equal(r.p95[1], 250);
  assert.equal(stopSpotterOf(rows, sweeps.slice(1), bars, sessionStartUs, {}).runs[1], null, 'fewer than 20 earlier sweeps: warming up');
});

test('Divergence (TradeDesk) and Confluence: signal at swing 2\'s confirmation bar; one-price IB / VWAP / developing POC cluster', () => {
  const B = [[5000, 4990], [5020, 5000], [5010, 4995], [5028, 5005], [5000, 4990], [5001, 4991]].map(([h, l]) => bar(l, h, l, l));
  const ind = [0, 1500, 1000, 900, 800, 800], d = divergenceTd(B, ind, 20);
  const conf = zigzagOf(B, 20).pivots.find(p => p.kind === 'high' && p.price === 5028)?.at; assert.equal(d.signal[conf], -1); assert.equal(d.signal.filter(x => x).length, 1);
  const s0 = sessionStartUs(zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 })), at = onTradingDate(s0, 8, 30);
  const c = confluenceTd([bar(20000, 20000, 20000, 20000, { start: at, cells: cells([[20000, 1, 1]]) })], sessionStartUs);
  assert.deepEqual([c.price[0], c.score[0], c.confirmed[0]], [20000, 4, 0]);
  assert.deepEqual(devPoc([bar(0, 0, 0, 0, { start: 0, cells: cells([[1, 2, 0], [2, 1, 0]]) })], () => 0, 70, true), { POC: [1], VAH: [2], VAL: [1] }); // 70 % of 3 needs both rows
});

test('suite and matrix: every check reported by a group, rows wired, tolerance rule', () => {
  const reported = new Set(Object.values(GROUP_CHECKS).flat());
  for (const id of Object.keys(STUDY_CHECKS)) if (id !== 'STUDIES-RESTORE') assert.ok(reported.has(id), id + ' is reported by no group');
  for (const id of reported) assert.ok(STUDY_CHECKS[id], id + ' is not in STUDY_CHECKS');
  for (const id of Object.keys(STUDY_CHECKS)) { assert.equal(CHECKS[id].suite, 'studies'); assert.ok(ROWS.some(r => r[3].includes(id)) || id === 'STUDIES-RESTORE', id + ' used by a row'); }
  assert.equal(STUDY_ROWS.length, 88);
  for (const [id, checks] of STUDY_ROW_CHECKS) for (const c of checks) assert.ok(ROWS.find(r => r[0] === id)[3].includes(c), id + ' lists ' + c);
  assert.ok(conventionalCases().length > 60 && sessionCases().length > 10);
  assert.ok(within(1000.00005, 1000) && !within(1000.0002, 1000) && within(null, null) && !within(0, null) && within(1e-8, 0));
  return readFile(new URL('../scripts/acceptance/run.mjs', import.meta.url), 'utf8').then(src => assert.match(src, /studies: studiesSuite/));
});

test('median: odd and even counts', () => { assert.equal(median([3, 1, 2]), 2); assert.equal(median([4, 1, 2, 3]), 2.5); assert.equal(median([]), null); });
