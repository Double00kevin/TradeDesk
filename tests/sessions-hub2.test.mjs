// residuals-hub2 items 6 and 9 (F18.01 session groups for CBOT grains and YM; F18.02 auction-print inclusion/exclusion).
// Rules: docs/SESSIONS.md#groups and #auction-prints. Expected values are worked by hand (CDT = UTC−5 until 1 Nov 2026,
// CST = UTC−6 after), not taken from the implementation. Grain hours: CME Group published hours (unconfirmed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sessionStart, tradingDate, rthWindow, segmentStart, setSessionCalendar, sessionKey, resolveSession, SessionTracker, sessionFor, hasSession } from '../src/core/session.mjs';
import { installCalendar } from '../src/core/calendar.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { AuctionPrints, auctionPrints, sessionTotals } from '../src/core/auctions.mjs';
import { computeStudy, checkStudyParams, studyParams } from '../src/core/studylib.mjs';
import { SessionClock } from '../src/core/rule-inputs.mjs';

const TABLE = JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8'));
const Z = iso => Date.parse(iso), iso = ms => new Date(ms).toISOString().replace('.000', '');
const withCal = fn => { const cal = installCalendar(TABLE); try { return fn(cal); } finally { setSessionCalendar(null); } };

test('session keys: grains and YM resolve to their own group; every other instrument is its bare exchange', () => {
  assert.equal(sessionKey('CBOT', 'ZC'), 'CBOT:ZC'); assert.equal(sessionKey('CBOT', 'ZCZ6'), 'CBOT:ZC'); assert.equal(sessionKey('CBOT', 'KEH7'), 'CBOT:KE');
  assert.equal(sessionKey('CBOT', 'YMZ6'), 'CBOT:YM'); assert.equal(sessionKey('CBOT', 'MYMZ6'), 'CBOT:MYM');
  for (const [ex, sym] of [['CBOT', 'ZNZ6'], ['CBOT', 'ZBZ6'], ['CME', 'ESZ6'], ['CME', '6EZ6'], ['NYMEX', 'CLZ6'], ['COMEX', 'GCZ6'], ['US', 'SPY'], ['EUREX', 'FDAXZ6'], ['CME', 'ZC']]) assert.equal(sessionKey(ex, sym), ex, ex + ' ' + sym);
  assert.equal(resolveSession('CBOT:ZCZ6').group, 'cbot-grains'); assert.equal(resolveSession('CBOT').group, null);
  assert.equal(sessionFor('CBOT:ZC').openHour, 19); assert.equal(sessionFor('CBOT').openHour, 17); assert.equal(sessionFor('XYZ').zone, 'America/Chicago');
  assert.ok(hasSession('CBOT:ZC')); assert.ok(!hasSession('XYZ'));
});

test('grain hours without a calendar: 19:00 CT open for the next trade date, RTH 08:30–13:20, Sunday open 19:00', () => {
  setSessionCalendar(null);
  // Wed 21 Oct 2026 13:25 CDT = 18:25Z: after the grain day session (08:30–13:20 CDT = 13:30Z–18:20Z); rates' RTH runs to 15:00.
  const t = Z('2026-10-21T18:25:00Z');
  assert.deepEqual(rthWindow('CBOT:ZC', t).map(iso), ['2026-10-21T13:30:00Z', '2026-10-21T18:20:00Z']);
  assert.ok(t >= rthWindow('CBOT:ZC', t)[1], 'a 13:25 CT ZC print is outside the day session');
  assert.deepEqual(rthWindow('CBOT', t).map(iso), ['2026-10-21T13:30:00Z', '2026-10-21T20:00:00Z']);
  assert.equal(iso(sessionStart('CBOT:ZC', t)), '2026-10-21T00:00:00Z'); // Tue 20 Oct 19:00 CDT
  assert.equal(iso(sessionStart('CBOT', t)), '2026-10-20T22:00:00Z'); // Tue 17:00 CDT
  assert.equal(tradingDate('CBOT:ZC', t), '2026-10-21');
  // Sun 18 Oct 18:30 CDT: grains not yet open (Sunday open 19:00) — still Friday's session; rates opened at 17:00 for Monday.
  const sun = Z('2026-10-18T23:30:00Z');
  assert.equal(iso(sessionStart('CBOT:ZC', sun)), '2026-10-16T00:00:00Z'); assert.equal(tradingDate('CBOT:ZC', sun), '2026-10-16');
  assert.equal(iso(sessionStart('CBOT', sun)), '2026-10-18T22:00:00Z'); assert.equal(tradingDate('CBOT', sun), '2026-10-19');
  assert.equal(tradingDate('CBOT:ZC', Z('2026-10-19T00:00:00Z')), '2026-10-19'); // Sun 19:00 CDT → Monday
  // RTH segments: the night session (with the 07:45–08:30 break) is the pre-RTH segment, the day session the RTH one.
  assert.equal(iso(segmentStart('CBOT:ZC', Z('2026-10-21T12:50:00Z'), 'rth')), '2026-10-21T00:00:00Z'); // 07:50 CDT, in the break
  assert.equal(iso(segmentStart('CBOT:ZC', Z('2026-10-21T14:00:00Z'), 'rth')), '2026-10-21T13:30:00Z');
  // A tracker on the key rolls at 19:00 CT, one on the exchange at 17:00 CT: the same prints fall in the same sessions.
  const a = new SessionTracker('CBOT:ZC'), b = new SessionTracker('CBOT'), prints = ['2026-10-20T18:00:00Z', '2026-10-21T00:00:30Z', '2026-10-21T18:19:00Z', '2026-10-22T00:01:00Z'].map(Z);
  assert.deepEqual(prints.map(p => a.update(p)), prints.map(p => b.update(p)));
  assert.equal(iso(a.start), '2026-10-22T00:00:00Z'); assert.equal(iso(b.start), '2026-10-21T22:00:00Z');
});

test('every non-grain, non-YM instrument: session functions are identical through its key (with and without the calendar)', () => {
  const cases = [['CME', 'ESZ6'], ['CBOT', 'ZNZ6'], ['NYMEX', 'CLZ6'], ['COMEX', 'GCZ6'], ['CME', '6EZ6'], ['US', 'SPY'], ['EUREX', 'FDAXZ6']];
  const times = []; for (let ms = Z('2026-11-20T00:00:00Z'); ms < Z('2026-12-01T00:00:00Z'); ms += 37 * 60e3) times.push(ms); // spans Thanksgiving
  for (const cal of [false, true]) {
    if (cal) installCalendar(TABLE); else setSessionCalendar(null);
    try {
      for (const [ex, sym] of cases) for (const ms of times) {
        const k = ex + ':' + sym;
        assert.equal(sessionStart(k, ms), sessionStart(ex, ms), k); assert.equal(tradingDate(k, ms), tradingDate(ex, ms), k);
        assert.deepEqual(rthWindow(k, ms), rthWindow(ex, ms), k); assert.equal(segmentStart(k, ms, 'rth'), segmentStart(ex, ms, 'rth'), k);
      }
    } finally { setSessionCalendar(null); }
  }
});

test('grains and YM with the calendar: grain close 13:20, break, early close 12:05; YM on the equity calendar (Good Friday)', () => withCal(cal => {
  const zc = cal.marketState('CBOT', 'ZCZ6', Z('2026-10-21T18:25:00Z'));
  assert.equal(zc.state, 'closed'); assert.match(zc.reason, /after the session close; next open 2026-10-21 19:00/);
  assert.equal(cal.marketState('CBOT', 'ZNZ6', Z('2026-10-21T18:25:00Z')).state, 'open'); // rates: regular hours
  assert.equal(cal.marketState('CBOT:ZC', null, Z('2026-10-21T18:25:00Z')).state, 'closed'); // a key works as the exchange argument
  const brk = cal.marketState('CBOT', 'ZC', Z('2026-10-21T13:00:00Z')); // 08:00 CDT
  assert.equal(brk.state, 'closed'); assert.match(brk.reason, /daily break 07:45–08:30/);
  assert.equal(cal.marketState('CBOT', 'ZC', Z('2026-10-21T13:20:00Z')).state, 'pre-open'); // 08:20 CDT, 15 min before 08:30
  assert.equal(cal.marketState('CBOT', 'ZC', Z('2026-10-21T14:00:00Z')).phase, 'regular');
  assert.equal(cal.marketState('CBOT', 'ZC', Z('2026-10-21T03:00:00Z')).phase, 'overnight'); // Tue 22:00 CDT
  const day = cal.daySchedule('CBOT', 'ZC', '2026-10-21');
  assert.equal(iso(day.open), '2026-10-21T00:00:00Z'); assert.equal(iso(day.close), '2026-10-21T18:20:00Z');
  assert.deepEqual(cal.auctions('CBOT', 'ZC', '2026-10-21').map(a => a.kind + ' ' + iso(a.ms)), ['opening auction 2026-10-21T00:00:00Z', 'day-session opening 2026-10-21T13:30:00Z']);
  // Christmas Eve (CST): grains close 12:05 → RTH 08:30–12:05 CST = 14:30Z–18:05Z through the session hook.
  assert.deepEqual(rthWindow('CBOT:ZC', Z('2026-12-24T16:00:00Z')).map(iso), ['2026-12-24T14:30:00Z', '2026-12-24T18:05:00Z']);
  // Good Friday 3 Apr 2026 (CDT): equity closes 08:15 (before the 08:30 RTH open → empty RTH); rates 10:15.
  const gf = Z('2026-04-03T14:00:00Z');
  assert.deepEqual(rthWindow('CBOT:YM', gf).map(iso), ['2026-04-03T13:15:00Z', '2026-04-03T13:15:00Z']);
  assert.deepEqual(rthWindow('CBOT', gf).map(iso), ['2026-04-03T13:30:00Z', '2026-04-03T15:15:00Z']);
  // Good Friday grains: closed (no session for 3 April) — the Thursday-evening open is moved back.
  assert.equal(cal.daySchedule('CBOT', 'ZC', '2026-04-03').status, 'closed');
  assert.equal(tradingDate('CBOT:ZC', Z('2026-04-03T15:00:00Z')), '2026-04-02');
  // Rule session clocks follow the group too.
  const clock = new SessionClock('CBOT', 'ZC', cal);
  assert.equal(iso(clock.at(Z('2026-10-21T18:25:00Z')).start), '2026-10-21T00:00:00Z');
}));

// ---- auction prints (F18.02) ---------------------------------------------------------------------------------------------
// Tue 20 Oct 2026, ES (CME equity): the session for Wed 21 Oct opens 17:00 CDT = 22:00Z (the scheduled opening auction).
const OPEN = Z('2026-10-20T22:00:00Z') * 1000, us = (s) => OPEN + Math.round(s * 1e6);
function esTape() {
  const t = new Tape(16);
  t.push(us(-120), 23990, 1, 1);   // r0 16:58:00, before the open (data held before every window)
  t.push(us(0.4), 24000, 120, 0);  // r1 17:00:00.400, no side → auction print
  t.push(us(0.5), 24004, 5, 1);    // r2 17:00:00.500, buyer aggressor → not
  t.push(us(1.0), 24001, 3, 0);    // r3 17:00:01.000, no side but at auction + 1 s (excluded bound) → not
  t.push(us(30), 23996, 2, -1);    // r4 17:00:30
  return t;
}
const fp = rows => { const m = new Map(); for (const [tick, size, side] of rows) { const r = m.get(tick) || [0, 0, 0]; r[side > 0 ? 1 : side < 0 ? 0 : 2] += size; m.set(tick, r); } return m; };
const esBars = () => [
  { start: OPEN - 120e6, end: OPEN - 60e6, first: 0, last: 0, volume: 1, fp: fp([[23990, 1, 1]]), open: 23990, high: 23990, low: 23990, close: 23990 },
  { start: OPEN, end: OPEN + 60e6, first: 1, last: 4, volume: 130, fp: fp([[24000, 120, 0], [24004, 5, 1], [24001, 3, 0], [23996, 2, -1]]), open: 24000, high: 24004, low: 23996, close: 23996 },
];
const market = { inst: { exchange: 'CME', root: 'ES', symbol: 'ESZ6' } };

test('auction prints: no side within [auction, auction + 1 s) of a scheduled auction; cancelled, sided or later prints are not', () => withCal(cal => {
  const t = esTape(); t.push(us(0.2), 24000, 7, 0, FLAG.CANCELLED); // r5 cancelled, no side, inside the window → not
  const a = auctionPrints(t, { exchange: 'CME', root: 'ES', cal });
  assert.deepEqual([...a.rows], [1]); assert.deepEqual(a.count(), { prints: 1, volume: 120 });
  assert.ok(a.available);
  const none = auctionPrints(t, { exchange: 'CME', root: 'ES', cal: null }); // no calendar: nothing scheduled, nothing identified
  assert.equal(none.available, false); assert.equal(none.rows.size, 0);
  // Incremental: a later no-side print at the 17:00 open of the next day is found by the next scan.
  const inc = new AuctionPrints({ exchange: 'CME', root: 'ES', cal }).scan(t);
  t.push(OPEN + 86400e6 + 300e3, 24010, 9, 0); assert.ok(inc.scan(t).has(6));
}));

test('Session stats recount: auction prints left out of volume, sides, trades, VWAP and profile; counts stated', () => withCal(cal => {
  const t = esTape(), a = auctionPrints(t, { exchange: 'CME', root: 'ES', cal });
  const inc = sessionTotals(t, 1), exc = sessionTotals(t, 1, a);
  assert.deepEqual({ v: inc.totals.volume, n: inc.totals.trades, u: inc.totals.unknown, x: inc.totals.excludedPrints }, { v: 130, n: 4, u: 123, x: 0 });
  assert.deepEqual({ v: exc.totals.volume, n: exc.totals.trades, u: exc.totals.unknown, b: exc.totals.buy, s: exc.totals.sell, largest: exc.totals.largest, open: exc.totals.open, x: exc.totals.excludedPrints, xv: exc.totals.excludedVolume },
    { v: 10, n: 3, u: 3, b: 5, s: 2, largest: 5, open: 24004, x: 1, xv: 120 });
  assert.equal(exc.totals.pv / exc.totals.volume, 24001.5); // (24004·5 + 24001·3 + 23996·2) / 10
  assert.equal(exc.profile.has(24000), false); assert.deepEqual(exc.profile.get(24004), [0, 5, 0]);
}));

test('studies: setting auctions = exclude leaves auction prints out (Speed of Tape, VWAP session/anchored/rolling); include = unchanged', () => withCal(() => {
  const t = esTape(), bars = esBars(), sessionOf = startUs => sessionStart('CME', startUs / 1000);
  const run = (id, p) => computeStudy(id, bars, { p, tape: t, exchange: 'CME', market, sessionOf });
  // Speed of Tape, 60 s window ending at r4 (17:00:30): prints r1–r4 = 4 / 60 s, 130 contracts / 60 s; excluded: 3 prints, 10 contracts.
  assert.deepEqual(run('tapespeed', { window: 60 }), run('tapespeed', { window: 60, auctions: 'include' }));
  assert.equal(run('tapespeed', { window: 60 }).volume[1], 130 / 60);
  assert.equal(run('tapespeed', { window: 60, auctions: 'exclude' }).prints[1], 3 / 60);
  assert.equal(run('tapespeed', { window: 60, auctions: 'exclude' }).volume[1], 10 / 60);
  // VWAP anchored at 17:00 CT: include (24000·120 + 24004·5 + 24001·3 + 23996·2) / 130 = 24000 + 15/130; exclude 24001.5.
  const anch = { mode: 'anchored', anchor: '2026-10-20 17:00' };
  assert.ok(Math.abs(run('vwapx', anch).mid[1] - (24000 + 15 / 130)) < 1e-9);
  assert.deepEqual(run('vwapx', anch), run('vwapx', { ...anch, auctions: 'include' }));
  assert.equal(run('vwapx', { ...anch, auctions: 'exclude' }).mid[1], 24001.5);
  // Session VWAP (footprint sums): the session of bar 1 starts at 17:00; the auction print is subtracted from its footprint.
  assert.ok(Math.abs(run('vwapx', { mode: 'session' }).mid[1] - (24000 + 15 / 130)) < 1e-9);
  assert.equal(run('vwapx', { mode: 'session', auctions: 'exclude' }).mid[1], 24001.5);
  assert.equal(run('vwapx', { mode: 'session', auctions: 'exclude' }).mid[0], 23990); // the previous session: nothing to exclude
  // Rolling 60 s ending at r4: the window holds r1–r4 → same values as anchored here.
  assert.equal(run('vwapx', { mode: 'seconds', value: 60, auctions: 'exclude' }).mid[1], 24001.5);
  // The setting is validated like any other and defaults to include.
  assert.equal(studyParams('tapespeed', {}).auctions, 'include');
  assert.match(checkStudyParams('vwapx', { auctions: 'maybe' }).join(), /auctions must be one of include, exclude/);
}));
