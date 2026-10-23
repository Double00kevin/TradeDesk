// Plan build batch 1 (feat/rules-inputs-final; docs/DEFINITIONS.md#rules-inputs-final): Deep Delta "Order" in rules and alerts
// (B1), register and runtime-module studies as rule inputs (B2), study alerts on register / module / MBO-input studies (B3),
// Dynamic POC as a rule output (B4), registered adapter sources in alerts, journal and replays (B5). Expected values are worked by
// hand in the comments (the DEFINITIONS validation examples) or compared with the chart's own calculation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { evaluateRule, validateRule, studyOf, ruleStudies, unitOf, describeNode } from '../src/core/pattern.mjs';
import { deepDelta } from '../src/core/deepdelta.mjs';
import { OrderMirror } from '../src/core/orderfeed.mjs';
import { computeStudy, studyDef } from '../src/core/studylib.mjs';
import { loadStudyModule, unregisterTool, RUNTIME_STUDIES } from '../src/core/runtime-studies.mjs';
import { developingProfile } from '../src/core/dpoc.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { AlertEngine, normaliseRule } from '../server/desk/alerts.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { Market } from '../server/desk/market.mjs';
import { cleanAnalysis } from '../server/desk/journal-store.mjs';
import { parseSavedReplays, DeskService } from '../server/desk/service.mjs';
import { AlertOrderFeeds, ServerStudyModules } from '../server/desk/rule-sources.mjs';
import { makeConstantAdapter } from './fixtures/adapter-constant.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { sessionLevels } = await import('../src/desk/levels.ts');
const { studyAlertStudy, chartStudyAlert, alertValueIsPrice } = await import('../src/desk/alert-rules.ts');

const M = 60e6, S = 1e6;
const R = expr => ({ version: 1, trigger: 'every', expr });
const temp = () => mkdtemp(join(tmpdir(), 'td-rif-'));

// ---- B1. Deep Delta "Order" in rules ----------------------------------------------------------------------------------------
const T0 = Date.UTC(2026, 9, 12, 15, 0) * 1000; // 10:00 CT
const bar = (i, extra = {}) => ({ start: T0 + i * M, open: 1, high: 2, low: 1, close: 2, volume: 1, buy: 1, sell: 0, trades: 1, fp: new Map([[1, [0, 1, 0]]]), first: -1, last: -1, end: T0 + i * M + 1, ...extra });
/** The DEFINITIONS B1 rows: 10:00:10 bid add 7; 10:00:40 that bid −3 pulled; 10:00:50 ask add 5; 10:01:20 bid add 4; 10:02:05 bid add 9. */
function b1Mirror(through = T0 + 3 * M) {
  const m = new OrderMirror();
  m.reset({ from: T0 - 1, through, base: [], rows: [
    [1, 'A', T0 + 10 * S, 'b1', 0, 100, 7, 7, 0, 0, T0 + 10 * S], [2, 'C', T0 + 40 * S, 'b1', 0, 100, 4, -3, 0, 3, T0 + 10 * S], [3, 'A', T0 + 50 * S, 'a1', 1, 101, 5, 5, 0, 0, T0 + 50 * S],
    [4, 'A', T0 + M + 20 * S, 'b2', 0, 99, 4, 4, 0, 0, T0 + M + 20 * S], [5, 'A', T0 + 2 * M + 5 * S, 'b3', 0, 98, 9, 9, 0, 0, T0 + 2 * M + 5 * S]] });
  return m;
}
const dd = (p, extra = {}) => ({ k: 'dd', p: { mode: 'classic', input: 'order', ...p }, out: 'delta', off: 0, ...extra });
function evaluateProbe(node, bars, ctx) { // the part's values: compare with every number in a tight range (exact integers here)
  return bars.map((_, i) => { for (let v = -50; v <= 50; v++) { const r = evaluateRule(R({ k: 'cmp', op: '==', a: node, b: { k: 'num', v } }), bars, ctx).values[i]; if (r === null) return null; if (r) return v; } return 'out of range'; });
}

test('B1: Order unit in a rule — the DEFINITIONS example, bar ends from the rule (never "so far"), ranges, the refusal gone', () => {
  const bars = [bar(0), bar(1)], ctx = { periodUs: M, orders: b1Mirror() };
  assert.equal(validateRule(R({ k: 'cmp', op: '<', a: dd({}), b: { k: 'num', v: 0 } })).ok, true, 'Order is accepted (was refused as blocked)');
  assert.ok(validateRule(R({ k: 'cmp', op: '<', a: dd({}), b: { k: 'num', v: 0 } })).needs.has('orders'));
  // 10:00 → (7 − 3) − 5 = −1; 10:01 → +4 (the 10:02:05 row is the forming bar's).
  assert.deepEqual(evaluateProbe(dd({}), bars, ctx), [-1, 4]);
  const ranges = [{ enabled: true, min: 5, max: 0 }, { enabled: true, min: 1, max: 5 }];
  assert.deepEqual(evaluateProbe(dd({ mode: 'ranges', ranges }, { range: 1 }), bars, ctx), [-1, 0]);
  assert.deepEqual(evaluateProbe(dd({ mode: 'ranges', ranges }, { range: 2 }), bars, ctx), [0, 4]);
  // Equals the chart's calculation on the same bars where the chart's bar is complete (bars 0 and 1 of a 3-bar chart).
  const chart = deepDelta([bar(0), bar(1), bar(2)], { orders: b1Mirror() }, { mode: 'classic', input: 'order' });
  assert.deepEqual(chart.series[0].slice(0, 2).map(x => x.delta), [-1, 4]);
  // The chart's own "so far" rule on a 2-bar chart would put the 10:02:05 row into 10:01 (4 + 9 = 13): the rule never does.
  assert.equal(deepDelta(bars, { orders: b1Mirror() }, { mode: 'classic', input: 'order' }).series[0][1].delta, 13);
  // Rows not final through a bar's end, or before the feed's coverage: unknown. Without a feed: unknown with the reason.
  assert.deepEqual(evaluateProbe(dd({}), bars, { periodUs: M, orders: b1Mirror(T0 + M + 30 * S) }), [-1, null]);
  const none = evaluateRule(R({ k: 'cmp', op: '<', a: dd({}), b: { k: 'num', v: 0 } }), bars, { periodUs: M });
  assert.deepEqual(none.values, [null, null]); assert.match(none.notes.join(' '), /per-order market-by-order feed/);
  assert.equal(unitOf(dd({})), 'volume'); assert.match(describeNode(dd({})), /resting orders added − pulled/);
  // A tape's attached feed (the browser store) is read too, and the demand renewed.
  let asked = 0; const tape = { orders: b1Mirror(), wantOrders: () => asked++, length: 0 };
  assert.deepEqual(evaluateProbe(dd({}), bars, { periodUs: M, tape }), [-1, 4]); assert.ok(asked > 0);
});

test('B1: an Order alert judges a bar only once the feed is final through its end, then fires on that value', async () => {
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Liquidity pulled', rule: R({ k: 'cmp', op: '<', a: dd({}), b: { k: 'num', v: 0 } }) });
    const mirror = b1Mirror(T0), fired = [];
    const engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e), orderMirror: () => mirror });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6;
    const markets = new Map([[m.id, m]]), trade = t => m.apply(['T', 'CME:ESZ6', 'U', t, 6000, 1, 'B', '', '', '', t, 0, 0, 0]);
    trade(T0 - 50 * S);
    await engine.upsert({ id: 'o1', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1); // armed before 10:00
    trade(T0 + 5 * S); trade(T0 + M + 5 * S); engine.evaluate(markets, 2); // 10:00 complete by data time, rows not final yet
    assert.equal(fired.length, 0, 'not judged before the feed is final through 10:01:00');
    mirror.through = T0 + M + 1 * S; engine.evaluate(markets, 3);
    assert.equal(fired.length, 1); assert.equal(fired[0].time, T0);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('B1: the alert engine\'s own order-feed subscription follows the hub feed and is released when no alert reads it', async () => {
  const runtime = await temp();
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
  try {
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; desk.markets.set(m.id, m);
    let now = 0; const feeds = new AlertOrderFeeds(desk, { now: () => now });
    assert.equal(feeds.mirror(m.id), null, 'no MBO book: no feed (it would read 0, not unknown)');
    m.apply(['D', 'CME:ESZ6', 'I', 'B', 5999.75, 2, 'R1', 1, null, T0, 'I']); m.apply(['DE', 'CME:ESZ6', 0]);
    const mirror = feeds.mirror(m.id);
    assert.ok(mirror && desk.orderSubs.get(m.id).size === 1 && m.orderFeed);
    m.apply(['D', 'CME:ESZ6', 'N', 'B', 5999.5, 4, 'O1', 2, null, T0 + 10 * S, 'U']);
    m.apply(['T', 'CME:ESZ6', 'U', T0 + 12 * S, 6000, 1, 'B', '', '', '', T0 + 12 * S, 0, 0, 0]);
    desk.flushOrders(); // not final yet (reconcile window); live markets also advance by the wall clock
    assert.ok(mirror.rows.some(r => r[3] === 'O1'), 'the add reached the engine\'s mirror');
    now = 200000; feeds.sweep();
    assert.equal(desk.orderSubs.has(m.id), false); assert.equal(m.orderFeed, null);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- B2. Register and runtime-module studies as rule inputs -----------------------------------------------------------------
const MODULE = { register(host) { host.registerStudy({ id: 'range', label: 'Bar range', place: 'pane', input: 'bars', outputs: [['r', 'Range']], units: { r: 'distance' }, params: {}, compute: ({ bars }) => ({ r: bars.map(b => b.high - b.low) }) }); } };
const HL = [[14, 9], [13, 11], [17, 11]].map(([h, l], i) => ({ start: T0 + i * M, open: l, high: h, low: l, close: h, volume: 40, buy: 30, sell: 10, trades: 2, fp: new Map([[l, [10, 0, 0]], [h, [0, 30, 0]]]), first: -1, last: -1, end: T0 + i * M + 1 }));

test('B2: register studies and runtime-module studies are rule inputs, computed as the chart computes them', () => {
  // tddeltapct: buy 30, sell 10, volume 40 → 50 % on every bar; "pct ≥ 25" true.
  const pct = R({ k: 'cmp', op: '>=', a: { k: 'study', s: 'tddeltapct', out: 'pct' }, b: { k: 'num', v: 25 } });
  assert.equal(validateRule(pct).ok, true, JSON.stringify(validateRule(pct).errors));
  assert.deepEqual(evaluateRule(pct, HL, { periodUs: M }).values, [true, true, true]);
  assert.deepEqual(computeStudy('tddeltapct', HL).pct, [50, 50, 50]);
  for (const id of ['tdimportant', 'tdbarpoc', 'tdprofvals', 'tdcvd']) assert.ok(studyOf(id)?.lib, id + ' is a rule study');
  // A text setting (typed levels) is checked by the study's own rule.
  assert.equal(validateRule(R({ k: 'cmp', op: '>', a: { k: 'study', s: 'tdimportant', p: { custom: 'not a level list ###' }, out: 'pdh' }, b: { k: 'num', v: 0 } })).ok, false);
  // Module "bands" study range (high − low): 5, 2, 6 → "range > 4" true, false, true.
  const rng = R({ k: 'cmp', op: '>', a: { k: 'study', s: 'rt.bandsb2.range' }, b: { k: 'num', v: 4 } });
  assert.match(validateRule(rng).errors[0].message, /study module that is not installed/);
  try {
    loadStudyModule('bandsb2', '1.0.0', MODULE);
    assert.ok(Object.keys(ruleStudies()).includes('rt.bandsb2.range'));
    assert.deepEqual(evaluateRule(rng, HL, { periodUs: M }).values, [true, false, true]);
    assert.equal(unitOf({ k: 'study', s: 'rt.bandsb2.range' }), 'distance');
    // A module that fails is unknown for that run, with its reason; the rest of the rule still evaluates.
    RUNTIME_STUDIES['rt.bandsb2.range'].runtime.stopped = 'Bar range stopped: over budget';
    const r = evaluateRule(R({ k: 'or', args: [rng.expr, { k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 0 } }] }), HL, { periodUs: M });
    assert.deepEqual(r.values, [true, true, true]); assert.match(r.notes.join(' '), /over budget/);
  } finally { unregisterTool('bandsb2'); }
  assert.equal(validateRule(rng).ok, false, 'removed module: unknown study again');
});

// ---- B4. Dynamic POC as a rule output ---------------------------------------------------------------------------------------
const S0 = Date.UTC(2026, 9, 5, 22) * 1000; // 17:00 CT, TD 10-06
const tapeOf = trades => { const t = new Tape(4); trades.forEach(([u, tick, size], i) => t.push(u, tick, size, i % 2 ? 1 : -1, 0)); return t; };
const eth = u => segmentStart('CME', Math.floor(u / 1000), 'eth');

test('B4: Dynamic POC rule output — the DEFINITIONS example and the chart study\'s values (sessionLevels developing)', () => {
  // 17:10 100×5, 17:20 101×2, 17:30 100×3, 18:00 102×10; next session 17:05 105×4, 17:06 106×4, (next day) 09:00 104×1.
  const trades = [[S0 + 10 * M, 100, 5], [S0 + 20 * M, 101, 2], [S0 + 30 * M, 100, 3], [S0 + 60 * M, 102, 10], [S0 + 1445 * M, 105, 4], [S0 + 1446 * M, 106, 4], [S0 + 2400 * M, 104, 1]];
  const tape = tapeOf(trades), b = new BarBuilder({ kind: 'time', seconds: 60 }, S0); b.update(tape); const bars = b.bars;
  const d = developingProfile(bars, { segmentOf: eth, tape, valueArea: 0.7 });
  assert.deepEqual(d.poc, [100, 100, 100, 102, 105, 105, 105]);
  assert.deepEqual([d.vah[3], d.val[3]], [102, 100]);
  const chart = sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, valueArea: 0.7 }).developing;
  assert.deepEqual([d.poc, d.vah, d.val], [chart.poc, chart.vah, chart.val]);
  // A 4-hour bar crossing the session edge is split trade by trade (16:00 → 20:00 CT holds 16:30 and 17:30 trades).
  const t2 = tapeOf([[S0 - 30 * M, 90, 9], [S0 + 30 * M, 95, 1]]), b2 = new BarBuilder({ kind: 'time', seconds: 14400 }, S0 - 3600e6); b2.update(t2);
  assert.deepEqual(developingProfile(b2.bars, { segmentOf: eth, tape: t2 }).poc, sessionLevels(b2.bars, { segmentOf: eth, keyUs: 1000, tape: t2 }).developing.poc);
  // As a rule part: close crosses above the developing POC; unit price; settings checked.
  const rule = R({ k: 'cmp', op: '==', a: { k: 'study', s: 'dpoc', out: 'poc' }, b: { k: 'num', v: 102 } });
  assert.deepEqual(evaluateRule(rule, bars, { periodUs: M, sessionOf: eth, tape }).values.slice(0, 4), [false, false, false, true]);
  assert.equal(unitOf({ k: 'study', s: 'dpoc', out: 'vah' }), 'level');
  assert.match(validateRule(R({ k: 'cmp', op: '>', a: { k: 'study', s: 'dpoc', p: { va: 99 } }, b: { k: 'num', v: 0 } })).errors[0].message, /va must be a number 50–95/);
});

// ---- B3. Study alerts on register / module / MBO-input studies and Dynamic POC ----------------------------------------------
test('B3: the chart\'s alert dialog accepts register, module, MBO-input and Dynamic POC studies; the server takes them', () => {
  const st = (type, settings = {}) => ({ id: 'x', type, enabled: true, settings });
  const sma = studyAlertStudy(st('lib:ma', { length: 2, src: 'mbo:stop' }));
  assert.ok(!('error' in sma), JSON.stringify(sma)); assert.deepEqual(sma.input, { mbo: { f: 'stop', p: {} } });
  assert.deepEqual(studyAlertStudy(st('lib:ma', { length: 2, src: 'mbo:count:iceberg' })).input, { mbo: { f: 'count', p: { kind: 'iceberg' } } });
  assert.equal(alertValueIsPrice(sma, 'ma'), false, 'an average of contracts is not a price');
  assert.equal(chartStudyAlert(st('lib:tdratio')).study, 'tdratio');
  assert.equal(chartStudyAlert(st('dpoc', { vaPercent: 80 })).study, 'dpoc');
  assert.deepEqual(chartStudyAlert(st('dpoc', { vaPercent: 80 })).p, { va: 80 });
  assert.match(chartStudyAlert(st('dpoc'), [], null, 1, 'rth').error, /trading session/);
  const base = { market: 'sim|CME:ESZ6', kind: 'study', params: { subject: 'value', condition: 'crossAbove', value: 10, seconds: 60 } };
  const ok = params => normaliseRule({ ...base, params: { ...base.params, ...params } });
  assert.deepEqual(ok({ study: 'ma', p: { length: 2 }, out: 'ma', input: { mbo: { f: 'stop', p: {} } } }).params.input, { mbo: { f: 'stop', p: {} } });
  assert.throws(() => ok({ study: 'ma', p: { length: 2 }, out: 'ma', input: { mbo: { f: 'nope' } } }), /MBO-derived input must be/);
  assert.equal(ok({ study: 'tddeltapct', out: 'pct' }).params.study, 'tddeltapct');
  assert.equal(normaliseRule({ ...base, params: { study: 'dpoc', out: 'poc', subject: 'price', condition: 'crossAbove', seconds: 60 } }).params.study, 'dpoc');
  try { loadStudyModule('bandsb3', '1.0.0', MODULE); assert.equal(ok({ study: 'rt.bandsb3.range', out: 'r' }).params.study, 'rt.bandsb3.range'); }
  finally { unregisterTool('bandsb3'); }
});

test('B3: an alert on SMA 2 of "MBO-derived: stop-run contracts" fires on the bar where it crosses above 10', async () => {
  const runtime = await temp();
  try {
    const fired = [], engine = new AlertEngine(runtime, { onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = T0 - 3600e6;
    const markets = new Map([[m.id, m]]), trade = t => m.apply(['T', 'CME:ESZ6', 'U', t, 6000, 1, 'B', '', '', '', t, 0, 0, 0]);
    trade(T0 - 30 * S);
    await engine.upsert({ id: 's1', market: m.id, kind: 'study', params: { study: 'ma', p: { length: 2 }, out: 'ma', input: { mbo: { f: 'stop', p: {} } }, subject: 'value', condition: 'crossAbove', value: 10, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1);
    // Stop runs booked 0, 10, 20 (buy) in the bars 10:00, 10:01, 10:02 → SMA null, 5, 15: crosses above 10 on 10:02.
    const runs = [[T0 + M + 20 * S, 10], [T0 + 2 * M + 20 * S, 20]];
    m.signals.list.push(...runs.map(([t, size], i) => ({ id: 'sr' + i, kind: 'sweep', side: 1, time: t, at: t, size, tick: 24000, u: 0, detail: { stopRun: true } })));
    for (let k = 0; k <= 3; k++) trade(T0 + k * M + 5 * S);
    engine.evaluate(markets, 2);
    assert.deepEqual(fired.map(e => e.time), [T0 + 2 * M]);
    assert.match(fired[0].message, /MBO-derived stop-run/i);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- B2 server: study modules loaded in the hub ------------------------------------------------------------------------------
test('B2: the hub loads trusted study modules from runtime/tools (untrusted ones never run) and follows removal', async () => {
  const root = await temp();
  try {
    const tool = async (id, trust) => {
      await mkdir(join(root, id), { recursive: true });
      await writeFile(join(root, id, 'manifest.json'), JSON.stringify({ id, title: id, version: '1.0.0', apiVersion: 2, kind: 'study', entry: 'bundle.js', delivery: 'latest', settings: [] }));
      await writeFile(join(root, id, 'bundle.js'), "export function register(host) { host.registerStudy({ id: 'span', label: 'Span', place: 'pane', input: 'bars', outputs: [['s', 'Span']], units: { s: 'distance' }, params: {}, compute: ({ bars }) => ({ s: bars.map(b => b.high - b.low) }) }); }\n");
      if (trust) await writeFile(join(root, id, 'install.json'), JSON.stringify({ trust, versionKey: '1.0.0-x' }));
    };
    await tool('srvmod', null); await tool('srvbad', 'untrusted');
    // The tool folder sits outside a "type": "module" package: the importer reads the bundle as an ES module from its text.
    const importer = async url => import('data:text/javascript,' + encodeURIComponent(await (await import('node:fs/promises')).readFile(new URL(url.split('?')[0]), 'utf8')));
    let changes = 0; const mods = new ServerStudyModules(root, { importer, onChange: () => changes++ });
    const report = await mods.refresh(true);
    assert.equal(report.find(r => r.tool === 'srvmod').state, 'registered');
    assert.equal(report.find(r => r.tool === 'srvbad').state, 'refused');
    assert.ok(studyDef('rt.srvmod.span')); assert.equal(studyDef('rt.srvbad.span'), undefined);
    assert.deepEqual(evaluateRule(R({ k: 'cmp', op: '>', a: { k: 'study', s: 'rt.srvmod.span' }, b: { k: 'num', v: 4 } }), HL, { periodUs: M }).values, [true, false, true]);
    await rm(join(root, 'srvmod'), { recursive: true }); await mods.refresh();
    assert.equal(studyDef('rt.srvmod.span'), undefined); assert.equal(changes, 2);
  } finally { unregisterTool('srvmod'); await rm(root, { recursive: true, force: true }); }
});

// ---- B5. Registered adapter sources -----------------------------------------------------------------------------------------
test('B5: alerts, journal analysis records and saved replays accept registered adapter sources; unknown ones are refused or kept', async () => {
  const price = market => ({ market, kind: 'price', params: { price: 100, direction: 'cross' } });
  assert.throws(() => normaliseRule(price('xconst|XTST:WIDGET')), /xconst is not a registered source/);
  assert.equal(normaliseRule(price('xconst|XTST:WIDGET'), { isSource: id => id === 'xconst' }).market, 'xconst|XTST:WIDGET');
  assert.equal(normaliseRule(price('sim|CME:ESZ6')).market, 'sim|CME:ESZ6');
  const rec = market => ({ market, hits: [], rule: { name: 'r' }, direction: 1, horizon: 3, tickSize: 0.25, results: {} });
  assert.throws(() => cleanAnalysis(rec('xconst|XTST:WIDGET')), /unknown market/);
  assert.equal(cleanAnalysis(rec('xconst|XTST:WIDGET'), Date.now(), { isSource: id => id === 'xconst' }).market, 'xconst|XTST:WIDGET');
  const entry = { group: 'replay-4', source: 'xconst', keys: ['XTST:WIDGET'], fromUs: T0, toUs: T0 + 3600e6, clockUs: T0, speed: 1, lines: 0, lastUs: T0, nextGridUs: T0 };
  assert.equal(parseSavedReplays(JSON.stringify({ version: 2, sessions: [entry] }))[0].source, 'xconst');
  assert.throws(() => parseSavedReplays(JSON.stringify({ version: 2, sessions: [{ ...entry, source: 'replay-3' }] })), /source/);

  const runtime = await temp();
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 50, historyHours: 0.05 }, adapters: [makeConstantAdapter()] });
  try {
    await desk.start();
    const saved = await desk.alerts.upsert(price('xconst|XTST:WIDGET'));
    assert.equal(saved.market, 'xconst|XTST:WIDGET');
    await assert.rejects(desk.alerts.upsert(price('nosuch|XTST:WIDGET')), /nosuch is not a registered source/);
    await assert.rejects(desk.openReplay({ source: 'nosuch', keys: ['XTST:WIDGET'], fromUs: T0, toUs: T0 + M }), /source nosuch is not registered on this desk/);
  } finally { await desk.stop(); }
  // A desk without the adapter: the saved alert stays saved; the saved replay is listed; Reopen says the source is missing.
  await writeFile(join(runtime, 'desk', 'replays.json'), JSON.stringify({ version: 2, sessions: [entry] }));
  const bare = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 50, historyHours: 0.05 } });
  try {
    await bare.start();
    assert.deepEqual(bare.alerts.rules.map(r => r.market), ['xconst|XTST:WIDGET']);
    assert.deepEqual((await bare.savedReplays()).map(x => x.source), ['xconst']);
    await assert.rejects(bare.reopenSaved('replay-4'), /source xconst is not registered on this desk/);
  } finally { await bare.stop(); await rm(runtime, { recursive: true, force: true }); }
});

// ---- acceptance harness: PL-PATTERN-INPUTS' own expected values (scripts/acceptance, never desk code) -----------------------
test('harness dpocExpect: developing POC per session from the prints, ties to the lower price, hits and exit-pending by hand', async () => {
  const { dpocExpect } = await import('../scripts/acceptance/checks/platform.mjs');
  const B = Date.UTC(2026, 9, 12, 15, 0) * 1000, F = 300e6, row = (k, s, price, size) => ({ t: B + k * F + s * 1e6, price, size, side: 1 });
  // Bars (5 min): 0: 100×5 then 101×5 (tie → POC 100; close 101 > 100 hit) · 1: 101×1 (POC 101; close 101 not >) · 2: 102×1 (POC 101; hit)
  // · 3: 99×20 (POC 99; close 99 not >) · 4: 100×1 (POC 99; hit) · 5: forming. Horizon 1: hits at 0 (101→101: 0), 2 (102→99: −3); 4 pending.
  const rows = [row(0, 1, 100, 5), row(0, 2, 101, 5), row(1, 1, 101, 1), row(2, 1, 102, 1), row(3, 1, 99, 20), row(4, 1, 100, 1), row(5, 1, 100, 1)];
  const r = dpocExpect(rows, 1, { horizon: 1, sessionOf: () => 0 });
  assert.deepEqual(r.poc, [100, 101, 101, 99, 99]);
  assert.deepEqual(r.hits.map(h => h.ticks), [0, -3]); assert.equal(r.exitPending, 1); assert.equal(r.completeBars, 5);
});

test('B5: a recording of an adapter source is replayed, saved and reopened after a desk restart (adapter-source replays restored)', async () => {
  const { temp: rtemp, recordLines, shutdown, H13 } = await import('./helpers/replay-fixtures.mjs');
  const root = await rtemp(), K = 'XTST:WIDGET', t0 = H13 + 600e6;
  const ref = ['REF', 1, 0, ['XTST', 'WIDGET', 'Scripted widget', 'WIDGET', 'Future', '', '', 'USD', 10, '', '', null, 'true', 'XTST', 'WIDGET', 1, 1, '', '', null, null, null]];
  const lines = [[t0 - 1e6, ref], [t0 - 1e6, ['INC', 1, K, 0, [[null, 'None', null, 'None', 0.5, 1]]]],
    ...[0, 10, 20, 30].map((s, i) => [t0 + s * 1e6, ['T', K, 'U', t0 + s * 1e6, 100 + 0.5 * i, 1, '', '', '', '', t0 + s * 1e6, 0, 0, 0]])];
  await recordLines(join(root, 'live-store'), lines, 'xconst');
  const deskOf = adapters => new DeskService({ runtime: root, bridgeExe: 'none', bridgeConfig: 'none', adapters });
  const a = deskOf([makeConstantAdapter()]);
  let group;
  try {
    const o = await a.openReplay({ source: 'xconst', keys: [K], fromUs: H13, toUs: H13 + 3600e6 }); group = o.group;
    await a.controlReplay({ id: o.ids[0], action: 'seek', value: t0 + 25e6 });
    assert.equal(a.markets.get(o.ids[0]).tape.length, 3, 'prints at :00, :10, :20 applied');
    await a.saveReplays();
    assert.deepEqual((await a.savedReplays()).map(x => [x.group, x.source]), [[group, 'xconst']]);
  } finally { await shutdown(a); }
  const b = deskOf([makeConstantAdapter()]);
  try {
    const r = await b.reopenSaved(group);
    assert.equal(b.markets.get(r.ids[0]).tape.length, 3, 'reopened at the saved position');
    assert.ok(r.replaced.includes(group));
  } finally { await shutdown(b); await rm(root, { recursive: true, force: true }); }
});
