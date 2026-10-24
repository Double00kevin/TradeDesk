// Chart residuals batch 2 (`feat/residuals-chart2`, October 22, 2026): the remaining chart-lane code items (MBO-derived
// chart inputs, heatmap book projection, book-only study refresh, TD Wall thickness, TD Reload monitored prices, gamma
// selection on the chart, continuous / corporate history, band-aware ticks, disabled-feature reasons, saved view, keyboard
// access, Inspector start, profile and 11b own-study gaps). Expected values are worked by hand in the comments from the
// definitions (docs/DEFINITIONS.md, docs/STUDIES.md, docs/SESSIONS.md) — never read from the code under test. Synthetic
// fixtures only: not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';

const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const T0 = us('2026-10-07T14:00:00Z'); // 09:00 CDT, trading date 2026-10-07
const tapeOf = (trades, t0 = T0) => { const t = new Tape(4); for (const [s, tick, size, side, flags] of trades) t.push(t0 + s * 1e6, tick, size, side ?? 0, flags ?? 0); return t; };

/** A chart on the minimal DOM with the given trades and config; every fillRect / strokeRect / fillText is recorded with its style. */
async function chartWith({ trades = [], config = {}, host = {}, inst = ES, id = 'sim|CME:ESZ6', t0 = T0, store: extra = {}, width = 900, height = 500 } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = width; root.clientHeight = height; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 130, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  c.calls = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (t, x, y) => c.calls.push(['text', String(t), x, y, o.fillStyle]) : k === 'fillRect' ? (x, y, w, h) => c.calls.push(['fill', x, y, w, h, o.fillStyle]) : k === 'strokeRect' ? (x, y, w, h) => c.calls.push(['stroke', x, y, w, h, o.strokeStyle, (o._dash || []).join(',')]) : k === 'setLineDash' ? d => { o._dash = d; } : k === 'measureText' ? t => ({ width: String(t).length * 6 }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, t0 / 1000) * 1000, tape: tapeOf(trades, t0), ready: true, version: 1, ...extra });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, doc };
}
const redraw = c => { c.calls = []; c.invalidate(); c.frame(); };
const lib = (type, settings = {}, id = type) => ({ id, type, enabled: true, settings });

// ---- F08.02 MBO-derived chart study inputs ----------------------------------------------------------------------------

// 1-minute bars from 09:00 (trades at 10 s, 70 s, 130 s → bars 0, 1, 2). An iceberg on the bid (side +1) first seen at 30 s with
// 10 contracts, grown to 25 at 70 s (known then), and an ask iceberg (side −1) of 4 known at 125 s. Booked where each increase
// became known: bar 0 +10, bar 1 +15, bar 2 −4. A one-bar simple average of the input is the input itself.
// Session total (icebergCum): bar 0 is not at the session open (the session started 08:00 CDT the day before… ETH opens 17:00
// CT), so the run's first session is unknown → null throughout (Pattern Builder's rule, PATTERN.md#mbo).
const ICE = [
  { id: 'a', kind: 'iceberg', time: T0 + 30e6, at: T0 + 30e6, tick: 100, side: 1, size: 25, hist: [[T0 + 30e6, 10], [T0 + 70e6, 25]], detail: {}, u: 0 },
  { id: 'b', kind: 'iceberg', time: T0 + 125e6, at: T0 + 125e6, tick: 104, side: -1, size: 4, detail: {}, u: 0 },
  { id: 'c', kind: 'sweep', time: T0 + 75e6, tick: 101, side: 1, size: 12, detail: { stopRun: true }, u: 0 },
];
const TR3 = [[10, 100, 1, 1], [70, 101, 1, 1], [130, 102, 1, 1]];
test('F08.02 MBO-derived inputs on a chart study: iceberg contracts booked in the bar each increase became known; stop runs; counts by kind', async () => {
  const studies = [lib('lib:ma', { length: 1, src: 'mbo:iceberg' }, 'm1'), lib('lib:ma', { length: 1, src: 'mbo:stop' }, 'm2'), lib('lib:ma', { length: 1, src: 'mbo:count:stopRun' }, 'm3'), lib('lib:ma', { length: 1, src: 'mbo:count:sweep' }, 'm5'), lib('lib:ma', { length: 1, src: 'mbo:icebergCum' }, 'm4')];
  const { c, store } = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 }, studies } });
  store.signals = new Map(ICE.map(x => [x.id, x])); store.mboState = 'ready'; store.signalsVersion++; c.wallNow = () => 1e14;
  c.frame();
  const v = c.studyValues();
  assert.deepEqual(v.m1.values.ma, [10, 15, -4]);
  assert.deepEqual(v.m2.values.ma, [0, 12, 0]); // the stop run (+12, buy) known at 75 s → bar 1
  assert.deepEqual(v.m3.values.ma, [0, 1, 0]); assert.deepEqual(v.m5.values.ma, [0, 0, 0]); // a stop-run sweep counts as a stop run, not a plain sweep (MBO_KINDS)
  assert.deepEqual(v.m4.values.ma, [null, null, null]);
  // Units: never a price input — the study goes to a lower pane.
  const { libInputUnit, libPlace, studyFormFields } = await import('../src/desk/chart/study-defs.ts');
  assert.equal(libInputUnit('lib:ma', { src: 'mbo:iceberg' }), 'volume'); assert.equal(libInputUnit('lib:ma', { src: 'mbo:count:iceberg' }), 'count');
  assert.equal(libPlace('lib:ma', { src: 'mbo:iceberg', place: 'overlay' }), 'pane');
  assert.ok(studyFormFields('lib:ma').find(f => f.key === 'src').options.some(([k]) => k === 'mbo:icebergCum'));
  // Price-only studies do not offer them.
  assert.ok(!studyFormFields('lib:keltner').find(f => f.key === 'src').options.some(([k]) => k.startsWith('mbo:')));
});
test('F08.02 icebergs need the MBO book: refused with the reason (never zeros); stop runs still computed; a count bar\'s newest bar has no end', async () => {
  const studies = [lib('lib:ma', { length: 1, src: 'mbo:iceberg' }, 'm1'), lib('lib:ma', { length: 1, src: 'mbo:stop' }, 'm2')];
  const { c, store } = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 }, studies } });
  store.signals = new Map(ICE.map(x => [x.id, x])); store.mboState = 'unavailable'; store.signalsVersion++; c.wallNow = () => 1e14; c.frame();
  const v = c.studyValues();
  assert.match(v.m1.error, /market-by-order/); assert.deepEqual(v.m2.values.ma, [0, 12, 0]);
  // Tick bars (3 trades each: trades at 10/70/130 s and 140/150/160 s): bar 0 ends at bar 1's start (140 s); the newest bar's
  // end is unknown, so nothing is booked in it. Bar 0 [10 s, 140 s) gets the stop run (75 s) → +12; bar 1 null (unknown end).
  const t2 = await chartWith({ trades: [...TR3, [140, 103, 1, 1], [150, 103, 1, 1], [160, 103, 1, 1]], config: { spec: { kind: 'tick', count: 3 }, studies } });
  t2.store.signals = new Map(ICE.map(x => [x.id, x])); t2.store.signalsVersion++; t2.c.wallNow = () => 1e14; t2.c.frame();
  assert.equal(t2.c.bars.length, 2); assert.deepEqual(t2.c.studyValues().m2.values.ma, [12, null]);
  // A chart study alert carries an MBO input as the server's MBO part (feat/rules-inputs-final, DEFINITIONS B3).
  const { studyAlertStudy } = await import('../src/desk/alert-rules.ts');
  assert.deepEqual(studyAlertStudy(studies[0]).input, { mbo: { f: 'iceberg', p: {} } });
});

// ---- book-only updates recompute book / signal studies, throttled ----------------------------------------------------

test('E10/E15/E16/E20 book-only updates recompute book studies at most every 500 ms of wall time; prints are not needed; other charts untouched', async () => {
  const { BOOK_STUDY_MS } = await import('../src/desk/chart/chart.ts');
  assert.equal(BOOK_STUDY_MS, 500);
  // 250 ms columns, bid 10 / ask 10 at ticks 99 / 101 for the first 140 s, then the bid grows to 40 with no print.
  const T0ms = T0 / 1000, col = (t, bid) => ({ t, k: 1, r: [99, bid, 0, 101, 0, 10], e: 10 });
  const early = [], late = []; for (let t = T0ms; t <= T0ms + 140000; t += 250) early.push(col(t, 10)); for (let t = T0ms + 140250; t <= T0ms + 150000; t += 250) late.push(col(t, 40));
  const studies = [lib('lib:tdscan', {}, 'sc')], config = { spec: { kind: 'time', seconds: 60 }, studies };
  const { c, store } = await chartWith({ trades: TR3, config, store: { fine: early.slice(), fineBase: 0 } });
  let now = Date.now() + 1e6; c.wallNow = () => now;
  const before = c.studyValues(); assert.ok(before.sc.values, before.sc.error);
  store.fine.push(...late); store.heatVersion++; c.frame();
  const after = c.studyValues(); assert.notEqual(after, before, 'heat change recomputes (no print)');
  // Equal to a fresh chart built with every column; the newest bar's bid grew.
  const fresh = await chartWith({ trades: TR3, config, store: { fine: [...early, ...late], fineBase: 0 } });
  assert.deepEqual(after.sc.values.B, fresh.c.studyValues().sc.values.B);
  assert.ok(after.sc.values.B[2] > before.sc.values.B[2], after.sc.values.B[2] + ' > ' + before.sc.values.B[2]);
  store.heatVersion++; now += 200; c.frame(); assert.equal(c.studyValues(), after, 'within 500 ms: held');
  now += 300; c.frame(); const third = c.studyValues(); assert.notEqual(third, after, 'held change applied by a later frame');
  now += 1000; c.frame(); assert.equal(c.studyValues(), third, 'nothing new: not recomputed');
  // Signals: a signal-only change recomputes an MBO-input study, not a chart with only price studies.
  const p = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 }, studies: [lib('lib:ma', { length: 2 }, 'ma')] } });
  p.c.wallNow = () => now; const v0 = p.c.studyValues(); p.store.heatVersion++; p.store.signalsVersion++; p.c.frame(); assert.equal(p.c.studyValues(), v0);
  const m = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 }, studies: [lib('lib:ma', { length: 1, src: 'mbo:stop' }, 'ms')] } });
  m.c.wallNow = () => now; assert.deepEqual(m.c.studyValues().ms.values.ma, [0, 0, 0]);
  m.store.signals = new Map([['c', ICE[2]]]); m.store.signalsVersion++; m.c.frame();
  assert.deepEqual(m.c.studyValues().ms.values.ma, [0, 12, 0]);
});

// ---- F12.01 heatmap book control ----------------------------------------------------------------------------------------

// Every 250 ms column holds five levels 98…102 and records its MBP range as 99…101 (m), so 98 and 102 are MBO levels.
// Drawn rows per frame: all 5, MBP only 3, MBO only 2 — the ratio of the chart's drawn-row counts.
test('F12.01 heatmap dialog book control: all / MBP / MBO drawn by each column\'s recorded MBP range', async () => {
  const { HEAT_BOOK_FIELD } = await import('../src/desk/panels/chart-panel.ts');
  assert.deepEqual(HEAT_BOOK_FIELD.options.map(([k]) => k), ['all', 'mbp', 'mbo']); assert.equal(HEAT_BOOK_FIELD.key, 'book');
  const T0ms = T0 / 1000, cols = []; for (let t = T0ms; t <= T0ms + 120000; t += 250) cols.push({ t, k: 1, r: [98, 5, 0, 99, 7, 0, 100, 3, 0, 101, 0, 6, 102, 0, 9], e: 10, m: [99, 101] });
  const drawn = async book => { const { c } = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 }, style: 'heatmap', heatmap: { ...(await import('../src/core/heat-view.mjs')).readHeatSettings({ enabled: true, timeRes: 'fine', book }).settings } }, store: { fine: cols, fineBase: 0, coarse: cols, coarseBase: 0 } }); redraw(c); return c.heatInfo.drawn; };
  const all = await drawn('all'), mbp = await drawn('mbp'), mbo = await drawn('mbo');
  assert.ok(all > 0); assert.equal(mbp * 5, all * 3); assert.equal(mbo * 5, all * 2);
});

// ---- E10 / F08.07 / F13.05 TD Wall band thickness by peak size --------------------------------------------------------

// DEFINITIONS E10 validation book (11a fixture): threshold 200 (best-10 median 40 × 5), the 5000 bid wall peaks at 260 →
// weight 260 ÷ 200 = 1.3 → 2 + 12 × 0.3 / 4 = 2.9 px. Thickness rule: 2 px at weight ≤ 1, 14 px at ≥ 5, linear between.
const S = 1e6, Tw = T0, Twms = T0 / 1000;
function wallBook() {
  const cols = []; for (let t = Twms; t <= Twms + 25000; t += 250) {
    const s = (t - Twms) / 1000, wall = s < 13 ? 260 : s < 14 ? 170 : s < 15.75 ? 100 : 50, r = [];
    if (s < 12 || s >= 18) r.push(5002, 40, 0, 5001, 40, 0); if (s >= 18) r.push(5004, 40, 0, 5003, 40, 0);
    r.push(5000, wall, 0); for (let k = 4999; k >= 4990; k--) r.push(k, 40, 0); for (let k = 5005; k <= 5014; k++) r.push(k, 0, 40);
    cols.push({ t, k: 1, r, e: 10 });
  }
  const rows = [[12.5, 5000, 90, -1], [13.5, 5000, 70, -1], [15.5, 5000, 50, -1]]; for (let k = 0; k <= 52; k++) rows.push([k * 0.5 + 0.1, 5005, 1, 1]);
  return { cols, tape: tapeOf(rows.sort((a, b) => a[0] - b[0]), Tw) };
}
test('E10 TD Wall bands: thickness by peak ÷ threshold (2 px … 14 px), centred on the wall price; other zones keep their tick span', async () => {
  const { wallBandPx } = await import('../src/desk/chart/chart.ts');
  assert.deepEqual([wallBandPx(0.5), wallBandPx(1), wallBandPx(3), wallBandPx(5), wallBandPx(9)], [2, 2, 8, 14, 14]);
  const { tdWallStudy } = await import('../src/core/ownflow.mjs');
  const { cols, tape } = wallBook();
  const market = { tape, fine: cols, fineBase: 0, coarse: [], coarseBase: 0, signals: new Map(), mboState: 'empty', inst: { exchange: 'CME', source: 'rithmic', tickSize: 0.25 } };
  const r = tdWallStudy({ bars: [{ start: Tw, end: Tw + 60 * S }], p: { k: 5, floor: 50, persist: 10, maxDist: 10, hold: 4, pullShare: 0.25, levels: 10, expire: 60 }, market });
  const bid = r._zones.find(z => z.kind === 'bull'); assert.equal(bid.top, 5000); assert.equal(bid.weight, 1.3);
  // Drawn: the band's height on the price pane is wallBandPx(1.3) = 2.9 px; a zone without a weight spans one tick (10 px). The
  // band is drawn active (not filled): a filled band still open is a candidate, drawn hollow (fix/legibility-r4).
  const { c } = await chartWith({ trades: TR3, config: { spec: { kind: 'time', seconds: 60 } } });
  c.calls = []; c.drawLibMarks({ id: 'w', type: 'lib:tdwall', enabled: true, settings: {} }, { values: { _zones: [{ ...bid, filled: false, from: 0, to: null, known: 0, top: 110, bottom: 110 }, { from: 0, to: null, known: 0, top: 105, bottom: 105, kind: 'bear' }] } }, []);
  const fills = c.calls.filter(x => x[0] === 'fill');
  assert.ok(Math.abs(fills[0][4] - 2.9) < 1e-9, String(fills[0][4])); assert.ok(Math.abs(fills[0][2] + fills[0][4] / 2 - c.y(110)) < 1e-9);
  assert.ok(Math.abs(fills[1][4] - 10) < 1e-9);
});

// ---- F13.03 / E15 TD Reload monitored prices as a chart setting -------------------------------------------------------

// DEFINITIONS E15 validation book (11a fixture), threshold 90: bid 5000 (price 1250.00 at tick 0.25) is removed and
// reloaded twice → one band at 13.0 s. Monitoring only 1250.00 gives the same band; monitoring only 1250.25 (an ask level
// that never changes) gives none; an off-grid price is refused (never rounded).
function reloadBook() {
  const t0 = Twms, size = s => s < 0.4 ? 150 : s < 2 ? 40 : s < 10 ? 120 : s < 13 ? 20 : 90, cols = [];
  for (let t = t0; t <= t0 + 30000; t += 100) { const s = (t - t0) / 1000, r = []; for (let k = 4981; k <= 4999; k++) r.push(k, 30, 0); r.push(5000, size(s), 0); for (let k = 5001; k <= 5021; k++) r.push(k, 0, 30); cols.push({ t, k: 1, r, e: 10 }); }
  return { cols, trades: [[0.3, 5000, 20, -1], [31, 5001, 1, 1]] };
}
test('F13.03 TD Reload monitored prices: a chart setting on the tick grid; listed levels only; off-grid refused', async () => {
  const { parseMonitoredPrices, studyFormProblems, studyFormFields } = await import('../src/desk/chart/study-defs.ts');
  assert.deepEqual(parseMonitoredPrices('1250, 1249.75;1250', 0.25), { ticks: [4999, 5000], errors: [] });
  assert.deepEqual(parseMonitoredPrices('1250.1 x', 0.25).errors, ['1250.1 is not on the 0.25 tick grid', 'x is not a price']);
  assert.deepEqual(parseMonitoredPrices('', 0.25), { ticks: [], errors: [] });
  assert.match(studyFormProblems('lib:tdreload', { monitored: '1250.1' }, 'CME', 0.25)[0], /not on the 0\.25 tick grid/);
  assert.ok(studyFormFields('lib:tdreload').some(f => f.key === 'monitored' && f.type === 'text'));
  const { cols, trades } = reloadBook();
  const bandsWith = async monitored => {
    const { c } = await chartWith({ trades, config: { spec: { kind: 'time', seconds: 60 }, studies: [lib('lib:tdreload', { threshold: 90, monitored }, 'rl')] }, store: { fine: cols, fineBase: 0 } });
    const v = c.studyValues().rl; return v.error ? v.error : v.values._zones.map(z => [z.top, z.kind]);
  };
  assert.deepEqual(await bandsWith(''), [[5000, 'bull']]);
  assert.deepEqual(await bandsWith('1250.00'), [[5000, 'bull']]);
  assert.deepEqual(await bandsWith('1250.25'), []);
  assert.match(await bandsWith('1250.10'), /monitored prices: 1250\.10 is not on the 0\.25 tick grid/);
});

// ---- F14.04 / E29 / E28 the gamma panel's selection and carry on the chart; refetch without a redraw -----------------

import { packChain, unpackChain, selectChain } from '../src/core/gex.mjs';
import { hedgingProfile } from '../src/core/hedging.mjs';
const CAPTURED = Date.parse('2026-10-01T20:00:00Z'); // the 10-31 expiry is 30 days out
const e29Chain = () => packChain({ source: 'schwab', underlying: 'XYZ', spot: 100, capturedAt: CAPTURED, contracts: [
  { symbol: 'XYZ C100', expiration: '2026-10-31', settlement: 'P', putCall: 'CALL', strike: 100, multiplier: 100, nonStandard: false, gamma: 0.07, iv: 0.2, openInterest: 1000, volume: 1 },
  { symbol: 'XYZ P95', expiration: '2026-10-31', settlement: 'P', putCall: 'PUT', strike: 95, multiplier: 100, nonStandard: false, gamma: 0.045, iv: 0.2, openInterest: 2000, volume: 1 }] });
test('F14.04/E29 the hedging column follows the gamma panel\'s selection and carry (else the definition default), and says which', async () => {
  const { chartHedging, gammaChoiceOf } = await import('../src/desk/chart/options-chart.ts');
  const reply = { chain: e29Chain(), ratio: 41.5 };
  const def = chartHedging(reply, ES, CAPTURED + 60e3), sel = { expiries: 'near', strikes: 'count', count: 40, pct: 5, minDte: 0, maxDte: 45 };
  assert.match(def.choice, /^default selection: .* carry r 0 % \/ q 0 %$/);
  // r 5 %: the shared calculation (the gamma panel's) with the same inputs, at the grid price nearest 101.
  const r5 = chartHedging(reply, ES, CAPTURED + 60e3, gammaChoiceOf({ sel, r: 0.05, q: 0 }));
  const ref = hedgingProfile(selectChain(unpackChain(e29Chain()), sel).contracts, { spot: 100, asOf: CAPTURED, model: 'bs', r: 0.05, q: 0, project: x => x * 41.5 });
  const g101 = ref.grid.find(g => Math.abs(g.x - 101) < 1e-9), row = r5.rows.find(x => Math.abs(x.x - 101) < 1e-9);
  assert.ok(Math.abs(row.change - g101.change) < 1e-9); assert.notEqual(row.change, def.rows.find(x => Math.abs(x.x - 101) < 1e-9).change);
  assert.match(r5.choice, /^gamma panel's selection: expiries near, 40 strikes, DTE 0–45 · carry r 5 % \/ q 0 %$/);
  // DTE 0–7 leaves out the 30-day expiry: nothing to compute (the panel's reason), never the default selection instead.
  const none = chartHedging(reply, ES, CAPTURED + 60e3, gammaChoiceOf({ sel: { ...sel, maxDte: 7 }, r: 0, q: 0 }));
  assert.equal(none.status, 'unavailable');
  // On the chart: a changed choice recomputes the column (cache keyed by it).
  let choice = null; const fixed = { ...reply, chain: unpackChain(reply.chain) };
  const { c } = await chartWith({ trades: [[1, 16600, 1, 1]], config: { profiles: [{ column: 'hedging', width: 120 }] }, host: { optionChain: () => fixed, gammaChoice: () => choice }, t0: CAPTURED * 1000 + 60e6 });
  const a = c.hedgingNow(); choice = { sel, r: 0.05, q: 0 }; const b = c.hedgingNow();
  assert.notEqual(a, b); assert.match(b.choice, /r 5 %/); assert.equal(c.hedgingNow(), b);
});
test('E28/F14.04 chart panel: the heatmap request carries the gamma panel\'s selection and is fetched again within a second of a change, with no redraw', async () => {
  const { win, doc } = installFakeDom();
  const { MarketStore } = await import('../src/desk/store.ts');
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createChartPanel } = await import('../src/desk/panels/chart-panel.ts');
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape: tapeOf([[0, 16600, 1, 1]], us('2026-10-12T14:00:00Z')), ready: true, version: 1 });
  const asked = [];
  const stores = { status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {}, watch: () => ({ store, release() {} }), requestChain: async () => ({ chain: null, note: 'none' }) };
  const ctx = new DeskContext({ request: async (kind, x) => { asked.push([kind, x?.sel]); return kind === 'gex-heatmap' ? { buckets: [] } : { rows: [] }; }, onState: () => () => {} }, stores);
  stores.conn = ctx.conn;
  const panel = createChartPanel(ctx, { marketId: 'sim|CME:ESZ6', link: 'none', config: { historyDays: 0, profiles: [], gexHeat: { enabled: true, opacity: 0.4 }, spec: { kind: 'time', seconds: 300 } } }, doc, () => {});
  doc.body.append(panel.element);
  const area = panel.element.querySelector('.chart-area'); area.clientWidth = 900; area.clientHeight = 500;
  try {
    win.runFrames(); await new Promise(r => setTimeout(r, 5));
    const heat = () => asked.filter(a => a[0] === 'gex-heatmap');
    assert.equal(heat().length, 1); assert.equal(heat()[0][1].count, 40); assert.equal(heat()[0][1].maxDte, 45);
    // A gamma panel on the same market picks ±2 % and DTE 0–7: no frame runs, the timer fetches again.
    const sel = { expiries: 'near', strikes: 'pct', count: 40, pct: 2, minDte: 0, maxDte: 7 };
    ctx.setGammaChoice('sim|CME:ESZ6', 'g1', { sel, r: 0.04, q: 0 });
    await new Promise(r => setTimeout(r, 1150));
    assert.equal(heat().length, 2); assert.deepEqual(heat()[1][1], sel);
    // The panel closing removes its choice: the default again.
    ctx.setGammaChoice(null, 'g1', null); assert.equal(ctx.gammaChoice('sim|CME:ESZ6'), null);
  } finally { panel.dispose(); }
});

// ---- F18.03 continuous series: the volume roll rule, intraday charts, exact ratio prices ---------------------------------

const within = (a, b, tol) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} ≠ ${b} (±${tol})`);
const dayUs = d => Date.parse(d + 'T22:00:00Z') * 1000 - 86400e6; // a daily row's start (the session open the evening before)
const drow = (d, c, v) => ['BAR', 'x', 'k', 'daily', dayUs(d), dayUs(d) + 86400e6 - 1, c - 1, c + 1, c - 2, c, v, 10, 4, 5, null, null, d.replace(/-/g, ''), null];
const mrow = (iso, c) => ['BAR', 'x', 'k', 'minute', us(iso), us(iso) + 60e6 - 1, c, c + 0.5, c - 0.5, c, 3, 2, 1, 1, c, null, null, [[c, 0, 1, 2]]];
const CROLLS = [{ from: 'ESU6', to: 'ESZ6', rollDate: '2026-09-10', expiry: '2026-09-18' }, { from: 'ESZ6', to: 'ESH7', rollDate: '2026-12-10', expiry: '2026-12-18' }];
const rollAt = d => Date.parse(d + 'T22:00:00Z') - 86400e3;
test('F18.03 volume roll rule on the chart (hand-worked): the roll follows the first day the next contract trades more; undecided rolls are refused', async () => {
  const { continuousHistoryOf } = await import('../src/desk/chart/adjust.ts');
  // ESU6 volume 50, 60, 5 on 09-08…09-10; ESZ6 7, 8, 70, 80. The date rule rolls on 09-10. Volume: 09-10 70 > 5 → decided
  // 09-10, effective the next trade date 09-11. Reference: the last daily bar both have before 09-11's open: 09-10 (102 /
  // 106) → difference +4: ESU6 104, 105, 106; ESZ6 09-11 107 actual.
  const rows = { ESU6: [drow('2026-09-08', 100, 50), drow('2026-09-09', 101, 60), drow('2026-09-10', 102, 5)], ESZ6: [drow('2026-09-08', 104, 7), drow('2026-09-09', 105, 8), drow('2026-09-10', 106, 70), drow('2026-09-11', 107, 80)] };
  const base = { symbol: 'ESZ6', exchange: 'CME', root: 'ES', tickSize: 0.25, clockMs: Date.parse('2026-09-12T15:00:00Z'), mode: 'back', rollRows: CROLLS, rollAt, nextTradeDate: d => d === '2026-09-10' ? '2026-09-11' : d };
  const v = await continuousHistoryOf({ ...base, rule: 'volume', fetch: async c => rows[c] });
  assert.deepEqual(v.rows.map(x => [x[16], x[18], x[9], x[19]]), [['20260908', 'ESU6', 104, true], ['20260909', 'ESU6', 105, true], ['20260910', 'ESU6', 106, true], ['20260911', 'ESZ6', 107, false]]);
  assert.match(v.label, /volume rule$/); assert.ok(v.notes.some(n => /ESU6→ESZ6 effective 2026-09-11 \(ESZ6 volume 70 > ESU6 5\)/.test(n)));
  // The date rule on the same rows: 09-10 is ESZ6's own 106 (reference 09-09: 101 / 105 → +4).
  const d = await continuousHistoryOf({ ...base, fetch: async c => rows[c] });
  assert.deepEqual(d.rows.map(x => [x[16], x[18], x[9]]), [['20260908', 'ESU6', 104], ['20260909', 'ESU6', 105], ['20260910', 'ESZ6', 106], ['20260911', 'ESZ6', 107]]);
  // ESZ6 never trades more by the clock (and ESU6 has not expired): the chain's roll to the chart's contract is undecided → refused.
  const low = { ...rows, ESZ6: rows.ESZ6.map(r => { const x = r.slice(); x[10] = 1; return x; }) };
  assert.match((await continuousHistoryOf({ ...base, rule: 'volume', fetch: async c => low[c] })).error, /volume rule: 1 roll\(s\) of the chain not decided by 2026-09-11 \(2026-09-11: ESU6 has no volume\)/);
});
test('F18.03 continuous series on an intraday chart: each contract\'s minute rows in its own span, adjusted by the daily roll difference; no future rows', async () => {
  const { continuousHistoryOf } = await import('../src/desk/chart/adjust.ts');
  const rows = { ESU6: [drow('2026-09-08', 100, 50), drow('2026-09-09', 101, 60)], ESZ6: [drow('2026-09-08', 104, 7), drow('2026-09-09', 105, 8), drow('2026-09-10', 106, 70)] };
  // Roll at 09-10's session open (09-09 22:00 UTC). ESU6 minutes at 09-09 14:00 (101) and 23:00 (after the roll: not used);
  // ESZ6 at 09-09 14:00 (before the roll: not used), 09-10 14:00 (106) and 09-12 16:00 (after the clock: not used).
  const minutes = { ESU6: [mrow('2026-09-09T14:00:00Z', 101), mrow('2026-09-09T23:00:00Z', 101.25)], ESZ6: [mrow('2026-09-09T14:00:00Z', 105), mrow('2026-09-10T14:00:00Z', 106), mrow('2026-09-12T16:00:00Z', 109)] };
  const r = await continuousHistoryOf({ symbol: 'ESZ6', exchange: 'CME', root: 'ES', tickSize: 0.25, clockMs: Date.parse('2026-09-12T15:00:00Z'), mode: 'back', rollRows: CROLLS, rollAt, fetch: async c => rows[c], intraday: { fetch: async c => minutes[c] } });
  assert.deepEqual(r.rows.map(x => [x[4], x[18], x[6], x[7], x[9], x[10], x[19]]), [[us('2026-09-09T14:00:00Z'), 'ESU6', 105, 105.5, 105, 3, true], [us('2026-09-10T14:00:00Z'), 'ESZ6', 106, 106.5, 106, 3, false]]);
  assert.equal(r.rows[0][17], null); assert.equal(r.rows[0][14], null); assert.deepEqual(r.rows[1][17], [[106, 0, 1, 2]]); // adjusted rows lose per-price rows / VWAP
  assert.match(r.label, /intraday$/);
  // The chart asks for an intraday continuous series on a 1-minute chart (with its roll rule), not only on day bars.
  const asked = [];
  const { c } = await chartWith({ t0: us('2026-09-11T14:00:00Z'), trades: [[1, 16008, 1, 1]], config: { spec: { kind: 'time', seconds: 60 }, continuous: 'back', rollRule: 'volume', historyDays: 3, historyPrecision: 'minute' },
    host: { continuousHistory: async (s, mode, days, end, opts) => { asked.push([mode, days, opts]); return { ...r, rolls: [] }; } } });
  try {
    await new Promise(q => setTimeout(q, 10)); redraw(c);
    assert.deepEqual(asked, [['back', 3, { seconds: 60, rule: 'volume' }]]);
    assert.deepEqual(c.bars.slice(0, 2).map(b => b.close), [420, 424]);
    c.setConfig({ rollRule: 'default' }); await new Promise(q => setTimeout(q, 10));
    assert.deepEqual(asked[1], ['back', 3, { seconds: 60, rule: 'default' }]); // another rule: requested again
  } finally { c.dispose(); }
});
test('F18.03 ratio-adjusted bars are drawn and read out at exact prices (off the tick grid), calculations keep grid ticks', async () => {
  const row = (d, c, contract, adjusted) => ['BAR', 'x', 'k', 'daily', dayUs(d), dayUs(d) + 86400e6 - 1, c, c + 1, c - 1, c, 100, 10, 40, 50, null, null, d.replace(/-/g, ''), null, contract, adjusted];
  // 4000 × 1.0010625 = 4004.25 exactly on the grid; 4001 × 1.0010625 = 4005.2510625 → 16021.004250 ticks (grid tick 16021).
  const k = 1.0010625, res = { rows: [row('2026-09-08', 4000 * k, 'ESU6', true), row('2026-09-09', 4001 * k, 'ESU6', true), row('2026-09-10', 4006, 'ESZ6', false)], label: 'ES continuous · ratio-adjusted (proportional) · 1 roll(s): ESU6→ESZ6', notes: [], rolls: [] };
  const { c } = await chartWith({ t0: us('2026-09-11T14:00:00Z'), trades: [[1, 16024, 1, 1]], config: { spec: { kind: 'period', unit: 'day', count: 1 }, continuous: 'ratio', periodDays: 30, historyPrecision: 'minute', autoScale: false, scaleView: { top: 16040, tickPx: 10 } },
    host: { continuousHistory: async () => res } });
  try {
    await new Promise(q => setTimeout(q, 10)); redraw(c);
    const b = c.bars[1]; assert.equal(b.close, 16021); within(b.exact.close, 4001 * k / 0.25, 1e-9); within(c.bars[0].exact.close, 16017, 1e-9);
    assert.equal(c.bars[2].exact, undefined); // the newest contract's own (unadjusted) row
    assert.ok(c.historyNotes.some(n => /1 ratio-adjusted bar\(s\) drawn at exact prices/.test(n)));
    // Drawn: the candle body edge at the exact close (+0.5 tick), not the grid tick's.
    const { ohlcOf, exactPriceText } = await import('../src/desk/chart/chart.ts');
    assert.equal(ohlcOf(b), b.exact); assert.match(exactPriceText(4001 * k), /^4005\.25106[23]$/); assert.equal(exactPriceText(4004.25), '4004.25');
    c.hover = { x: c.x(1), y: 100 }; c.updateReadout(); assert.ok(c.readout.innerHTML.includes('>' + exactPriceText(4001 * k) + '</b>'), c.readout.innerHTML);
  } finally { c.dispose(); }
});

// ---- F18.04 symbol changes joined in the chart; merger treatment (DEFINITIONS #merger) ----------------------------------

const US = { key: 'US:NEWCO', exchange: 'US', symbol: 'NEWCO', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD' };
const urow = (d, c, v = 1000) => ['BAR', 'x', 'k', 'daily', Date.parse(d + 'T13:30:00Z') * 1000, Date.parse(d + 'T20:00:00Z') * 1000, c, c + 1, c - 1, c, v, 10, -1, -1, c, null, d.replace(/-/g, ''), null];
test('F18.04 symbol change and merger joins (hand-worked): old rows before the date, new from it; merger as new-share equivalents; acquirer not joined', async () => {
  const { symbolJoins, joinSymbolRows } = await import('../src/desk/chart/adjust.ts');
  const { readActions } = await import('../src/core/corporate-actions.mjs');
  const acts = readActions([{ type: 'symbol', oldSymbol: 'OLDCO', newSymbol: 'XYZ', exDate: '2026-03-02' }, { type: 'merger', oldSymbol: 'XYZ', newSymbol: 'NEWCO', exDate: '2026-06-10', ratio: 0.5, cash: 10 }, { type: 'merger', oldSymbol: 'A', newSymbol: 'B', exDate: '2026-06-10', ratio: 0 }]);
  assert.deepEqual(acts.problems, ['row 3: merger ratio must be positive (new shares per old share)']);
  // Clock 2026-06-09: the merger has not happened → no join. From 06-10: NEWCO ← XYZ ← OLDCO.
  assert.deepEqual(symbolJoins(acts.actions, 'NEWCO', '2026-06-09'), []);
  const joins = symbolJoins(acts.actions, 'NEWCO', '2026-06-12');
  assert.deepEqual(joins.map(j => [j.kind, j.oldSymbol, j.exDate]), [['merger', 'XYZ', '2026-06-10'], ['symbol', 'OLDCO', '2026-03-02']]);
  // OLDCO 02-27 close 40; XYZ 03-02 close 45 (vol 2,000), 06-09 close 50 (vol 1,000); NEWCO 06-10 close 81.
  // XYZ / OLDCO rows → (price − 10) ÷ 0.5: 40 → 60, 45 → 70, 50 → 80; volume × 0.5. NEWCO's own row unchanged.
  const by = { OLDCO: [urow('2026-02-27', 40), urow('2026-03-02', 41)], XYZ: [urow('2026-02-27', 39), urow('2026-03-02', 45, 2000), urow('2026-06-09', 50)], NEWCO: [urow('2026-06-10', 81)] };
  const r = joinSymbolRows(by, 'NEWCO', joins, 'US');
  assert.deepEqual(r.rows.map(x => [x[16], x[18] ?? 'NEWCO', x[9], x[10]]), [['20260227', 'OLDCO', 60, 500], ['20260302', 'XYZ', 70, 1000], ['20260609', 'XYZ', 80, 500], ['20260610', 'NEWCO', 81, 1000]]);
  assert.equal(r.rows[2][14], 80); // VWAP transformed too
  assert.ok(r.notes[0].startsWith('merger XYZ → NEWCO from 2026-06-10: XYZ as NEWCO-share equivalents'));
  // An acquirer with its own earlier history: not joined (stated), its own rows stand.
  const acq = joinSymbolRows({ ...by, NEWCO: [urow('2026-06-08', 79), urow('2026-06-10', 81)] }, 'NEWCO', joins, 'US');
  assert.deepEqual(acq.rows.map(x => x[16]), ['20260608', '20260610']); assert.match(acq.notes[0], /not joined \(NEWCO has its own history before it/);
});
test('F18.04 on a stock chart: the older symbol\'s rows are requested and joined, its splits applied; nothing before the change\'s date at the clock', async () => {
  const META = { ...US, key: 'US:META', symbol: 'META' };
  // FB → META from 2026-06-09; FB split 2:1 ex 2026-06-08: FB's 06-05 close 190 → 95 (volume × 2); 06-08 close 96 as is.
  const table = [{ type: 'symbol', oldSymbol: 'FB', newSymbol: 'META', exDate: '2026-06-09' }, { type: 'split', symbol: 'FB', exDate: '2026-06-08', ratio: 2 }];
  const { readActions } = await import('../src/core/corporate-actions.mjs');
  const asked = [];
  const mk = async iso => chartWith({ inst: META, id: 'schwab|US:META', t0: us(iso), store: { replayAt: { clockUs: us(iso) } }, trades: [[1, 9800, 1, 1]], config: { spec: { kind: 'period', unit: 'day', count: 1 }, periodDays: 30, historyPrecision: 'minute' },
    host: { corporateActions: () => readActions(table).actions, requestHistory: async () => [urow('2026-06-09', 97), urow('2026-06-10', 98)], requestSymbolHistory: async (s, sym) => { asked.push(sym); return [urow('2026-06-05', 190), urow('2026-06-08', 96)]; } } });
  const { c } = await mk('2026-06-11T15:00:00Z');
  try {
    await new Promise(q => setTimeout(q, 10)); redraw(c);
    assert.deepEqual(asked, ['FB']);
    assert.deepEqual(c.bars.slice(0, 4).map(b => b.close), [9500, 9600, 9700, 9800]);
    assert.ok(c.historyNotes.some(n => n === 'symbol change FB → META from 2026-06-09 joined'));
  } finally { c.dispose(); }
  // Data clock 2026-06-08 (a replay before the change): META's history is its own; FB is not requested.
  asked.length = 0;
  const { c: d } = await mk('2026-06-08T15:00:00Z');
  try { await new Promise(q => setTimeout(q, 10)); assert.deepEqual(asked, []); } finally { d.dispose(); }
});

// ---- F17.02 / F01 band-aware tick counts (chart, footprint, DOM helper) -------------------------------------------------

// A variable-tick table (INC rows): 0.05 below 3.00, 0.10 from 3.00; the engine grid is the gcd 0.05 (index 60 = 3.00).
// 2.90 → 3.10 is 2.90, 2.95, 3.00 (two 0.05 ticks) + 3.10 (one 0.10 tick) = 3 ticks; on the grid that is 4 indices.
const VT = { key: 'CME:VTZ6', exchange: 'CME', symbol: 'VTZ6', tickSize: 0.05, priceDecimals: 2, pointValue: 1000, currency: 'USD', increments: [[-1e300, 'GE', 3, 'LT', 0.05, 2], [3, 'GE', 1e300, 'LT', 0.1, 2]] };
test('F17.02/F01 tick counts across tick bands: reward / risk, the footprint row hover and the DOM spread / change helpers', async () => {
  const { bandTickCount, onBandGrid } = await import('../src/core/reference.mjs');
  assert.equal(bandTickCount(VT, 58, 62), 3); assert.equal(bandTickCount(VT, 62, 58), -3); assert.equal(bandTickCount(VT, 60, 61), null); assert.equal(onBandGrid(VT, 61), false);
  assert.equal(bandTickCount(ES, 100, 104), 4); // one band: unchanged
  const { rewardRisk } = await import('../src/desk/chart/drawings.ts');
  // Long: entry 2.95 (59), stop 2.85 (57), target 3.20 (64). Risk 2 ticks / 0.10; reward 2.95 → 3.00 (1) + 3.00 → 3.20 (2) = 3 ticks / 0.25. Ratio by price 2.5.
  const rr = rewardRisk(59, 57, 64, VT);
  assert.deepEqual([rr.riskTicks, rr.rewardTicks, rr.ratio, +rr.risk.toFixed(10), +rr.reward.toFixed(10), +rr.rewardValue.toFixed(6)], [2, 3, 2.5, 0.1, 0.25, 250]);
  assert.deepEqual([rewardRisk(100, 96, 110, ES).riskTicks, rewardRisk(100, 96, 110, ES).rewardTicks], [4, 10]);
  const { rowTickText } = await import('../src/desk/chart/chart.ts');
  assert.equal(rowTickText(VT, 60, 4), '2 prices (4 grid ticks)'); assert.equal(rowTickText(VT, 56, 4), '4 ticks'); assert.equal(rowTickText(ES, 100, 4), '4 ticks');
  const { spreadInfo, changeFrom } = await import('../src/desk/dom.ts');
  // Bid 2.95 (59), ask 3.10 (62): 1 + 1 = 2 band ticks, 0.15; without the instrument the grid's 3 (the built behaviour).
  assert.equal(spreadInfo({ bid: 59, ask: 62 }, 0.05, undefined, VT).text, '2 ticks (0.15)'); assert.equal(spreadInfo({ bid: 59, ask: 62 }, 0.05).text, '3 ticks (0.15)');
  assert.equal(changeFrom(64, 58, 'ticks', 0.05, 2, VT), '+4'); assert.equal(changeFrom(61, 58, 'ticks', 0.05, 2, VT), '?'); assert.equal(changeFrom(64, 58, 'ticks', 0.05, 2), '+6');
});

// ---- F17.03 disabled-feature reasons in the chart and the heatmap ---------------------------------------------------------

test('F17.03 the chart names disabled / limited features from the capability matrix (featureState\'s reasons); none for a source that has them', async () => {
  const { capabilityMatrix, featureState } = await import('../src/core/capabilities.mjs');
  const spy = { key: 'US:SPY', exchange: 'US', symbol: 'SPY', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD', type: 'ETF' };
  const m = capabilityMatrix('schwab', spy, {});
  const { c } = await chartWith({ inst: spy, id: 'schwab|US:SPY', trades: [[1, 50000, 100, 0]], config: { style: 'footprint', heatmap: { ...(await import('../src/core/heat-view.mjs')).readHeatSettings({ enabled: true }).settings }, panes: [{ study: 'cvd', height: 0.2 }] }, host: { capabilities: () => m } });
  redraw(c);
  const f = JSON.parse(c.canvas.dataset.features), heat = f.find(x => x.feature === 'heatmap');
  assert.deepEqual(new Set(f.map(x => x.feature)), new Set(['footprint', 'heatmap', 'delta'].filter(k => featureState(m, k).state !== 'enabled')));
  assert.equal(heat.state, featureState(m, 'heatmap').state); assert.equal(heat.reason, featureState(m, 'heatmap').reason); assert.equal(heat.state, 'disabled');
  assert.ok(c.calls.some(x => x[0] === 'text' && x[1].startsWith('Disabled — ' + heat.reason.slice(0, 20))));
  // A simulated ES market has trades, sides and depth: nothing disabled, nothing written.
  const sim = capabilityMatrix('sim', ES, {});
  const { c: d } = await chartWith({ config: { style: 'footprint', heatmap: { ...(await import('../src/core/heat-view.mjs')).readHeatSettings({ enabled: true }).settings } }, trades: TR3, host: { capabilities: () => sim } });
  redraw(d); assert.ok(!d.calls.some(x => x[0] === 'text' && x[1].startsWith('Disabled —')));
  assert.deepEqual((d.canvas.dataset.features ? JSON.parse(d.canvas.dataset.features) : []).filter(x => x.state === 'disabled'), []);
});

// ---- F19.01 the chart's horizontal view saved across a reload ----------------------------------------------------------

test('F19.01 the horizontal view (spacing, follow, right-edge time) is saved with the panel and restored on reload; malformed views ignored', async () => {
  const { readTimeView } = await import('../src/desk/chart/chart.ts');
  assert.equal(readTimeView({ spacing: 0, follow: true }), null); assert.equal(readTimeView({ spacing: 10, follow: false }), null); assert.equal(readTimeView('x'), null);
  assert.deepEqual(readTimeView({ spacing: 12, follow: true, right: { t: 5, d: 1 } }), { spacing: 12, follow: true, right: null });
  // Ten 1-minute bars; the user scrolled back so bar 4 (09:04) is at the right edge, 0.25 bar past its centre, spacing 14.
  const trades = Array.from({ length: 10 }, (_, k) => [k * 60 + 1, 100 + k, 1, 1]);
  const { c } = await chartWith({ trades, config: { spec: { kind: 'time', seconds: 60 } } });
  c.view.spacing = 14; c.view.follow = false; c.view.rightIndex = 4.25;
  const saved = JSON.parse(JSON.stringify(c.viewState()));
  assert.deepEqual(saved, { spacing: 14, follow: false, right: { t: T0 + 240e6, d: 0.25 } });
  // A new chart (reload) with two more earlier bars of history in front: the same time stays at the right edge (index 6.25).
  const { installFakeDom: fd } = await import('./helpers/fake-dom.mjs'); const { doc } = fd();
  const { Chart } = await import('../src/desk/chart/chart.ts'); const { defaultChartConfig } = await import('../src/desk/chart/types.ts'); const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const d = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], spec: { kind: 'time', seconds: 60 } }, { requestHistory: async () => [], onConfig() {} });
  assert.equal(d.restoreView(saved), true);
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: segmentStart('CME', T0 / 1000) * 1000, tape: tapeOf([[-120 + 1, 98, 1, 1], [-60 + 1, 99, 1, 1], ...trades]), ready: true, version: 1 });
  d.setStore(store); d.frame();
  assert.equal(d.view.spacing, 14); assert.equal(d.view.follow, false); assert.equal(d.view.rightIndex, 6.25);
  // Following when saved: following again (newest bar at the right margin).
  const e = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [] }, { requestHistory: async () => [], onConfig() {} });
  e.restoreView({ spacing: 9, follow: true }); e.setStore(store); e.frame(); assert.equal(e.view.spacing, 9); assert.equal(e.view.follow, true);
  c.dispose(); d.dispose(); e.dispose();
});

// ---- F02 chart-internal keyboard accessibility -----------------------------------------------------------------------------

test('F02 keyboard bar cursor: Shift+arrows / Home / End move bar by bar, scroll it into view, feed the readout and Inspector, and read the bar aloud', async () => {
  const trades = Array.from({ length: 10 }, (_, k) => [k * 60 + 1, 100 + k, 2, k % 2 ? -1 : 1]);
  const inspected = [];
  const { c } = await chartWith({ trades, config: { spec: { kind: 'time', seconds: 60 } }, host: { onInspect: x => inspected.push(x) } });
  const key = (k, shift = true) => c.overlay.dispatchEvent({ type: 'keydown', key: k, shiftKey: shift, preventDefault() {} });
  redraw(c);
  assert.equal(c.overlay.getAttribute('role'), 'application'); assert.match(c.overlay.getAttribute('aria-label'), /^ESZ6 \(CME\) · 1m candles chart · 10 bars\. Shift\+Left \/ Right: previous \/ next bar/);
  assert.equal(c.live.getAttribute('aria-live'), 'polite');
  key('End'); assert.equal(c.kbCursor, 9);
  // Bar 9: 09:09, one trade at 109 (price 27.25), 2 contracts sold → delta −2.
  assert.match(c.live.textContent, /^Bar 10 of 10, .*09:09.*: open 27\.25, high 27\.25, low 27\.25, close 27\.25, volume 2, delta -2$/);
  key('ArrowLeft'); key('ArrowLeft'); assert.equal(c.kbCursor, 7); assert.equal(c.view.follow, false);
  c.frame(); assert.equal(inspected.at(-1).index, 7); // the Inspector follows the cursor like the pointer
  key('Home'); assert.equal(c.kbCursor, 0); assert.ok(c.view.rightIndex - Math.floor(c.layout.plot.w / c.view.spacing) + 1 <= 0, 'bar 0 scrolled into view');
  key('ArrowLeft'); assert.equal(c.kbCursor, 0); // clamped
  key('Escape', false); assert.equal(c.kbCursor, null); assert.equal(c.live.textContent, '');
  // A user shortcut on Shift+ArrowLeft wins over the cursor.
  c.keymap = { ...c.keymap, 'Shift+ArrowLeft': 'zoomIn' }; const sp = c.view.spacing; key('ArrowLeft'); assert.equal(c.kbCursor, null); assert.ok(c.view.spacing > sp);
});

// ---- F07.04 a group Inspector opened from the panel menu starts on the newest bar of a background-tab chart -----------

test('F07.04 a group Inspector opened while the group\'s chart is in a background tab (never drawn) starts on its newest bar, not the hint', async () => {
  const { doc } = installFakeDom();
  const { MarketStore } = await import('../src/desk/store.ts');
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createChartPanel } = await import('../src/desk/panels/chart-panel.ts');
  const { createInspectorPanel } = await import('../src/desk/panels/inspector-panel.ts');
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: segmentStart('CME', T0 / 1000) * 1000, tape: tapeOf(TR3), ready: true, version: 1 });
  const stores = { status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {}, watch: () => ({ store, release() {} }) };
  const ctx = new DeskContext({ request: async () => ({ rows: [] }), onState: () => () => {} }, stores);
  const panel = createChartPanel(ctx, { marketId: 'sim|CME:ESZ6', link: 'blue', config: { historyDays: 0, spec: { kind: 'time', seconds: 60 } } }, doc, () => {});
  doc.body.append(panel.element); // a background tab: the chart area has no size, so the chart never draws or builds bars itself
  try {
    const insp = createInspectorPanel(ctx, { link: 'blue' }, doc, () => {}), body = insp.element.querySelector('.inspector-body');
    // Newest of the three 1-minute bars: 09:02 (trade at 130 s).
    assert.equal(body.dataset.start, String(T0 + 120e6));
    // Another group with no chart: the hint stays.
    const other = createInspectorPanel(ctx, { link: 'red' }, doc, () => {}); assert.equal(other.element.querySelector('.inspector-body').dataset.start, undefined);
    insp.dispose(); other.dispose();
  } finally { panel.dispose(); }
  // After the chart closes it no longer answers.
  assert.equal([...(ctx.inspectProviders.get('blue') || [])].length, 0);
});

// ---- F09.04 / F09.05 developing levels on composites and typed ranges; floating profile ---------------------------------

test('F09.04/F09.05 developing POC / value area on a composite of two sessions and on a typed range split at its edges (hand-worked)', async () => {
  const { readLayoutSettings, developingKeys } = await import('../src/desk/profiles.ts');
  // Session 10-06: 100 ×5 (09:00 CDT), 101 ×2 (09:01); session 10-07: 101 ×4 (09:00), 102 ×10 (09:01). 1-minute bars 0…3.
  //  bar 0 {100:5} → POC 100, VA 100–100 (5 ≥ 70 % of 5); bar 1 {100:5, 101:2} → POC 100 (5 ≥ 4.9), VA 100–100;
  //  bar 2 {100:5, 101:6} → POC 101; 7.7: above pair 0 < below 100 (5) → VA 100–101; bar 3 + 102:10 → POC 102; 14.7: below pair
  //  101 + 100 = 11 → VA 100–102. The composite's own POC / VA (102, 100–102) equals the last bar's.
  const t6 = us('2026-10-06T14:00:00Z'), t7 = us('2026-10-07T14:00:00Z');
  const tape = new Tape(4); for (const [t, k, q] of [[t6, 100, 5], [t6 + 60e6, 101, 2], [t7, 101, 4], [t7 + 60e6, 102, 10]]) tape.push(t, k, q, 1, 0);
  const { c } = await chartWith({ t0: t6, config: { spec: { kind: 'time', seconds: 60 }, studies: [{ id: 'cp', type: 'vprofiles', enabled: true, settings: { ...readLayoutSettings({}).settings, layout: 'composite', sessions: 2, developing: true } }] } });
  c.store.tape = tape; c.store.version++; c.store.resets++; c.frame(); redraw(c);
  assert.equal(c.bars.length, 4);
  const lay = JSON.parse(c.canvas.dataset.vprofiles_cp);
  assert.deepEqual([lay.profiles[0].poc, lay.profiles[0].val, lay.profiles[0].vah], [102, 100, 102]);
  assert.deepEqual(lay.developing, [[0, [102, 102, 100]]]);
  const dv = c.developingOf('cp', c.studyValues().cp.profiles[0], readLayoutSettings({ layout: 'composite', vaPercent: 70 }).settings);
  assert.deepEqual(dv, { poc: [100, 100, 101, 102], vah: [100, 100, 101, 102], val: [100, 100, 100, 100] });
  // Typed range [09:00:30, 09:02:00) on 10-07: 100 ×4 at 09:00:10 is before it, 101 ×3 at 09:00:40 and 102 ×5 at 09:01:10 are
  // inside, 103 ×9 at 09:02:10 after it. bar 0 {101:3} → 101 / 101–101; bar 1 {101:3, 102:5} → POC 102; 5.6: below 101 (3) → 101–102.
  const { c: r } = await chartWith({ trades: [[10, 100, 4, 1], [40, 101, 3, 1], [70, 102, 5, -1], [130, 103, 9, 1]], config: { spec: { kind: 'time', seconds: 60 }, studies: [{ id: 'rg', type: 'vprofiles', enabled: true, settings: { ...readLayoutSettings({}).settings, layout: 'ranges', ranges: '2026-10-07 09:00:30 → 2026-10-07 09:02', developing: true } }] } });
  redraw(r);
  const p = r.studyValues().rg.profiles[0];
  assert.deepEqual([p.profile.poc, p.profile.val, p.profile.vah, p.first, p.last], [102, 101, 102, 0, 1]);
  assert.deepEqual(r.developingOf('rg', p, readLayoutSettings({ layout: 'ranges', vaPercent: 70 }).settings), { poc: [101, 102], vah: [101, 102], val: [101, 101] });
  // No future data: the same chart cut after 09:00:40 gives bar 0's value only.
  assert.deepEqual(developingKeys(r.bars.slice(0, 1), { segmentOf: p.devScope.segmentOf, keyUs: 1, tape: r.store.tape }, p.devScope.keys, 0, 0, 0.7), { poc: [101], vah: [101], val: [101] });
});
test('F09.04 floating profile: the scope\'s profile in a box at its share of the plot, rows on the price axis; dragging the title strip moves it (saved)', async () => {
  const saved = [];
  const trades = [[1, 100, 3, 1], [2, 102, 7, -1], [3, 101, 2, 0], [61, 104, 10, 1]];
  const { c } = await chartWith({ trades, config: { spec: { kind: 'time', seconds: 60 }, studies: [{ id: 'fl', type: 'vpfloat', enabled: true, settings: { scope: 'visible', left: 0.5, width: 0.2, variant: 'volume', vaPercent: 70 } }] }, host: { onConfig: x => saved.push(x) } });
  redraw(c);
  // Visible bars 0–1: rows 100 ×3, 101 ×2, 102 ×7, 104 ×10 (22) → POC 104; 15.4: below pair 103 + 102 = 7 → 17 → VA 102–104.
  const g = JSON.parse(c.canvas.dataset.vpfloat_fl), W = c.layout.plot.w;
  assert.deepEqual([g.poc, g.val, g.vah, g.total, g.first, g.last], [104, 102, 104, 22, 0, 1]);
  assert.ok(Math.abs(g.x0 - W * 0.5) < 1e-9 && Math.abs(g.w - W * 0.2) < 1e-9);
  // The POC row is drawn at the POC price's y on the chart's price axis.
  assert.ok(c.calls.some(x => x[0] === 'fill' && Math.abs(x[2] - c.y(104.5)) < 1e-9 && x[1] === g.x0));
  // Drag the title strip 90 px right: left = 0.5 + 90 / W, saved with the chart.
  const strip = c.floatGeom.find(q => q.id === 'fl'), ov = c.overlay, ev = (type, x, y) => ov.dispatchEvent({ type, offsetX: x, offsetY: y, pointerId: 1, preventDefault() {} });
  ev('pointerdown', strip.x0 + 5, strip.y0 + 5); ev('pointermove', strip.x0 + 95, strip.y0 + 5); ev('pointerup', strip.x0 + 95, strip.y0 + 5);
  const left = c.config.studies.find(x => x.id === 'fl').settings.left;
  assert.ok(Math.abs(left - Math.round((0.5 + 90 / W) * 1000) / 1000) < 1e-12); assert.ok(saved.length > 0);
  // Newest session scope: the session-profile layouts' calculation (same numbers here: one session).
  c.setConfig({ studies: [{ id: 'fl', type: 'vpfloat', enabled: true, settings: { scope: 'latest', left: 0.1, width: 0.2, variant: 'delta', vaPercent: 70 } }] }); redraw(c);
  assert.deepEqual(JSON.parse(c.canvas.dataset.vpfloat_fl).poc, 104);
});

// ---- F09.05 naked levels of TPO composites ---------------------------------------------------------------------------------

// The naked-TPO fixture of desk-tpo-step2 (30-minute periods from the ETH open, 17:00 CT = 22:00 UTC): S1 (10-06) 100 in A, B,
// C and 101 in A; S2 (10-07) 105 in A, B, 101 in C, 106 in C; S3 (10-08) 103, then 100 at 10-08 13:00 UTC and 104.
// Dates 10-06 and 10-07 combined: 100 has 3 TPOs, 101 two, 105 two, 106 one → POC 100. The composite ends with S2 (10-07
// 22:00 UTC); the first later trade at 100 is 10-08 13:00 → touched there. Its VAH / VAL by the TPO value area of the combined
// profile. The last 3 sessions as a composite hold the developing S3: none, stated.
test('F09.05 naked levels of a TPO composite: the combined profile\'s POC (VAH / VAL) until traded again after its end; none while developing', async () => {
  const { readTpoSettings, tpoValueArea } = await import('../src/desk/tpo.ts');
  const NK = [['2026-10-05T22:00:30Z', 101], ['2026-10-05T22:05:00Z', 100], ['2026-10-05T22:35:00Z', 100], ['2026-10-05T23:05:00Z', 100],
    ['2026-10-06T22:05:00Z', 105], ['2026-10-06T22:40:00Z', 105], ['2026-10-06T23:10:00Z', 101], ['2026-10-06T23:15:00Z', 106],
    ['2026-10-07T22:05:00Z', 103], ['2026-10-08T13:00:00Z', 100], ['2026-10-08T13:05:00Z', 104]];
  const tape = new Tape(4); for (const [iso, k] of NK) tape.push(us(iso), k, 1, 1, 0);
  const mk = async tpo => { const { c } = await chartWith({ t0: us('2026-10-05T22:00:30Z'), config: { spec: { kind: 'time', seconds: 300 }, profiles: [{ column: 'tpo', width: 130 }], tpo: readTpoSettings(tpo).settings } });
    c.store.tape = tape; c.store.version++; c.store.resets++; c.frame(); redraw(c); return c; };
  const c = await mk({ scope: 'dates', dates: '2026-10-06, 2026-10-07', datesCombine: true, nakedPoc: true, nakedMax: 1, nakedVa: true, vaPercent: 70 });
  const nk = c.tpoNakedNow(), comp = nk.levels.filter(l => l.label.startsWith('composite'));
  const sc = c.tpoScoped(); assert.equal(sc.result.poc, 100); const va = tpoValueArea(sc.result, 70);
  assert.deepEqual(comp.map(l => [l.label, l.kind ?? 'poc', l.tick, l.endUs]), [['composite 2026-10-06–2026-10-07', 'poc', 100, us('2026-10-07T22:00:00Z')], ['composite 2026-10-06–2026-10-07', 'vah', va.vah, us('2026-10-07T22:00:00Z')], ['composite 2026-10-06–2026-10-07', 'val', va.val, us('2026-10-07T22:00:00Z')]]);
  assert.notEqual(comp[0].touchedAt, null); // traded again at 10-08 13:00 (the S1 window's naked POC rule)
  assert.ok(JSON.parse(c.canvas.dataset.tpoNaked).levels.some(l => l[0] === 'composite 2026-10-06–2026-10-07'));
  // Last 3 sessions as a composite: holds the developing S3 → no composite levels, stated.
  const d = await mk({ scope: 'composite', sessions: 3, nakedPoc: true, nakedMax: 1 });
  const dn = d.tpoNakedNow(); assert.ok(!dn.levels.some(l => l.label.startsWith('composite'))); assert.ok(dn.notes.some(n => /none while it holds the developing window/.test(n.text)));
});

// ---- F09.06 other IB extension references ---------------------------------------------------------------------------------

test('F09.06 IB extensions from the midpoint, the opposite edge or the window\'s open (hand-worked), labelled; the edges stay the default', async () => {
  const { ibExtensions, readIbSettings } = await import('../src/desk/ib.ts');
  const r = { high: 110, low: 100, range: 10, status: 'completed' }, lv = x => x.levels.map(l => [l.name, l.exactTicks, l.tick, l.rounded]);
  // IB 100–110 (R 10). Midpoint 105: ±1× → 115 / 95; ±0.25× → 107.5 → 108 (half away from the IB: up), 102.5 → 102.
  assert.deepEqual(lv(ibExtensions(r, [0.25, 1], { ref: 'mid' })), [['MID+0.25×', 107.5, 108, true], ['MID−0.25×', 102.5, 102, true], ['MID+1×', 115, 115, false], ['MID−1×', 95, 95, false]]);
  // Opposite edge: above IBL + m·R (1× = IBH), below IBH − m·R; 2× → 120 / 90.
  assert.deepEqual(lv(ibExtensions(r, [1, 2], { ref: 'opposite' })), [['IBL+1×', 110, 110, false], ['IBH−1×', 100, 100, false], ['IBL+2×', 120, 120, false], ['IBH−2×', 90, 90, false]]);
  // The open 103: ±1× → 113 / 93; unknown open → none, stated.
  assert.deepEqual(lv(ibExtensions(r, [1], { ref: 'open', openTick: 103 })), [['OPEN+1×', 113, 113, false], ['OPEN−1×', 93, 93, false]]);
  assert.match(ibExtensions(r, [1], { ref: 'open', openTick: null }).note, /open is not known/);
  // Default: the edges, as built (IBH+1× 120, IBL−1× 90).
  assert.deepEqual(lv(ibExtensions(r, [1])), [['IBH+1×', 120, 120, false], ['IBL−1×', 90, 90, false]]);
  assert.deepEqual(readIbSettings({ extRef: 'vwap' }).problems, ['unknown Initial Balance extension reference "vwap": the IB edges used']);
  assert.equal(readIbSettings({ extRef: 'mid' }).settings.extRef, 'mid');
  // On the chart (RTH 08:30 CT, 60 minutes): trades 08:31 at 100 (open), 08:40 at 110, 08:50 at 104 → OPEN±1× = 110 / 90.
  const t0 = us('2026-10-07T13:30:00Z');
  const { c } = await chartWith({ t0, trades: [[60, 100, 1, 1], [600, 110, 1, 1], [1200, 104, 1, 1], [3700, 104, 1, 1]], config: { spec: { kind: 'time', seconds: 60 }, studies: [{ id: 'ib1', type: 'ib', enabled: true, settings: { session: 'rth', minutes: 60, extend: true, extensions: true, multiples: '1', extRef: 'open', color: '' } }] } });
  redraw(c);
  const ext = JSON.parse(c.canvas.dataset[Object.keys(c.canvas.dataset).find(k => k.startsWith('ib'))]).extensions;
  assert.deepEqual(ext.levels.map(l => [l[0], l[1], l[3]]), [['up', 1, 110], ['down', 1, 90]]);
  assert.ok(c.calls.some(x => x[0] === 'text' && x[1].startsWith('OPEN+1× ')));
});

// ---- F09.02 the footprint size filter on other studies (visible-range and floating profiles) ---------------------------

// Bar 0 (09:00): four 1-lot prints at 100 and one 3-lot at 101; bar 1 (09:01): a 2-lot at 102. Unfiltered: 100 ×4 is the
// POC (4 > 3). Footprint size filter ≥ 3 prints: only the 3-lot → POC 101, 3 of 9 contracts shown.
test('F09.02 the visible / floating profile with the footprint size filter: only prints of at least the minimum; history bars left out, counted', async () => {
  const trades = [[1, 100, 1, 1], [2, 100, 1, -1], [3, 100, 1, 1], [4, 100, 1, 1], [5, 101, 3, 1], [61, 102, 2, -1]];
  const fpSet = (await import('../src/desk/footprint.ts')).readFootprintSettings({ minSize: 3, filterUnit: 'print' }).settings;
  const { c } = await chartWith({ trades, config: { spec: { kind: 'time', seconds: 60 }, footprint: fpSet, studies: [{ id: 'vv', type: 'vpvisible', enabled: true, settings: { width: 0.2, sizeFilter: true } }, { id: 'fl', type: 'vpfloat', enabled: true, settings: { scope: 'visible', left: 0.1, width: 0.2, sizeFilter: true } }] } });
  redraw(c);
  const vv = JSON.parse(c.canvas.dataset.vpvisible);
  assert.deepEqual([vv.poc, vv.total, vv.filter.shown, vv.filter.all, vv.filter.unfiltered], [101, 3, 3, 9, 0]);
  const fl = JSON.parse(c.canvas.dataset.vpfloat_fl); assert.equal(fl.poc, 101); assert.ok(fl.notes.some(n => n === 'size filter ≥ 3 prints: 3 of 9 contracts'));
  // Off: the plain profile (POC 100).
  c.setConfig({ studies: [{ id: 'vv', type: 'vpvisible', enabled: true, settings: { width: 0.2 } }] }); redraw(c); assert.equal(JSON.parse(c.canvas.dataset.vpvisible).poc, 100);
  // A history bar (no trade sizes) cannot be filtered: left out and counted, never shown unfiltered.
  const { sizeFilteredProfile } = await import('../src/desk/profiles.ts'); const { Bar } = await import('../src/desk/bars.ts');
  const h = new Bar(); h.start = T0 - 60e6; h.history = true; h.volume = 50; h.fp.set(99, [0, 50, 0]); h.open = h.high = h.low = h.close = 99;
  const r = sizeFilteredProfile([h, ...c.bars], 0, 2, { minSize: 3, unit: 'print', tape: c.store.tape });
  assert.deepEqual([r.profile.poc, r.shown, r.all, r.unfiltered], [101, 3, 59, 1]);
});

// ---- F06.06 halt inferred from a silent tape -----------------------------------------------------------------------------

// 40 prints every 0.2 s ending at 10:00:00.0 (median gap 0.2 s ≤ 3 s). Open: at 10:00:31 "no prints for 31 s … possibly
// halted"; at 10:00:29 nothing; closed, or a slow instrument (prints 5 s apart), nothing; a cancelled last print does not count.
test('F06.06 inferred halt: a silent tape for ≥ 30 s while open on an instrument that normally trades; never the exchange\'s state', async () => {
  const { silentTapeHalt } = await import('../src/desk/chart/series.ts');
  const t0 = us('2026-10-07T14:59:52Z'), fast = new Tape(4); for (let k = 0; k < 40; k++) fast.push(t0 + k * 0.2e6, 100, 1, 1, 0);
  const lastUs = t0 + 39 * 0.2e6;
  assert.deepEqual(silentTapeHalt(fast, lastUs + 31e6, 'open'), { silentSec: 31, medianGapSec: 0.2 });
  assert.equal(silentTapeHalt(fast, lastUs + 29e6, 'open'), null);
  assert.equal(silentTapeHalt(fast, lastUs + 31e6, 'closed'), null);
  const slow = new Tape(4); for (let k = 0; k < 40; k++) slow.push(t0 - 200e6 + k * 5e6, 100, 1, 1, 0);
  assert.equal(silentTapeHalt(slow, t0 + 31e6, 'open'), null);
  // A cancelled print after the last real one: the silence counts from the real one.
  fast.push(lastUs + 20e6, 100, 1, 1, 8); assert.equal(silentTapeHalt(fast, lastUs + 31e6, 'open').silentSec, 31);
  // On the chart's readout (the newest bar), with the host's market state open.
  const trades = Array.from({ length: 40 }, (_, k) => [k * 0.2, 100, 1, 1]);
  const { c } = await chartWith({ t0: us('2026-10-07T14:59:00Z'), trades, config: { spec: { kind: 'tick', count: 500 } }, host: { marketState: () => ({ state: 'open' }) } });
  c.clock = () => us('2026-10-07T14:59:00Z') + 7.8e6 + 45e6;
  assert.ok(c.markerSpans(c.bars.length - 1).some(([k, t]) => k === 'warn chart-halt' && /^no prints for 45 s while open \(usually every 0\.2 s\) — possibly halted \(inferred from a silent tape; not the exchange's state\)$/.test(t)));
  c.clock = () => us('2026-10-07T14:59:00Z') + 7.8e6 + 10e6; assert.ok(!c.markerSpans(c.bars.length - 1).some(([k]) => k === 'warn chart-halt'));
});

// ---- 11b gaps: C6 correction marks, C7 recording gaps, gamma Confluence sources, Deep Delta divergence, ORP early close -----

// FVG fixture, 1-minute bars from 09:00: bar 0 high 100, bar 1 101–106, bar 2 low 104 → a bullish FVG [100, 104] known at bar 2;
// bars 3, 4 trade 105 (no fill, no mitigation, no second gap). A correction then cancels bar 2's 104 low (its print moves to 108): the FVG becomes [100, 108]
// (revised); a second correction moves bar 2 to 99 (no FVG): withdrawn — kept at its bar, faded, labelled.
const fvgTrades = low2 => [[1, 100, 1, 1], [61, 101, 1, 1], [62, 106, 1, 1], [121, low2, 1, 1], [122, 110, 1, 1], [181, 105, 1, 1], [241, 105, 1, 1]];
test('C6 on the 11b bar studies: a correction that changes a confirmed zone marks it "revised (correction)"; one that removes it keeps it "withdrawn (correction)"', async () => {
  const { c, store } = await chartWith({ trades: fvgTrades(104), config: { spec: { kind: 'time', seconds: 60 }, studies: [lib('lib:tdfvg', {}, 'fv')] } });
  const zones = () => c.studyValues().fv.values._zones.filter(z => z.from === 1).map(z => [z.from, z.top, z.bottom, z.label]); // the zone of bars 0–2 (later bars may form their own)
  assert.deepEqual(zones(), [[1, 104, 100, 'FVG']]);
  const correct = low2 => { store.tape = tapeOf(fvgTrades(low2)); store.corrections = { ...store.corrections, seq: store.corrections.seq + 1, total: store.corrections.total + 1 }; store.resets++; store.version++; c.frame(); };
  correct(108); assert.deepEqual(zones(), [[1, 108, 100, 'FVG · revised (correction)']]);
  correct(99); const z = c.studyValues().fv.values._zones.filter(x => x.from === 1); assert.deepEqual(z.map(x => [x.from, x.top, x.bottom, x.withdrawn ?? false, x.label]), [[1, 108, 100, true, 'FVG · withdrawn (correction)']]); // its last confirmed values
  // A rebuild that is not a correction (another bar type) does not mark anything; a new market clears the history.
  c.setStore(null); c.setStore(store); c.frame(); assert.deepEqual(c.studyValues().fv.values._zones.filter(x => x.from === 1), []);
});
test('C7 for bar studies: a recording gap > 5 s inside a session flags the next bar; windows across it are not computed (FVG, Effort)', async () => {
  const { barGapFlags, tdFairValueGaps, effortZones } = await import('../src/core/ownstudies.mjs');
  const { c } = await chartWith({ trades: fvgTrades(104), config: { spec: { kind: 'time', seconds: 60 } } });
  const sessionOf = us => segmentStart('CME', us / 1000);
  // 2 s columns from 09:00 to 09:05 with nothing recorded 09:01:30 → 09:02:00 (30 s): bar 2 (09:02, its first print 09:02:01) follows the gap.
  const T0ms = T0 / 1000, full = []; for (let t = T0ms; t <= T0ms + 300000; t += 2000) full.push({ t, k: 1, r: [100, 1, 0], e: 1 });
  const cols = full.filter(x => x.t <= T0ms + 90000 || x.t >= T0ms + 120000);
  const flags = barGapFlags(c.bars, { coarse: cols }, sessionOf);
  assert.deepEqual(flags, [false, false, true, false, false]);
  assert.equal(barGapFlags(c.bars, { coarse: full.filter(x => x.t !== T0ms + 92000) }, sessionOf), null); // 4 s: not a gap
  assert.equal(barGapFlags(c.bars, null, sessionOf), null);
  // FVG across the gap (bars 0–2): not formed; without gap information it is (the built behaviour).
  assert.equal(tdFairValueGaps(c.bars, { minTicks: 1 }, flags)._zones.length, 0); assert.equal(tdFairValueGaps(c.bars, { minTicks: 1 })._zones.length, 1);
  // Effort z with N = 1: bar 2's window (bars 1–2) spans the gap → null; bar 3 (window 2–3, after the gap) computed.
  const e = effortZones(c.bars, { length: 1, zMin: 99, share: 0.2, avgLength: 2, keep: 10 }, flags), e0 = effortZones(c.bars, { length: 1, zMin: 99, share: 0.2, avgLength: 2, keep: 10 });
  assert.equal(e.z[2], null); assert.notEqual(e0.z[2], null); assert.equal(e.z[3], e0.z[3]);
  // On the chart (the store's 2 s columns are the market's): the same.
  c.store.coarse = cols; c.store.coarseBase = 0; c.setConfig({ studies: [lib('lib:tdfvg', {}, 'fv')] }); assert.equal(c.studyValues().fv.values._zones.length, 0);
});
test('Confluence Identifier with gamma levels (call wall, zero cross) from the chart\'s gamma result, from its capture time only', async () => {
  // Session 10-06: high 5012.75 (tick 20051), close and low 5010.00 (20040). Session 10-07 trades 20045–20046. Gamma captured
  // 10-07 09:01:30 CDT: call wall 5011.75 (20047), zero cross 5012.25 (20049). Sources: previous high / low / close only (+ gamma).
  // Near 5012: prev high + call wall + zero γ = 3 types within 4 ticks → score 3 at 20049 (mean of 20047, 20049, 20051) from bar 4
  // (its trade at 09:02, after the capture); bars 2 and 3 (09:00, 09:01) have only the previous session's levels.
  const t6 = us('2026-10-06T14:00:00Z'), t7 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  for (const [t, k] of [[t6, 20051], [t6 + 300e6, 20040], [t7, 20045], [t7 + 60e6, 20046], [t7 + 120e6, 20045]]) tape.push(t, k, 1, 1, 0);
  const gex = { status: 'ok', capturedAt: Date.parse('2026-10-07T14:01:30Z'), stamp: 'a', levels: [{ kind: 'call_wall', label: 'Call wall', source: 0, price: 5011.75, zeroDte: false }, { kind: 'flip', label: '0 cross', source: 0, price: 5012.25, zeroDte: false }] };
  const p = { tolerance: 4, minTypes: 3, prior: 1, profile: 0, naked: 0, ib: 0, vwap: 0, dpoc: 0, orp: 0 };
  const { c } = await chartWith({ t0: t6, config: { spec: { kind: 'time', seconds: 60 }, studies: [lib('lib:tdconfluence', p, 'cf')] }, host: { gex: () => gex } });
  c.store.tape = tape; c.store.version++; c.store.resets++; c.frame();
  const v = c.studyValues().cf.values;
  assert.deepEqual(v.score, [null, null, null, null, 3]); assert.deepEqual(v.price.slice(4), [20049]);
  assert.ok(v._zones.some(z => /call wall/.test(z.label) && /zero γ/.test(z.label)));
  // Gamma off: no confluence.
  c.setConfig({ studies: [lib('lib:tdconfluence', { ...p, gamma: 0 }, 'cf')] }); assert.deepEqual(c.studyValues().cf.values.score, [null, null, null, null, null]);
});
test('Divergence with Deep Delta: the session-cumulative delta of prints of at least ddMin contracts (hand-worked); history bars unknown', async () => {
  const { sessionDeepDelta } = await import('../src/core/ownstudies.mjs');
  // Bar 0: buy 25, sell 3 → large-print delta +25; bar 1: sell 30, buy 5 → −30; cumulative +25, −5. ddMin 20.
  const { c } = await chartWith({ trades: [[1, 100, 25, 1], [2, 100, 3, -1], [61, 99, 30, -1], [62, 99, 5, 1]], config: { spec: { kind: 'time', seconds: 60 } } });
  assert.deepEqual(sessionDeepDelta(c.bars, c.store.tape, us => segmentStart('CME', us / 1000), 20), [25, -5]);
  assert.deepEqual(sessionDeepDelta(c.bars, null, () => 0, 20), [null, null]);
  const { studyDef } = await import('../src/core/studylib.mjs');
  assert.ok(studyDef('tddiv').params.indicator.options.includes('deepdelta'));
  c.setConfig({ studies: [lib('lib:tddiv', { indicator: 'deepdelta', ddMin: 20 }, 'dv')] }); assert.deepEqual(c.studyValues().dv.values.ind, [25, -5]);
});
test('ORP early-close sessions (DEFINITIONS #orp-early-close): left out of the calibration by default and counted; "include" keeps them', async () => {
  const { setSessionCalendar } = await import('../src/core/session.mjs');
  const { installCalendar } = await import('../src/core/calendar.mjs');
  const { readFileSync } = await import('node:fs');
  const cal = installCalendar(JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8')));
  try {
    const { openingRangeProjections } = await import('../src/core/ownstudies.mjs');
    const { BarBuilder } = await import('../src/desk/bars.ts');
    // ES RTH 08:30–15:00 CT. Sessions 11-24, 11-25 (normal), 11-27 (early close 12:15 CT) and 11-30 (today). Each earlier
    // session: OR 08:30–09:00 at 100–110 (prints 08:31, 08:59), then a high of 110 + 5·k at 10:00 and a print at 14:59
    // (12:14 on the early-close day). Minimum 1 session. Skip (default): 2 sessions used (24th up 0.5 R, 25th 1.0 R);
    // include: 3 (the 27th, up 1.5 R, counted).
    const days = [['2026-11-24', 1], ['2026-11-25', 2], ['2026-11-27', 3]], tape = new Tape(4), at = (d, hm) => Date.parse(d + 'T' + hm + ':00-06:00') * 1000;
    for (const [d, k] of days) for (const [hm, tick] of [['08:31', 100], ['08:59', 110], ['10:00', 110 + 5 * k], [d === '2026-11-27' ? '12:14' : '14:59', 105]]) tape.push(at(d, hm), tick, 1, 1, 0);
    for (const [hm, tick] of [['08:31', 200], ['08:59', 210], ['09:05', 205]]) tape.push(at('2026-11-30', hm), tick, 1, 1, 0);
    const b = new BarBuilder({ kind: 'time', seconds: 60 }, 0, 'CME'); b.update(tape);
    const P = { minutes: 30, sessions: 60, minSessions: 1, q1: 50, q2: 75, q3: 90 };
    const skip = openingRangeProjections(b.bars, P, 'CME'), inc = openingRangeProjections(b.bars, { ...P, earlyClose: 'include' }, 'CME');
    const last = b.bars.length - 1;
    assert.equal(skip.sessions[last], 2); assert.equal(inc.sessions[last], 3);
    assert.ok(skip._notes.some(n => /^1 early-close session\(s\) left out of the calibration/.test(n)));
    // Today's OR 200–210 (R 10): skip → median of 0.5, 1.0 = 0.75 → 217.5 → 218 (rounded); include → median 1.0 → 220.
    assert.equal(skip.up1[last], 218); assert.equal(inc.up1[last], 220);
  } finally { setSessionCalendar(null); void cal; }
});
