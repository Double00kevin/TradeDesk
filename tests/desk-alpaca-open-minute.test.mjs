// The Alpaca bar cross-check on the recorded opening minute of Monday November 2, 2026 (Monday findings item 6): the hub
// log held exactly two disagreeing minutes, both 14:30Z — SPCX provider 110,480 shares / 806 trades against the desk's
// prints 102,203 / 733, SPY 6,492 / 156 against 5,620 / 133 — and every later minute agreed. The fixture is the desk's own
// recording of that minute (tests/fixtures/alpaca-open-minute-2026-11-02.json). Expected values are worked from the
// fixture data and the log line of the day, never from the source code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AlpacaSource, isoUs, barCheckReason, tradeLine } from '../server/desk/alpaca.mjs';
import { Market } from '../server/desk/market.mjs';
import { applyReplayLine } from '../server/desk/replay-apply.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/alpaca-open-minute-2026-11-02.json', import.meta.url), 'utf8'));
const LOGGED = { SPCX: { v: 110480, n: 806, deskV: 102203, deskN: 733 }, SPY: { v: 6492, n: 156, deskV: 5620, deskN: 133 } }; // the hub log, November 2, 2026, 09:50 CT
const idNo = id => Number(id.slice(id.indexOf(':') + 1));

test('the fixture is the desk\'s own minute: its prints sum to exactly what the log said the desk held, and the provider bar is what the log said', () => {
  for (const [sym, want] of Object.entries(LOGGED)) {
    const s = fx.symbols[sym], v = s.prints.reduce((a, r) => a + r[2], 0);
    assert.deepEqual([s.prints.length, v, s.bar.n, s.bar.v], [want.deskN, want.deskV, want.n, want.v], sym);
    assert.ok(s.prints.every(r => r[0] >= s.bar.t && r[0] < s.bar.t + 60e6), sym + ': every print is stamped inside the minute');
  }
});

test('SPCX: IEX trade ids are a running count, so the 73 prints the bar counted beyond the desk\'s are the 73 gaps in the id sequence of the minute, all between 14:30:01.5 and 14:30:10.4 — never delivered, not excluded', () => {
  const s = fx.symbols.SPCX, ids = s.prints.map(r => idNo(r[6])), first = idNo(s.lastIdBeforeOpen) + 1, last = Math.max(...ids);
  assert.equal(s.lastIdBeforeOpen, 'V:30'); assert.equal(first, 31); assert.equal(last, 836);
  assert.equal(last - first + 1, s.bar.n, 'the contiguous id span of the minute is exactly the provider\'s trade count');
  const have = new Set(ids), missing = []; for (let id = first; id <= last; id++) if (!have.has(id)) missing.push(id);
  assert.equal(missing.length, s.bar.n - s.prints.length); assert.equal(missing.length, 73);
  const byId = new Map(s.prints.map(r => [idNo(r[6]), r])), after = id => { for (let k = id + 1; k <= last; k++) if (byId.has(k)) return byId.get(k)[0]; return null; };
  const before = id => { for (let k = id - 1; k >= first; k--) if (byId.has(k)) return byId.get(k)[0]; return null; };
  const t0 = s.bar.t;
  assert.ok(missing.every(id => before(id) >= t0 + 1.5e6 && after(id) <= t0 + 10.4e6), 'each gap sits between delivered prints stamped 14:30:01.5 … 14:30:10.4');
  assert.ok(missing.every(id => !s.prints.some(r => idNo(r[6]) === id)), 'none of the gap ids is in the recording under any condition code');
  // The two minutes after the open had no gaps (the recording of the day: 14:31 ids 837 → 1126 = 290 prints; 14:32 1127 → 1335 = 209), so the loss is the opening burst only.
});

test('the real cross-check on the recorded minute (trade → minute record → bar): the facts and the log line state the delivery gap and that nothing was excluded', () => {
  for (const [sym, want] of Object.entries(LOGGED)) {
    const s = fx.symbols[sym], logs = [], src = new AlpacaSource({ log: l => logs.push(l), now: () => s.bar.t / 1000 + 61e3 });
    try {
      src.subs.add(sym);
      const trades = s.prints.map(([t, p, size, codes, x, z, id]) => ({ T: 't', S: sym, i: id.slice(id.indexOf(':') + 1), x, p, s: size, t: isoUs(t), c: codes ? codes.split(',') : [], z }));
      for (let i = 0; i < trades.length; i += 50) src.data(trades.slice(i, i + 50)); // as the stream delivers: several data points per message
      src.data([{ T: 'b', S: sym, o: s.bar.o, h: s.bar.h, l: s.bar.l, c: s.bar.c, v: s.bar.v, n: s.bar.n, vw: null, t: isoUs(s.bar.t) }]);
      const short = want.n - want.deskN, shortV = want.v - want.deskV, why = short + ' prints / ' + shortV + ' shares were not delivered by the live stream (none excluded by the condition rule): a delivery gap while the stream ran late; the desk fetches that minute back';
      assert.deepEqual(src.facts.barChecks[sym], { agreed: 0, disagreed: 1, last: { minute: s.bar.t, provider: { volume: want.v, trades: want.n }, desk: { volume: want.deskV, trades: want.deskN, excluded: 0 }, why } }, sym);
      assert.deepEqual(src.facts.summaryPrints[sym], undefined, sym + ': no print of the minute was excluded by the condition rule');
      assert.equal(logs.filter(l => /bar check/.test(l)).length, 1);
      assert.equal(logs.find(l => /bar check/.test(l)), '[desk] alpaca bar check ' + sym + ' 14:30Z: provider volume ' + want.v + ' / ' + want.n + ' trades, the desk\'s own prints ' + want.deskV + ' / ' + want.deskN + ' — ' + why + '; the desk\'s own bars are used');
    } finally { clearTimeout(src.factsTimer); }
  }
});

// The prints the stream did not deliver are the recording's own history rows of that minute (the 13:14 CT restart back-filled them); expected totals are the provider's bar and the hub log.
const missing = JSON.parse(readFileSync(new URL('./fixtures/alpaca-open-minute-missing-2026-11-02.json', import.meta.url), 'utf8'));
const restRow = ([t, p, size, codes, x, z, id]) => ({ t: isoUs(t), p, s: size, c: codes ? codes.split(',') : [], x, z, i: id.slice(id.indexOf(':') + 1) });
const liveLines = (sym, s, key) => s.prints.map(r => { const row = restRow(r); return tradeLine(key, row, { cb: 'U', receiveUs: r[0] }); });

test('the source asks for the short minute back: the recorded opening minute says how many prints; an agreeing bar and a desk with more do not ask', () => {
  for (const [sym, want] of Object.entries(LOGGED)) {
    const s = fx.symbols[sym], lines = [], src = new AlpacaSource({ log: () => {}, now: () => s.bar.t / 1000 + 61e3 });
    src.emit = l => lines.push(l);
    try {
      src.subs.add(sym); src.subAt.set(sym, s.bar.t - 3600e6);
      src.data(s.prints.map(r => ({ T: 't', S: sym, ...restRow(r) })));
      src.data([{ T: 'b', S: sym, o: s.bar.o, h: s.bar.h, l: s.bar.l, c: s.bar.c, v: s.bar.v, n: s.bar.n, vw: null, t: isoUs(s.bar.t) }]);
      assert.deepEqual(lines.filter(l => l[0] === 'TS'), [['TS', 'US:' + sym, s.bar.t, want.n - want.deskN, 0]], sym);
    } finally { clearTimeout(src.factsTimer); }
  }
  const t0 = Date.UTC(2026, 10, 2, 19, 27) * 1000, bar = (v, n, t = t0) => ({ T: 'b', S: 'SPY', o: 1, h: 1, l: 1, c: 1, v, n, vw: null, t: isoUs(t) });
  const print = (i, t = t0 + 1e6) => ({ T: 't', S: 'SPY', i, x: 'V', p: 1, s: 100, c: ['@'], t: isoUs(t), z: 'B' }), run = (subUs, list) => { const lines = [], src = new AlpacaSource({ log: () => {}, now: () => t0 / 1000 + 61e3 }); src.emit = l => lines.push(l); src.subs.add('SPY'); if (subUs != null) src.subAt.set('SPY', subUs); src.data(list); clearTimeout(src.factsTimer); return lines.filter(l => l[0] === 'TS').map(l => l[3]); };
  const before = t0 - 3600e6;
  assert.deepEqual(run(before, [print(1), print(2), bar(200, 2)]), [], 'the bar agrees');
  assert.deepEqual(run(before, [print(1), print(2), bar(100, 1)]), [], 'the desk holds more than the bar');
  assert.deepEqual(run(t0 + 30e6, [print(1), bar(300, 3)]), [2], 'subscribed inside the minute: a reconnect seam starts after any hole, so it asks too; the merge drops what the tape holds');
  assert.deepEqual(run(before, [print(1), { ...print(2), c: ['M'] }, bar(100, 2)]), [1], 'the bar counts one more than the tape holds, as the bar check itself compares; a print the condition rule excludes stays out of the merge');
  assert.deepEqual(run(before, [print(1), print(2), bar(500, 5)]), [3], 'three prints short');
  assert.deepEqual(run(before, [bar(500, 5)]), [5], 'a whole minute lost: no record of it, the bar still names it');
  assert.deepEqual(run(null, [bar(500, 5)]), [], 'a bar with no record and no subscription time says nothing');
  assert.deepEqual(run(t0 + 30e6, [bar(500, 5)]), [], 'no record, and subscribed inside the minute');
});

test('the repair on the real minute: live prints plus the whole minute fetched by id give exactly the provider bar, in time order, no print twice; a replay of the same lines gives the same tape', async () => {
  for (const [sym, want] of Object.entries(LOGGED)) {
    const s = fx.symbols[sym], key = 'US:' + sym, id = 77, live = liveLines(sym, s, key).filter(Boolean);
    assert.equal(live.length, want.deskN, sym);
    const rest = [...s.prints, ...missing.symbols[sym].rows].sort((a, b) => a[0] - b[0]).map(r => tradeLine(key, restRow(r), { cb: 'H', receiveUs: r[0], requestId: id })).filter(Boolean);
    assert.equal(rest.length, want.n, sym + ': the fetched minute is the provider trade count');
    const run = (apply, open, close) => { const m = new Market(key, { depth: false, mbo: false }); m.sessionStart = s.bar.t; for (const l of live) apply(m, l); open(m); for (const l of rest) apply(m, l); close(m); return m; };
    const a = run((m, l) => m.apply(l), m => m.openHistoryWindow(m.tape.length, id), m => m.mergeHistory(id, 0));
    assert.deepEqual([a.tape.length, a.tape.volume, a.historyState], [want.n, want.v, 'merged'], sym);
    assert.equal(a.historyKnownIds, want.deskN, sym + ': every live print is recognised by its id and not counted again');
    for (let i = 1; i < a.tape.length; i++) assert.ok(a.tape.time[i] >= a.tape.time[i - 1], sym + ': time order at ' + i);
    const b = run((m, l) => applyReplayLine(m, l, () => {}), m => applyReplayLine(m, ['HTO', key, 'short-minute', s.bar.t / 1e6, id], () => {}), m => applyReplayLine(m, ['HTE', id, key, 0], () => {}));
    assert.deepEqual([b.tape.length, b.tape.volume], [want.n, want.v], sym + ' replay');
    assert.deepEqual([...b.tape.size.subarray(0, b.tape.length)], [...a.tape.size.subarray(0, a.tape.length)], sym + ' replay sizes');
    assert.deepEqual([...b.tape.time.subarray(0, b.tape.length)], [...a.tape.time.subarray(0, a.tape.length)], sym + ' replay times');
  }
});

test('a live print a repair already fetched is dropped only when both its id and its stamp match', () => {
  const t0 = Date.UTC(2026, 10, 2, 19, 27) * 1000, lines = [], src = new AlpacaSource({ log: () => {}, now: () => t0 / 1000 + 61e3 });
  src.emit = l => lines.push(l); src.subs.add('SPCX'); src.repaired.set('SPCX|V:104', t0 + 1e6);
  const print = (t, s) => ({ T: 't', S: 'SPCX', i: 104, x: 'V', p: 137, s, c: ['@'], t: isoUs(t), z: 'B' });
  src.data([print(t0 + 1e6, 100)]);
  assert.deepEqual([lines.filter(l => l[0] === 'T').length, src.facts.barChecks.SPCX.lateAfterRepair], [0, 1], 'same id, same stamp: the same print');
  src.data([print(t0 + 86400e6, 200)]);
  assert.deepEqual(lines.filter(l => l[0] === 'T').map(l => l[5]), [200], 'same id on another day: a new print');
  clearTimeout(src.factsTimer);
});

test('barCheckReason wording, hand-worked: a subscription inside the minute is named first; excluded prints are named as such; a desk with more prints than the bar says so', () => {
  assert.equal(barCheckReason({ volume: 400, trades: 5 }, { v: 357, n: 4, x: 0 }, true), 'the desk subscribed to the stream inside this minute, so 1 print / 43 shares before that were not streamed (the desk fetches them)');
  assert.equal(barCheckReason({ volume: 400, trades: 5 }, { v: 357, n: 4, x: 1 }), 'the provider\'s bar counts 1 print / 43 shares more; 1 print of the minute was excluded by the condition rule');
  assert.equal(barCheckReason({ volume: 500, trades: 7 }, { v: 357, n: 4, x: 1 }), 'the provider\'s bar counts 3 prints / 143 shares more; 1 print of the minute was excluded by the condition rule and at least 2 prints were not delivered by the stream');
  assert.equal(barCheckReason({ volume: 300, trades: 3 }, { v: 357, n: 4, x: 0 }), 'the desk holds 1 print more and 57 shares more than the provider\'s bar');
  assert.equal(barCheckReason({ volume: 360, trades: 4 }, { v: 357, n: 4, x: 2 }), 'the desk holds the same prints and 3 shares fewer than the provider\'s bar (2 prints excluded by the condition rule)');
});
