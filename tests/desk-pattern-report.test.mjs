// G1-S5: parameter comparison, report export and the journal handoff of analysis records
// (kept apart from fills, never in P&L). Hypothetical fills/fees/slippage are NOT modelled
// (F15.05/E13 remains UNRESOLVED).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { paramTargets, withParam, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { saveAnalysis, removeAnalysis, readJournal, saveJournal, cleanAnalysis } from '../server/desk/journal-store.mjs';

const { compareParams, runRule, ruleReport, comparisonCsv, toCsv, hitClock } = await import('../src/desk/backtest.ts');
const { roundTrips } = await import('../src/desk/journal.ts');

const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
const M = 60e6, T0 = Date.UTC(2026, 9, 6, 14) * 1000;
const bar = (i, c) => ({ start: T0 + i * M, end: T0 + i * M + 59e6, open: c - 1, high: c + 1, low: c - 1, close: c, volume: 2, buy: 1, sell: 1, trades: 2, deltaMax: 0, deltaMin: 0, fp: new Map([[c, [1, 1, 0]]]), history: false, noAggressor: false });
const bars6 = [10, 11, 12, 11, 13, 14].map((c, i) => bar(i, c)); // bar 5 is the forming bar
const above = len => R({ k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'sma', p: { length: len }, off: 0 } });
const ctx = { sessionOf: () => 1 }, opts = { direction: 1, horizon: 1, minGap: 1 };

test('parameters of a rule: every number that can be varied, by path; variants never change the rule', () => {
  const rule = R({ k: 'and', args: [
    { k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'ema', p: { length: 20 }, off: 0 } },
    { k: 'cmp', op: '>=', a: { k: 'field', f: 'delta' }, b: { k: 'num', v: 5 } },
    { k: 'flow', f: 'stackedBuy', p: { rows: 3, ratio: 3, minVolume: 5 }, off: 0 },
    { k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'study', s: 'sma', p: {}, off: 0 } },
  ] });
  const t = paramTargets(rule);
  assert.deepEqual(t.map(x => [x.path.join('.'), x.value, x.label]), [
    ['expr.args.0.b.p.length', 20, 'part 1 › right side: EMA length 20'],
    ['expr.args.1.b.v', 5, 'part 2 › right side: 5'],
    ['expr.args.2.p.rows', 3, 'part 3: Stacked buy imbalances rows 3'],
    ['expr.args.2.p.ratio', 3, 'part 3: Stacked buy imbalances ratio 3'],
    ['expr.args.2.p.minVolume', 5, 'part 3: Stacked buy imbalances minVolume 5'],
    ['expr.args.3.b.p.length', 50, 'part 4 › right side: SMA length 50'], // default made explicit
  ]);
  const v = withParam(rule, t[0].path, 9);
  assert.equal(v.expr.args[0].b.p.length, 9); assert.equal(rule.expr.args[0].b.p.length, 20);
  assert.equal(withParam(rule, t[5].path, 7).expr.args[3].b.p.length, 7);
});

test('comparison, hand-worked: close above SMA(n) for n = 2, 3, 4, and an invalid value', () => {
  // Complete bars 0–4 (closes 10 11 12 11 13); horizon 1, so a hit needs bar i+1 ≤ 4.
  // SMA2: –, 10.5, 11.5, 11.5, 12 → true at 1, 2, 4 → hits 1 (12−11 = +1), 2 (11−12 = −1) → total 0
  // SMA3: –, –, 11, 11.33, 12   → true at 2, 4    → hit 2 (−1)                            → total −1
  // SMA4: –, –, –, 11, 11.75    → true at 4 only  → no hit (its exit bar is not complete)
  const path = ['expr', 'b', 'p', 'length'];
  const cmp = compareParams(above(3), path, [2, 3, 4, 0], bars6, ctx, opts);
  assert.deepEqual(cmp.variants.map(v => [v.value, v.run ? v.run.all.hits.map(h => [h.index, h.ret]) : v.error]), [
    [2, [[1, 1], [2, -1]]], [3, [[2, -1]]], [4, []], [0, 'length must be a number 1–1000'],
  ]);
  assert.deepEqual(cmp.variants.slice(0, 3).map(v => v.run.all.total), [0, -1, 0]);
  assert.match(cmp.flags[0], /^Comparing 4 variants on the same bars: the best in-sample result is partly luck/);
  assert.match(cmp.flags[1], /No out-of-sample split/);
  assert.throws(() => compareParams(above(3), path, [], bars6, ctx, opts), /1 to 50 values/);
  assert.equal(comparisonCsv('SMA, length', cmp),
    'parameter,value,hits,win_rate_pct,avg_ticks,total_ticks,oos_hits,oos_win_rate_pct,oos_avg_ticks,oos_total_ticks,error\r\n' +
    '"SMA, length",2,2,50,0,0,,,,,\r\n"SMA, length",3,1,0,-1,-1,,,,,\r\n"SMA, length",4,0,,0,0,,,,,\r\n"SMA, length",0,,,,,,,,,length must be a number 1–1000\r\n');
});

test('report export: JSON and CSV with prices, ticks and value per contract (hand-worked)', () => {
  const run = runRule(above(2), bars6, ctx, { ...opts, splitUs: T0 + 2 * M });
  const meta = { symbol: 'ESZ6', market: 'sim|CME:ESZ6', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 'Above SMA', ruleId: 'r1', revision: 3, generatedAt: Date.UTC(2026, 9, 11) };
  const { json, csv } = ruleReport(above(2), run, { ...opts, splitUs: T0 + 2 * M }, meta);
  assert.equal(json.note, 'Analysis only — forward price movement after each hit; no fills, slippage, fees or orders.');
  assert.deepEqual(json.rule.reads, 'close > SMA 2');
  assert.deepEqual(json.settings, { direction: 'long', exitAfterBars: 1, minGapBars: 1, trigger: 'every', outOfSampleFrom: '2026-10-06T14:02:00.000Z' });
  // 1 tick = 0.25 × 50 = 12.50 USD. Hit 1: entry 11 ticks (2.75), exit 12 (3.00), +1 tick; hit 2: 3.00 → 2.75, −1.
  assert.deepEqual(json.hits, [
    { time: '2026-10-06T14:01:00.000Z', timeExchange: '2026-10-06 09:01:00', sample: 'in', entry: '2.75', exit: '3.00', ticks: 1, value: 12.5, mfeTicks: 2, maeTicks: 0 },
    { time: '2026-10-06T14:02:00.000Z', timeExchange: '2026-10-06 09:02:00', sample: 'out', entry: '3.00', exit: '2.75', ticks: -1, value: -12.5, mfeTicks: 0, maeTicks: 2 },
  ]);
  // Bar 4 also matches (close 13 > SMA 12) but exits at bar 5, the forming bar: left out and counted.
  assert.equal(json.coverage.exitPending, 1);
  assert.ok(json.flags.includes('1 matching bar(s) left out: the exit bar (1 bar(s) later) is not complete yet. Statistics count only hits with a completed exit bar.'));
  assert.deepEqual([json.results.inSample.hits, json.results.inSample.totalValue, json.results.outOfSample.hits, json.results.outOfSample.totalValue], [1, 12.5, 1, -12.5]);
  assert.equal(csv, 'time_utc,time_exchange,sample,entry,exit,ticks,value_per_contract_USD,mfe_ticks,mae_ticks\r\n2026-10-06T14:01:00.000Z,2026-10-06 09:01:00,in,2.75,3.00,1,12.5,2,0\r\n2026-10-06T14:02:00.000Z,2026-10-06 09:02:00,out,3.00,2.75,-1,-12.5,0,2\r\n');
  // Unknown contract value: values left empty, never 0.
  assert.equal(ruleReport(above(2), run, opts, { ...meta, pointValue: null, currency: null }).csv.split('\r\n')[1], '2026-10-06T14:01:00.000Z,2026-10-06 09:01:00,in,2.75,3.00,1,,2,0');
  assert.equal(toCsv([['a"b', 'c\nd', 'e']]), '"a""b","c\nd",e\r\n');
});

test('hit times after 18:00 exchange time keep the exchange date: hit table, CSV and JSON agree (hand-worked)', () => {
  // October 11, 2026 is in US daylight time (CDT = UTC−5; DST ends Nov 1) and in CEST (UTC+2; ends Oct 25).
  // 00:00 UTC Oct 12 is 19:00 CT on Oct 11 — the acceptance case that read "19:00:00 10-12".
  assert.equal(hitClock(Date.UTC(2026, 9, 12, 0, 0) * 1000, 'CME'), '19:00:00 10-11');
  assert.equal(hitClock(Date.UTC(2026, 9, 12, 4, 59, 30) * 1000, 'CME'), '23:59:30 10-11'); // last half-minute before CT midnight
  assert.equal(hitClock(Date.UTC(2026, 9, 12, 5, 0) * 1000, 'CME'), '00:00:00 10-12');
  assert.equal(hitClock(Date.UTC(2026, 11, 1, 1, 30) * 1000, 'CME'), '19:30:00 11-30'); // standard time: CST = UTC−6
  assert.equal(hitClock(Date.UTC(2026, 9, 11, 23, 30) * 1000, 'EUREX'), '01:30:00 10-12'); // Berlin is ahead of UTC
  // Bars 23:58, 23:59 UTC Oct 11, 00:00 … 00:03 UTC Oct 12 (00:03 forming); closes 10, 11, 12, 11, 13, 14 as above.
  const T1 = Date.UTC(2026, 9, 11, 23, 58) * 1000;
  const late = [10, 11, 12, 11, 13, 14].map((c, i) => ({ ...bar(i, c), start: T1 + i * M, end: T1 + i * M + 59e6 }));
  const run = runRule(above(2), late, ctx, opts);
  const meta = { symbol: 'ESZ6', market: 'sim|CME:ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 'Above SMA', ruleId: null, revision: null, generatedAt: Date.UTC(2026, 9, 12) };
  const { json, csv } = ruleReport(above(2), run, opts, meta);
  // Hits at bars 1 (23:59 UTC = 18:59 CT) and 2 (00:00 UTC Oct 12 = 19:00 CT Oct 11); both dated Oct 11 on the exchange clock.
  assert.deepEqual(run.all.hits.map(h => hitClock(h.time, 'CME')), ['18:59:00 10-11', '19:00:00 10-11']);
  assert.deepEqual(json.hits.map(h => [h.time, h.timeExchange]), [['2026-10-11T23:59:00.000Z', '2026-10-11 18:59:00'], ['2026-10-12T00:00:00.000Z', '2026-10-11 19:00:00']]);
  assert.equal(json.instrument.exchangeTimeZone, 'America/Chicago');
  assert.equal(csv, 'time_utc,time_exchange,sample,entry,exit,ticks,value_per_contract_USD,mfe_ticks,mae_ticks\r\n' +
    '2026-10-11T23:59:00.000Z,2026-10-11 18:59:00,all,2.75,3.00,1,12.5,2,0\r\n2026-10-12T00:00:00.000Z,2026-10-11 19:00:00,all,3.00,2.75,-1,-12.5,0,2\r\n');
  // The same hits on a EUREX market use the Berlin clock (01:59 / 02:00 CEST Oct 12).
  assert.deepEqual(ruleReport(above(2), run, opts, { ...meta, exchange: 'EUREX' }).json.hits.map(h => h.timeExchange), ['2026-10-12 01:59:00', '2026-10-12 02:00:00']);
});

const record = (over = {}) => ({ rule: { id: 'r1', name: 'Above SMA', revision: 3, reads: 'close > SMA 2' }, market: 'sim|CME:ESZ6', symbol: 'ESZ6', bars: '1m', direction: 1, horizon: 1, splitUs: null, tickSize: 0.25, pointValue: 50, currency: 'USD',
  results: { all: { hits: 2, winRate: 0.5, avgTicks: 0, totalTicks: 0 }, inSample: null, outOfSample: null }, flags: ['x'], hits: [{ time: T0 + M, entryTick: 11, exitTick: 12, ticks: 1, sample: 'all' }, { time: T0 + 2 * M, entryTick: 12, exitTick: 11, ticks: -1, sample: 'all' }], ...over });
const fill = (time, side, qty, price) => ({ time, symbol: 'ESZ6', side, qty, price, commission: 2 });

test('journal handoff: analysis records are kept apart from fills and never enter round trips or P&L', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-analysis-'));
  try {
    const a = await saveAnalysis(runtime, record());
    assert.deepEqual([a.kind, a.label, a.rule.name, a.hits.length], ['analysis', 'analysis — no fills', 'Above SMA', 2]);
    let j = await readJournal(runtime);
    assert.deepEqual([j.executions.length, j.analysis.length], [0, 1]);
    // Importing fills keeps the analysis records; replacing the fills keeps them too.
    await saveJournal(runtime, { executions: [fill(1000, 1, 1, 6000), fill(2000, -1, 1, 6001)], file: 'a.csv' });
    j = await readJournal(runtime); assert.deepEqual([j.executions.length, j.analysis.map(x => x.id)], [2, [a.id]]);
    await saveJournal(runtime, { executions: [fill(3000, 1, 2, 6000), fill(4000, -1, 2, 5999)], file: 'b.csv', mode: 'replace' });
    j = await readJournal(runtime); assert.deepEqual([j.executions.length, j.analysis.map(x => x.id)], [2, [a.id]]);
    // P&L comes from executions only: one round trip, −1 point × 2 contracts; the analysis record's hits are not trades.
    const trips = roundTrips(j.executions);
    assert.deepEqual(trips.map(t => [t.qty, t.points]), [[2, -1]]);
    // Overlapping changes are applied one after the other; nothing is lost.
    const [b] = await Promise.all([saveAnalysis(runtime, record({ symbol: 'NQZ6', market: 'sim|CME:NQZ6' })), saveJournal(runtime, { executions: [fill(5000, 1, 1, 6000)], file: 'c.csv' })]);
    j = await readJournal(runtime); assert.deepEqual([j.executions.length, j.analysis.map(x => x.symbol)], [3, ['ESZ6', 'NQZ6']]);
    await removeAnalysis(runtime, a.id);
    j = await readJournal(runtime); assert.deepEqual(j.analysis.map(x => x.id), [b.id]);
    await assert.rejects(removeAnalysis(runtime, a.id), /Unknown analysis record/);
    // Validation.
    assert.throws(() => cleanAnalysis(record({ market: 'other|X' })), /unknown market/);
    assert.throws(() => cleanAnalysis(record({ hits: [{ time: 'x', entryTick: 1, exitTick: 1, ticks: 0 }] })), /hits\[0\]\.time must be a number/);
    assert.throws(() => cleanAnalysis(record({ hits: new Array(5001).fill({ time: 1, entryTick: 1, exitTick: 1, ticks: 0 }) })), /0–5000 hits/);
    // A damaged journal: nothing is written.
    await writeFile(join(runtime, 'desk', 'journal.json'), '{"executions": [');
    await assert.rejects(saveAnalysis(runtime, record()), /damaged/);
    assert.equal(await readFile(join(runtime, 'desk', 'journal.json'), 'utf8'), '{"executions": [');
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
