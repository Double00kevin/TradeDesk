// feat/dom-reference-final: band ticks in box sizes / axis / spread pane / Regime (F17.02, F01), DOM disabled-feature
// reasons (F17.03), DOM Important Levels, exchange calendar v3 (EUREX; F18.01). Expected values are worked by hand from
// docs/DEFINITIONS.md#dom-reference-final (price lists and the tables' published hours), not from the code under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { gridBands } from '../src/core/instrument.mjs';
import { priceGrid } from '../server/desk/market.mjs';
import { bandOrdinal, ordinalIndex, snapToBand, bandStepLcm, bandSpread } from '../src/core/band-grid.mjs';
import { SynthBarBuilder, alertBarBuilder, alertBarsOfSpec } from '../src/core/synthbars.mjs';
import { CountBarBuilder } from '../src/core/countbars.mjs';
import { RegimeReplay } from '../src/core/flow-inputs.mjs';
import { nearDepth } from '../src/core/regime.mjs';
import { capabilityMatrix, featureState } from '../src/core/capabilities.mjs';
import { domImportantLevels } from '../src/core/domstudies.mjs';
import { computeStudy } from '../src/core/studylib.mjs';
import { Calendar, installCalendar } from '../src/core/calendar.mjs';
import { setSessionCalendar, segmentStart, tradingDate } from '../src/core/session.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { progressText } = await import('../src/desk/chart/series.ts');
const { BandSpreadCache } = await import('../src/desk/chart/band-spread.ts');
const { domFeaturesInUse, domFeatureStates } = await import('../src/desk/dom.ts');

// The definition's instrument: increments 0.05 below 5.00 and 0.25 from 5.00 (Rithmic INC rows). Grid = gcd = 0.05.
const ROWS = [[null, null, '5.00', '<', '0.05', 2], ['5.00', '>=', null, null, '0.25', 2]];
const G = priceGrid(ROWS), INST = { tickSize: G.tick, increments: G.increments }, B = gridBands(INST);
const ix = price => Math.round(price / 0.05); // grid index of a price (exact for these prices)
const S = 1e6;
function tape(prices) { const t = new Tape(); prices.forEach((p, i) => t.push(i * S, ix(p), 1, 1)); return t; }

test('R1 the fixture is a variable-tick instrument on one exact grid', () => {
  assert.equal(G.tick, 0.05); assert.ok(B && B.length === 2);
  // Ordinals by hand: 4.90 → 98, 5.00 → 100, 5.25 → 101, 5.50 → 102; back again.
  assert.deepEqual([4.9, 5, 5.25, 5.5].map(p => bandOrdinal(B, ix(p))), [98, 100, 101, 102]);
  assert.deepEqual([98, 100, 101, 102].map(o => ordinalIndex(B, o) * 0.05).map(x => +x.toFixed(2)), [4.9, 5, 5.25, 5.5]);
  // Fixed tick (no bands): identity.
  assert.equal(bandOrdinal(null, 1234), 1234); assert.equal(ordinalIndex(null, -7), -7);
});

test('R1 Renko 4 from 4.90: up brick at 5.50, a reversal needs 8 band ticks (4.70); chart and server builders agree', () => {
  const prices = [4.90, 5.25, 5.50, 5.25, 4.75, 4.70];
  const chart = new BarBuilder({ kind: 'renko', ticks: 4 }, 0, 'CME', B); chart.update(tape(prices));
  const server = new SynthBarBuilder({ kind: 'renko', n: 4 }, 0, B); server.update(tape(prices));
  const closes = b => b.bars.slice(0, -1).map(x => +(x.close * 0.05).toFixed(2));
  assert.deepEqual(closes(chart), [5.50, 4.70]);
  assert.deepEqual(closes(server), [5.50, 4.70]);
  assert.deepEqual(chart.bars.map(x => [x.open, x.close]), server.bars.map(x => [x.open, x.close]));
  // Without bands the same tape makes grid-unit bricks (what the chart did before): 4 grid units = 0.20.
  const old = new BarBuilder({ kind: 'renko', ticks: 4 }); old.update(tape(prices));
  assert.notDeepEqual(closes(old), [5.50, 4.70]);
  // Progress text: next up 5.50 + 4 band ticks = 6.50; down needs the reversal from 4.70 (forming brick after a down brick).
  const st = chart.state(), text = progressText({ kind: 'renko', ticks: 4 }, chart.bars.at(-1), 0, 'CME', k => (k * 0.05).toFixed(2), st);
  assert.equal(text, '↑ 5.50 ↓ 4.50'); // from 4.70 after a down brick: up needs 2N = 8 band ticks (4.75 … 5.00, 5.25, 5.50), down 4 (4.65 … 4.50)
});

test('R1 Range 4: 4.95, 5.25 (2 band ticks), 5.75 (4: full), 5.50 starts a new bar; server CountBarBuilder agrees', () => {
  const prices = [4.95, 5.25, 5.75, 5.50];
  const chart = new BarBuilder({ kind: 'range', ticks: 4 }, 0, 'CME', B); chart.update(tape(prices));
  const server = new CountBarBuilder({ kind: 'range', n: 4 }, B); server.update(tape(prices));
  assert.deepEqual(chart.bars.map(b => b.trades), [3, 1]);
  assert.deepEqual(server.bars.map(b => b.trades), [3, 1]);
  const old = new BarBuilder({ kind: 'range', ticks: 4 }); old.update(tape(prices));
  assert.notDeepEqual(old.bars.map(b => b.trades), [3, 1]); // grid units: 4.95 → 5.25 is 6 > 4
  assert.equal(progressText({ kind: 'range', ticks: 4 }, chart.bars[0], 0, 'CME', String, chart.state()), '4/4 ticks');
});

test('R1 P&F box 2: 4.90 is box 49 (4.90–4.95), 5.25 is box 50 (5.00–5.25); vol bars in band ticks', () => {
  const chart = new BarBuilder({ kind: 'pnf', box: 2, reversal: 1 }, 0, 'CME', B); chart.update(tape([4.90, 5.25]));
  const bar = chart.bars[0]; // one X column 49 → 50
  assert.deepEqual([bar.low, bar.high].map(k => +(k * 0.05).toFixed(2)), [4.90, 5.25]);
  // Vol target 4, reversal 2: 4.95 → 5.75 (4 band ticks) reached; 5.25 is 2 back → new bar.
  const vol = new BarBuilder({ kind: 'vol', target: 4, reversal: 2 }, 0, 'CME', B); vol.update(tape([4.95, 5.75, 5.50, 5.25, 5.00]));
  assert.deepEqual(vol.bars.map(b => b.trades), [3, 2]);
  const sv = new SynthBarBuilder({ kind: 'vol', n: 4, reversal: 2 }, 0, B); sv.update(tape([4.95, 5.75, 5.50, 5.25, 5.00]));
  assert.deepEqual(sv.bars.map(b => b.trades), [3, 2]);
});

test('R1 random tape across the band boundary: server bars equal the chart\'s for every box kind; fixed tick unchanged by the new argument', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const t = new Tape(); let o = 100, time = 0; // ordinal around the boundary (index 100 = 5.00)
  for (let i = 0; i < 3000; i++) { time += 2.5e5; o += Math.round((rnd() - 0.5) * 3); const x = rnd(); t.push(time, ordinalIndex(B, o), 1 + Math.floor(rnd() * 5), x < 0.45 ? 1 : x < 0.9 ? -1 : 0, rnd() < 0.02 ? FLAG.CANCELLED : 0); }
  const pick = b => [b.start, b.open, b.high, b.low, b.close, b.volume, b.trades, b.first, b.last];
  for (const spec of [{ kind: 'renko', ticks: 3 }, { kind: 'vol', target: 6, reversal: 2 }, { kind: 'pnf', box: 2, reversal: 3 }, { kind: 'range', ticks: 5 }]) {
    const ab = alertBarsOfSpec(spec).bars, server = alertBarBuilder(ab, 0, B), chart = new BarBuilder(spec, 0, 'CME', B);
    server.update(t); chart.update(t);
    assert.deepEqual(server.bars.map(pick), chart.bars.map(pick), JSON.stringify(spec));
    for (const b of chart.bars) if (b.trades) for (const k of [b.high, b.low]) assert.equal(ordinalIndex(B, bandOrdinal(B, k)), k, 'every price is a tradable band price');
    const fixed = new BarBuilder(spec, 0, 'CME', null), plain = new BarBuilder(spec); fixed.update(t); plain.update(t);
    assert.deepEqual(fixed.bars.map(pick), plain.bars.map(pick));
  }
});

test('R1 axis steps, crosshair snapping and spread in band ticks', () => {
  assert.equal(bandStepLcm(B), 5); assert.equal(bandStepLcm(null), 1);
  assert.deepEqual([5.12, 5.14, 4.93].map(p => +(snapToBand(B, p / 0.05) * 0.05).toFixed(2)), [5.00, 5.25, 4.95]);
  assert.equal(snapToBand(null, 12.4), 12);
  assert.equal(bandSpread(B, ix(4.95), 6), 2); assert.equal(bandSpread(B, ix(5.00), 5), 1); assert.equal(bandSpread(null, 7, 3), 3); assert.equal(bandSpread(B, null, 3), null);
  // Heat columns: keyframe (bid 4.95 size 3, ask 5.25 size 4, s 6), a delta column moving the bid to 5.00 (ask 5.25, s 5).
  const cols = [{ t: 0, k: 1, r: [ix(4.95), 3, 0, ix(5.25), 0, 4], s: 6 }, { t: 250, k: 0, r: [ix(4.95), 0, 0, ix(5.00), 2, 0], s: 5 }, { t: 500, k: 0, r: [], s: null }];
  const c = new BandSpreadCache(B); c.update(cols, 10);
  assert.deepEqual([c.get(10), c.get(11), c.get(12)], [2, 1, null]);
  // Trimmed past what was decoded: restarts at the array's first keyframe (no stale values).
  c.update([{ t: 750, k: 0, r: [], s: 5 }, { t: 1000, k: 1, r: [ix(5.25), 1, 0, ix(5.75), 0, 1], s: 10 }], 20);
  assert.deepEqual([c.get(20), c.get(21)], [null, 2]);
});

test('R1 TD Regime near depth in band ticks: the alert engine\'s RegimeReplay passes the bands to its tracker', () => {
  const r = new RegimeReplay(() => 0, { bands: B }); assert.equal(r.tracker.o.bands, B);
  r.reset(); assert.equal(r.tracker.o.bands, B, 'kept across rebuilds');
  // Mid between 4.95 and 5.00 (ix 99, 100): ±2 band ticks → 4.90 … 5.25; without bands ±2 grid units → 4.90 … 5.05.
  const levels = new Map([[ix(4.90), [1, 0]], [ix(4.95), [1, 0]], [ix(5.00), [0, 1]], [ix(5.25), [0, 10]], [ix(5.50), [0, 100]]]);
  assert.equal(nearDepth(levels, 2, B), 13); assert.equal(nearDepth(levels, 2, null), 3);
});

test('R2 DOM disabled-feature reasons from the capability matrix', () => {
  const schwab = capabilityMatrix('schwab', { exchange: 'US', symbol: 'SPY', type: 'Stock' });
  const inUse = domFeaturesInUse(['pullstack', 'sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume', 'delta', 'orders', 'signals'], ['spread'], { sigKinds: 'ASWI', minOrder: 5 });
  assert.deepEqual([...inUse.keys()].sort(), ['absorption', 'delta', 'dom', 'iceberg', 'mbo', 'spread', 'sweep', 'tape']);
  assert.deepEqual(inUse.get('mbo'), ['minOrder']);
  const st = domFeatureStates(schwab, inUse, featureState), off = Object.fromEntries(st.filter(x => x.state === 'disabled').map(x => [x.feature, x]));
  assert.match(off.iceberg.reason, /^Iceberg signal needs market by order and order ids on trades and individual trades\. Market by order: Schwab offers no market-by-order data\./);
  assert.match(off.mbo.reason, /^Market by order \/ queue needs market by order\. Market by order: Schwab offers no market-by-order data\./);
  assert.match(off.tape.reason, /individual trades/); assert.deepEqual(off.delta.by, ['delta']);
  assert.ok(!off.spread, 'Schwab has quotes: the Spread strip is not disabled');
  // A simulator market: nothing disabled (synthetic = limited, inspection only); no matrix → nothing.
  const sim = domFeatureStates(capabilityMatrix('sim', { exchange: 'CME', symbol: 'ESZ6', root: 'ES', type: 'Future' }), inUse, featureState);
  assert.ok(sim.length && sim.every(x => x.state === 'limited'));
  assert.deepEqual(domFeatureStates(null, inUse, featureState), []);
  // Only the Sig kinds in use count.
  assert.deepEqual([...domFeaturesInUse(['signals'], [], { sigKinds: 'A' }).keys()], ['absorption']);
});

test('R3 DOM Important Levels: the definition example and equality with the chart study', () => {
  const bar = (start, o, h, l, c) => { const fp = new Map([[l, [1, 1, 0]], [h, [1, 1, 0]]]); return { start, open: o, high: h, low: l, close: c, volume: 4, buy: 2, sell: 2, trades: 2, fp }; };
  const D = 86400e6, bars = [bar(0, 12, 20, 10, 15), bar(60e6, 15, 25, 14, 22), bar(D, 21, 24, 18, 22)];
  const sessionOf = us => Math.floor(us / D) * D;
  const r = domImportantLevels(bars, {}, sessionOf, 1, 'CME');
  assert.ok(r.rows.get(25).includes('PDH') && r.rows.get(10).includes('PDL') && r.rows.get(22).includes('PDC') && r.rows.get(21).includes('OPEN'));
  assert.equal(r.values.pdh, 25); assert.equal(r.values.pdl, 10); assert.equal(r.values.pdc, 22); assert.equal(r.values.open, 21); assert.equal(r.priorLoaded, true);
  const cur = domImportantLevels(bars, { current: 1 }, sessionOf, 1, 'CME');
  assert.deepEqual([cur.values.high, cur.values.low], [24, 18]);
  // Equal to the chart study's last-bar outputs on the same bars (the chart's computeStudy call).
  const chart = computeStudy('tdimportant', bars, { p: { current: 1 }, sessionOf, tickSize: 1, exchange: 'CME' });
  for (const [k, v] of Object.entries(cur.values)) assert.equal(v, chart[k].at(-1), k);
  // Typed level with a label; no earlier session → prior not loaded.
  const typed = domImportantLevels(bars.slice(2), { custom: '23 Big' }, sessionOf, 1, 'CME');
  assert.deepEqual(typed.rows.get(23), ['Big']); assert.equal(typed.priorLoaded, false); assert.equal(typed.values.pdh, undefined);
});

const TABLE = JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8'));
const withCal = fn => { const cal = installCalendar(TABLE); try { return fn(cal); } finally { setSessionCalendar(null); } };
const Z = s => Date.parse(s), iso = ms => new Date(ms).toISOString().replace('.000', '');

test('R4 calendar v3: EUREX group from the Eurex Trading Calendar 2026 (holidays, European DST, US holidays open)', () => withCal(cal => {
  assert.equal(TABLE.version, 4); assert.deepEqual(cal.groupFor('EUREX', 'FDAX'), { id: 'eurex', basis: 'product' });
  // v4: 2027 from Eurex's own non-trading days table (New Year, Good Friday, Easter Monday, Christmas Eve, New Year's Eve); 1 May 2027 is a Saturday.
  assert.equal(TABLE.groups.eurex.ends, '2027-12-31');
  for (const d of ['2027-01-01', '2027-03-26', '2027-03-29', '2027-12-24', '2027-12-31']) { const s = cal.daySchedule('EUREX', 'FDAXH7', d); assert.equal(s.status, 'closed', d); assert.equal(s.entry.basis, 'eurex-non-trading-days-2026-2030'); }
  assert.equal(cal.daySchedule('EUREX', 'FDAX', '2027-03-30').status, 'normal');
  assert.equal(TABLE.exchangeDefaults.EUREX, 'eurex');
  for (const d of ['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-12-24', '2026-12-25', '2026-12-31']) {
    const s = cal.daySchedule('EUREX', 'FDAXZ6', d); assert.equal(s.status, 'closed', d); assert.equal(s.entry.verified, true);
  }
  const d23 = cal.daySchedule('EUREX', 'FDAX', '2026-12-23'); assert.equal(iso(d23.open), '2026-12-23T00:10:00Z'); assert.equal(iso(d23.close), '2026-12-23T21:00:00Z');
  assert.equal(iso(cal.daySchedule('EUREX', 'FESX', '2026-10-23').close), '2026-10-23T20:00:00Z'); // CEST (UTC+2)
  assert.equal(iso(cal.daySchedule('EUREX', 'FESX', '2026-10-26').close), '2026-10-26T21:00:00Z'); // CET after 25 Oct
  assert.equal(cal.daySchedule('EUREX', 'FGBL', '2026-11-26').status, 'normal'); // US Thanksgiving: Eurex trades
  // Session boundaries: a print at 12:00 UTC on 24 Dec belongs to the last session that opened (23 Dec); 28 Dec 00:10 UTC opens the next.
  assert.equal(tradingDate('EUREX', Z('2026-12-24T12:00:00Z')), '2026-12-23');
  assert.equal(iso(segmentStart('EUREX', Z('2026-12-28T08:00:00Z'))), '2026-12-28T00:10:00Z');
  assert.equal(cal.marketState('EUREX', 'FDAX', Z('2026-12-24T10:00:00Z')).state, 'closed');
  assert.ok(TABLE.sources.some(s => s.id === 'eurex-2026-trading-calendar' && /eurex\.com/.test(s.url)));
}));

test('R4 calendar v3: CME rows stay unconfirmed unless a primary document states them; Columbus / Veterans Day verified normal', () => withCal(cal => {
  const rates = TABLE.days['cme-rates'];
  for (const d of ['2026-10-12', '2026-11-11']) { const e = rates.find(x => x.date === d); assert.equal(e.status, 'open'); assert.equal(e.verified, true); assert.match(e.basis, /^cme-2026-(columbus|veterans)-day$/); }
  const unconfirmed = Object.entries(TABLE.days).filter(([g]) => g.startsWith('cme') || g.startsWith('nymex') || g.startsWith('comex') || g.startsWith('cbot')).flatMap(([, d]) => d).filter(e => !e.verified);
  assert.ok(unconfirmed.length > 0 && unconfirmed.every(e => /still unconfirmed/.test(e.note)));
  // v4: Christmas Eve on ES is confirmed from CME's own holiday table (12:15 CT), so it is no longer labelled. A row CME's
  // table does not settle is still labelled: Christmas Eve on the cryptocurrency group.
  const eve = cal.daySchedule('CME', 'ES', '2026-12-24');
  assert.deepEqual([eve.entry.verified, eve.entry.basis, eve.entry.close, eve.notes.some(n => /not confirmed/.test(n))], [true, 'cme-2026-globex-holiday-table', '12:15', false]);
  assert.ok(cal.daySchedule('CME', 'BTC', '2026-12-24').notes.some(n => /not confirmed/.test(n)));
  assert.ok(TABLE.sources.some(s => s.id === 'cme-2027-globex-holiday-table' && /cmegroup\.com/.test(s.url)));
  assert.equal(new Calendar(TABLE).version, 4);
}));
