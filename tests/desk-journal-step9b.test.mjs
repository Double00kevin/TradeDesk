// Journal step 9b (F16.04): hypothetical reward/risk scenarios (from the chart's reward/risk drawing and from trades),
// what-ifs on journal trades and the imported Pattern Builder backtest book compared with real trades — kept apart
// from fills. Expected values are the hand-worked examples E–G in docs/JOURNAL.md#worked-examples-9b (derived from the
// rules, not from the code).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { saveJournal, readJournal, importBacktest, saveScenario, deleteJournalData, saveAnalysis, journalPath } from '../server/desk/journal-store.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { tradingDate } from '../src/core/session.mjs';

const J = await import('../src/desk/journal.ts');
const D = await import('../src/desk/chart/drawings.ts');
const B = await import('../src/desk/backtest.ts');
const Z = s => Date.parse(s);
const close = (a, b, msg) => assert.ok(a != null && Math.abs(a - b) < 1e-6, (msg || '') + ': ' + a + ' ≠ ' + b);
const runtimeDir = () => mkdtemp(join(tmpdir(), 'td-journal9b-'));
const dayOf = (ms, exchange) => exchange ? tradingDate(exchange, ms) : new Date(ms).toISOString().slice(0, 10);
const fill = (id, time, side, qty, price, commission, symbol = 'ESZ6') => ({ id, time: Z(time), symbol, side, qty, price, commission, account: 'A1' });

// ---- E: scenario ----------------------------------------------------------------------------------------------------
test('example E: reward/risk scenario — ticks, R:R, values after commissions, break-even; refusals', () => {
  const r = J.scenario({ entry: 6500, stop: 6495, target: 6512.5, qty: 2, feePerSide: 2.1, pointValue: 50, tickSize: 0.25 });
  assert.deepEqual([r.hypothetical, r.side, r.risk, r.reward, r.riskTicks, r.rewardTicks, r.ratio, r.riskValue, r.rewardValue, r.fees], [true, 'long', 5, 12.5, 20, 50, 2.5, 508.4, 1241.6, 8.4]);
  close(r.netRatio, 2.442171518, 'net R:R'); close(r.breakEven, 0.290514285, 'break-even');
  const g = J.scenario({ entry: 6500, stop: 6495, target: 6512.5, qty: 2, pointValue: 50, tickSize: 0.25 });
  assert.deepEqual([g.riskValue, g.rewardValue, g.netRatio, g.basis], [500, 1250, 2.5, 'before commissions']); close(g.breakEven, 0.285714285, 'gross break-even');
  const s = J.scenario({ entry: 6500, stop: 6505, target: 6490, pointValue: 50 });
  assert.deepEqual([s.side, s.risk, s.reward, s.ratio], ['short', 5, 10, 2]);
  assert.match(J.scenario({ entry: 6500, stop: 6495, target: 6500 }).error, /target equals entry/);
  assert.match(J.scenario({ entry: 6500, stop: 6500, target: 6510 }).error, /below the entry for a long/);
  const n = J.scenario({ entry: 6500, stop: 6495, target: 6512.5, qty: 1, feePerSide: 700, pointValue: 50 });
  assert.deepEqual([n.rewardValue < 0, n.neverBreaksEven, n.breakEven], [true, true, null]);
  assert.deepEqual([J.scenario({ entry: 6500, stop: 6495, target: 6510 }).riskValue], [null]); // multiplier unknown: points only
  // Same side/ratio rule as the chart's drawing (rewardRisk works in ticks).
  const rr = D.rewardRisk(26000, 25980, 26050, { exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, pointValue: 50 });
  assert.deepEqual([rr.side, rr.ratio, rr.riskValue], [r.side, r.ratio, 1000 / 4]);
});

test('scenario from the chart reward/risk drawing: the real annotation export, several drawings, no target refused', () => {
  const inst = { exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2 };
  const rr = (id, ticks) => ({ id, type: 'rr', points: ticks.map((tick, k) => ({ time: 1e15 + k, tick })), color: '#fff', width: 1, dash: 0 });
  const text = D.exportAnnotations([rr('a', [26000, 25980, 26050]), { id: 'h', type: 'hline', points: [{ time: 1, tick: 1 }], color: '#fff', width: 1, dash: 0 }, rr('b', [26000, 26020])], inst);
  const out = J.drawingScenarios(D.parseAnnotations(text));
  assert.deepEqual(out.list.map(x => [x.id, x.symbol, x.entry, x.stop, x.target, x.tickSize]), [['a', 'ESZ6', 6500, 6495, 6512.5, 0.25]]);
  assert.deepEqual(out.problems, ['drawing 3: rr: needs 3 points with numeric time and tick']); // the chart's own file reader refuses it
  assert.match(J.drawingScenarios(null).problems[0], /Copy selected drawing/);
  assert.match(J.drawingScenarios(D.parseAnnotations('{"x":1}')).problems[0], /not a TradeDesk annotation file/);
  const ins = J.instrumentFor({ symbol: 'ESZ6' });
  const r = J.scenario({ ...out.list[0], qty: 2, feePerSide: 2.1, pointValue: ins.pointValue });
  assert.deepEqual([r.riskValue, r.rewardValue], [508.4, 1241.6]); // = example E
});

// ---- F: what-if on a trade ------------------------------------------------------------------------------------------
const LONG = [fill('x1', '2026-10-12T14:00:00Z', 1, 2, 6500, 4.2), fill('x2', '2026-10-12T14:20:00Z', -1, 2, 6510, 4.2)];
const PRINTS = [['2026-10-12T14:00:00Z', 6500], ['2026-10-12T14:05:00Z', 6497], ['2026-10-12T14:10:00Z', 6494.75], ['2026-10-12T14:15:00Z', 6508], ['2026-10-12T14:20:00Z', 6510]];

test('example F: what-if size, stop and target on a real trade, exact prints and an entered range', () => {
  const [t] = J.roundTrips(LONG);
  assert.deepEqual([t.traded, t.pointValue, t.net], [2, 50, 991.6]);
  const tape = new Tape();
  tape.push(Z('2026-10-12T13:59:00Z') * 1000, 26000, 1, 1);
  tape.push(Z('2026-10-12T14:07:00Z') * 1000, 6480 * 4, 1, -1, FLAG.CANCELLED); // a busted print far below every stop: ignored
  for (const [time, price] of PRINTS) tape.push(Z(time) * 1000, price * 4, 1, 1);
  tape.push(Z('2026-10-12T14:21:00Z') * 1000, 26040, 1, 1);
  const path = J.pathFromTape(tape, tick => tick * 0.25, t.entryTime, t.exitTime, 'test tape');
  assert.equal(path.points.length, 5);
  const w = (o, p = path) => J.whatIfTrade(t, o, p);
  assert.deepEqual([w({ qty: 3 }).result, w({ qty: 3 }).commission, w({}).result, w({}).outcome, w({}).real], [1487.4, 12.6, 991.6, 'as-traded', 991.6]);
  const s = w({ stop: 6495 });
  assert.deepEqual([s.outcome, s.exitPrice, s.exitTime, s.result, s.riskValue, s.r], ['stop', 6495, Z('2026-10-12T14:10:00Z'), -508.4, 508.4, -1]);
  const st = w({ stop: 6494.5, target: 6508 });
  assert.deepEqual([st.outcome, st.result, st.riskValue], ['target', 791.6, 558.4]); close(st.r, 1.417621776, 'R');
  assert.deepEqual([w({ target: 6512 }).outcome, w({ target: 6512 }).result], ['as-traded', 991.6]);
  const range = { kind: 'range', low: 6494.75, high: 6510, source: 'entered' };
  const both = w({ stop: 6495, target: 6508 }, range);
  assert.deepEqual([both.outcome, both.range, both.result], ['range', [-508.4, 791.6], null]);
  assert.deepEqual([w({ stop: 6494, target: 6508 }, range).outcome, w({ stop: 6494, target: 6508 }, range).result], ['target', 791.6]);
  assert.match(w({ stop: 6495 }, { ...range, high: 6509 }).error, /must include the entry and exit/);
  assert.match(w({ stop: 6500 }).error, /below the average entry/);
  assert.deepEqual([w({ stop: 6495 }, null).outcome, w({ stop: 6495 }, null).result, w({ qty: 1 }, null).result], ['unknown', null, 495.8]);
  // A tape that starts after the entry does not cover the trade.
  const late = new Tape(); late.push(Z('2026-10-12T14:05:00Z') * 1000, 26000, 1, 1); late.push(Z('2026-10-12T14:30:00Z') * 1000, 26000, 1, 1);
  assert.equal(J.pathFromTape(late, x => x / 4, t.entryTime, t.exitTime, 'late'), null);
  // Short NQ: the stop is hit by a print at or above it.
  const [n] = J.roundTrips([fill('n1', '2026-10-12T15:00:00Z', -1, 1, 24000, 1, 'NQZ6'), fill('n2', '2026-10-12T15:10:00Z', 1, 1, 23990, 1, 'NQZ6')]);
  const np = { kind: 'prints', source: 't', points: [[Z('2026-10-12T15:01:00Z'), 24003], [Z('2026-10-12T15:05:00Z'), 23995], [Z('2026-10-12T15:10:00Z'), 23990]] };
  assert.deepEqual([J.whatIfTrade(n, { stop: 24002 }, np).outcome, J.whatIfTrade(n, { stop: 24002 }, np).result], ['stop', -42]);
  // Unknown commissions: before commissions; unknown multiplier: points only.
  const [g] = J.roundTrips(LONG.map(e => ({ ...e, commission: null })));
  assert.deepEqual([J.whatIfTrade(g, { qty: 3 }).result, J.whatIfTrade(g, {}).basis], [1500, 'gross']);
  const [u] = J.roundTrips(LONG.map(e => ({ ...e, symbol: 'ZZZZ6' })));
  assert.deepEqual([J.whatIfTrade(u, {}).result, J.whatIfTrade(u, {}).points, J.whatIfTrade(u, {}).basis], [null, 10, 'none']);
});

// ---- G: backtest book -----------------------------------------------------------------------------------------------
const HITS = [
  { time: '2026-10-12T14:00:00.000Z', timeExchange: '2026-10-12 09:00:00', sample: 'all', entry: '6500.00', exit: '6502.00', ticks: 8, value: 100, mfeTicks: 9, maeTicks: 1,
    costed: { status: 'filled', reason: null, quantity: 2, filled: 2, fills: [['2026-10-12T14:01:00.000Z', 2]], entryFill: '6500.25', exitFill: '6501.75', grossTicks: 6, netTicks: 5.68, fees: 8, value: 142, mfeTicks: 4, maeTicks: 1 } },
  { time: '2026-10-12T15:00:00.000Z', timeExchange: '2026-10-12 10:00:00', sample: 'all', entry: '6510.00', exit: '6508.00', ticks: -8, value: -100, mfeTicks: 2, maeTicks: 9,
    costed: { status: 'partial', reason: null, quantity: 2, filled: 1, fills: [['2026-10-12T15:01:00.000Z', 1]], entryFill: '6510.25', exitFill: '6507.75', grossTicks: -10, netTicks: -10.32, fees: 4, value: -129, mfeTicks: 0, maeTicks: 10 } },
  { time: '2026-10-13T14:00:00.000Z', timeExchange: '2026-10-13 09:00:00', sample: 'all', entry: '6520.00', exit: '6521.00', ticks: 4, value: 50, mfeTicks: 5, maeTicks: 0,
    costed: { status: 'unfilled', reason: 'not-reached', quantity: 2, filled: 0, fills: [], entryFill: null, exitFill: null, grossTicks: null, netTicks: null, fees: null, value: null, mfeTicks: null, maeTicks: null } },
  { time: '2026-10-13T15:00:00.000Z', timeExchange: '2026-10-13 10:00:00', sample: 'all', entry: '6530.00', exit: '6530.00', ticks: 0, value: 0, mfeTicks: 1, maeTicks: 1,
    costed: { status: 'unknown', reason: 'volume-unknown', quantity: 2, filled: 0, fills: [], entryFill: null, exitFill: null, grossTicks: null, netTicks: null, fees: null, value: null, mfeTicks: null, maeTicks: null } }];
const REPORT = (over = {}) => ({ format: 'tradedesk.backtest-result', formatVersion: 1, hypothetical: true, label: 'Hypothetical results — simulated on recorded/historical bars; not real trades or fills',
  kind: 'TradeDesk pattern report', note: 'x', generatedAt: '2026-10-20T10:00:00.000Z', market: 'rithmic|CME:ESZ6', symbol: 'ESZ6', bars: '1m',
  rule: { id: 'r1', name: 'Delta push', revision: 3, reads: 'delta > 50', definition: { name: 'Delta push' } },
  settings: { direction: 'long', exitAfterBars: 3, minGapBars: 1, trigger: 'every', outOfSampleFrom: null, costs: { version: 1, quantity: 2, feePerUnit: 2, feeBasis: 'per side', slippageTicks: 1, slippageBasis: 'per fill', fill: 'touch', delayBars: 0 } },
  instrument: { tickSize: 0.25, pointValue: 50, currency: 'USD', exchangeTimeZone: 'America/Chicago', tickValue: 12.5 },
  coverage: { completeBars: 100, evaluated: 100, warmup: 0, unavailable: 0, exitPending: 0, ranAt: '2026-10-20T09:59:00.000Z' },
  results: { all: null, inSample: null, outOfSample: null }, costed: { all: null, counts: { filled: 1, partial: 1, unfilled: 1, unknown: 1 }, units: 3, totalValue: 13, totalFees: 12, flags: [] }, flags: [],
  hits: HITS, ...over });
const REAL = [fill('r1', '2026-10-12T14:01:00Z', 1, 2, 6500, 4.2), fill('r2', '2026-10-12T14:10:00Z', -1, 2, 6503, 4.2),
  fill('r3', '2026-10-13T14:05:00Z', 1, 1, 6520, 2.1), fill('r4', '2026-10-13T14:30:00Z', -1, 1, 6518, 2.1)];
const asBook = (report, id, importedAt) => ({ id, ...J.readBacktestExport(JSON.stringify(report)).book, importedAt, file: id + '.json', problems: [] });
const pick = (rows, key, cur = 'USD') => rows.find(r => r.key === key && r.currency === cur);

test('example G: a backtest book (partial fills, not filled, unknown) compared with real trades by rule, day and instrument', () => {
  const r = J.readBacktestExport(JSON.stringify(REPORT()));
  assert.deepEqual([r.book.formatVersion, r.book.hypothetical, r.book.trades.length, r.problems, r.book.exchange, r.book.instrument.currency], [1, true, 4, [], 'CME', 'USD']);
  assert.deepEqual(r.book.trades[1].costed, { status: 'partial', reason: null, quantity: 2, filled: 1, entryFill: 6510.25, exitFill: 6507.75, netTicks: -10.32, fees: 4, value: -129 });
  const s = J.bookSummary(r.book);
  assert.deepEqual([s.hits, s.noCostValue, s.filled, s.partial, s.unfilled, s.unknown, s.costedValue, s.costedFees, s.units], [4, 50, 1, 1, 1, 1, 13, 12, 3]);
  const trips = J.roundTrips(REAL), reviews = { [trips[0].id]: { tags: ['delta push'], note: '', screenshots: [], updatedAt: 0 } };
  const c = J.compareHypothetical(trips, reviews, [asBook(REPORT(), 'b1', 1)], dayOf);
  const rule = pick(c.byRule, 'Delta push'), none = pick(c.byRule, '(no rule tag)');
  assert.deepEqual([rule.realTrades, rule.realValue, rule.realBasis, rule.costedTrades, rule.costedValue, rule.notFilled, rule.unknown, rule.noCostHits, rule.noCostValue, rule.difference], [1, 291.6, 'net', 2, 13, 1, 1, 4, 50, 278.6]);
  assert.deepEqual([none.realTrades, none.realValue, none.costedTrades, none.difference], [1, -104.2, 0, null]);
  const d12 = pick(c.byDay, '2026-10-12'), d13 = pick(c.byDay, '2026-10-13');
  assert.deepEqual([d12.realValue, d12.realTrades, d12.costedValue, d12.costedTrades, d12.noCostValue, d12.noCostHits], [291.6, 1, 13, 2, 0, 2]);
  assert.deepEqual([d13.realValue, d13.costedTrades, d13.costedValue, d13.noCostValue, d13.noCostHits, d13.notFilled, d13.unknown], [-104.2, 0, null, 50, 2, 1, 1]);
  const es = pick(c.bySymbol, 'ESZ6');
  assert.deepEqual([es.realTrades, es.realValue, es.costedTrades, es.costedValue, es.noCostHits, es.noCostValue], [2, 187.4, 2, 13, 4, 50]);
  // A real trade whose multiplier/currency is unknown is withheld, never given a currency.
  const cu = J.compareHypothetical(J.roundTrips([...REAL, fill('z1', '2026-10-12T16:00:00Z', 1, 1, 10, 0, 'ZZZZ6'), fill('z2', '2026-10-12T16:05:00Z', -1, 1, 11, 0, 'ZZZZ6')]), {}, [], dayOf);
  assert.deepEqual([cu.realWithheld, cu.bySymbol.map(r => r.key)], [1, ['ESZ6']]);
  // "rule:<name>" tags join too; CSV carries the hypothetical marker on every row.
  const c2 = J.compareHypothetical(trips, { [trips[1].id]: { tags: ['Rule: Delta push'], note: '', screenshots: [], updatedAt: 0 } }, [asBook(REPORT(), 'b1', 1)], dayOf);
  assert.deepEqual(pick(c2.byRule, 'Delta push').realValue, -104.2);
  const csv = J.comparisonCsv(c).trim().split('\r\n');
  assert.ok(csv.slice(1).every(l => l.endsWith(',yes')));
  assert.ok(csv.includes('rule,Delta push,USD,1,291.6,net,2,13,1,1,0,4,50,278.6,yes'));
});

test('backtest import edges: older export (v0), newer version, not hypothetical, CSV, problems, currencies, overlap', () => {
  // Pre-7a report: no format, no costs; read as version 0 with no-cost results only.
  const legacy = { kind: 'TradeDesk pattern report', note: 'Analysis only', generatedAt: '2026-10-10T00:00:00.000Z', market: 'rithmic|CME:ESZ6', symbol: 'ESZ6', bars: '1m',
    rule: { id: 'r1', name: 'Delta push', revision: 1, reads: '', definition: {} }, settings: { direction: 'long', exitAfterBars: 3, minGapBars: 1, trigger: 'every', outOfSampleFrom: null },
    instrument: { tickSize: 0.25, pointValue: 50, currency: 'USD', exchangeTimeZone: 'America/Chicago' }, coverage: {}, results: {}, flags: [], hits: HITS.slice(0, 2).map(({ costed, ...h }) => h) };
  const v0 = J.readBacktestExport(JSON.stringify(legacy));
  assert.deepEqual([v0.book.formatVersion, v0.book.costedInFile, v0.book.costs, v0.book.trades.map(t => t.costed)], [0, false, null, [null, null]]);
  const s0 = J.bookSummary(v0.book); assert.deepEqual([s0.hits, s0.noCostValue, s0.costedValue], [2, 0, null]);
  assert.match(J.readBacktestExport(JSON.stringify(REPORT({ formatVersion: 2 }))).error, /version 2 is newer than this desk reads \(1\)/);
  assert.match(J.readBacktestExport(JSON.stringify(REPORT({ formatVersion: '1' }))).error, /no valid formatVersion/);
  assert.match(J.readBacktestExport(JSON.stringify(REPORT({ hypothetical: false }))).error, /hypothetical/);
  assert.match(J.readBacktestExport(JSON.stringify(REPORT({ format: 'other' }))).error, /unknown format/);
  assert.match(J.readBacktestExport('time_utc,time_exchange,sample\n').error, /hits CSV/);
  assert.match(J.readBacktestExport('{bad').error, /not valid JSON/);
  assert.match(J.readBacktestExport('{"a":1}').error, /not a Pattern Builder report/);
  // Every hit is accounted for: an unreadable one is a listed problem.
  const bad = J.readBacktestExport(JSON.stringify(REPORT({ hits: [HITS[0], { ...HITS[1], time: 'yesterday' }, { ...HITS[2], entry: 'x' }] })));
  assert.deepEqual([bad.book.trades.length, bad.problems], [1, [{ index: 1, reason: 'time unreadable' }, { index: 2, reason: 'entry or exit price unreadable' }]]);
  // No currency: amounts withheld (never 0), hits still counted.
  const noCur = J.readBacktestExport(JSON.stringify(REPORT({ instrument: { tickSize: 0.25, pointValue: null, currency: null } }))).book;
  const sn = J.bookSummary(noCur); assert.deepEqual([sn.hits, sn.noCostValue, sn.costedValue, sn.withheld], [4, null, null, 2]);
  const cn = J.compareHypothetical([], {}, [{ ...noCur, id: 'n', importedAt: 1 }], dayOf);
  assert.deepEqual([cn.bySymbol[0].currency, cn.bySymbol[0].noCostHits, cn.bySymbol[0].noCostValue, cn.bySymbol[0].withheld, cn.bySymbol[0].costedValue], [null, 4, null, 2, null]);
  // EUR book beside USD real trades: separate rows, never added.
  const eur = REPORT({ market: 'rithmic|EUREX:FDAXZ6', symbol: 'FDAXZ6', rule: { id: 'r9', name: 'Delta push', revision: 1 }, instrument: { tickSize: 0.5, pointValue: 25, currency: 'EUR', tickValue: 12.5 } });
  const ce = J.compareHypothetical(J.roundTrips(REAL), {}, [asBook(eur, 'e', 1)], dayOf);
  const eRule = pick(ce.byRule, 'Delta push', 'EUR');
  assert.deepEqual([eRule.costedValue, eRule.realTrades, eRule.difference, pick(ce.byRule, 'Delta push', 'USD')], [13, 0, null, undefined]);
  // Overlap: the same rule key in two books counts each signal time once, from the latest import.
  const older = REPORT({ hits: HITS.slice(0, 2).map(h => ({ ...h, value: 999 })) });
  const co = J.compareHypothetical([], {}, [asBook(REPORT(), 'new', 2), asBook(older, 'old', 1)], dayOf);
  assert.deepEqual([co.overlapping, pick(co.bySymbol, 'ESZ6').noCostHits, pick(co.bySymbol, 'ESZ6').noCostValue], [2, 4, 50]);
});

test('the real Pattern Builder exporter (ruleReport) is read back exactly, including a partial fill', () => {
  const run = { bars: 10, evaluated: 10, warmup: 0, unavailable: 0, exitPending: 0, splitUs: null, flags: [],
    all: { hits: [{ index: 1, time: Z('2026-10-12T14:00:00Z') * 1000, entry: 26000, exit: 26008, ret: 8, mfe: 9, mae: 1 }], count: 1, wins: 1, winRate: 1, avg: 8, median: 8, avgMfe: 9, avgMae: 1, total: 8, equity: [8], profitFactor: Infinity }, inSample: null, outSample: null,
    costed: { costs: { version: 1, quantity: 2, feePerUnit: 2, slippageTicks: 1, fill: 'touch', delayBars: 0 }, tickValue: 12.5,
      hits: [{ index: 1, time: Z('2026-10-12T14:00:00Z') * 1000, entry: 26000, exit: 26008, ret: -10.32, mfe: 0, mae: 0, status: 'partial', reason: null, quantity: 2, filled: 1, fills: [[2, 1]], entryFill: 26041, exitFill: 26031, grossTicks: -10, fees: 4, value: -129, uncertain: false }],
      all: { hits: [], count: 1, wins: 0, winRate: 0, avg: -10.32, median: -10.32, avgMfe: 0, avgMae: 0, total: -10.32, equity: [], profitFactor: 0, units: 1, totalValue: -129, totalFees: 4 }, inSample: null, outSample: null,
      counts: { filled: 0, partial: 1, unfilled: 0, unknown: 0, notReached: 0, delayPastExit: 0, sessionEnded: 0 }, flags: [] } };
  const rep = B.ruleReport({ expr: { kind: 'true' }, name: 'X' }, run, { direction: 1, horizon: 3, minGap: 1 },
    { symbol: 'ESZ6', market: 'rithmic|CME:ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 'X', ruleId: 'r2', revision: 1, generatedAt: Z('2026-10-20T00:00:00Z') }, () => null);
  const r = J.readBacktestExport(JSON.stringify(rep.json));
  assert.equal(r.error, undefined);
  const [t] = r.book.trades;
  assert.deepEqual([r.book.formatVersion, t.time, t.entry, t.exit, t.ticks, t.noCostValue], [B.RESULT_FORMAT_VERSION, Z('2026-10-12T14:00:00Z'), 6500, 6502, 8, 100]);
  assert.deepEqual([t.costed.status, t.costed.filled, t.costed.quantity, t.costed.entryFill, t.costed.exitFill, t.costed.value, t.costed.fees], ['partial', 1, 2, 6510.25, 6507.75, -129, 4]);
  assert.deepEqual(r.book.costs, { quantity: 2, feePerUnit: 2, slippageTicks: 1, fill: 'touch', delayBars: 0 });
});

// ---- store: kept apart, duplicates, deletion, routes -------------------------------------------------------------------
test('store: a backtest book never touches fills; duplicate imports (same file or re-export) are refused, nothing saved', async () => {
  const runtime = await runtimeDir();
  try {
    await saveJournal(runtime, { executions: REAL, file: 'real.csv' });
    const before = await readJournal(runtime), tripsBefore = J.roundTrips(before.executions);
    const book = await importBacktest(runtime, { text: JSON.stringify(REPORT()), file: 'delta.json' });
    assert.deepEqual([book.kind, book.hypothetical, book.trades.length, /^[0-9a-f]{64}$/.test(book.contentSha256), book.file], ['backtest', true, 4, true, 'delta.json']);
    const after = await readJournal(runtime);
    assert.deepEqual(after.executions, before.executions);
    assert.deepEqual(J.roundTrips(after.executions), tripsBefore);
    assert.deepEqual(J.dailyResults(J.ledger(after.executions), dayOf).rows, J.dailyResults(J.ledger(before.executions), dayOf).rows);
    const bytes = await readFile(journalPath(runtime), 'utf8');
    await assert.rejects(importBacktest(runtime, { text: JSON.stringify(REPORT()), file: 'again.json' }), /already in the journal.*nothing was saved/);
    await assert.rejects(importBacktest(runtime, { text: JSON.stringify(REPORT({ generatedAt: '2026-10-21T00:00:00.000Z', coverage: { ranAt: 'later' } }), null, 2), file: 're-export.json' }), /already in the journal/);
    await assert.rejects(importBacktest(runtime, { text: JSON.stringify(REPORT({ formatVersion: 9 })), file: 'v9.json' }), /newer than this desk reads.*nothing was saved/);
    assert.equal(await readFile(journalPath(runtime), 'utf8'), bytes);
    // Another run of the same rule (other hits) is a separate book.
    const other = await importBacktest(runtime, { text: JSON.stringify(REPORT({ hits: HITS.slice(0, 1) })), file: 'other.json' });
    assert.equal((await readJournal(runtime)).backtests.length, 2);
    // The export keeps them apart from executions and computed results.
    const saved = await readJournal(runtime), bundle = J.exportBundle(saved, { method: 'fifo', trips: J.roundTrips(saved.executions), days: [], exposure: { bySymbol: [], byCurrency: [], unknown: [] } });
    assert.deepEqual([bundle.executions.length, bundle.hypothetical.backtests.length, /not in any result/.test(bundle.hypothetical.label)], [4, 2, true]);
    // Deletion needs confirmation; it removes only that book.
    await assert.rejects(deleteJournalData(runtime, { scope: 'backtest', id: other.id }), /confirmation/);
    await deleteJournalData(runtime, { scope: 'backtest', id: other.id, confirm: 'DELETE' });
    const left = await readJournal(runtime);
    assert.deepEqual([left.backtests.map(b => b.id), left.executions.length], [[book.id], 4]);
    await assert.rejects(deleteJournalData(runtime, { scope: 'backtest', id: other.id, confirm: 'DELETE' }), /Unknown backtest book/);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('store: scenarios validated (the scenario rule) and deleted with confirmation; analysis records keep costs; routes', async () => {
  const runtime = await runtimeDir();
  const call = async (msg) => { const out = []; await DeskService.prototype.clientMessage.call({ runtime }, { send: r => out.push(r) }, JSON.stringify({ rid: 1, ...msg })); return out[0]; };
  try {
    const sc = await saveScenario(runtime, { name: 'E', source: 'drawing', symbol: 'esz6', entry: 6500, stop: 6495, target: 6512.5, qty: 2, feePerSide: 2.1, pointValue: 50, currency: 'USD', tickSize: 0.25 });
    assert.deepEqual([sc.hypothetical, sc.symbol, sc.source, sc.label], [true, 'ESZ6', 'drawing', 'hypothetical']);
    await assert.rejects(saveScenario(runtime, { entry: 6500, stop: 6500, target: 6510 }), /below the entry/);
    await assert.rejects(saveScenario(runtime, { entry: 6500, stop: 'x', target: 6510 }), /stop must be a number/);
    await assert.rejects(saveScenario(runtime, { entry: 6500, stop: 6495, target: 6510, pointValue: -1 }), /multiplier must be positive/);
    const rec = await saveAnalysis(runtime, { rule: { name: 'R' }, market: 'rithmic|CME:ESZ6', symbol: 'ESZ6', bars: '1m', direction: 1, horizon: 3, splitUs: null, tickSize: 0.25, pointValue: 50, currency: 'USD',
      results: { all: { hits: 1, winRate: 1, avgTicks: 8, totalTicks: 8 } }, flags: [], hits: [{ time: 1, entryTick: 1, exitTick: 2, ticks: 8 }],
      hypothetical: true, costs: { version: 1, quantity: 2, feePerUnit: 2, feeBasis: 'per side', slippageTicks: 1, slippageBasis: 'per fill', fill: 'touch', delayBars: 0 }, costedResults: { all: { hits: 1, totalValue: 142, units: 2 }, counts: { filled: 1 }, totalValue: 142, totalFees: 8, units: 2, flags: ['f'] } });
    assert.deepEqual([rec.hypothetical, rec.costs.quantity, rec.costedResults.totalValue, rec.costedResults.counts.filled, rec.costedResults.counts.partial], [true, 2, 142, 1, 0]);
    // Routes: hypothetical records travel on journal-analysis-save; journal-get lists them apart.
    const b = await call({ op: 'journal-analysis-save', backtest: { text: JSON.stringify(REPORT()), file: 'g.json' } });
    assert.deepEqual([b.ok, b.backtest.trades.length], [true, 4]);
    const dup = await call({ op: 'journal-analysis-save', backtest: { text: JSON.stringify(REPORT()), file: 'g.json' } });
    assert.deepEqual([dup.ok, /already in the journal/.test(dup.error)], [false, true]);
    const s2 = await call({ op: 'journal-analysis-save', scenario: { entry: 1, stop: 2, target: 0.5 } });
    assert.equal(s2.scenario.symbol, '');
    const g = await call({ op: 'journal-get' });
    assert.deepEqual([g.ok, g.executions.length, g.scenarios.length, g.backtests.length, g.analysis.length], [true, 0, 2, 1, 1]);
    assert.equal((await call({ op: 'journal-delete', scope: 'scenario', id: sc.id })).ok, false);
    assert.equal((await call({ op: 'journal-delete', scope: 'scenario', id: sc.id, confirm: 'DELETE' })).ok, true);
    assert.equal((await call({ op: 'journal-get' })).scenarios.length, 1);
    assert.equal((await call({ op: 'journal-delete', scope: 'all', confirm: 'DELETE' })).ok, true);
    const empty = await call({ op: 'journal-get' });
    assert.deepEqual([empty.scenarios, empty.backtests], [[], []]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- panel ------------------------------------------------------------------------------------------------------------
test('panel (real panel code, fake DOM): hypothetical box labelled and apart; comparison by rule/day; what-if dialog', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { doc } = installFakeDom();
  doc.addEventListener = () => {}; doc.removeEventListener = () => {}; // dialogs listen for Escape on the document
  const { createJournalPanel } = await import('../src/desk/panels/journal-panel.ts');
  const trips = J.roundTrips(REAL.map(e => ({ ...e })));
  const saved = { executions: REAL, file: 'real.csv', imports: [], analysis: [], reviews: { [trips[0].id]: { tags: ['Delta push'], note: '', screenshots: [], updatedAt: 0 } }, settings: { method: 'fifo', instruments: {}, fx: [], marks: {} },
    scenarios: [{ id: 'sc1', name: 'E', source: 'drawing', symbol: 'ESZ6', entry: 6500, stop: 6495, target: 6512.5, qty: 2, feePerSide: 2.1, pointValue: 50, currency: 'USD', tickSize: 0.25 }],
    backtests: [asBook(REPORT(), 'b1', 1)], privacy: { text: '' } };
  const ctx = { conn: { request: op => Promise.resolve(op === 'journal-get' ? structuredClone(saved) : {}) }, stores: { stores: new Map(), status: { markets: [] }, onStatus: () => () => {} }, setMarkers() {}, replayOf: () => null };
  const panel = createJournalPanel(ctx, {}, doc, () => {});
  const tick = () => new Promise(r => setImmediate(r));
  try {
    await tick(); await tick();
    const q = sel => panel.element.querySelector(sel);
    const box = q('.journal-hypothetical');
    assert.match(box.textContent, /Hypothetical — 1 scenario\(s\), 1 backtest book\(s\); not real, never in the results above/);
    assert.match(q('.hypo-scenarios').textContent, /Long · R:R 2.50 · net R:R 2.44.*508.40 USD.*1,241.60 USD.*Break-even win rate 29.1%/);
    assert.match(q('.hypo-books').textContent, /1 filled, 1 partial, 1 not filled, 1 unknown · 13.00 USD/);
    const cmp = q('.hypo-compare').textContent;
    assert.match(cmp, /Delta pushUSD1291.60213.001 \/ 1450.00278.60/);
    assert.match(cmp, /\(no rule tag\)USD1−104.20/);
    // Real results above are unchanged by the book: 2 trades, net 187.40.
    assert.match(q('.bt-stats').textContent, /Net P&L187.40 USD/);
    q('.hypo-group').value = 'day'; q('.hypo-group').dispatchEvent({ type: 'change' });
    assert.match(q('.hypo-compare').textContent, /2026-10-12USD1291.60213.000 \/ 020.00278.60/);
    // What-if on the newest real trade (listed first): quantity 3 → (6518 − 6520) × 3 × 50 − 4.20 × 3 = −312.60.
    q('.journal-whatif').click(); await tick();
    const res = doc.body.querySelector('.wi-result');
    assert.match(res.textContent, /Hypothetical — not a real trade.*Real trade \(unchanged\): −104.20 USD/); // newest trade first in the list
    const qty = doc.body.querySelector('.wi-qty'); qty.value = '3'; qty.dispatchEvent({ type: 'input' });
    assert.match(doc.body.querySelector('.wi-hyp').textContent, /Hypothetical: −312.60 USD · 3 at 6520 → 6518 · as-traded/);
    const stop = doc.body.querySelector('.wi-stop'); stop.value = '6519'; stop.dispatchEvent({ type: 'input' });
    assert.match(doc.body.querySelector('.wi-hyp').textContent, /Hypothetical: unknown/); // no market or range: not guessed
  } finally { panel.dispose(); }
});
