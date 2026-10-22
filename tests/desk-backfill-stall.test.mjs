// Desk start with twelve live instruments back-filling (October 21, 16:30 CT on Kevin's desk: `[desk] event loop stalled
// 5,920 ms (running: rithmic history merge CME:MNQZ6) heap 2,642 MB`; the bridge stops itself after 20 s without the
// hub's heartbeat). With main 9774f8b the 1.4 M-row MNQ merge alone held the event loop for about 8 s here and the
// snapshot after it for 0.3–0.6 s. These tests fail with the fix reverted:
//   - the twelve-instrument start at a busy day's full scale, through DeskService.handle as the bridge's lines arrive,
//     with the hub's StallWatch measuring: the longest stall stays under 1 s;
//   - a live merge in pieces holds the market's later lines and window opens and applies them after it, in order —
//     the same state as 9774f8b applying everything at once (and the recording keeps arrival order);
//   - a large snapshot is built in pieces with the exact bytes of JSON.stringify, the market's ticks for that window
//     follow it, and a trade correction during the build gives a fresh capture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DeskService } from '../server/desk/service.mjs';
import { Market } from '../server/desk/market.mjs';
import { StallWatch } from '../server/desk/stall-watch.mjs';
import { captureSnapshot, largeSnapshot } from '../server/desk/snapshot-text.mjs';
import { ReferenceMarket } from './helpers/reference-9774f8b/market.mjs';
import { twelveInstruments, backfillScenario, tradeDay, linesOf, downloadLines } from './helpers/backfill-day.mjs';

const FROM = Date.parse('2026-10-20T22:00:00Z') * 1000; // 17:00 CT, the session start
const turn = () => new Promise(r => setImmediate(r));
const desk = () => new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
/** A desk window: every message it receives (text), in order. */
function window(d) {
  const got = [], waiting = new Map(); let rid = 0;
  const c = d.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.t === 'reply') { waiting.get(m.rid)?.(m); waiting.delete(m.rid); } else if (m.t === 'snapshot' || m.t === 'tick') got.push(text); }, close() {}, onmessage: null, onclose: null });
  return { got, c, call: (op, fields = {}) => new Promise(res => { const id = ++rid; waiting.set(id, res); c.ws.onmessage(JSON.stringify({ op, rid: id, ...fields })); }) };
}

test('desk start: twelve instruments back-fill a busy day (6.4 M history rows) with the longest event-loop stall under 1 s (StallWatch)', async () => {
  const scenarios = twelveInstruments({ fromUs: FROM, scale: 1, mode: 'start' }); // (generating the days is the test's own work: before the watch starts)
  const d = desk(), stalls = [];
  d.stallWatch = new StallWatch({ thresholdMs: 100, everyMs: 20, log: line => stalls.push(line) }).start();
  const w = window(d);
  const markets = scenarios.map(s => { const m = d.marketFor('rithmic|' + s.key); m.sessionStart = FROM; return m; });
  for (const m of markets) { w.c.watching.add(m.id); let set = d.watchers.get(m.id); if (!set) d.watchers.set(m.id, set = new Set()); set.add(w.c); }
  const flush = setInterval(() => d.flush(), 50);
  try {
    for (const [j, s] of scenarios.entries()) d.openHistoryWindow('rithmic', markets[j], 'subscribe', Math.floor(FROM / 1e6), 100 + j);
    // The bridge's lines, 2,000 per event-loop turn, the instruments interleaved: history rows newest first with the live
    // trades of the download spread among them, then each instrument's HTE.
    const lists = scenarios.map(downloadLines), pos = scenarios.map(() => 0);
    for (let left = true; left;) {
      left = false;
      for (const [j, list] of lists.entries()) {
        if (pos[j] >= list.length) continue;
        for (const end = Math.min(list.length, pos[j] + 2000); pos[j] < end; pos[j]++) d.handle('rithmic', list.at(pos[j]));
        if (pos[j] >= list.length) d.handle('rithmic', scenarios[j].hte);
        left = true; await turn();
      }
    }
    while (markets.some(m => m.historyState !== 'merged' || m.mergeQueue) || d.snapshotsPending?.() || w.c.stale.size) await new Promise(r => setTimeout(r, 25));
    await new Promise(r => setTimeout(r, 100));
  } finally { clearInterval(flush); d.stallWatch.stop(); }
  const longest = Math.max(0, ...d.stallWatch.stalls.map(s => s.ms));
  assert.ok(longest < 1000, 'longest stall ' + longest + ' ms: ' + stalls.join(' | '));
  for (const [j, s] of scenarios.entries()) {
    assert.equal(markets[j].tape.length, s.day.n, s.key + ' holds the whole day once');
    assert.equal(markets[j].historyLast.result, 'ok');
  }
  // Every window received each market's snapshot after its merge, with the whole tape.
  const last = new Map(); for (const text of w.got) if (text.startsWith('{"t":"snapshot"')) { const m = JSON.parse(text); last.set(m.id, m.tapeLength); }
  for (const [j, s] of scenarios.entries()) assert.equal(last.get(markets[j].id), s.day.n, s.key + ' snapshot');
});

test('live merge in pieces: lines, a window open and another HTE arriving meanwhile wait and follow it in order — same state as 9774f8b at once; recorded in arrival order', async () => {
  const d = desk(), recorded = [];
  d.recorder = { write: (name, line) => recorded.push(line) };
  const K = 'CME:NQZ6', id = 'rithmic|' + K, s = backfillScenario({ key: K, fromUs: FROM, n: 90_000, tape: 60_000, hole: 27_000, historyFrom: 59_000, id: 7 });
  const m = d.marketFor(id), ref = new ReferenceMarket(K); ref.source = 'rithmic'; ref.sawHistoryMarker = true; ref.correctionSupport = m.correctionSupport; // (as the desk sets them) ref.sessionStart = m.sessionStart = FROM + 600e6;
  const both = line => { d.handle('rithmic', line); ref.apply(line); };
  for (const l of linesOf(s.live)) both(l);
  d.openHistoryWindow('rithmic', m, 'gap', 0, 7); ref.openHistoryWindow(ref.tape.length, 7);
  for (const l of linesOf(s.during)) both(l);
  for (const l of linesOf(s.history)) both(l);
  d.handle('rithmic', s.hte); ref.mergeHistory(7, 0);
  assert.ok(m.mergeQueue && m.merging, 'the merge runs in pieces');
  const held = m.tape.length;
  // Meanwhile: new live trades (one also in the next request's history), a recovery's window open (its HTO is recorded
  // now; it opens where the line order puts it), that request's rows and its HTE, and a correction.
  const t0 = FROM + 86400e6, T = (cb, us, size, side, req = 0) => ['T', K, cb, t0 + us, 25000.25, size, side, '', '', '', t0 + us + 50, 0, 0, req];
  const later = [T('U', 0, 2, 'B'), T('U', 10, 1, 'S')];
  for (const l of later) both(l);
  d.openHistoryWindow('rithmic', m, 'gap', 0, 8); ref.openHistoryWindow(ref.tape.length, 8);
  const rows8 = [T('H', 30, 4, 'B', 8), T('H', 20, 3, 'S', 8), T('H', 10, 1, 'S', 8)];
  for (const l of [T('U', 30, 4, 'B'), ...rows8]) both(l);
  d.handle('rithmic', ['HTE', 8, K, 0]); ref.mergeHistory(8, 0);
  both(['TX', K, 'U', t0, 'none', 'bust', t0 + 99]);
  assert.equal(m.tape.length, held, 'nothing applied while the merge runs');
  while (m.mergeQueue) await new Promise(r => setTimeout(r, 10));
  const mine = JSON.parse(m.stateDigest()), theirs = JSON.parse(ref.stateDigest());
  for (const k of Object.keys(theirs)) for (const j of Object.keys(theirs[k] ?? {})) assert.equal(JSON.stringify(mine[k]?.[j]), JSON.stringify(theirs[k][j]), 'digest part ' + k + '.' + j);
  assert.equal(m.stateDigest(), ref.stateDigest());
  assert.deepEqual(Array.from(m.tape.time.subarray(0, m.tape.length)), Array.from(ref.tape.time.subarray(0, ref.tape.length)));
  assert.equal(m.historyLast.inserted, 1, 'the second request inserts only the 20 µs print the tape lacks');
  // The recording holds every line where it arrived (a replay applies them in that order).
  const at = line => recorded.findIndex(x => x === line || JSON.stringify(x) === JSON.stringify(line));
  assert.ok(at(s.hte) < at(later[0]) && at(later[1]) < at(['HTO', K, 'gap', 0, 8]) && at(['HTO', K, 'gap', 0, 8]) < at(rows8[0]) && at(rows8[2]) < at(['HTE', 8, K, 0]));
});

/** A market with a full day's tape (late prints, a correction), heat columns, a book and resting orders. */
function bigMarket(n, seed = 3) {
  const m = new Market('CME:ESZ6'); m.source = 'rithmic'; m.id = 'rithmic|CME:ESZ6';
  const day = tradeDay({ n, fromUs: FROM, seed });
  for (let i = 0; i < n; i++) m.apply(['T', 'CME:ESZ6', 'U', day.time[i] - (i % 997 === 5 ? 4000 : 0), day.tick[i] * 0.25, day.size[i], ['S', '', 'B'][day.side[i] + 1], '', '', '', day.time[i] + 10, 0, 0, 0, 'Z' + i]);
  m.apply(['TR', 'CME:ESZ6', 'U', day.time[7], 'Z7', 6000.25, 9, 'S', 'fix', day.time[7] + 99]);
  m.apply(['QI', 'CME:ESZ6', 0, FROM, [[6000, 12, 3, 0], [5999.75, 8, 2, 0]], [[6000.25, 5, 1, 0], [6000.5, 0.5, 1, 0]]]);
  m.apply(['D', 'CME:ESZ6', 'N', 'B', 5999.5, 4, 'O1', 1, null, FROM, 'U']);
  for (let k = 0; k < 2500; k++) { m.apply(['Q', 'CME:ESZ6', k % 2 ? 'A' : 'B', 6000 + (k % 2 ? 0.25 : 0) + (k % 7) * (k % 2 ? 0.25 : -0.25), 1 + (k % 13), 1, 0, 'S', 'U', FROM + k]); m.sampleHeat(FROM / 1000 + k * 250); }
  return m;
}

test('a large snapshot built in pieces is byte for byte JSON.stringify of the message (tape, heat, books, notes, corrections)', () => {
  const m = bigMarket(150_000), msg = parts => ({ t: 'snapshot', id: m.id, source: m.source, ...m.snapshot(parts), bookRefused: null });
  assert.ok(largeSnapshot(m) && m.fine.columns.length > 2000 && m.tape.lateSource.size > 50 && m.tape.originals.size === 1);
  const steps = captureSnapshot(m, msg); let r, pieces = 0;
  do { r = steps.next(); pieces++; } while (!r.done);
  assert.ok(pieces > 4);
  assert.equal(Buffer.concat(r.value.parts).toString('utf8'), JSON.stringify(msg(null)));
  const small = new Market('CME:ESZ6'); assert.equal(largeSnapshot(small), false);
});

test('watch and resnapshot of a large market: the snapshot arrives whole before the reply, ticks during the build follow it, a correction during the build gives a fresh capture', async () => {
  const d = desk(), m = bigMarket(120_000); d.markets.set(m.id, m);
  d.snapshotSliceMs = 0; // force the build into pieces on any machine speed (otherwise a fast machine finishes it in one slice)
  const w = window(d);
  const expected = JSON.stringify(d.snapshotMessage(m));
  const reply = await w.call('watch', { id: m.id });
  assert.equal(reply.ok, true);
  assert.equal(w.got.length, 1); assert.equal(w.got[0], expected, 'the snapshot as JSON.stringify gives it');
  // A resnapshot: captured at the next flush; a trade arriving during the build is a tick held until the snapshot is sent.
  m.flush(); d.resnapshot(m); d.flush();
  assert.equal(w.c.holding.size, 1);
  const before = JSON.stringify(d.snapshotMessage(m));
  m.apply(['T', 'CME:ESZ6', 'U', FROM + 86400e6, 6001, 2, 'B', '', '', '', FROM + 86400e6, 0, 0, 0, 'late-1']); d.flush();
  assert.equal(w.got.length, 1, 'nothing is sent before the snapshot');
  while (d.snapshotsPending()) await turn();
  assert.equal(w.got[1], before);
  const tick = JSON.parse(w.got[2]); assert.equal(tick.t, 'tick'); assert.equal(tick.from, m.tape.length - 1);
  // A correction during the build: the build starts again from the market as corrected; ticks before it are dropped (the new snapshot holds them).
  m.flush(); d.resnapshot(m); d.flush();
  m.apply(['TX', 'CME:ESZ6', 'U', 0, 'Z9', 'bust', FROM + 86400e6 + 1]); m.apply(['T', 'CME:ESZ6', 'U', FROM + 86400e6 + 5, 6001, 1, 'S', '', '', '', FROM + 86400e6 + 6, 0, 0, 0, 'late-2']);
  const corrected = JSON.stringify(d.snapshotMessage(m)); // what a capture after the correction holds
  m.flush(); // the tick it produces is covered by the snapshot captured after it
  while (d.snapshotsPending()) await turn();
  assert.equal(w.got[3], corrected);
  assert.equal(w.got.length, 4);
});
