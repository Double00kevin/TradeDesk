// Study library (src/core/studylib.mjs; definitions in docs/STUDIES.md). Three kinds of evidence:
//  1. Independent reference values from TA-Lib 0.8.1 (tests/fixtures/talib-reference.json, generated
//     by tests/fixtures/talib-reference.py) for the studies TA-Lib also defines.
//  2. Small examples worked by hand (comments) for every study, including those TA-Lib lacks.
//  3. Causality: every study, on every prefix of a 300-bar series, gives exactly the values it gives
//     on the full series for those bars (no look-ahead), and null inputs behave as documented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { STUDYLIB, computeStudy, checkStudyParams, smaN, emaN } from '../src/core/studylib.mjs';
import { validateRule, evaluateRule, describeNode, paramTargets, PATTERN_VERSION } from '../src/core/pattern.mjs';

const { STUDY_DEFS, studySettings, syncStudyPanes } = await import('../src/desk/chart/study-defs.ts');

const near = (a, b, tol = 1e-9) => a == null || b == null ? a === b : Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const close = (actual, expected, tol = 1e-9, msg = '') => { assert.equal(actual.length, expected.length, msg + ' length'); actual.forEach((v, i) => assert.ok(near(v, expected[i], tol), msg + ' [' + i + '] ' + v + ' ≠ ' + expected[i])); };
const _ = null;
/** Bars from closes: high = close + 1, low = close − 1, open = previous close (first: close), volume 1. */
const fromCloses = (cs, extra = {}) => cs.map((c, i) => ({ start: i * 60e6, open: i ? cs[i - 1] : c, high: c + 1, low: c - 1, close: c, volume: 1, trades: 1, ...extra }));
const run = (id, bars, p = {}, out, x) => computeStudy(id, bars, { p, x })[out];

test('TA-Lib reference: identical where the definitions match; seeding differences converge and are documented', () => {
  const R = JSON.parse(readFileSync(new URL('./fixtures/talib-reference.json', import.meta.url), 'utf8'));
  assert.equal(R.generator, 'TA-Lib 0.8.1');
  const bars = R.bars.map((b, i) => ({ ...b, start: i * 60e6, trades: 1 }));
  const n = bars.length;
  // from = first index compared; values before it differ only by the documented seeding (STUDIES.md).
  const same = (ours, ref, from = 0, tol = 1e-9, name = '') => { for (let i = from; i < n; i++) { if (ref[i] == null) continue; assert.ok(ours[i] != null && near(ours[i], ref[i], tol), name + ' at ' + i + ': ' + ours[i] + ' vs ' + ref[i]); } };
  same(run('ma', bars, { length: 20, type: 'sma' }, 'ma'), R.SMA20, 0, 1e-12, 'SMA');
  same(run('ma', bars, { length: 20, type: 'wma' }, 'ma'), R.WMA20, 0, 1e-12, 'WMA');
  same(run('stdev', bars, { length: 20 }, 'sd'), R.STDDEV20, 0, 1e-9, 'STDDEV');
  same(run('bollinger', bars, {}, 'upper'), R.BB_upper, 0, 1e-12, 'BB upper'); same(run('bollinger', bars, {}, 'mid'), R.BB_mid, 0, 1e-12, 'BB mid'); same(run('bollinger', bars, {}, 'lower'), R.BB_lower, 0, 1e-12, 'BB lower');
  same(run('rsi', bars, {}, 'rsi'), R.RSI14, 0, 1e-12, 'RSI'); // Wilder smoothing seeded with the first 14 changes' average, as TA-Lib
  same(run('momentum', bars, {}, 'mom'), R.MOM10, 0, 0, 'MOM'); same(run('roc', bars, {}, 'roc'), R.ROC10, 0, 1e-12, 'ROC');
  same(run('stochastic', bars, {}, 'k'), R.STOCH_k, 0, 1e-12, '%K'); same(run('stochastic', bars, {}, 'd'), R.STOCH_d, 0, 1e-12, '%D');
  same(run('williams', bars, {}, 'wr'), R.WILLR14, 0, 1e-12, '%R'); same(run('cci', bars, {}, 'cci'), R.CCI20, 0, 1e-9, 'CCI');
  same(run('aroon', bars, {}, 'up'), R.AROON_up25, 0, 0, 'Aroon up'); same(run('aroon', bars, {}, 'down'), R.AROON_down25, 0, 0, 'Aroon down'); same(run('aroonosc', bars, {}, 'osc'), R.AROONOSC25, 0, 0, 'Aroon osc');
  same(run('chaikin', bars, {}, 'adl'), R.AD, 0, 1e-12, 'A/D'); same(run('chaikin', bars, {}, 'osc'), R.ADOSC_3_10, 0, 1e-9, 'Chaikin osc');
  same(run('linreg', bars, {}, 'value'), R.LINEARREG20, 0, 1e-12, 'LINREG'); same(run('linreg', bars, {}, 'slope'), R.LINEARREG_SLOPE20, 0, 1e-9, 'LINREG slope');
  same(run('donchian', bars, {}, 'upper'), R.MAX_H20, 0, 0, 'Donchian upper'); same(run('donchian', bars, {}, 'lower'), R.MIN_L20, 0, 0, 'Donchian lower'); same(run('donchian', bars, {}, 'mid'), R.MIDPRICE20, 0, 1e-12, 'Donchian mid');
  same(run('psar', bars, {}, 'sar'), R.SAR, 3, 1e-9, 'SAR'); // from bar 3: TA-Lib's first step ignores bar 0 in the two-bar limit (documented)
  // EMA-based: our EMA seeds with the first value (TA-Lib: the first n values' average); identical after convergence.
  same(run('ma', bars, { length: 20, type: 'ema' }, 'ma'), R.EMA20, 150, 1e-6, 'EMA'); same(run('ma', bars, { length: 20, type: 'dema' }, 'ma'), R.DEMA20, 150, 1e-6, 'DEMA'); same(run('ma', bars, { length: 20, type: 'tema' }, 'ma'), R.TEMA20, 150, 1e-6, 'TEMA');
  same(run('t3', bars, {}, 't3'), R.T3_5_07, 150, 1e-6, 'T3');
  same(run('macd', bars, {}, 'macd'), R.MACD, 250, 1e-6, 'MACD'); same(run('macd', bars, {}, 'signal'), R.MACD_signal, 250, 1e-6, 'MACD signal'); same(run('macd', bars, {}, 'hist'), R.MACD_hist, 250, 1e-6, 'MACD hist');
  // ATR/ADX: our true range includes the first bar (high − low); TA-Lib starts at the second. Identical after convergence.
  same(run('atr', bars, {}, 'atr'), R.ATR14, 200, 1e-6, 'ATR');
  same(run('adx', bars, {}, 'adx'), R.ADX14, 250, 1e-6, 'ADX'); same(run('adx', bars, {}, 'plusDI'), R.PLUS_DI14, 200, 1e-6, '+DI'); same(run('adx', bars, {}, 'minusDI'), R.MINUS_DI14, 200, 1e-6, '−DI');
});

test('moving averages, worked by hand on closes 1 2 3 4 5 6 (volumes 1 1 2 2 1 1), n = 3', () => {
  const b = fromCloses([1, 2, 3, 4, 5, 6]).map((x, i) => ({ ...x, volume: [1, 1, 2, 2, 1, 1][i] }));
  close(run('ma', b, { length: 3, type: 'sma' }, 'ma'), [_, _, 2, 3, 4, 5]);
  close(run('ma', b, { length: 3, type: 'wma' }, 'ma'), [_, _, 14 / 6, 20 / 6, 26 / 6, 32 / 6]); // (1·1 + 2·2 + 3·3)/6 …
  close(run('ma', b, { length: 3, type: 'ema' }, 'ma'), [_, _, 2.25, 3.125, 4.0625, 5.03125]); // k = ½, seeded with 1: 1, 1.5, 2.25 …
  close(run('ma', b, { length: 3, type: 'smma' }, 'ma'), [_, _, 2, 8 / 3, 31 / 9, 116 / 27]); // seed (1+2+3)/3, then (prev·2 + x)/3
  close(run('ma', b, { length: 3, type: 'dema' }, 'ma'), [_, _, _, _, 2 * 4.0625 - 3.25, 2 * 5.03125 - 4.140625]); // EMA of EMA: 1, 1.25, 1.75, 2.4375, 3.25, 4.140625
  close(run('ma', b, { length: 4, type: 'hma' }, 'ma'), [_, _, _, _, 5, 6]); // WMA2(2·WMA2 − WMA4): a linear series is reproduced
  // HMA(5) on 1 2 4 … 64: half 2, √5 → 2. d = 2·WMA2 − WMA5 = 271/15 (bar 4), 542/15 (bar 5) → WMA2 of d = 1355/45 at bar 5.
  close(run('ma', fromCloses([1, 2, 4, 8, 16, 32, 64]), { length: 5, type: 'hma' }, 'ma').slice(0, 6), [_, _, _, _, _, 1355 / 45]);
  close(run('ma', b, { length: 3, type: 'vwma' }, 'ma'), [_, _, 9 / 4, 16 / 5, 19 / 5, 19 / 4]); // (1·1 + 2·1 + 3·2)/4 …
  // TEMA(3) on 1…7: EMA³ = …, 4.22265625 at bar 6 → 3·6.015625 − 3·5.078125 + 4.22265625.
  close(run('ma', fromCloses([1, 2, 3, 4, 5, 6, 7]), { length: 3, type: 'tema' }, 'ma'), [_, _, _, _, _, _, 7.03515625]);
  // Nulls: a window holding a null is null; EMA restarts after one.
  const x = [1, 2, 3, null, 5, 6, 7];
  close(smaN(x, 2), [_, 1.5, 2.5, _, _, 5.5, 6.5]); close(emaN(x, 2), [_, 2 / 3 * 2 + 1 / 3, 2 / 3 * 3 + 1 / 3 * (5 / 3), _, _, 2 / 3 * 6 + 1 / 3 * 5, 2 / 3 * 7 + 1 / 3 * (17 / 3)]);
});

test('oscillators and channels, worked by hand', () => {
  // RSI(3) on 1 2 3 2 3 4: changes +1 +1 −1 +1 +1 → seed gains 2/3, losses 1/3 (RSI 66.67), then (prev·2 + x)/3.
  close(run('rsi', fromCloses([1, 2, 3, 2, 3, 4]), { length: 3 }, 'rsi'), [_, _, _, 100 - 100 / 3, 100 - 100 / 4.5, 100 - 100 / 6.75]);
  close(run('rsi', fromCloses([5, 5, 5, 5, 6]), { length: 2 }, 'rsi'), [_, _, 50, 50, 100]); // no gains and no losses: 50 (defined); then only gains: 100
  // MACD(2, 3, 2) on 1…5: EMA2 = 1, 5/3, 23/9, 95/27, 365/81; EMA3 = 1, 3/2, 9/4, 25/8, 65/16.
  const m = computeStudy('macd', fromCloses([1, 2, 3, 4, 5]), { p: { fast: 2, slow: 3, signal: 2 } });
  close(m.macd, [_, _, 11 / 36, 85 / 216, 575 / 1296]); close(m.signal, [_, _, _, 59 / 162, 811 / 1944]); close(m.hist, [_, _, _, 19 / 648, 103 / 3888]);
  close(run('momentum', fromCloses([1, 2, 4, 8]), { length: 2 }, 'mom'), [_, _, 3, 6]);
  close(run('roc', fromCloses([1, 2, 4, 8]), { length: 2 }, 'roc'), [_, _, 300, 300]);
  // KST with every length 1: KST = (1+2+3+4)·ROC1 = 10·100 on 1 2 4.
  close(run('kst', fromCloses([1, 2, 4]), { roc1: 1, roc2: 1, roc3: 1, roc4: 1, sma1: 1, sma2: 1, sma3: 1, sma4: 1, signal: 1 }, 'kst'), [_, 1000, 1000]);
  // Bars 1…6 (high = close + 1, low = close − 1): true range 2 everywhere.
  const b = fromCloses([1, 2, 3, 4, 5, 6]);
  close(run('atr', b, { length: 3 }, 'atr'), [_, _, 2, 2, 2, 2]);
  close(run('stochastic', b, { length: 3, smoothK: 1, smoothD: 1 }, 'k'), [_, _, 75, 75, 75, 75]); // (3 − 0)/(4 − 0)
  close(run('williams', b, { length: 3 }, 'wr'), [_, _, -25, -25, -25, -25]); // −100·(4 − 3)/4
  close(run('cci', b, { length: 3 }, 'cci'), [_, _, 100, 100, 100, 100]); // typical = close; (3 − 2)/(0.015 · 2/3)
  const d = computeStudy('donchian', b, { p: { length: 3 } }); close(d.upper, [_, _, 4, 5, 6, 7]); close(d.lower, [_, _, 0, 1, 2, 3]); close(d.mid, [_, _, 2, 3, 4, 5]);
  const k = computeStudy('keltner', b, { p: { length: 3, mult: 2, atrLength: 3 } }); close(k.upper, [_, _, 6.25, 7.125, 8.0625, 9.03125]); close(k.lower, [_, _, -1.75, -0.875, 0.0625, 1.03125]);
  const bb = computeStudy('bollinger', fromCloses([1, 2, 3]), { p: { length: 3, mult: 2 } }); close(bb.upper, [_, _, 2 + 2 * Math.sqrt(2 / 3)]);
  close(run('stdev', fromCloses([1, 2, 3]), { length: 3, sample: 1 }, 'sd'), [_, _, 1]);
  // ADX(2): bars (H, L, C) (10,8,9) (12,9,11) (13,10,12) (12,9,10) (14,11,13): +DM 2,1,0,2; −DM 0,0,1,0; TR 3,3,3,4.
  const adx = computeStudy('adx', [[10, 8, 9], [12, 9, 11], [13, 10, 12], [12, 9, 10], [14, 11, 13]].map(([h, l, c], i) => ({ start: i, open: c, high: h, low: l, close: c, volume: 1, trades: 1 })), { p: { length: 2, smoothing: 2 } });
  close(adx.plusDI, [_, _, 50, 25, 1.375 / 3.5 * 100]); close(adx.minusDI, [_, _, 0, 0.5 / 3 * 100, 0.25 / 3.5 * 100]);
  close(adx.adx, [_, _, _, 60, (60 + 100 * (1.375 - 0.25) / (1.375 + 0.25)) / 2]);
  // Aroon(2): highs 1 3 2 2, lows 0 2 1 0 → up 50, 0; down 0, 100; oscillator 50, −100.
  const ab = [[1, 0], [3, 2], [2, 1], [2, 0]].map(([h, l], i) => ({ start: i, open: l, high: h, low: l, close: l, volume: 1, trades: 1 }));
  const ar = computeStudy('aroon', ab, { p: { length: 2 } }); close(ar.up, [_, _, 50, 0]); close(ar.down, [_, _, 0, 100]); close(run('aroonosc', ab, { length: 2 }, 'osc'), [_, _, 50, -100]);
  // Awesome oscillator (1, 2): median prices 1 2 4 → 0.5, 1.
  close(run('ao', [[2, 0], [3, 1], [5, 3]].map(([h, l], i) => ({ start: i, open: l, high: h, low: l, close: l, volume: 1, trades: 1 })), { fast: 1, slow: 2 }, 'ao'), [_, 0.5, 1]);
  // Chaikin A/D: (10,8,9,v100) → 0; (12,10,12,v50) → +50; (12,10,10,v40) → −40.
  close(run('chaikin', [[10, 8, 9, 100], [12, 10, 12, 50], [12, 10, 10, 40]].map(([h, l, c, v], i) => ({ start: i, open: c, high: h, low: l, close: c, volume: v, trades: 1 })), {}, 'adl'), [0, 50, 10]);
});

test('regression, Ichimoku, cycle, Super Trend, zig zag — worked by hand', () => {
  // Linear regression(3) of 1 2 4: slope 1.5, intercept 5/6, end 23/6; residuals 1/6, −1/3, 1/6 → σ = √(1/18).
  const lr = computeStudy('linreg', fromCloses([1, 2, 4]), { p: { length: 3 } }); close(lr.value, [_, _, 23 / 6]); close(lr.slope, [_, _, 1.5]);
  close(run('regchannel', fromCloses([1, 2, 4]), { length: 3, mult: 2 }, 'upper'), [_, _, 23 / 6 + 2 * Math.sqrt(1 / 18)]);
  // Ichimoku(2, 2, 3, displacement 2) on bars 1…6: conversion = base = close − 0.5; span B raw = close − 1.
  // The cloud at bar i is what was computed 2 bars earlier: span A from bar 3 (bar 1's 1.5), span B from bar 4 (bar 2's 2).
  const ich = computeStudy('ichimoku', fromCloses([1, 2, 3, 4, 5, 6]), { p: { conversion: 2, base: 2, spanB: 3, displacement: 2 } });
  close(ich.tenkan, [_, 1.5, 2.5, 3.5, 4.5, 5.5]); close(ich.spanA, [_, _, _, 1.5, 2.5, 3.5]); close(ich.spanB, [_, _, _, _, 2, 3]);
  assert.deepEqual(STUDYLIB.ichimoku.displayShift({ displacement: 2 }), { lagging: -2 });
  // Inverse Cyber Cycle (Ehlers; MotiveWave form 100·tanh(cycle)): first values use (p − 2p₁ + p₂)/4: 1 2 4 → 100·tanh(0.25).
  close(run('icycle', fromCloses([1, 2, 4]), {}, 'icycle', [1, 2, 4]), [_, _, 100 * Math.tanh(0.25)]);
  // … and from the 7th value Ehlers' recursion, recomputed here independently:
  const px = [10, 11, 13, 12, 14, 15, 13, 12, 14, 16, 17, 15], a = 0.07, sm = [], cy = [];
  for (let i = 0; i < px.length; i++) {
    sm[i] = i >= 3 ? (px[i] + 2 * px[i - 1] + 2 * px[i - 2] + px[i - 3]) / 6 : 0;
    cy[i] = i < 6 ? (i >= 2 ? (px[i] - 2 * px[i - 1] + px[i - 2]) / 4 : 0) : (1 - a / 2) ** 2 * (sm[i] - 2 * sm[i - 1] + sm[i - 2]) + 2 * (1 - a) * cy[i - 1] - (1 - a) ** 2 * cy[i - 2];
  }
  close(computeStudy('icycle', fromCloses(px), { p: { alpha: a }, x: px.map(v => v / 0.25), tickSize: 0.25 }).icycle, px.map((_, i) => i < 2 ? null : 100 * Math.tanh(cy[i])));
  // Super Trend(2, ×1) on closes 10 11 12 9 8 13 11 (high = close + 1, low = close − 1); ATR 2, 2, 3, 2.5, 4.25, 3.625.
  // Bar 5 flips up (close 13 > upper band 10.5): line = lower band 8.75. Bar 6: lower band 11 − 3.625 = 7.375 would be
  // lower, but a lower band only rises while the trend holds → stays 8.75.
  const stb = fromCloses([10, 11, 12, 9, 8, 13, 11]), st = computeStudy('supertrend', stb, { p: { length: 2, mult: 1 } });
  close(st.value, [_, 13, 13, 12, 10.5, 8.75, 8.75]); close(st.trend, [_, -1, -1, -1, -1, 1, 1]);
  close(run('stdiff', stb, { length: 2, mult: 1 }, 'diff'), [_, -2, -1, -3, -2.5, 4.25, 2.25]);
  // Zig zag (reversal 3): highs/lows (10,9) (12,11) (13,12) (11,9) (10,8) (12,11).
  // Low 9 (bar 0) confirmed at bar 1; high 13 (bar 2) confirmed at bar 3; low 8 (bar 4) confirmed at bar 5.
  const z = computeStudy('zigzag', [[10, 9], [12, 11], [13, 12], [11, 9], [10, 8], [12, 11]].map(([h, l], i) => ({ start: i, open: l, high: h, low: l, close: l, volume: 1, trades: 1 })), { p: { reversal: 3 } });
  assert.deepEqual([z.last, z.dir, z.extreme], [[_, 9, 9, 13, 13, 8], [_, 1, 1, -1, -1, 1], [_, 12, 13, 9, 8, 12]]);
  assert.deepEqual(z._pivots, [{ index: 0, price: 9, kind: 'low', confirmedAt: 1 }, { index: 2, price: 13, kind: 'high', confirmedAt: 3 }, { index: 4, price: 8, kind: 'low', confirmedAt: 5 }]);
});

test('session studies: pivot points (four methods), price movement levels, ADR target — worked by hand', () => {
  // Session 1: (O95 H105 L90 C100), (O100 H110 L95 C104) → H 110, L 90, C 104. Session 2: (O104 H106 L102 C105), (O105 H108 L100 C101).
  // Session 3 (for ADR 2): (O101 H108 L100 C107), (O107 H109 L99 C100).
  const rows = [[1, 95, 105, 90, 100], [1, 100, 110, 95, 104], [2, 104, 106, 102, 105], [2, 105, 108, 100, 101], [3, 101, 108, 100, 107], [3, 107, 109, 99, 100]];
  const bars = rows.map(([s, o, h, l, c], i) => ({ start: s * 1e9 + i, session: s, open: o, high: h, low: l, close: c, volume: 1, trades: 1 }));
  const sessionOf = start => Math.floor(start / 1e9);
  const pv = m => computeStudy('pivots', bars, { p: { method: m }, sessionOf });
  const at2 = r => ['p', 'r1', 'r2', 'r3', 's1', 's2', 's3'].map(k => r[k][2]);
  // Classic P = (110 + 90 + 104)/3 = 101.33: R1 = 2P − L, R2 = P + 20, R3 = H + 2(P − L), S1 = 2P − H, S2 = P − 20, S3 = L − 2(H − P).
  close(at2(pv('classic')), [304 / 3, 608 / 3 - 90, 304 / 3 + 20, 110 + 2 * (304 / 3 - 90), 608 / 3 - 110, 304 / 3 - 20, 90 - 2 * (110 - 304 / 3)]);
  close(at2(pv('fibonacci')), [304 / 3, 304 / 3 + 7.64, 304 / 3 + 12.36, 304 / 3 + 20, 304 / 3 - 7.64, 304 / 3 - 12.36, 304 / 3 - 20]);
  close(at2(pv('camarilla')), [304 / 3, 104 + 22 / 12, 104 + 22 / 6, 104 + 22 / 4, 104 - 22 / 12, 104 - 22 / 6, 104 - 22 / 4]);
  close(at2(pv('woodie')), [102, 114, 122, 134, 94, 82, 74]); // P = (110 + 90 + 2·104)/4
  assert.deepEqual(pv('classic').p.slice(0, 2), [_, _], 'no prior session yet');
  // Price movement levels, base = session open (104 in session 2): 0.5 % steps → 104·(1 ± 0.005k); 2 levels each side.
  const pml = computeStudy('pml', bars, { p: { base: 'open', mode: 'percent', step: 0.5, levels: 2 }, sessionOf });
  close([pml.base[2], pml.up1[2], pml.up2[2], pml.dn1[2], pml.dn2[2]], [104, 104.52, 105.04, 103.48, 102.96]); assert.equal(pml.up3[2], null);
  const pmlT = computeStudy('pml', bars, { p: { base: 'priorClose', mode: 'ticks', step: 4, levels: 1 }, sessionOf }); close([pmlT.base[4], pmlT.up1[4], pmlT.dn1[4]], [101, 105, 97]); // session 2 closed at 101
  // ADR(2) in session 3: ranges 20 (session 1) and 8 (session 2) → 14; targets from the session so far.
  const adr = computeStudy('adr', bars, { p: { length: 2 }, sessionOf });
  assert.deepEqual([adr.adr.slice(0, 4), adr.adr[4], adr.up[4], adr.down[4], adr.up[5], adr.down[5]], [[_, _, _, _], 14, 114, 94, 113, 95]);
});

test('causality: every study gives the same values on every prefix (no look-ahead); outputs exist and parameters are checked', () => {
  let s = 777; const r = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  let price = 1000; const bars = [];
  for (let i = 0; i < 300; i++) { const o = price, c = o + Math.round((r() - 0.5) * 12), h = Math.max(o, c) + Math.round(r() * 4), l = Math.min(o, c) - Math.round(r() * 4); bars.push({ start: i * 60e6, open: o, high: h, low: l, close: c, volume: 1 + Math.round(r() * 200), trades: 1 }); price = c; }
  const sessionOf = start => Math.floor(start / (20 * 60e6)); // a session every 20 bars (15 sessions: ADR 10 needs 10 completed ones)
  // Tape-input studies (vwapx) need the trade tape: their causality is tested in desk-vwap.test.mjs (prefix and incremental equality).
  const cases = [...Object.keys(STUDYLIB).filter(id => STUDYLIB[id].input !== 'tape').map(id => [id, {}]), ...['wma', 'ema', 'smma', 'dema', 'tema', 'hma', 'vwma'].map(t => ['ma', { type: t, length: 9 }]), ...['fibonacci', 'camarilla', 'woodie'].map(m => ['pivots', { method: m }]), ['pml', { base: 'priorClose', mode: 'ticks', step: 3 }]];
  for (const [id, p] of cases) {
    const full = computeStudy(id, bars, { p, sessionOf, tickSize: 0.25 }), outs = STUDYLIB[id].outputs.map(o => o[0]);
    for (const o of outs) assert.ok(Array.isArray(full[o]) && full[o].length === bars.length && (full[o].some(v => v != null) || (id === 'pml' && /[45]$/.test(o))), id + ' output ' + o + ' has values'); // pml shows 3 levels by default
    for (const k of [1, 2, 3, 5, 8, 13, 19, 20, 21, 34, 55, 89, 120, 144, 199, 219, 220, 221, 233, 299]) {
      const part = computeStudy(id, bars.slice(0, k), { p, sessionOf, tickSize: 0.25 });
      for (const o of outs) assert.deepEqual(part[o], full[o].slice(0, k), id + JSON.stringify(p) + ' output ' + o + ' on the first ' + k + ' bars');
      if (full._pivots) assert.deepEqual(part._pivots, full._pivots.filter(q => q.confirmedAt < k), 'zig zag pivots known by bar ' + (k - 1));
    }
  }
  assert.deepEqual(checkStudyParams('ma', { length: 0, type: 'xx', bogus: 1 }), ['length must be a number 1–1000', 'type must be one of sma, ema, wma, smma, dema, tema, hma, vwma', 'unknown setting bogus']);
  assert.deepEqual(checkStudyParams('rsi', { length: 2.5 }), ['length must be a whole number']);
  assert.throws(() => computeStudy('rsi', bars, { p: { length: -1 } }), /RSI: length must be a number 1–500/);
});

test('Pattern Builder generic inputs: library studies, outputs, studies of studies and of calculations; validation and wording', () => {
  const b = fromCloses([1, 2, 3, 2, 3, 4]);
  const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
  const rsi = { k: 'study', s: 'rsi', p: { length: 3 }, off: 0 };
  // RSI(3) = −, −, −, 66.67, 77.78, 85.19 (see above); > 70 → [null ×3, false, true, true].
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: rsi, b: { k: 'num', v: 70 } }), b).values, [_, _, _, false, true, true]);
  // SMA(2) of RSI(3): 72.22 at bar 4, 81.48 at bar 5; > 75 → [… null, false, true]; warm-up 3 + 1.
  const smaOfRsi = { k: 'study', s: 'ma', p: { length: 2, type: 'sma' }, in: rsi, off: 0 };
  const rule = R({ k: 'cmp', op: '>', a: smaOfRsi, b: { k: 'num', v: 75 } });
  assert.deepEqual([validateRule(rule).ok, validateRule(rule).warmup], [true, 4]);
  assert.deepEqual(evaluateRule(rule, b).values, [_, _, _, _, false, true]);
  // A study of a calculation: momentum(1) of (close − open) on bars whose open is the prior close → change of the change.
  const momOfBody = { k: 'study', s: 'momentum', p: { length: 1 }, in: { k: 'math', op: '-', a: { k: 'field', f: 'close' }, b: { k: 'field', f: 'open' } }, off: 0 };
  // close − open = 0, 1, 1, −1, 1, 1 → momentum(1) = −, 1, 0, −2, 2, 0; > 0 → [null, true, false, false, true, false].
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: momOfBody, b: { k: 'num', v: 0 } }), b).values, [_, true, false, false, true, false]);
  // An output other than the first: MACD(2,3,2) signal > histogram.
  const sig = { k: 'study', s: 'macd', p: { fast: 2, slow: 3, signal: 2 }, out: 'signal', off: 0 }, hist = { ...sig, out: 'hist' };
  assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: sig, b: hist }), fromCloses([1, 2, 3, 4, 5])).values, [_, _, _, true, true]);
  // Validation with paths.
  const bad = (expr, re) => { const v = validateRule(R(expr)); assert.equal(v.ok, false); assert.match(v.errors.map(e => e.path + ' ' + e.message).join(' | '), re); };
  bad({ k: 'cmp', op: '>', a: { ...sig, out: 'nope' }, b: { k: 'num', v: 0 } }, /\$\.expr\.a\.out unknown output nope \(one of macd, signal, hist\)/);
  bad({ k: 'cmp', op: '>', a: { k: 'study', s: 'atr', p: {}, in: rsi, off: 0 }, b: { k: 'num', v: 0 } }, /\$\.expr\.a\.in ATR \(Wilder\) uses the bars, not an input series/);
  bad({ k: 'cmp', op: '>', a: { k: 'study', s: 'ma', p: { type: 'xyz' }, off: 0 }, b: { k: 'num', v: 0 } }, /type must be one of sma/);
  bad({ k: 'cmp', op: '>', a: { k: 'study', s: 'ema', p: {}, out: 'x', off: 0 }, b: { k: 'num', v: 0 } }, /out is only for study-library studies/);
  bad({ k: 'cmp', op: '>', a: { k: 'study', s: 'ma', p: {}, in: { k: 'cmp', op: '>', a: rsi, b: { k: 'num', v: 1 } }, off: 0 }, b: { k: 'num', v: 0 } }, /\$\.expr\.a\.in needs a number/);
  // Words and comparable parameters (the nested RSI length is offered too).
  assert.equal(describeNode(rule.expr), 'Moving average 2 sma of (RSI 3) > 75');
  // Defaults are spelled out; price distances say they are in ticks (rules compare in ticks).
  assert.equal(describeNode({ k: 'study', s: 'ma', p: {}, off: 0 }), 'Moving average 20 sma');
  assert.equal(describeNode({ k: 'cmp', op: '>', a: { k: 'study', s: 'atr', p: {}, off: 1 }, b: { k: 'num', v: 8 } }), 'ATR (Wilder) 14 (ticks) 1 bar ago > 8');
  assert.equal(describeNode({ k: 'study', s: 'macd', p: {}, out: 'hist', off: 0 }), 'MACD fast 12 slow 26 signal 9 Histogram (ticks)');
  assert.equal(describeNode({ k: 'study', s: 'bollinger', p: { mult: 2.5 }, out: 'upper', off: 0 }), 'Bollinger Bands 20 mult 2.5 Upper');
  assert.deepEqual(paramTargets(rule).map(t => t.path.join('.')), ['expr.a.p.length', 'expr.a.in.p.length', 'expr.b.v']);
});

test('charts: every library study is a chart study type with settings, pane placement and inputs', () => {
  for (const id of Object.keys(STUDYLIB)) assert.ok(STUDYLIB[id].input === 'tape' ? STUDY_DEFS[id] && !STUDY_DEFS['lib:' + id] : STUDY_DEFS['lib:' + id], id); // VWAP: the chart's own 'vwapx' study
  assert.deepEqual(studySettings('lib:ma', { length: '9', type: 'hma', src: 'hl2', place: 'pane', color: '' }), { length: 9, type: 'hma', src: 'hl2', place: 'pane', color: '' });
  assert.deepEqual(studySettings('lib:ma', { length: '', type: 'bogus', src: 'bogus', place: 'x', color: '' }), { length: 20, type: 'sma', src: 'close', place: 'overlay', color: '' });
  const studies = [{ id: 'a', type: 'lib:rsi', enabled: true, settings: { place: 'pane' } }, { id: 'b', type: 'lib:ma', enabled: true, settings: {} }, { id: 'c', type: 'lib:macd', enabled: false, settings: {} }, { id: 'd', type: 'lib:bollinger', enabled: true, settings: { place: 'pane' } }];
  assert.deepEqual(syncStudyPanes([{ study: 'volume', height: 0.16 }, { study: 'study:gone', height: 0.1 }, { study: 'study:d', height: 0.2 }], studies),
    [{ study: 'volume', height: 0.16 }, { study: 'study:d', height: 0.2 }, { study: 'study:a', height: 0.14 }]);
});

test('output units: price levels move with a price shift and scale; distances scale only; unit-free outputs do neither', async () => {
  // Independent of the unit table: transform the input prices and see how each output responds.
  // Doubling prices in ticks (tick size halved, so the same prices) doubles levels and distances and
  // leaves unit-free outputs unchanged; shifting every price by +400 ticks moves levels by +400 only.
  const { outputUnit } = await import('../src/core/studylib.mjs');
  const R = JSON.parse(readFileSync(new URL('./fixtures/talib-reference.json', import.meta.url), 'utf8'));
  const bars = R.bars.map((b, i) => ({ ...b, start: i * 60e6, trades: 1 }));
  const map = (f) => bars.map(b => ({ ...b, open: f(b.open), high: f(b.high), low: f(b.low), close: f(b.close) }));
  const scaled = map(x => 2 * x), shifted = map(x => x + 400);
  const params = { zigzag: k => ({ reversal: 8 * k }), pml: k => ({ mode: 'ticks', step: 6 * k }) };
  const seen = { level: 0, distance: 0, none: 0 };
  for (const [id, def] of Object.entries(STUDYLIB)) {
    const p = k => params[id] ? params[id](k) : {};
    const base = computeStudy(id, bars, { p: p(1), tickSize: 0.25 }), sc = computeStudy(id, scaled, { p: p(2), tickSize: 0.125 }), sh = computeStudy(id, shifted, { p: p(1), tickSize: 0.25 });
    for (const [out] of def.outputs) {
      const unit = outputUnit(id, out); seen[unit]++;
      for (let i = 0; i < bars.length; i++) {
        const a = base[out][i]; if (a == null) { assert.equal(sc[out][i], null, id + '.' + out + ' null at ' + i); continue; }
        const wantScaled = unit === 'none' ? a : 2 * a;
        assert.ok(near(sc[out][i], wantScaled, 1e-7), `${id}.${out} (${unit}) under scaling at ${i}: ${sc[out][i]} vs ${wantScaled}`);
        if (unit !== 'none') assert.ok(near(sh[out][i], unit === 'level' ? a + 400 : a, 1e-7), `${id}.${out} (${unit}) under shift at ${i}: ${sh[out][i]} vs ${a}`);
      }
    }
  }
  assert.ok(seen.level > 20 && seen.distance >= 10 && seen.none > 15, JSON.stringify(seen));
});

test('input units: a study of volume, delta or counts keeps that unit (not scaled as a price); nested studies and arithmetic propagate units', async () => {
  const { outputUnit, SOURCE_UNITS } = await import('../src/core/studylib.mjs');
  const { unitOf, validateRule: vr } = await import('../src/core/pattern.mjs');
  const { libDisplayValues, libPlace, syncStudyPanes: sync } = await import('../src/desk/chart/study-defs.ts');
  // GPT's reproduction: volume 100 and 300, SMA 2, tick size 0.25 → the pane shows 200 contracts (not 50).
  const vb = [100, 300].map((v, i) => ({ start: i * 60e6, open: 10, high: 11, low: 9, close: 10, volume: v, trades: 1 }));
  const sma = computeStudy('ma', vb, { p: { length: 2, type: 'sma' }, x: vb.map(b => b.volume) });
  assert.deepEqual(libDisplayValues('lib:ma', { src: 'volume' }, sma, 0.25).values.ma, [null, 200]);
  assert.deepEqual(libDisplayValues('lib:ma', { src: 'close' }, computeStudy('ma', vb, { p: { length: 2, type: 'sma' } }), 0.25).values.ma, [null, 2.5]); // 10 ticks × 0.25
  // Independent of the unit table: scaling the input series by 2 doubles every output whose unit is the
  // input's (volume/count) and leaves unit-free outputs unchanged; scaling prices (tick size halved) changes none of them.
  const R = JSON.parse(readFileSync(new URL('./fixtures/talib-reference.json', import.meta.url), 'utf8'));
  const bars = R.bars.map((b, i) => ({ ...b, start: i * 60e6, trades: 1 + (i * 7) % 5 }));
  const priced = bars.map(b => ({ ...b, open: 2 * b.open, high: 2 * b.high, low: 2 * b.low, close: 2 * b.close }));
  let checked = 0;
  for (const [id, def] of Object.entries(STUDYLIB)) {
    if (def.input !== 'series' || def.priceOnly) continue;
    for (const src of ['volume', 'trades']) {
      const x = bars.map(b => b[src]), unit = SOURCE_UNITS[src];
      const base = computeStudy(id, bars, { x, tickSize: 0.25 }), dbl = computeStudy(id, bars, { x: x.map(v => 2 * v), tickSize: 0.25 }), px = computeStudy(id, priced, { x, tickSize: 0.125 });
      for (const [out] of def.outputs) {
        const u = outputUnit(id, out, unit);
        assert.ok(u === unit || u === 'none', `${id}.${out} of ${src}: ${u}`);
        for (let i = 0; i < bars.length; i++) {
          const a = base[out][i]; if (a == null) continue;
          assert.ok(near(dbl[out][i], u === 'none' ? a : 2 * a, 1e-7), `${id}.${out} of ${src} (${u}) when the input doubles, bar ${i}`);
          assert.ok(near(px[out][i], a, 1e-9), `${id}.${out} of ${src} must not depend on prices, bar ${i}`);
        }
        checked++;
      }
    }
  }
  assert.equal(checked, 38, 'outputs checked (19 series-study outputs × 2 sources)');
  // Display: only price units are scaled.
  const m = computeStudy('macd', bars, { x: bars.map(b => b.volume) });
  assert.deepEqual(libDisplayValues('lib:macd', { src: 'delta' }, m, 0.25).values.hist, m.hist);
  assert.deepEqual(libDisplayValues('lib:macd', { src: 'delta' }, m, 0.25).units, { macd: 'volume', signal: 'volume', hist: 'volume' });
  assert.deepEqual(libDisplayValues('lib:stdev', { src: 'trades' }, { sd: [2] }, 0.25).values.sd, [2]);
  assert.deepEqual(libDisplayValues('lib:stdev', { src: 'close' }, { sd: [2] }, 0.25).values.sd, [0.5]);
  assert.deepEqual(libDisplayValues('lib:rsi', { src: 'close' }, { rsi: [70] }, 0.25).values.rsi, [70]);
  // Placement: a study of a non-price input is never drawn on the price scale.
  assert.equal(libPlace('lib:bollinger', { src: 'volume', place: 'overlay' }), 'pane');
  assert.equal(libPlace('lib:bollinger', { src: 'hl2', place: 'overlay' }), 'overlay');
  assert.deepEqual(sync([], [{ id: 'v', type: 'lib:ma', enabled: true, settings: { src: 'volume', place: 'overlay' } }]).map(p => p.study), ['study:v']);
  // Rules: units propagate through sources, nested studies and arithmetic; the wording says "(ticks)" only for price differences.
  const st = (s, p = {}, extra = {}) => ({ k: 'study', s, p, off: 0, ...extra }), f = x => ({ k: 'field', f: x, off: 0 });
  assert.equal(unitOf(st('stdev', { src: 'volume' })), 'volume');
  assert.equal(unitOf(st('stdev')), 'distance');
  assert.equal(unitOf(st('ma', {}, { in: st('rsi') })), 'none');
  assert.equal(unitOf(st('ma', {}, { in: { k: 'math', op: '-', a: f('high'), b: f('low') } })), 'distance');
  assert.equal(unitOf(st('bollinger', {}, { in: f('orders'), out: 'upper' })), 'count');
  assert.equal(unitOf({ k: 'math', op: '+', a: f('close'), b: st('atr') }), 'level');
  assert.equal(unitOf({ k: 'math', op: '/', a: f('volume'), b: f('trades') }), 'none');
  assert.equal(unitOf({ k: 'math', op: '*', a: f('volume'), b: { k: 'num', v: 2 } }), 'volume');
  assert.equal(unitOf({ k: 'math', op: '+', a: f('volume'), b: f('close') }), 'mixed');
  assert.equal(describeNode(st('stdev', { src: 'volume' })), 'Standard deviation 20 sample 0 of volume');
  assert.equal(describeNode(st('stdev')), 'Standard deviation 20 sample 0 (ticks)');
  assert.equal(describeNode(st('macd', {}, { in: f('delta'), out: 'hist' })), 'MACD fast 12 slow 26 signal 9 Histogram of (delta)');
  // Price-only studies and mixed inputs are refused with a path.
  const R2 = expr => ({ version: PATTERN_VERSION, name: 'u', trigger: 'every', expr: { k: 'cmp', op: '>', a: expr, b: { k: 'num', v: 0 } } });
  const msgs = expr => vr(R2(expr)).errors.map(e => e.path + ' ' + e.message).join(' | ');
  assert.match(msgs(st('keltner', { src: 'volume' })), /\$\.expr\.a\.p\.src Keltner Channel needs a price input/);
  assert.match(msgs(st('icycle', {}, { in: f('trades') })), /\$\.expr\.a\.in Inverse Cyber Cycle \(Ehlers\) needs a price input/);
  assert.match(msgs(st('ma', {}, { in: { k: 'math', op: '+', a: f('volume'), b: f('close') } })), /\$\.expr\.a\.in mixes units/);
  assert.equal(vr(R2(st('keltner', {}, { in: { k: 'math', op: '/', a: { k: 'math', op: '+', a: f('high'), b: f('low') }, b: { k: 'num', v: 2 } } }))).ok, false); // high + low is not one price
  assert.equal(vr(R2(st('keltner', {}, { in: f('hl2') }))).ok, true);
});
