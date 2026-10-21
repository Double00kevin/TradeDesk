// F15.05 / E13: Pattern Builder simulated costs (docs/BACKTEST.md). Expected values are worked by
// hand from the rules in the doc, not from the implementation: fills on touch / trade-through,
// partial fills limited to the volume traded at the price, fill delay across bars, slippage and
// fees, ticks → currency by each instrument's multiplier; edge cases (no volume at the price, gaps,
// unknown sides, corrections, session edges, unknown footprint, no future data); the export
// format and settings saved with the rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { PATTERN_VERSION, validateRule, checkCosts, normalizeCosts, DEFAULT_COSTS } from '../src/core/pattern.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { runRule, simulateCosts, tickValueOf, ruleReport, compareParams, comparisonCsv, freezeRun, snapshotReport, snapshotRecord, RESULT_FORMAT } = await import('../src/desk/backtest.ts');

const M = 60e6, T0 = Date.UTC(2026, 9, 12, 14, 30) * 1000;
const costs = over => ({ ...DEFAULT_COSTS, ...over });
const R = expr => ({ version: PATTERN_VERSION, name: 't', trigger: 'every', expr });
const closeIs = v => R({ k: 'cmp', op: '==', a: { k: 'field', f: 'close' }, b: { k: 'num', v } });

/**
 * Bars from a real tape through the desk's BarBuilder (1-minute bars). trades: per bar, [tick, size, side, flags?].
 * The doc's example: signal bar 0 closes at 100; bar 1 101–103 (close 102); bar 2 touches 100 with
 * 2 traded there (one sell, one of unknown side) and a cancelled 5 at 100; bar 3 trades 100 ×4 then
 * through to 99, closes 104; bar 4 is forming.
 */
const DOC = [
  [[99, 1, -1], [100, 1, 1]],
  [[101, 1, 1], [103, 1, 1], [102, 1, -1]],
  [[102, 1, 1], [100, 1, -1], [100, 5, -1, FLAG.CANCELLED], [100, 1, 0], [101, 1, 1]],
  [[100, 4, -1], [99, 1, -1], [104, 2, 1]],
  [[105, 1, 1]],
];
function barsOf(spec) {
  const tape = new Tape();
  spec.forEach((trades, b) => trades.forEach(([tick, size, side, flags], k) => tape.push(T0 + b * M + (k + 1) * 1e6, tick, size, side, flags || 0)));
  const builder = new BarBuilder({ kind: 'time', seconds: 60 }, T0, 'CME'); builder.update(tape);
  return builder.bars;
}
const ctx = { sessionOf: () => 1, periodUs: M };
const ES = tickValueOf(0.25, 50); // 12.50 USD per tick
const long3 = c => ({ direction: 1, horizon: 3, minGap: 1, costs: costs(c), tickValue: ES });

test('tick value per instrument multiplier (tick size × point value; 1 per share for stocks)', () => {
  assert.equal(ES, 12.5);
  assert.equal(tickValueOf(0.25, 20), 5);        // NQ
  assert.equal(tickValueOf(0.01, 1000), 10);     // CL
  assert.equal(tickValueOf(0.00005, 125000), 6.25); // 6E (no floating residue)
  assert.equal(tickValueOf(1 / 64, 1000), 15.625); // ZN
  assert.equal(tickValueOf(0.01, 1), 0.01);      // a stock, per share
  assert.equal(tickValueOf(0.25, null), null);
});

test('doc example: touch, quantity 5, slippage 1, fee 2.00 — partial fills add up to the volume traded at the price', () => {
  const bars = barsOf(DOC);
  // The fixture is what the doc says (cancelled 5 at 100 is in no footprint; unknown-side 1 is).
  assert.deepEqual(bars.slice(0, 4).map(b => [b.low, b.high, b.close]), [[99, 100, 100], [101, 103, 102], [100, 102, 101], [99, 104, 104]]);
  assert.deepEqual(bars[2].fp.get(100), [1, 0, 1]);
  const run = runRule(closeIs(100), bars, ctx, long3({ quantity: 5, slippageTicks: 1, feePerUnit: 2 }));
  assert.deepEqual(run.all.hits.map(h => [h.index, h.entry, h.exit, h.ret]), [[0, 100, 104, 4]]); // no-cost: +4 ticks
  const c = run.costed.hits[0];
  // Bar 1 not reached (low 101); bar 2 touched: 2 fill; bar 3 traded through (low 99): the other 3 fill.
  assert.deepEqual(c.fills, [[2, 2], [3, 3]]);
  assert.deepEqual([c.status, c.filled, c.entryFill, c.exitFill, c.grossTicks], ['filled', 5, 101, 103, 2]);
  // Fees 2 sides × 2.00 × 5 = 20.00; value 2 ticks × 12.50 × 5 − 20 = 105.00; net ticks/unit 2 − 4/12.5 = 1.68.
  assert.deepEqual([c.fees, c.value, c.ret], [20, 105, 1.68]);
  assert.deepEqual([c.mfe, c.mae], [0, 0]); // filled in the exit bar: no bars after the fill
  assert.deepEqual([run.costed.all.count, run.costed.all.units, run.costed.all.totalValue, run.costed.all.totalFees], [1, 5, 105, 20]);
  // The no-cost result beside it is unchanged by the costs.
  assert.deepEqual(runRule(closeIs(100), bars, ctx, { direction: 1, horizon: 3, minGap: 1 }).all, run.all);
});

test('trade-through rule, fill delay across bars and a delay past the exit bar', () => {
  const bars = barsOf(DOC);
  const through = runRule(closeIs(100), bars, ctx, long3({ quantity: 5, fill: 'through' })).costed.hits[0];
  assert.deepEqual([through.fills, through.status], [[[3, 5]], 'filled']); // bar 2 only touched: nothing under trade-through
  const d1 = runRule(closeIs(100), bars, ctx, long3({ quantity: 5, delayBars: 1 })).costed.hits[0];
  assert.deepEqual(d1.fills, [[2, 2], [3, 3]]); // delay 1: bar 1 skipped (it would not have filled anyway)
  const d2 = runRule(closeIs(100), bars, ctx, long3({ quantity: 5, delayBars: 2 })).costed.hits[0];
  assert.deepEqual([d2.fills, d2.status], [[[3, 5]], 'filled']); // only bar 3 works
  const d3 = runRule(closeIs(100), bars, ctx, long3({ quantity: 5, delayBars: 3 }));
  assert.deepEqual([d3.costed.hits[0].status, d3.costed.hits[0].reason, d3.costed.hits[0].filled], ['unfilled', 'delay-past-exit', 0]);
  assert.equal(d3.costed.all.count, 0);
  assert.ok(d3.costed.flags.some(f => /1 hit\(s\) not filled \(1 delay past the exit bar\)/.test(f)));
});

test('partial fill: the order is only partly filled when too little trades at the price', () => {
  // Bar 3 instead touches 100 (1 traded there) without going through: 2 + 1 = 3 of 5.
  const spec = DOC.map(x => x.slice()); spec[3] = [[100, 1, -1], [104, 2, 1]];
  const run = runRule(closeIs(100), barsOf(spec), ctx, long3({ quantity: 5, slippageTicks: 1, feePerUnit: 2 }));
  const c = run.costed.hits[0];
  assert.deepEqual([c.status, c.fills, c.filled], ['partial', [[2, 2], [3, 1]], 3]);
  // 2 ticks × 12.50 × 3 − 2 × 2.00 × 3 = 75 − 12 = 63.
  assert.deepEqual([c.value, c.fees, run.costed.counts.partial], [63, 12, 1]);
});

test('short: a bar above the price is a trade-through; slippage is against the short on both fills', () => {
  // Signal bar 0 closes at 100; bar 1's high 103 > 100 fills all at once. Entry 100 − 1 = 99, exit 104 + 1 = 105: −6 (no-cost −4).
  const run = runRule(closeIs(100), barsOf(DOC), ctx, { direction: -1, horizon: 3, minGap: 1, costs: costs({ quantity: 2, slippageTicks: 1 }), tickValue: ES });
  const c = run.costed.hits[0];
  assert.equal(run.all.hits[0].ret, -4);
  assert.deepEqual([c.fills, c.entryFill, c.exitFill, c.grossTicks, c.value], [[[1, 2]], 99, 105, -6, -150]);
  // MFE/MAE from the entry fill over bars 2–3 (lows 100, 99; highs 102, 104): short MFE 99 − 99 = 0, MAE 104 − 99 = 5.
  assert.deepEqual([c.mfe, c.mae], [0, 5]);
});

test('no volume at the price, gaps, unknown sides, corrections', () => {
  const hit = (bars, opts) => runRule(closeIs(100), bars, ctx, opts).costed.hits[0];
  // No volume at the price: bar 2 reaches 100 in its range only through a history-style bar with a footprint but 0 at 100 — build it
  // by hand: low 100 from a row that has no volume at 100 is impossible on tape bars, so use simulateCosts on plain bars.
  const plain = (low, high, close, fp) => ({ start: 0, low, high, close, volume: 1, fp: new Map(fp), fpMissing: false, uncertain: false });
  const b0 = { ...plain(99, 100, 100, [[100, [0, 1, 0]]]), start: T0 };
  const zeroAt = [b0, { ...plain(100, 102, 101, [[101, [1, 0, 0]]]), start: T0 + M }];
  const z = simulateCosts(zeroAt, [{ index: 0, time: T0, entry: 100, exit: 101, ret: 1, mfe: 0, mae: 0 }], { direction: 1, horizon: 1 }, costs({}), ES, () => 1).hits[0];
  assert.deepEqual([z.status, z.reason, z.filled], ['unfilled', 'not-reached', 0]); // touched, nothing traded at 100
  // Gap down through the price: bar 1 trades 95–98 only: filled in full at 100, never at the better gap price.
  const gap = DOC.map(x => x.slice()); gap[1] = [[98, 1, -1], [95, 1, -1], [97, 1, 1]];
  const g = hit(barsOf(gap), long3({ quantity: 3 }));
  assert.deepEqual([g.fills, g.entryFill], [[[1, 3]], 100]);
  // Gap up away from the price: never comes back: not filled.
  const away = DOC.map(x => x.slice()); away[1] = [[103, 1, 1]]; away[2] = [[104, 1, 1], [103, 1, 1]]; away[3] = [[105, 1, 1], [106, 1, 1]];
  const a = hit(barsOf(away), long3({}));
  assert.deepEqual([a.status, a.reason], ['unfilled', 'not-reached']);
  // Unknown sides: only the unknown-side 1 traded at 100 in bar 2 still fills 1 (side does not matter for fills).
  const unk = DOC.map(x => x.slice()); unk[2] = [[102, 1, 1], [100, 1, 0], [101, 1, 1]]; unk[3] = [[101, 1, 1], [104, 1, 1]];
  assert.deepEqual(hit(barsOf(unk), long3({ quantity: 4 })).fills, [[2, 1]]);
  // Corrections: a cancelled 5 at 100 never fills; the doc fixture holds one in bar 2 and fills only 2 there. Without the cancelled row: same result.
  const noCancel = DOC.map(x => x.filter(t => !(t[3] & FLAG.CANCELLED)));
  assert.deepEqual(hit(barsOf(noCancel), long3({ quantity: 5 })).fills, hit(barsOf(DOC), long3({ quantity: 5 })).fills);
  // A fill bar holding an unapplied correction is flagged.
  const unc = barsOf(DOC); unc[2].uncertain = true;
  const ur = runRule(closeIs(100), unc, ctx, long3({ quantity: 5 }));
  assert.equal(ur.costed.hits[0].uncertain, true);
  assert.ok(ur.costed.flags.some(f => /correction could not be applied/.test(f)));
});

test('footprint unknown (history bar without its profile): the costed result is unknown, never guessed', () => {
  const bars = barsOf(DOC); bars[2].fpMissing = true;
  const run = runRule(closeIs(100), bars, ctx, long3({ quantity: 5 }));
  const c = run.costed.hits[0];
  assert.deepEqual([c.status, c.reason, c.value, c.entryFill], ['unknown', 'volume-unknown', null, null]);
  assert.deepEqual([run.costed.all.count, run.costed.counts.unknown], [0, 1]);
  // Trade-through needs only the bar's range: known again (fills at bar 3).
  assert.equal(runRule(closeIs(100), bars, ctx, long3({ quantity: 5, fill: 'through' })).costed.hits[0].status, 'filled');
});

test('session edge: the order is cancelled at the end of the signal bar\'s session', () => {
  const bars = barsOf(DOC);
  const sess = { ...ctx, sessionOf: start => (start >= T0 + 2 * M ? 2 : 1) }; // bars 2 and 3 are in the next session
  const c = runRule(closeIs(100), bars, sess, long3({ quantity: 5 })).costed.hits[0];
  assert.deepEqual([c.status, c.reason], ['unfilled', 'session-ended']);
  const sess3 = { ...ctx, sessionOf: start => (start >= T0 + 3 * M ? 2 : 1) }; // bar 3 in the next session: bar 2's 2 only
  const p = runRule(closeIs(100), bars, sess3, long3({ quantity: 5 })).costed.hits[0];
  assert.deepEqual([p.status, p.filled, p.reason], ['partial', 2, null]);
});

test('ticks → currency for other multipliers, and an unknown contract value', () => {
  const bars = barsOf(DOC); // gross ticks per unit = 4 − 2 × slippage
  const v = (tickValue, c) => runRule(closeIs(100), bars, ctx, { direction: 1, horizon: 3, minGap: 1, costs: costs({ fill: 'through', ...c }), tickValue }).costed.hits[0];
  // NQ 5.00/tick, 2 contracts, slip 1, fee 1.25: 2 × 5 × 2 − 2 × 1.25 × 2 = 20 − 5 = 15; net ticks 2 − 2.5/5 = 1.5.
  assert.deepEqual([v(5, { quantity: 2, slippageTicks: 1, feePerUnit: 1.25 }).value, v(5, { quantity: 2, slippageTicks: 1, feePerUnit: 1.25 }).ret], [15, 1.5]);
  // CL 10.00/tick, 2 contracts, slip 1, fee 1.50: 2 × 10 × 2 − 6 = 34.
  assert.equal(v(10, { quantity: 2, slippageTicks: 1, feePerUnit: 1.5 }).value, 34);
  // A stock, 0.01 per share per tick, 100 shares, slip 1, fee 0.005/share/side: 2 × 0.01 × 100 − 2 × 0.005 × 100 = 2 − 1 = 1.
  assert.equal(v(0.01, { quantity: 100, slippageTicks: 1, feePerUnit: 0.005 }).value, 1);
  // Unknown point value: no currency, fees not applied in ticks (flagged).
  const run = runRule(closeIs(100), bars, ctx, { direction: 1, horizon: 3, minGap: 1, costs: costs({ fill: 'through', slippageTicks: 1, feePerUnit: 2 }), tickValue: null });
  assert.deepEqual([run.costed.hits[0].value, run.costed.hits[0].fees, run.costed.hits[0].ret, run.costed.all.totalValue], [null, null, 2, null]);
  assert.ok(run.costed.flags.some(f => /contract value is unknown/.test(f)));
});

test('no future data: the forming bar and bars after the exit are never read; a pending exit gives no costed hit', () => {
  const bars = barsOf(DOC);
  const base = runRule(closeIs(100), bars, ctx, long3({ quantity: 5 })).costed.hits;
  // More bars later (bar 4 completes, bar 5 forms, both trading through 100): the hit's costed result is identical.
  const more = barsOf([...DOC.slice(0, 4), [[90, 9, -1]], [[80, 9, -1]]]);
  assert.deepEqual(runRule(closeIs(100), more, ctx, long3({ quantity: 5 })).costed.hits, base);
  // Only bars 0–3 given (bar 3 forming, even though it trades through): exit pending, no costed hit, no fill read from bar 3.
  const early = runRule(closeIs(100), barsOf(DOC.slice(0, 4)), ctx, long3({ quantity: 5 }));
  assert.deepEqual([early.exitPending, early.costed.hits.length, early.costed.all.count], [1, 0, 0]);
  // Horizon 2 on the full fixture: j = 2; bar 3's trade-through is after the exit: only bar 2's 2 fill.
  const h2 = runRule(closeIs(100), bars, ctx, { ...long3({ quantity: 5 }), horizon: 2 }).costed.hits[0];
  assert.deepEqual([h2.status, h2.filled, h2.exitFill], ['partial', 2, 101]);
});

test('runs without cost settings are unchanged (no costed part); in/out-of-sample costed results split by hit time', () => {
  const bars = barsOf(DOC);
  const plain = runRule(closeIs(100), bars, ctx, { direction: 1, horizon: 3, minGap: 1 });
  assert.equal('costed' in plain, false);
  const s = runRule(closeIs(100), bars, ctx, { ...long3({}), splitUs: T0 + M });
  assert.deepEqual([s.costed.inSample.count, s.costed.outSample.count], [1, 0]);
});

test('export: format, hypothetical label, cost settings, costed summary and per-hit costed fields (JSON and CSV)', () => {
  const bars = barsOf(DOC), opts = long3({ quantity: 5, slippageTicks: 1, feePerUnit: 2 });
  const run = runRule(closeIs(100), bars, ctx, opts);
  const meta = { symbol: 'ESZ6', market: 'sim|CME:ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2, spec: '1m', ruleName: 'At 100', ruleId: null, revision: null, generatedAt: Date.UTC(2026, 9, 21), barTimes: bars.slice(0, -1).map(b => b.start) };
  const { json, csv } = ruleReport(closeIs(100), run, opts, meta);
  assert.deepEqual([json.format, json.formatVersion, json.hypothetical], [RESULT_FORMAT, 1, true]);
  assert.match(json.label, /^Hypothetical/);
  assert.deepEqual(json.settings.costs, { version: 1, quantity: 5, feePerUnit: 2, feeBasis: 'per side', slippageTicks: 1, slippageBasis: 'per fill', fill: 'touch', delayBars: 0 });
  assert.equal(json.instrument.tickValue, 12.5);
  assert.deepEqual([json.costed.all.hits, json.costed.all.avgTicks, json.costed.all.totalValue, json.costed.all.totalFees, json.costed.units], [1, 1.68, 105, 20, 5]);
  assert.deepEqual(json.costed.counts, { filled: 1, partial: 0, unfilled: 0, unknown: 0, notReached: 0, delayPastExit: 0, sessionEnded: 0 });
  assert.deepEqual(json.hits[0].costed, { status: 'filled', reason: null, quantity: 5, filled: 5, fills: [['2026-10-12T14:32:00.000Z', 2], ['2026-10-12T14:33:00.000Z', 3]],
    entryFill: '25.25', exitFill: '25.75', grossTicks: 2, netTicks: 1.68, fees: 20, value: 105, mfeTicks: 0, maeTicks: 0 });
  assert.equal(json.results.all.totalTicks, 4); // the no-cost part is still there
  assert.equal(csv, 'time_utc,time_exchange,sample,entry,exit,ticks,value_per_contract_USD,mfe_ticks,mae_ticks,costed_status,costed_reason,costed_filled,costed_entry,costed_exit,costed_net_ticks,costed_value_USD,costed_fees_USD,hypothetical\r\n' +
    '2026-10-12T14:30:00.000Z,2026-10-12 09:30:00,all,25.00,26.00,4,50,4,1,filled,,5,25.25,25.75,1.68,105,20,yes\r\n');
  // An unfilled hit exports empty prices and values, never 0.
  const un = runRule(closeIs(100), bars, ctx, long3({ delayBars: 3 }));
  assert.equal(ruleReport(closeIs(100), un, long3({ delayBars: 3 }), meta).csv.split('\r\n')[1], '2026-10-12T14:30:00.000Z,2026-10-12 09:30:00,all,25.00,26.00,4,50,4,1,unfilled,delay-past-exit,0,,,,,,yes');
});

test('frozen run: costs captured with the run; report and journal record carry them', () => {
  const bars = barsOf(DOC), inst = { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 };
  const opts = long3({ quantity: 5, slippageTicks: 1, feePerUnit: 2 });
  const snap = freezeRun({ rule: closeIs(100), resolveRule: () => null, ruleName: 'At 100', ruleId: null, revision: null, market: 'sim|CME:ESZ6', inst, spec: '1m', opts, ctx, bars, now: 1 });
  opts.costs.quantity = 1; // a later edit never reaches the frozen run
  const rep = snapshotReport(snap, 2).json;
  assert.deepEqual([rep.settings.costs.quantity, rep.costed.all.totalValue, rep.hits[0].costed.fills.length], [5, 105, 2]);
  assert.equal(snap.opts.costs.quantity, 5); // the captured settings (what the panel compares for "settings changed")
  const rec = snapshotRecord(snap);
  assert.deepEqual([rec.hypothetical, rec.costs.quantity, rec.costedResults.all.totalValue], [true, 5, 105]);
});

test('comparison: costed columns appended (hypothetical), the earlier columns unchanged', () => {
  const bars = barsOf(DOC);
  const cmp = compareParams(closeIs(100), ['expr', 'b', 'v'], [100, 102], bars, ctx, long3({ quantity: 5, slippageTicks: 1, feePerUnit: 2 }));
  // v = 100: the doc hit (+4 no-cost; costed 1.68/unit, 105). v = 102: bar 1 closes 102, j = 4 is the forming bar: exit pending, no hit.
  assert.equal(comparisonCsv('level', cmp),
    'parameter,value,hits,win_rate_pct,avg_ticks,total_ticks,oos_hits,oos_win_rate_pct,oos_avg_ticks,oos_total_ticks,error,costed_hits,costed_avg_ticks,costed_total_ticks,costed_total_value,oos_costed_hits,oos_costed_avg_ticks,oos_costed_total_ticks,oos_costed_total_value,hypothetical\r\n' +
    'level,100,1,100,4,4,,,,,,1,1.68,1.68,105,,,,,yes\r\nlevel,102,0,,0,0,,,,,,0,0,0,0,,,,,yes\r\n');
});

test('cost settings are validated and saved with the rule (a change makes a new revision)', async () => {
  assert.deepEqual(checkCosts(costs({})), []);
  assert.deepEqual(checkCosts({ version: 1, quantity: 0, fill: 'limit', slippageTicks: 1.5, extra: 1 }).map(e => e.path), ['$.costs.quantity', '$.costs.slippageTicks', '$.costs.fill', '$.costs.extra']);
  assert.deepEqual(normalizeCosts({ version: 1, quantity: 3 }), { ...DEFAULT_COSTS, quantity: 3 });
  assert.throws(() => normalizeCosts({ version: 2 }), /unsupported costs version/);
  assert.equal(validateRule({ ...closeIs(100), costs: { version: 1, delayBars: -1 } }).ok, false);
  assert.equal(validateRule({ ...closeIs(100), costs: costs({ quantity: 2 }) }).ok, true);
  const runtime = await mkdtemp(join(tmpdir(), 'td-costs-'));
  try {
    const store = new PatternStore(runtime); await store.load();
    const a = await store.save({ name: 'At 100', rule: { ...closeIs(100), costs: { version: 1, quantity: 2, fill: 'through' } } });
    assert.deepEqual(a.rule.costs, { ...DEFAULT_COSTS, quantity: 2, fill: 'through' }); // stored with every setting
    assert.equal((await store.save({ id: a.id, name: 'At 100', rule: { ...closeIs(100), costs: a.rule.costs } })).revision, 1); // unchanged: no new revision
    const b = await store.save({ id: a.id, name: 'At 100', rule: { ...closeIs(100), costs: { ...a.rule.costs, feePerUnit: 2.5 } } });
    assert.deepEqual([b.revision, b.rule.costs.feePerUnit, b.history[0].costs.feePerUnit], [2, 2.5, 0]);
    await assert.rejects(store.save({ id: a.id, name: 'At 100', rule: { ...closeIs(100), costs: { version: 1, fill: 'limit' } } }), /Rule not saved: \$\.costs\.fill fill must be touch or through/);
    const plain = await store.save({ name: 'No costs', rule: closeIs(100) });
    assert.equal('costs' in plain.rule, false); // a rule saved without costs stays without them
    const again = new PatternStore(runtime); await again.load();
    assert.deepEqual(again.get(a.id).rule.costs, b.rule.costs); // survives a reload
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('panel (real panel code, fake DOM): cost settings run, both results shown labelled hypothetical, saved with the rule, change flagged', async () => {
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { doc } = installFakeDom();
  const { createBacktestPanel } = await import('../src/desk/panels/backtest-panel.ts');
  const tape = new Tape();
  DOC.forEach((trades, b) => trades.forEach(([tick, size, side, flags], k) => tape.push(T0 + b * M + (k + 1) * 1e6, tick, size, side, flags || 0)));
  const store = { id: 'sim|CME:ESZ6', ready: true, tape, sessionStart: T0, replayAt: null, signals: new Map(), inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, pointValue: 50, currency: 'USD', priceDecimals: 2 }, onChange() { return () => {}; } };
  const sent = [];
  const ctx = { conn: { request(op, body) { sent.push([op, structuredClone(body)]); return op === 'pattern-save' ? Promise.resolve({ rule: { id: 'r1', name: body.name, revision: 1, rule: { ...body.rule, name: body.name } } }) : Promise.resolve({}); } },
    stores: { patterns: [], loadPatterns: () => Promise.resolve(), onPatterns: () => () => {}, watch: () => ({ store, release() {} }), onStatus: () => () => {} },
    lastByGroup: new Map(), joinLink: () => () => {}, setLinked() {}, replayOf: () => null, setMarkers() {} };
  const rule = { ...closeIs(100), name: 'At 100', costs: costs({ quantity: 5, slippageTicks: 1, feePerUnit: 2 }) };
  const panel = createBacktestPanel(ctx, { marketId: store.id, link: 'none', rule, spec: '1m', horizon: 3, minGap: 1, days: 0 }, doc, () => {});
  const q = sel => panel.element.querySelector(sel), tick = () => new Promise(r => setImmediate(r));
  try {
    assert.deepEqual([q('.pb-cost-qty').value, q('.pb-cost-fee').value, q('.pb-cost-slip').value, q('.pb-cost-fill').value, q('.pb-cost-delay').value], ['5', '2', '1', 'touch', '0']);
    q('.pb-run').click(); await tick(); await tick();
    const text = q('.bt-results').textContent;
    assert.match(text, /Hypothetical results — simulated/);
    assert.match(q('.pb-costs-used').textContent, /^Cost settings used: 5 per hit · fee 2 USD per contract\/share per side · slippage 1 tick\(s\) per fill · fill on touch · delay 0 bar\(s\) · tick value 12.5 USD/);
    assert.equal(q('.pb-cost-counts').textContent, '1 filled · 0 partial · 0 not filled · 0 unknown, of 1 hits');
    const parts = panel.element.querySelectorAll('.pb-stats').map(e => e.dataset.part);
    assert.deepEqual(parts, ['All', 'Costed all']); // no split: no in/out tables
    assert.match(panel.element.querySelectorAll('.pb-stats')[0].textContent, /Total4 ticks \(50 USD\)/); // no-cost beside
    assert.match(panel.element.querySelectorAll('.pb-stats')[1].textContent, /hypothetical.*Hits filled1.*Total1.68 ticks\/unit · 105 USD for 5 filled \(fees 20 USD\)/);
    assert.equal(q('.pb-stale').textContent, '');
    // Change the quantity: the shown results are flagged as run with other settings.
    q('.pb-cost-qty').value = '3'; q('.pb-cost-qty').dispatchEvent({ type: 'change' });
    assert.match(q('.pb-stale').textContent, /rule or settings changed since this run/);
    // Save sends the costs with the rule.
    q('.pb-save').click(); await tick();
    const save = sent.find(x => x[0] === 'pattern-save');
    assert.deepEqual(save[1].rule.costs, { version: 1, quantity: 3, feePerUnit: 2, slippageTicks: 1, fill: 'touch', delayBars: 0 });
    // An invalid setting blocks Run with the reason.
    q('.pb-cost-slip').value = '1.5'; q('.pb-cost-slip').dispatchEvent({ type: 'change' });
    assert.equal(q('.pb-cost-error').textContent, 'slippageTicks must be a whole number');
  } finally { panel.dispose(); }
});
