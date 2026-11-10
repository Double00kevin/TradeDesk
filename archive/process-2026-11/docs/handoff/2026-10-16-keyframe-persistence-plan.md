# Item 4 — persisted replay keyframes: implementation plan

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** PLAN ONLY (implementation after Kevin reviews this and the spike result)

**Approved direction:** keyframes = persist the existing in-memory 5-minute checkpoints to disk under the derived root, keyed by the fingerprint key from the spec, plus the `REPLAY_ENGINE_VERSION` lock test. No background builder. The first replay of a day stays cold; later ones resume. Positional skip comes from the spike (i) seek index (`docs/handoff/2026-10-16-p3a-seek-index-spike.md`).

**Related decisions:** D1 = (a) exact matches only; D2 = (b) per-instrument seed, gated on the digest test; D3 = 15% of `recorder.maxGB`, oldest-first, derived data never displaces raw. Item 2 (signal determinism) is stopped pending decision (`docs/handoff/2026-10-16-signal-determinism-stop.md`).

## 1. What gets persisted, and when

- **Source:** the checkpoints `takeCheckpoint` already keeps in memory (`server/desk/service.mjs:711`): every 5 minutes of replay time; spacing doubles under the 512 MB memory cap. No new capture and no extra replay work.
- **Unit:** one file per **instrument** per checkpoint time. `cp.states[i]` is already per instrument. The identity is that instrument's subset of the `ReadTrace` snapshot (its listings and segments only); `verifyReadIdentity` already handles any subset.
- **When: write-behind on idle, not during a seek.** P0 measured 0.5–1.2 s per 12-instrument keyframe write on the main thread (row 25). Writing all 11 during the Oct 12 cold seek would add roughly 10 s to it.
  - Pending keyframes are written when the replay is paused, stepped or closed and its control queue is free.
  - Writes take a turn in that replay's queue (`r.lock`), like `scheduleDurableCheckpoint`.
  - gzip runs async on the threadpool; only `toPortable` + `v8.serialize` run on the main thread.
- **Not at shutdown.** The reviewed shutdown sequence (`persistReplays`) is left unchanged; unwritten keyframes are simply lost (they are a cache).
- **Memory-cap thinning:** when the cap drops in-memory checkpoints, already-persisted ones stay on disk. Unpersisted dropped ones are gone, as today.

## 2. Key, location and file format

- **Path:** `runtime/live-store-derived/keyframes/<day of fromUs>/<source>/<KEY>/<contextHash>/<atUs>.kf`
- **Context (all must match exactly for use):**
  - `source`, `key`, `fromUs`
  - `seedUs`: the session `firstUs` that seeds `market.sessionStart`; dropped from the key once D2(b) lands
  - `gridUs` (250 ms), `includeConditionTrades`, `heatHalfWindow`
  - signal options (currently `SIGNAL_DEFAULTS`; replay markets pass none)
  - `REPLAY_ENGINE_VERSION`
- **File:** gzip(v8.serialize({ version, context, position: { atUs, consumed (this instrument), lastUs (this instrument), nextGridUs }, identity (this instrument), state: toPortable(state) })). This is the same encoding as `writeDurableCheckpoint`, so the existing round-trip tests apply.
- **Atomic write:** temp file + rename, as for durable checkpoints.

## 3. Using keyframes (seek and reopen)

- **Seek** (`runReplayControl`, `service.mjs:854`):
  - In-memory checkpoints are still tried first.
  - If none fits, look up the newest disk time `g` ≤ target (forward seek: also ≥ position + `FORWARD_JUMP_US`) at which **every** instrument of the replay has a keyframe with a matching context.
  - Load them, verify each identity, and assemble one exact position:
    - `consumed[i]` from each file;
    - `lines` = Σ consumed;
    - `lastUs` = max;
    - `nextGridUs = g + gridUs`;
    - `firstUs` = the session's.
  - Then `buildReplay(r, speed, assembled)` and `seekForward` for the rest.
  - A refused or unreadable keyframe is deleted, and the next older time is tried, or a rebuild runs, as today.
- **Reopen** (`reopenReplay`): the durable per-replay checkpoint stays first. If there is none or it is refused, use a keyframe at or before the saved position, then `restore`-style exact advance to the saved `lines`.
- **Positional skip:** `openAt` goes through a productized seek-index reader (section 4). Without an index it falls back to today's raw skip: correct, just slower.
- **Identity verification cost:** add a per-session cache of verified `(file, size, mtimeMs, bytes) → ok`, dropped whenever a stat no longer matches. P0/spike measured 0.05–0.17 s per verify; repeated seeks avoid repeating it.

## 4. Seek index (productizing spike (i))

- **New** `server/desk/seek-index.mjs`:
  - `buildSeekIndex(file)` (scan + validate, as in the spike; 0.9–2.8 s per hour segment);
  - `readSeekIndex(file)` (valid only while the source size, mtime and line count match);
  - the indexed segment reader.
- `recorder.readRangeBatches` uses the index for a whole-hour segment when `skip` > 0 and an index is valid; otherwise it keeps today's path. `ReplaySession` is unchanged.
- **When an index is built (no background builder):**
  - during the keyframe write-behind, for each closed segment a written keyframe points into;
  - on demand if a resume needs one and none exists. Building costs about the same as one raw skip of that segment, so it is never slower than today.
  - Never for a segment that is still being written.
- **Option for later (not in this item):** the recorder could note its own flush offsets and line counts as it writes, so new recordings get the index for free. That touches the live recorder path, so it needs separate approval.

## 5. Disk budget and retention (D3)

- **Budget:** 15% of `recorder.maxGB` (7.5 GB at the default 50 GB) for everything under `runtime/live-store-derived/`.
- **Eviction:** oldest recording day first. It deletes derived files only and never touches `runtime/live-store`.
- **Prune:** when `Recorder.prune` (`server/desk/recorder.mjs:168`) removes a raw day, the matching derived day (keyframes and seek indexes) is removed with it.
- **Size gap:** P0 measured 12.8–24.4 MB per 12-instrument keyframe within one hour (row 25). Keyframes for a full day anchored at 00:00Z will grow with the day's tape and have not been measured. Measuring that is the first implementation step; if the 5-minute spacing exceeds the budget, keep the memory policy's doubling for older times of the same day.

## 6. `REPLAY_ENGINE_VERSION` lock

- Constant in `server/desk/keyframes.mjs`, part of every context.
- New test `tests/desk-replay-engine-lock.test.mjs`:
  - hashes the replay-state sources (`server/desk/market.mjs`, `signals.mjs`, `checkpoint.mjs`, `replay.mjs`; `src/core/tape.mjs`, `book.mjs`, `heatmap.mjs`, `instrument.mjs`, `session.mjs`; and the text of `DeskService.prototype.replayLine` / `buildReplay`) against a recorded fingerprint;
  - fails if any change without bumping the version, so stale keyframes can never be used by changed engine code.
- **Order:** item 2 (signals) and item 5 (engine hot spots) both change these files. The version starts after item 2 lands, and each later engine change bumps it, which invalidates older keyframes automatically.

## 7. Tests

1. **Persisted round trip:** cold replay to T equals resume from a persisted keyframe + advance to T, compared by state digest. Signal internals are excluded until item 2 lands; then they are included.
2. **Identity refusal:** a changed raw segment (test copy) causes the keyframe to be refused and deleted, and a rebuild runs with the reason shown.
3. **Context mismatch** (different `fromUs`, settings or version): keyframe not used.
4. **Multi-instrument assembly:** a time where one instrument lacks a keyframe is skipped in favour of an older complete time.
5. **Seek-index reader** equals the product reader for random skips. Fixtures cover multi-part hours, a damaged segment, a partial hour and a missing index; all except the full-index case must take the fallback path.
6. **Budget eviction** removes only derived files; `prune` removes derived days with their raw days.
7. **Shutdown and reopen** behaviour unchanged: the existing replay and shutdown suites pass unmodified.
8. **Engine lock test** (section 6).

## 8. Targets (Oct 12 workload)

- Second and later replays of the same range: resume at a persisted keyframe time in ≤ 1.5 s (spike: 1.27 s). A seek to an arbitrary time ≈ 1.5 s + the messages since the nearest keyframe (at most 5 minutes of data; up to ~7 s in the densest Oct 12 minutes until item 5 speeds up the engine).
- First replay of a day: unchanged (cold), plus keyframe writes after it pauses.
- No main-thread task over 100 ms added by keyframe writes during play or seek.

## 9. Files

- **New:** `server/desk/keyframes.mjs`, `server/desk/seek-index.mjs`, `tests/desk-replay-keyframes.test.mjs`, `tests/desk-seek-index.test.mjs`, `tests/desk-replay-engine-lock.test.mjs`.
- **Changed:**
  - `server/desk/service.mjs`: write-behind hook after `takeCheckpoint`, keyframe lookup in `runReplayControl`/`reopenReplay`, budget/eviction;
  - `server/desk/recorder.mjs`: indexed skip in `readRangeBatches`, prune of the derived day.
- **Unchanged:** raw recordings, `server/desk/replay.mjs`, `server/desk/market.mjs`, shutdown sequencing.

## 10. Implementation order and gates

1. Measure keyframe sizes for a full day anchored at 00:00Z (harness only).
2. Seek-index module and reader with tests (test 5).
3. Keyframe persistence, lookup and lock (tests 1–4, 6–8), gated on state-digest equality.
4. Windows acceptance on the Oct 12 workload: second replay seek timings vs the targets above.

Standing rules apply: no commits, no desk start/stop, recordings read-only.
