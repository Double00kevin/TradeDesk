// Macro watch panel: the rules (src/core/macro.mjs) and the Schwab reader behind them (server/desk/breadth.mjs).
// The prices are the real ones sampled on 2026-11-12 (docs/SCHWAB_TRADER_API_REFERENCE.md, live test findings).
import test from 'node:test';
import assert from 'node:assert/strict';
import { holdRead } from '../src/core/macro.mjs';
import { MACRO_FUNDS, MACRO_QUOTES, MACRO_ROOTS, macroBoard, macroContractOf } from '../src/core/macro.mjs';
import { BREADTH_DEFAULTS, normaliseBreadthSettings } from '../src/core/breadth.mjs';
import { BREADTH_QUOTES, BreadthReader, readQuotes } from '../server/desk/breadth.mjs';

const MIN = 60e3, ct = (day, h, m = 0) => Date.UTC(2026, 10, day, h + 6, m); // November 2026 is CST: CT = UTC − 6
const OPEN = ct(12, 8, 30); // Thursday 2026-11-12, 8:30 AM CT
const bars = (from, count, start, step = 0, volume = 1000) => Array.from({ length: count }, (_, i) => ({ datetime: from + i * MIN, open: start + i * step, high: start + i * step, low: start + i * step, close: start + i * step, volume }));
const dailyBar = (day, close) => ({ datetime: ct(day, 0), open: close, high: close, low: close, close, volume: 1e6 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' is not ' + b);
const row = (b, key) => b.rows.find(r => r.key === key);

/** Stock hours on 2026-11-12: yields and the dollar up on the day; `drift` is how each has moved a minute since the open. */
function market(now, { tnxStep = 0.01, uupStep = 0.001 } = {}) {
  const n = Math.floor((now - OPEN) / MIN), q = (last, prevClose, age = 1000) => ({ last, prevClose, t: now - age }), f = (last, prevClose, contract) => ({ last, prevClose, t: now - 1000, contract });
  const ago = v => [{ t: now - 40 * MIN, v: v * 0.99 }, { t: now - 16 * MIN, v }, { t: now - 5 * MIN, v: v * 1.01 }];
  return {
    now, open: true, minutes: 15, staleSeconds: 20,
    quotes: { $TNX: q(51.13, 49.98, 7000), $TYX: q(54.42, 53.56, 7000), UUP: q(29.43, 29.35, 45e3), HYG: q(77, 77.35), QQQ: q(692, 690),
      '/CL': f(88.62, 86.53, 'CLZ6'), '/GC': f(3882.3, 4000.5, 'GCZ6'), '/BTC': f(71600, 74725, 'BTCX6'), '/ZN': f(105.390625, 106.03125, 'ZNZ6'), '/6E': f(1.1063, 1.11065, '6EZ6') },
    minute: { QQQ: bars(OPEN, n, 690), $TNX: bars(OPEN, n, 51.13 - tnxStep * 60, tnxStep, 0), $TYX: bars(OPEN, n, 54, 0.005, 0), UUP: bars(OPEN, n, 29.43 - uupStep * 60, uupStep), HYG: bars(OPEN, n, 77.2) },
    daily: {}, samples: { CL: ago(88), GC: ago(3890), BTC: ago(72000), ZN: ago(105.5), '6E': ago(1.107) },
  };
}

test('the symbols: nine ride in the one quote request; a future is filed under the name asked; the three settings', () => {
  assert.deepEqual(MACRO_QUOTES, ['$TNX', '$TYX', 'UUP', 'HYG', '/CL', '/GC', '/BTC', '/ZN', '/6E']); for (const s of MACRO_QUOTES) assert.ok(BREADTH_QUOTES.includes(s), s);
  assert.equal(new Set(BREADTH_QUOTES).size, BREADTH_QUOTES.length, 'nothing is asked twice');
  assert.deepEqual(macroContractOf('/CLZ26'), { root: 'CL', contract: 'CLZ6' }); assert.deepEqual(macroContractOf('/BTCX26'), { root: 'BTC', contract: 'BTCX6' }); assert.deepEqual(macroContractOf('/6EZ26'), { root: '6E', contract: '6EZ6' });
  assert.deepEqual(macroContractOf('/ZN'), { root: 'ZN', contract: null }); assert.equal(macroContractOf('/ESZ26'), null); assert.equal(macroContractOf('HYG'), null);
  const got = readQuotes({ '/ZNZ26': { quote: { lastPrice: 105.39, closePrice: 106.03, tradeTime: 5, quoteTime: 9 }, reference: { futureExpirationDate: 77 } }, $TNX: { quote: { lastPrice: 51.13, closePrice: 49.98, tradeTime: 5 } } });
  assert.deepEqual(got['/ZN'], { last: 105.39, open: null, prevClose: 106.03, t: 9, tradeT: 5, regularLast: null, contract: 'ZNZ6', expiry: 77 }); assert.equal(got.$TNX.t, 5, 'an index has a trade time only');
  assert.deepEqual([BREADTH_DEFAULTS.macroMinutes, BREADTH_DEFAULTS.creditHygPct, BREADTH_DEFAULTS.creditQqqPct], [15, 0.1, 0.1]);
  const s = normaliseBreadthSettings({ macroMinutes: 5, creditHygPct: '0.257', creditQqqPct: 0.3 }); assert.deepEqual([s.macroMinutes, s.creditHygPct, s.creditQqqPct], [5, 0.26, 0.3]);
  const bad = normaliseBreadthSettings({ macroMinutes: 99, creditHygPct: 0, creditQqqPct: 'x' }); assert.deepEqual([bad.macroMinutes, bad.creditHygPct, bad.creditQqqPct], [15, 0.1, 0.1]);
});

test('stock hours: seven rows in order; yields in hundredths of a percent, the rest in %; futures from the prior settlement', () => {
  const now = OPEN + 60 * MIN + 30e3, b = macroBoard(market(now));
  assert.deepEqual(b.rows.map(r => [r.key, r.label, r.source, r.mode]), [['yield10', '10-year yield', '$TNX', 'live'], ['yield30', '30-year yield', '$TYX', 'live'], ['dollar', 'Dollar', 'UUP', 'live'],
    ['oil', 'Oil', '/CLZ6', 'live'], ['gold', 'Gold', '/GCZ6', 'live'], ['bitcoin', 'Bitcoin', '/BTCX6', 'live'], ['credit', 'Junk bonds', 'HYG', 'live']]);
  const y = row(b, 'yield10'); near(y.value, 5.113); near(y.base, 4.998); near(y.change, 11.5, 1e-6); assert.equal(y.unit, 'yield'); assert.equal(y.tag, null);
  // 15 minutes ago = 9:15:30; the newest minute that had ended by then is the 9:14 bar (index 44), 16 minutes of 0.01 below the last.
  near(y.recent, 1.6, 1e-6); assert.deepEqual([y.day, y.now], [1, 1]);
  const d = row(b, 'dollar'); assert.equal(d.value, 29.43); near(d.change, (29.43 / 29.35 - 1) * 100); near(d.recent, (29.43 / (29.43 - 0.016) - 1) * 100); assert.equal(d.unit, 'price');
  const oil = row(b, 'oil'); assert.equal(oil.value, 88.62); assert.equal(oil.base, 86.53); near(oil.change, (88.62 - 86.53) / 86.53 * 100); near(oil.recent, (88.62 / 88 - 1) * 100); assert.deepEqual([oil.day, oil.now], [1, 1]);
  const gold = row(b, 'gold'); near(gold.change, -118.2 / 4000.5 * 100, 1e-9); assert.deepEqual([gold.day, gold.now], [-1, -1]); near(row(b, 'bitcoin').change, -3125 / 74725 * 100);
  near(row(b, 'credit').change, (77 / 77.35 - 1) * 100); near(row(b, 'yield30').change, 8.6, 1e-6);
  // UUP's quote sat for 45 seconds with the feed fine, and the yield indexes tick every few seconds: none of it is stale.
  assert.equal(b.rows.some(r => r.stale), false);
  const quiet = market(now); quiet.quotes.HYG.t = now - 6 * MIN; quiet.quotes['/CL'].t = now - 6 * MIN; const q = macroBoard(quiet);
  assert.equal(row(q, 'credit').stale, true); assert.equal(row(q, 'oil').stale, true); assert.equal(macroBoard({ ...market(now), feedStale: true }).rows.every(r => r.stale), true);
});

test('the read: headwind, tailwind or mixed from the 10-year yield and the dollar only; oil, gold and bitcoin do not feed it', () => {
  const now = OPEN + 60 * MIN + 30e3, head = macroBoard(market(now));
  assert.equal(head.read.state, 'headwind'); assert.equal(head.read.from, 'yield and dollar');
  assert.equal(head.words[0], 'Headwind: the 10-year yield and the dollar are both up today and both rising over the last 15 minutes.');
  // Up today but the dollar is falling over the last 15 minutes: mixed, and the words say which side is doing what.
  const mixed = macroBoard(market(now, { uupStep: -0.001 }));
  assert.equal(mixed.read.state, 'mixed'); assert.equal(mixed.words[0], 'Mixed: the 10-year yield is up today and rising over the last 15 minutes; the dollar is up today and falling.');
  // Both down on the day and both falling.
  const m = market(now, { tnxStep: -0.01, uupStep: -0.001 }); m.quotes.$TNX.prevClose = 52; m.quotes.UUP.prevClose = 29.6;
  const tail = macroBoard(m); assert.equal(tail.read.state, 'tailwind'); assert.equal(tail.words[0], 'Tailwind: the 10-year yield and the dollar are both down today and both falling over the last 15 minutes.');
  // Oil, gold and bitcoin turned upside down change nothing.
  const flipped = market(now); for (const s of ['/CL', '/GC', '/BTC']) flipped.quotes[s].last = flipped.quotes[s].prevClose * 2 - flipped.quotes[s].last;
  assert.equal(macroBoard(flipped).read.state, 'headwind');
  // Ten minutes after the open there is no "15 minutes ago" yet: no read, never a guess.
  const early = macroBoard(market(OPEN + 10 * MIN)); assert.equal(early.read.state, 'unknown'); assert.equal(row(early, 'yield10').recent, null); assert.match(early.words[0], /^No read yet: waiting/);
  assert.equal(macroBoard({ ...market(now), minutes: 5 }).minutes, 5);
  // A move too small to show (0.00%) is flat, not rising: the dollar up 0.003% over 15 minutes does not make a headwind.
  const tiny = market(now); tiny.minute.UUP = bars(OPEN, 60, 29.4291); const t = macroBoard(tiny);
  assert.equal(row(t, 'dollar').now, 0); assert.equal(t.read.state, 'mixed'); assert.equal(t.words[0], 'Mixed: the 10-year yield is up today and rising over the last 15 minutes; the dollar is up today and flat.');
});

test('credit not confirming: HYG down 0.10% or more while QQQ is up 0.10% or more, regular hours only; both numbers are settings', () => {
  const now = OPEN + 60 * MIN + 30e3, at = (hyg, qqq, extra = {}) => { const m = market(now); m.quotes.HYG = { last: 100 + hyg, prevClose: 100, t: now - 1000 }; m.quotes.QQQ = { last: 100 + qqq, prevClose: 100, t: now - 1000 }; return macroBoard({ ...m, ...extra }); };
  const yes = at(-0.45, 0.2); assert.equal(yes.credit.notConfirming, true); assert.equal(yes.words.at(-1), 'Credit not confirming: junk bonds (HYG) are down 0.45% while QQQ is up 0.20%.');
  assert.equal(at(-0.1, 0.1).credit.notConfirming, true, 'exactly at both numbers counts');
  for (const [hyg, qqq] of [[-0.09, 0.5], [-0.5, 0.09], [0.3, 0.5], [-0.5, -0.5]]) assert.equal(at(hyg, qqq).credit.notConfirming, false, hyg + ' / ' + qqq);
  assert.equal(at(-0.45, 0.2, { creditHygPct: 0.5 }).credit.notConfirming, false); assert.equal(at(-0.45, 0.2, { creditQqqPct: 0.25 }).credit.notConfirming, false);
  assert.equal(at(-0.45, 0.2, { open: false }).credit.notConfirming, false, 'not outside regular hours');
  assert.equal(at(-0.45, 0.2).words.some(w => /credit/i.test(w)), true); assert.equal(at(0.1, 0.2).words.some(w => /credit/i.test(w)), false);
});

test('after 2:00 PM CT the yield indexes stop: the 10-year row reads the note future, flipped, and the 30-year shows its last value', () => {
  const now = ct(12, 14, 2), m = market(now); m.quotes.$TNX.t = ct(12, 14, 0) - 6000; m.quotes.$TYX.t = ct(12, 14, 0) - 6000; m.minute.UUP = bars(OPEN, 332, 29.4); // the indexes' last tick: 1:59:54 PM
  const b = macroBoard(m), y = row(b, 'yield10'), t = row(b, 'yield30');
  assert.deepEqual([y.mode, y.source, y.value, y.tag], ['future', '/ZNZ6', null, 'from the 10-year note future']);
  near(y.change, (105.390625 - 106.03125) / 106.03125 * 100); assert.deepEqual([y.day, y.now], [1, 1], 'the note future is down and falling: the yield is up and rising');
  assert.deepEqual([t.mode, t.tag, t.recent, t.now, t.stale], ['close', 'stopped for the day', null, null, false]); near(t.value, 5.442); near(t.change, 8.6, 1e-6);
  assert.equal(row(b, 'dollar').mode, 'live'); assert.equal(b.read.state, 'headwind'); assert.equal(b.read.from, 'yield from the note future');
  assert.equal(b.words[1], 'The yield side is read from the 10-year note future, flipped: the yield index stops at 2:00 PM CT.');
  // A minute of silence is not a stop: 60 seconds after its last tick the index still counts as updating.
  const soon = market(ct(12, 14, 1)); soon.quotes.$TNX.t = ct(12, 14, 0); assert.equal(row(macroBoard(soon), 'yield10').mode, 'live');
});

test('stock market closed: the yield and dollar rows read the note and euro futures, flipped, with no made-up price; the rest show their close', () => {
  const now = ct(12, 18), m = market(OPEN + 60 * MIN); m.now = now; m.open = false;
  for (const q of Object.values(m.quotes)) q.t = now - 1000;
  m.quotes.UUP.last = 99; m.quotes.HYG.last = 99; m.quotes.$TYX.last = 99; // after-hours prints are ignored
  m.minute = { QQQ: bars(OPEN, 390, 690), $TNX: bars(OPEN, 331, 51, 0, 0), $TYX: bars(OPEN, 331, 54.4, 0, 0), UUP: bars(OPEN, 390, 29.44), HYG: bars(OPEN, 390, 77.1) };
  m.daily = Object.fromEntries(['QQQ', '$TNX', '$TYX', 'UUP', 'HYG'].map(s => [s, [dailyBar(10, 1), dailyBar(11, { QQQ: 690, $TNX: 49.98, $TYX: 53.56, UUP: 29.35, HYG: 77.35 }[s])]]));
  for (const k of Object.keys(m.samples)) m.samples[k] = m.samples[k].map(x => ({ ...x, t: x.t - (OPEN + 60 * MIN) + now }));
  const b = macroBoard({ ...m, settleChangedAt: Object.fromEntries(MACRO_ROOTS.map(r => [r, now - 1000])) }), y = row(b, 'yield10'), d = row(b, 'dollar');
  assert.deepEqual([y.mode, y.source, y.value, y.tag], ['future', '/ZNZ6', null, 'from the 10-year note future']); assert.deepEqual([y.day, y.now], [1, 1]);
  assert.deepEqual([d.mode, d.source, d.value, d.tag], ['future', '/6EZ6', null, 'from the euro future']); near(d.change, (1.1063 - 1.11065) / 1.11065 * 100); assert.deepEqual([d.day, d.now], [1, 1], 'the euro is down and falling: the dollar is up and rising');
  assert.equal(b.read.state, 'headwind'); assert.equal(b.read.from, 'futures'); assert.equal(b.words[1], 'Read from the 10-year note and euro futures, flipped, because the stock market is closed.');
  // The 30-year yield and HYG: the session's close against the close before it, tagged closed.
  const t = row(b, 'yield30'), c = row(b, 'credit');
  assert.deepEqual([t.mode, t.tag, t.stale, t.now], ['close', 'closed', false, null]); near(t.value, 5.44); near(t.change, 8.4, 1e-6); assert.equal(t.time, OPEN + 331 * MIN, 'its last minute ended at 2:01 PM CT');
  assert.deepEqual([c.mode, c.tag, c.value], ['close', 'closed', 77.1]); near(c.change, (77.1 / 77.35 - 1) * 100); assert.equal(b.credit.notConfirming, false);
  // Oil, gold and bitcoin stay live.
  assert.deepEqual(['oil', 'gold', 'bitcoin'].map(k => [row(b, k).mode, row(b, k).tag, row(b, k).stale]), [['live', null, false], ['live', null, false], ['live', null, false]]); assert.deepEqual(b.notes, []);
  // 6:00 PM CT with no settlement change seen since 4:00 PM: the change may still be from the day-before's settlement.
  assert.match(macroBoard(m).notes[0], /day-before's settlement/);
  // The other way round: the futures up and rising is a tailwind.
  const up = structuredClone(m); up.quotes['/ZN'].last = 106.5; up.quotes['/6E'].last = 1.12; assert.equal(macroBoard(up).read.state, 'tailwind');
  // The 4:00 to 5:00 PM CT daily break: the futures' last move is not a move now, so there is no read (it said Mixed, 2026-11-12).
  const brk = ct(12, 16, 30), paused = structuredClone(m); for (const k of Object.keys(paused.samples)) paused.samples[k] = paused.samples[k].map(x => ({ ...x, t: x.t - 90 * MIN })); for (const q of Object.values(paused.quotes)) q.t = brk - 31 * MIN;
  const p = macroBoard({ ...paused, now: brk }); assert.deepEqual([row(p, 'yield10').day, row(p, 'yield10').now], [1, 1], 'the rows still show the last move'); assert.equal(p.read.state, 'unknown'); assert.match(p.words[0], /^No read: the note and euro futures are not trading now/);
  // Saturday: nothing trades. The last prices stay, tagged, never stale, and there is no read.
  const sat = ct(14, 12), w = macroBoard({ ...m, now: sat });
  assert.equal(w.read.state, 'unknown'); assert.match(w.words[0], /^No read: the note and euro futures are not trading now/); assert.deepEqual([row(w, 'oil').tag, row(w, 'oil').stale, row(w, 'oil').value], ['not trading now', false, 88.62]);
});

test('the reader: the nine quotes ride in the one request; the history rides the paced queue ahead of the funds, one request every 3 seconds', async () => {
  let now = OPEN + 60 * MIN; const asked = { quotes: [], minute: [], daily: [] }, saved = { themes: [{ symbol: 'SMH', label: 'Semis' }], sectors: [{ symbol: 'XLK', label: 'Technology' }], megacaps: [{ symbol: 'XLK', label: 'the mega-caps list has its own test; here it repeats XLK' }] };
  const key = s => MACRO_ROOTS.includes(s.slice(1)) ? s + (s === '/BTC' ? 'X26' : 'Z26') : s;
  const api = {
    quotes: async list => { asked.quotes.push(list); return Object.fromEntries(list.filter(s => !['/ES', '/NQ', '/RTY', '/YM'].includes(s)).map(s => [key(s), { quote: { lastPrice: 101, closePrice: 100, openPrice: 100, tradeTime: now - 500, quoteTime: now - 500 } }])); },
    priceHistory: async (sym, p) => { asked.minute.push(sym); if (sym === '/GC' && asked.minute.filter(s => s === '/GC').length === 1) throw Error('boom'); assert.equal(p.needExtendedHoursData, sym.startsWith('/') ? 'true' : 'false'); return { candles: bars(OPEN, 60, 100) }; },
    history: async sym => { asked.daily.push(sym); return { candles: [dailyBar(10, 90), dailyBar(11, 100)] }; },
  };
  const logs = [], r = new BreadthReader({ api: () => api, connected: () => true, settings: () => saved, now: () => now, window: () => [OPEN, OPEN + 390 * MIN], log: t => logs.push(t) });
  r.slow = async () => {}; // the other panels' history is not under test here
  const step = async ms => { now += ms; await r.tick(); await new Promise(y => setImmediate(y)); };
  await step(0); assert.equal(asked.quotes[0].length, BREADTH_QUOTES.length + 1, 'XLK is the only extra symbol'); for (const s of MACRO_QUOTES) assert.ok(asked.quotes[0].includes(s), s);
  assert.deepEqual(asked.minute, ['/CL'], 'one request'); await step(1000); assert.equal(asked.minute.length, 1, 'nothing more inside the 3-second pause');
  await step(2000); assert.deepEqual(asked.minute, ['/CL', '/GC']); assert.match(logs[0], /GC seed history not read: boom/);
  for (const ms of [15e3, 3000, 3000, 3000, 3000, 3000, 3000, 3000, 3000]) await step(ms);
  assert.deepEqual(asked.minute, ['/CL', '/GC', '/BTC', '/ZN', '/6E', '$TNX', '$TYX', '/GC', 'UUP', 'HYG', 'XLK'], 'the five futures once, then the four index and fund symbols, then the funds; the failed one again after 30 seconds');
  for (let i = 0; i < 6; i++) await step(3000);
  assert.deepEqual(asked.daily, [...MACRO_FUNDS, 'XLK', 'SMH'], 'then daily bars, once a day');
  await step(3000); await step(3000); assert.equal(asked.minute.length, 11, 'then nothing is due: the futures are not asked again');
  r.minute.QQQ = bars(OPEN, 60, 100); const s = r.snapshot(), m = s.macro;
  assert.deepEqual(m.rows.map(x => x.source), ['$TNX', '$TYX', 'UUP', '/CLZ6', '/GCZ6', '/BTCX6', 'HYG']); assert.equal(m.minutes, 15);
  near(m.rows[0].value, 10.1); near(m.rows[0].change, 10); near(m.rows[0].recent, 10); near(m.rows[3].change, 1); near(m.rows[3].recent, 1, 1e-9); assert.equal(m.read.state, 'headwind');
  assert.equal(s.settings.macroMinutes, 15); assert.equal(s.rotation.sectors.rows.length, 1, 'the Sectors board is its own list still');
  // A gap of three minutes in a future's samples asks for its history again.
  await step(4 * MIN); await step(3000); assert.ok(asked.minute.slice(11).includes('/CL'));
  r.stop();
});

test('a move too small to count is flat: under 0.02% for prices and half a hundredth of a percent for yields; both are settings', () => {
  assert.deepEqual([BREADTH_DEFAULTS.macroMovePct, BREADTH_DEFAULTS.macroMoveYield], [0.02, 0.5]);
  const s = normaliseBreadthSettings({ macroMovePct: 0, macroMoveYield: '1.26' }); assert.deepEqual([s.macroMovePct, s.macroMoveYield], [0, 1.26]);
  const bad = normaliseBreadthSettings({ macroMovePct: 2, macroMoveYield: -1 }); assert.deepEqual([bad.macroMovePct, bad.macroMoveYield], [0.02, 0.5]);
  // Seen live on 2026-11-12, 3:20 PM CT: the euro future down 0.01% over 15 minutes made a Headwind that was gone ten seconds later.
  const now = ct(12, 18), m = market(OPEN + 60 * MIN); m.now = now; m.open = false; for (const q of Object.values(m.quotes)) q.t = now - 1000;
  const set = (zn, eur) => { m.samples.ZN = [{ t: now - 16 * MIN, v: 105.390625 * (1 + zn / 100) }]; m.samples['6E'] = [{ t: now - 16 * MIN, v: 1.1063 * (1 + eur / 100) }]; return macroBoard(m); };
  const small = set(0.05, 0.014); assert.deepEqual([row(small, 'yield10').now, row(small, 'dollar').now], [1, 0]); assert.equal(small.read.state, 'mixed');
  assert.equal(small.words[0], 'Mixed: the 10-year yield is up today and rising over the last 15 minutes; the dollar is up today and flat.');
  assert.equal(set(0.05, 0.02).read.state, 'headwind', 'a move that shows as 0.02% counts');
  assert.equal(set(0.015, 0.05).read.state, 'mixed', 'one step of the note future (0.015%) is flat');
  assert.equal(macroBoard({ ...set(0, 0) && m, movePct: 0 }).read.state, 'mixed'); set(0.05, 0.014); assert.equal(macroBoard({ ...m, movePct: 0 }).read.state, 'headwind', 'with the floor at 0 any move that shows counts');
  // Oil follows the same floor; it never feeds the read.
  m.samples.CL = [{ t: now - 16 * MIN, v: 88.62 * 1.0001 }]; assert.equal(row(macroBoard(m), 'oil').now, 0);
  // Yields, in stock hours: 0.3 hundredths over 15 minutes is flat, 0.5 counts.
  const at = OPEN + 60 * MIN + 30e3, y = step => row(macroBoard(market(at, { tnxStep: step })), 'yield10');
  assert.equal(y(0.3 / 160).now, 0); near(y(0.3 / 160).recent, 0.3, 1e-6); assert.equal(y(0.5 / 160).now, 1); assert.equal(y(-0.5 / 160).now, -1);
  assert.equal(row(macroBoard({ ...market(at, { tnxStep: 0.3 / 160 }), moveYield: 0 }), 'yield10').now, 1);
  assert.equal(macroBoard(market(at, { tnxStep: 0.3 / 160 })).read.state, 'mixed');
});

test('the read changes only after the new one has held 30 seconds; a flip that goes back is never shown; the time is a setting', () => {
  assert.equal(BREADTH_DEFAULTS.macroHoldSeconds, 30); assert.equal(normaliseBreadthSettings({ macroHoldSeconds: 0 }).macroHoldSeconds, 0); assert.equal(normaliseBreadthSettings({ macroHoldSeconds: 999 }).macroHoldSeconds, 30);
  const T = OPEN + 60 * MIN; let h = holdRead(null, 'headwind', T, 30);
  assert.deepEqual(h, { shown: 'headwind', pending: null, since: null, at: T }, 'the first read is shown at once');
  h = holdRead(h, 'mixed', T + 1000, 30); assert.deepEqual([h.shown, h.pending, h.since], ['headwind', 'mixed', T + 1000]);
  h = holdRead(h, 'mixed', T + 20e3, 30); assert.deepEqual([h.shown, h.pending, h.since], ['headwind', 'mixed', T + 1000], 'still waiting, counted from the first second');
  const back = holdRead(h, 'headwind', T + 25e3, 30); assert.deepEqual([back.shown, back.pending], ['headwind', null], 'it went back: nothing was shown');
  assert.equal(holdRead(back, 'mixed', T + 26e3, 30).since, T + 26e3, 'and a new change starts counting again');
  assert.equal(holdRead(h, 'mixed', T + 30e3, 30).shown, 'headwind'); h = holdRead(h, 'mixed', T + 31e3, 30); assert.deepEqual([h.shown, h.pending], ['mixed', null], 'held 30 seconds: shown');
  // A different new read restarts the count; "no read" is never held back, in or out; 0 seconds = at once; an old record is not used.
  let p = holdRead(h, 'headwind', T + 40e3, 30); p = holdRead(p, 'tailwind', T + 50e3, 30); assert.deepEqual([p.shown, p.pending, p.since], ['mixed', 'tailwind', T + 50e3]);
  assert.equal(holdRead(p, 'unknown', T + 51e3, 30).shown, 'unknown'); assert.equal(holdRead({ shown: 'unknown', pending: null, since: null, at: T }, 'headwind', T + 1000, 30).shown, 'headwind');
  assert.equal(holdRead(h, 'headwind', T + 40e3, 0).shown, 'headwind'); assert.equal(holdRead(h, 'headwind', T + 31e3 + 61e3, 30).shown, 'headwind');
  // On the board: the badge keeps the read shown, tagged, and the words say what the rows point to now.
  const now = T + 30e3, head = macroBoard(market(now)), held = head.hold; assert.equal(head.read.changing, false); assert.equal(head.holdSeconds, 30);
  const flat = market(now + 1000); flat.minute.UUP = bars(OPEN, 60, 29.4291); const b = macroBoard({ ...flat, held });
  assert.deepEqual([b.read.state, b.read.raw, b.read.changing], ['headwind', 'mixed', true]);
  assert.deepEqual(b.words.slice(0, 2), ['Headwind, may be changing: it switches to Mixed if that holds for 30 seconds.', 'Right now: the 10-year yield is up today and rising over the last 15 minutes; the dollar is up today and flat.']);
  assert.equal(row(b, 'dollar').now, 0, 'the rows are never held back');
  const later = market(now + 32e3); later.minute.UUP = flat.minute.UUP; const c = macroBoard({ ...later, held: { ...b.hold, at: now + 31e3 } });
  assert.deepEqual([c.read.state, c.read.changing, c.words[0]], ['mixed', false, 'Mixed: the 10-year yield is up today and rising over the last 15 minutes; the dollar is up today and flat.']);
  assert.equal(macroBoard({ ...flat, held, holdSeconds: 0 }).read.state, 'mixed');
});

test('the reader remembers the read shown from one second to the next', async () => {
  let now = OPEN + 60 * MIN, last = 101; const key = s => MACRO_ROOTS.includes(s.slice(1)) ? s + (s === '/BTC' ? 'X26' : 'Z26') : s;
  const api = { quotes: async list => Object.fromEntries(list.map(s => [key(s), { quote: { lastPrice: s === 'UUP' ? last : 101, closePrice: 100, openPrice: 100, tradeTime: now - 500, quoteTime: now - 500 } }])),
    priceHistory: async () => ({ candles: bars(OPEN, 60, 100) }), history: async () => ({ candles: [dailyBar(10, 90), dailyBar(11, 100)] }) };
  const r = new BreadthReader({ api: () => api, connected: () => true, settings: () => ({ sectors: [{ symbol: 'XLK' }], themes: [{ symbol: 'XLK' }], megacaps: [{ symbol: 'XLK' }] }), now: () => now, window: () => [OPEN, OPEN + 390 * MIN], log: () => {} });
  const step = async ms => { now += ms; await r.tick(); await new Promise(y => setImmediate(y)); };
  for (let i = 0; i < 12; i++) await step(3000); // the history fills in
  assert.equal(r.last.macro.read.state, 'headwind');
  last = 100.001; await step(1000); assert.deepEqual([r.last.macro.read.state, r.last.macro.read.raw, r.last.macro.read.changing], ['headwind', 'mixed', true], 'the dollar went flat: not shown yet');
  for (let i = 0; i < 29; i++) await step(1000); assert.equal(r.last.macro.read.state, 'headwind');
  await step(2000); assert.deepEqual([r.last.macro.read.state, r.last.macro.read.changing], ['mixed', false], 'after 30 seconds it is');
  r.stop();
});
