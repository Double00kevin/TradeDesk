// Correctness fixes from the 2026-10-10 checklist audit, checked against hand-worked values:
// unknown-side volume stays separate, session profiles restart at each session open,
// US equity sessions, one value-area definition, MBP order counts, replay REF/INC handling
// and journal unknowns / repeat imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { Market } from '../server/desk/market.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { sessionStart, rthWindow, SessionTracker } from '../src/core/session.mjs';
import { mergeExecutions } from '../src/core/executions.mjs';
import { mkdtemp, readFile, writeFile, readdir, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { MarketStore } = await import('../src/desk/store.ts');
const { finishProfile } = await import('../src/desk/studies.ts');
const { roundTrips, journalStats, toExecutions, parseCsv, byCurrency } = await import('../src/desk/journal.ts');

const us = iso => Date.parse(iso) * 1000;
// Trade line as the bridge sends it: T, seq, condition/back-fill code, exchange time µs, price, size, aggressor (B/S/''), ...
const T = (timeIso, price, size, side) => ['T', 0, '', us(timeIso), price, size, side, '', '', '', us(timeIso)];
function mirror(market) { const store = new MarketStore('rithmic|' + market.key); store.snapshot(market.snapshot()); market.flushedTrades = market.tape.length; return store; }

test('value area: one definition — two prices at a time from the POC, unknown side counted', () => {
  // Ticks 0..3 volumes 10, 40, 20, 10 (total 80, 70% = 56). POC = 1 (40).
  // Above pair (2,3) = 30 vs below (0) = 10 → add 2–3 → inside 70 ≥ 56 → VAL 1, VAH 3.
  const rows = new Map([[0, [10, 0, 0]], [1, [0, 40, 0]], [2, [5, 15, 0]], [3, [0, 0, 10]]]);
  const p = finishProfile(rows, 80);
  assert.deepEqual([p.poc, p.val, p.vah, p.max], [1, 1, 3, 40]);
  // POC tie → lower price; volume with no aggressor counts toward volume.
  const tie = finishProfile(new Map([[5, [0, 0, 20]], [6, [5, 0, 0]], [7, [20, 0, 0]]]), 45);
  assert.equal(tie.poc, 5);
});

test('unknown-side prints stay separate in the session profile; delta ignores them', () => {
  const m = new Market('CME:ESZ6');
  for (const line of [T('2026-10-07T14:00:00Z', 6500, 3, 'B'), T('2026-10-07T14:00:01Z', 6500, 4, ''), T('2026-10-07T14:00:02Z', 6500.25, 2, 'S')]) m.apply(line);
  const s = mirror(m), t0 = m.tick(6500), t1 = m.tick(6500.25);
  assert.deepEqual(s.profile.get(t0), [0, 3, 4]);   // [sell, buy, no aggressor]
  assert.deepEqual(s.profile.get(t1), [2, 0, 0]);
  assert.deepEqual([s.session.volume, s.session.buy, s.session.sell, s.session.unknown], [9, 3, 2, 4]);
  assert.equal(s.session.buy - s.session.sell, 1);   // delta = 3 − 2; the 4 unknown are not a side
  const summary = m.summary();
  assert.deepEqual([summary.volume, summary.buy, summary.sell, summary.unknown], [9, 3, 2, 4]);
});

test('session rollover: server totals and client profile restart at the CME 17:00 CT open', () => {
  // 2026-10-07 is a Wednesday, CDT (UTC−5): 16:30 CT = 21:30Z (session opened 10-06 22:00Z);
  // 17:05 CT = 22:05Z is in the next session (opened 10-07 22:00Z).
  const m = new Market('CME:ESZ6');
  m.apply(T('2026-10-07T21:30:00Z', 6500, 5, 'B'));
  const s = mirror(m);
  assert.equal(s.sessionStart, us('2026-10-06T22:00:00Z'));
  m.apply(T('2026-10-07T22:05:00Z', 6510, 2, 'S'));
  const out = m.flush(); s.tick(out);
  assert.equal(out.sessionStart, us('2026-10-07T22:00:00Z'));
  assert.equal(s.sessionStart, us('2026-10-07T22:00:00Z'));
  assert.deepEqual([...s.profile.entries()], [[m.tick(6510), [2, 0, 0]]]); // the 16:30 print is no longer in the session profile
  assert.deepEqual([s.session.volume, s.session.open, s.session.high, s.session.low], [2, m.tick(6510), m.tick(6510), m.tick(6510)]);
  const sum = m.summary();
  assert.deepEqual([sum.volume, sum.buy, sum.sell, sum.trades, sum.vwap], [2, 0, 2, 1, m.tick(6510)]);
  assert.equal(s.tape.length, 2); // the tape (charts) keeps both prints
});

test('US equities: pre-market 04:00 New York session open, RTH 09:30–16:00, weekend fallback', () => {
  // Wed 2026-10-07 09:00 EDT (13:00Z) → session opened 04:00 EDT = 08:00Z.
  assert.equal(sessionStart('US', Date.parse('2026-10-07T13:00:00Z')), Date.parse('2026-10-07T08:00:00Z'));
  assert.deepEqual(rthWindow('US', Date.parse('2026-10-07T15:00:00Z')), [Date.parse('2026-10-07T13:30:00Z'), Date.parse('2026-10-07T20:00:00Z')]);
  // Saturday → Friday's session.
  assert.equal(sessionStart('US', Date.parse('2026-10-10T15:00:00Z')), Date.parse('2026-10-09T08:00:00Z'));
  // 03:59 EDT Thursday still belongs to Wednesday's session.
  assert.equal(sessionStart('US', Date.parse('2026-10-08T07:59:00Z')), Date.parse('2026-10-07T08:00:00Z'));
  const tr = new SessionTracker('US');
  assert.equal(tr.update(Date.parse('2026-10-07T19:59:00Z')), false); // first call establishes the session
  assert.equal(tr.update(Date.parse('2026-10-08T07:59:00Z')), false);
  assert.equal(tr.update(Date.parse('2026-10-08T08:00:00Z')), true);
  assert.equal(tr.update(Date.parse('2026-10-08T07:00:00Z')), false); // an earlier print never moves it back
});

test('MBP order counts reach the client store (orders column without MBO)', () => {
  const m = new Market('CME:ESZ6'); const s = mirror(m);
  m.apply(['Q', 0, 'B', 6500, 12, 7]); m.apply(['Q', 0, 'A', 6500.25, 9, 0]); // ask reports no count
  s.tick(m.flush());
  assert.equal(s.bids.get(m.tick(6500)), 12); assert.equal(s.bidsN.get(m.tick(6500)), 7);
  assert.equal(s.asksN.has(m.tick(6500.25)), false); // 0 = not reported, never shown as a count
  m.apply(['Q', 0, 'B', 6500, 0, 0]); s.tick(m.flush());
  assert.equal(s.bidsN.has(m.tick(6500)), false);
  assert.deepEqual(mirror(m).bidsN.size, 0);
});

test('replay: the line handler used after a backward seek applies INC (price increment) like the first open', () => {
  const m = new Market('CME:ESZ6');
  const handle = DeskService.prototype.replayLine.call({ resnapshot() {} }, m, false);
  handle(['INC', 0, 'CME', 'ESZ6', [[null, null, null, null, 0.05], [null, null, null, null, 0.25]]]);
  assert.equal(m.inst.tickSize, 0.05); assert.equal(m.inst.priceDecimals, 2);
  handle(T('2026-10-07T14:00:00Z', 6500.05, 1, 'B'));
  assert.equal(m.tape.length, 1);
});

test('journal: unknown multiplier and missing commissions are explicit; re-import adds nothing twice', () => {
  // No commission column; ZZZ is not a known product (multiplier unknown).
  const csv = 'Symbol,Side,Qty,Price,Time\nESZ6,B,1,6500,2026-10-08 14:00:00\nESZ6,S,1,6502,2026-10-08 14:05:00\nZZZ,B,10,5,2026-10-08 14:00:00\nZZZ,S,10,6,2026-10-08 14:10:00\n';
  const { executions } = toExecutions(parseCsv(csv), 'UTC');
  assert.equal(executions[0].commission, null);
  const trips = roundTrips(executions), es = trips.find(t => t.symbol === 'ESZ6'), zzz = trips.find(t => t.symbol === 'ZZZ');
  assert.deepEqual([es.pnl, es.commission, es.net], [100, null, null]); // 2 points × $50; commission not reported
  assert.deepEqual([zzz.points, zzz.pnl, zzz.net], [1, null, null]);
  const st = journalStats(trips);
  assert.deepEqual([st.basis, st.included, st.withheld, st.commissionUnknown, st.net], ['gross', 1, 1, 1, 100]);
  // Repeat import: nothing added; two genuinely identical fills inside one file are both kept.
  const first = mergeExecutions([], executions);
  assert.deepEqual([first.added, first.duplicates], [4, 0]);
  const again = mergeExecutions(first.executions, executions);
  assert.deepEqual([again.added, again.duplicates, again.executions.length], [0, 4, 4]);
  const twin = { time: 1, symbol: 'ESZ6', side: 1, qty: 1, price: 6500, commission: null };
  const pair = mergeExecutions([], [twin, { ...twin }]);
  assert.deepEqual([pair.added, pair.executions.length], [2, 2]);
  const pairAgain = mergeExecutions(pair.executions, [twin, { ...twin }, { ...twin }]);
  assert.deepEqual([pairAgain.added, pairAgain.duplicates], [1, 2]); // a third identical fill is new
});

test('session evidence: a provider value is current only when its own timestamp is in the current session', () => {
  // Session A opened 2026-10-06 22:00Z; session B opens 2026-10-07 22:00Z (17:00 CDT).
  const m = new Market('CME:ESZ6'), tk = p => m.tick(p);
  m.apply(T('2026-10-07T21:30:00Z', 6500, 5, 'B'));
  const tA = us('2026-10-07T21:29:00Z');
  m.apply(['OP', 'CME:ESZ6', 6490, tA, 'U']); m.apply(['HI', 'CME:ESZ6', 6600, tA, 'U']); m.apply(['LO', 'CME:ESZ6', 6400, tA, 'U']); m.apply(['TV', 'CME:ESZ6', 500, tA, 'U']);
  assert.deepEqual([m.stats.open, m.stats.high, m.stats.low, m.stats.exchangeVolume], [tk(6490), tk(6600), tk(6400), 500]);
  // A value with no provider timestamp has no session evidence: received now, still not shown as current.
  m.apply(['CL', 'CME:ESZ6', 6495, 0, 'I']);
  assert.equal(m.stats.close, null); assert.ok(m.stats.notCurrent.includes('close'));
  // First print of session B: every session-A value stops being current; the summary falls back to B's prints.
  m.apply(T('2026-10-07T22:05:00Z', 6510, 2, 'S'));
  assert.deepEqual([m.stats.open, m.stats.high, m.stats.low, m.stats.exchangeVolume], [null, null, null, null]);
  assert.deepEqual(m.stats.notCurrent.sort(), ['close', 'exchangeVolume', 'high', 'low', 'open']);
  const sum = m.summary();
  assert.deepEqual([sum.open, sum.high, sum.low, sum.volume], [tk(6510), tk(6510), tk(6510), 2]);
  assert.equal(m.snapshot().stats.exchangeVolume, null);
  // A late session-A value received after the rollover is still not current.
  m.apply(['HI', 'CME:ESZ6', 6650, us('2026-10-07T21:59:00Z'), 'U']);
  assert.equal(m.stats.high, null);
  // A session-B value is current.
  m.apply(['OP', 'CME:ESZ6', 6511, us('2026-10-07T22:00:00Z'), 'U']);
  assert.equal(m.stats.open, tk(6511)); assert.equal(m.summary().open, tk(6511));
});

test('level-1 minute volume counts only minutes inside the current session', () => {
  const m = new Market('US:QQQ');
  // US session opens 04:00 New York (08:00Z in October). Minutes from the previous day are excluded.
  m.apply(['LP', 'US:QQQ', 500, us('2026-10-07T14:00:00Z')]);
  m.apply(['MB', 'US:QQQ', us('2026-10-06T19:59:00Z'), 0, 0, 0, 0, 900]);
  m.apply(['MB', 'US:QQQ', us('2026-10-07T13:30:00Z'), 0, 0, 0, 0, 100]);
  m.apply(['MB', 'US:QQQ', us('2026-10-07T13:31:00Z'), 0, 0, 0, 0, 40]);
  assert.deepEqual([m.stats.exchangeVolume, m.stats.exchangeVolumeSource], [140, 'minute bars']);
});

async function journalRuntime() { return mkdtemp(join(tmpdir(), 'td-journal-')); }
const fill = (time, price) => ({ time, symbol: 'ESZ6', side: 1, qty: 1, price, commission: 0 });
async function save(runtime, rid, executions, mode) {
  const replies = []; await DeskService.prototype.clientMessage.call({ runtime }, { send: r => replies.push(r) }, JSON.stringify({ op: 'journal-save', rid, executions, file: 'f' + rid + '.csv', mode }));
  return replies[0];
}

test('journal store: first import with no journal file works', async () => {
  const runtime = await journalRuntime();
  const r = await save(runtime, 1, [fill(1, 6500), fill(2, 6501)]);
  assert.deepEqual([r.ok, r.count, r.added, r.duplicates], [true, 2, 2, 0]);
  const saved = JSON.parse(await readFile(join(runtime, 'desk', 'journal.json'), 'utf8'));
  assert.equal(saved.executions.length, 2); assert.equal(saved.imports.length, 1);
});

test('journal store: a damaged journal is preserved byte-for-byte and the save is rejected', async () => {
  const runtime = await journalRuntime(); await mkdir(join(runtime, 'desk'), { recursive: true });
  const path = join(runtime, 'desk', 'journal.json'), damaged = '{"executions": [ {"time": 1, ';
  await writeFile(path, damaged);
  const r = await save(runtime, 1, [fill(5, 6500)]);
  assert.equal(r.ok, false); assert.match(r.error, /damaged/);
  assert.equal(await readFile(path, 'utf8'), damaged);
  const g = []; await DeskService.prototype.clientMessage.call({ runtime }, { send: x => g.push(x) }, JSON.stringify({ op: 'journal-get', rid: 9 }));
  assert.equal(g[0].ok, false); // a damaged journal is reported, never shown as empty
  // Wrong shape is also refused.
  await writeFile(path, '{"version":2}');
  assert.equal((await save(runtime, 2, [fill(6, 6500)])).ok, false);
  assert.equal(await readFile(path, 'utf8'), '{"version":2}');
});

test('journal store: concurrent imports all succeed and every distinct fill survives (repeated)', async () => {
  for (let trial = 0; trial < 5; trial++) {
    const runtime = await journalRuntime();
    assert.equal((await save(runtime, 1, [fill(1, 6500)])).ok, true);
    // Two simultaneous imports (GPT's reproduction), then six at once.
    const two = await Promise.all([save(runtime, 2, [fill(2, 6502)]), save(runtime, 3, [fill(3, 6503)])]);
    assert.deepEqual(two.map(r => [r.ok, r.added]), [[true, 1], [true, 1]]);
    const six = await Promise.all([4, 5, 6, 7, 8, 9].map(n => save(runtime, n, [fill(n, 6500 + n), fill(n, 6500 + n)])));
    assert.ok(six.every(r => r.ok === true && r.added === 2));
    const saved = JSON.parse(await readFile(join(runtime, 'desk', 'journal.json'), 'utf8'));
    assert.equal(saved.executions.length, 3 + 12);
    assert.deepEqual([...new Set(saved.executions.map(e => e.time))].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(saved.imports.length, 9);
    assert.deepEqual((await readdir(join(runtime, 'desk'))).filter(n => n.endsWith('.tmp')), []); // no temporary files left
  }
});

test('journal currency: amounts are never added across currencies; unknown currency is never assigned', () => {
  const e = (symbol, side, price, time) => ({ symbol, side, price, time, qty: 1, commission: 0 });
  const trades = roundTrips([e('ESZ6', 1, 6500, 1), e('ESZ6', -1, 6501, 2), e('FDAXZ6', 1, 20000, 3), e('FDAXZ6', -1, 20001, 4), e('ZZZ', 1, 5, 5), e('ZZZ', -1, 6, 6)]);
  assert.deepEqual(trades.map(t => [t.symbol, t.currency, t.pnl]), [['ESZ6', 'USD', 50], ['FDAXZ6', 'EUR', 25], ['ZZZ', null, null]]);
  const mixed = journalStats(trades);
  assert.deepEqual([mixed.basis, mixed.net, mixed.gross, mixed.commission, mixed.included, mixed.currencies], ['mixed-currency', null, null, null, 0, ['EUR', 'USD']]); // no 75, and no fake 0
  const { groups, unknown } = byCurrency(trades);
  assert.deepEqual([...groups.keys()].sort(), ['EUR', 'USD']); assert.deepEqual(unknown.map(t => t.symbol), ['ZZZ']);
  const usd = journalStats(groups.get('USD'), (ms, t) => t.exchange === 'CME' ? 9 : null), eur = journalStats(groups.get('EUR'), () => null);
  assert.deepEqual([usd.basis, usd.currency, usd.net, usd.byHour[9]], ['net', 'USD', 50, 50]);
  assert.deepEqual([eur.currency, eur.net, eur.hourUnknown], ['EUR', 25, 1]);
});

test('session evidence: provider values received before the first print are published once that print establishes the session', () => {
  // GPT's reproduction: OP/HI/LO/TV stamped 13:59Z, first print 14:00Z (same CME session, opened 10-06 22:00Z).
  const refs = m => { const t = us('2026-10-07T13:59:00Z'); m.apply(['OP', 'CME:ESZ6', 6500, t, 'I']); m.apply(['HI', 'CME:ESZ6', 6600, t, 'I']); m.apply(['LO', 'CME:ESZ6', 6400, t, 'I']); m.apply(['TV', 'CME:ESZ6', 500, t, 'I']); };
  const check = (m, label) => {
    m.apply(T('2026-10-07T14:00:00Z', 6505, 1, 'B'));
    assert.deepEqual([m.stats.open, m.stats.high, m.stats.low, m.stats.exchangeVolume], [m.tick(6500), m.tick(6600), m.tick(6400), 500], label);
    assert.deepEqual(m.stats.notCurrent, [], label);
    const s = m.summary(); assert.deepEqual([s.open, s.high, s.low], [m.tick(6500), m.tick(6600), m.tick(6400)], label);
    assert.equal(m.sessionStart, us('2026-10-06T22:00:00Z'), label);
  };
  const fresh = new Market('CME:ESZ6'); refs(fresh); check(fresh, 'new market');
  const replay = new Market('CME:ESZ6'); replay.sessionStart = us('2026-10-07T13:58:30Z'); refs(replay); // replay seeds sessionStart = firstUs
  assert.equal(replay.stats.open, null); // before any print the seed is not a session boundary: not yet current
  check(replay, 'replay seed');
  // Level-1 (Schwab) market: the first last-price print (LP) establishes the US session the same way.
  const q = new Market('US:QQQ'), t = us('2026-10-07T13:59:00Z');
  q.apply(['OP', 'US:QQQ', 500, t, 'I']); q.apply(['TV', 'US:QQQ', 1000, t, 'U']);
  q.apply(['LP', 'US:QQQ', 501, us('2026-10-07T14:00:00Z')]);
  assert.deepEqual([q.stats.open, q.stats.exchangeVolume], [q.tick(500), 1000]);
  // A reference from the previous session received before the first print stays not current.
  const old = new Market('CME:ESZ6'); old.apply(['HI', 'CME:ESZ6', 6700, us('2026-10-06T21:00:00Z'), 'I']);
  old.apply(T('2026-10-07T14:00:00Z', 6505, 1, 'B'));
  assert.equal(old.stats.high, null); assert.deepEqual(old.stats.notCurrent, ['high']);
});
