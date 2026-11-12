// Sessions step 10b (F18.01–F18.04, F07.03 roll transforms, calendar parts of F09.06/F09.08; rules in docs/SESSIONS.md).
// Expected values are worked by hand from the exchanges' published rules in the comments (CST = UTC−6, CDT = UTC−5,
// EST = UTC−5, EDT = UTC−4), not from the implementation. The calendar is installed into src/core/session.mjs here the
// way the desk's pages install it (src/desk/calendar-install.ts); tests that need the weekday table uninstall it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { sessionStart, computeSessionStart, plainSessionStart, tradingDate, rthWindow, segmentStart, setSessionCalendar, sessionCalendar } from '../src/core/session.mjs';
import { Calendar, installCalendar, validateTable, mapMode, isAuctionPrint } from '../src/core/calendar.mjs';
import { readDefinition, segmentWindows, wallInstant, SESSION_PRESETS } from '../src/core/calendar-sessions.mjs';
import { rollCalendar, rollByActivity, buildContinuous, rollTransformPoints, defaultRollRule, businessDayTest, cycleContracts } from '../src/core/roll.mjs';
import { estimateLastTradeDate } from '../src/core/reference.mjs';
import { readActions, adjustBars, joinSymbolHistory } from '../src/core/corporate-actions.mjs';

const TABLE = JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8'));
const Z = iso => Date.parse(iso), iso = ms => new Date(ms).toISOString().replace('.000', '');
const withCal = fn => { const cal = installCalendar(TABLE); try { return fn(cal); } finally { setSessionCalendar(null); } };

test('F18.01 the checked-in table is valid, versioned, dated, sourced and has explicit ends; bad tables are refused', () => {
  assert.deepEqual(validateTable(TABLE), []);
  assert.equal(TABLE.version, 4); assert.equal(TABLE.published, '2026-11-12'); // v3: EUREX group; v4: the CME groups and Eurex through 2027
  for (const [id, g] of Object.entries(TABLE.groups)) assert.match(g.ends, /^\d{4}-\d{2}-\d{2}$/, id);
  assert.equal(TABLE.groups['cme-equity'].ends, '2028-01-02'); assert.equal(TABLE.groups['us-equities'].ends, '2028-12-31');
  assert.equal(TABLE.groups['cme-crypto'].ends, '2027-01-03'); // not extended in v4: CME's table shows near round-the-clock hours the session table does not hold
  // Every merged holiday moves its trading to a later date that is itself a trade date.
  for (const [g, days] of Object.entries(TABLE.days)) for (const e of days) if (e.status === 'merged') {
    const into = days.find(x => x.date === e.into); assert.ok(!into || into.status !== 'closed' && into.status !== 'merged', g + ' ' + e.date);
  }
  const bad = structuredClone(TABLE); bad.days['cme-equity'].push({ ...bad.days['cme-equity'][0] });
  assert.match(validateTable(bad).join(), /strictly increasing/);
  const bad2 = structuredClone(TABLE); bad2.days['cme-equity'][0].basis = 'nowhere';
  assert.match(validateTable(bad2).join(), /not a listed source/);
  const bad3 = structuredClone(TABLE); bad3.days['cme-equity'].find(e => e.status === 'merged').into = '2026-01-01';
  assert.match(validateTable(bad3).join(), /later `into`/);
  assert.throws(() => new Calendar(bad), /refused/);
});

test('F18.01 Thanksgiving 2026 on CME equity index: one trade date Friday from Wednesday 17:00, a halt Thursday, early close Friday 12:15 CT', () => withCal(cal => {
  // Wed 25 Nov 17:00 CST = 23:00Z opens trade date Fri 27 Nov (Thursday is merged into Friday, CME's holiday trade-date rule).
  for (const t of ['2026-11-26T00:00:00Z', '2026-11-26T17:59:00Z', '2026-11-26T20:00:00Z', '2026-11-26T23:30:00Z', '2026-11-27T17:00:00Z'])
    assert.equal(iso(sessionStart('CME', Z(t))), '2026-11-25T23:00:00Z', t);
  assert.equal(tradingDate('CME', Z('2026-11-26T15:00:00Z')), '2026-11-27');
  // Plain weekday table for comparison: Thursday's evening reopen would start a new session (the change reverted).
  assert.equal(iso(plainSessionStart('CME', Z('2026-11-26T23:30:00Z'))), '2026-11-26T23:00:00Z');
  // RTH Friday 08:30 CST = 14:30Z, cut at the 12:15 CST = 18:15Z early close (was 15:00 CST = 21:00Z).
  assert.deepEqual(rthWindow('CME', Z('2026-11-27T15:00:00Z')).map(iso), ['2026-11-27T14:30:00Z', '2026-11-27T18:15:00Z']);
  assert.equal(iso(segmentStart('CME', Z('2026-11-27T18:30:00Z'), 'rth')), '2026-11-27T18:15:00Z'); // post-close segment from the early close
  // Market state (F18.02): Thursday 12:00 CST (18:00Z) halt → closed; pre-open from 16:45 CST (22:45Z); open again 17:00 (23:00Z).
  const at = t => cal.marketState('CME', 'ES', Z(t));
  assert.equal(at('2026-11-26T17:59:00Z').state, 'open'); assert.equal(at('2026-11-26T17:59:00Z').phase, 'overnight');
  assert.equal(at('2026-11-26T18:00:00Z').state, 'closed'); assert.match(at('2026-11-26T18:00:00Z').reason, /Thanksgiving Day holiday halt, reopens 2026-11-26 17:00 for trade date 2026-11-27/);
  assert.equal(at('2026-11-26T22:50:00Z').state, 'pre-open');
  assert.equal(at('2026-11-26T23:00:00Z').state, 'open');
  assert.equal(at('2026-11-27T15:00:00Z').phase, 'regular');
  assert.equal(at('2026-11-27T18:15:00Z').state, 'closed'); assert.match(at('2026-11-27T18:15:00Z').reason, /early close 12:15 \(Day after Thanksgiving\); next open 2026-11-29 17:00/);
  // Grains are closed on Thanksgiving (their own group, by root), early close 12:05 Friday.
  assert.equal(cal.daySchedule('CBOT', 'ZC', '2026-11-26').status, 'closed');
  assert.equal(iso(cal.daySchedule('CBOT', 'ZC', '2026-11-27').close), '2026-11-27T18:05:00Z');
  // FX (v4, CME's own table): no early halt on Thursday, it trades to the normal 16:00 CT break; Friday closes 13:45 CT.
  const fx = cal.marketState('CME', '6E', Z('2026-11-26T19:00:00Z'));
  assert.equal(fx.state, 'open'); assert.equal(fx.notes.some(n => /not confirmed/.test(n)), false);
  assert.equal(cal.marketState('CME', '6E', Z('2026-11-26T22:10:00Z')).state, 'closed'); assert.equal(tradingDate('CME', Z('2026-11-26T23:30:00Z')), '2026-11-27');
  assert.equal(iso(cal.daySchedule('CME', '6E', '2026-11-27').close), '2026-11-27T19:45:00Z');
  // Energy and metals halt at 13:30 CT on Thursday and close 13:45 CT on Friday.
  assert.equal(cal.marketState('NYMEX', 'CL', Z('2026-11-26T19:00:00Z')).state, 'open'); assert.equal(cal.marketState('NYMEX', 'CL', Z('2026-11-26T19:30:00Z')).state, 'closed');
  assert.equal(iso(cal.daySchedule('COMEX', 'GC', '2026-11-27').close), '2026-11-27T19:45:00Z');
}));

test('F18.01 Good Friday 2026: ES abbreviated to 08:15 CT with trade date April 3; rates 10:15; energy, metals and grains closed', () => withCal(cal => {
  // Thu 2 Apr 17:00 CDT = 22:00Z; ES closes 08:15 CDT = 13:15Z; RTH (08:30) never opens: empty window at the close.
  assert.equal(iso(sessionStart('CME', Z('2026-04-03T13:00:00Z'))), '2026-04-02T22:00:00Z');
  assert.equal(tradingDate('CME', Z('2026-04-03T13:00:00Z')), '2026-04-03');
  assert.deepEqual(rthWindow('CME', Z('2026-04-03T13:00:00Z')).map(iso), ['2026-04-03T13:15:00Z', '2026-04-03T13:15:00Z']);
  assert.equal(cal.marketState('CME', 'ES', Z('2026-04-03T13:14:00Z')).state, 'open');
  assert.equal(cal.marketState('CME', 'ES', Z('2026-04-03T13:15:00Z')).state, 'closed');
  assert.equal(iso(cal.daySchedule('CBOT', 'ZN', '2026-04-03').close), '2026-04-03T15:15:00Z'); // 10:15 CDT
  // CL: no session for 3 April — Thursday's 17:00 open does not happen; the market belongs to Thursday's trade date, closed,
  // reopening Sunday 5 April 17:00 CDT = 22:00Z.
  const cl = cal.marketState('NYMEX', 'CL', Z('2026-04-03T14:00:00Z'));
  assert.equal(cl.state, 'closed'); assert.equal(cl.tradeDate, '2026-04-02'); assert.equal(iso(cl.next), '2026-04-05T22:00:00Z');
  assert.equal(iso(sessionStart('NYMEX', Z('2026-04-03T14:00:00Z'))), '2026-04-01T22:00:00Z');
  assert.equal(cal.daySchedule('CBOT', 'ZC', '2026-04-03').status, 'closed');
  // US stocks: Good Friday closed; the market belongs to Thursday's trade date.
  assert.equal(tradingDate('US', Z('2026-04-03T15:00:00Z')), '2026-04-02');
}));

test('F18.01 Monday holidays, Juneteenth, Christmas and New Year; US early closes; the calendar end is stated, not extended', () => withCal(cal => {
  // MLK 19 Jan 2026: Sun 18 Jan 17:00 CST (23:00Z) → halt Mon 12:00 CST (18:00Z) → reopen 17:00; all trade date Tue 20 Jan.
  assert.equal(cal.marketState('CME', 'ES', Z('2026-01-19T18:30:00Z')).state, 'closed');
  assert.equal(iso(sessionStart('CME', Z('2026-01-19T23:30:00Z'))), '2026-01-18T23:00:00Z');
  assert.equal(tradingDate('CME', Z('2026-01-19T23:30:00Z')), '2026-01-20');
  // Juneteenth Fri 19 Jun 2026: Thu 18 Jun 17:00 CDT (22:00Z) through the weekend counts for Mon 22 Jun.
  assert.equal(iso(sessionStart('CME', Z('2026-06-21T23:30:00Z'))), '2026-06-18T22:00:00Z');
  assert.equal(tradingDate('CME', Z('2026-06-21T23:30:00Z')), '2026-06-22');
  // Christmas Fri 25 Dec 2026: Thursday closes 12:15 CST, no Thursday evening session; next open Sun 27 Dec 17:00 CST = 23:00Z.
  const xmas = cal.marketState('CME', 'ES', Z('2026-12-25T15:00:00Z'));
  assert.equal(xmas.state, 'closed'); assert.equal(xmas.tradeDate, '2026-12-24'); assert.equal(iso(xmas.next), '2026-12-27T23:00:00Z');
  // New Year: Thu 31 Dec 17:30 CST — no session opens for Fri 1 Jan 2027; next open Sun 3 Jan 23:00Z.
  const ny = cal.marketState('CME', 'ES', Z('2026-12-31T23:30:00Z'));
  assert.equal(ny.state, 'closed'); assert.equal(ny.tradeDate, '2026-12-31'); assert.equal(iso(ny.next), '2027-01-03T23:00:00Z');
  // US: 27 Nov 2026 closes 13:00 EST (18:00Z); post-market to 17:00 EST (22:00Z); MLK closed (trade date stays Fri 16 Jan).
  assert.deepEqual(rthWindow('US', Z('2026-11-27T15:00:00Z')).map(iso), ['2026-11-27T14:30:00Z', '2026-11-27T18:00:00Z']);
  assert.equal(cal.marketState('US', 'AAPL', Z('2026-11-27T18:30:00Z')).phase, 'post-market');
  assert.equal(cal.marketState('US', 'AAPL', Z('2026-11-27T22:30:00Z')).state, 'closed');
  const mlk = cal.marketState('US', 'SPY', Z('2026-01-19T15:00:00Z'));
  assert.equal(mlk.state, 'closed'); assert.equal(mlk.tradeDate, '2026-01-16'); assert.equal(iso(mlk.next), '2026-01-20T09:00:00Z');
  // Memorial Day 2027 (v4, CME's 2027 table): trading to the 12:00 CDT halt counts for Tuesday 1 June; US stocks are closed.
  assert.equal(tradingDate('CME', Z('2027-05-31T15:00:00Z')), '2027-06-01');
  assert.equal(cal.marketState('CME', 'ES', Z('2027-05-31T15:00:00Z')).state, 'open'); assert.equal(cal.marketState('CME', 'ES', Z('2027-05-31T17:30:00Z')).state, 'closed');
  assert.equal(cal.marketState('NYMEX', 'CL', Z('2027-05-31T17:30:00Z')).state, 'open'); assert.equal(cal.marketState('NYMEX', 'CL', Z('2027-05-31T19:00:00Z')).state, 'closed'); // energy halts 13:30
  assert.equal(cal.marketState('US', 'SPY', Z('2027-05-31T15:00:00Z')).state, 'closed');
  // 2027 in the CME table: Good Friday closed; Juneteenth (observed) Friday 18 June halts 12:00 and counts for Monday; Independence Day
  // (observed) Monday 5 July, interest rates halt 13:30 not 12:00; Friday 24 December closed with Thursday a normal day.
  assert.equal(cal.marketState('CME', 'ES', Z('2027-03-26T15:00:00Z')).state, 'closed'); assert.equal(cal.marketState('CME', 'ES', Z('2027-03-25T20:00:00Z')).state, 'open');
  assert.equal(tradingDate('CME', Z('2027-06-18T15:00:00Z')), '2027-06-21'); assert.equal(cal.marketState('CME', 'ES', Z('2027-06-18T17:30:00Z')).state, 'closed');
  assert.equal(cal.marketState('CME', 'ES', Z('2027-07-05T17:30:00Z')).state, 'closed'); assert.equal(cal.marketState('CBOT', 'ZN', Z('2027-07-05T17:30:00Z')).state, 'open'); assert.equal(cal.marketState('CBOT', 'ZN', Z('2027-07-05T19:00:00Z')).state, 'closed');
  assert.equal(iso(cal.daySchedule('CME', 'ES', '2027-11-26').close), '2027-11-26T18:15:00Z');
  assert.equal(cal.marketState('CME', 'ES', Z('2027-12-23T21:00:00Z')).state, 'open'); assert.equal(cal.marketState('CME', 'ES', Z('2027-12-24T16:00:00Z')).state, 'closed');
  assert.equal(cal.marketState('CME', 'ES', Z('2027-12-31T16:00:00Z')).state, 'open'); // 1 January 2028 is a Saturday: Friday is a normal day
  // Memorial Day 2028: past the CME end (2028-01-02) the weekday table is used and said so; US (to 2028) knows it.
  assert.equal(tradingDate('CME', Z('2028-05-29T15:00:00Z')), '2028-05-29');
  assert.ok(cal.marketState('CME', 'ES', Z('2028-05-29T15:00:00Z')).notes.some(n => /after the calendar end \(2028-01-02\): not covered/.test(n)));
  assert.equal(cal.marketState('US', 'SPY', Z('2028-05-29T15:00:00Z')).state, 'closed');
  // An exchange without a calendar group is stated (EUREX has one since v3: Christmas Eve closed, verified).
  assert.ok(cal.daySchedule('IDEM', null, '2026-12-24').notes.some(n => /no exchange calendar for IDEM/.test(n)));
  assert.equal(cal.daySchedule('EUREX', 'FDAX', '2026-12-24').status, 'closed');
}));

test('F18.03 DST edges: sessions across the March and November changes; wall times skipped or repeated', () => withCal(() => {
  // US DST starts Sun 8 Mar 2026 02:00: Sunday 17:00 is CDT (22:00Z); Friday 6 Mar RTH 08:30 was CST (14:30Z).
  assert.equal(iso(sessionStart('CME', Z('2026-03-09T15:00:00Z'))), '2026-03-08T22:00:00Z');
  assert.equal(iso(rthWindow('CME', Z('2026-03-06T15:00:00Z'))[0]), '2026-03-06T14:30:00Z');
  assert.equal(iso(rthWindow('CME', Z('2026-03-09T15:00:00Z'))[0]), '2026-03-09T13:30:00Z');
  // DST ends Sun 1 Nov 2026: Sunday 17:00 is CST (23:00Z).
  assert.equal(iso(sessionStart('CME', Z('2026-11-02T15:00:00Z'))), '2026-11-01T23:00:00Z');
  const skip = wallInstant('America/Chicago', '2026-03-08', 150); // 02:30 does not exist → 03:00 CDT = 08:00Z
  assert.equal(iso(skip.ms), '2026-03-08T08:00:00Z'); assert.match(skip.note, /does not exist/);
  const twice = wallInstant('America/Chicago', '2026-11-01', 90); // 01:30 twice → first (CDT) = 06:30Z
  assert.equal(iso(twice.ms), '2026-11-01T06:30:00Z'); assert.match(twice.note, /occurs twice/);
  assert.equal(wallInstant('America/Chicago', '2026-11-02', 90).note, null);
}));

test('F18.03 custom sessions: segments resolved per trade date, crossing midnight, clipped at early closes, none on holidays, other zones', () => withCal(cal => {
  const cme = readDefinition(SESSION_PRESETS['cme-globex'], 'CME'); assert.deepEqual(cme.problems, []);
  // Trade date 2026-10-13 (CDT): Asia 17:00 Oct 12 (22:00Z) → 02:00 Oct 13 (07:00Z): it crosses midnight.
  const oct = segmentWindows(cme.def, 'CME', 'ES', '2026-10-13', cal).segments.map(s => [s.name, iso(s.start), iso(s.end)]);
  assert.deepEqual(oct, [['Asia', '2026-10-12T22:00:00Z', '2026-10-13T07:00:00Z'], ['London', '2026-10-13T07:00:00Z', '2026-10-13T13:30:00Z'],
    ['US regular', '2026-10-13T13:30:00Z', '2026-10-13T20:00:00Z'], ['Post', '2026-10-13T20:00:00Z', '2026-10-13T21:00:00Z']]);
  // Trade date 2026-11-27 (CST): US regular cut at 12:15 (18:15Z); Post (15:00–16:00) lies after the close: left out, stated.
  const fri = segmentWindows(cme.def, 'CME', 'ES', '2026-11-27', cal);
  assert.deepEqual(fri.segments.map(s => [s.name, iso(s.start), iso(s.end)]), [['Asia', '2026-11-26T23:00:00Z', '2026-11-27T08:00:00Z'], ['London', '2026-11-27T08:00:00Z', '2026-11-27T14:30:00Z'], ['US regular', '2026-11-27T14:30:00Z', '2026-11-27T18:15:00Z']]);
  assert.match(fri.segments[2].clipped, /early close 12:15/); assert.ok(fri.notes.some(n => /^Post: outside the session/.test(n)));
  // Thanksgiving itself is not a trade date: no segments, and the note says where its trading counts.
  const thu = segmentWindows(cme.def, 'CME', 'ES', '2026-11-26', cal);
  assert.equal(thu.segments.length, 0); assert.ok(thu.notes.some(n => /not a trade date .*counts for 2026-11-27/.test(n)));
  // London 08:00 London time: 2 Mar (GMT, CST) 08:00Z; 20 Mar (GMT, but CDT since 8 Mar) 08:00Z = 03:00 CT; 30 Mar (BST) 07:00Z.
  const ldn = readDefinition(SESSION_PRESETS['cme-london-local'], 'CME').def;
  for (const [d, want] of [['2026-03-02', '2026-03-02T08:00:00Z'], ['2026-03-20', '2026-03-20T08:00:00Z'], ['2026-03-30', '2026-03-30T07:00:00Z']])
    assert.equal(iso(segmentWindows(ldn, 'CME', 'ES', d, cal).segments[0].start), want, d);
  // Overlaps and bad times are refused per segment and stated.
  const bad = readDefinition({ segments: [{ name: 'A', from: '08:00', to: '10:00' }, { name: 'B', from: '09:00', to: '11:00' }, { name: 'C', from: '25:00', to: '26:00' }, { name: 'D', from: '12:00', to: '12:00' }] }, 'US');
  assert.deepEqual(bad.def.segments.map(s => s.name), ['A']);
  assert.equal(bad.problems.length, 3);
}));

test('F18.02 exchange market mode wins over the schedule only when received by then; auctions; unknown modes stated', () => withCal(cal => {
  const ms = Z('2026-11-24T15:00:00Z'); // Tue, RTH
  assert.equal(cal.marketState('CME', 'ES', ms).state, 'open');
  const halted = cal.marketState('CME', 'ES', ms, { mode: 'Halted', atMs: ms - 1000 });
  assert.equal(halted.state, 'halted'); assert.equal(halted.source, 'exchange'); assert.ok(halted.notes.some(n => /the calendar expects open/.test(n)));
  assert.equal(cal.marketState('CME', 'ES', ms, { mode: 'Halted', atMs: ms + 1 }).state, 'open'); // a later observation is future data
  assert.equal(cal.marketState('CME', 'ES', ms, { mode: 'Open', atMs: ms }).source, 'calendar + exchange');
  assert.ok(cal.marketState('CME', 'ES', ms, { mode: 'Zebra', atMs: ms }).notes.some(n => /not recognised/.test(n)));
  assert.equal(mapMode('Pre Open'), 'pre-open'); assert.equal(mapMode('CLOSED'), 'closed'); assert.equal(mapMode('Trading Pause'), 'halted');
  // Auctions: US opening cross 09:30 EST and closing cross at the 13:00 early close; CME: the session open and the reopen after a halt.
  assert.deepEqual(cal.auctions('US', 'SPY', '2026-11-27').map(a => [a.kind, iso(a.ms)]), [['opening cross', '2026-11-27T14:30:00Z'], ['closing cross', '2026-11-27T18:00:00Z']]);
  const fri = cal.auctions('CME', 'ES', '2026-11-27').map(a => [a.kind, iso(a.ms)]);
  assert.deepEqual(fri, [['opening auction', '2026-11-25T23:00:00Z'], ['reopening auction (Thanksgiving Day)', '2026-11-26T23:00:00Z']]);
  const auctions = cal.auctions('US', 'SPY', '2026-11-27');
  assert.equal(isAuctionPrint(Z('2026-11-27T14:30:00.400Z'), 0, auctions), true);
  assert.equal(isAuctionPrint(Z('2026-11-27T14:30:00.400Z'), 1, auctions), false); // a print with a side is not an auction print
  assert.equal(isAuctionPrint(Z('2026-11-27T14:30:01.000Z'), 0, auctions), false);
}));

test('F18.01 live-hours provider hook: only today..+365 days; past dates always use the table', () => {
  const cal = new Calendar(TABLE); cal.now = () => Z('2026-10-22T15:00:00Z');
  const asked = []; cal.setLiveHours({ hoursFor: (g, d) => { asked.push(d); return { status: 'closed', name: 'provider says closed', basis: 'schwab-markets' }; } });
  assert.equal(cal.entry('cme-equity', '2026-10-23').status, 'closed'); assert.equal(cal.entry('cme-equity', '2026-10-23').live, true);
  assert.equal(cal.entry('cme-equity', '2026-10-12'), null); // past: table (a normal day)
  assert.equal(cal.entry('cme-equity', '2026-11-27').live, true); // inside the year: the provider wins over the table
  assert.equal(cal.entry('cme-equity', '2027-12-01'), null); // beyond today + 365: table (not covered)
  assert.ok(!asked.includes('2026-10-12') && !asked.includes('2027-12-01'));
  cal.setLiveHours({ hoursFor: () => undefined }); // no answer → the table
  assert.equal(cal.entry('cme-equity', '2026-11-27').status, 'early-close');
});

test('F18.01 the calendar leaves ordinary days exactly as the weekday table, and the per-minute reuse still equals the computation', () => withCal(cal => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 3000; i++) {
    const ms = Date.UTC(2026, 0, 1) + rnd(400 * 24 * 60) * 60e3 + rnd(60e3);
    for (const ex of ['CME', 'CBOT', 'NYMEX', 'COMEX', 'US', 'EUREX']) {
      assert.equal(sessionStart(ex, ms), computeSessionStart(ex, ms), ex + ' ' + iso(ms));
      const g = TABLE.exchangeDefaults[ex];
      if (!g || !cal.near(g, ms, 8)) assert.equal(computeSessionStart(ex, ms), plainSessionStart(ex, ms), 'ordinary day ' + ex + ' ' + iso(ms));
    }
  }
  setSessionCalendar(null);
  assert.equal(sessionCalendar(), null);
  assert.equal(iso(sessionStart('CME', Z('2026-11-26T23:30:00Z'))), '2026-11-26T23:00:00Z'); // uninstalled: the weekday table again
}));

test('F09.06 / F09.08 profiles and resets follow the calendar: the TPO RTH window, custom windows and session segments', async () => {
  const { tpoRthWindow, tpoCustomWindowFor } = await import('../src/desk/tpo.ts');
  const { resetSegmentStart } = await import('../src/desk/resets.ts');
  const us = t => Z(t) * 1000;
  // Without the calendar (the weekday table): Friday 27 Nov RTH ends 15:00 CST = 21:00Z; Thursday evening is a new session.
  assert.equal(tpoRthWindow('CME', us('2026-11-27T15:00:00Z')).endUs, us('2026-11-27T21:00:00Z'));
  assert.equal(resetSegmentStart('CME', Z('2026-11-26T23:30:00Z'), 'eth'), Z('2026-11-26T23:00:00Z'));
  withCal(() => {
    assert.equal(tpoRthWindow('CME', us('2026-11-27T15:00:00Z')).endUs, us('2026-11-27T18:15:00Z'));
    // Custom window 10:00–13:00 CT on Friday 27 Nov: cut at 12:15 (18:15Z), stated.
    const w = tpoCustomWindowFor('CME', '2026-11-27', 600, 780);
    assert.equal(w.endUs, us('2026-11-27T18:15:00Z')); assert.ok(w.notes.some(n => /cut at the early close 12:15/.test(n)));
    // Session statistics / profiles reset per ETH session: the Thanksgiving session runs from Wednesday 17:00 through Friday.
    assert.equal(resetSegmentStart('CME', Z('2026-11-26T23:30:00Z'), 'eth'), Z('2026-11-25T23:00:00Z'));
    assert.equal(resetSegmentStart('CME', Z('2026-11-27T19:00:00Z'), 'rth'), Z('2026-11-27T18:15:00Z'));
    // The day before Christmas (Mon 21 Dec) has no change.
    assert.equal(tpoRthWindow('CME', us('2026-12-21T15:00:00Z')).endUs, us('2026-12-21T21:00:00Z'));
  });
});

test('F18.03 / roll calendar: ES quarterly rolls (8 days before the third Friday), ZN first-notice roll over Thanksgiving, holiday-aware expiries', () => withCal(cal => {
  const es = rollCalendar('ES', 'CME', { from: '2026-06-01', count: 4, cal });
  // ESM6: the third Friday, 19 Jun, is Juneteenth (US stocks closed; a merged holiday trade date at CME) → the business day
  // before, Thu 18 Jun → roll 8 days before, Wed 10 Jun (weekdays only it would be 19 Jun / 11 Jun). ESU6 18 Sep → 10 Sep; ESZ6 18 Dec → 10 Dec; ESH7 19 Mar 2027 → 11 Mar 2027.
  assert.deepEqual(es.rows.map(r => [r.from, r.expiry, r.rollDate, r.to]), [['ESM6', '2026-06-18', '2026-06-10', 'ESU6'], ['ESU6', '2026-09-18', '2026-09-10', 'ESZ6'], ['ESZ6', '2026-12-18', '2026-12-10', 'ESH7'], ['ESH7', '2027-03-19', '2027-03-11', 'ESM7']]);
  assert.deepEqual(es.rows.map(r => r.calendarCovered), [true, true, true, true]); // v4: the CME calendar covers 2027 (it ended 2027-01-03 before)
  assert.equal(estimateLastTradeDate('ES', 2026, 6), '2026-06-19');
  assert.deepEqual(defaultRollRule('ES'), { kind: 'date', days: 8, unit: 'calendar', from: 'expiry' });
  // ZNZ6: first notice (est.) = last business day of November, Mon 30 Nov; 2 business days before: Fri 27 Nov, then
  // Thanksgiving (26th, not a trade date) is skipped → Wed 25 Nov. Weekdays only it would be Thu 26 Nov.
  const zn = rollCalendar('ZN', 'CBOT', { from: '2026-11-01', count: 1, cal });
  assert.equal(zn.rows[0].anchor, '2026-11-30'); assert.equal(zn.rows[0].rollDate, '2026-11-25');
  assert.equal(rollCalendar('ZN', 'CBOT', { from: '2026-11-01', count: 1 }).rows[0].rollDate, '2026-11-26');
  // ZNZ6 last trading day: 7 business days before Thu 31 Dec, Christmas (25th) skipped → 30, 29, 28, 24, 23, 22, 21 → 21 Dec.
  assert.equal(zn.rows[0].expiry, '2026-12-21'); assert.equal(estimateLastTradeDate('ZN', 2026, 12), '2026-12-22');
  // CL Jan 2027: 25 Dec is a holiday → 4 business days before the 25th: 24, 23, 22, 21 → 21 Dec (weekdays only: 22 Dec).
  assert.equal(estimateLastTradeDate('CL', 2027, 1, businessDayTest(cal, 'NYMEX', 'CL')), '2026-12-21');
  // CL Nov 2026: 25 Oct is a Sunday → 4 business days before it: 23, 22, 21, 20 → Tue 20 Oct (the earlier rule gave 19 Oct).
  assert.equal(estimateLastTradeDate('CL', 2026, 11), '2026-10-20');
  assert.deepEqual(cycleContracts('ES', 2026, 11, 2).map(c => c.symbol), ['ESZ6', 'ESH7']);
}));

test('F18.03 volume / OI roll rule: crossover on completed dates, confirmation, missing data skipped, forced at expiry', () => {
  const next = d => ({ '2026-09-08': '2026-09-09', '2026-09-09': '2026-09-10', '2026-09-10': '2026-09-11', '2026-09-11': '2026-09-14', '2026-09-14': '2026-09-15' })[d];
  const rows = [['2026-09-08', 100, 50], ['2026-09-09', 80, 90], ['2026-09-10', 70, null], ['2026-09-11', 60, 95], ['2026-09-14', 50, 99]]
    .flatMap(([date, a, b]) => [{ date, contract: 'ESU6', volume: a }, ...(b == null ? [] : [{ date, contract: 'ESZ6', volume: b }])]);
  const one = rollByActivity(rows, ['ESU6', 'ESZ6'], { nextTradeDate: next });
  assert.deepEqual(one.rolls.map(r => [r.decidedOn, r.effective]), [['2026-09-09', '2026-09-10']]); // decided on the 9th's data, effective the next trade date
  const two = rollByActivity(rows, ['ESU6', 'ESZ6'], { confirm: 2, nextTradeDate: next });
  // 9th (1), 10th missing (skipped, streak kept), 11th (2) → decided 11th, effective 14th.
  assert.deepEqual(two.rolls.map(r => [r.decidedOn, r.effective]), [['2026-09-11', '2026-09-14']]); assert.equal(two.skipped.length, 1);
  const forced = rollByActivity(rows.filter(r => r.contract === 'ESU6' || r.date === '2026-09-08'), ['ESU6', 'ESZ6'], { field: 'volume', expiries: { ESU6: '2026-09-11' }, nextTradeDate: next });
  assert.match(forced.rolls[0].reason, /^forced: ESU6 reached its last trading day 2026-09-11/);
  const oi = rollByActivity([{ date: '2026-09-08', contract: 'A', oi: 5, volume: 9 }, { date: '2026-09-08', contract: 'B', oi: 6, volume: 1 }], ['A', 'B'], { field: 'oi', nextTradeDate: next });
  assert.equal(oi.rolls[0].effective, '2026-09-09');
});

test('F07.03 continuous series: unadjusted, back-adjusted and ratio-adjusted, labelled, causal; drawing roll transforms', () => {
  const bar = (t, c, v = 10) => ({ t, o: c, h: c, l: c, c, v });
  const bars = { ESU6: [bar(1000, 100), bar(2000, 101), bar(3000, 102)], ESZ6: [bar(2000, 105), bar(3000, 106), bar(4000, 107), bar(5000, 108, 20)] };
  const rolls = [{ from: 'ESU6', to: 'ESZ6', at: 4000 }];
  // Reference = the last bar both have before the roll (t 3000): 102 → 106, difference +4, ratio 106/102.
  const un = buildContinuous({ root: 'ES', bars, rolls, mode: 'unadjusted' });
  assert.deepEqual(un.bars.map(b => [b.t, b.c, b.contract]), [[1000, 100, 'ESU6'], [2000, 101, 'ESU6'], [3000, 102, 'ESU6'], [4000, 107, 'ESZ6'], [5000, 108, 'ESZ6']]);
  assert.match(un.label, /^ES continuous · unadjusted .* 1 roll\(s\): ESU6→ESZ6$/);
  const back = buildContinuous({ root: 'ES', bars, rolls, mode: 'back' });
  assert.deepEqual(back.bars.map(b => b.c), [104, 105, 106, 107, 108]); assert.equal(back.adjustments[0].diff, 4);
  assert.deepEqual(back.bars.map(b => b.v), [10, 10, 10, 10, 20]); // volume never adjusted
  const ratio = buildContinuous({ root: 'ES', bars, rolls, mode: 'ratio', tickSize: 0.25 });
  assert.ok(Math.abs(ratio.bars[0].c - 100 * 106 / 102) < 1e-9); assert.equal(ratio.bars[3].c, 107);
  assert.ok(ratio.notes.some(n => /not on the 0.25 tick grid/.test(n)));
  // Causal: bars after the clock are not used (replay with no future data).
  assert.deepEqual(buildContinuous({ root: 'ES', bars, rolls, mode: 'back', untilMs: 4000 }).bars.map(b => b.t), [1000, 2000, 3000, 4000]);
  // No common bar before the roll: back/ratio refused, unadjusted still works.
  const lone = { ESU6: [bar(1000, 100)], ESZ6: [bar(4000, 107)] };
  assert.match(buildContinuous({ bars: lone, rolls, mode: 'back' }).error, /refused: roll ESU6 → ESZ6: no bar both contracts have/);
  assert.equal(buildContinuous({ bars: lone, rolls, mode: 'unadjusted' }).bars.length, 2);
  // Drawings (ticks of 0.25): +4.00 = +16 ticks; 0.30 is off the grid; ratio 1.01 on 400 ticks = 404, on 401 = 405.01 → 405 (stated).
  assert.deepEqual(rollTransformPoints([{ time: 1, tick: 400 }], { mode: 'back', diff: 4, tickSize: 0.25 }).points, [{ time: 1, tick: 416 }]);
  assert.match(rollTransformPoints([{ time: 1, tick: 400 }], { mode: 'back', diff: 0.3, tickSize: 0.25 }).error, /not on the tick grid/);
  const r = rollTransformPoints([{ time: 1, tick: 400 }, { time: 2, tick: 401 }], { mode: 'ratio', ratio: 1.01, tickSize: 0.25 });
  assert.deepEqual(r.points.map(p => p.tick), [404, 405]); assert.match(r.note, /1 point\(s\) rounded/);
});

test('F18.04 corporate actions: the DEFINITIONS example (2:1 split, dividend 0.99), originals unchanged, symbol changes', () => {
  const { actions, problems } = readActions([{ type: 'split', symbol: 'abc', exDate: '2026-06-10', ratio: 2 }, { type: 'dividend', symbol: 'XYZ', exDate: '2026-06-10', amount: 1 }, { type: 'split', symbol: 'Q', exDate: '2026-06-10', ratio: 1 }, { type: 'symbol', oldSymbol: 'FB', newSymbol: 'META', exDate: '2022-06-09' }]);
  assert.equal(actions.length, 3); assert.equal(problems.length, 1);
  const bars = [{ date: '2026-06-08', o: 198, h: 198, l: 198, c: 198, v: 900 }, { date: '2026-06-09', o: 200, h: 200, l: 200, c: 200, v: 1000 }, { date: '2026-06-10', o: 101, h: 101, l: 101, c: 101, v: 2100 }];
  const adj = adjustBars(bars, 'ABC', actions);
  assert.deepEqual(adj.bars.map(b => [b.c, b.v]), [[99, 1800], [100, 2000], [101, 2100]]);
  assert.equal(bars[1].c, 200); // the original observation is not rewritten
  const div = adjustBars([{ date: '2026-06-09', o: 100, h: 100, l: 100, c: 100, v: 5 }, { date: '2026-06-10', o: 99, h: 99, l: 99, c: 99, v: 5 }], 'XYZ', actions, { dividends: true });
  assert.equal(div.factors[0].price, 0.99); assert.equal(div.bars[0].c, 99);
  assert.equal(adjustBars(bars, 'XYZ', actions, { dividends: false }).factors.length, 0); // dividends off by default
  const j = joinSymbolHistory({ FB: [{ date: '2022-06-08', c: 1 }, { date: '2022-06-09', c: 2 }], META: [{ date: '2022-06-08', c: 9 }, { date: '2022-06-09', c: 3 }] }, actions.find(a => a.type === 'symbol'));
  assert.deepEqual(j.bars.map(b => [b.symbol, b.c]), [['FB', 1], ['META', 3]]);
});
