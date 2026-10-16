# Item 4 step 2 — seek-index module, reader and test 5: delivered

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** implemented and tested; uncommitted

**Update after step 4:** the index format is now **2**. Real Oct 12 segments hold several gzip members, and the builder and reader now handle them; a new multi-member test was added (558 tests in the final suite). Details are in `docs/handoff/2026-10-16-item4-step4-acceptance.md`. The description below is the step 2 delivery.

**Scope (plan section 4):** productize spike (i). Positional skip inside a recorded segment uses the gzip full-flush restart points, with no new file format. Indexes live under `<runtime>/live-store-derived/`, never in a recording folder.

## What changed

| File | Change |
|---|---|
| `server/desk/seek-index.mjs` (new) | `derivedRoot(store)`: `<runtime>/live-store-derived` for a desk store (`<runtime>/live-store`), otherwise null, so non-desk roots never get derived files. `buildSeekIndex(file)`: finds `00 00 FF FF` candidates and accepts one only when the stream from the previous accepted point up to it decodes cleanly and ends at a line end, and decoding can start at the candidate. Finally the decoded pieces, end to end, must hash (SHA-256) to the whole decompressed segment, otherwise no index. Decoding runs on the zlib threadpool, one piece at a time, so memory stays near one piece, not a whole decompressed segment. `writeSeekIndex` (atomic). `readSeekIndex`: used only while the segment's size and mtime and the recorder's own line count still match. `pointFor` (binary search). `segmentFromIndex`: streams `inflateRaw` from the restart point and drops the lines up to the skip unparsed. It still feeds every byte from the file start through the `ReadTrace` tap, so a checkpoint's read identity is exactly that of a full read |
| `server/desk/recorder.mjs` | `readRangeBatches`: when a skip ends inside a whole-hour segment that is neither damaged nor unparsable and has a valid index, it decodes from the index. Otherwise it reads line by line, unchanged. Reports `progress.indexed` |
| `tests/desk-seek-index.test.mjs` (new) | 4 tests (below) |

**The reader never builds an index.** Without a valid index a segment is read exactly as before. Indexes are built explicitly; step 3 builds them for the segment each keyframe points into.

## Tests (all pass)

| Test | What it proves |
|---|---|
| Restart points found and validated | 600 lines flushed every 25: 24 points with exact lines-before (0, 25, 50, …); `pointFor` boundaries; a segment never flushed has only its start; derived files only for `<runtime>/live-store`; the recording folder gains no files |
| **Test 5: indexed reader = line-by-line reader** | Three segments: `13.ndjson.gz`, a `13.p001` restart part, and hour 14. 25 skips (15 chosen at every boundary plus 10 pseudo-random) give identical lines and skip counts. The index is used exactly when the skip ends inside a segment. The read trace after an indexed read **equals** the trace of a full read and passes `verifyReadIdentity`. **Fallbacks, each with identical output:** partial hour (range starts inside it); missing index; stale index (mtime changed); index line count that no longer matches the recorder's |
| **Test 5: damaged segment** | A segment cut off by a crash is never read through an index, even when one was written for it |
| Replay resume through the index | Backward and forward seeks that resume from checkpoints, with and without indexes, reach identical full-state digests (also equal to the cold state) |

Real-data evidence for the same mechanism is in the spike report (`docs/handoff/2026-10-16-p3a-seek-index-spike.md`): skip to 16:50 took 0.32–0.35 s indexed vs 8.5 s raw on the Oct 12 workload. Step 4 re-measures it with the product module.

## Full existing suite (run before reporting; tree = item 2 + steps 2 and 3)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` | **557 tests: 548 pass, 9 fail.** The 9 are the pre-existing guarded legacy failures (S03 ×2, H08 ×2, S02 ×2, M06, M07 ×2); no new failures |
| `tsc --noEmit` | 0 errors |
| Python unittest | 227 tests: the same 1 pre-existing failure (`test_rithmic_live` SDK identity), 1 skipped |

Steps 2 and 3 were implemented before this suite run, so it covers both. An intermediate run, before the test-scope fix described in the step 3 report, had 4 additional failures; they are explained there.
