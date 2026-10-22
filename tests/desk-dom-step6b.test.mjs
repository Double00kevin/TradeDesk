// DOM step 6b (F11.01–F11.06, DOM catalog variants, unknown colour): rules in docs/DOM.md. Every expected value below is
// worked by hand in the comments from the inputs written here, not taken from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';

const dom = await import('../src/desk/dom.ts');
const { MarketStore, Stores } = await import('../src/desk/store.ts');
const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, description: 'E-mini S&P', type: 'future', currency: 'USD', pointValue: 50, display: '', root: 'ES', source: 'sim' };
/** A tape from [iso time, tick, size, side, flags?] rows. */
function tapeOf(rows) { const t = new Tape(64); for (const [iso, tick, size, side, flags = 0] of rows) t.push(us(iso), tick, size, side, flags); return t; }

test('F11.01 spread in ticks and price units; locked, crossed, one-sided; BBO ≠ book', () => {
  // ES: bid 20000 ask 20001 → 1 tick = 0.25; bid = ask → locked 0; bid 20002 > ask 20001 → crossed −1 tick = −0.25.
  assert.deepEqual(dom.spreadInfo({ bid: 20000, ask: 20001 }, 0.25), { ticks: 1, price: 0.25, state: 'normal', text: '1 tick (0.25)', mismatch: false });
  assert.equal(dom.spreadInfo({ bid: 20000, ask: 20000 }, 0.25).text, 'locked 0 ticks (0)');
  assert.equal(dom.spreadInfo({ bid: 20002, ask: 20001 }, 0.25).text, 'crossed -1 tick (-0.25)');
  // ZN tick 1/64 = 0.015625: 2 ticks = 0.03125 (no rounding to the display decimals).
  assert.equal(dom.spreadInfo({ bid: 7000, ask: 7002 }, 0.015625).text, '2 ticks (0.03125)');
  assert.equal(dom.spreadInfo({ bid: 7000, ask: null }, 0.25).text, 'one-sided');
  assert.equal(dom.spreadInfo({ bid: null, ask: null }, 0.25).text, '—');
  // The book's own best bid 19999 differs from the BBO's 20000.
  assert.equal(dom.spreadInfo({ bid: 20000, ask: 20001 }, 0.25, { bid: 19999, ask: 20001 }).mismatch, true);
});

/** MBP bids 100:5 (2 orders), 99:7 (count not reported), 98:2; asks 101:4 (1), 102:6. MBO bids 100:3, 97:9, 95:1; asks 101:4, 104:2. */
const book = () => ({ bids: new Map([[100, 5], [99, 7], [98, 2]]), asks: new Map([[101, 4], [102, 6]]), bidsN: new Map([[100, 2], [98, 1]]), asksN: new Map([[101, 1]]),
  mboBid: new Map([[100, 3], [97, 9], [95, 1]]), mboAsk: new Map([[101, 4], [104, 2]]), mboBidN: new Map([[100, 1], [97, 2], [95, 1]]), mboAskN: new Map([[101, 1], [104, 1]]) });

test('F11.01/F11.02 coverage and book source: MBP inside the published depth, MBO beyond, MBP only, MBO only and its fallback', () => {
  const b = book(), r = dom.mbpRange(b);
  assert.deepEqual(r, { lowBid: 98, highAsk: 102, bestBid: 100, bestAsk: 101 });
  const auto = dom.bookSource('auto', 'ready'), at = (side, k, src) => { const x = dom.levelAt(side, k, b, src, r); return [x.size, x.orders, x.covered, x.from]; };
  // Auto: 99 inside MBP (7, count not reported → 0); 97 below the lowest MBP bid → MBO 9 (2 orders); 96 → MBO, a real zero; asks 103 (above 102) MBO zero, 104 MBO 2.
  assert.deepEqual([at(0, 99, auto), at(0, 97, auto), at(0, 96, auto), at(1, 103, auto), at(1, 104, auto), at(1, 102, auto)],
    [[7, 0, true, 'mbp'], [9, 2, true, 'mbo'], [0, 0, true, 'mbo'], [0, 0, true, 'mbo'], [2, 1, true, 'mbo'], [6, 0, true, 'mbp']]);
  // MBP only: 97 is not covered (no value, not zero); the bid side above the best bid is a covered zero.
  const mbp = dom.bookSource('mbp', 'ready');
  assert.deepEqual([at(0, 97, mbp), at(0, 101, mbp), at(0, 100, mbp)], [[0, 0, false, null], [0, 0, true, 'mbp'], [5, 2, true, 'mbp']]);
  // MBO only (ready): 100 → 3 individual orders' total (implied excluded), 99 → 0.
  const mbo = dom.bookSource('mbo', 'ready');
  assert.deepEqual([at(0, 100, mbo), at(0, 99, mbo)], [[3, 1, true, 'mbo'], [0, 0, true, 'mbo']]);
  // MBO only while MBO is rebuilding → MBP, stated.
  const fb = dom.bookSource('mbo', 'rebuilding'); assert.deepEqual([fb.mbp, fb.mbo, fb.fallback], [true, false, 'MBO rebuilding — showing MBP']);
  // Coverage line: 3×2 MBP levels 98–102; MBO beyond: bids 97, 95 and ask 104 = 3 levels.
  const inst = { exchange: 'CME', tickSize: 0.25 }, fmt = k => (k * 0.25).toFixed(2);
  assert.equal(dom.coverage(b, auto, inst, 'rithmic', fmt).text, 'CME via rithmic · tick 0.25 · MBP 3×2 levels (24.50–25.50) · MBO beyond 3 levels');
  assert.equal(dom.coverage(b, mbp, inst, 'rithmic', fmt).text, 'CME via rithmic · tick 0.25 · MBP 3×2 levels (24.50–25.50) · beyond: not covered');
  assert.equal(dom.coverage(b, mbo, inst, 'rithmic', fmt).text, 'CME via rithmic · tick 0.25 · MBO 5 levels (implied excluded)');
  assert.equal(dom.coverage(b, fb, inst, 'rithmic', fmt).text, 'CME via rithmic · tick 0.25 · MBP 3×2 levels (24.50–25.50) · beyond: not covered · MBO rebuilding — showing MBP');
});

test('F11.02 minimum order size: Σ and count of orders ≥ N; size not supplied shown "?" and left out of the sum', () => {
  // Orders 5, 1, 12, size not supplied (0), 3; minimum 3 → 5 + 12 + 3 = 20 in 3 orders, 1 unknown.
  assert.deepEqual(dom.filterOrders([{ size: 5 }, { size: 1 }, { size: 12 }, { size: 0 }, { size: 3 }], 3), { size: 20, count: 3, unknown: 1, partial: true, text: '3+?1' });
  assert.deepEqual(dom.filterOrders([{ size: 2 }], 3), { size: 0, count: 0, unknown: 0, partial: false, text: '0' });
});

// t1 100 B2 · t2 100 S3 · t3 101 no side 4 · t4 100 B5 cancelled · t5 101 S1 · t6 102 price-only (size 0)
const T = '2026-10-07T14:00:0';
const flowTape = () => tapeOf([[T + '1Z', 100, 2, 1], [T + '2Z', 100, 3, -1], [T + '3Z', 101, 4, 0], [T + '4Z', 100, 5, 1, FLAG.CANCELLED], [T + '5Z', 101, 1, -1], [T + '6Z', 102, 0, 0, FLAG.PRICE_ONLY]]);

test('traded since a time: cancelled and price-only prints count for nothing; no side kept apart; incremental equals fresh', () => {
  const t = flowTape();
  // From t2: 100 → sold 3 (last 3); 101 → sold 1, no side 4, last 1. The cancelled 5 at 100 and the size-0 print are left out.
  const r = dom.tradedRows(t, us(T + '2Z'));
  assert.deepEqual([...r.rows].sort((a, b) => a[0] - b[0]), [[100, [3, 0, 0, 3]], [101, [1, 0, 4, 1]]]); assert.equal(r.lastTick, 101);
  // Incremental: the same tape grown print by print gives the fresh result at every length.
  const grown = new Tape(8), acc = new dom.TradedSince();
  for (let i = 0; i < t.length; i++) {
    grown.push(t.time[i], t.tick[i], t.size[i], t.side[i], t.flags[i]);
    assert.deepEqual([...acc.update(grown, us(T + '1Z'), 'k')].sort((a, b) => a[0] - b[0]), [...dom.tradedRows(grown, us(T + '1Z')).rows].sort((a, b) => a[0] - b[0]));
  }
  // A new key (a resnapshot after a correction) rebuilds from scratch: amend t1 to a sell → 100: sold 3 + 2.
  grown.amend(0, 100, 2, -1, FLAG.CORRECTED);
  assert.deepEqual(acc.update(grown, us(T + '1Z'), 'k2').get(100), [5, 0, 0, 3]);
});

test('F11.04 independent profiles: kinds, scopes (session, RTH segment, own reset), unknown apart; saved settings cleaned', () => {
  const t = flowTape(), rows = dom.tradedRows(t, us(T + '3Z')).rows;
  // From t3 (a profile reset at 14:00:03): 101 → sold 1, no side 4 → volume 5, delta −1 (?4), bid 1, ask 0, bid/ask 1×0.
  const v = k => dom.profileValue(k, rows.get(101));
  assert.deepEqual([v('volume'), v('delta'), v('bid'), v('ask'), v('bidask')], [{ value: 5, unknown: 4 }, { value: -1, unknown: 4 }, { value: 1, unknown: 4 }, { value: 0, unknown: 4 }, { value: 1, bid: 1, ask: 0, unknown: 4 }]);
  assert.equal(dom.profileValue('volume', rows.get(100)), null); // nothing at 100 after the reset
  // Scopes: session starts 2026-10-06 22:00Z (17:00 CDT); RTH opens 13:30Z (08:30 CDT).
  const S = us('2026-10-06T22:00:00Z'), p = (scope, resetUs = 0) => ({ id: 'p1', kind: 'volume', scope, resetUs });
  assert.equal(dom.profileFromUs(p('session'), S, 'CME', us('2026-10-07T14:00:00Z')), S);
  assert.equal(dom.profileFromUs(p('rth'), S, 'CME', us('2026-10-07T14:00:00Z')), us('2026-10-07T13:30:00Z'));
  assert.equal(dom.profileFromUs(p('rth'), S, 'CME', us('2026-10-07T13:00:00Z')), S); // overnight segment = from the session open
  assert.equal(dom.profileFromUs(p('reset'), S, 'CME', 0), S); // never reset: the session start
  assert.equal(dom.profileFromUs(p('reset', us(T + '3Z')), S, 'CME', 0), us(T + '3Z'));
  assert.deepEqual(dom.cleanProfiles([{ id: 'p7', kind: 'delta', scope: 'reset', resetUs: 5 }, { id: 'p7', kind: 'x', scope: 'y', resetUs: -1 }, null, 'z', {}, {}, {}]),
    [{ id: 'p7', kind: 'delta', scope: 'reset', resetUs: 5 }, { id: 'p2', kind: 'volume', scope: 'session', resetUs: 0 }, { id: 'p3', kind: 'volume', scope: 'session', resetUs: 0 }, { id: 'p4', kind: 'volume', scope: 'session', resetUs: 0 }]);
});

test('F11.05 prior close and open with source and reference time; price limits withheld; change in ticks, price, percent', () => {
  const S = us('2026-10-06T22:00:00Z'), session = { open: 20010, volume: 9, trades: 3, unknown: 0 };
  const ctx = (stats, tape = new Tape(4), sessionStartUs = S) => dom.instrumentContext({ exchange: 'CME', tape, sessionStartUs, stats, session });
  // Settlement dated 2026-10-06, before the trading date 2026-10-07 → prior settlement.
  let c = ctx({ settle: 19996, settleDate: '20261006', open: 20001 });
  assert.deepEqual([c.prior, c.open, c.tradingDate, c.limits], [{ tick: 19996, label: 'prior settlement 2026-10-06', source: 'settlement', timeUs: null }, { tick: 20001, label: 'session open (provider)', source: 'provider', timeUs: null }, '2026-10-07', 'price limits: not supplied by the feed']);
  // Dated the trading date itself → not a prior close; the previous session's last trade (Oct 6 15:59:58 CDT, session of Oct 5 17:00) is used; a
  // cancelled print after it is skipped. No provider open → the session's first trade.
  const prev = tapeOf([['2026-10-06T20:59:58Z', 19990, 1, 1], ['2026-10-06T20:59:59Z', 19999, 2, -1, FLAG.CANCELLED], ['2026-10-06T22:00:01Z', 20010, 1, 1]]);
  c = ctx({ settle: 20000, settleDate: '20261007' }, prev);
  assert.deepEqual([c.prior, c.priorNote, c.open.label], [{ tick: 19990, label: 'last trade of the previous session', source: 'tape', timeUs: us('2026-10-06T20:59:58Z') }, 'settlement dated 2026-10-07 is not before the trading date 2026-10-07 — not used', 'first trade of the session (loaded data)']);
  // Only a trade two sessions back (Oct 5 15:00 CDT, session of Oct 4 17:00) → no prior close; an undated settlement is not used either.
  c = ctx({ settle: 20000, settleDate: '' }, tapeOf([['2026-10-05T20:00:00Z', 19980, 1, 1]]));
  assert.equal(c.prior, null); assert.equal(c.priorNote, 'settlement without a date — not used; prior close not available (no dated settlement, no previous-session trades loaded)');
  // Monday: the session of Sunday Oct 11 17:00 CDT; the previous session is Friday's (opened Thursday 17:00) → its 15:59 trade; a Friday settlement before 2026-10-12.
  const mon = us('2026-10-11T22:00:00Z');
  assert.equal(ctx({}, tapeOf([['2026-10-09T20:59:00Z', 19970, 1, 1]]), mon).prior.tick, 19970);
  assert.equal(ctx({ settle: 19975, settleDate: '2026-10-09' }, new Tape(4), mon).prior.label, 'prior settlement 2026-10-09');
  // Change of row 20010 / 19990 from 20000 (5000.00): ±10 ticks, ±2.50, ±0.05 %.
  assert.deepEqual(['ticks', 'price', 'percent'].map(u => dom.changeFrom(20010, 20000, u, 0.25, 2)), ['+10', '+2.50', '+0.05%']);
  assert.deepEqual(['ticks', 'price', 'percent'].map(u => dom.changeFrom(19990, 20000, u, 0.25, 2)), ['−10', '−2.50', '−0.05%']);
  assert.equal(dom.changeFrom(5, 0, 'percent', 1, 0), null); // reference ≤ 0: no percent
});

test('F11.06 navigation policy: follow, recentre outside the middle half, scroll turns follow off, recentre', () => {
  const n = new dom.DomNav();
  // 40 rows, last 1000 → centre 1000, top 1020. Middle half: row index 10 … 29 → last 991 … 1010 keeps the view.
  assert.equal(n.place(1000, 40), 1020); assert.equal(n.place(1010, 40), 1020); assert.equal(n.place(991, 40), 1020);
  assert.equal(n.place(1011, 40), 1031); // row 9 → recentre on 1011
  assert.equal(n.place(990, 40), 1010); // from centre 1011: row 31 ≥ 30 → recentre on 990
  n.scroll(3); assert.deepEqual([n.center, n.follow], [993, false]);
  assert.equal(n.place(900, 40), 1013); // not following: the view stays
  n.recenter(); assert.equal(n.place(900, 40), 920);
  // 41 rows: top = centre + 20, quarter 10 → rows 10 … 30 keep the view.
  const m = new dom.DomNav(); m.place(500, 41); assert.equal(m.place(490, 41), 520); assert.equal(m.place(489, 41), 509);
});

test('F11.06 market hours and book state: stale only after 5 s of data clock while open; rebuilding and desync take precedence', () => {
  const at = iso => Date.parse(iso);
  // CME: Wed 10:00 CDT open; 16:30 CDT maintenance closed; Saturday closed; Sunday 17:30 CDT open; Friday 15:59 open, 16:00 closed.
  assert.deepEqual(['2026-10-07T15:00:00Z', '2026-10-07T21:30:00Z', '2026-10-10T15:00:00Z', '2026-10-11T22:30:00Z', '2026-10-09T20:59:00Z', '2026-10-09T21:00:00Z'].map(x => dom.marketOpen('CME', at(x))), [true, false, false, true, true, false]);
  // EUREX: 09:00 CEST open, 22:30 CEST closed, 01:30 CEST (Thursday) open.
  assert.deepEqual(['2026-10-07T07:00:00Z', '2026-10-07T20:30:00Z', '2026-10-07T23:30:00Z'].map(x => dom.marketOpen('EUREX', at(x))), [true, false, true]);
  const base = { bookState: 'ready', mboState: 'ready', desync: false, rebuilding: null, bookAtUs: 1e15 };
  assert.equal(dom.bookHealth(base, false, 1e15 + 5e6, true).state, 'live'); // exactly 5 s: not yet
  assert.deepEqual(dom.bookHealth(base, false, 1e15 + 5e6 + 1, true), { state: 'stale', text: 'stale — no book update for 5 s', grey: false, ageUs: 5e6 + 1 });
  assert.equal(dom.bookHealth(base, false, 1e15 + 60e6, false).state, 'live'); // market closed: quiet is not stale
  assert.equal(dom.bookHealth({ ...base, desync: true }, false, 1e15 + 60e6, true).text, 'rebuilding — update out of sequence, waiting for snapshot');
  assert.equal(dom.bookHealth({ ...base, rebuilding: 'feed gap (1)' }, false, 1e15, true).text, 'rebuilding — feed gap (1)');
  assert.equal(dom.bookHealth({ ...base, mboState: 'rebuilding' }, true, 1e15, true).text, 'rebuilding — order book (MBO)');
  assert.equal(dom.bookHealth({ ...base, mboState: 'rebuilding' }, false, 1e15, true).state, 'live'); // MBO not in use
  assert.deepEqual(dom.bookHealth({ ...base, bookState: 'empty' }, false, 1e15, true, 'price book refused (rp 13)').text, 'price book refused (rp 13)');
});

/** A snapshot message as the hub sends it (Tape.encode wire format). */
function snapshotMsg(tape, extra = {}) {
  return { inst: ES, source: 'sim', tapeLength: tape.length, tape: tape.encode(), tapeNotes: {}, book: { bids: [[20003, 10, 4], [20002, 7, 0]], asks: [[20005, 12, 3], [20006, 9, 0]], state: 'ready' },
    bbo: { bid: 20003, bidSize: 10, ask: 20005, askSize: 12 }, stats: {}, mbo: { levels: [], state: 'empty' }, heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 },
    history: 'none', sessionStart: us('2026-10-06T22:00:00Z'), signals: [], ...extra };
}

test('F11.06 store: deltas before the snapshot discarded, out-of-sequence trades → rebuilding until the next snapshot, level sums, feed gaps', () => {
  const server = tapeOf([['2026-10-07T14:00:00Z', 20004, 3, 1], ['2026-10-07T14:00:05Z', 20003, 4, -1], ['2026-10-07T14:00:10Z', 20004, 2, 0]]);
  const s = new MarketStore('sim|CME:ESZ6');
  s.tick({ book: [[0, 20003, 99, 9]] }); assert.equal(s.bids.size, 0); // before the first snapshot: discarded
  const first = new Tape(8); for (let i = 0; i < 2; i++) first.push(server.time[i], server.tick[i], server.size[i], server.side[i]);
  s.snapshot(snapshotMsg(first, { at: { lines: 10, clockUs: us('2026-10-07T14:00:06Z') } }));
  assert.equal(s.bookAtUs, us('2026-10-07T14:00:06Z'));
  // Trades from index 3 while the store holds 2 → out of sequence: the whole message (its book line too) is ignored.
  s.tick({ from: 3, trades: server.encode(2, 3), prevTime: server.time[1], prevTick: server.tick[1], book: [[0, 20003, 99, 9]] });
  assert.deepEqual([s.desync, s.gaps, s.bids.get(20003), s.tape.length], [true, 1, 10, 2]);
  s.snapshot(snapshotMsg(first)); assert.equal(s.desync, false);
  // Overlap: trades from index 1 (one already held) → only the third print is added; session profile 20004: buy 3, no side 2.
  s.tick({ from: 1, trades: server.encode(1, 3), prevTime: server.time[0], prevTick: server.tick[0], at: { lines: 12, clockUs: us('2026-10-07T14:00:11Z') } });
  assert.deepEqual([s.tape.length, s.profile.get(20004), s.session.unknown], [3, [0, 3, 2], 2]);
  // Level sums: 20003 → 15 in 5 orders; 20002 removed (size 0); new ask 20007 (count not reported).
  s.tick({ book: [[0, 20003, 15, 5], [0, 20002, 0, 0], [1, 20007, 3, 0]], at: { lines: 13, clockUs: us('2026-10-07T14:00:12Z') } });
  assert.deepEqual([[...s.bids], [...s.bidsN], [...s.asks].sort((a, b) => a[0] - b[0]), [...s.asksN], s.bookAtUs], [[[20003, 15]], [[20003, 5]], [[20005, 12], [20006, 9], [20007, 3]], [[20005, 3]], us('2026-10-07T14:00:12Z')]);
  // MBO level totals: set, then 0 removes.
  s.tick({ mbo: [[20003, 4, 0, 2, 0]] }); assert.deepEqual([s.mboBid.get(20003), s.mboBidN.get(20003)], [4, 2]);
  s.tick({ mbo: [[20003, 0, 0, 0, 0]] }); assert.equal(s.mboBid.has(20003), false);
  // Feed gaps from the 1 Hz status: the first count is the baseline; an increase marks rebuilding until the next book update.
  let on; const stores = new Stores({ on: fn => { on = fn; }, onState() {}, request: async () => ({}), send() {} });
  stores.stores.set(s.id, s);
  on({ t: 'status', status: { markets: [{ id: s.id, counters: { gaps: 2 } }] } }); assert.equal(s.rebuilding, null);
  on({ t: 'status', status: { markets: [{ id: s.id, counters: { gaps: 3 } }] } }); assert.equal(s.rebuilding, 'feed gap (1)');
  s.tick({ bbo: { bid: 20003, bidSize: 15, ask: 20005, askSize: 12 } }); assert.equal(s.rebuilding, 'feed gap (1)'); // a BBO line is not a book update
  s.tick({ book: [[0, 20001, 2, 0]] }); assert.equal(s.rebuilding, null);
});

test('catalog: signals by row in the lookback (A, S, W, I), big trades by aggressive order, incremental big trades', () => {
  const now = 100e6, sig = (kind, time, tick, detail = {}) => ({ kind, time, tick, side: 1, size: 10, detail });
  const list = [sig('absorption', 90e6, 5), sig('absorption', 90e6 + 1, 5), sig('sweep', 95e6, 6, { stopRun: true }), sig('sweep', 96e6, 6), sig('sweep', 97e6, 6), sig('iceberg', 100e6, 7), sig('iceberg', 100e6 + 1, 7)];
  // Window (90 s, 100 s]: 90 s itself out, 100 s in, later out.
  const r = dom.signalRows(list, now, 10e6);
  assert.deepEqual([[...r.entries()].sort((a, b) => a[0] - b[0]).map(([k, m]) => [k, dom.signalText(m)])], [[[5, 'A'], [6, 'S W2'], [7, 'I']]]);
  assert.deepEqual([...dom.signalRows(list, now, 10e6, 'AS').keys()].sort(), [5, 6]);
  // Orders: 14:00:01 buy 12@100 + 10@101 → 22 at VWAP tick round(2210/22 = 100.45) = 100; 14:00:02 sell 25@99; 14:00:03 no side 30@100;
  // 14:00:04 buy 5 (small); 14:00:05 a cancelled buy 40 (no order). Minimum 20 → 100: buy 1, no side 1, largest 30 (no side); 99: sell 1, 25.
  const t = tapeOf([[T + '1Z', 100, 12, 1], [T + '1Z', 101, 10, 1], [T + '2Z', 99, 25, -1], [T + '3Z', 100, 30, 0], [T + '4Z', 100, 5, 1], [T + '5Z', 100, 40, 1, FLAG.CANCELLED]]);
  const big = dom.bigTradeRows(t, 0, 20);
  assert.deepEqual([...big].sort((a, b) => a[0] - b[0]), [[99, { buy: 0, sell: 1, unknown: 0, largest: 25, largestSide: -1 }], [100, { buy: 1, sell: 0, unknown: 1, largest: 30, largestSide: 0 }]]);
  // Incremental: print by print, including an order whose second print arrives in a later update (14:00:06 buy 15 then 10 → one order of 25).
  const rows = [...Array(t.length).keys()].map(i => [t.time[i], t.tick[i], t.size[i], t.side[i], t.flags[i]]).concat([[us(T + '6Z'), 102, 15, 1, 0], [us(T + '6Z'), 102, 10, 1, 0]]);
  const g = new Tape(16), acc = new dom.BigTradesSince(), sorted = m => [...m].sort((a, b) => a[0] - b[0]);
  for (const x of rows) { g.push(...x); assert.deepEqual(sorted(acc.update(g, 0, 20, 'k')), sorted(dom.bigTradeRows(g, 0, 20))); }
  assert.deepEqual(acc.update(g, 0, 20, 'k').get(102), { buy: 1, sell: 0, unknown: 0, largest: 25, largestSide: 1 });
});

test('catalog: Delta Bar and CVD buckets (unknown apart, cancelled out, reset), Book Speed and Spread series with gaps', () => {
  const H = us('2026-10-07T14:00:00Z'), s = x => H + x * 1e6;
  const t = new Tape(16); for (const [sec, tick, size, side, f = 0] of [[10, 1, 5, 1], [20, 1, 3, -1], [30, 1, 4, 0], [70, 1, 6, -1], [130, 1, 2, 1, FLAG.CANCELLED], [135, 1, 1, 1]]) t.push(s(sec), tick, size, side, f);
  // 60 s buckets at 14:00, 14:01, 14:02 (now 14:02:30): deltas +2 (?4), −6, +1; CVD 2, −4, −3; unknown 4.
  const b = new dom.FlowBuckets().update(t, H, 60e6, 'k');
  assert.deepEqual(dom.deltaBars(b, H, s(150), 60e6, 3).map(x => [x.delta, x.unknown]), [[2, 4], [-6, 0], [1, 0]]);
  assert.deepEqual(dom.cvdSeries(b, H, s(150), 60e6, 3), { value: -3, unknown: 4, points: [2, -4, -3] });
  // Four buckets shown: the one before the start (13:59) is null, not 0.
  assert.deepEqual(dom.cvdSeries(b, H, s(150), 60e6, 4).points, [null, 2, -4, -3]);
  // CVD reset at 14:01: the 14:00 bucket is before it → null; −6, −5.
  const r = new dom.FlowBuckets().update(t, s(60), 60e6, 'k');
  assert.deepEqual(dom.cvdSeries(r, s(60), s(150), 60e6, 3), { value: -5, unknown: 0, points: [null, -6, -5] });
  // Book speed: columns (ms, updates/s) 1000:4, 1250:8, 1500:6, gap, 2500:10, 2750:2, 3000:missing; 2-column mean → 4, 6, 7, gap, 10, 6, gap.
  const fine = [{ t: 1000, e: 4 }, { t: 1250, e: 8 }, { t: 1500, e: 6 }, { t: 2500, e: 10 }, { t: 2750, e: 2 }, { t: 3000 }, { t: 3250, e: 1 }];
  assert.deepEqual(dom.bookSpeedSeries(fine, 3000, 5000, 2, 250), { points: [4, 6, 7, null, 10, 6, null], times: [1000, 1250, 1500, 1750, 2500, 2750, 3000], current: null, gaps: 1 });
  assert.deepEqual(dom.bookSpeedSeries(fine, 3000, 1000, 1, 250).points, [10, 2, null]); // window (2000, 3000]
  // Spread samples 1, 1, one-sided, 2, 3 → current 3, min 1, max 3, mean 7 / 4.
  const sp = [{ t: 1000, s: 1 }, { t: 1250, s: 1 }, { t: 1500, s: null }, { t: 1750, s: 2 }, { t: 2000, s: 3 }, { t: 2250, s: 9 }];
  assert.deepEqual(dom.spreadSeries(sp, 2000, 5000), { points: [1, 1, null, 2, 3], current: 3, min: 1, max: 3, mean: 1.75 });
});

test('theme: sideColor uses the semantic unknown key; the theme check keeps flow colours apart from unknown', async () => {
  const th = await import('../src/desk/theme.ts');
  const t = th.DEEP_DARK;
  assert.deepEqual([th.sideColor(t, 1), th.sideColor(t, -1), th.sideColor(t, 0), th.sideColor(t, 0, 'candleUp', 'candleDown')], [t.imbalanceAsk, t.imbalanceBid, t.unknown, t.unknown]);
  assert.ok(th.themeAudit({ ...t, name: 'x', unknown: t.imbalanceAsk }).includes('imbalanceAsk and unknown are too close (RGB distance 0, below 60)'));
});

// ---- the DOM panel on the minimal DOM ----

const C = us('2026-10-07T14:00:30Z');
/**
 * Replay market ESZ6 at replay clock 14:00:30Z. Prints: 14:00:00 20004 B3 · :05 20003 S4 · :10 20004 no side 2 · :20 20005 B25 · :25 20004 S1.
 * Book bids 20003:10 (4 orders), 20002:7; asks 20005:12 (3), 20006:9. Prior settlement 19996 (2026-10-06).
 * Signals: stop-run sweep at 20005 (14:00:20), absorption at 20003 (14:00:26), an older absorption (13:50, outside 300 s).
 */
function replayStore(extra = {}) {
  const tape = tapeOf([['2026-10-07T14:00:00Z', 20004, 3, 1], ['2026-10-07T14:00:05Z', 20003, 4, -1], ['2026-10-07T14:00:10Z', 20004, 2, 0], ['2026-10-07T14:00:20Z', 20005, 25, 1], ['2026-10-07T14:00:25Z', 20004, 1, -1]]);
  const s = new MarketStore('replay-1|CME:ESZ6');
  s.snapshot(snapshotMsg(tape, { stats: { settle: 19996, settleDate: '20261006' }, at: { lines: 40, clockUs: C },
    signals: [{ id: 's1', kind: 'sweep', time: us('2026-10-07T14:00:20Z'), tick: 20005, side: 1, size: 25, detail: { stopRun: true }, u: 1 }, { id: 's2', kind: 'absorption', time: us('2026-10-07T13:50:00Z'), tick: 20003, side: 1, size: 40, detail: {}, u: 1 },
      { id: 's3', kind: 'absorption', time: us('2026-10-07T14:00:26Z'), tick: 20003, side: 1, size: 30, detail: {}, u: 1 }], ...extra }));
  return s;
}
async function domPanel(t, store, state, request = async () => ({ orders: [] })) {
  const { win, doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { createDomPanel } = await import('../src/desk/panels/dom-panel.ts');
  const status = { replays: [{ group: 'replay-1', clockUs: C, state: 'paused' }], markets: [], sources: {} };
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn(status); return () => {}; }, status }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null,
    replayOf: id => id?.startsWith('replay-') ? status.replays[0] : null, conn: { request } };
  const st = { marketId: store.id, ...state };
  const p = createDomPanel(ctx, st, doc, () => {}); t.after(() => p.dispose()); // disposed even when an assertion fails (stops the order timer)
  doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.dom-canvas'); canvas.clientWidth = 700; canvas.clientHeight = 500;
  const texts = []; canvas._ctx = new Proxy({}, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y, o.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const frame = () => { texts.length = 0; win.runFrames(); return JSON.parse(canvas.dataset.dom || 'null'); };
  return { p, st, doc, win, canvas, texts, status, frame };
}
const clickMenu = (doc, label) => { const item = doc.body.querySelectorAll('.menu-item').find(el => el.textContent.includes(label)); assert.ok(item, 'menu item ' + label); item.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} }); };

test('panel: cells, units, coverage, spread, context; unknown colour; independent profile resets and the traded reset at the replay clock', async t => {
  const store = replayStore();
  const columns = ['signals', 'bigTrades', 'sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'noSideTraded', 'chgClose', 'prof:p1', 'prof:p2'];
  const x = await domPanel(t, store, { columns, profiles: [{ id: 'p1', kind: 'delta', scope: 'reset', resetUs: 0 }, { id: 'p2', kind: 'volume', scope: 'session', resetUs: 0 }] });
  let d = x.frame();
  // 500 px: context 14 + headers 28 + footer 28 → (500 − 70) / 17 = 25 rows; last 20004 → top 20004 + 12 = 20016.
  assert.deepEqual([d.rows, d.top, d.follow, d.health.state], [25, 20016, true, 'live']);
  // 20004: sold 1, bought 3, no side 2; chg from the prior settlement 19996 = +8 ticks; p1 delta 3 − 1 = +2 (?2); p2 volume 6.
  assert.deepEqual(d.cells[20004], { sellTraded: '1', price: '5001.00', buyTraded: '3', noSideTraded: '2', chgClose: '+8', 'prof:p1': '+2 (?2)', 'prof:p2': '6' });
  // 20005: stop run, big order 25, ask 12, bought 25. 20003: absorption (the 13:50 one is outside the 300 s lookback), bid 10, sold 4.
  assert.deepEqual(d.cells[20005], { signals: 'S', bigTrades: '1 · 25', ask: '12', price: '5001.25', buyTraded: '25', chgClose: '+9', 'prof:p1': '+25', 'prof:p2': '25' });
  assert.deepEqual(d.cells[20003], { signals: 'A', sellTraded: '4', bid: '10', price: '5000.75', chgClose: '+7', 'prof:p1': '-4', 'prof:p2': '4' });
  assert.equal(d.cells[20001].bid, '·'); // below the published MBP depth, no MBO: not covered (not 0)
  assert.equal(d.coverage, 'CME via sim · tick 0.25 · MBP 2×2 levels (5000.50–5001.50) · beyond: not covered');
  assert.equal(d.footer[0], 'book ready · spread 2 ticks (0.5) · traded since session');
  assert.equal(d.context.prior.label, 'prior settlement 2026-10-06');
  assert.equal(d.context.text, 'last 5001.00 · vs prior settlement 2026-10-06 4999.00: +2.00 (+0.04%) · vs open 5001.00: 0 (0.00%) · vol 35 (?2) · 5 trades · price limits: not supplied by the feed');
  // Unit line under the headers; the No side cell and its unit drawn; No side text in the theme's unknown colour.
  const { DEEP_DARK } = await import('../src/desk/theme.ts');
  assert.ok(x.texts.some(([s]) => s === 'rest ct') && x.texts.some(([s]) => s === 'exec ct'));
  const noSide = x.texts.filter(([s, xx, y]) => s === '2' && y > 42 && Math.abs(y - (42 + (20016 - 20004) * 17 + 8.5)) < 1 && xx > 400);
  assert.equal(noSide.length, 1); assert.equal(noSide[0][3], DEEP_DARK.unknown);
  // Reset profile p1 from its column menu: at the replay clock (14:00:30), not the computer's clock → p1 empty, p2 and traded columns unchanged.
  const at = col => { let left = 0; for (const c of d.columns) { if (c === col) return left + 5; left += d.widths[c]; } };
  x.canvas.dispatchEvent({ type: 'contextmenu', offsetX: at('prof:p1'), offsetY: 100, clientX: 0, clientY: 0, preventDefault() {} }); clickMenu(x.doc, 'Reset this profile');
  assert.equal(x.st.profiles[0].resetUs, C);
  d = x.frame();
  assert.deepEqual(d.cells[20004], { sellTraded: '1', price: '5001.00', buyTraded: '3', noSideTraded: '2', chgClose: '+8', 'prof:p2': '6' });
  // Traded reset (toolbar Reset) at the replay clock: sold/bought/no side/big trades empty; the session profile p2 unchanged.
  x.p.element.querySelectorAll('button').find(b => b.textContent === 'Reset').dispatchEvent({ type: 'click' });
  assert.equal(x.st.tradedFrom, C);
  d = x.frame();
  assert.deepEqual(d.cells[20004], { price: '5001.00', chgClose: '+8', 'prof:p2': '6' });
  assert.equal(d.cells[20005].bigTrades, undefined);
  assert.match(d.footer[0], /traded since 14:00:30Z/);
  // Stale: the replay clock moves to 14:00:36 with no book update since the snapshot (14:00:30) → stale after > 5 s.
  x.status.replays[0].clockUs = C + 6e6; d = x.frame();
  assert.equal(d.health.text, 'stale — no book update for 6 s');
});

test('panel: drag/wheel scroll turns follow off, double-click recentres; header-edge drag resizes a column (saved)', async t => {
  const x = await domPanel(t, replayStore(), { columns: ['signals', 'bid', 'price', 'ask'], showContext: false });
  let d = x.frame();
  // No context line: (500 − 28 − 28) / 17 = 26 rows; top = 20004 + 13.
  assert.deepEqual([d.rows, d.top], [26, 20017]);
  x.canvas.dispatchEvent({ type: 'pointerdown', button: 0, offsetX: 300, offsetY: 200, pointerId: 1 });
  x.canvas.dispatchEvent({ type: 'pointermove', offsetX: 300, offsetY: 200 + 3 * 17 }); x.canvas.dispatchEvent({ type: 'pointerup' });
  d = x.frame(); assert.deepEqual([d.top, d.follow], [20020, false]);
  x.canvas.dispatchEvent({ type: 'wheel', deltaY: 100, preventDefault() {} }); d = x.frame(); assert.equal(d.top, 20023);
  x.canvas.dispatchEvent({ type: 'dblclick' }); d = x.frame(); assert.deepEqual([d.top, d.follow], [20017, true]);
  // Base widths 44 + 64 + 76 + 64 = 248, scale 700 / 248; the first column's right edge at 44 × scale; dragging it 20 base px wider → 64.
  const sx = 700 / 248, edge = 44 * sx;
  x.canvas.dispatchEvent({ type: 'pointerdown', button: 0, offsetX: edge - 1, offsetY: 10, pointerId: 1 });
  x.canvas.dispatchEvent({ type: 'pointermove', offsetX: edge - 1 + 20 * sx, offsetY: 10 }); x.canvas.dispatchEvent({ type: 'pointerup' });
  assert.equal(x.st.widths.signals, 64);
  d = x.frame(); assert.equal(d.widths.signals, Math.round(64 * 700 / 268));
});

test('panel: minimum order size from MBO orders (implied excluded, unknown size "?"), MBO-only fallback, filter unavailable without MBO', async t => {
  // MBO: bid 20003 = orders 5, 1, 4 and one without size (total 10); ask 20005 = 10, 2. Minimum 4 → bid 9 in 2 (+1 unknown, partial *), ask 10 in 1.
  const store = replayStore({ mbo: { levels: [[20003, 10, 0, 4, 0], [20005, 0, 12, 0, 2]], state: 'ready' } });
  const asked = [];
  const x = await domPanel(t, store, { columns: ['orders', 'bid', 'price', 'ask'], minOrder: 4 }, async (op, f) => { asked.push([op, f.side, f.tick]); return { orders: f.side ? [{ size: 10 }, { size: 2 }] : [{ size: 5 }, { size: 1 }, { size: 4 }, { size: 0 }] }; });
  x.frame(); await x.canvas.fetchOrders(); const d = x.frame();
  assert.deepEqual(asked.sort(), [['level', 0, 20003], ['level', 1, 20005]]);
  assert.deepEqual([d.cells[20003].bid, d.cells[20003].orders, d.cells[20005].ask, d.cells[20005].orders, d.filter], ['9*', '2+?1', '10', '1', 'on']);
  assert.match(d.footer[0], /orders ≥ 4 \(MBO, implied excluded\)/);
  // No MBO: the filter is unavailable and stated; MBO-only falls back to MBP and says so.
  const y = await domPanel(t, replayStore(), { columns: ['bid', 'price', 'ask'], minOrder: 4, source: 'mbo' });
  const e = y.frame();
  assert.equal(e.filter, 'unavailable'); assert.match(e.footer[0], /order filter unavailable: needs MBO/);
  assert.match(e.coverage, /MBO empty — showing MBP$/); assert.equal(e.cells[20003].bid, '10');
});

test('panel: catalog strips (Delta Bar, CVD, Book Speed, Spread) on the data clock; book rebuilding greys and is stated', async t => {
  // Heat columns (ms): 14:00:29.5 e 6 s 2, 14:00:29.75 e 10 s 1, 14:00:30.0 e 2 s 1.
  const t0 = Date.parse('2026-10-07T14:00:29.5Z');
  const store = replayStore({ heat: { fine: [{ t: t0, k: 1, r: [], e: 6, s: 2 }, { t: t0 + 250, k: 0, r: [], e: 10, s: 1 }, { t: t0 + 500, k: 0, r: [], e: 2, s: 1 }], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 3, coarseEnd: 0 } });
  const x = await domPanel(t, store, { columns: ['bid', 'price', 'ask'], strips: { deltaBar: true, cvd: true, bookSpeed: true, spread: true }, flow: { dbSeconds: 10, dbCount: 5, cvdBucket: 10, cvdCount: 5, speedWindow: 60, speedSmooth: 2, spreadWindow: 60 } });
  const d = x.frame();
  // 10 s bars to 14:00:30 (5 shown): [13:59:50) 0; [14:00:00) B3, S4 → −1; [14:00:10) no side 2 → 0 (?2); [14:00:20) B25, S1 → +24; [14:00:30) nothing yet → 0.
  assert.deepEqual(d.strips.deltaBar.bars.map(b => [b.slice(1)]).flat(), [[0, 0], [-1, 0], [0, 2], [24, 0], [0, 0]]);
  // CVD from the session start (17:00 the day before): 0, −1, −1, +23, +23; unknown 2.
  assert.deepEqual([d.strips.cvd.value, d.strips.cvd.unknown, d.strips.cvd.points], [23, 2, [0, -1, -1, 23, 23]]);
  // Book speed (2-column mean): 6, 8, 6 → current 6; spread 2, 1, 1 → current 1, min 1, max 2, mean 4/3.
  assert.deepEqual([d.strips.bookSpeed.current, d.strips.bookSpeed.points], [6, [6, 8, 6]]);
  assert.deepEqual([d.strips.spread.current, d.strips.spread.min, d.strips.spread.max, +d.strips.spread.mean.toFixed(4)], [1, 1, 2, 1.3333]);
  // A feed gap counted by the hub → rebuilding, shown in the footer and the rows greyed.
  store.noteSourceGaps(1); store.noteSourceGaps(2); const e = x.frame();
  assert.deepEqual([e.health.state, e.health.grey, e.footer[0].startsWith('rebuilding — feed gap (1)')], ['rebuilding', true, true]);
});

test('tape panel: no-side prints use the semantic unknown colour', async t => {
  const { win, doc } = installFakeDom();
  const { createTapePanel } = await import('../src/desk/panels/tape-panel.ts');
  const { DEEP_DARK } = await import('../src/desk/theme.ts');
  const store = replayStore();
  const ctx = { stores: { watch: () => ({ store, release() {} }), onStatus: fn => { fn({}); return () => {}; }, status: {} }, joinLink: () => () => {}, setLinked() {}, lastByGroup: new Map(), pickInstrument: async () => null, replayOf: () => null };
  const p = createTapePanel(ctx, { marketId: store.id }, doc, () => {}); t.after(() => p.dispose()); doc.body.append(p.element);
  const canvas = p.element.querySelector('canvas.tape-canvas'); canvas.clientWidth = 400; canvas.clientHeight = 300;
  const texts = []; canvas._ctx = new Proxy({}, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y, o.fillStyle]) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  win.runFrames();
  // The no-side print (20004, 2 at 14:00:10): side "—", price and size in the unknown colour; the buy/sell rows keep candle colours.
  const row = texts.filter(([s]) => s === '—'); assert.equal(row.length, 1); assert.equal(row[0][3], DEEP_DARK.unknown);
  assert.ok(texts.some(([s, , , c]) => s === 'BUY' && c === DEEP_DARK.candleUp));
});

test('panel: pull/stack over the data-clock window — net (fills included) and excluding executions', async t => {
  // Sample at 14:00:30 (bid 20003 = 10). By 14:00:33 a seller hits 20003 for 3 at 14:00:31 and the bid shows 6.
  // Net: |6| − |10| = −4. Excluding executions: −4 + 3 executed against the bid = −1 (1 contract pulled).
  for (const [psMode, want] of [['net', '-4'], ['exFills', '-1']]) {
    const store = replayStore(), x = await domPanel(t, store, { columns: ['pullstack', 'bid', 'price', 'ask'], psMode, psSeconds: 5 });
    x.frame();
    const one = new Tape(2); one.push(us('2026-10-07T14:00:31Z'), 20003, 3, -1);
    store.tick({ from: store.tape.length, trades: one.encode(), prevTime: 0, prevTick: 0, book: [[0, 20003, 6, 3]], at: { lines: 41, clockUs: C + 3e6 } });
    x.status.replays[0].clockUs = C + 3e6;
    const d = x.frame();
    assert.equal(d.cells[20003].pullstack, want, psMode); assert.equal(d.cells[20003].bid, '6');
    assert.equal(d.cells[20002]?.pullstack, undefined); // unchanged level: nothing shown
  }
});
