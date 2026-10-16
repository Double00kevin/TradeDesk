# Item 4 step 4 — Oct 12 acceptance timings (headless)

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** measured; two defects found and fixed during the step (below); uncommitted

**Method:**
- The same workload as P0: saved replay `replay-4`, 12 CME instruments, 16:00–17:00 UTC on 2026-10-12, target 16:58:00.604, 15,337,522 messages.
- The product's own `DeskService`: real constructor, `openReplay`, `controlReplay`, `reopenSaved`, with the desk's 50 ms flush and 1 s status timers running.
- Run on the hash-verified scratch copy of the recording, starting with no derived files.
- **Headless:** no desk was started (standing rule), so there is no browser delivery or drawing in these numbers. P0 showed delivery is about 1% of a seek.
- State compared component by component (tape, books, MBO orders, heat, stats, history, signals and their internals, summary).
- Harness: `runtime/claude-evidence/item4/harness/step4.mjs`. Same machine as P0 (i9-14900K, Node 22.23.2).

## Results (final run, after the two fixes)

| Phase | What | Time | Path | State vs the cold replay |
|---|---|---|---|---|
| A | First replay of the range: cold open + seek to 16:58:00.604 | open 0.13 s, **seek 56.8 s** (P0: 58.0 s median) | cold (no keyframes yet) | — (reference); lines and clock exact |
| A′ | Write-behind after A's seek | 19.4 s in the background: 48 keyframes (4 times × 12 instruments) = 70 MB, 12 seek indexes built | — | — |
| A′ | Event-loop delay during the write-behind | **max 97.9 ms**, p99 19.8 ms | — | — |
| B | **Second replay of the range (new desk), seek to 16:58:00.604** | open 0.12 s, **seek 9.3 s** (−84% vs cold) | resumed from the 16:50 keyframe, then 8 minutes of messages | **identical (all components)** |
| C1 | In B: back to 16:20:00 | **0.69 s** | 16:20 keyframe | — |
| C2 | In B: forward to 16:50:00 | **1.30 s** | 16:50 keyframe | — |
| C3 | In B: forward to 16:58:00.604 | 3.10 s | in-memory 16:55 checkpoint + 3 minutes of messages | **identical (all components)** |
| D | Reopen saved replay A at its exact position in a third desk (A never paused, so it has no durable checkpoint) | **4.2 s** (before: a full 58 s rebuild) | 16:50 keyframe, then exactly to the saved line | **identical (all components)**; lines and clock exact |

**Against the plan's targets:**

| Target (plan §8) | Result |
|---|---|
| Resume at a persisted keyframe time ≤ 1.5 s | **Met**: 0.69 s / 1.30 s |
| Seek to an arbitrary time ≈ 1.5 s + messages since the nearest keyframe | **Met** in shape: 9.3 s to 16:58 is about 1.3 s plus 8 minutes of messages. Only the 10-minute keyframes survived the 512 MB in-memory cap (16:20, 16:30, 16:40, 16:50), so the remainder can be up to 10 minutes of data (about 8 s in this hour). Item 5 (engine hot spots) shortens that remainder |
| First replay of a day unchanged (cold), keyframes written after it pauses or seeks | **Met**: A is cold. The write-behind ran after the seek returned, not during it |
| No main-thread task over 100 ms added by keyframe writes | **Met, narrowly**: 97.9 ms max in one run. Before fix 2 it was 119.3 ms. Not a large margin; see below |

## Defects found and fixed during step 4

1. **Multi-member recordings (seek index).** The Oct 12 hour files hold more than one gzip member, because recordings made before the segment format appended a member when the desk restarted. Raw decoding started inside one member stops at its end.
   - Effect before the fix: the builder's end-to-end hash check rejected every Oct 12 segment, so **nothing wrong was indexed**. Resumes fell back to the raw skip, and the write-behind retried the build for every checkpoint (57 s).
   - Fix (`server/desk/seek-index.mjs`, index format **2**):
     - The builder walks members using the zlib engine's exact consumed-byte count; each member's end plus its 8-byte trailer is the next member's header.
     - Points record their member's deflate end.
     - The reader decodes raw deflate to the end of the point's member, then any later members whole, and still feeds every byte to the read trace in order.
     - Version-1 indexes, including the spike's, are ignored.
   - New test: a two-member segment, indexed reader equals the line-by-line reader for 11 skips in and across both members, with the same read identity.
   - Real Oct 12 segments now index with 2 members each and line counts identical to the spike's (6SZ6 81,644; ES 2,294,087; MNQ 7,393,792).
2. **Event-loop hold while indexing.** The builder hashed a whole compressed segment (up to 98 MB) in one synchronous call; with fix 1 in place this showed up as a 119 ms hold. It now hashes in 8 MB slices with yields: max 97.9 ms.
3. **No retry storm.** A segment that cannot be indexed is remembered per desk run (by size and mtime) and not tried again for each checkpoint.

## Full existing suite (final, after the fixes)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` | **558 tests: 549 pass, 9 fail = the same pre-existing guarded legacy failures** (S03 ×2, H08 ×2, S02 ×2, M06, M07 ×2). No FileHandle warnings |
| `tsc --noEmit` | 0 errors |
| Python unittest | 227 tests: the same 1 pre-existing failure, 1 skipped |

## Remaining limits and recommendations

- **In-memory cap governs keyframe density.** Only checkpoints still held when the write-behind runs are persisted: 4 here, and only a handful for a whole day (step 1: 31–115 MB per 12-instrument checkpoint against a 512 MB cap). Next options, which need your decision:
  - persist a checkpoint just before the cap drops it (this writes during a seek, which the plan avoids);
  - raise the in-memory cap.
- **The 100 ms target is met narrowly.** The largest remaining single step is likely `v8.serialize` of the biggest instrument's state (MNQ). A later whole-day keyframe can be about 3× larger than in this hour, so a whole-day write-behind may exceed 100 ms. Moving serialization off the main thread (worker) is the robust fix.
- **D2(b)** (per-instrument session seed) is still not implemented; keyframes are shared only between replays of the same instrument set.
- **Headless only.** Browser delivery and drawing after a seek, and a real Windows desk run, remain unmeasured.
- The spike's version-1 index files remain under `runtime/live-store-derived/2026-10-12/rithmic/*/16.ndjson.gz.seek.json`. The product now ignores them (format 2); copies are kept in `runtime/claude-evidence/p3a-spike/`. The derived budget or `prune` will remove them in time, and they can be deleted at any time.

## Evidence

`runtime/claude-evidence/item4/` (24 files, `SHA256SUMS` verified): harness, step 1 and step 4 results, all suite logs (baseline, after item 2, the first step 3 run with its 4 extra failures, and final), and the item 2 golden and sensitivity scripts.

Standing rules observed: no commits, no desk start/stop, recordings read-only.
