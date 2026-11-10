# Spec: binary replay store, recording keyframes and worker-built derivations (items 3b + 1b)

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** plan only; P0 approved and measured; phase order under review

**Source:** item 1 of `docs/handoff/2026-10-16-deepcharts-gap-analysis.md`. No code or files were changed for this spec.

## Later updates (after this spec)

- **Decisions recorded by Kevin with the P0 approval:** D1 = (a); D2 = (b), gated on the digest test; D3 = 15% of `recorder.maxGB`, oldest-first, derived data never displaces raw; D4 = deferred until after P1.
- **P0 measured** (`docs/handoff/2026-10-16-p0-seek-measurement.md`). Findings that change this spec:
  - The binary format can remove at most ~14–17% of the 58 s cold seek, not the 20–35% estimated below.
  - Resuming from a checkpoint at the target takes 9.6 s, of which 8.7 s is the raw reader skipping already-applied lines. P3 therefore needs a positional skip.
  - Claude proposed re-ordering to **P3a (seek index + keyframes) first**, with P1/P2 deferred and optional. Awaiting Kevin's decision.
  - Replay sweep signals depend on wall-clock timing (`server/desk/signals.mjs:90`, `:145`). This must be fixed before digest-equality gates can be reliable.
  - The existing Oct 12 durable checkpoint is refused by the product (older format, no recording fingerprints).

The spec below is as delivered, before these updates.

---

## What the code says, and what changes in the request

Read: `server/desk/replay.mjs`, `server/desk/recorder.mjs`, `server/desk/checkpoint.mjs`, the replay part of `server/desk/service.mjs:640-900`. Three findings change the plan:

1. **Trade-only files can't make seeking fast.** Replay rebuilds the complete `Market`: trades, MBP book, MBO orders, heat columns, signals, stats and history windows. That needs every message type, and MBO `D` lines are most of the volume. So the binary store has to hold **all messages**. Per-day trade columns are still worth building for chart history and backtests, but that's a separate add-on (Phase 4).
2. **Checkpoints already exist; they just don't outlive one replay.** In-memory checkpoints are taken every 5 minutes of replay time (`service.mjs:28`), and durable ones only cover saved replays. Every new replay starts cold. A long first seek comes from having no checkpoints yet, not from slow parsing alone.
3. **Replay state depends on the range start.** Readers skip lines before `fromUs` (`recorder.mjs:362`), and each market is seeded with `session.firstUs`, the earliest first line across *all* instruments in the replay (`service.mjs:694`). So a stored checkpoint is only valid for replays with the same start and the same seed. The "Whole recorded day (UTC)" chip (`src/desk/panels/replay-panel.ts:83`) always starts at 00:00Z, which makes it the natural anchor to build keyframes for.

**Notes:**

- Rough numbers: 15.3 M messages in 57 s is about 3.7 µs per message, all-in. A `JSON.parse` of a ~100-byte array costs roughly 0.5–1 µs, so a binary format alone probably removes **20–35%** of seek time, not most of it. Keyframes skip the work entirely, and the worker keeps that work off the live loop. *(P0 later measured the reader at 19% and `JSON.parse` at 14%.)*
- The `verifyReadIdentity` design (`recorder.mjs:401`: a SHA-256 of the exact raw bytes each piece of state was built from) is what makes a long-lived cache safe here. The derived store must report the **raw** segment's identity, never its own. Then every existing refusal rule still applies unchanged.

## Design

### A. The raw recording stays the source of truth; everything derived is a disposable cache

- Raw `HH[.pNNN].ndjson.gz` segments are never rewritten, renamed or read differently.
- Derived files go under a **separate root**, `runtime/live-store-derived/<day>/<source>/<KEY>/`, so preservation, retention and recovery tools never mix the two. Deleting the whole folder costs only speed.
- A derived file is built only for a **closed** segment: one the recorder has finished and indexed, never the hour currently being written.
- A derived file is used only while the raw file's size and mtime match its header (the same rule as the existing `.idx.json` sidecars). Otherwise the reader falls back to raw and counts the fallback.
- Pruning a raw day (`recorder.mjs` `prune`) removes that day's derived files and keyframes too. Their bytes count toward the 50 GB cap.

### B. Binary segment format `.tdb`, one per raw segment

Per-day files were requested. Recommendation: **one derived file per raw segment, grouped in day folders**, so invalidation, retention and read identity line up 1:1 with what exists today. A per-day pack would need its own partial-invalidation rules.

- **Header**, length-prefixed JSON:
  - magic `TDB1` and a format version
  - the raw segment's identity: `{ name, bytes, sha256, mtimeMs, lines, damaged, unparsable }`
  - the instrument key
  - a block index: `[{ firstUs, lastUs, lines, offset, length, crc32 }]`
- **Blocks** of up to 4096 records each, independently decodable. Compression (none, deflate-raw level 1, or zstd) is chosen by Phase 0/1 measurement. zstd in Node 22 is still experimental, so it only stays an option if the measurements clearly favour it.
- **Records**, kept in the raw file's exact line order:
  - `receiveUs` as a zigzag-varint delta.
  - **Typed layouts** for the hot messages: `T`/`TC`, `Q`, `QE`, `D`, `BB`, `TV`.
    - Prices stored as float64: lossless, no tick conversion (tick size can change mid-stream through `INC`).
    - Integers as varints.
    - Order IDs, priorities, conditions and sides through a per-block string table.
    - A per-record presence bitmap keeps `null`, `""` and missing fields distinct; `Market.apply` checks for each.
  - **`J` fallback:** the original JSON text for every other message (`QI`, `REF`, `INC`, `HTO`/`HTE`/`HTF`, `MM`, stats, `GAP`, and any unknown type).
- **Encoder self-check:** every record is decoded straight back and compared to `JSON.parse(line)`, with numbers compared by `Object.is` so `-0` and float bits must match. Any mismatch stores that record as `J`. Lossless output is guaranteed by construction, not by careful field mapping.
- **Damage:** the converter goes through the existing `readSegmentBatches`, so a torn gzip member or an unparsable line produces exactly the same message stream (readable prefix, torn lines skipped) and the same `damaged`/`unparsable` figures.
- **Reader output:** the same `[receiveUs, type, key, …]` arrays in the same batches as `readSegmentBatches`. **`ReplaySession` doesn't change.**

### C. Recording-level keyframes

- A keyframe is the per-instrument form of the existing checkpoint: `Market.checkpoint()`, then `toPortable`, `v8.serialize` and gzip level 1 — the same code path as `writeDurableCheckpoint`, so exactness is already covered by tests.
- **Key:** `(source, key, fromUs anchor, seedUs, gridUs, includeConditionTrades, heatHalfWindow, signal options, REPLAY_ENGINE_VERSION)`. A replay uses a keyframe only on an exact key match.
- **`REPLAY_ENGINE_VERSION`:** a constant. A new "fingerprint lock" test hashes the files that define replay state (`market.mjs`, `signals.mjs`, `checkpoint.mjs`, `src/core/{tape,book,heatmap,instrument,session}.mjs`, and `replayLine` in `service.mjs`), and fails if any change without the version being bumped. Without it, a keyframe written by old engine code would quietly differ from replaying with new code — a risk today's short-lived checkpoints never hit.
- **Identity:** each keyframe stores the `ReadTrace` snapshot of the raw segments it was built from, and goes through the unchanged `verifyReadIdentity` before use. A refused keyframe is deleted.
- **Spacing:** every 15 minutes of replay time by default (configurable), under a disk budget. Full-session `Tape` copies are large; that's why the in-memory store already has a 512 MB cap.
- **Multi-instrument seek:** per-instrument keyframes taken at the same grid time `g` combine into one exact session position:
  - `consumed[i]` comes from each keyframe;
  - `lines` is the sum of those counts;
  - `lastUs` is the maximum;
  - `nextGridUs = g + gridUs`.

  This works because at grid time `g` every message at or before `g` has been applied and none after it (`replay.mjs` `fireGrids`) — the same property `openAt` already relies on.
- **Seek integration** in `runReplayControl` (`service.mjs:849`):
  1. Pick the nearest in-memory checkpoint or matching keyframe at or before the target.
  2. Verify its identity.
  3. Call `buildReplay(r, speed, from)`.
  4. Run `seekForward` for the rest.

  The control queue, superseded-seek tickets and shutdown boundaries stay exactly as they are.
- `verifyReadIdentity` re-hashes raw prefixes on each call — hundreds of MB of SHA-256 per seek for a 12-instrument day. Add a per-session cache of verified `(file, size, mtimeMs) → sha256`, dropped whenever a stat no longer matches. *(P0 later measured verify at 0.16 s for the Oct 12 hour.)*

### D. Worker threads: bulk work off the main loop; the live state machine stays put

- **Builder worker** (`worker_threads`, one thread): a background queue of closed segments, processed in two steps:
  1. raw → `.tdb`, with the self-check;
  2. headless keyframe build for day-anchored ranges — a `ReplaySession` plus `Market`s with no WebSocket, using the same modules.

  It pauses while any replay seek or reopen runs, and never touches raw files beyond reading them.
- **Read path:** `.tdb` decoded on the main thread at first. It's cheaper than `JSON.parse`, and transferring decoded JS arrays out of a worker costs about as much as parsing. Optionally, a reader worker can do file I/O and inflate, handing blocks back as transferred `ArrayBuffer`s (zero-copy), with records decoded on demand on main.
- **Explicitly out of scope:** moving open replay sessions into a worker. Alerts (`alerts.evaluate(this.markets)`), the 1 Hz `summary()`, snapshots, bar capping, durable checkpoints and the reviewed shutdown sequencing all read replay `Market` objects directly. That's its own spec, and it's the step that removes seek work from the live loop entirely.

## Phases and gates (as delivered)

| Phase | Scope | Exit gate |
|---|---|---|
| **P0 Measure** | Timing probes only, no behaviour change: gunzip, `JSON.parse`, `Market.apply` by message type, `sampleHeat`, signals, checkpoint copy, resnapshot `JSON.stringify`, WebSocket send, client parse and draw, on the Oct 12 12-instrument forward seek. Also keyframe sizes at 5/15/30-minute spacing. | A table of where the 57 s goes. **If snapshot delivery or client drawing dominates, change priority to item 2d before P1.** *(Done; see the P0 report.)* |
| **P1 Format** | `server/desk/tdb.mjs` (pure encode/decode), an offline converter script, tests. No product wiring. | Deep-equal per line across **every** segment in `runtime/live-store`, read-only. Rate of `J` fallback per type. Decode speed vs gunzip+parse. A corrupted block's CRC is detected. |
| **P2 Reader + builder** | Builder worker; `readRangeBatches` prefers a valid `.tdb` and falls back otherwise; trace reports raw identity; prune covers the derived root; setting `replay.reader: 'raw' \| 'binary'`, **default `raw`** until accepted. | `stateDigest` of every market identical (raw vs binary) at every 5-minute grid of the Oct 12 recording. All existing replay tests pass with each reader. Live recorder throughput unchanged with the builder running. |
| **P3 Keyframes** | `server/desk/keyframes.mjs`, the version lock test, the identity cache, seek and reopen integration, a disk budget. | For day-anchored replays, state after resuming from a keyframe is digest-equal to a replay from the start, in both directions and across reopen. A refused keyframe falls back to a rebuild with the reason shown. **Target: the Oct 12 fresh-open forward seek to 16:58 in ≤ 10 s server-side (now 57.3 s including delivery), with no main-thread task over 100 ms.** |
| **P4 (optional)** | Per-day trade column files (time, price, size, side, flags) for chart history and backtests (item 3a); replay sessions in a worker (separate spec). | Separate approval. |

## Decisions (as posed; answers in "Later updates")

- **D1 — Which replays get keyframes.**
  - (a) Only exact matches, in practice day-chip replays. No semantic change.
  - (b) Change replay so any range starts from day-anchored state fast-forwarded to `fromUs`. Every range benefits, and replays open with full books and tape the way DeepCharts' session replay does — but it's a **product behaviour change**: today a 10:00 start shows an empty book until an image arrives.
  - Recommended: (a) now, (b) as a separate decision later. **Kevin chose (a).**
- **D2 — Seeding each instrument.**
  - (a) Keep the seed as the earliest first line across all instruments; keyframes are per instrument set and sharing is limited.
  - (b) Seed each instrument with its own first line, so keyframes work across instrument sets. This changes state only before each instrument's first print, and a test would prove it.
  - Recommended: (b), proven with a digest test. **Kevin chose (b), gated on the digest test.**
- **D3 — Disk budget.** Default 15% of `recorder.maxGB` for derived files and keyframes together, oldest-first eviction; derived data must never displace raw recordings. **Kevin approved as stated.**
- **D4 — Compression.** Decide after P1 measurements. **Kevin deferred until after P1.**

## Files touched (planned)

- **New:** `server/desk/tdb.mjs`, `server/desk/derived.mjs` (queue and validity), `server/desk/derive-worker.mjs`, `server/desk/keyframes.mjs`, `scripts/desk/convert-recording.mjs`.
- **Changed:** `server/desk/recorder.mjs` (reader selection, prune), `server/desk/service.mjs` (seek and reopen lookup, worker lifecycle in start/stop).
- **Unchanged:** raw recordings, `server/desk/replay.mjs`, `server/desk/market.mjs`.
- **Tests:** about 5 new files, plus the existing replay suite run with both readers.

Standing rules apply throughout: no desk start/stop, no commits, real recordings read-only.
