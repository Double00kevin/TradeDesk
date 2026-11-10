# P3a spike (i) — gzip full-flush restart points as a seek index

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** spike (i) **FOUND / works**; option (ii) not needed. No product code changed.

**Approved scope:** confirm gzip full-flush restart points can be located in the existing Oct 12 hour-16 segments and that `inflateRaw` can resume from one. Recordings read-only; any sidecar index under `runtime/live-store-derived/`, never in the recording folder. Report found/not found, points per segment, and the measured skip-to-16:50 time via the index vs the 8.9 s raw skip.

## Result

| # | Check | Result |
|---|---|---|
| 1 | Does the recorder's periodic `gzip.flush()` produce restart points? | **Yes.** Node's default flush kind is a full flush (dictionary reset). Synthetic control: decompression from just after a default `flush()` reproduces the following data exactly; the same test after `Z_SYNC_FLUSH` fails with "invalid distance too far back", as expected. The recorder calls `s.gzip.flush()` with the default every 5 s (`server/desk/recorder.mjs:138`) |
| 2 | Restart points found in the 12 hour-16 segments | **6,411 in total, 514–543 per segment** (one every ~6.6 s of recording on average) |
| 3 | False candidates | Only one candidate in each of five segments was rejected (6BZ6, 6AZ6, 6CZ6, 6JZ6, 6SZ6): an empty flush at the very end. Every other candidate validated. No mismatches, no inflate errors |
| 4 | Validation method | Every candidate: `inflateRaw` of the next 256 KB of compressed bytes must equal the decompressed segment at a line start, found in order. The last point of each segment: inflate to the end of the file and compare with the full decompressed tail — **exact in all 12** |
| 5 | Lines between consecutive points | Median 71 (6SZ6) to 8,036 (MNQZ6); worst 330,066 (MNQZ6). That worst case costs roughly 0.2 s of decode to drop |
| 6 | Index build cost per segment (read + full gunzip + scan + validate) | 0.9–2.8 s (MNQZ6 the largest at 98 MB compressed / 727 MB uncompressed) |
| 7 | Index size | 12–16 KB JSON per hour segment |
| 8 | Where written | `runtime/live-store-derived/2026-10-12/rithmic/<KEY>/16.ndjson.gz.seek.json`, keyed to the raw file's size, mtime and SHA-256. Recording files were only read; a before/after check found **0 modified files** in `runtime/live-store/2026-10-12/rithmic/` |
| **Skip and resume timing** (same harness as P0: product `readDurableCheckpoint` / `buildReplay` / `runReplayControl`; the index used through a harness-only patch of `ReplaySession.openReaders`) | | |
| 9 | **Skip to 16:50** (resume from the 16:50 keyframe: restore + reader positioning) | **0.32–0.35 s indexed vs 8.5 s raw** in the same run series (P0 measured 8.9 s raw) — about 25× faster |
| 10 | Resume from the 16:50 keyframe to the 16:58:00.604 target, total | **8.2–8.3 s indexed vs 16.7 s raw** (P0: 17.6 s). The remaining 7.1 s is the 2.62 M messages after the keyframe |
| 11 | **Resume from a checkpoint at the target**, total | **1.27–1.28 s indexed vs 9.6 s raw.** Meets the ≤ 1.5 s target |
| 12 | Lines decoded and dropped after the chosen restart point | 1,087–1,365 per resume (all 12 instruments together) |
| 13 | Read-identity cost kept | The skipped prefix (180–214 MB compressed) is still fed through `ReadTrace` so the SHA-256 identity covers exactly the bytes from the file start; included in the timings above |
| **Correctness** | | |
| 14 | Same keyframe, raw reader vs indexed reader, desk timers off | Final state identical in **every component** (tape, MBP, MBO orders, heat, stats, history, published signals, summary) except the internal signal wall-clock stamp, which differs between any two runs (P0 row 29) |
| 15 | Applied line count and clock after every indexed resume | Exactly 15,337,522 lines, clock 16:58:00.604 |
| 16 | The trace an indexed resume leaves behind, checked with the product's `verifyReadIdentity` | **ok** (23–24 segments), so checkpoints taken later in such a session remain valid |
| 17 | Fallback paths taken in these runs | 0 (index used for all 12 instruments) |

## What the spike reader does (harness only; `runtime/claude-evidence/p3a-spike/harness/indexed-reader.mjs`)

- Same contract as `recorder.readRangeBatches`: batches of `[receiveUs, …]`, `skip`, `progress.skipped`, ReadTrace taps.
- For a whole-hour segment with `skip` > 0:
  - It uses the index only when the index's source size and mtime still match the file, and the index line count equals the product's segment index count (`hourIndex`).
  - It picks the last restart point at or before the skip, feeds the file prefix through the trace tap, then streams `inflateRaw` from that byte offset.
  - It drops the remaining lines up to the skip **without** `JSON.parse`, and parses from there.
- Anything else falls back to the product reader: no index, a stale index, a damaged or unparsable segment, a partial hour, or a count mismatch.

## Limits

- One recording day, one hour, 12 instruments. Multi-part hours (`HH.p001…`), damaged segments and partial-hour ranges were not exercised: the spike reader falls back for those, and the productized reader needs tests for each.
- Only segments written by the current recorder were examined. Any segment written without the periodic flush would have only the start-of-file point; the reader then falls back to a raw skip.
- Timings are from the OS file cache after the first read, on the same machine as P0 (i9-14900K, Node 22.23.2, desk stopped).

## Conclusion

Spike (i) is sufficient: positional skip without decoding is available from the existing recordings, with no new file format. Option (ii) (a P1 block index) is not needed for P3. With the index, a keyframe resume costs about 1.3 s plus whatever messages lie between the keyframe and the target.

## Evidence

`runtime/claude-evidence/p3a-spike/`: harness, per-run JSON, logs, copies of the 12 index files, `SHA256SUMS` (28 files, verified). The live indexes remain under `runtime/live-store-derived/2026-10-12/rithmic/`.
