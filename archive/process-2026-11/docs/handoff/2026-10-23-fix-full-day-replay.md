# fix/full-day-replay — replay of a full, busy MBO day (2026-10-23)

Cloud session, October 23, 2026. Branch from `main` 787510b. **Replay engine v15 → v16** (the order book's saved state
changes shape; replay results are the same — see Proof). Measured on Kevin's desk PC with a **copy** of the 2026-10-23
recording (`runtime\acceptance\fullday-replay\rt`, headless bench, the live desk untouched) and in the container on staged
MNQZ6 hours. PROJECT row states unchanged.

## What failed (desk, 16:16–16:28 CT October 23, main 787510b)
Platform suite: one 12-instrument replay of the Replay panel's whole UTC day 2026-10-23 (00:00 → 23:59:59), Go to 11:58 CT.
The replay opened in 18 s, then the seek stalled the hub 1.05–3.7 s six times ("running: replay-34 seek") while the heap rose
to 1.75 → 2.4 GB, and the harness timed out after 600 s. On 48bef16 the same run ended in "JavaScript heap out of memory".

## Root causes
1. **The order book remembered every order id updated during a rebuild that never ended**
   (`src/core/book.mjs` main:119 `if (this.state === 'rebuilding') this.touched.add(id)`; started at `server/desk/market.mjs`
   main:203 when the first D of an empty book is not an image). The whole-UTC-day range starts at 00:00, mid-session, after the
   recording's image; the book stays "rebuilding" until the next image ends — on 2026-10-23 the 21:03 restart. `touched` (ids to
   skip in that image) grew with every update: MNQZ6 146 MB at 02:00, 531 MB at 12:00, 766 MB at 14:00 (container census of
   the real recording), then **`RangeError: Set maximum size exceeded`** (V8's 2^24 entries) shortly after 14:00 — the MNQ replay
   could not reach 11:58 CT at all. On the way: gigabytes of heap (in the hub or the worker), mark-compacts of 1–4 s over it,
   the decoded "mbo" part of a state as one synchronous step, and keyframes/checkpoints carrying the set (28 per instrument
   per cold seek).
2. **The seek ran on the desk's event loop, not in the replay workers** (`server/desk/service.mjs` main:1610
   `parallelSeekOn`: `replayCalendar(r).live != null` → single thread). With Schwab connected, Schwab's market hours are the
   calendar's live-hours provider; `calendarIdentity` hashed every group's answers for the range, so any replay of *today's*
   recording counted as "depends on live hours" — although the provider answers the US equities group only and a futures
   market never reads it. So the suite's replay of 2026-10-23 (run the same day) applied 347 M lines line by line on the hub,
   with root cause 1's set growing in the hub heap: the six stalls and the 2.4 GB heap.

3. **A closed replay's markets stayed in memory until its background seek-index builds ended** (`server/desk/service.mjs`
   main:1745 `scheduleSegmentIndex`: the queued build's closure held the replay object, and with it its twelve markets). A
   full MBO hour's index takes tens of seconds, so a second replay opened meanwhile doubled the heap (bench: 595 MB still held
   after the close; the second replay's keyframe seek peaked at 1.41 GB post-mark-compact).
4. Smaller, same family: a parallel seek decoded all twelve new markets before it dropped any old one (main:1680–1684), and a
   worker's start state was copied to the worker while the desk kept its own copy (`replay-worker.mjs` main:150).

Not a cause: the open (18 s on the desk, 0.13 s headless here — the desk's open waits behind live work), the snapshot sizes
(MNQ full day 74 MB JSON, built and sent in pieces), the coarse session heat (MNQ 30,540 columns ≈ 70 MB: explicitly kept
state, bounded by the session).

## Fix
- `src/core/book.mjs` — `OrderBook`: `touched` replaced by a bounded form with the same decisions (`wasTouched`, `touch`):
  a resting order counts as updated unless its entry came from an image entry (`imageIds`, ⊆ the book); an order no longer
  resting counts when it was deleted within **60 s** of the book's clock (latest source time seen) and among the last
  **262,144** deletions (`deletedAt` + a deletion queue). Memory: the book plus ~60 s of deletions (MNQ ≈ 30–50 k ids), whatever
  the day's length. `upgrade()` converts a state saved with `touched` (durable checkpoints of v15; `Market.upgradeState`).
  The only possible difference from main: an image entry for an order deleted more than 60 s before it is applied (main skipped
  it). It never occurs in any recording on the desk (scan below), so every recorded day replays identically.
- `server/desk/exchange-calendar.mjs` `calendarGroupsFor(keys)` + `calendarIdentity(from, to, groups)`; `server/desk/service.mjs`
  `replayCalendar` and the durable-checkpoint check use the replay's own instruments' groups. A futures replay of today runs
  in workers with Schwab connected; a stock replay (US equities) still stays on the desk thread as before.
- `server/desk/service.mjs` `scheduleSegmentIndex` keeps only the range (`{ opts }`) for a queued build; `parallelSeek` replaces
  each old market as soon as its new one is decoded (`wireReplayMarket`, shared with `installReplay`), window flushes skip a
  replay's markets while they are being replaced (`Market.swapping`, cleared by `installReplay`), and once replacing has begun
  the seek completes (a decode failure then fails the seek instead of falling back to a half-replaced replay);
  `replay-worker.mjs` `parallelReplay` moves a start state to its worker (transfer list) instead of copying it.
- `server/desk/service.mjs` `checkpointCapNow` + `replay-budgets.mjs` `CHECKPOINT_ROOM` 0.5 (TradeDesk's own rule): kept in-memory
  replay checkpoints use at most the heap below half the 2 GB budget that everything else leaves. One kept checkpoint of the
  twelve full-day markets is ~0.5 GB beside their own ~0.6 GB; on the isolated hub the platform suite reached a **1.92 GB**
  post-GC peak with one kept (now 1.31 GB at rest). Seeks then resume from keyframes on disk (the workers write them).
  Same replay results (checkpoints are a cache; test). Not re-measured through the whole suite on the desk after this change.
- `REPLAY_ENGINE_VERSION` 16 (fingerprint in keyframes.mjs): the order book's saved shape changed (v15 keyframes are not reused).
- Acceptance harness (`scripts/acceptance/checks/platform.mjs` `Expected`, exported for its test): BB lines' receive times kept
  in Float64Array chunks instead of a 2-element array each (exactly the same expected tapes while receive times never step
  back; otherwise read again the old way), and the order-id / session-volume fields of kept prints dropped (tapeFrom does
  not read them). A full MBO day's PL-REPLAY-SYNC ran the harness out of its 4 GB heap.
- `scripts/bench/full-day-seek.mjs` (new): the bench above (`--root` measures another checkout the same way).
- `docs/LIVE_PROTOCOL.md` (Bridge supervision… list): the rule, the scan, the calendar change.

## Proof that results are the same
- **All recordings on the desk** (`runtime\acceptance\fullday-replay\image-scan.mjs`, read-only, two passes per stream, every
  source/instrument/day in `live-store` for rithmic and sim): 652 streams, **1.11 billion lines, 515 images, 2.14 M image
  entries, 0 entries naming an order deleted more than 60 s before** (the longest gap seen: 1.627 s, 6AZ6). A replay range can
  only see a difference in that case, so every recorded day gives the same state.
- `tests/desk-full-day-replay.test.mjs` (10, new; 6 of them on the order book / calendar as below, plus the market swap, the
  release while an index build runs, the checkpoint room and the harness reader) against main's order book (`tests/helpers/reference-787510b/book.mjs`, a copy):
  same orders, level totals, counters and lifecycle events on randomized MBO streams with images racing updates and deletes,
  a second image while still rebuilding, restarts; a 6-hour rebuilding book (8.6 M updates) — same state, main keeps 3.4 M ids,
  the bounded form ≤ 11.5 k deletions, checkpoint copy > 50× smaller; the stated difference (deleted > 60 s, then imaged) and
  only it; a v15 state upgraded and continued; a Market fed an MBO range without an image: `stateDigest` equal, checkpoint
  > 5× smaller; with Schwab-like hours installed, a futures replay of "today" runs in workers (main: desk thread) and reaches
  the desk-thread state digest for digest.
- `scripts/bench/replay-digests.mjs` on main 787510b and on the branch: 100 digests, 0 differences.
- `tests/desk-replay-engine-lock.test.mjs`, `desk-replay-causal`, the replay / seek / keyframe / checkpoint suites pass (full run below).

## Measurements

Desk PC "TheBrainsV9" (i9, Node 22.23.2), headless bench `scripts/bench/full-day-seek.mjs` on the **copy** of 2026-10-23
(12 instruments, Replay panel's whole-UTC-day range, target 11:58 CT, `--schwab-hours` = Schwab connected as on the desk,
`--max-old-space-size=2560` as the hub; one main-window and three child-window clients served by the hub's 50 ms flush):

| | main 787510b | branch (6 runs; last) |
|---|---|---|
| Open | 0.13 s | 0.12 s |
| Cold seek to 11:58 CT, to state / delivered (≤ 60 / 90 s) | **never**: on the desk thread (Schwab hours), stalls 2.15 / 2.58 / 1.0 s at heap 1.6–2.0 GB, then *JavaScript heap out of memory* at 453 s (2,405 MB live) | **174–200 s** (186.4 / 188.5 s) in 6 workers — MNQZ6 alone 171–188 s for 151.7 M lines (FAIL: see Limits) |
| Seek 5 min back (≤ 15 s delivered) | — | 5.1–5.4 s / 7.0–7.5 s (from the workers' own keyframes) |
| Forward to the target again (≤ 20 s delivered) | — | 5.1–5.8 s / 7.1–8.0 s |
| Keyframe seek, second replay (≤ 2 s) | — | 2.25–2.66 s (states 0.8 s; readers' open 2.2 s: MNQ's segment index still being written in the background; ≈ 1 s once written) |
| Longest event-loop stall (none > 1 s) | 2,577 ms | **473–499 ms** (0 over 1 s) |
| Heap after the cold seek + full GC (12 full-day markets) | — | 603 MB |
| Post-GC heap peak (≤ 2 GB) | 2.4 GB → OOM | 1.30 GB (forward seek; post-mark-compact 0.88 GB) |
| Heap after closing the replay + GC | — | 14 MB (all 12 markets freed; 595 MB kept before the release fix, until the seek-index builds ended) |
| RSS peak (≤ 3 GB) | — | 3.28–3.49 GB while six workers replay from full-day keyframes (one process for both replays) |

Isolated hub on the PC (branch code, the copy, port 8771, nothing connected but the simulator the page starts), `run.mjs
--suite platform` on 2026-10-23: first seek **183.6 s** (main: harness timeout at 600 s), **PL-REPLAY-CONTROLS PASS** (Go to,
+10 s, next 5-min bar, 10× play / pause: tapes equal the recording); hub post-GC peak 1.49 GB; the hub's only stall was the
simulator's connect burst (1.14 s, 302 k history lines — not replay). The harness itself then ran out of its 4 GB heap in
PL-REPLAY-SYNC (its expected-tape reader kept a small array per BB line: ~50 M for MNQ) — fixed here (below). Run again with that fix and a 12 GB harness heap (`runtime\acceptance\fullday-replay\platform\
platform-184829`): **34 PASS, 2 FAIL, 4 SKIP**; first seek 186.5 s, the next Go to 7.5 s; PL-REPLAY-CONTROLS, -SYNC,
SEEK-SUPERSEDE, -PACING, pattern, journal, sessions, scanner, correlation, coverage, workspace, pop-out … PASS. FAILs:
PL-JOURNAL-EXPORT (a journal-row "Review" button click timed out — not replay) and PL-DAY-COVERAGE (the copy holds only the
2026-10-23 folder, so the session's 17:00 CT Oct 22 start is not recorded in it — expected on this copy; the panel matched the
files). SKIPs: no option captures in the copy, the recording does not reach the next 17:00 open, PL-RESTART opt-in. Hub over
the whole suite: one stall over 1 s — the simulator's connect burst at the start (1.09 s), none from replay; post-GC peak
**1.92 GB** with one kept in-memory checkpoint (≈ 0.5 GB) — the reason for the checkpoint room rule below, which came after this
run; RSS peak 3.96 GB (the cold seek's six workers).

Container (2 vCPU, shared and loaded — times are slow): MNQZ6 alone on the staged real hours 00–17 UTC (1.9 GB):
main dies with `RangeError: Set maximum size exceeded` after 14:00 (book `touched` 766 MB at 14:00); the branch reaches 11:58
CT — 151.66 M lines, worker heap peak 481 MB, encoded state 92 MB, main-thread decode parts ≤ 139 ms, snapshot 180 ms
(74 MB JSON, sent in pieces). One hour of MNQ on the desk: 1.07 µs a line (JSON.parse of the line 36 %, the line loop 16 %,
book 13 %, GC 9 %).

## Tests and checks
- New `tests/desk-full-day-replay.test.mjs` (10): the six above plus — kept checkpoints limited by the heap room (fails on
  main: all kept), same digests; — a parallel seek from a replay holding its markets
  replaces old market *i* before new market *i+1* is decoded, no window flush of a market being replaced, flags cleared, same
  digests as the desk thread (fails on main: no per-market swap); a closed replay's markets are freed while a queued seek-index
  build waits (with `--expose-gc`; without it the build is checked to hold only the range — fails on main); the harness's
  expected tapes with BB times kept apart equal the earlier reading at cut-offs on BB lines, with and without a receive-time
  step back.
- `npx tsc --noEmit -p .` clean, `npm run -s build` clean. Full `npm test`: **1,395 tests, 1,383 pass, 12 fail — exactly the
  known guarded-environment set (S02×2, S03×2, H08×2, M06, M07×2, A05×3)**; the engine lock passes with v16. Replay suites
  re-run after the last change (89/89) and the platform harness tests (25/25).

## Limits and open items
- **Cold first seek of a full MBO day misses 60 s** (desk: 174–200 s headless, 183.6–183.9 s on the isolated hub). It is bounded by the busiest instrument replayed alone in its
  worker: MNQZ6 151.7 M lines to 11:58 CT at 1.07–1.24 µs a line (35 % JSON.parse of the recorded line, the rest decompression,
  the line loop, the book and signals, GC; 28 keyframes written on the way). Replaying from the range start cannot meet 60 s
  for this day. Options for the PM: keyframes built ahead for each closed recorded day (a background worker after the close,
  for the Replay panel's whole-day range), or a budget per day size. Not built here.
- The keyframe seek right after a cold seek and close can wait on MNQ's seek index for the target's segment (written in the
  background after the pause): 2.58 s in the bench (readers' open 2.56 s, MNQ counted not indexed), ≈ 1 s once indexed.
- A paused replay's order book that rebuilds from a range start without an image still shows "rebuilding" (MBO not used by the
  heatmap) until the next image — unchanged behaviour, now cheap; whether such a range should show MBO from its start is a
  product question (results would change).
- Bench is one process for both replays (RSS accumulates; the six workers' isolates count in RSS while they run). RSS peaks of
  3.2–3.5 GB (budget 3 GB) come from six workers each holding a full-day state at once; fewer workers for full MBO days would
  trade seek time for RSS — not changed.
- The suite's harness on a full MBO day: its expected-tape reader re-reads a whole day per instrument (and again when a check
  asks for a later time) and holds ~3.4 GB with the fix — run it with `node --max-old-space-size=12288 scripts\acceptance\run.mjs …`
  for such days. PL-REPLAY-SYNC takes many minutes there (it recomputes MNQ's 2.3 M-print tape every second while it waits).
- The isolated hub's only stall over 1 s in both suite runs was the simulator's connect burst (`sim lines 302,233 (1.1 s)`,
  its history in one piece) — the page connects the simulator on an isolated desk; not replay, not changed.

## Desk checklist (PM)
1. Merge, install, restart the desk. `node --max-old-space-size=12288 scripts\acceptance\run.mjs --suite platform --channel
   chrome --day 2026-10-23`: the replay reaches 11:58 CT (cold seek ≈ 3 min; no "event loop stalled" line from the seek; hub
   post-GC heap under 2 GB — the live markets of the day are in the heap too, so watch `/api/desk/metrics` `peak.postGcHeap`).
2. `Select-String runtime\desk\server.log -Pattern 'stalled|over budget|parallel seek'` — expect only the cold-seek
   "over budget" line (forward > 60 s).
3. The headless bench on the copy: `node scripts\bench\full-day-seek.mjs runtime\acceptance\fullday-replay\rt --day 2026-10-23
   --schwab-hours --json out.json` (add `--root <checkout>` to measure another build).
