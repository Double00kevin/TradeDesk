// The back-fill stall fix (branch fix/backfill-stall, October 21) must not change any result: the history merge in pieces
// (Market.mergeSteps / mergeHistoryAsync, server/desk/history-merge.mjs), the tape-order trade-id list and the columnar
// window rows must give exactly what main 9774f8b gives. The reference is that commit's Market, verbatim
// (tests/helpers/reference-9774f8b/). Both markets get the same lines and history requests; after every merge and at the
// end everything is compared: the full state digest (tape, books, session, corrections, trade ids, windows, signals,
// summary), the tape's columns, capacity, totals and side tables, the insert log, late-print list and history counters.
// Inputs: seeded random days with late prints, duplicate and repeated trade ids, corrections before and after their trade,
// several overlapping windows, abandoned windows, error results, windows without HTO (inferred), rows newest first,
// oldest first, shuffled and with no direction to see, split prints, duplicates, side conflicts, rows past the window,
// fractional sizes (the earlier array path) — plus full-scale days, a mutation during a merge, and a replay of a
// recorded day whose desk-restart back-fill is merged in pieces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Market, MERGE_PIECES_FROM } from '../server/desk/market.mjs';
import { ReferenceMarket } from './helpers/reference-9774f8b/market.mjs';
import { HistoryRows } from '../server/desk/history-merge.mjs';
import { rng } from '../server/desk/simulator.mjs';
import { DeskService, refFields, CORRECTION_SUPPORT } from '../server/desk/service.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { decimalsFor } from '../src/core/instrument.mjs';
import { backfillScenario, linesOf } from './helpers/backfill-day.mjs';
import { recordSyntheticDay } from './helpers/synthetic-day.mjs';

// hub2 (engine v12): the frozen 9774f8b reference predates signal revisions by trade corrections (rules v3) and book-image marks
// in heat columns (i); the current market is compared with corrections not revising signals, and without the i marks (both
// covered by tests/desk-residuals-hub2.test.mjs). Nothing the merge does is excluded.
const V3_OFF = { signals: { corrections: false } };
const noImageMarks = digest => { const d = JSON.parse(digest); for (const c of [...(d.snap?.heat?.fine || []), ...(d.snap?.heat?.coarse || [])]) delete c.i; return JSON.stringify(d); };
/** The digest without the coarse columns' book speed (e): engine v14 makes it the mean of the fine columns of its 2 s (9774f8b: the last fine column's). */
const noCoarseSpeed = digest => { const d = JSON.parse(digest); for (const c of d.snap?.heat?.coarse || []) delete c.e; return JSON.stringify(d); };
const K = 'CME:ESZ6', FROM = Date.UTC(2026, 9, 20, 22) * 1000;
const SEEDS = Number(process.env.TD_SEEDS || 200);
const SIDES = ['B', 'S', ''];

/** Everything a merge can touch, as text. */
function state(m) {
  const t = m.tape, n = t.length, col = a => Array.from(a.subarray(0, n));
  return JSON.stringify({ digest: m.stateDigest(), time: col(t.time), tick: col(t.tick), size: col(t.size), side: col(t.side), flags: col(t.flags), capacity: t.time.length,
    totals: [t.volume, t.buyVolume, t.sellVolume], originals: [...t.originals], lateSource: [...t.lateSource], insertLog: m.insertLog, insertSeq: m.insertSeq, newLate: m.newLate,
    flushedTrades: m.flushedTrades, historyLast: m.historyLast, historyState: m.historyState, historyFailed: m.historyFailed, sessionIndex: m.sessionIndex, sessionBase: m.sessionBase,
    pv: m.pv, high: m.sessionHigh ?? null, low: m.sessionLow ?? null, tradeIds: [...m.tradeIds], historyClosed: [...m.historyClosed], windows: [...m.historyWindows.values()].map(w => [w.request, w.index, w.rows.length]) });
}

/** Apply one op to a market; the new market merges at once or in pieces as `pieces` says. */
async function run(m, op, pieces) {
  if (op.line) return void m.apply(op.line);
  if (op.open != null) { m.sawHistoryMarker = true; m.openHistoryWindow(m.tape.length, op.open); return; }
  if (op.marker != null) return void m.historyMarker(op.marker);
  if (op.point) return void m.historyPoint();
  if (op.merge !== undefined) return pieces ? void await m.mergeHistoryAsync(op.merge, op.rp, { budgetMs: 0 }) : void m.mergeHistory(op.merge, op.rp);
  if (op.abandon !== undefined) return pieces && m.historyWindowFor(op.abandon) ? void await m.mergeHistoryAsync(op.abandon, 'abandoned', { budgetMs: 0 }) : void m.abandonHistory(op.abandon);
  if (op.session) { m.sessionStart = op.session; return; }
}

/** Feed `ops` to a 9774f8b market and a current one; compare after every merge and at the end. */
async function same(ops, { pieces, source = 'rithmic', label = '' } = {}) {
  const a = new ReferenceMarket(K), b = new Market(K, V3_OFF);
  a.source = b.source = source;
  let merges = 0;
  for (const [i, op] of ops.entries()) {
    await run(a, op, false); await run(b, op, typeof pieces === 'function' ? pieces(i) : pieces);
    if (op.merge !== undefined || op.abandon !== undefined) { merges++; assert.equal(state(b), state(a), label + ' after op ' + i + ' ' + JSON.stringify(op)); }
  }
  assert.equal(state(b), state(a), label + ' at the end');
  return { a, b, merges };
}

/** A random day: truth trades, live delivery with holes, late prints and ids; history requests with every kind of row. */
function randomDay(seed) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
  const ids = r() < 0.5, idSpace = 40 + Math.floor(r() * 400), inferred = r() < 0.25, fractional = r() < 0.08;
  const n = 60 + Math.floor(r() * 500), truth = [];
  let t = FROM + 1e6, tick = 24000;
  for (let i = 0; i < n; i++) {
    if (r() < 0.6) t += 1 + Math.floor(r() * 3000); // else: the same µs as the previous print
    if (r() < 0.3) tick += pick([-1, 1]);
    truth.push({ t, tick: tick + (r() < 0.2 ? pick([-1, 1]) : 0), size: 1 + Math.floor(r() * 6), side: pick(SIDES), id: ids ? 'X' + Math.floor(r() * idSpace) : undefined });
  }
  const tradeLine = (x, cb = 'U', request = 0, size = x.size, side = x.side) => ['T', K, cb, x.t, x.tick * 0.25, size, side, '', '', r() < 0.05 ? 'C' : '', x.t + 500, 0, 0, request, ...(cb === 'U' && x.id ? [x.id] : [])];
  const ops = [];
  if (r() < 0.4) ops.push({ session: FROM + Math.floor(r() * n * 1500) });
  const windows = new Map(); let request = 1, delivered = 0, lastLive = null;
  const historyFor = (from, to) => { // rows of truth [from, to) with splits, duplicates, side conflicts, extras; in some order
    const rows = [];
    for (let i = from; i < to; i++) {
      const x = truth[i], u = r();
      if (u < 0.08 && x.size >= 2) { const s = 1 + Math.floor(r() * (x.size - 1)); rows.push([x, x.size - s, x.side], [x, s, x.side]); } // split print
      else if (u < 0.12) rows.push([x, x.size, x.side], [x, x.size, x.side]); // a duplicate (or a genuine identical trade)
      else if (u < 0.16) rows.push([x, x.size, pick(SIDES.filter(s => s !== x.side))]); // reported with another side
      else if (u < 0.18) continue; // missing from the history
      else rows.push([x, fractional && r() < 0.02 ? x.size + 0.5 : x.size, x.side]);
    }
    const style = r();
    if (style < 0.55) rows.reverse(); // newest first (Rithmic)
    else if (style < 0.7) { for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; } } // shuffled: the stable sort path
    else if (style < 0.75) rows.length = Math.min(rows.length, 1); // one row: no direction to see
    return rows;
  };
  while (delivered < n || windows.size) {
    const u = r();
    if (delivered < n && u < 0.7) {
      const x = truth[delivered++];
      if (r() < 0.12) continue; // the desk was down / the feed dropped it: only a back-fill has it
      if (lastLive && r() < 0.04) { ops.push({ line: tradeLine({ ...x, t: lastLive.t - 1 - Math.floor(r() * 5000) }) }); continue; } // a late print
      ops.push({ line: tradeLine(x) }); lastLive = x;
      if (x.id && r() < 0.05) ops.push({ line: ['T', K, 'U', x.t, x.tick * 0.25, x.size, x.side, '', '', '', x.t + 600, 0, 0, 0, x.id] }); // the same id again
    } else if (u < 0.715 && windows.size < 3) {
      const id = request++, from = Math.max(0, delivered - 1 - Math.floor(r() * 80));
      if (inferred) ops.push(r() < 0.5 ? { point: true } : { marker: id }); else ops.push({ open: id });
      windows.set(id, { from, rows: null });
    } else if (u < 0.88 && windows.size) {
      const [id, w] = pick([...windows]);
      if (!w.rows) { const to = Math.min(n, delivered + Math.floor(r() * 40)); w.rows = historyFor(w.from, to); }
      const take = w.rows.splice(0, 1 + Math.floor(r() * 30));
      for (const [x, size, side] of take) ops.push({ line: tradeLine(x, 'H', id, size, side) });
      if (!w.rows.length || r() < 0.15) { // end of the request
        const v = r();
        if (v < 0.12) ops.push({ abandon: id }); else ops.push({ merge: inferred && r() < 0.3 ? 0 : id, rp: v < 0.2 ? 3 : v < 0.3 ? 7 : 0 });
        windows.delete(id);
      }
    } else if (u < 0.95) { // a correction, before or after its trade
      const x = pick(truth), cancel = r() < 0.4, id = x.id || (r() < 0.2 ? '' : 'X' + Math.floor(r() * idSpace));
      ops.push({ line: cancel ? ['TX', K, 'U', x.t, id, 'bust', x.t + 900] : ['TR', K, 'U', x.t, id, r() < 0.1 ? null : (x.tick + pick([0, 1])) * 0.25, r() < 0.1 ? 0 : 1 + Math.floor(r() * 5), pick(SIDES), 'fix', x.t + 900] });
    } else if (windows.size && r() < 0.3) ops.push({ merge: [...windows.keys()][0], rp: 0 }); // an end while its rows are still coming
  }
  return ops;
}

test('random days: the merge (at once and in pieces) equals 9774f8b after every merge — ' + SEEDS + ' seeds', async t => {
  let merges = 0, slow = 0, arrays = 0;
  for (let seed = 1; seed <= SEEDS; seed++) {
    const ops = randomDay(seed);
    const x = await same(ops, { pieces: seed % 2 === 0, source: seed % 5 === 0 ? 'sim' : 'rithmic', label: 'seed ' + seed });
    merges += x.merges;
    arrays += [...ops].some(o => o.line && o.line[2] === 'H' && !Number.isInteger(o.line[5])) ? 1 : 0;
    slow += x.b.historyAmbiguous + x.b.historySideConflicts > 0 ? 1 : 0;
  }
  t.diagnostic(`merges compared ${merges}; days with ambiguous or side-conflict groups ${slow}; days with fractional history sizes ${arrays}`);
  assert.ok(merges > SEEDS * 5, 'merges compared: ' + merges);
  assert.ok(slow > SEEDS / 8, 'days with ambiguous or side-conflict groups: ' + slow);
  assert.ok(arrays > SEEDS / 100, 'days with fractional history sizes (array path): ' + arrays);
});

test('hand-worked edge cases equal 9774f8b: duplicates, an ambiguous split, a side conflict, a corrected and a late print, two overlapping windows, an abandoned one', async () => {
  const T = (cb, ms, price, size, side, req = 0, id) => ['T', K, cb, FROM + ms * 1000, price, size, side, '', '', '', FROM + ms * 1000 + 100, 0, 0, req, ...(id ? [id] : [])];
  const ops = [
    { line: T('U', 100, 6000, 5, 'B', 0, 'a') }, { line: T('U', 200, 6000, 4, 'S', 0, 'b') }, { line: T('U', 150, 6000, 2, 'B', 0, 'c') }, // 150 arrives after 200: placed at 200
    { line: ['TR', K, 'U', FROM + 100e3, 'a', 6000.25, 5, 'B', 'fix', FROM + 300e3] }, // 100 corrected: history matches its original values
    { open: 1 }, { line: T('U', 300, 6000, 3, 'B', 0, 'd') },
    { open: 2 }, { line: T('U', 400, 6000, 1, 'S', 0, 'e') },
    // request 1 (newest first): 300 (held), 200 as B (the tape has S: side conflict), 150 (held as the late print), 120 ×2 (gap), 100 split 2+3 (held)
    ...[[300, 3, 'B'], [200, 4, 'B'], [150, 2, 'B'], [120, 1, 'S'], [120, 1, 'S'], [100, 2, 'B'], [100, 3, 'B']].map(([ms, size, side]) => ({ line: T('H', ms, 6000, size, side, 1) })),
    { merge: 1, rp: 0 },
    { line: ['TX', K, 'U', FROM + 300e3, 'd', 'bust', FROM + 500e3] }, // 'd' after the merge moved it
    // request 2: 400 (held), 300 as 1+2+1+1 against the busted 3-lot (missing 2: ambiguous), 250 (gap)
    ...[[400, 1, 'S'], [300, 1, 'B'], [300, 2, 'B'], [300, 1, 'B'], [300, 1, 'B'], [250, 7, 'S']].map(([ms, size, side]) => ({ line: T('H', ms, 6000, size, side, 2) })),
    { merge: 2, rp: 0 },
    { open: 3 }, { line: T('H', 50, 6000, 1, 'B', 3) }, { abandon: 3 },
    { line: ['TR', K, 'U', FROM + 200e3, 'b', 6000, 4, 'B', 'fix', FROM + 600e3] },
  ];
  for (const pieces of [false, true]) {
    const { b } = await same(ops, { pieces, label: pieces ? 'pieces' : 'at once' });
    // Worked by hand: request 1 inserts 120 ×2 before old row 1 and 200-B after the late print (its 4 contracts counted as a
    // side conflict); request 2 inserts 250 before 'd' and the first two 1-lots of 300 (subset {1, 1}) after it; the
    // abandoned request inserts 50 at the front.
    assert.deepEqual(Array.from(b.tape.time.subarray(0, b.tape.length), x => (x - FROM) / 1000), [50, 100, 120, 120, 200, 200, 200, 250, 300, 300, 300, 400]);
    assert.deepEqual(Array.from(b.tape.side.subarray(0, b.tape.length)), [1, 1, -1, -1, 1, 1, 1, -1, 1, 1, 1, -1]);
    assert.equal(b.historySideConflicts, 4); assert.equal(b.historyAmbiguous, 1); assert.equal(b.historyState, 'failed'); // the last request was abandoned
    assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map(id => b.tradeIds.get(id)), [1, 4, 5, 8, 11]);
    assert.deepEqual(b.corrections.map(e => [e.tradeId, e.index]), [['a', 1], ['d', 8], ['b', 4]]);
  }
});

test('full-scale days (desk start and late gap, with and without trade ids): pieces equal 9774f8b; each piece far under the budget', async () => {
  for (const [mode, n, ids] of [['start', 180_000, false], ['gap', 260_000, false], ['gap', 200_000, true], ['start', 120_000, true]]) {
    const hole = mode === 'gap' ? Math.round(n * 0.25) : undefined, tape = mode === 'gap' ? n - hole - 3000 : 0;
    const s = backfillScenario({ key: K, fromUs: FROM, n, tape, hole, historyFrom: mode === 'gap' ? tape - 2000 : 0, id: 9 });
    let k = 0; const withId = l => (ids ? [...l, 'I' + (k++ % Math.floor(n * 0.9))] : l); // some ids repeat
    const ops = [{ session: FROM + 3600e6 }, ...linesOf(s.live).map(l => ({ line: withId(l) })), { open: 9 }, ...linesOf(s.during).map(l => ({ line: withId(l) })), ...linesOf(s.history).map(l => ({ line: l })), { merge: 9, rp: 0 }];
    const a = new ReferenceMarket(K), b = new Market(K, V3_OFF); a.source = b.source = 'rithmic';
    for (const op of ops) { await run(a, op, false); if (op.merge === undefined) await run(b, op, true); }
    let profile = null; b.mergeProfile = p => { profile = p; };
    assert.ok(b.mergeSize(9) >= MERGE_PIECES_FROM);
    await b.mergeHistoryAsync(9, 0, { budgetMs: 5 });
    assert.equal(state(b), state(a), mode + ' ' + n + (ids ? ' with ids' : ''));
    assert.ok(profile.pieces >= 3 && profile.longestMs < 250, JSON.stringify(profile));
    assert.ok(b.historyLast.inserted > n * 0.2, JSON.stringify(b.historyLast));
  }
});

test('a window that received a non-plain row (fractional size) keeps the earlier rows and merge; others are columnar', async () => {
  const m = new Market(K, V3_OFF); m.source = 'rithmic'; m.openHistoryWindow(0, 1); m.openHistoryWindow(0, 2);
  m.apply(['T', K, 'H', FROM + 1, 6000, 2, 'B', '', '', '', FROM + 2, 0, 0, 1]);
  m.apply(['T', K, 'H', FROM + 1, 6000, 2, 'B', '', '', '', FROM + 2, 0, 0, 2]);
  m.apply(['T', K, 'H', FROM + 3, 6000, 1.5, 'B', '', '', '', FROM + 4, 0, 0, 2]);
  assert.ok(m.historyWindows.get(1).rows instanceof HistoryRows);
  assert.ok(Array.isArray(m.historyWindows.get(2).rows));
  assert.deepEqual(m.historyWindows.get(2).rows, [[FROM + 1, 24000, 2, 1, 1], [FROM + 3, 24000, 1.5, 1, 1]]);
});

test('a market changed during a merge in pieces (a caller that did not hold its lines) is planned again: the result is the reference with that line first', async () => {
  const s = backfillScenario({ key: K, fromUs: FROM, n: 90_000, tape: 60_000, hole: 27_000, historyFrom: 59_000, id: 4 });
  const prefix = [...linesOf(s.live).map(l => ({ line: l })), { open: 4 }, ...linesOf(s.during).map(l => ({ line: l })), ...linesOf(s.history).map(l => ({ line: l }))];
  const extra = ['T', K, 'U', FROM + 86400e6, 6001, 3, 'B', '', '', '', FROM + 86400e6, 0, 0, 0];
  const a = new ReferenceMarket(K), b = new Market(K, V3_OFF); a.source = b.source = 'rithmic';
  for (const op of prefix) { await run(a, op, false); await run(b, op, false); }
  a.apply(extra); a.mergeHistory(4, 0);
  let turns = 0;
  await b.mergeHistoryAsync(4, 0, { budgetMs: 0, turn: async () => { if (++turns === 3) b.apply(extra); } });
  assert.equal(state(b), state(a));
});

/** 9774f8b's DeskService.replayLine, verbatim, for the reference market (resnapshot has no client to mark here). */
function referenceReplayLine(market) {
  return line => {
    if (line[0] === 'HTO') { market.historyMarker(line[4]); return; }
    if (line[0] === 'HTE') { market.mergeHistory(line[1], line[3]); return; }
    if (line[0] === 'HTF') { market.abandonHistory(line[2]); return; }
    if (line[0] === 'GAP') market.historyPoint();
    if (line[0] === 'TX' || line[0] === 'TR') { market.apply(line); return; }
    if (line[0] === 'REF') { const ref = refFields(line[3] || []); if (line[2] === 0 && ref.symbol === market.inst.symbol) market.setReference({ ...ref, tick: market.inst.tickSize }); return; }
    if (line[0] === 'INC') { market.historyPoint(); const rows = (line[4] || []).filter(r => r[4] > 0); if (rows.length) market.inst = { ...market.inst, tickSize: Math.min(...rows.map(r => r[4])), priceDecimals: decimalsFor(Math.min(...rows.map(r => r[4]))) }; return; }
    market.apply(line);
  };
}

test('replay (service.mjs replayLine): a recorded day whose desk-restart back-fill is merged in pieces ends in the same state as the 9774f8b engine', async t => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-backfill-eq-')), root = join(runtime, 'live-store'), DAY = '2026-10-12', day = Date.parse(DAY + 'T00:00:00Z') * 1000;
  try {
    await recordSyntheticDay(root, { key: K, fromUs: day + 13 * 3600e6, spanUs: 3 * 3600e6, lines: 520_000, restarts: [day + 14.5 * 3600e6], flushEvery: 100_000 });
    // The reference: the same ReplaySession driving 9774f8b's Market with 9774f8b's replayLine (buildReplay's wiring).
    const session = new ReplaySession({ root, source: 'rithmic', keys: [K], fromUs: day, toUs: day + 86400e6 - 1 });
    await session.open();
    const ref = new ReferenceMarket(K, { depth: true, mbo: true }); ref.source = 'rithmic'; ref.sessionStart = session.firstUs; ref.useReplayTime();
    ref.correctionSupport = 'replay of rithmic: ' + CORRECTION_SUPPORT.rithmic;
    let mergeRows = 0; const apply = referenceReplayLine(ref);
    session.onLine((key, line, fast, receiveUs) => { ref.replayTime(receiveUs); if (line[0] === 'HTE') mergeRows = ref.historyWindowFor(line[1]).rows.length + ref.tape.length + ' (' + ref.historyWindowFor(line[1]).rows.length + ' rows)'; apply(line); });
    session.onGrid(ms => { ref.replayTime(ms * 1000); ref.sampleHeat(ms); });
    await session.advance(day + 86400e6 - 1, true); session.close();
    assert.ok(parseInt(mergeRows) >= MERGE_PIECES_FROM, 'the back-fill merge is large enough to run in pieces: ' + mergeRows);
    t.diagnostic('back-fill merge: window rows + tape rows = ' + mergeRows);
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); desk.settings.replayKeyframes = false; desk.settings.signals = { corrections: false };
    const o = await desk.openReplay({ day: DAY, source: 'rithmic', key: K });
    let pieces = 0; const market = desk.markets.get(o.id); market.mergeProfile = p => { pieces = p.pieces; };
    await desk.controlReplay({ id: o.id, action: 'seek', value: day + 86400e6 - 1 });
    assert.ok(pieces > 1, 'merged in pieces: ' + pieces);
    const mine = JSON.parse(noCoarseSpeed(noImageMarks(market.stateDigest()))), theirs = JSON.parse(noCoarseSpeed(ref.stateDigest()));
    for (const k of Object.keys(theirs)) assert.equal(JSON.stringify(mine[k]), JSON.stringify(theirs[k]), 'digest part ' + k);
    assert.equal(noCoarseSpeed(noImageMarks(market.stateDigest())), noCoarseSpeed(ref.stateDigest()));
    // The coarse book speed follows engine v14's rule: the mean of the fine columns with t in (t − 2 s, t].
    const heat = JSON.parse(market.stateDigest()).snap?.heat, fine = heat?.fine || [];
    let checkedCoarse = 0;
    for (const c of heat?.coarse || []) {
      const w = fine.filter(f => f.t > c.t - market.coarse.res && f.t <= c.t && f.e != null);
      if (!w.length || w.length < market.coarse.res / market.fine.res) continue; // fine columns trimmed away or not all kept
      assert.equal(c.e, Math.round(w.reduce((x, f) => x + f.e, 0) / w.length), 'coarse book speed at ' + c.t); checkedCoarse++;
    }
    t.diagnostic('coarse book speeds checked against the fine columns: ' + checkedCoarse);
    assert.equal(market.tape.length, ref.tape.length);
    for (const r of desk.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; await r.keyframeWrite; r.session.close(); }
    await desk.replayWrites;
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a state saved before the fix (durable replay checkpoint format 2: window rows as arrays, no trade-id list) restores to the current shapes and continues identically', async () => {
  const ops = randomDay(4242).filter(op => op.abandon === undefined);
  const cut = ops.findIndex((op, i) => i > ops.length / 3 && op.line?.[2] === 'H'); // inside an open window
  assert.ok(cut > 0);
  const a = new ReferenceMarket(K), b = new Market(K, V3_OFF); a.source = b.source = 'rithmic';
  for (const op of ops.slice(0, cut)) { await run(a, op, false); await run(b, op, false); }
  const saved = b.checkpoint().value; // as written before October 21:
  for (const w of saved.historyWindows.values()) w.rows = w.rows.toArray();
  delete saved.tradeIdIndex; delete saved.tradeIdKeys;
  const c = Market.restore(saved);
  assert.ok([...c.historyWindows.values()].every(w => w.rows instanceof HistoryRows) && c.historyWindows.size > 0);
  assert.deepEqual([...c.tradeIdIndex], [...c.tradeIdIndex].sort((x, y) => x - y));
  for (const [i, op] of ops.slice(cut).entries()) { await run(a, op, false); await run(c, op, i % 2 === 0); }
  assert.equal(state(c), state(a));
});
