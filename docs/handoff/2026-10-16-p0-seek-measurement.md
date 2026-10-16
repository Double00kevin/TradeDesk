# P0 — Oct 12 replay seek measurement (items 3b + 1b)

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** measured; awaiting Kevin's decision on phase order

**Scope approved by Kevin:** P0 only — timing probes, no product code changes; recordings read-only, no desk start/stop, no commits. Decisions recorded with the approval: D1 = (a) keyframes only for exact-match replays; D2 = (b) per-instrument seed, gated on the digest test; D3 = 15% of `recorder.maxGB`, oldest-first, derived data never displaces raw; D4 = deferred until after P1. Added measurement: resume from an existing durable checkpoint vs. cold start on the Oct 12 forward seek.

## Method

- **Workload:** the Oct 12 seek = saved replay `replay-4` (`runtime/desk/replays.json`): 12 CME instruments (ESZ6, NQZ6, 6EZ6, 6BZ6, RTYZ6, MESZ6, MNQZ6, M2KZ6, 6AZ6, 6CZ6, 6JZ6, 6SZ6), range 16:00:00–16:59:59.999999 UTC, target 16:58:00.604, 15,337,522 messages (the figures STATUS records for the 57.339 s seek).
- **Harness:** headless, driving the product's own `DeskService` methods (`buildReplay`, `runReplayControl`, `readDurableCheckpoint`, `writeDurableCheckpoint`, `captureCheckpoint`) on a prototype-only service object, with the desk's 50 ms flush and 1 s status timers running. No product file was edited.
- **Data:** a scratch copy of the 12 instrument folders from `runtime/live-store/2026-10-12/rithmic/` (228 files, SHA-256 identical to the source) plus a byte-identical copy of `runtime/desk/replay-checkpoints/replay-4.ckpt`. The copy was necessary because replay open writes `.idx.json` sidecars when they are missing (`hourIndex`, write on by default); the real `runtime/live-store` was only read. `git status` was clean after the work.
- **Machine:** Intel Core i9-14900K (32 logical CPUs), 31.7 GB RAM, Node 22.23.2; desk stopped (port 8740 not listening).
- **Correctness check on every run:** applied line count and clock equal the saved position exactly (15,337,522 lines, clock 16:58:00.604).
- **Evidence location:** session scratchpad `p0/` (harness `common.mjs`, `cold.mjs`, `decode.mjs`, `resume.mjs`, `resume-legacy.mjs`; per-run JSON and logs in `p0/out/`). Not yet copied into the repo or `runtime/`.

## Results

| # | Measurement | Result | Share / note |
|---|---|---|---|
| **Cold seek** | | | |
| 1 | Cold open + forward seek to target, server-side, 7 runs | **median 58.0 s** (56.8–59.6) | Desk measured 57.339 s *including delivery*; the server-side seek alone accounts for essentially all of it |
| 2 | Replay open (index sidecars present) | 0.12–0.15 s | |
| 3 | Replay open, first time | **16.4 s** | hour-17 `.idx.json` sidecars are absent in the real store; open scans those files and *writes* sidecars into the recording folder |
| 4 | Peak memory, cold seek | 2.0 GB RSS / ~780 MB heap | |
| **Cold-seek breakdown** (instrumented run 61.9 s; probes add ~4–8%) | | | |
| 5 | `Market.sampleHeat` (130,272 calls, 166 µs each) | **21.7 s** | **35%** — heat sampling every 250 ms of replay time per market |
| 6 | `Market.mergeHistory` (24 calls, 535 ms each) | **12.8 s** | **21%** — history back-fill merge (`planHistory` + `insertMany`) |
| 7 | Reader: gunzip + split + `JSON.parse` (`refill`) | **11.9 s** | **19%** |
| 8 | `apply:TV` (91,191 calls, 50 µs each) | 4.6 s | 7% — exchange volume → `sessionValue`/`publishStats` |
| 9 | `apply:D` (MBO, 3.72 M) incl. 1.3 s `signals.orderEvent` | 3.8 s | 6% |
| 10 | `apply:T` (1.0 s) + `Q` (0.8 s) + `BB` (0.2 s), incl. 0.4 s signals | 2.0 s | 3% |
| 11 | In-memory 5-min checkpoint copies | 0.9 s | 2% |
| 12 | Desk timers: flush (0.24 s) + status (0.004 s) | 0.2 s | <1% |
| 13 | Remainder: merge loop, dispatch, probe overhead | ~3.9 s | 6% |
| **Reader alone** (no Market work; same 12 hour-16 segments) | | | |
| 14 | gunzip only (1,535 MB uncompressed from 221 MB) | 3.3 s | |
| 15 | `JSON.parse` only | 8.4 s | |
| 16 | Product reader `readRangeBatches` to target | 10.9 s | **Ceiling for what a binary format can remove: ~8–10 s (14–17%)** |
| **Resume vs cold** (requested measurement) | | | |
| 17 | Existing durable `replay-4.ckpt` (Oct 12) via the product path | **refused** — "older format: rebuilt by replay" | It has no recording fingerprints; a real Reopen falls back to the 58 s replay |
| 18 | Same file with the refusal bypassed (mechanics only) | 11.0 s | Resulting state ≠ cold; not investigated, since the product refuses this file anyway |
| 19 | Current-format checkpoint **at the target** (written as the desk does on pause), 2 runs | **9.6 s** (9.57 / 9.68) | **−83% vs cold.** 0.93 s load + verify (verify alone 0.16 s), **8.7 s reader skip**, 0 messages left |
| 20 | Keyframe at 16:50 (2.62 M messages left) | 17.6 s | 0.9 load · **8.9 skip** · 7.8 remainder |
| 21 | Keyframe at 16:40 (4.52 M left) | 23.1 s | 0.8 · 7.6 · 14.6 |
| 22 | Keyframe at 16:30 (8.62 M left) | 33.6 s | 0.6 · 3.9 · 29.1 |
| 23 | Keyframe at 16:20 (11.42 M left) | 39.4 s | 0.4 · 2.4 · 36.6 |
| 24 | Skip cost with the raw reader | ~0.57 µs per already-applied line; restore itself ~0.2–0.3 s | Within one hourly segment the index cannot skip, so every applied line is still gunzipped and parsed |
| **Keyframe size** (12 instruments, durable format: v8 serialize + gzip level 1) | | | |
| 25 | 16:20 / 16:30 / 16:40 / 16:50 / 16:58 | 12.8 / 17.3 / 20.8 / 22.5 / 24.4 MB on disk (71–85 MB in memory) | Write 0.5–1.2 s each; size grows with the session tape |
| 26 | Keyframes at 10-min spacing vs. this hour's raw recording | ~110 MB vs 221 MB compressed | The 512 MB in-memory cap already pushed spacing to 10 min within this one hour. A full day anchored at 00:00Z will be larger — not yet measured |
| **Delivery after the seek** | | | |
| 27 | Resnapshot JSON for 12 markets: size / stringify / parse (Node V8 as a stand-in for the browser) | 61.7 MB / 0.35 s / 0.31 s | MNQ alone 22.2 MB. Delivery is ~1% of the problem; browser drawing not measured |
| **Determinism** (found while checking resumed state) | | | |
| 28 | Two cold runs with desk timers on | Tape, books, MBO orders, heat, stats, history: **identical**. **Published NQ sweep signals differ** between runs | `server/desk/signals.mjs:90` stamps groups with `performance.now()`; `idle()` (`signals.mjs:145`), driven by the 50 ms wall-clock flush, closes a group after 25 ms of *wall* time. Replay signal output therefore depends on scheduling |
| 29 | Two cold runs with timers off | Published signals identical; only the internal wall-clock stamp differs | Confirms the cause of row 28. Existing product defect, not caused by checkpoints |

Resume state comparisons: keyframes at 16:20, 16:40 and 16:50 were digest-equal to the cold run. The at-target checkpoint was compared component by component: only signal state differed, which row 28 explains. The 16:30 keyframe's digest mismatch was not broken down by component.

## Interpretation

- The earlier 20–35% estimate for the binary format was too high. The whole reader is 19% and parsing alone is 14%. The dominant costs are engine work: heat sampling (35%) and history merges (21%), neither of which was in the original gap analysis.
- With the current raw reader, keyframes alone are **capped at about 9 s**: a resume still decodes every already-applied line inside the hour segment (rows 19–24). Loading a keyframe is cheap (<1 s); reaching its position in the reader is the expensive part.
- Row 28 matters for P3's gates: digest-equality checks between a resumed and a cold replay will fail at random while signal grouping depends on wall time. The existing causality tests most likely run without the flush timer, which would explain why they never caught it.

## Answer: should P3 (keyframes) land before P1/P2?

**Yes, but not alone.** Keyframes are the larger lever: −83% at the target (row 19) against at most −17% from the binary format (row 16). But **P3 needs exactly one thing from P1/P2: positional skip without decoding.** Without it, resume stays at roughly 9–18 s and 90% of the at-target time is skip. It does not need P1's record encoding, P2's background builder, or the reader setting.

**Proposed re-order:**

1. **P3a — seek index + keyframes.**
   - **(i) Raw-only option (spike first).** The recorder already flushes gzip every 5 s (`server/desk/recorder.mjs:138`), and Node's default flush kind is a full flush, so restart points should already exist. A sidecar index of (byte offset, lines before) would allow skipping inside a raw segment with no new file format. Existing recordings need a one-time scan to locate those points. `ReadTrace` still hashes the skipped prefix, but hashing costs ~0.16 s (row 19), not 8.7 s. Needs a short spike to confirm the restart points can be located reliably.
   - **(ii) Fallback.** If (i) fails, use P1's block index (headers and block offsets only) as the skip mechanism.
   - **Targets:** resume at the target ≤ 1.5 s; nearest-keyframe seek ≈ 1.5 s plus the remaining messages.
2. **Fix signal determinism (row 28) before P3's gates.** In replay, close groups on data time, not wall time. This changes sweep-signal semantics — **Kevin's decision**.
3. **P1/P2 (binary format) move last and become optional**, taken only if the remaining reader cost still matters after P3a.

**New item outside 3b + 1b, for Kevin's approval:** `sampleHeat`, `mergeHistory` and `TV` are **63% of the cold seek** (rows 5, 6, 8). Fixing them shortens every post-keyframe tail and every cold open, and also lowers live main-thread load (heat sampling runs live at 4 Hz per market). These are engine changes, so they would go through the same state-digest equality gate.

## Not covered by these numbers

- Browser drawing after a seek.
- Keyframe size for a full day anchored at 00:00Z.
- First reads from disk: after the first run, files were served from the OS cache.

## Pending decisions

- Approve the re-order (P3a seek index + keyframes first; P1/P2 deferred and optional).
- Signal determinism in replay: close sweep groups on data time instead of wall time.
- Engine hot spots (`sampleHeat`, `mergeHistory`, `TV`) as a separate approved item.
- Whether to copy the P0 harness, per-run JSON and logs from the session scratchpad into `runtime/claude-evidence/` for GPT review.
