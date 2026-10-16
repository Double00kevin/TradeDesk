// Oct 12 checkpoint: the ES 1-minute replay chart had 288 history bars when the replay was opened fresh and
// 1,380 after Saved Replays → Reopen (Deep Delta bar index 1416 → 2508; the 1,129 replay bars were equal).
// The fresh replay store still held the replay seed (firstUs, 16:12:46.552 UTC) when the chart asked for
// history, so the window was 3 days before 16:12:46 Monday (Friday 16:12 → 21:00 UTC, 288 minutes);
// the reopened store held the session open (Sunday 22:00 UTC): Thursday 22:00 → Friday 21:00, 1,380 minutes.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
const { historyEndS } = await import('../src/desk/chart/history.ts');

const iso = s => Date.parse(s) / 1000;
test('chart history window: a replay seed and the established session give the same window', () => {
  const firstUs = 1791821566552000, sessionUs = 1791756000000000; // checkpoint replay-2 / replay-3 inputs
  assert.equal(new Date(sessionUs / 1000).toISOString(), '2026-10-11T22:00:00.000Z');
  const seeded = historyEndS('CME', firstUs), established = historyEndS('CME', sessionUs);
  assert.equal(seeded, iso('2026-10-11T22:00:00Z'));
  assert.equal(established, seeded);
  assert.equal(seeded - 3 * 86400, iso('2026-10-08T22:00:00Z')); // 3 days: Thursday 17:00 CT open, Friday's session in full
  // Expected minutes in that window for a contract trading every minute: Thursday 22:00 → Friday 21:00 UTC.
  assert.equal((iso('2026-10-09T21:00:00Z') - (seeded - 3 * 86400)) / 60, 1380);
  // The window the fresh replay used before this fix: 3 days before the seed itself.
  const old = Math.floor(firstUs / 1e6) - 3 * 86400;
  assert.equal(Math.floor((iso('2026-10-09T21:00:00Z') - old) / 60) + 1, 288); // 16:12 … 20:59 UTC
  // A live store already holds the session open: unchanged. No session: 0, as before.
  assert.equal(historyEndS('CME', sessionUs), Math.floor(sessionUs / 1e6));
  assert.equal(historyEndS('CME', 0), 0);
  // A seed in the CME maintenance break (16:30 CT) belongs to the session that just closed; the first print
  // after 17:00 CT moves the store to the next session, which is a different window (requested again).
  assert.equal(historyEndS('CME', Date.parse('2026-10-12T21:30:00Z') * 1000), iso('2026-10-11T22:00:00Z'));
  assert.equal(historyEndS('CME', Date.parse('2026-10-12T22:00:05Z') * 1000), iso('2026-10-12T22:00:00Z'));
});
