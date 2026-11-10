# Item 5b — history back-fill merge (`Market.mergeHistory` / `planHistory`): probe, proposal, digest-identical change

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** committed after the full suite; engine version 3

**Method:** as in item 5a. Oct 12 replay-4 range, cold seek with persisted keyframes off, scratch copy of the recording, below-normal priority while the real desk runs, and alternating timings against an export of the previous commit.

## Probe: where `mergeHistory` time goes (previous engine)

| Part | Value |
|---|---|
| `mergeHistory` total | 11.9 s over 24 calls (about 0.5 s each), 21% of the cold seek |
| `tape.insertMany` | 0.13 s |
| Session recompute | 0.02 s |
| History rows handled | **4.9 M** (about 204 k per call) |
| Tape rows present when merging | 2.5 M in total (about 104 k per call) |

So the cost is per-row overhead, not the tape rebuild:
- **The sort.** Every merge sorted all rows through index pairs and a comparator, although after the newest-first reversal they are already in time order.
- **The keys in `planHistory`.** It built a `time:tick:side` string per history row, plus a `[time, tick, size, side]` array and a `time:tick` string per tape row.

## Proposal (as implemented)

1. **`mergeHistory`.** Check in one pass whether the rows are already non-decreasing in time, which is the usual case. Only when they are not, sort exactly as before. A stable sort of an already-ordered array leaves it unchanged, so the result is identical. Rows with a non-numeric time fail the check and take the original sort.
2. **`planHistory`.**
   - Group by (time, tick, side) and sum by (time, tick) in nested Maps keyed by the numbers themselves. For these values Map keys match exactly as the earlier string keys did, with no string building.
   - Read the tape's observed values inline (no per-row array).
   - Start the tape scan at the first row placed at or after the earliest history time. This is exact: a row's observed time (a late print's own source time) is never after its placed time, so earlier rows cannot match.
   - Rows outside the history's time span are skipped with a numeric check.
   - Group iteration, insert sorting and every count are unchanged.

## Gate and results

| Check | Result |
|---|---|
| **State digest at every 5-minute grid of the Oct 12 range, plus the final position** (`Market.stateDigest` + full signal-engine state, 12 markets × 10 times) | **120/120 identical** to the engine before this change |
| **New randomized test** `tests/desk-history-plan-equivalence.test.mjs` | `planHistory` deep-equals a verbatim copy of the previous implementation in 400 random cases (late prints, corrected rows, split and extra prints, other-side reports, ties, windows anywhere, rows after the window). Every branch is exercised: inserts in more than 300 cases, ambiguous groups in more than 50, side conflicts in more than 50, plus late and corrected rows |
| Existing history-merge, corrections, causality and checkpoint tests | pass |
| `mergeHistory`, cold seek (probe) | **11.9 → 6.1 s (−49%)** |
| Cold seek, alternating timed runs under the same load | 53.2 / 42.3 s → 43.8 / 38.1 s (about −6.8 s; the real desk's load made these runs noisy) |
| Full suite | `node --test` 560: 551 pass, the 9 pre-existing guarded legacy failures; `tsc` 0; Python 227 with the same pre-existing failure |

`REPLAY_ENGINE_VERSION` is now **3** (fingerprint `dee2d42e…a0f4`).

**Remaining:** about 0.25 s per merge of 200 k rows is now spent building the groups and maps; the tape rebuild is negligible. Further gains would need a different grouping structure (for example sorted runs instead of maps), which was not attempted here.
