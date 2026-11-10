# Replay durability — step 7c (`feat/replay-durability-step7c`, wave 3)

Scope: F15.06 (recording crash-tail recovery, bounded memory and keyframe density), the code parts of F15.01 / F15.02 (seek/resource budgets enforced and reported; replay lifecycle across open/close), and the "Preserved history and provenance" / "Durable history and shared events" rows. Offline only: no desk, provider, credential or process action; no new data. Base: `main` 688f15d. PROJECT.md not edited (row states are Claude's at merge).

## Visible outcome

- A recording segment cut off by a crash or power loss is now read **up to its last complete record**; the torn record after it is dropped and counted. A crash-cut gzip member followed by the next run's member (recordings made before the segment format) is read on into the later member — before, one gunzip stream lost the appended run (all 400 of 400 records in the test, the "0 of 600" Oct 12 hazard) or decoded copies of earlier trades into the replay. Zero bytes left by a power loss end the data before them, and a member after them is still read.
- Damage inside a file: the damaged 5-second flush interval is dropped whole and counted (never duplicated records), and reading resumes at the next confirmed restart point; a checksum mismatch is reported as "values may be wrong".
- Everything is reported, never silent: the segment's index, replay coverage and the Replay panel ("Damaged recording in the hour starting 13:00:00: 1012 records read; 1 cut-off part read past; 400 records recovered after the damage."), the "possibly missing" interval around each cut, and — for segments a crash left without an index, found when the desk starts (last 7 days) — `server.log` (`[desk] recording recovered: 2026-10-06 sim CME:ESZ6 13.ndjson.gz: 95 records read; cut off at its end`) and status `recorder.recovered`.
- Every replay open, reopen and seek is timed against the [DEFINITIONS budgets](../DEFINITIONS.md#budgets); the Replay panel shows "Last seek 1.3 s (from a keyframe; budget 2.0 s)", misses are marked and logged (`replay-3 seek over budget: keyframe 3.10 s > 2 s`). Status carries hub heap/RSS against 2 GB / 3 GB. Above 80 % of the heap budget the in-memory replay checkpoints of a replay are thinned (spacing doubles) — same replay results.
- Originals are never written: recovery only reads; an index sidecar is never written for a file not named like a segment (before, `hourIndex` on any other name would have written its JSON over the file itself).

## Rules

Written in [LIVE_PROTOCOL — Recording recovery](../LIVE_PROTOCOL.md#recording-recovery) (the code: `server/desk/recovery.mjs`). In short: a *record* is a line `[receiveUs, "TYPE", …]`; an *intact* segment (one gunzip stream decodes every byte, checksum included) is read exactly as before; any other segment is read piece by piece between the recorder's 5 s full-flush points, each piece decoded on its own (rules 1–6 there). Record counts are deterministic; resumes skip by them.

## Changes

| File | Change |
|---|---|
| `server/desk/recovery.mjs` (new, fingerprinted) | Record rule; intact fast path; piecewise recovery (flush points, member starts confirmed by decoding, zero-run cut, sound-piece rule, resume after damage, member CRC check); report figures. Memory: one piece (≤ 16 MiB compressed, normally one 5 s interval) at a time. |
| `server/desk/recorder.mjs` | Reader and index scan use recovery.mjs (`readSegmentBatches` picks intact/recovered from the segment's index); index of a damaged segment needs `recovery: 1` (older ones rebuilt); coverage `recovery` list and inner-cut "possibly missing" intervals; `Recorder.recoverTails()` + `recovered`; `recoveryText`; sidecar path guard. |
| `server/desk/seek-index.mjs` | Indexed reads drop non-record lines the same way (no change for recorder output). |
| `server/desk/keyframes.mjs` | `REPLAY_ENGINE_VERSION` 8, `recovery.mjs` added to the fingerprinted sources. |
| `server/desk/replay-budgets.mjs` (new) | Budget table from DEFINITIONS, `judge`, `seekKind`, memory report. |
| `server/desk/service.mjs` (replay parts only) | Startup recovery scan; open/seek timing and misses; heap-pressure checkpoint cap (`checkpointCapNow`, `memoryNow`); durable checkpoints and saved replays carry `reader: 1`; a durable checkpoint without it whose range read a damaged segment is refused (rebuilt by replay); reopen of such a saved position says so (`readerNote`); status: `memory`, `replays[].budgets`, `keyframes`, `checkpoints.memoryThinned`, `recorder.recovered`. History/back-fill path untouched. |
| `src/desk/panels/replay-panel.ts` | Recovery note per damaged segment; budget line. |
| `docs/LIVE_PROTOCOL.md` | Recording-recovery rules. |
| `tests/desk-recording-recovery.test.mjs` (new, 14 tests) | Below. |
| `tests/desk-recording-segments.test.mjs` | One case extended: "bad CRC" now asserts every record is read and the mismatch reported (it pinned the old loss of the last records). |

**Engine v8, why:** `recovery.mjs` now decides which recorded lines a replay gets from a segment that is not intact, and how they are counted — damaged recordings give different (more, never duplicated) messages, so state built by v7 must not be resumed. Intact segments decode exactly as before (`replay.mjs` itself is unchanged). Fingerprint `a80d816e652203ca526ddaace3e436e61bd9c5583745291da8f5b6d8ac2fc68c`. All v7 keyframes are refused once (first seeks/reopen after install are cold).

## Checks actually run (cloud container, Node 22.22.0)

- New tests (14), expected values from zlib directly and from the lines the test records: crash tails cut mid-record, mid-block, at a flush, trailer missing, empty file, header only; crash-cut member + appended member at 4 cut points (exact prefix + all 400 appended, no duplicates, in order, possibly-missing interval); a single stream shown not to get those records; power-loss zero fill (3 cases); damage inside a file (no duplicates, every kept record exactly as recorded, only the damaged intervals lost); determinism ×3, index = scan = reader, every skip gives exactly the rest, an index from before recovery rebuilt; replay resume at a checkpoint position through a recovered segment gives the same next messages; kept checkpoints and keyframes over it reach the cold state; durable checkpoint without reader version refused; startup recovery found once, logged, not again; multiwriter (two recorders, one hour → two intact parts); budgets; heap-pressure thinning reaches the same state; lifecycle (7 open/seek/close cycles + a close part-way through reading: no replays, markets, saved entries or open file descriptors left).
- With `recorder.mjs` and `service.mjs` reverted to main (recovery.mjs present), 11 of the 14 fail; the engine-constant, lifecycle and panel-text tests pass either way (lifecycle is a guard: main already released everything).
- Existing replay/recording suites, `tests/desk-replay-causal.test.mjs` (no future data) and the engine lock pass.
- `npm run typecheck` pass; `npm run build` pass; full `npm test` — see the result line at the end of this section.
- Bench (synthetic, recorder-style flushes; `--expose-gc`): 1.03 M-record hour (14.6 MB): intact index 1.36 s / read 1.35 s; cut-off copy 3.69 s / 2.77 s; cut + appended copy (1.65 M records) 9.18 s / 8.79 s. Heap growth while reading 26–30 MB whatever the size; longest event-loop delay 26 ms (budget: no stall > 1 s).

Full `npm test` after `npm run build`: 840 tests, 828 pass, 12 fail — exactly the known guarded-environment set (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); engine lock and `desk-replay-causal` pass. (A run before `npm run build` also fails the 3 `workspace-launch` tests, which need `dist/`; the same happens on main.)

## Limits

- Offline only. Not run on Kevin's recordings: the damaged 2026-10-12 UTC17 tails and the scratch crash-append copy are on the desk PC. No desk or browser acceptance is claimed.
- A damaged segment gets no seek index: a resume into it reads it from its start (cost ≤ one segment; ~3–9 s for a full hour above).
- An index written by older code that called a segment intact is kept (it is not rescanned); the one case this misses is zero bytes after a complete final member (power loss after a member ended), whose later bytes were not read before either.
- Bit damage that still decodes cannot be placed: the member is reported as "values may be wrong"; the records are kept.
- A saved replay position without a checkpoint, saved before v8 over a damaged segment, is restored by message count and flagged (`readerNote`); it may land a few messages off.
- The segment being recorded right now has no gzip trailer yet, so a replay of the current hour reads it piece by piece (about 3× the CPU per record of an intact read; same records).
- Budgets are measured in the hub to state (no browser delivery); heap is `heapUsed`, not post-GC. The startup scan covers the last 7 days.
- F15.02 lifecycle is server-side (replays, markets, readers, files); the panel/chart rendering code was reviewed (dispose paths) but not changed or browser-checked.
- History rows: preserved originals and multiwriter segments are covered; as-of corrections, deduplication and history merge belong to other lanes and were not touched.

## Desk checklist (≤ 10, on the 2026-10-12 replay)

1. After install, `server.log` at start: list every "recording recovered:" line (or none); status `recorder.recovered` matches.
2. Reopen the saved 12-instrument replay: cold once (v8); Replay panel shows "Opened in … (reopened …)"; within 90 s.
3. Open 2026-10-12 17:00–18:00 UTC (the damaged UTC17 tails): each instrument's note names records read / cut off / torn record; counts ≥ the Oct 12 readable-prefix counts; originals' SHA-256 unchanged (`SHA256SUMS`).
4. Seek inside that hour and back: no error; "possibly missing" interval shown at the cut.
5. Second seek to a keyframe time: "from a keyframe", ≤ 2 s.
6. Backward seek inside a replayed range: "from a kept checkpoint", ≤ 15 s.
7. No `over budget` and no event-loop stall > 1 s lines during 2–6 (list any).
8. Close and reopen the Replay panel and the replay 3×: status replays/markets return to the same count; no duplicate session.
9. Pause, `TradeDesk.cmd stop`, start, Reopen: "checkpoint used", ≤ 10 s, same clock and tape.
10. Live recording keeps running after install: recorder failures 0, new segments readable.
