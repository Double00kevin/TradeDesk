# Item 4 step 3 — persisted keyframes, lookup and engine lock: delivered

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** implemented and tested; uncommitted

**Scope (plan sections 1–3, 5–7):**
- persist the in-memory 5-minute checkpoints as per-instrument keyframes under the derived root, keyed by the fingerprint context;
- lookup for seeks and reopen;
- the D3 budget and prune;
- the `REPLAY_ENGINE_VERSION` lock (started after item 2);
- tests 1–4 and 6–8.

## What changed

| File | Change |
|---|---|
| `server/desk/keyframes.mjs` (new) | `REPLAY_ENGINE_VERSION = 1` and `REPLAY_ENGINE_HISTORY` (version → source fingerprint). Context = format, engine version, source, instrument, range start, heat grid, `includeConditionTrades`, `heatHalfWindow`, signal options; hashed into the folder name. Layout: `<runtime>/live-store-derived/<day of range start>/<source>/<KEY>/keyframes/<contextHash>/<atUs>.kf` (gzip of v8-serialized `{ context, position, identity, state }`), next to that day's seek indexes. Atomic write; an existing keyframe is never overwritten. `readKeyframe` refuses a file whose stored context differs. `identityFor`/`joinIdentities` split and join `ReadTrace` identities per instrument. `enforceDerivedBudget`: oldest derived day first; within the newest day, keyframes thinned by doubling spacing; raw recordings never touched; leftover `.tmp` files cleaned. `pruneDerived` |
| `server/desk/service.mjs` | **Write-behind** (`scheduleKeyframes` → `persistKeyframes`), started after a pause, step or seek, never during play or a seek. It writes kept checkpoints one instrument at a time with a yield between instruments, needs no turn in the control queue (kept checkpoints are immutable copies), and stops when the desk is stopping; nothing is added to shutdown. It skips times with no new messages, then seek-indexes the segment each instrument's position falls inside (`indexSegmentsFor`, found by line counts; closed segments only), then enforces the budget (15% of `recorder.maxGB`). **Lookup** (`findKeyframe`): the newest time in range where *every* instrument has a keyframe of this context whose session seed equals the replay's (from the open session, or for reopen the range's first recorded message), with recording bytes unchanged (`verifyReadIdentity` plus a per-desk verified-prefix cache). Refused ones are deleted. The result is assembled into one exact position. **Seek**: used when closer to the target than any in-memory checkpoint (forward: also ≥ `FORWARD_JUMP_US` ahead); `lastRebuild.from = 'keyframe'`. **Reopen** of a saved position without its own durable checkpoint: starts from a keyframe at or before it, then advances exactly to the saved line (`restoredFrom = 'keyframe'`). `captureCheckpoint` records per-instrument last receive times. Setting `replayKeyframes: false` turns it all off |
| `server/desk/replay.mjs` | `lastByKey` (receive time of each instrument's last applied message) in positions and `openAt`, needed for an exact assembled position. `restore()` may now start from a resumed earlier position of the same replay; before, it required a fresh session |
| `server/desk/recorder.mjs` | `verifyReadIdentity(…, cache)` (optional verified-prefix cache). `prune()` also removes derived days whose recording day is gone |
| `tests/desk-replay-keyframes.test.mjs` (new) | Tests 1–4, 6, 7 |
| `tests/desk-replay-engine-lock.test.mjs` (new) | Test 8 |
| `tests/helpers/replay-fixtures.mjs` | `deskWithoutKeyframes()`; `shutdown()` also waits for an in-flight keyframe write |
| `tests/desk-replay.test.mjs`, `tests/desk-replay-checkpoints.test.mjs` | One line each in 3 existing tests (see "Existing tests") |

## Tests (all pass)

| # | Test | Result |
|---|---|---|
| 1 | Keyframes written after a seek are used by a later replay of the range (new desk) | Resumed from the 13:15 keyframe (`from: 'keyframe'`), same line count, **full state digest and published signals equal the cold replay**; also after a back-seek to 13:07 and forward again. The segment the keyframes point into was seek-indexed |
| 2 | Recording bytes changed under a keyframe | Refused and deleted, the replay rebuilt correctly (equals a cold replay of the changed recording), and a new keyframe written from the new bytes (the identity fingerprint differs) |
| 3 | Another context | Different `heatHalfWindow`: not used. Different range start: not used. A file whose stored engine version differs: never read as a keyframe |
| 4 | Multi-instrument assembly | With NQ's 13:15 keyframe removed, the older complete time (13:10) is used, and the state equals cold |
| 6 | Budget and prune | An older derived day is removed first; then the newest day is thinned to 10-minute spacing (13:10 kept, 13:05 and 13:15 removed). Raw recording files are byte-identical before and after. `Recorder.prune` removing the recording day also removes its derived day |
| 7 | Reopen without a durable checkpoint | Reopens from a keyframe (`restoredFrom: 'keyframe'`, `checkpoint: 'not used…'`) at exactly the saved line count and clock, with state equal to cold |
| 8 | Engine lock | Current sources match the fingerprint recorded for version 1 (`a868ac06…40b95eb`); versions are 1..N with distinct fingerprints. Changing a replay-state file without adding a version fails, and the test prints the fingerprint to add |

## Existing tests: what changed and why

The first full suite run after step 3 had **4 failures beyond the 9 legacy ones**:
- `desk-replay-checkpoints` "checkpoint memory stays under the cap…, seeks rebuild from the start";
- `desk-replay-checkpoints` "restart: an on-disk checkpoint… refused… rebuilt by replay";
- `desk-replay` "identical state at T: … backward seek (rebuild)";
- my own `desk-replay-signals` resume test.

Cause: each runs several replays of one range in one test runtime. With keyframes on, a later replay correctly resumed from a keyframe an earlier one wrote. The tests assert *which path* was taken ("rebuilt from the start", `restoredFrom === 'replay'`, a 13:15 in-memory checkpoint), not just the resulting state.

Fix: inside those 3 existing tests (and my signals test file) the desk is created with `deskWithoutKeyframes`. That is **one added line per test, with a comment; no assertion changed**. They keep testing the in-memory cap and per-replay checkpoint paths exactly as before. Keyframe behaviour is covered by the new keyframe tests.

A `DEP0137` warning ("Closing a FileHandle on garbage collection") appeared in that failing run. Handle tracking showed it came from replays left open when those tests aborted on the failed assertion. With keyframes off, or with the tests fixed, no handle is left open, and the final suite run shows no warning.

## Full existing suite (run before reporting)

| Suite | Result |
|---|---|
| `node --test tests/*.test.mjs` | **557 tests: 548 pass, 9 fail = the 9 pre-existing guarded legacy failures** (S03 ×2, H08 ×2, S02 ×2, M06, M07 ×2). No `DEP0137` warning |
| `tsc --noEmit` | 0 errors |
| Python unittest | 227 tests: the same 1 pre-existing failure, 1 skipped |

## Known limits (measured in step 1, verified in step 4)

- Keyframes are written from what the 512 MB in-memory cap kept; a long seek keeps only a few.
- Encoding one large instrument state may block the event loop for more than 100 ms during the write-behind.
- D2(b) (per-instrument session seed) is **not** implemented. The seed is checked instead: keyframes are shared only between replays with the same seed, which in practice means the same instrument set.

Standing rules observed: no commits, no desk start/stop, recordings read-only.
