// sessionStart reuses its last result per exchange within one UTC minute (item 5, Oct 16). It must equal the computation
// itself at every instant: around session opens (to the millisecond), across the 2026 US and EU daylight-saving changes,
// at weekend boundaries, for every exchange table (and an unknown exchange), with interleaved exchanges and times out of order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionStart, computeSessionStart, SESSIONS, localToUtc } from '../src/core/session.mjs';

test('the per-minute reuse of sessionStart equals the computation at every instant', () => {
  const exchanges = [...Object.keys(SESSIONS), 'XYZ'];
  const times = [];
  // Around each exchange's session open on days spanning the DST changes (US Mar 8 / Nov 1, EU Mar 29 / Oct 25 2026) and weekends.
  for (const [month, from, to] of [[3, 5, 10], [3, 27, 31], [10, 23, 27], [10, 30, 31], [11, 1, 3]]) {
    for (let day = from; day <= to; day++) for (const ex of exchanges) {
      const s = SESSIONS[ex] || SESSIONS.CME, open = localToUtc(2026, month, day, s.openHour, s.openMinute, s.zone);
      for (const d of [-120e3, -60e3, -1, 0, 1, 999, 59_999, 60e3, 61e3, 3600e3]) times.push(open + d);
    }
  }
  let seed = 9; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let i = 0; i < 2000; i++) times.push(Date.UTC(2026, 0, 1) + rnd(365 * 24 * 60) * 60e3 + rnd(60e3)); // random instants through 2026
  const check = (ex, ms) => assert.equal(sessionStart(ex, ms), computeSessionStart(ex, ms), ex + ' ' + new Date(ms).toISOString());
  // In time order per exchange (the cached path is taken within each minute) ...
  for (const ex of exchanges) for (const ms of [...times].sort((a, b) => a - b)) check(ex, ms);
  // ... and interleaved, out of order, repeated.
  for (let i = 0; i < 6000; i++) { const ms = times[rnd(times.length)]; check(exchanges[rnd(exchanges.length)], ms); check(exchanges[rnd(exchanges.length)], ms + rnd(60e3)); }
});
