// Final-acceptance platform suite (scripts/acceptance/checks/platform.mjs): the harness's own expected-side rules, checked
// against values worked by hand from the documents (docs/BACKTEST.md, docs/JOURNAL.md, docs/REFERENCE.md, docs/SESSIONS.md,
// docs/SCANNER.md) — none comes from desk code. The browser checks themselves run against a desk (RUNBOOK final acceptance).
import test from 'node:test';
import assert from 'node:assert/strict';
import { thirdFriday, businessDaysBefore, equityRolls, cmeEquityDay, cmeEquityState, treasuryText, volumeText, correlationOf, costedOrder, patternExpect, journalCsv, JOURNAL_A,
  chicagoUs, zoneText, coverageOf, PROBE_MANIFEST, PLATFORM, matrixRows } from '../scripts/acceptance/checks/platform.mjs';
import { ROWS, CHECKS } from '../scripts/acceptance/matrix.mjs';

const iso = us => new Date(us / 1000).toISOString();

test('platform rules: last trading days, roll dates and business days (docs/REFERENCE.md, docs/SESSIONS.md#rolls)', () => {
  assert.equal(thirdFriday(2026, 12), '2026-12-18');
  assert.equal(thirdFriday(2026, 9), '2026-09-18');
  assert.equal(thirdFriday(2027, 3), '2027-03-19');
  assert.equal(businessDaysBefore('2026-12-18', 5), '2026-12-11');
  assert.equal(businessDaysBefore('2026-12-14', 1), '2026-12-11'); // Monday → the Friday before
  assert.deepEqual(equityRolls('ES', 2026, 9, 2), [{ contract: 'ESU6', expiry: '2026-09-18', roll: '2026-09-10', next: 'ESZ6' }, { contract: 'ESZ6', expiry: '2026-12-18', roll: '2026-12-10', next: 'ESH7' }]);
  assert.equal(equityRolls('ES', 2026, 12, 1, { days: 5, unit: 'business' })[0].roll, '2026-12-11');
});

test('platform rules: CME equity session, RTH and segments across the DST change (docs/SESSIONS.md)', () => {
  const d = cmeEquityDay('2026-10-12'); // Monday, CDT (UTC−5): opens Sunday 17:00 CT
  assert.equal(iso(d.open), '2026-10-11T22:00:00.000Z'); assert.equal(iso(d.close), '2026-10-12T21:00:00.000Z');
  assert.deepEqual(d.rth.map(iso), ['2026-10-12T13:30:00.000Z', '2026-10-12T20:00:00.000Z']);
  assert.deepEqual(d.segments.map(([n, a, b]) => [n, zoneText(a), zoneText(b)]), [['Asia', '2026-10-11 17:00', '2026-10-12 02:00'], ['London', '2026-10-12 02:00', '2026-10-12 08:30'], ['US regular', '2026-10-12 08:30', '2026-10-12 15:00'], ['Post', '2026-10-12 15:00', '2026-10-12 16:00']]);
  const after = cmeEquityDay('2026-11-02'); // CST (UTC−6) after the 1 Nov change
  assert.equal(iso(after.open), '2026-11-01T23:00:00.000Z'); assert.equal(iso(after.rth[0]), '2026-11-02T14:30:00.000Z');
  assert.equal(cmeEquityState(chicagoUs('2026-10-12 11:58:00')), 'open · regular');
  assert.equal(cmeEquityState(chicagoUs('2026-10-12 05:00:00')), 'open · overnight');
  assert.equal(cmeEquityState(chicagoUs('2026-10-12 16:30:00')), 'closed');
  assert.equal(cmeEquityState(chicagoUs('2026-10-12 16:50:00')), 'pre-open');
  assert.equal(cmeEquityState(chicagoUs('2026-10-17 10:00:00')), 'closed'); // Saturday
});

test('platform rules: price and volume text (docs/REFERENCE.md fractional notation; formatVolume rule)', () => {
  assert.equal(treasuryText(112.515625), "112'16.5");
  assert.equal(treasuryText(112.5), "112'16");
  assert.equal(treasuryText(110.0078125), "110'00.25");
  assert.equal(treasuryText(109.21875), "109'07");
  assert.equal(volumeText(9999), '9999'); assert.equal(volumeText(228373), '228.4K'); assert.equal(volumeText(1541873), '1.54M');
});

test('platform rules: correlation of sampled log returns (docs/SCANNER.md#correlation)', () => {
  const t0 = Date.UTC(2026, 9, 12, 14) * 1000, step = 60e6;
  const a = [], b = [], c = [];
  for (let k = 0; k <= 30; k++) { const p = 100 + (k % 3) + k * 0.1; a.push({ t: t0 + k * step + 1, price: p }); b.push({ t: t0 + k * step + 1, price: 2 * p }); c.push({ t: t0 + k * step + 1, price: 1000 / p }); }
  const ab = correlationOf(a, b, { stepSec: 60, windowSec: 1800 }), ac = correlationOf(a, c, { stepSec: 60, windowSec: 1800 });
  assert.equal(ab.r.toFixed(2), '1.00'); assert.equal(ac.r.toFixed(2), '-1.00'); assert.equal(ab.n, 29);
});

test('platform rules: simulated order = docs/BACKTEST.md hand-worked example', () => {
  const bars = [{ low: 101, close: 102, atP: 0, sameSession: true }, { low: 100, close: 101, atP: 2, sameSession: true }, { low: 99, close: 104, atP: 4, sameSession: true }];
  const r = costedOrder(bars, 100, { qty: 5, fee: 2, slip: 1, tickValue: 12.5 });
  assert.deepEqual([r.status, r.filled, r.grossTicks, r.fees, r.value, r.netTicks], ['filled', 5, 2, 20, 105, 1.68]);
  assert.equal(costedOrder(bars, 100, { qty: 5, delay: 2 }).filled, 5); // only bar 3 works: traded through
  assert.equal(costedOrder(bars, 100, { qty: 5, delay: 3 }).reason, 'delay-past-exit');
  const partial = costedOrder([bars[0], bars[1], { low: 100, close: 104, atP: 1, sameSession: true }], 100, { qty: 5 });
  assert.deepEqual([partial.status, partial.filled], ['partial', 3]);
  assert.equal(costedOrder([{ ...bars[0], sameSession: false }, bars[1], bars[2]], 100, { qty: 5 }).reason, 'session-ended');
});

test('platform rules: the pattern rule on bars (close > SMA 20 AND (volume > V OR trades > T); last bar forming; exit pending)', () => {
  const t0 = Date.UTC(2026, 9, 12, 14) * 1000, rows = [];
  // 26 five-minute bars of ES (tick 0.25): closes rise by one tick a bar; every bar 2 prints of 10 (volume 20, 2 trades).
  for (let k = 0; k < 26; k++) { const p = 6500 + k * 0.25; rows.push({ t: t0 + k * 300e6 + 1e6, price: p, size: 10, side: 1 }, { t: t0 + k * 300e6 + 2e6, price: p, size: 10, side: -1 }); }
  const r = patternExpect(rows, 0.25, { V: 15, T: 99, horizon: 3, qty: 1, fee: 0, slip: 0, tickValue: 12.5 });
  // 25 complete bars (the 26th forming); SMA from bar 19; matches on bars 19…24; exits need bar i + 3 ≤ 24 → hits 19, 20, 21; 3 pending.
  assert.equal(r.completeBars, 25); assert.equal(r.matches, 6); assert.equal(r.exitPending, 3);
  assert.deepEqual(r.hits.map(h => h.ticks), [3, 3, 3]); assert.equal(r.all.totalTicks, 9); assert.equal(r.all.winRate, 1);
  // Long limit at the close: the next bar's low (one tick higher) never reaches it → not filled.
  assert.ok(r.hits.every(h => h.costed.status === 'unfilled' && h.costed.reason === 'not-reached'));
  assert.equal(patternExpect(rows, 0.25, { V: 25, T: 99, tickValue: 12.5 }).matches, 0); // volume 20 is not > 25
});

test('platform rules: the journal file and worked example A (docs/JOURNAL.md)', () => {
  const csv = journalCsv(Date.UTC(2026, 9, 12, 16, 48) * 1000, Date.UTC(2026, 9, 12, 16, 53) * 1000).trim().split('\n');
  assert.equal(csv.length, 7); assert.ok(csv[0].startsWith('Account,Status,Buy/Sell,Symbol'));
  assert.equal(csv[5], 'TDACC,Filled,S,NQZ6,CME,1,24000.00,2026-10-12T16:48:00Z,TDACC-5,1.00');
  assert.equal(Math.round((JOURNAL_A.fifo.dayNet['2026-10-12'] + JOURNAL_A.fifo.dayNet['2026-10-13']) * 100) / 100, 187.4);
  assert.equal(Math.round((JOURNAL_A.average.dayNet['2026-10-12'] + JOURNAL_A.average.dayNet['2026-10-13']) * 100) / 100, 187.4);
});

test('platform suite: matrix entries, probe tool manifest, independent imports', async () => {
  const ids = Object.keys(PLATFORM);
  assert.ok(ids.length >= 30, 'platform checks listed in matrix.mjs');
  for (const id of ids) assert.ok(ROWS.some(r => r[3].includes(id)), id + ' is used by a row');
  for (const r of ['F15.01', 'F16.03', 'F17.02', 'F18.03', 'F19.07', 'Scanner', 'Correlation viewer', 'Read-only diagnostics']) assert.ok(ROWS.find(x => x[0] === r)[3].some(c => CHECKS[c].script.startsWith('platform')), r);
  const m = JSON.parse(PROBE_MANIFEST); assert.equal(m.apiVersion, 2); assert.deepEqual(m.subscriptions, ['quote']);
  const st = matrixRows([{ id: 'PL-ROLLS', status: 'PASS' }, { id: 'PL-SESSIONS', status: 'FAIL' }]);
  assert.equal(st.find(x => x.row === 'F18.03').automated, 'PASS'); assert.equal(st.find(x => x.row === 'F18.01').automated, 'FAIL'); assert.ok(st.every(x => x.manualStatus === 'pending'));
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../scripts/acceptance/checks/platform.mjs', import.meta.url), 'utf8');
  assert.ok(!/from '\.\.\/\.\.\/\.\.\/(src|server)\//.test(src), 'the platform checks import nothing from src/ or server/');
  assert.equal(typeof coverageOf, 'function');
});
