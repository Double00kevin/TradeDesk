# Replay seek budgets — `perf/replay-seek-budgets` (wave 5)

October 22, 2026 · Claude Code cloud session · base `main` fe33b7f (engine v11) · **offline / container only (2 vCPU, 8 GB): nothing here is acceptance.** Lane: `server/desk/{replay,keyframes,checkpoint,recovery,recorder}.mjs`, the replay parts of `service.mjs` and `market.mjs`, two new replay modules, `scripts/bench/**`, one new test file. PROJECT.md not edited.

## Outcome

On a synthetic day at the size of Kevin's 2026-10-12 recording (12 instruments, 31.1 M lines to 11:58 CT) every seek is now several times faster, the hub's event loop no longer stalls over a second, and every replay state is bit-for-bit what it was:

| Budget row (DEFINITIONS) | Budget | main fe33b7f | this branch | Served as |
|---|---|---|---|---|
| Cold first seek, to state | ≤ 60 s | 391.8 s | **85.4 s** (FAIL here) | forward (12 instruments in 2 workers) |
| Cold first seek, delivered (server side, 12/6/3 clients) | ≤ 90 s | 397.7 s | 89.3 s | |
| Seek in a range already replayed (30 min back), delivered | ≤ 15 s | 32.6 s | **9.5 s** | checkpoint (main) · this replay's own keyframe (branch) |
| Forward seek delivered to 12/6/3 (warmed) | ≤ 20 s | 35.6 s (served "forward") | **8.5 s** | checkpoint (own keyframe 3 min before) |
| Keyframe seek (second replay, same range) | ≤ 2 s | 53.5 s (from 16:00, then 58 min line by line) | **2.72 s** (FAIL here: 0.12 s find, 2.59 s load + reader open) | keyframe (exact position) |
| Exact reopen with its checkpoint | ≤ 10 s | 18.2 s | **5.4 s** | reopen-checkpoint |
| Cold reopen (checkpoint and keyframes set aside), to state | ≤ 60 s | 406.4 s | **92.2 s** (FAIL here; 97.9 s delivered) | reopen-replay (workers) |
| Hub event loop: no stall > 1 s | none | 61 stalls > 1 s, longest 6.0 s | **0 stalls > 1 s**, longest 0.92 s | |
| Post-GC heap ≤ 2 GB (after full GCs) / RSS ≤ 3 GB | | 3.15 GB (2.50) / 4.50 GB | **1.96 GB (1.82) / 3.70 GB** — both peaks in the cold-reopen phase with two full replays open in a process that ran the whole sequence; cold seek alone 0.74 GB / 1.77 GB | |

Same machine, same data, same bench (`scripts/bench/seek-budgets.mjs`, which mirrors `scripts/acceptance/budgets.mjs --phase seeks` / `set-aside` / `reopen` headlessly; one process, so RSS accumulates across phases — see Limits). The container has 2 vCPUs; the desk (i9-14900K, 32 threads) runs one instrument per worker (six workers), so a cold seek there is bounded by the busiest instrument: **MNQZ6 alone takes 42.2 s through the whole pipeline in this container** (`--keys CME:MNQZ6`: worker replay with its keyframes 40.8 s, reader open 0.6 s, decode 0.25 s). Claude re-measures on the desk (commands at the end).

## Why the desk missed (profile findings)

Measured with `node --cpu-prof` on the synthetic day (`scripts/bench/busy-day.mjs`), main fe33b7f:

1. **"keyframe" seeks of 100+ s were keyframes far back plus line-by-line replay after them.** Keyframes were only ever written from the in-memory 5-minute checkpoints, and those are thinned by the 512 MB cap before the write-behind runs: one 12-instrument full-day checkpoint is ≈ 130 MB, so by 11:58 CT only 3 were left (every 320 min, 403 MB). Replay B found its newest common keyframe at 16:00Z and replayed 58 minutes (≈ 5 M lines) on the event loop; resuming into the middle of the 16:00 segments also JSON-parsed every skipped line (no seek index for them).
2. **The cold forward seek's time** (main, 12 instruments, 31.1 M lines; 422 s under the profiler before the generator's order book was made realistic, 261 s after):
   - `Tape.setMeta`'s trim was 24 % of the whole seek: `meta.delete(meta.keys().next().value)` with a fresh iterator rescans the deleted entries at the front of a 50,000-entry Map on every print (68 s vs 0.4 s for 2 M prints in isolation).
   - Heat sampling was 35 %: 12 markets × 4 samples/s × 15 h = 2.6 M samples, each building two Maps of every level in the window and comparing Map lookups against the previous column's Maps (21–36 µs per sample).
   - GC 16–24 % (a 1.5–3 GB heap with the in-memory checkpoints), JSON.parse 8 % (0.6 µs/line, V8's floor — a batch parse was slower), checkpoint copies of 12 markets every 5 minutes.
   - Per line, one instrument alone: ≈ 3 µs (parse 0.66, book/MBO 0.4, signals 0.25, GC, loop); heat ≈ 10 µs per sample after the fix below.
3. **Stalls of 2–6 s:** twelve full-day market copies in one synchronous piece at every 5-minute checkpoint during a seek; the durable checkpoint written as one portable copy + serialize; a reopen deserializing all 12 states in one call; full GCs on a 2.5–3 GB heap.
4. **Memory:** in-memory checkpoints (up to 512 MB) on top of the 12 full-day states (≈ 0.5 GB live), plus copies made for keyframes and checkpoints.

## Changes

**Replay results are unchanged** (proofs under Checks). Engine **v12** (`REPLAY_ENGINE_VERSION` 11 → 12, fingerprint `b70ef110…f4a`): the code paths and the saved state shapes changed, so v11 keyframes are not reused; replay states are digest-identical.

| Where | What |
|---|---|
| `market.mjs` | `setPrintMeta`: the newest-50,000 print-field trim through one kept Map iterator (same entries dropped in the same order; the iterator is not state). Heat sampling: the window gathered once into dense arrays (`heatDense`), each series' column taken against its previous column there (`heatColumn`; same columns, values and level order; the previous column is kept as `Market.heatPrev`, the series' maps emptied; a state saved by the earlier sampler is converted on first use). Packed portable forms for heat columns (chunked, cached in workers), print fields, resting orders and signal-order state; `Market.encode()/encodeSteps()` (state in parts: tape, heat series, signals, order book, the rest) and `Market.adopt()` (a decoded state used without a copy). |
| `checkpoint.mjs` | Field packers in `toPortable`/`fromPortable` (`pack: false` gives the old form); `encodeSteps`/`decodeSteps` (parts, one synchronous step each; a state whose parts share an object falls back to one part); in-place decode of freshly deserialized states; `compressBody`/`decompressBody` (zstd level 1 where Node has it, else gzip; 4 MiB zlib chunks). |
| `replay-worker.mjs` (new, fingerprinted) | One instrument replayed to a target exactly as the merged session does for it (grid times after the lines at or before them, checkpoints at the same grid times, history merges awaited, a step back in receive time handled the same way); keyframes written on the way (every hour, every 5 min in the hour before the target); `parallelReplay` runs the instruments longest first on ≤ 6 workers, a fresh worker per instrument (its heap goes when it is done); cancellable. |
| `replay-apply.mjs` (new, fingerprinted) | `applyReplayLine` (was `DeskService.replayLine`'s body), shared by the desk and the workers. |
| `service.mjs` (replay parts) | Seeks with ≥ 750 k lines to apply run in workers from the best start (keyframe, kept checkpoint, range start or the current state), then a new session opens at the target and the decoded markets replace the old ones (one part per event-loop turn). A saved time position without a checkpoint (cold reopen) is rebuilt the same way and checked against its line count and next sample time (else message by message, as before). Keyframe lookup by header first; keyframe states read in parallel and decoded while the new session's readers open. Checkpoint copies one market per turn (`takeCheckpoint` returns a promise; the session waits). Durable checkpoint format 3: states encoded and compressed one by one, decoded one part per turn while the identity is verified; at shutdown the live markets are encoded (nothing changes them then) instead of copied in one piece; format 2 still read. The pause's checkpoint also writes the position as this range's keyframes (same bytes), and a close right after a pause still does. A keyframe this replay wrote itself counts as the "already replayed" row. `lastRebuild.ms` / `.parallel` (where the time went). |
| `replay.mjs` | Advances yield every 50 ms of work (was every 20,000 lines / 2,000 samples); wait for asynchronous checkpoint listeners before applying the next line; readers open in parallel. |
| `keyframes.mjs` | Format 2: v8 object with the state as compressed encoded bytes, gzip-framed without compression (level 0), plus a header file `<atUs>.kfh` (lookups and identity checks read only that); `readKeyframeRaw`, `keyframeExists`; v12 sources/methods. |
| `recorder.mjs` / `recovery.mjs` | A resume inside an intact segment without a seek index counts the skipped lines in the decompressed bytes instead of decoding and parsing them; intact segments read in 1 MiB slices with 256 KiB zlib chunks; read identities verified a few at a time with Web Crypto off the event loop; trace entries in a fixed order. |
| `scripts/bench/busy-day.mjs`, `seek-budgets.mjs` (new) | The synthetic day and the headless budget bench (below). |
| `tests/desk-replay-seek-budgets.test.mjs` (new, 11 tests) | Below. No existing test changed. |

## The synthetic day

`node scripts/bench/busy-day.mjs <runtime>` writes 2026-10-12 with the real Recorder (segments, `.p001` parts after restarts, sidecar indexes, a 5 s full flush): the 12 busiest instruments with line counts in proportion to the real day's gzip sizes (MNQZ6 386 MB … 6SZ6 7 MB), a CME intensity profile (overnight, Europe, data, RTH open), 29.2 M lines to 11:58 CT at scale 1 (31.1 M generated: the day's whole 16:00 hour is denser), and Rithmic line shapes: MBO `D` N/C/X with images `I` + `DE`, 10-level MBP `Q` with deletes as the price moves and `QE`, `BB`, `T` with aggressor/passive order ids and receive time, session values, `REF`, and at every (re)subscription `HTO`, the images, the session's trade history (`T` cb `H`, newest first, request id in field 13) interleaved with live lines over 20 s, then `HTE`. Three desk runs (02:05Z subscribe, restarts 08:10Z and 14:05Z in RTH); each run numbers its requests from the same base, so later windows reuse request ids. Tapes at the target: MNQZ6 1.35 M prints (real 1.34 M), ESZ6 0.47 M (0.47 M), NQZ6 0.34 M (0.32 M). Files are smaller than the real day's (655 MB vs 851 MB: shorter ids compress better); line counts are what matter. Generated in 88 s with 2 processes.

## Checks actually run (container)

- **Digest equality, full scale:** main fe33b7f (single thread, 381 s) and this branch (workers, keyframes off, 66 s) seek the synthetic day to 11:58 CT: all 12 `stateDigest()` and `metaDigest()` equal, replay position (`lines` 31,148,094, `lastUs`, `nextGridUs`) equal.
- **`scripts/bench/replay-digests.mjs`** (5 fixtures, 25 rows) on main and on the branch: 0 differences (full and comparable digests).
- **New tests** (`tests/desk-replay-seek-budgets.test.mjs`, 11): parallel vs merged replay digest/fields/signals/position after forward, backward, across an outage and restart, then a step (simulated recording); history back-fills merged in pieces with reused request ids and a receive-time step back, and the workers' keyframe times and their reuse; packed encoding equals the checkpoint copy (`canonical`) on full markets, shared-object fallback; heat sampler restored from the earlier sampler's state continues identically; print-field trim equals `tape.setMeta`'s (re-sets, replaced map); counted skip equals a full read (records and read identity); exact-position keyframes from a pause and from a close; durable format 3 written and used, format 2 still read; a superseded parallel seek; cold reopen in workers (time position) and message by message (inside a step); in-memory checkpoints with dense lines (this one fails with the "wait before the next line" fix reverted: `bookEvents 10163 ≠ 10092`).
- `tests/desk-replay-causal.test.mjs` passes; `desk-replay-engine-lock` passes with v12.
- `npm run typecheck` 0, `npm run build` 0, full `npm test` **1,068 tests, 1,056 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); the engine lock passes with v12 (11 of the tests are new here).

## Limits

- **Container, not the desk:** 2 vCPUs, so the 12-instrument worker seek is CPU-bound (≈ 2 × 45 s of work); the cold seek and cold reopen miss 60 s here. The keyframe seek misses 2 s here by 0.7 s (decode of 12 full-day states ≈ 1.1 s plus reading/decompressing ≈ 0.5 s and the reader open on the same 2 cores). The desk runs both with 32 threads and faster cores; **judge them by Claude's desk run**, not these figures.
- The bench is one process for the whole sequence (two desks, three replays): RSS keeps what the process grew to, so the reopen phases' RSS is higher than a restarted hub's. Heap figures are read in the `gc` observer (as `hub-metrics.mjs` does); "after full GCs" counts mark-compact only.
- "Delivered" is the server side only (snapshots built and sent to one 12-market and three 1-market clients by the hub's 50 ms flush); browser parse/draw time is measured by the harness on the desk.
- Keyframes cost disk and worker time: a 12-instrument set at 11:58 CT is 52 MB (zstd), at 06:00Z 10 MB; a cold seek writes 25 sets per range (hourly, every 5 min in the last hour; ≈ 0.6 GB, 1.8 GB for the bench's runtime in all) and spends ≈ 20 s of its CPU on them in this container (66 s without keyframes, 85 s with). The 15 % derived budget thins them as before (enforceDerivedBudget).
- A range whose session rules use live market hours (today's recording with Schwab connected) and positions resumed from pre-October checkpoints stay on the single-thread path.
- zstd needs Node ≥ 22.15 (the desk runs 22.23.2); on an older Node, gzip is used and a zstd keyframe or checkpoint is treated as unreadable (rebuilt).

## Desk commands for Claude (PowerShell, `C:\Users\doubl\Projects\TradeDesk`)

After merging and restarting the desk (`.\TradeDesk.cmd stop`, `.\TradeDesk.cmd`):

```powershell
node scripts\acceptance\budgets.mjs --phase seeks --channel chrome
.\TradeDesk.cmd stop
node scripts\acceptance\budgets.mjs --phase set-aside
.\TradeDesk.cmd
node scripts\acceptance\budgets.mjs --phase reopen --channel chrome
Select-String -Path runtime\desk\server.log -Pattern 'over budget|event loop stalled|parallel seek not used'
```

Each row's report says which way the desk served it (`served`); `status → replays[].lastRebuild.parallel` (workers, per-instrument ms) and `.ms` (find / load / build / forward) show where the time went. The headless bench can also run on the desk against a copy of a runtime: `node scripts\bench\busy-day.mjs C:\td-bench` once, then `node scripts\bench\seek-budgets.mjs C:\td-bench --json C:\td-bench\report.json` (desk stopped or not — it uses its own runtime folder).
