// Trade corrections and cancels (Group 1, G1-S6): the desk's own source-independent contract
// (TX cancel, TR correction, naming a trade by the source's trade id). Original observations are
// kept; totals/bars/studies use corrections from the moment they are applied — in replay when
// their receive time is reached; unknown inputs stay unknown; full replay, stepping, seeking and
// restarting reach identical state. The Rithmic bridge sends no corrections and the simulator's
// are synthetic: nothing here is evidence of provider behaviour. Values are worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import './helpers/ts.mjs';
import { Market } from '../server/desk/market.mjs';
import { FLAG } from '../src/core/tape.mjs';
import { TimeBarBuilder } from '../src/core/timebars.mjs';
import { evaluateRule, PATTERN_VERSION } from '../src/core/pattern.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { CORRECTION_SUPPORT } from '../server/desk/service.mjs';
import { H13, A, B, temp, recordLines, recordSimulated, deskFor, shutdown, digests, sameState, nextMessage, client } from './helpers/replay-fixtures.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { MarketStore } = await import('../src/desk/store.ts');
const { runRule } = await import('../src/desk/backtest.ts');

const MIN = 60e6, S = 1e6;
const at = (h, m, s = 0) => H13 + (h - 13) * 3600e6 + m * MIN + s * S; // 2026-10-06 UTC, µs
/** A trade line with a source trade id (field 14). */
const T = (time, price, size, side, id) => ['T', A, 'U', time, price, size, side, '', '', '', time, 0, 0, 0, id];
const TX = (time, id, reason = 'bust') => ['TX', A, 'U', time, id, reason, time];
const TR = (time, id, price, size, side, reason = 'correction') => ['TR', A, 'U', time, id, price, size, side, reason, time];
const totals = m => { const s = m.summary(); return [s.volume, s.buy, s.sell, s.trades, s.high, s.low]; };
const row = (m, i) => [m.tape.time[i], m.tape.tick[i], m.tape.size[i], m.tape.side[i], m.tape.flags[i]];

test('market: cancel, correct, duplicate, unmatched-then-arrives, incomplete, no id, reinstate, late print — originals kept', () => {
  const m = new Market(A); m.sessionStart = at(13, 0);
  // a 2 B @6000.00 (24000 ticks), b 3 S @6000.25 (24001), c 1 B @6000.50 (24002).
  m.apply(T(at(13, 10), 6000, 2, 'B', 'a')); m.apply(T(at(13, 10, 10), 6000.25, 3, 'S', 'b')); m.apply(T(at(13, 10, 20), 6000.5, 1, 'B', 'c'));
  assert.deepEqual(totals(m), [6, 3, 3, 3, 24002, 24000]);
  assert.equal(m.summary().vwap, (24000 * 2 + 24001 * 3 + 24002) / 6);
  // Cancel b: volume 6 − 3 = 3 (buy 3, sell 0), 2 trades; the row stays, size 0, flagged; its original kept.
  m.apply(TX(at(13, 11), 'b'));
  assert.deepEqual(totals(m), [3, 3, 0, 2, 24002, 24000]);
  assert.deepEqual(row(m, 1), [at(13, 10, 10), 24001, 0, -1, FLAG.CANCELLED]);
  assert.deepEqual(m.tape.originals.get(1), [at(13, 10, 10), 24001, 3, -1, 0]);
  assert.equal(m.summary().vwap, (24000 * 2 + 24002) / 3);
  m.apply(TX(at(13, 11, 5), 'b')); // the same cancel again: nothing changes
  assert.deepEqual(totals(m), [3, 3, 0, 2, 24002, 24000]);
  // Correct a to 4 S @6000.75 (24003): volume 4 + 1 = 5, buy 1, sell 4; high 24003, low 24002.
  m.apply(TR(at(13, 11, 10), 'a', 6000.75, 4, 'S'));
  assert.deepEqual(totals(m), [5, 1, 4, 2, 24003, 24002]);
  assert.deepEqual([row(m, 0), m.tape.originals.get(0)], [[at(13, 10), 24003, 4, -1, FLAG.CORRECTED], [at(13, 10), 24000, 2, 1, 0]]);
  // A correction without a size cannot be applied: c keeps its values, marked UNCERTAIN.
  m.apply(TR(at(13, 11, 15), 'c', 6000.5, null, 'B'));
  assert.deepEqual([row(m, 2)[2], row(m, 2)[4], totals(m)[0]], [1, FLAG.UNCERTAIN, 5]);
  // A cancel for a trade not seen yet waits; when trade z arrives it is cancelled at once.
  m.apply(TX(at(13, 11, 20), 'z'));
  assert.equal(m.pendingCorrections.size, 1);
  m.apply(T(at(13, 11, 30), 6000.25, 7, 'B', 'z'));
  assert.deepEqual([m.pendingCorrections.size, row(m, 3)[2], row(m, 3)[4], totals(m)[0]], [0, 0, FLAG.CANCELLED, 5]);
  // No trade id: logged, nothing changed.
  m.apply(TR(at(13, 11, 35), '', 6000, 1, 'B'));
  // A correction after a cancel reinstates the trade with the corrected values: b = 2 B @6000.25.
  // Volume 5 + 2 = 7, buy 1 + 2 = 3, sell 4; low 24001; 3 trades. Its original is still the first observation.
  m.apply(TR(at(13, 11, 40), 'b', 6000.25, 2, 'B'));
  assert.deepEqual(totals(m), [7, 3, 4, 3, 24003, 24001]);
  assert.deepEqual([row(m, 1)[4], m.tape.originals.get(1)], [FLAG.CORRECTED, [at(13, 10, 10), 24001, 3, -1, 0]]);
  // A late print (source time 13:11:20 < the previous print 13:11:30) is placed at 13:11:30 and keeps its own time.
  m.apply(T(at(13, 11, 20), 6000.5, 2, 'S', 'l'));
  assert.deepEqual([row(m, 4), m.tape.lateSource.get(4)], [[at(13, 11, 30), 24002, 2, -1, FLAG.LATE], at(13, 11, 20)]);
  const c = m.correctionSummary();
  assert.deepEqual([c.total, c.byStatus, c.pending], [7, { applied: 3, duplicate: 1, incomplete: 1, 'applied-late': 1, 'no-trade-id': 1 }, 0]);
  assert.deepEqual(c.log.map(e => [e.kind, e.tradeId, e.index, e.status]), [
    ['cancel', 'b', 1, 'applied'], ['cancel', 'b', 1, 'duplicate'], ['correct', 'a', 0, 'applied'], ['correct', 'c', 2, 'incomplete'],
    ['cancel', 'z', 3, 'applied-late'], ['correct', '', -1, 'no-trade-id'], ['correct', 'b', 1, 'applied']]);
  // History inserted before these rows moves the trade ids, logged indices and side tables with their rows.
  m.openHistoryWindow(0); m.apply(['T', A, 'H', at(13, 5), 5999.75, 1, 'B', '', '', '', at(13, 5), 0, 0, 0]); m.mergeHistory();
  assert.deepEqual([m.tradeIds.get('b'), m.corrections[0].index, [...m.tape.originals.keys()].sort(), [...m.tape.lateSource.keys()]], [2, 2, [1, 2, 3, 4], [5]]);
  m.apply(TX(at(13, 12), 'l')); assert.equal(m.tape.flags[5] & FLAG.CANCELLED, FLAG.CANCELLED);
});

test('bars: cancelled trades count for nothing, corrected/uncertain/late noted — browser and server builders agree', () => {
  const m = new Market(A); m.sessionStart = at(13, 0);
  m.apply(T(at(13, 10), 6000, 2, 'B', 'a')); m.apply(T(at(13, 10, 10), 6000.25, 3, 'S', 'b')); m.apply(T(at(13, 10, 20), 6000.5, 1, 'B', 'c'));
  m.apply(TX(at(13, 10, 30), 'b')); m.apply(TR(at(13, 10, 40), 'a', 6000.75, 4, 'S')); m.apply(TR(at(13, 10, 45), 'c', null, 1, 'B'));
  m.apply(T(at(13, 11, 5), 6001, 5, 'B', 'z')); m.apply(TX(at(13, 11, 6), 'z')); // the only trade so far in 13:11, cancelled
  m.apply(T(at(13, 11, 30), 6000.5, 2, 'S', 'y')); m.apply(T(at(13, 11, 10), 6000.25, 1, 'B', 'w')); // w is late (placed 13:11:30)
  // 13:10 bar: a (corrected 4 S @24003) and c (1 B @24002, uncertain); b cancelled → O 24003 H 24003 L 24002 C 24002,
  // volume 5, buy 1, sell 4, 2 trades, corrected 2 (a and the cancelled b), uncertain.
  // 13:11 bar: z cancelled (noted), y 2 S @24002, w 1 B @24001 late → O 24002 H 24002 L 24001 C 24001, volume 3, 2 trades, corrected 1, late 1.
  const pick = b => [b.start, b.open, b.high, b.low, b.close, b.volume, b.buy, b.sell, b.trades, b.corrected, b.uncertain, b.late];
  const expected = [[at(13, 10), 24003, 24003, 24002, 24002, 5, 1, 4, 2, 2, true, 0], [at(13, 11), 24002, 24002, 24001, 24001, 3, 1, 2, 2, 1, false, 1]];
  const browser = new BarBuilder({ kind: 'time', seconds: 60 }, at(13, 0)); browser.update(m.tape);
  const server = new TimeBarBuilder(60, at(13, 0)); server.update(m.tape, 'r');
  assert.deepEqual(browser.bars.map(pick), expected);
  assert.deepEqual(server.bars.map(pick), expected);
  assert.deepEqual([...browser.bars[0].fp], [[24003, [4, 0, 0]], [24002, [0, 1, 0]]]);
  // Tick bars (2 trades each) skip the cancelled trades: [a, c] (rows 0–2), [y, w] (rows 4–5; row 3 is the cancelled z).
  const ticks = new BarBuilder({ kind: 'tick', count: 2 }, 0); ticks.update(m.tape);
  assert.deepEqual(ticks.bars.map(b => [b.trades, b.volume, b.first, b.last]), [[2, 5, 0, 2], [2, 3, 4, 5]]);
  // Patterns: the uncertain 13:10 bar makes the rule unknown for the rest of its session; a run flags corrected/uncertain/late bars.
  const rule = { version: PATTERN_VERSION, name: 'p', trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'field', f: 'close' }, b: { k: 'num', v: 0 } } };
  assert.deepEqual(evaluateRule(rule, browser.bars, { sessionOf: () => 1 }).values, [null, null]);
  assert.deepEqual(evaluateRule(rule, browser.bars, { sessionOf: s => s < at(13, 11) ? 1 : 2 }).values, [null, true]);
  const run = runRule(rule, [...browser.bars, { ...browser.bars[1], start: at(13, 12) }], { sessionOf: () => 1, periodUs: MIN }, { direction: 1, horizon: 1, minGap: 1 });
  assert.ok(run.flags.some(f => /^2 bar\(s\) contain trades cancelled or corrected/.test(f)) && run.flags.some(f => /^1 bar\(s\) contain a trade whose correction could not be applied/.test(f)) && run.flags.some(f => /^1 bar\(s\) contain late prints/.test(f)), run.flags.join(' | '));
});

test('browser store: the profile and last price leave cancelled trades out; originals and late times arrive with the snapshot', () => {
  const m = new Market(A); m.sessionStart = at(13, 0); m.correctionSupport = CORRECTION_SUPPORT.sim;
  m.apply(T(at(13, 10), 6000, 2, 'B', 'a')); m.apply(T(at(13, 10, 10), 6000.25, 3, 'S', 'b')); m.apply(TX(at(13, 10, 20), 'b'));
  const s = new MarketStore('sim|' + A); s.snapshot({ source: 'sim', ...JSON.parse(JSON.stringify(m.snapshot())) });
  assert.equal(s.last, 24000); // b (24001) was cancelled
  assert.deepEqual([...s.profile], [[24000, [0, 2, 0]]]);
  assert.deepEqual([s.session.volume, s.session.trades], [2, 1]);
  assert.deepEqual([s.tape.originals.get(1), s.corrections.byStatus, s.corrections.support], [[at(13, 10, 10), 24001, 3, -1, 0], { applied: 1 }, CORRECTION_SUPPORT.sim]);
  assert.match(CORRECTION_SUPPORT.rithmic, /^not supplied/);
});

test('simulator corrections (synthetic): trade ids, cancels and corrections 2–90 s later; off by default', () => {
  let now = at(13, 0);
  const lines = [], sim = new Simulator({ seed: 3, rate: 5, historyHours: 0, clock: () => now, corrections: 0.05 });
  sim.onLine(l => lines.push(l)); sim.send({ op: 'sub', id: 1, ex: 'CME', sym: 'ESZ6' });
  for (let t = now + 1e6; t <= at(13, 30); t += 1e6) { now = t; sim.pump(t); }
  const trades = lines.filter(l => l[0] === 'T' && l[2] === 'U'), fixes = lines.filter(l => l[0] === 'TX' || l[0] === 'TR'), ids = new Map(trades.map(l => [l[14], l]));
  assert.ok(trades.length > 500 && trades.every(l => /^S\d+$/.test(l[14])), 'every live trade has an id');
  assert.ok(fixes.length > 10 && fixes.some(l => l[0] === 'TX') && fixes.some(l => l[0] === 'TR'), fixes.length + ' corrections');
  for (const f of fixes) { const t = ids.get(f[4]); assert.ok(t); const d = f[3] - t[3]; assert.ok(d >= 2e6 && d <= 90e6, 'delay ' + d); }
  const plain = []; const off = new Simulator({ seed: 3, rate: 5, historyHours: 0, clock: () => now }); off.onLine(l => plain.push(l)); off.send({ op: 'sub', id: 1, ex: 'CME', sym: 'ESZ6' });
  for (let t = now + 1e6; t <= now + 60e6; t += 1e6) off.pump(t);
  assert.ok(plain.filter(l => l[0] === 'T').every(l => l.length === 14) && !plain.some(l => l[0] === 'TX' || l[0] === 'TR'));
});

/**
 * A recording with corrections arriving after their trades (receive time = the line's time):
 *   13:10:00 a 2 B @6000 · 13:10:30 b 3 S @6000.25 · 13:11:00 c 1 B @6000.50
 *   13:12:00 cancel b · 13:13:00 correct a → 4 S @6000.75 · 13:14:00 cancel q (never recorded: waits)
 *   13:15:00 d 1 B @6001 and a GAP · hour 14 not recorded · 15:05:00 correct c → 1 B @6001.25 · 15:06:00 e 1 S @6001
 */
const recording = () => [
  [at(13, 10), T(at(13, 10), 6000, 2, 'B', 'a')], [at(13, 10, 30), T(at(13, 10, 30), 6000.25, 3, 'S', 'b')], [at(13, 11), T(at(13, 11), 6000.5, 1, 'B', 'c')],
  [at(13, 12), TX(at(13, 12), 'b')], [at(13, 13), TR(at(13, 13), 'a', 6000.75, 4, 'S')], [at(13, 14), TX(at(13, 14), 'q')],
  [at(13, 15), T(at(13, 15), 6001, 1, 'B', 'd')], [at(13, 15), ['GAP', A, 'bridge-reconnect']],
  [at(15, 5), TR(at(15, 5), 'c', 6001.25, 1, 'B')], [at(15, 6), T(at(15, 6), 6001, 1, 'S', 'e')],
];

test('replay availability: a correction takes effect at its receive time — never earlier, also after seeking back', async () => {
  const runtime = await temp();
  try {
    await recordLines(`${runtime}/live-store`, recording());
    const d = deskFor(runtime), o = await d.openReplay({ source: 'sim', keys: [A], fromUs: at(13, 0), toUs: at(16, 0) }), r = d.replayFor(o.id), m = () => d.markets.get(o.ids[0]);
    const view = async t => { await d.controlReplay({ id: o.id, action: 'seek', value: t }); const x = m(); return [...totals(x).slice(0, 4), x.corrections.length, x.pendingCorrections.size]; };
    assert.equal(m().correctionSupport, 'replay of sim: ' + CORRECTION_SUPPORT.sim);
    // 13:11:30: no correction yet — volume 6, buy 3, sell 3, 3 trades.
    assert.deepEqual(await view(at(13, 11, 30)), [6, 3, 3, 3, 0, 0]);
    // 13:12:30: b cancelled — 3, 3, 0, 2 trades. 13:13:30: a → 4 S — 5, 1, 4. 13:14:30: q waits (pending 1).
    assert.deepEqual(await view(at(13, 12, 30)), [3, 3, 0, 2, 1, 0]);
    assert.deepEqual(await view(at(13, 14, 30)), [5, 1, 4, 2, 3, 1]);
    // 15:05:30 (after the missing hour): c → 6001.25 (24005); d 1 B added before → 6 = 4 + 1 + 1; buy 2, sell 4; high 24005.
    assert.deepEqual(await view(at(15, 5, 30)), [6, 2, 4, 3, 4, 1]);
    assert.equal(m().summary().high, 24005);
    // Seeking back before the corrections rebuilds without them (the originals are what was known then).
    assert.deepEqual(await view(at(13, 11, 30)), [6, 3, 3, 3, 0, 0]);
    assert.deepEqual(row(m(), 1), [at(13, 10, 30), 24001, 3, -1, 0]);
    // A watching window gets a fresh snapshot when a correction changes rows it already holds.
    const sent = []; const c = d.attach({ bufferedAmount: 0, send: text => sent.push(JSON.parse(text)), close() {}, onmessage: null, onclose: null });
    await new Promise(res => { c.ws.onmessage(JSON.stringify({ op: 'watch', rid: 1, id: o.ids[0] })); setTimeout(res, 50); });
    d.flush(); sent.length = 0;
    // Play (no step or seek, which re-snapshot anyway) past 13:12:00, the cancel: ×200 for 0.4 s ≈ 80 s of replay time.
    await d.controlReplay({ id: o.id, action: 'speed', value: 200 }); await d.controlReplay({ id: o.id, action: 'play' });
    for (let k = 0; k < 8; k++) { await new Promise(res => setTimeout(res, 50)); d.flush(); }
    await d.controlReplay({ id: o.id, action: 'pause' }); d.flush();
    assert.ok(r.session.clockUs > at(13, 12), 'played past the cancel');
    // (How far play gets depends on timer resolution — Windows advanced past 13:13 too — so any snapshot holding the cancel qualifies.)
    const snaps = sent.filter(x => x.t === 'snapshot');
    assert.ok(snaps.some(x => x.corrections.total >= 1 && x.corrections.log[0].status === 'applied' && x.tape.flags[1] === FLAG.CANCELLED && new Map(x.tapeNotes.originals).get(1)[2] === 3),
      JSON.stringify(snaps.map(x => [x.corrections.total, x.tape.flags])));
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('replay equality with corrections: open + steps, direct seek, backward seek, and restart from a saved position', async () => {
  const runtime = await temp();
  try {
    await recordLines(`${runtime}/live-store`, recording());
    const range = { source: 'sim', keys: [A], fromUs: at(13, 0), toUs: at(16, 0) }, X = at(15, 5, 30);
    const d1 = deskFor(runtime), o1 = await d1.openReplay(range), r1 = d1.replayFor(o1.id);
    while (r1.session.clockUs < X) { const left = (X - r1.session.clockUs) / 1e6; await d1.controlReplay({ id: o1.id, action: 'step', value: left > 400 ? { events: 1 } : { seconds: Math.min(37, left) } }); }
    assert.equal(r1.session.clockUs, X);
    const d2 = deskFor(runtime), o2 = await d2.openReplay(range), r2 = d2.replayFor(o2.id);
    await d2.controlReplay({ id: o2.id, action: 'seek', value: X });
    const d3 = deskFor(runtime), o3 = await d3.openReplay(range), r3 = d3.replayFor(o3.id);
    await d3.controlReplay({ id: o3.id, action: 'seek', value: at(15, 59) }); await d3.controlReplay({ id: o3.id, action: 'seek', value: X });
    sameState(digests(d1, r1), digests(d2, r2)); sameState(digests(d3, r3), digests(d2, r2));
    // Restart: stopped at 13:12:30 (after the cancel, before the correction), saved, desk shut down, reopened, continued to X.
    const d4 = deskFor(runtime), o4 = await d4.openReplay(range), r4 = d4.replayFor(o4.id);
    await d4.controlReplay({ id: o4.id, action: 'seek', value: at(13, 12, 30) });
    const savedState = digests(d4, r4), next = nextMessage(r4); await d4.persistReplays(); await shutdown(d4);
    const d5 = deskFor(runtime), ops = client(d5), re = await ops.call('replay-reopen', { group: o4.group });
    assert.equal(re.ok, true, re.error);
    const r5 = d5.replayFor(re.id); sameState(digests(d5, r5), savedState); assert.equal(nextMessage(r5), next);
    await d5.controlReplay({ id: re.id, action: 'seek', value: X });
    sameState(digests(d5, r5), digests(d2, r2));
    await shutdown(d1, d2, d3, d5);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('pattern alerts never fire a completed bar in hindsight after a correction changes it', async () => {
  const { PatternStore } = await import('../server/desk/patterns.mjs'); const { AlertEngine } = await import('../server/desk/alerts.mjs');
  const runtime = await temp();
  try {
    const store = new PatternStore(runtime); await store.load();
    // Rule: bar volume ≥ 5.
    const saved = await store.save({ name: 'Big volume', rule: { version: PATTERN_VERSION, trigger: 'every', expr: { k: 'cmp', op: '>=', a: { k: 'field', f: 'volume' }, b: { k: 'num', v: 5 } } } });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market(A); m.id = 'sim|' + A; m.sessionStart = at(12, 0); const markets = new Map([[m.id, m]]);
    m.apply(T(at(13, 9, 5), 6000, 1, 'B', 'p'));
    await engine.upsert({ id: 'x', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(markets, 1);
    m.apply(T(at(13, 10, 5), 6000, 2, 'B', 'a')); m.apply(T(at(13, 11, 5), 6000, 1, 'B', 'b')); // 13:10 bar volume 2 completes when b arrives
    engine.evaluate(markets, 2); assert.equal(fired.length, 0);
    m.apply(TR(at(13, 11, 10), 'a', 6000, 6, 'B')); // the completed 13:10 bar now has volume 6 ≥ 5
    m.apply(T(at(13, 12, 5), 6000, 7, 'B', 'c')); // 13:11 bar (volume 1) completes
    engine.evaluate(markets, 3);
    assert.deepEqual(fired.map(f => f.time), [], 'the corrected 13:10 bar is not alerted afterwards');
    // A correction inside the forming 13:12 bar is used when that bar completes: c 7 → 1, so volume 1 < 5: no alert.
    m.apply(TR(at(13, 12, 30), 'c', 6000, 1, 'B')); engine.evaluate(markets, 4);
    m.apply(T(at(13, 13, 5), 6000, 6, 'B', 'd')); engine.evaluate(markets, 5); // 13:12 completes (volume 1)
    assert.deepEqual(fired.map(f => f.time), []);
    m.apply(T(at(13, 14, 5), 6000, 1, 'B', 'e')); engine.evaluate(markets, 6); // 13:13 completes (volume 6) → fires
    assert.deepEqual(fired.map(f => f.time), [at(13, 13)]);
    await engine.idle(); // the alert log append runs in the background: finish it before the folder is removed
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('simulated two-instrument recording with synthetic corrections: steps, seeks (forward/backward) and restart agree', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(`${runtime}/live-store`, { corrections: 0.03 });
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs }, X = H13 + 2 * 3600e6 + 9 * MIN + 777777; // 15:09:00.777777
    const d1 = deskFor(runtime), o1 = await d1.openReplay(range), r1 = d1.replayFor(o1.id);
    let k = 0; while (r1.session.clockUs < X - 400e6) await d1.controlReplay({ id: o1.id, action: 'step', value: k++ % 2 ? { events: 1013 } : { seconds: 131 } });
    await d1.controlReplay({ id: o1.id, action: 'step', value: { seconds: (X - r1.session.clockUs) / 1e6 } });
    const d2 = deskFor(runtime), o2 = await d2.openReplay(range), r2 = d2.replayFor(o2.id);
    await d2.controlReplay({ id: o2.id, action: 'seek', value: endUs }); await d2.controlReplay({ id: o2.id, action: 'seek', value: X });
    sameState(digests(d1, r1), digests(d2, r2));
    const es = d2.markets.get(o2.ids[0]), c = es.correctionSummary();
    assert.ok(c.total > 20 && (c.byStatus.applied || 0) > 10 && es.tape.originals.size > 10, JSON.stringify(c.byStatus)); // substantial: many corrections were applied
    await d1.persistReplays(); await shutdown(d1);
    const d3 = deskFor(runtime), re = await client(d3).call('replay-reopen', { group: o1.group }), r3 = d3.replayFor(re.id);
    assert.equal(re.ok, true, re.error); sameState(digests(d3, r3), digests(d2, r2));
    await shutdown(d2, d3);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('unknown inputs in a correction: an empty side means unknown (not unchanged); bad sizes and missing prices are not applied', () => {
  const m = new Market(A); m.sessionStart = at(13, 0);
  m.apply(T(at(13, 10), 6000, 2, 'B', 'a')); m.apply(T(at(13, 10, 1), 6000, 3, 'S', 'b'));
  m.apply(TR(at(13, 11), 'a', 6000, 2, '')); // side unknown now: buy 2 → 0; unknown 2
  const s = m.summary(); assert.deepEqual([s.volume, s.buy, s.sell, s.unknown, m.tape.side[0]], [5, 0, 3, 2, 0]);
  for (const bad of [0, -1, 1.5, '2']) { m.apply(TR(at(13, 11, 1), 'b', 6000, bad, 'S')); assert.equal(m.corrections.at(-1).status, 'incomplete', String(bad)); }
  m.apply(TR(at(13, 11, 2), 'b', null, 3, 'S')); assert.equal(m.corrections.at(-1).status, 'incomplete');
  assert.deepEqual([m.tape.size[1], m.tape.flags[1] & FLAG.UNCERTAIN, m.summary().volume], [3, FLAG.UNCERTAIN, 5]);
  m.apply(TR(at(13, 11, 3), 'b', 6000.25, 3, 'S')); // a complete correction resolves the doubt
  assert.deepEqual([m.tape.tick[1], m.tape.flags[1]], [24001, FLAG.CORRECTED]);
});
