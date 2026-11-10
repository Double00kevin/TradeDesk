# Item 4 step 1 — full-day keyframe sizes (harness only)

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** measured; no product code involved

**Method:**
- A whole-day replay of **2026-10-12**, anchored at 00:00Z: the "Whole recorded day (UTC)" range, 00:00:00 to 23:59:59 UTC.
- The same 12 CME instruments as P0, from the hash-verified scratch copy of the recording.
- Run through the product's `buildReplay`/`runReplayControl`, with the item-2 code in place.
- At every 5-minute replay-time grid point, each instrument's state was copied (`Market.checkpoint`) and encoded exactly as a keyframe file is (`toPortable` + `v8.serialize` + gzip level 1). The size was measured and the copy discarded.

Harness: scratchpad `p0/dayframes.mjs`; result: `p0/out/step1-dayframes.json`.

## Results

| Measure | Value |
|---|---|
| Messages in the day (12 instruments) | 66,401,287. Recorded hours: 02–06 and 16–20 UTC (the recording has nothing for the other hours) |
| Cold whole-day replay | ~634 s of replay work (1,102 s total, of which 467 s was this measurement's own encoding) |
| Peak memory of that replay | 3.6 GB RSS / 1.2 GB heap |
| 5-minute grid points in the day | 262 (the grid runs through unrecorded hours too) |
| …of which had new messages since the previous one | **91** (the other 171 repeat the previous state) |
| **Total, all 262 at 5-minute spacing** | **6.12 GB** |
| **Total, the 91 with new messages** | **2.25 GB** |
| Largest 12-instrument keyframe set | 49.2 MB on disk (20:00 UTC). MNQ 14.4, NQ 8.5, ES 6.7, MES 5.9, RTY 3.2, M2K 2.8, the six FX contracts 1.0–1.7 MB each |
| Budget (D3: 15% of the 50 GB recorder cap) | 7.5 GB |

**Size by hour** (12-instrument set; sizes grow through the day because each keyframe holds the whole replay tape since 00:00Z):

| Hour (UTC) | Sets | Disk per set | Memory per set (max) | Encode time per set (max) |
|---|---|---|---|---|
| 02 | 10 | 0.8–10.4 MB | 31 MB | 0.56 s |
| 03 | 12 | 10.5–13.0 MB | 34 MB | 0.72 s |
| 04 | 12 | 13.3–16.0 MB | 38 MB | 0.89 s |
| 05 | 12 | 16.4–20.1 MB | 46 MB | 1.22 s |
| 06 | 2 | 20.1–20.5 MB | 40 MB | 1.09 s |
| 16 | 9 | 23.1–34.7 MB | 88 MB | 2.27 s |
| 17 | 10 | 35.2–38.7 MB | 98 MB | 2.48 s |
| 18 | 10 | 33.2–41.9 MB | 105 MB | 3.41 s |
| 19 | 12 | 40.9–47.9 MB | 115 MB | 3.93 s |
| 20 | 2 | 49.1–49.2 MB | 113 MB | 3.36 s |

**Doubling policy** (sets with new messages only):

| Spacing | Sets | Total | Fits 7.5 GB |
|---|---|---|---|
| 5 min | 91 | 2.25 GB | yes |
| 10 min | 45 | 1.11 GB | yes |
| 20 min | 23 | 0.58 GB | yes |
| 40 min | 11 | 0.29 GB | yes |

**Verdict: the full day fits the 7.5 GB budget at 5-minute spacing.** That holds with or without the 171 repeated sets (2.25 or 6.12 GB), so no doubling was needed. The budget holds about **3 such days** of 12-instrument whole-day keyframes, and enforcement removes the oldest day first.

## Consequences acted on, and findings for step 4

1. **Repeated sets are skipped.** The write-behind no longer persists a checkpoint time with no new messages since the previous kept checkpoint (`persistKeyframes`, marked `'unchanged'`). The earlier keyframe resumes to the same state. This cuts the whole-day set from 6.12 to 2.25 GB.
2. **The in-memory cap limits what can be persisted (finding).** One 12-instrument checkpoint takes 31–115 MB of memory, so the existing 512 MB in-memory cap keeps only about 4–15. As a long seek proceeds, the cap doubles the spacing and drops the rest. Since keyframes are written behind, after the seek, from what is still in memory, **a whole-day seek will persist only a handful of keyframes**, not 91. Within the one-hour Oct 12 range the cap already kept only 4 (P0). Step 4 measures what actually gets persisted. Options for later, not implemented: write a checkpoint before the cap drops it, or raise the cap for the write-behind.
3. **Main-thread cost of writing (finding).** Encoding one 12-instrument set takes up to 3.9 s in total; the largest single instrument (MNQ) is likely 1 s or more. The write-behind yields between instruments, but one instrument's `v8.serialize` cannot be split, so pauses over the 100 ms target are likely late in a long day. Step 4 measures the event-loop delay during the write-behind.

Standing rules observed: harness only, scratch copy of the recording, no desk start/stop, no commits.
