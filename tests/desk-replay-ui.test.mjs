// Replay UI logic (G1-S3) that does not need a browser: time entry/formatting in a chosen time
// zone, and the plain-language coverage warnings. The browser acceptance script covers the rest.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';

const { fmtReplayTime, fromInputValue, toInputValue } = await import('../src/desk/replay-time.ts');

test('replay times: UTC entry and display round-trip; impossible or malformed times are refused', () => {
  const t = Date.UTC(2026, 9, 6, 13, 0, 5, 250) * 1000; // 2026-10-06 13:00:05.250 UTC
  assert.equal(fmtReplayTime(t, 'utc'), '2026-10-06 13:00:05.250');
  assert.equal(fmtReplayTime(t, 'utc', false), '13:00:05.250');
  assert.equal(toInputValue(t, 'utc'), '2026-10-06T13:00:05');
  assert.equal(fromInputValue('2026-10-06T13:00:05', 'utc'), Date.UTC(2026, 9, 6, 13, 0, 5) * 1000);
  assert.equal(fromInputValue('2026-10-06T13:00', 'utc'), Date.UTC(2026, 9, 6, 13, 0, 0) * 1000); // browsers drop ":00" seconds
  assert.equal(fromInputValue('2026-10-06T13:00:05.25', 'utc'), Date.UTC(2026, 9, 6, 13, 0, 5, 250) * 1000);
  for (const bad of ['2026-02-31T00:00:00', '2026-13-01T00:00', '2026-10-06 13:00', '', 'yesterday']) assert.equal(fromInputValue(bad, 'utc'), null, bad);
  assert.equal(fmtReplayTime(null, 'utc'), '—'); assert.equal(fmtReplayTime(NaN, 'utc'), '—');
  // Local entry is this computer's zone (the test process zone): the round trip holds.
  const local = fromInputValue('2026-10-06T08:30:00', 'local');
  assert.equal(toInputValue(local, 'local'), '2026-10-06T08:30:00');
});

test('coverage warnings say what the recording holds, in plain words', async () => {
  globalThis.document ??= undefined; // replay-panel imports DOM helpers lazily; the function under test is pure
  const { coverageNotes } = await import('../src/desk/panels/replay-panel.ts');
  const at = (h, m, s = 0) => Date.UTC(2026, 9, 6, h, m, s) * 1000;
  const notes = coverageNotes({ present: [at(13, 0), at(15, 0)], missing: [{ fromUs: at(14, 0), toUs: at(15, 0) }], absent: false, firstUs: at(13, 10), lastUs: at(15, 0, 10),
    before: { fromUs: at(12, 30), toUs: at(13, 10) }, after: { fromUs: at(15, 0, 10), toUs: at(16, 0) }, quiet: [{ fromUs: at(13, 10, 30), toUs: at(13, 15) }], gaps: [at(13, 15)],
    damaged: [{ hourUs: at(13, 0), unreadableLines: 0, truncated: true }] }, 'utc');
  assert.deepEqual(notes, [
    'Recording starts at 2026-10-06 13:10:00 (nothing before it in the range).',
    'Recording ends at 2026-10-06 15:00:10 (nothing after it in the range).',
    'Not recorded 2026-10-06 14:00:00 – 2026-10-06 15:00:00 (desk was not recording).',
    'No messages 2026-10-06 13:10:30 – 2026-10-06 13:15:00 (4.5 min: feed or recorder gap, or no activity).',
    'Data source reported lost data 1× (first at 2026-10-06 13:15:00).',
    'Damaged recording in the hour starting 2026-10-06 13:00:00 (file cut off).',
  ]);
  assert.deepEqual(coverageNotes({ absent: true }, 'utc'), ['Nothing recorded in this range.']);
  // Recording segments (a restart inside an hour): a cut-off segment and the possibly-missing interval after it.
  const seg = coverageNotes({ present: [at(17, 0)], missing: [], absent: false, firstUs: at(17, 0, 1), lastUs: at(17, 59), before: null, after: null, quiet: [], gaps: [],
    damaged: [{ hourUs: at(17, 0), part: 0, unreadableLines: 0, truncated: true }, { hourUs: at(17, 0), part: 2, unreadableLines: 0, truncated: true }],
    uncertain: [{ hourUs: at(17, 0), part: 0, fromUs: at(17, 40, 1), toUs: at(17, 50), lostFromUs: at(17, 40, 1), resumedUs: at(17, 50), startsBeforeRange: false, endsAfterRange: false },
      { hourUs: at(17, 0), part: 2, fromUs: at(17, 59), toUs: at(18, 0), lostFromUs: at(17, 59), resumedUs: null, startsBeforeRange: false, endsAfterRange: true },
      { hourUs: at(16, 0), part: 0, fromUs: at(17, 0), toUs: at(17, 0, 1), lostFromUs: at(16, 58), resumedUs: at(18, 5), startsBeforeRange: true, endsAfterRange: true }] }, 'utc');
  assert.deepEqual(seg, [
    'Damaged recording in the hour starting 2026-10-06 17:00:00 (file cut off).',
    'Damaged recording in the hour starting 2026-10-06 17:00:00 (segment 3 of that hour) (file cut off).',
    'Recording cut off: messages received between 2026-10-06 17:40:01 and 2026-10-06 17:50:00 may be missing (recording resumed at 2026-10-06 17:50:00).',
    'Recording cut off: messages received between 2026-10-06 17:59:00 and 2026-10-06 18:00:00 may be missing (no later recording found).',
    'Recording cut off: messages received between 2026-10-06 17:00:00 and 2026-10-06 17:00:01 may be missing (cut off after 2026-10-06 16:58:00, before this range) (recording resumed at 2026-10-06 18:05:00, after this range).',
  ]);
});
