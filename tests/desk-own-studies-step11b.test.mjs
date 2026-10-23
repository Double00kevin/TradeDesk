// Step 11b — TradeDesk's own context / chart studies (docs/DEFINITIONS.md, TD_DEFS 1; docs/STUDIES.md#own-studies).
// Each definition's validation example is worked by hand in the comments (never read back from the implementation), then
// edge cases: unknown sides, gaps (missing bars), session / DST edges, partial history, confirmed vs provisional output and
// no future data (every output on every prefix equals the full run; tests/desk-replay-causal covers replay at clock C).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { computeStudy, studyDef, outputUnit, STUDYLIB, checkStudyParams } from '../src/core/studylib.mjs';
import { OWN_STUDIES, OWN_STUDIES_VERSION, confluenceClusters, quantile } from '../src/core/ownstudies.mjs';

const sd = await import('../src/desk/chart/study-defs.ts');
const { BarBuilder } = await import('../src/desk/bars.ts');
const { swingsLayout, defaultLayoutSettings, readLayoutSettings } = await import('../src/desk/profiles.ts');
const _ = null;
const us = iso => Date.parse(iso) * 1000;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
/** A bar (prices in ticks). rows: [[tick, sell, buy, unknown], …]; sides from the rows unless given; sides: false → unknown. */
function bar(i, o = {}) {
  const fp = new Map((o.rows || []).map(([t, s, b, u]) => [t, [s, b, u || 0]]));
  let buy = 0, sell = 0, vol = 0; for (const r of fp.values()) { sell += r[0]; buy += r[1]; vol += r[0] + r[1] + r[2]; }
  const high = o.high ?? Math.max(...fp.keys()), low = o.low ?? Math.min(...fp.keys());
  return { start: o.start ?? i * 60e6, end: o.end ?? (o.start ?? i * 60e6), open: o.open ?? low, high, low, close: o.close ?? high, volume: o.volume ?? vol, trades: o.trades ?? 1,
    buy: o.buy ?? buy, sell: o.sell ?? sell, noAggressor: o.sides === false, fp, fpMissing: false };
}
/** A plain bar from high / low (no price rows); delta d as buy − sell with volume v. */
const hl = (i, h, l, o = {}) => ({ start: o.start ?? i * 60e6, end: o.start ?? i * 60e6, open: o.open ?? l, high: h, low: l, close: o.close ?? h, volume: o.volume ?? 100, trades: 1,
  buy: o.buy ?? 50 + (o.delta ?? 0) / 2, sell: o.sell ?? 50 - (o.delta ?? 0) / 2, noAggressor: o.sides === false, fp: new Map(), fpMissing: true });
const lib = (id, bars, p = {}, extra = {}) => computeStudy(id, bars, { p, ...extra });

test('registry: own studies are separate, versioned, resolvable by computeStudy, declare a unit per output and are chart study types', () => {
  assert.equal(OWN_STUDIES_VERSION, 3); // bumped at the chart-studies-final merge (C7 in Auction Gap, Confluence, Volume Swing)
  for (const [id, d] of Object.entries(OWN_STUDIES)) {
    assert.ok(!STUDYLIB[id], id + ' not in the conventional library');
    assert.equal(studyDef(id), d);
    assert.match(d.label, /TradeDesk definition/, id + ' named as TradeDesk\'s own');
    for (const [o] of d.outputs) assert.ok(['level', 'distance', 'volume', 'count', 'none'].includes(d.units[o]), id + '.' + o + ' unit');
    assert.ok(sd.STUDY_DEFS['lib:' + id], id + ' chart study type');
  }
  assert.equal(outputUnit('tdorp', 'up1'), 'level'); assert.equal(outputUnit('tdagap', 'gap'), 'distance'); assert.equal(outputUnit('tdeffort', 'z'), 'none');
  assert.deepEqual(checkStudyParams('tdeffort', { length: 0 }), ['length must be a number 2–500']);
  assert.throws(() => computeStudy('tdnothing', []), /unknown study/);
  // Pane studies get a lower pane; their zones are also drawn on the price pane (priceMarks).
  assert.equal(sd.libPlace('lib:tdeffort', sd.STUDY_DEFS['lib:tdeffort'].defaults), 'pane');
  assert.equal(sd.libPlace('lib:tdfvg', sd.STUDY_DEFS['lib:tdfvg'].defaults), 'overlay');
  assert.deepEqual(sd.syncStudyPanes([], [{ id: 'e', type: 'lib:tdeffort', enabled: true, settings: { place: 'pane' } }]).map(p => p.study), ['study:e']);
  // Display: levels and distances × tick size, everything else as computed.
  const v = sd.libDisplayValues('lib:tdagap', {}, { gap: [40], prevClose: [18000], fillPct: [60] }, 0.25).values;
  assert.deepEqual([v.gap[0], v.prevClose[0], v.fillPct[0]], [10, 4500, 60]);
});

// ---- E09 TD Effort -------------------------------------------------------------------------------------------------

/** 20 bars with effort 50 each (body 0 → ÷1, volume 50; balanced sides → no direction), then the validation bar, then one more. */
function effortBars(over = {}) {
  const bars = []; for (let i = 0; i < 20; i++) bars.push(bar(i, { rows: [[17990, 25, 25]], open: 17990, close: 17990 }));
  // Validation bar: open 18000, close 18003, volume 600 (buy 420, sell 170, unknown 10); rows 60 / 240 / 200 / 100.
  bars.push(bar(20, { rows: [[18000, 20, 40], [18001, 50, 185, 5], [18002, 60, 135, 5], [18003, 40, 60]], open: 18000, close: 18003, ...over }));
  bars.push(bar(21, { rows: [[18004, 5, 5]], open: 18004, close: 18004 }));
  return bars;
}
test('TD Effort: the validation example — E 200, z 4.0, |Δ| share 0.424 → buy zone over the value area 18001–18003', () => {
  const r = lib('tdeffort', effortBars());
  // E = 600 ÷ max(1, 3) = 200; mean of the previous 20 = 50 → z = 4.0; share = 250 ÷ 590 = 0.4237 ≥ 0.2 → buy.
  assert.equal(r.effort[20], 200); assert.equal(r.z[20], 4); assert.equal(r.dir[20], 1);
  assert.deepEqual([r.z[19], r.z[0]], [_, _], 'warm-up: null until 20 previous bars exist');
  assert.equal(r.z[21], 10 / ((19 * 50 + 200) / 20), 'next bar: 10 ÷ max(1, 0) = 10 vs mean (19 × 50 + 200) ÷ 20');
  // Value area from POC 18001 (240): pairs above 200 + 100 = 300 vs below 60 + 0 → add above → 540 ≥ 420 (70 %) → 18001–18003.
  assert.deepEqual(r._zones.map(z => [z.from, z.bottom, z.top, z.kind, z.to]), [[20, 18001, 18003, 'bull', _]]);
  // The forming bar (the newest) shows z only — no zone until a later bar exists.
  const forming = lib('tdeffort', effortBars().slice(0, 21));
  assert.equal(forming.z[20], 4); assert.deepEqual(forming._zones, []);
});
test('TD Effort: unknown sides → no direction, no zone; no price rows → the bar range, labelled; the zone ends on a completed close below its low', () => {
  const unknown = lib('tdeffort', effortBars({ sides: false }));
  assert.equal(unknown.z[20], 4); assert.equal(unknown.dir[20], _); assert.deepEqual(unknown._zones, []);
  const rowsMissing = effortBars(); rowsMissing[20] = { ...rowsMissing[20], fpMissing: true };
  const z = lib('tdeffort', rowsMissing)._zones[0]; assert.deepEqual([z.bottom, z.top], [18000, 18003]); assert.match(z.label, /bar range: no price rows/);
  // A completed bar closing at 18000 (< 18001) ends it; the same close on the forming (newest) bar does not yet.
  const b = effortBars(); b[21] = bar(21, { rows: [[18000, 5, 5]], open: 18000, close: 18000 });
  assert.equal(lib('tdeffort', b)._zones[0].to, _);
  b.push(bar(22, { rows: [[18010, 1, 1]], open: 18010, close: 18010 }));
  assert.equal(lib('tdeffort', b)._zones[0].to, 21);
  // Gap (an empty bar) inside the 20-bar window: z is null until 20 complete bars follow it.
  const g = effortBars(); g[10] = { ...g[10], trades: 0, volume: 0 };
  assert.equal(lib('tdeffort', g).z[20], _);
});

// ---- E11 TD Opening Range Projections -----------------------------------------------------------------------------

/** One-minute RTH bars of a trading date (CDT: 13:30Z–19:59Z), OR high 18040 / low 18000; after the range one bar reaches 18040 + upTicks. */
function rthSession(date, upTicks, o = {}) {
  const open = us(date + (o.cst ? 'T14:30:00Z' : 'T13:30:00Z')), n = o.minutes ?? 390, out = [];
  for (let k = 0; k < n; k++) {
    const start = open + k * 60e6; let h = 18030, l = 18010;
    if (k === 3) h = 18040; if (k === 7) l = 18000; // the opening range: 18000–18040 (R 40 ticks = 10.00)
    if (k === 40) h = 18040 + upTicks; if (o.downTicks && k === 50) l = 18000 - o.downTicks;
    out.push({ start, end: start, open: l, high: h, low: l, close: h, volume: 10, trades: 1, buy: 5, sell: 5, fp: new Map(), fpMissing: true });
  }
  return out;
}
test('TD Opening Range Projections: the validation example (H 4510.00, L 4500.00, ups 0, 0.5, 0.8, 1.0, 1.6) → 4518.00, 4520.00, 4523.50; broke above 80 %', () => {
  const days = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'], ups = [0, 20, 32, 40, 64]; // × R 40 ticks = 0, 0.5, 0.8, 1.0, 1.6
  const bars = [...days.flatMap((d, k) => rthSession(d, ups[k], { downTicks: k === 1 ? 10 : 0 })), ...rthSession('2026-10-12', 0, { minutes: 35 })];
  const r = lib('tdorp', bars, { minSessions: 5 }, { exchange: 'CME' }), first = days.length * 390 + 30; // today's 09:00 CDT bar completes the 30-minute range
  // Quantiles at (n − 1)·q of 0, 0.5, 0.8, 1.0, 1.6: 50 % → 0.8; 75 % → 1.0; 90 % → 1.0 + 0.6 × 0.6 = 1.36.
  // Levels: 18040 + 0.8 × 40 = 18072 (4518.00); + 40 = 18080 (4520.00); + 54.4 = 18094.4 → 18094 (4523.50).
  assert.deepEqual([r.up1[first], r.up2[first], r.up3[first]], [18072, 18080, 18094]);
  assert.deepEqual([r.orHigh[first], r.orLow[first], r.pAbove[first], r.pBelow[first], r.pBoth[first], r.sessions[first]], [18040, 18000, 80, 20, 20, 5]);
  // Downs 0, 0.25 (session 2 went 10 ticks below), 0, 0, 0 → sorted 0,0,0,0,0.25: 50 % 0, 75 % 0, 90 % 0.6 × 0.25 = 0.15 → 18000, 18000, 18000 − 6 = 17994.
  assert.deepEqual([r.dn1[first], r.dn2[first], r.dn3[first]], [18000, 18000, 17994]);
  assert.equal(r.up1[first - 1], _, 'nothing before the opening range is complete');
  assert.equal(quantile([0, 0.5, 0.8, 1, 1.6], 0.9), 1.36);
  // Adding a session dated after today changes nothing in today's values (and a prefix equals the full run).
  const later = [...bars, ...rthSession('2026-10-13', 200)], r2 = lib('tdorp', later, { minSessions: 5 }, { exchange: 'CME' });
  for (const k of ['up1', 'up2', 'up3', 'dn1', 'pAbove']) assert.deepEqual(r2[k].slice(0, bars.length), r[k]);
  // Default minimum 20 sessions: insufficient history → no projections, OR shown, stated.
  const d = lib('tdorp', bars, {}, { exchange: 'CME' });
  assert.deepEqual([d.up1[first], d.orHigh[first], d.sessions[first]], [_, 18040, 5]); assert.match(d._zones.at(-1).label, /insufficient history \(5 of 20/); assert.equal(d._notes.length, 6, 'each of the six sessions had fewer than 20 earlier ones');
});
test('TD Opening Range Projections: short sessions and sessions missing the opening range are skipped; DST (CST) open at 14:30Z', () => {
  const bars = [...rthSession('2026-10-05', 40), ...rthSession('2026-10-06', 80, { minutes: 200 }), ...rthSession('2026-10-07', 20).slice(10), ...rthSession('2026-10-08', 20, { minutes: 35 })];
  const r = lib('tdorp', bars, { minSessions: 1 }, { exchange: 'CME' }), at = bars.length - 5; // today's first bar after the range
  // Only 10-05 is usable: 10-06 covers 200 of 390 minutes (< 80 %); 10-07 starts 10 minutes late (no bar in the range's first tenth).
  assert.deepEqual([r.sessions[at], r.up1[at]], [1, 18040 + 40]);
  // After the November change the regular open is 14:30Z (08:30 CST): the range completes at 15:00Z.
  const cst = [...rthSession('2026-11-02', 40, { cst: true }), ...rthSession('2026-11-03', 0, { cst: true, minutes: 31 })], c = lib('tdorp', cst, { minSessions: 1 }, { exchange: 'CME' });
  assert.deepEqual([c.up1[cst.length - 2], c.up1[cst.length - 1]], [_, 18080]);
});

// ---- Auction Gap Tracker --------------------------------------------------------------------------------------------

test('Auction Gap Tracker: previous close 4500.00, open 4510.00, low 4504.00 → +40 ticks, 60 % filled; low 4499.75 → filled at that bar', () => {
  const day = (date, rows) => rows.map(([h, l, o, c], k) => ({ start: us(date + 'T13:30:00Z') + k * 60e6, end: 0, open: o, high: h, low: l, close: c, volume: 10, trades: 1, buy: 5, sell: 5, fp: new Map() }));
  const eth = { start: us('2026-10-05T23:00:00Z'), end: 0, open: 18100, high: 18200, low: 17000, close: 18100, volume: 10, trades: 1, buy: 5, sell: 5, fp: new Map() }; // overnight: not RTH
  // Ticks of 0.25: 4500.00 = 18000, 4510.00 = 18040, 4504.00 = 18016, 4499.75 = 17999.
  const bars = [...day('2026-10-05', [[18010, 17990, 18005, 18000]]), eth, ...day('2026-10-06', [[18045, 18030, 18040, 18035], [18036, 18016, 18035, 18020], [18025, 18020, 18021, 18022], [18022, 17999, 18021, 18001]])];
  const r = lib('tdagap', bars, {}, { exchange: 'CME' });
  assert.deepEqual([r.gap[2], r.prevClose[2], r.open[2]], [40, 18000, 18040]);
  assert.deepEqual(r.fillPct.slice(2), [25, 60, 60, 100], '(18040 − 18030) ÷ 40 = 25 %; (18040 − 18016) ÷ 40 = 60 %; only rises; filled');
  assert.deepEqual(r.filled.slice(2), [0, 0, 0, 1]);
  assert.deepEqual([r.gap[1], r.fillPct[1]], [_, _], 'the overnight bar is outside the regular hours');
  assert.equal(r._zones[0].to, 5); assert.match(r._zones[0].label, /filled/);
  // History: a third day opening +10 over 10-06's close 18001 — the one earlier up gap of ≥ 10 ticks (the 40) filled → 100 %; and none for that 40 itself.
  const h = lib('tdagap', [...bars, ...day('2026-10-07', [[18015, 18005, 18011, 18006]])], {}, { exchange: 'CME' });
  assert.deepEqual([h.gap[6], h.fillPct[6], h.histFill[6], h.histFill[2]], [10, 60, 100, _]);
  // Under 4 ticks: reported, not tracked. ETH basis (the chart's sessions): the overnight bar is the previous close.
  const small = [...day('2026-10-05', [[18001, 17999, 18000, 18000]]), ...day('2026-10-06', [[18004, 18002, 18003, 18003]])];
  const s = lib('tdagap', small, {}, { exchange: 'CME' }); assert.deepEqual([s.gap[1], s.fillPct[1], s._zones.length], [3, _, 0]);
  const e = lib('tdagap', bars, { basis: 'eth' }, { exchange: 'CME', sessionOf: x => x >= us('2026-10-05T22:00:00Z') ? 2 : 1 });
  assert.deepEqual([e.gap[1], e.prevClose[1]], [18100 - 18000, 18000]);
  // Boundary (definition: "filled when price trades at the previous close"): a low exactly at 4500.00 fills; one tick above does not.
  const at = lib('tdagap', [...bars.slice(0, 2), ...day('2026-10-06', [[18045, 18030, 18040, 18035], [18036, 18000, 18035, 18020]])], {}, { exchange: 'CME' });
  assert.deepEqual(at.filled.slice(2, 4), [0, 1], 'low = previous close fills');
  const above = lib('tdagap', [...bars.slice(0, 2), ...day('2026-10-06', [[18045, 18030, 18040, 18035], [18036, 18001, 18035, 18020]])], {}, { exchange: 'CME' });
  assert.deepEqual([above.filled[3], above.fillPct[3]], [0, 97.5], 'one tick above: (18040 − 18001) ÷ 40 = 97.5 %, not filled');
});

// ---- Confluence Identifier ------------------------------------------------------------------------------------------

test('Confluence Identifier: call wall 5011.75, prev POC 5012.25, prev high 5012.75, VWAP 5013.00, IB high 5020.00 → one cluster at 5012.25, score 3, confirmed', () => {
  const t = p => Math.round(p / 0.25), L = (p, type, final = true) => ({ price: t(p), type, final });
  const c = confluenceClusters([L(5013, 'vwap', false), L(5020, 'ibHigh'), L(5011.75, 'callWall'), L(5012.25, 'prevPoc'), L(5012.75, 'prevHigh')], 4, 3);
  // From 5011.75 take every level ≤ 5012.75 (4 ticks): {5011.75, 5012.25, 5012.75}; then VWAP alone; IB high alone.
  assert.deepEqual(c.map(x => [x.price * 0.25, x.score, x.confirmed, x.members.length]), [[5012.25, 3, true, 3]]);
  // With VWAP inside the tolerance the cluster is provisional (a developing member).
  assert.equal(confluenceClusters([L(5012, 'vwap', false), L(5012.25, 'prevPoc'), L(5012.75, 'prevHigh')], 4, 3)[0].confirmed, false);
  // Distinct types: two naked POCs are one type.
  assert.deepEqual(confluenceClusters([L(5000, 'nakedPoc'), L(5000.25, 'nakedPoc'), L(5000.5, 'prevLow')], 4, 3), []);
});
test('Confluence Identifier on bars: the previous session\'s high / low / close and POC / value area meet the developing VWAP', () => {
  // Session 1 (key 1): one price 100 → high = low = close = POC = VAH = VAL = 100 (six types). Session 2 trades at 101.
  const bars = [bar(0, { rows: [[100, 5, 5]] }), bar(1, { rows: [[101, 2, 2]] })], sessionOf = s => s < 60e6 ? 1 : 2;
  const r = lib('tdconfluence', bars, { ib: 0 }, { sessionOf, exchange: 'CME' });
  // At bar 1: prev H/L/C/POC/VAH/VAL at 100, VWAP 101, dev POC 101 → one cluster of 8 levels, 8 types, mean (6 × 100 + 2 × 101) ÷ 8 = 100.25 → 100.
  assert.deepEqual([r.price[1], r.score[1], r.count[1], r.confirmed[1]], [100, 8, 1, 0]);
  assert.deepEqual([r.price[0], r.count[0]], [_, 0], 'session 1: VWAP and dev POC only (2 types)');
  assert.match(r._zones[0].label, /×8 .*VWAP.*\(provisional\)/);
});

// ---- Divergence Detector -----------------------------------------------------------------------------------------------

/** Zig Zag 20 ticks: low b0 (4995) confirmed at b1; high b1 5020 at b2; low b2 4998 at b3; high b4 5028 at b5. CVD at b1 +1500, at b4 +900. */
const divBars = (o = {}) => [hl(0, 5000, 4995, { delta: 500 }), hl(1, 5020, 5005, { delta: 1000 }), hl(2, 5005, 4998, { delta: -300 }), hl(3, 5019, 5000, { delta: -100, sides: o.unknown3 ? false : true }), hl(4, 5028, 5015, { delta: -200 }), hl(5, 5010, 5005, { delta: 0 })];
test('Divergence Detector: SH1 5020 (CVD +1500), SH2 5028 (CVD +900) → bearish divergence at SH2\'s confirmation bar, nothing before', () => {
  const r = lib('tddiv', divBars());
  assert.deepEqual(r.ind, [500, 1500, 1200, 1100, 900, 900]);
  assert.deepEqual(r.signal, [0, 0, 0, 0, 0, -1]);
  assert.deepEqual(r._marks.map(m => [m.index, m.tick, m.known, m.label]), [[4, 5028, 5, 'bear div (vs 5020t)']]);
  assert.deepEqual(lib('tddiv', divBars().slice(0, 5)).signal, [0, 0, 0, 0, 0], 'before the confirming bar: nothing');
  // Unknown sides at b3 → CVD null from there to the session end → no divergence.
  const u = lib('tddiv', divBars({ unknown3: true })); assert.deepEqual([u.ind[4], u.signal[5]], [_, 0]);
  // More than maxBars apart: not compared.
  assert.equal(lib('tddiv', divBars(), { maxBars: 2 }).signal[5], 0);
});

// ---- FVG Identifier, Gap Detector -----------------------------------------------------------------------------------

test('FVG Identifier: 100/95, 108/99, 112/104 → bullish FVG 100–104; low 102 → mitigated; low 100 → filled', () => {
  const b = [hl(0, 100, 95), hl(1, 108, 99), hl(2, 112, 104), hl(3, 113, 102), hl(4, 114, 100)];
  const r = lib('tdfvg', b);
  assert.deepEqual([r.bullBottom[2], r.bullTop[2], r.count[2], r.mitigated[2]], [100, 104, 1, 0]);
  assert.deepEqual([r.count[3], r.mitigated[3]], [1, 1], 'midpoint 102 reached');
  assert.deepEqual([r.count[4], r.bullTop[4]], [0, _], 'traded through to 100: filled');
  assert.deepEqual(r._zones.map(z => [z.from, z.known, z.to, z.filled]), [[1, 2, 4, true]]);
  assert.match(lib('tdfvg', b.slice(0, 3))._zones[0].label, /forming/);
  assert.equal(lib('tdfvg', [hl(0, 100, 95), hl(1, 108, 99), hl(2, 112, 100.5)]).count[2], 0, 'under the 1-tick minimum');
});
test('Gap Detector: 5005/5000 then 5010/5007 → gap 5005–5007; low 5006 → 5005–5006 (50 %); low 5005 → filled', () => {
  const b = [hl(0, 5005, 5000), hl(1, 5010, 5007), hl(2, 5012, 5006), hl(3, 5011, 5005)];
  const r = lib('tdgap', b);
  assert.deepEqual([r.upBottom[1], r.upTop[1], r.remaining[1]], [5005, 5007, 100]);
  assert.deepEqual([r.upBottom[2], r.upTop[2], r.remaining[2]], [5005, 5006, 50]);
  assert.deepEqual([r.count[3], r.upTop[3]], [0, _]);
  assert.match(lib('tdgap', b.slice(0, 2))._zones[0].label, /forming/, 'provisional while bar 1 is forming');
  const dn = lib('tdgap', [hl(0, 5010, 5007), hl(1, 5005, 5000)]); assert.deepEqual([dn.dnBottom[1], dn.dnTop[1]], [5005, 5007]);
});

// ---- Session Imbalance ------------------------------------------------------------------------------------------------

test('Session Imbalance: rows 5000 400/300, 5001 100/1,350, 5002 120/500, 5003 90/420 → stacked buy zone 5001–5003; ratio 0.567', () => {
  // Two bars of one session whose rows sum to the example (bid = sell aggressor, ask = buy aggressor).
  const b = [bar(0, { rows: [[5000, 200, 150], [5001, 100, 600], [5002, 120, 0]] }), bar(1, { rows: [[5000, 200, 150], [5001, 0, 750], [5002, 0, 500], [5003, 90, 420]] })];
  const r = lib('tdsessimb', b, {}, { sessionOf: () => 1 });
  // Buy at t: ask(t) ≥ 3 × bid(t − 1) and ≥ 50: 5001 1,350 ≥ 1,200 ✓; 5002 500 ≥ 300 ✓; 5003 420 ≥ 360 ✓; 5000: no row below (skip).
  assert.deepEqual([r.buyRows[1], r.sellRows[1], r.stackedBuy[1], r.stackedSell[1]], [3, 0, 1, 0]);
  assert.ok(near(r.ratio[1], 1860 / 3280)); assert.equal(r.ratio[1].toFixed(3), '0.567');
  assert.deepEqual(r._zones.filter(z => z.known === 1).map(z => [z.bottom, z.top, z.kind]), [[5001, 5003, 'bull']]);
  // Developing: at bar 0 the session's rows give 5001 600 ≥ 3 × 200 → one buy row only; no stacked zone yet.
  assert.deepEqual([r.buyRows[0], r.stackedBuy[0]], [1, 0]);
  // The footprint's "minimum" zero rule counts the edge row 5000 (ask 300 ≥ 50 × 3) → 4 buy rows, stacked 5000–5003.
  const m = lib('tdsessimb', b, { zero: 'minimum' }, { sessionOf: () => 1 }); assert.equal(m.buyRows[1], 4);
  // A bar without sides is left out and counted; a new session starts from empty rows.
  const u = lib('tdsessimb', [...b, bar(2, { rows: [[5010, 900, 0]], sides: false })], {}, { sessionOf: () => 1 }); assert.deepEqual([u.unsided[2], u.buyRows[2]], [1, 3]);
  const s2 = lib('tdsessimb', [...b, bar(2, { rows: [[5010, 10, 10]] })], {}, { sessionOf: s => s < 120e6 ? 1 : 2 }); assert.deepEqual([s2.buyRows[2], s2.ratio[2]], [0, 0]);
});

// ---- Shift Candle -----------------------------------------------------------------------------------------------------

test('Shift Candle: three down bars (Δ −200, −150, −250; mean 200), previous high 5004; up bar Δ +320, close 5005 → bullish; Δ +290 → not', () => {
  const run = [hl(0, 5010, 5006, { open: 5010, close: 5007, delta: -200 }), hl(1, 5008, 5003, { open: 5007, close: 5004, delta: -150 }), hl(2, 5004, 5000, { open: 5004, close: 5001, delta: -250 })];
  const up = d => hl(3, 5006, 5000, { open: 5001, close: 5005, delta: d });
  assert.deepEqual(lib('tdshift', [...run, up(320)]).signal, [_, _, _, 1]);
  assert.deepEqual(lib('tdshift', [...run, up(290)]).signal, [_, _, _, 0], '290 < 1.5 × 200');
  assert.deepEqual(lib('tdshift', [...run, { ...up(320), close: 5004 }]).signal[3], 0, 'not beyond the previous high');
  assert.deepEqual(lib('tdshift', [...run, { ...up(320), close: 5004 }], { beyond: 0 }).signal[3], 1, 'option off');
  assert.equal(lib('tdshift', [...run, up(320)])._marks[0].confirmed, false, 'on the forming bar: provisional');
  // Unknown sides on the bar or in the run: never qualifies (null).
  assert.equal(lib('tdshift', [...run, up(320)].map((b, i) => i === 1 ? { ...b, noAggressor: true } : b)).signal[3], _);
});

// ---- Swing Point, E04 swing legs, Volume Swing ---------------------------------------------------------------------

test('Swing Point 2/2: highs 10, 12, 15, 13, 11 → swing high at bar 2, known only from bar 4\'s completion; 10, 12, 15, 15, 11 → none', () => {
  const hs = h => h.map((x, i) => hl(i, x, x - 5));
  const r = lib('tdswing', hs([10, 12, 15, 13, 11]));
  assert.deepEqual(r.high, [_, _, _, _, 15]);
  assert.deepEqual(r._marks.filter(m => m.confirmed).map(m => [m.index, m.known]), [[2, 4]]);
  assert.deepEqual(lib('tdswing', hs([10, 12, 15, 15, 11])).high, [_, _, _, _, _]);
  // Lines (option): extended until taken out by a later higher high.
  assert.deepEqual(lib('tdswing', hs([10, 12, 15, 13, 11, 16]), { lines: 1 })._zones.map(z => [z.from, z.to, z.top]), [[2, 5, 15]]);
});
/** E04 example: (H/L) b0 10/8, b1 14/11, b2 13/9, b3 12/7, b4 12/10; volumes b2 300, b3 500. */
const e04 = () => [[10, 8, 9, 100], [14, 11, 12, 200], [13, 9, 10, 300], [12, 7, 8, 500], [12, 10, 11, 50]].map(([h, l, c, v], i) => {
  const rows = [[l, v / 2, v / 2]]; return { ...bar(i, { rows, high: h, low: l, close: c, open: c }), volume: v, buy: v / 2 + i, sell: v / 2 - i, end: i * 60e6 + 59e6 };
});
test('E04 swing legs (reversal 4 ticks): high b1 confirmed at b2, low b3 at b4; completed leg b2–b3 volume 800; before b4 it is the developing leg', () => {
  const set = { ...defaultLayoutSettings(), layout: 'swings', reversal: 4, sessions: 10 }, fmt = u => 'm' + u / 60e6;
  const r = swingsLayout(e04(), set, { fmt });
  assert.deepEqual(r.profiles.map(d => [d.first, d.last, d.profile.total, d.developing, d.swing.from.index, d.swing.to?.index ?? _, d.swing.to?.confirmedAt ?? _]),
    [[1, 1, 200, false, 0, 1, 2], [2, 3, 800, false, 1, 3, 4], [4, 4, 50, true, 3, _, _]]);
  // Leg statistics (shared with Volume Swing): 800, Δ (152 − 148) + (253 − 247) = 10, 14 − 7 = 7 ticks, 114.29 per tick, b2 start to b3's last trade 119 s.
  const st = r.profiles[1].swing.stats; assert.deepEqual([st.volume, st.delta, st.ticks, st.seconds], [800, 10, 7, 119]); assert.equal(st.perTick.toFixed(2), '114.29');
  assert.match(r.profiles[1].notes[0].text, /swing high 14t at m1, confirmed by the bar of m2 to swing low 7t at m3, confirmed by the bar of m4 · V 800/);
  assert.ok(r.notes.some(n => /whole bars: the swing bar's volume belongs to the leg it ends/.test(n.text)));
  // Before b4 completes (bars b0–b3): b2–b3 is the developing leg, stated as provisional.
  const p = swingsLayout(e04().slice(0, 4), set, { fmt });
  assert.deepEqual(p.profiles.map(d => [d.first, d.last, d.developing]), [[1, 1, false], [2, 3, true]]);
  assert.ok(p.profiles[1].notes.some(n => /provisional: when its end swing is confirmed/.test(n.text)));
  // Settings: the reversal mode and its values are read and checked.
  assert.deepEqual(readLayoutSettings({ revMode: 'atr', revAtr: 2 }).settings.revMode, 'atr');
  assert.deepEqual(readLayoutSettings({ revMode: 'bogus', revPercent: 0 }).problems, ['session profiles: unknown swing reversal mode "bogus": ticks used', 'session profiles: swing reversal percent must be 0.01–50: 0.1 used']);
});
test('E04 reversal modes: ATR multiple of ATR(n) at the swing bar; percent of the swing price', () => {
  // True ranges (prior close): b0 2; b1 max(3, |14 − 9|, |11 − 9|) = 5; b2 max(4, 1, 3) = 4; b3 max(5, 2, 3) = 5; b4 max(2, 4, 2) = 4. ATR(1) = TR.
  // ×1: low b0 confirmed at b1 (14 − 8 = 6 ≥ 2); high b1 at b2 (14 − 9 = 5 ≥ 5); low b3 at b4 (12 − 7 = 5 ≥ 5). ×2: high b1 needs 10 → only the first.
  const piv = p => lib('zigzag', e04(), { mode: 'atr', atrLength: 1, ...p })._pivots.map(q => [q.index, q.kind, q.confirmedAt]);
  assert.deepEqual(piv({ atrMult: 1 }), [[0, 'low', 1], [1, 'high', 2], [3, 'low', 4]]);
  assert.deepEqual(piv({ atrMult: 2 }), [[0, 'low', 1]]);
  // ATR(3) is null at bars 0 and 1: the candidate swings there (low b0, high b1) cannot be confirmed — none at all in these bars.
  assert.deepEqual(piv({ atrMult: 1, atrLength: 3 }), []);
  // Percent 40 % of the swing price: low 8 needs 3.2 → b1 (6); high 14 needs 5.6 → not b2 (14 − 9 = 5) but b3 (14 − 7 = 7); low 7 needs 2.8 → b4 (5).
  assert.deepEqual(lib('zigzag', e04(), { mode: 'percent', percent: 40 })._pivots.map(q => [q.index, q.confirmedAt]), [[0, 1], [1, 3], [3, 4]]);
  const s = swingsLayout(e04(), { ...defaultLayoutSettings(), layout: 'swings', revMode: 'atr', revAtr: 1 }); assert.match(s.notes[0].text, /1 × ATR\(14\)/);
});
test('Volume Swing: the E04 leg b2–b3 → 800, travel 7 ticks, 114.29 per tick; the developing leg provisional', () => {
  const r = lib('tdvolswing', e04(), { reversal: 4 });
  assert.deepEqual([r.lastVolume[4], r.lastTicks[4], r.lastDelta[4]], [800, 7, 10]); assert.equal(r.lastPerTick[4].toFixed(2), '114.29');
  // At b3 (before b4 completes): the last completed leg is b1 (from low 8 to high 14: 6 ticks, 200); the developing leg b2–b3 holds 800.
  assert.deepEqual([r.lastVolume[3], r.lastTicks[3], r.legVolume[3]], [200, 6, 800]);
  assert.deepEqual(r._marks.map(m => [m.index, m.confirmed, m.known]), [[1, true, 2], [3, true, 4], [4, false, 4]]);
  // A bar without sides: delta null, labelled partial with the known part.
  const u = e04(); u[2] = { ...u[2], noAggressor: true }; const ru = lib('tdvolswing', u, { reversal: 4 });
  assert.equal(ru.lastDelta[4], _); assert.match(ru._marks[1].label, /Δ partial \+6/);
});

// ---- Imbalance Rejector -----------------------------------------------------------------------------------------------

test('Imbalance Rejector: buy zone 5001–5003; a bar low 5002 close 5002, next close 5004 → rejection at bar 2; a close at 5000 first → failed', () => {
  // Bar 0 rows (sell, buy): 5000 10/0, 5001 0/40, 5002 2/30, 5003 2/20 → buy imbalances 5001 (40 ≥ 3 × 10), 5002 (30 vs 0: ≥ 5 × 3), 5003 (20 ≥ 6).
  const z = bar(0, { rows: [[5000, 10, 0], [5001, 0, 40], [5002, 2, 30], [5003, 2, 20]], open: 5000, close: 5003 });
  const r = lib('tdimbrej', [z, hl(1, 5005, 5002, { open: 5004, close: 5002 }), hl(2, 5005, 5002, { open: 5002, close: 5004 }), hl(3, 5006, 5004, { close: 5006 })]);
  assert.deepEqual(r._zones.map(x => [x.bottom, x.top, x.kind]), [[5001, 5003, 'bull']]);
  assert.deepEqual(r.signal, [0, 0, 1, 0]);
  const f = lib('tdimbrej', [z, hl(1, 5005, 5002, { open: 5004, close: 5002 }), hl(2, 5003, 4999, { open: 5002, close: 5000 }), hl(3, 5006, 5002, { close: 5006 })]);
  assert.deepEqual([f.signal, f._zones[0].to, f._zones[0].filled, f.active[3]], [[0, 0, 0, 0], 2, true, 0]);
  // Watched for the touch bar and the next 3: a close above on the 5th bar is not a rejection of that touch.
  const slow = [z, hl(1, 5004, 5002, { close: 5002 }), ...[2, 3, 4].map(i => hl(i, 5003.5, 5002.5, { close: 5003 })), hl(5, 5006, 5004, { open: 5004, close: 5005 })];
  assert.deepEqual(lib('tdimbrej', slow).signal, [0, 0, 0, 0, 0, 0]);
});

// ---- Inverse Cyber Cycle two-line ---------------------------------------------------------------------------------------

test('Inverse Cyber Cycle two-line: a line at α 0.07 equals the single-line study bar for bar; the cross is where sign(A − B) changes', () => {
  let s = 11; const rnd = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31; let px = 4000; const bars = [];
  for (let i = 0; i < 200; i++) { const o = px; px += Math.round((rnd() - 0.5) * 16); bars.push({ start: i * 60e6, open: o, high: Math.max(o, px) + 2, low: Math.min(o, px) - 2, close: px, volume: 1, trades: 1 }); }
  const x = bars.map(b => (b.high + b.low) / 2), one = lib('icycle', bars, { alpha: 0.07 }, { x, tickSize: 0.25 }).icycle;
  const two = lib('icycle2', bars, { lengthA: 2 / 0.07 - 1, lengthB: 28 }, { x, tickSize: 0.25 });
  two.a.forEach((v, i) => assert.ok(v === one[i] || near(v, one[i], 1e-12), 'bar ' + i));
  const r = lib('icycle2', bars, {}, { x, tickSize: 0.25 });
  let prev = 0, crosses = 0;
  r.a.forEach((a, i) => { if (a == null || r.b[i] == null) return; const sg = Math.sign(a - r.b[i]); assert.equal(r.signal[i], prev && sg && sg !== prev ? sg : 0, 'bar ' + i); if (sg) { if (prev && sg !== prev) crosses++; prev = sg; } });
  assert.ok(crosses >= 3, 'the series crosses');
  assert.deepEqual(two.b, lib('icycle', bars, { alpha: 2 / 29 }, { x, tickSize: 0.25 }).icycle, 'Cycle B length 28 = α 2/29');
});

// ---- every own study: no future data, units by transformation ------------------------------------------------------------

/** Three trading days of one-minute bars from a real tape (sides, price rows), ETH and RTH, with a missing hour and a history bar without sides. */
function realBars() {
  let s = 5; const rnd = () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const tape = new Tape(4); let px = 18000;
  for (const day of ['2026-10-05', '2026-10-06', '2026-10-07']) {
    const t0 = us(day + 'T12:00:00Z');
    for (let m = 0; m < 600; m++) {
      if (day === '2026-10-06' && m >= 200 && m < 260) continue; // a missing hour (no bars)
      for (let k = 0; k < 4; k++) { px += Math.round((rnd() - 0.5) * 6); tape.push(t0 + m * 60e6 + k * 9e6, px, 1 + Math.floor(rnd() * 30), rnd() < 0.5 ? 1 : rnd() < 0.9 ? -1 : 0, 0); }
    }
  }
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, 0); b.update(tape);
  const bars = b.bars; bars[700] = Object.assign(Object.create(Object.getPrototypeOf(bars[700])), bars[700], { noAggressor: true, history: true }); // a bar without sides
  return bars;
}
test('every own study on every prefix of three days of tape-built bars equals the full run (no future data); outputs exist; prices shift as their units say', () => {
  const bars = realBars(), sessionOf = us0 => Math.floor((us0 / 1e6 + 2 * 3600) / 86400) /* a new session at 22:00Z (17:00 CDT) */, ex = { exchange: 'CME', tickSize: 0.25, sessionOf };
  const params = { tdorp: { minSessions: 1 }, tddiv: { reversal: 12 }, tdvolswing: { reversal: 12 }, tdconfluence: { orp: 1 } };
  for (const id of Object.keys(OWN_STUDIES)) {
    const p = params[id] || {}, full = computeStudy(id, bars, { p, ...ex }), outs = OWN_STUDIES[id].outputs.map(o => o[0]);
    // (histFill needs an earlier gap of the same direction and at least this size: tested by hand in the Auction Gap test.)
    for (const o of outs) assert.ok(full[o].length === bars.length && (full[o].some(v => v != null) || id + '.' + o === 'tdagap.histFill'), id + '.' + o + ' has values');
    for (const k of [1, 2, 31, 90, 400, 640, 641, 700, 701, 1200, bars.length - 1]) {
      const part = computeStudy(id, bars.slice(0, k), { p, ...ex });
      for (const o of outs) assert.deepEqual(part[o], full[o].slice(0, k), id + '.' + o + ' on the first ' + k + ' bars');
      // Zones / marks known by then are the same ones (an end or label may still change later; where and when it began cannot).
      for (const key of ['_zones', '_marks']) if (full[key]) {
        const was = full[key].filter(z => z.known < k - 1 && (z.index ?? z.from) < k - 1).map(z => [z.from ?? z.index, z.known, z.kind]);
        const now = part[key].filter(z => z.known < k - 1 && (z.index ?? z.from) < k - 1).map(z => [z.from ?? z.index, z.known, z.kind]);
        // (Effort's zones need a completed bar; session imbalance and confluence redraw their developing zones each bar.)
        if (['tdfvg', 'tdgap', 'tdswing', 'tdagap', 'tdshift', 'tddiv', 'tdorp', 'tdimbrej', 'tdvolswing'].includes(id)) assert.deepEqual(now, was, id + key + ' known by ' + k);
      }
    }
    // Units by transformation: every price +400 ticks moves levels by 400 and nothing else.
    const sh = bars.map(b => { const c = Object.assign(Object.create(Object.getPrototypeOf(b)), b); c.open += 400; c.high += 400; c.low += 400; c.close += 400; c.fp = new Map([...b.fp].map(([t, r]) => [t + 400, r])); return c; });
    const moved = computeStudy(id, sh, { p, ...ex });
    for (const o of outs) {
      const u = OWN_STUDIES[id].units[o];
      full[o].forEach((v, i) => { if (v == null) { assert.equal(moved[o][i], null, id + '.' + o + ' at ' + i); return; } assert.ok(near(moved[o][i], u === 'level' ? v + 400 : v, 1e-9), `${id}.${o} (${u}) at ${i}: ${moved[o][i]} vs ${v}`); });
    }
  }
});

// ---- chart: own studies draw (overlay, and a pane study's zones on the price pane) ------------------------------------------

test('chart: own studies compute and draw without error — an overlay study and a pane study with its zones on the price pane', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const T0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  [[1, 100, 1, 1], [61, 108, 2, 1], [121, 112, 3, 1], [181, 116, 4, 1], [241, 113, 5, -1]].forEach(([s, t, z, side]) => tape.push(T0 + s * 1e6, t, z, side, 0));
  const studies = [{ id: 'f', type: 'lib:tdfvg', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdfvg'].defaults } }, { id: 'e', type: 'lib:tdeffort', enabled: true, settings: { ...sd.STUDY_DEFS['lib:tdeffort'].defaults, length: 2 } }];
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [{ study: 'study:e', height: 0.2 }], profiles: [], studies, autoScale: false, scaleView: { top: 120, tickPx: 10 } }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' }, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  const v = c.studyValues();
  assert.equal(v.f.error, undefined); assert.equal(v.e.error, undefined);
  // 100/100, 108/108, 112/112 → bullish FVG 100–112? low[2] 112 > high[0] 100 → zone 100–112 known at bar 2.
  assert.deepEqual(v.f.values._zones[0] && [v.f.values._zones[0].bottom, v.f.values._zones[0].top], [100, 112]);
  assert.ok(c.canvas.dataset.ovl_f, 'overlay drawn'); assert.ok(c.canvas.dataset.pane_e !== undefined, 'pane drawn');
});
