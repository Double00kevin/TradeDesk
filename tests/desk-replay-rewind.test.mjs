// Backtest results never survive a replay rewind before the position their inputs were read at
// (GPT review of G1-S6/S7, finding 1). Uses the real desk service over its message protocol: a
// window watches a replayed market, applies the snapshot/tick messages to a browser MarketStore,
// runs a rule there, and the replay is then seeked. The availability position (messages applied,
// every kind, receive-time ties in recorded order) is what decides — not the trades' source times,
// because a correction, a cancel or a quote can arrive later without any new trade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { PATTERN_VERSION } from '../src/core/pattern.mjs';
import { H13, A, temp, recordLines, deskFor, shutdown } from './helpers/replay-fixtures.mjs';

const { captureRun, finishRun, replayRewound, snapshotReport, snapshotRecord } = await import('../src/desk/backtest.ts');
const { BarBuilder } = await import('../src/desk/bars.ts');
const { MarketStore } = await import('../src/desk/store.ts');
const MIN = 60e6;
const T = (min, sec, price, id) => { const t = H13 + min * MIN + sec * 1e6; return [t, ['T', A, 'U', t, price, 1, 'B', '', '', '', t, 0, 0, 0, id]]; };
// GPT's fixture: trades 13:10–13:13; at 13:15 a correction of the first trade 6000 → 6020 (no later trade);
// at 13:16 a cancel of the second trade (no new trade); at 13:17 a quote only.
const LINES = [T(10, 0, 6000, 'a'), T(11, 0, 6001, 'b'), T(12, 0, 6002, 'c'), T(13, 0, 6003, 'd'),
  [H13 + 15 * MIN, ['TR', A, 'U', H13 + 10 * MIN, 'a', 6020, 1, 'B', 'correction', H13 + 15 * MIN]],
  [H13 + 16 * MIN, ['TX', A, 'U', H13 + 11 * MIN, 'b', 'bust', H13 + 16 * MIN]],
  [H13 + 17 * MIN, ['BB', A, 'B', 6002.75, 9, 3, 0, H13 + 17 * MIN, 'U']]];
// close > 6010.00 (24040 ticks at 0.25): only a corrected first bar (6020) is a hit; exit one bar later.
const RULE = { version: PATTERN_VERSION, name: 'above 6010', trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'field', f: 'close', off: 0 }, b: { k: 'price', v: 6010 } } };

/** A desk window: watches one market and keeps a browser MarketStore current from the protocol messages it receives. */
function windowOn(desk, id) {
  const store = new MarketStore(id), seen = [];
  const c = desk.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.id !== id) return; seen.push(m.t); if (m.t === 'snapshot') store.snapshot(m); if (m.t === 'tick') store.tick(m); }, close() {}, onmessage: null, onclose: null });
  c.ws.onmessage(JSON.stringify({ op: 'watch', id, rid: 1 }));
  return { store, seen, sync: () => desk.flush() };
}
function runAt(store) {
  const req = captureRun({ rule: RULE, resolveRule: () => null, ruleName: 'above 6010', ruleId: null, revision: null, market: store.id, inst: store.inst, spec: '1m',
    opts: { direction: 1, horizon: 1, minGap: 1, splitUs: null }, ctx: { sessionOf: () => 0, periodUs: MIN, signals: [] }, historyDays: 0, replayAt: store.replayAt });
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, 0); b.update(store.tape);
  return finishRun(req, b.bars, 0);
}

test('a correction received later without a new trade: seeking back before it clears the run; a run there gives 0 hits; ties at the cutoff count', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), LINES);
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 }), w = windowOn(desk, o.id);
    const seek = async us => { await desk.controlReplay({ id: o.id, action: 'seek', value: us }); w.sync(); };
    await seek(H13 + 15 * MIN + 1e6); // 13:15:01: the correction has been applied
    assert.equal(w.store.corrections.total, 1);
    const after = runAt(w.store);
    assert.equal(after.run.all.hits.length, 1, 'with the correction: 1 hit');
    assert.deepEqual(after.replayAt, { lines: 5, clockUs: H13 + 15 * MIN + 1e6 }, 'four trades + the correction applied');
    // The latest trade's source time (13:13) is the same before and after the correction: it cannot tell them apart.
    await seek(H13 + 14 * MIN);
    assert.equal(w.store.corrections.total, 0);
    assert.equal(w.store.tape.time[w.store.tape.length - 1], after.bars.at(-1).end, 'same last trade time as at the run');
    assert.equal(replayRewound(after, w.store.replayAt), true, 'moved back before the run: its results are cleared');
    assert.equal(runAt(w.store).run.all.hits.length, 0, 'a run here gives 0 hits');
    // Receive-time tie at the cutoff: at exactly 13:15:00 the correction (received 13:15:00) is available; 1 µs earlier it is not.
    await seek(H13 + 15 * MIN);
    assert.equal(w.store.replayAt.lines, 5); assert.equal(runAt(w.store).run.all.hits.length, 1); assert.equal(replayRewound(after, w.store.replayAt), false);
    await seek(H13 + 15 * MIN - 1);
    assert.equal(w.store.replayAt.lines, 4); assert.equal(replayRewound(after, w.store.replayAt), true);
    // Sub-second: a run at 13:15:00.4 and a seek to 13:14:59.9 — half a second back, across the correction — is a rewind;
    // a seek back to 13:15:00.1 (no message between) is not: the position, not the clock, decides.
    await seek(H13 + 15 * MIN + 400e3); const late = runAt(w.store);
    await seek(H13 + 15 * MIN + 100e3); assert.equal(replayRewound(late, w.store.replayAt), false, 'no message undone');
    await seek(H13 + 15 * MIN - 100e3); assert.equal(replayRewound(late, w.store.replayAt), true, 'the correction undone');
    // Moving forward again never clears a run: everything it read is still available.
    await seek(H13 + 16 * MIN + 30e6); assert.equal(replayRewound(after, w.store.replayAt), false);
    assert.ok(w.seen.includes('snapshot'));
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a cancel and a quote without a new trade also move the position: a rewind before either clears a run made after it; exports and journal records describe the run as made', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), LINES);
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 }), w = windowOn(desk, o.id);
    const seek = async us => { await desk.controlReplay({ id: o.id, action: 'seek', value: us }); w.sync(); };
    // After the cancel of 'b' (13:16): the 13:11 bar has no trades left; the hit's exit is the 13:12 close.
    await seek(H13 + 16 * MIN + 30e6);
    const afterCancel = runAt(w.store);
    assert.equal(afterCancel.replayAt.lines, 6);
    await seek(H13 + 15 * MIN + 30e6);
    assert.equal(replayRewound(afterCancel, w.store.replayAt), true, 'the cancel is undone: cleared');
    const before = runAt(w.store);
    assert.deepEqual([before.run.all.hits.map(h => h.exit), afterCancel.run.all.hits.map(h => h.exit)], [[24004], [24008]], 'exit at the 13:11 close (6001) before the cancel, the 13:12 close (6002) after it');
    assert.notDeepEqual(snapshotReport(before).json.hits, snapshotReport(afterCancel).json.hits, 'the results differ: keeping the old ones would show the future cancel');
    // A quote-only message is a position too (13:17).
    await seek(H13 + 17 * MIN + 1e6); const afterQuote = runAt(w.store); assert.equal(afterQuote.replayAt.lines, 7);
    await seek(H13 + 16 * MIN + 59e6); assert.equal(replayRewound(afterQuote, w.store.replayAt), true);
    // The frozen export and journal record still carry the run's own position (the panel removes both on a rewind: see the browser check).
    assert.deepEqual(snapshotRecord(afterQuote).replayPosition, { lines: 7, clockUs: H13 + 17 * MIN + 1e6 });
    assert.deepEqual(snapshotReport(afterQuote).json.coverage.replayPosition, { lines: 7, clock: '2026-10-06T13:17:01.000Z' });
    const { cleanAnalysis } = await import('../server/desk/journal-store.mjs');
    assert.deepEqual(cleanAnalysis(snapshotRecord(afterQuote)).replayPosition, { lines: 7, clockUs: H13 + 17 * MIN + 1e6 });
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('every replay message to a window carries the availability position; live markets carry none', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), LINES);
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 });
    const got = [];
    const c = desk.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.t === 'snapshot' || m.t === 'tick') got.push(m); }, close() {}, onmessage: null, onclose: null });
    c.ws.onmessage(JSON.stringify({ op: 'watch', id: o.id, rid: 1 }));
    await desk.controlReplay({ id: o.id, action: 'seek', value: H13 + 12 * MIN + 1e6 }); desk.flush();
    // A tick: change the replayed market directly (as the session does when it applies a message) and flush.
    const r = desk.replayFor(o.id), m = desk.markets.get(o.id);
    await r.session.advance(H13 + 13 * MIN + 1e6); desk.flush();
    const tick = got.find(x => x.t === 'tick'), snaps = got.filter(x => x.t === 'snapshot');
    assert.ok(snaps.length >= 2 && snaps.every(x => x.at && Number.isInteger(x.at.lines)), JSON.stringify(snaps.map(x => x.at)));
    assert.ok(tick && tick.at && tick.at.lines === r.session.lines, JSON.stringify(tick?.at));
    // A browser store keeps the position of the last message it applied (snapshot, then tick).
    const store = new MarketStore(o.id); store.snapshot(snaps.at(-1)); assert.deepEqual(store.replayAt, snaps.at(-1).at);
    store.tick(tick); assert.deepEqual(store.replayAt, tick.at); assert.equal(store.tape.length, 4);
    assert.equal(m.tape.length, 4);
    // A live (simulated) market's messages have no replay position.
    assert.deepEqual(desk.availability({ replayPosition: undefined }), {});
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});
