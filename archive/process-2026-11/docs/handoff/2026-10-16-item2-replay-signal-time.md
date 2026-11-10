# Item 2 — replay order-flow signals on recorded receive time: delivered

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** implemented and tested; uncommitted

**Approved by Kevin:** implement the replay-only emulation exactly as proposed in `docs/handoff/2026-10-16-signal-determinism-stop.md`:
- the live path stays untouched;
- in replay, an open group closes at the first 50 ms flush boundary on the recorded receive-time axis strictly after `lastPrintReceiveUs + 25 ms`;
- iceberg pruning runs on the same deterministic tick;
- all three tests.

## What changed (4 source files, +52/−10 lines, plus 1 new test file)

| File | Change |
|---|---|
| `server/desk/signals.mjs` | `FLUSH_US = 50 ms`, `IDLE_US = 25 ms`, `idleCloseUs(lastUs)` (first multiple of 50 ms strictly after `lastUs + 25 ms`). New `replay` field (null live) and `useReplayTime()`. `replayTime(receiveUs, lastTradeUs)`: before each replayed line (and at each 250 ms heat-grid time), it runs the emulated flushes at every 50 ms boundary up to `receiveUs`. It closes the open group when its `idleCloseUs` falls on or before the newest boundary, and prunes iceberg order state with the market's `stats.lastTime`, the value live passes to `idle()`. `trade()` stamps `group.arrived` with the recorded receive time in replay and `performance.now()` live, as before. `idle()` is unchanged apart from moving its pruning loop into `pruneOrders()`, which it still calls with the same argument. |
| `server/desk/market.mjs` | `useReplayTime()` / `replayTime(receiveUs)` pass through to the signal engine. `flush()` calls `signals.idle()` only for non-replay markets, so the wall-clock timer no longer touches replay signals. |
| `server/desk/replay.mjs` | Line listeners also receive the line's recorded receive time (4th argument). Nothing else changed. |
| `server/desk/service.mjs` | `buildReplay`: every replay market (new or restored) is switched to replay time. Each recorded line calls `market.replayTime(receiveUs)` before it is applied, and each heat-grid tick calls `market.replayTime(gridUs)` before `sampleHeat`. **Durable replay checkpoint format bumped to version 2** (`DURABLE_CHECKPOINT_VERSION`). Version-1 files hold signal groups stamped with the wall clock, so they are refused with "checkpoint written before replay signals followed recorded time (older format): rebuilt by replay" and the saved position is rebuilt by replay, exactly as for other refused checkpoints. |
| `tests/desk-replay-signals.test.mjs` (new) | 4 tests (below). |

Not changed: live ingest, `Market.apply`, the bridge, the recorder, the UI, and shutdown sequencing. This fix also covers the iceberg pruning tick.

## Tests

| Test | What it proves |
|---|---|
| Emulated flush rule | `idleCloseUs`: +10 ms → +50 ms; exactly +25 ms → +100 ms (not "more than 25 ms" at +50); +49 ms → +100 ms |
| **Two cold replays with desk timers on publish identical signals** (requested test 1) | Replay 1: wall clock jumps 1 s per reading, desk flush after every line and every 1 ms. Replay 2: ordinary timing with the 50 ms flush. Published sweeps and the full internal signal state are identical, and equal the rule's expected result: a print 39 ms after the previous one joins the group because no flush fell in between; a print at +100 ms starts a new group; a final group is closed by replay time alone. **Sensitivity check:** with replay time switched off (the old wall-clock path, scratch script), the same two replays publish different sweeps (`[]` vs `[[5,5]]`), so the test detects the old behaviour |
| **Resumed replay = cold replay** (requested test 2) | A recording with a group still open at the 13:15:00 checkpoint. Cold seek to 13:17 and to the end, under a stressed wall clock. Backward seek to 13:17 resumes from the in-memory 13:15 checkpoint (`lastRebuild.fromCheckpointUs` asserted) and equals cold. Forward to the end equals cold. The 13:15 checkpoint written as a durable file, read back in a fresh desk and advanced to 13:17 equals cold. A version-1 durable file is refused with the new message |
| **Live unchanged** (requested test 3) | A fixed input sequence through a live `Market` with controlled wall-clock readings and desk flushes. The result equals the golden captured **with the code before this change**: 2 sweeps, B1 split by a 35 ms idle at a flush, `histN` 5, no open group, `signals.replay` null. The golden was produced by running the same sequence on the unmodified code first; the output was byte-identical before and after the change |

## Real-data check (Oct 12 P0 workload, headless harness, product code)

| Comparison | Before item 2 (P0) | After item 2 |
|---|---|---|
| Two cold replay-4 seeks to 16:58:00.604, desk timers on | Published NQ sweeps differed; internal signal state differed in 5 markets | **Identical in every state component in all 12 markets**, signals included |
| Line count / clock | 15,337,522 / 16:58:00.604 | Same, both runs |

Compared with a pre-change run, published signals now differ for NQ, RTY, MES and MNQ (MES's summary differs through its signal counts). This is expected: replay now groups prints the way live's flush would have. The pre-change replay result was itself scheduling-dependent, so there is no single "before" value to preserve.

## Full existing suite (run before reporting)

| Suite | Baseline (before item 2) | After item 2 |
|---|---|---|
| `node --test tests/*.test.mjs` | 541 tests: 532 pass, 9 fail | 545 tests: 536 pass, **the same 9 fail** |
| `tsc --noEmit` | 0 errors | 0 errors |
| `py -B -m unittest discover -s tests -p 'test_*.py'` | 227 tests: 1 failure, 1 skipped | 227 tests: **the same 1 failure**, 1 skipped |

**Pre-existing failures, unchanged:**
- Node: the nine guarded legacy tests S03 ×2, H08 ×2, S02 ×2, M06, M07 ×2 (the "nine guarded legacy failures" STATUS already lists).
- Python: `test_rithmic_live.IdentityTests.test_vendor_prefix_is_actual_sdk_identity_and_matches_offline_disclosure` ("unexpectedly None"; SDK identity check).

## Consequences to note

- **Saved replays with a version-1 durable checkpoint** reopen at the exact saved position by replaying from the range start (slower once), instead of resuming. The Oct 12 `replay-4.ckpt` was already refused for an older reason.
- **Replayed sweeps can differ from what was seen live**, within live's own ±50 ms flush-phase jitter: live flushes run at arbitrary wall-clock phase, while replay uses epoch-aligned 50 ms boundaries.
- `REPLAY_ENGINE_VERSION` (item 4) starts from this state, as instructed.

Standing rules observed: no commits, no desk start/stop, recordings read-only (all real-data runs used the hash-verified scratch copy).
