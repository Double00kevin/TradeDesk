# Item 5c — exchange-volume updates (`apply:TV` → `sessionStart`), and the item 5 summary

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** committed after the full suite; engine version 4

**Method:** as in items 5a and 5b. Oct 12 replay-4 range, cold seek with persisted keyframes off, scratch copy of the recording, below-normal priority while the real desk runs, and alternating timings.

## Probe: where `apply:TV` time goes

| Part | Value |
|---|---|
| `apply:TV` (exchange total volume) | 3.5–4.8 s over 91,191 messages (about 40–50 µs each), 7% of the cold seek |
| `sessionStart(exchange, ms)` alone (micro-benchmark) | **34.4 µs per call**, about 3.1 s for those messages |

Each `TV` message calls `sessionValue`, which calls `sessionStart` to place the value in its trading session. `sessionStart` derives exchange-local wall-clock time through `Intl.DateTimeFormat.formatToParts`: one call for the instant, about three per `localToUtc`, and one for the weekday check, so about five time-zone conversions per message.

## Proposal (as implemented)

`sessionStart` keeps its last result per exchange together with the UTC minute it was computed for, and returns it for any instant in the same minute. This is exact:
- every session open is local `openHour:openMinute` converted with a whole-minute zone offset, so opens fall on whole UTC minutes;
- local midnights also fall on minute boundaries;
- therefore every instant of one UTC minute has the same session start.

Timestamps mostly arrive in time order, so consecutive calls hit. The computation itself is unchanged and exported as `computeSessionStart`. It benefits every caller, including charts in the browser and `SessionTracker`; results are unchanged everywhere.

## Gate and results

| Check | Result |
|---|---|
| **State digest at every 5-minute grid of the Oct 12 range, plus the final position** (12 markets × 10 times) | **120/120 identical to the original engine** (before any item 5 change) |
| **New test** `tests/desk-session-start-cache.test.mjs` | Equals `computeSessionStart` at every tested instant: ±1 ms, ±1 min and +1 h around each exchange's open on days spanning the 2026 US (Mar 8, Nov 1) and EU (Mar 29, Oct 25) daylight-saving changes and weekends; all 6 exchange tables plus an unknown exchange; 2,000 random instants in 2026; in order, interleaved, out of order and repeated |
| `apply:TV`, cold seek (probe) | **3.5–4.8 s → 0.04 s** (0.4 µs per message) |
| Cold seek, alternating timed runs | previous commit 37.9 / 37.9 s → 34.3 / 34.6 s (about −3.5 s) |
| Full suite | `node --test` 561: 552 pass, the 9 pre-existing guarded legacy failures; `tsc` 0; Python 227 with the same pre-existing failure |

`REPLAY_ENGINE_VERSION` is now **4** (fingerprint `97524dbf…9b82`).

## Item 5 summary (all three changes)

| Hot spot | Share of the cold seek before | Change | Before → after (probe) | Commit |
|---|---|---|---|---|
| `sampleHeat` | 35% | `heatWindow` skips MBO levels inside the MBP range | 22.9 → 17.9 s; `heatWindow` 85 → 48 µs on a real MNQ book | `315d484` (engine v2) |
| `mergeHistory` | 21% | numeric grouping in `planHistory`, scan from the earliest history time, no re-sort of ordered rows | 11.9 → 6.1 s | `26633fb` (engine v3) |
| `TV` | 7% | `sessionStart` reuses its result within a UTC minute | 3.5–4.8 → 0.04 s | this commit (engine v4) |

**Cumulative, cold Oct 12 seek to 16:58:00.604, timed alternately under the same load:**

| Engine | Runs | Average |
|---|---|---|
| Before item 5 (`3cdfdc6`) | 44.4 / 44.6 / 44.5 s | 44.5 s |
| After item 5 | 34.3 / 33.8 / 34.0 s | 34.0 s |
| **Change** | | **−10.5 s (−23.5%)** |

The state is identical throughout: 120/120 digests against the original engine after each change.

**Considered and not adopted:**
- **Reusing the heat window when no book message arrived.** Digest-identical on Oct 12, but it depended on message counters instead of book contents, and the existing randomized heat test correctly rejected it.
- **A rewritten heat delta loop.** No measurable gain.

**What a cold seek now spends its time on** (final probe, about 37 s):

| Part | Time |
|---|---|
| Heat sampling | 14.3 s |
| History merge | 6.0 s |
| Reader | about 11 s (see P0) |
| MBO apply | 2.2 s |

Further heat-sampling gains need the price book to keep its levels in tick order. That is a larger structural change and hasn't been started.

**Effect on keyframes:** each engine version bump makes earlier keyframes unusable, including those written by the running desk until it restarts. They are rebuilt by the next replays. A post-keyframe tail (up to 10 minutes of messages) is now about 23% shorter.
