# fix/replay-mbo-warmup — a replay's books ready from its range start

Cloud session, October 24, 2026. Branch `fix/replay-mbo-warmup` from `main` 8cc1feb. **Replay engine v16 → v17** (replay
results change by design wherever an image precedes the range). Measured on Kevin's desk PC on the copy of the 2026-10-23
recording (`runtime\acceptance\fullday-replay\rt`, with the 2026-10-22 20–23 UTC hours of the 12 instruments copied in), headless
bench and an isolated hub; the main desk on 8740 was not touched. PROJECT row states unchanged.

## What failed (desk, Oct 24 00:41 CT, main 8cc1feb)
`run.mjs --suite charts,studies --day 2026-10-23` (12-instrument replay of the Replay panel's whole UTC day, Go to 11:58 CT):
ESZ6's order book was `mboState: "rebuilding"` at 11:58 CT — STUDY-DD-ORDER SKIP ("the replay market has no MBO book"),
STUDY-MBOINPUT FAIL, every MBO-book feature unavailable in the replay.

## Root cause
`server/desk/market.mjs` main:204 (`case 'D'`): `if (this.mbo.state === 'empty' || (m[2] === 'I' && this.mbo.state === 'ready'))
this.mbo.beginRebuild();` — a replay market starts with an empty order book (`DeskService.buildReplay`, `server/desk/service.mjs`
main:1102; `replayInstrument` fresh start, `server/desk/replay-worker.mjs` main:58), so the range's first `D` line (00:00 UTC, an
update, not an image) begins a rebuild that only an image ends. The recording's images come **only with a (re)subscription or a
feed-gap rebuild** (scan of the copy: every image of ESZ6/6SZ6 on 10-22/10-23 follows `HTO subscribe` + `INC` of a desk start;
there is no daily exchange image), so the book stayed "rebuilding" until the desk's next restart (10-23 21:12Z). The price book
had the same problem silently: it became "ready" from the range's first `Q` update holding only the levels updated since 00:00.
On the bench, main had **all 12** order books "rebuilding" at 11:58 CT.

## Rule as built (TradeDesk's own; [LIVE_PROTOCOL#replay-book-warmup](../LIVE_PROTOCOL.md#replay-book-warmup))
- **Where:** every replay market that starts at its range start — open, seek back without a checkpoint, reopen rebuilt by replay,
  a parallel seek's worker from the range start, the day-keyframe job, its seed proofs (`DeskService.buildReplay` →
  `warmReplayBooks`; `replayInstrument` fresh start). Markets restored from keyframes / checkpoints already hold warmed books.
- **Images:** receive times in [range start − 24 h, range start), across the previous UTC day's files. Price book: the latest applied
  `QI` (rows or rp 0). Order book: the latest rebuild start — the first image entry (`D` op `I`) after a `DE`, an `INC` or an
  `HTO subscribe/reconnect`, or a `GAP` itself; an image entry with none of these before it in the window does not count.
- **Applied:** from each image to the first recorded line at or after the range start, only `QI`/`Q`/`BB` (price book + BBO) and
  `D`/`DE` (order book); `GAP` restarts each book warming up — the same code as live (`Market.warmBookLine`, sharing
  `quoteLine`/`quoteImage`/`orderLine`/`orderEnd`/`bboLine` with `apply`). Order listener detached: no order event, signal or order-feed row.
- **Outputs:** book state only (DOM, MBO studies / iceberg peaks, heat columns' book levels, the order feed's base). No print, tape row,
  bar, heat column, signal, counter (`dbo`, `quotes`, `bookEvents`), image mark or rebuild notice from before the range start.
  **A market samples heat from its own first line of the range on** (needed: with warmed books, grid times between the replay's first
  message — the session seed, another instrument's — and the market's own first line gave columns that depended on which
  instruments were opened together; the first bench run proved 0 of 12 seeds for the day sets and the cold seek fell back to 167 s).
- **No image in the window:** books start as before. A desk running > 24 h without a restart therefore still replays with the order
  book rebuilding (follow-up below).
- **Finding images cheaply:** the recorder notes each segment's book events in its hour index (`book`, `bookVersion`; ≤ 10,000, else
  `bookOverflow`), `scanHour` too; older segments are scanned once (gunzip, only event lines parsed) into
  `live-store-derived/<day>/<source>/<KEY>/<segment>.book.json`. The search walks back segment by segment and stops at the first image;
  the warm-up reads from the image's segment and parses only book lines (`server/desk/book-warmup.mjs`, `book-events.mjs`). Its reads
  join the replay's read identity (a change before the range start refuses checkpoints / keyframes built on it).
- Status `replays[].warmup`; day manifests `build.warmup`. Harness: `scripts/acceptance/lib/flow-expect.mjs` `streamWarmup` /
  `Books.warm` — written from the rule, imports nothing from server/ — used by `booksAt`, `icebergEvidence`, studies `heatSamples` and
  charts2 STUDY-DD-ORDER's order rows.

## Engine version
`REPLAY_ENGINE_VERSION` 17 (`server/desk/keyframes.mjs`; sources `book-warmup.mjs`, `book-events.mjs` and method `warmReplayBooks`
added to the fingerprint; lock test passes). v16 keyframes and day sets are never used (context carries the version);
`removeOtherEngineKeyframes` removes their folders — on the bench copy the job removed all 13 v16 day sets and rebuilt them as v17
(`tests/desk-day-keyframes.test.mjs` retention test covers `REPLAY_ENGINE_VERSION - 1`).

## Measurements (desk PC, headless `scripts/bench/full-day-seek.mjs`, 12 instruments, whole-UTC-day range, Go to 11:58 CT, `--schwab-hours`)
Bench runs in `runtime\acceptance\mbo-warmup\` (`before-1`, `after-cold`, `after-dk2`, `after-dk3`; code = main fd00c95 + this
branch's server/scripts patch in `mbo-warmup\code`). "Before" = main's code on the same copy with its v16 day sets.

| | before (main, v16) | after (branch, v17) |
|---|---|---|
| Order books at 11:58 CT (12 instruments) | **12 × `rebuilding`** (price books `ready`) | **12 × `ready`** (order and price) |
| Warm-up found | — | every instrument: the 2026-10-22 23:03:07Z desk-start image (MNQZ6 3.24 M book lines, ESZ6 0.51 M, 6CZ6 27 k) |
| Open of the whole-day replay | 0.15 s | **5.85 s** (the warm-up on the desk thread, in pieces: longest event-loop gap 26–28 ms; budget 60 s) |
| Cold seek to 11:58 CT, state / delivered (≤ 60 / 90 s) | 4.36 / 6.44 s (from a 16:55 keyframe an earlier replay wrote; from the day set ≈ 10 s, previous handoff) | **9.57 / 11.76 s** from the 16:30Z day keyframe (built warmed up; `after-dk3`: 2.84 / 5.02 s from a replay-written 16:55 keyframe) |
| Cold seek from the range start, no keyframes (`after-cold`, 6 workers) | 174–200 s (previous handoffs) | 166.3 / 168.5 s, warm-up included |
| Seek 5 min back / forward again / keyframe seek of a 2nd replay | 5.1–5.4 / 5.0–5.8 / 0.9–1.0 s (previous handoff) | 5.67 / 5.12 / 0.94 s state (7.69 / 7.13 / 2.95 s delivered) |
| Longest event-loop gap (bench probe), over 1 s | 483 ms, none | 507 ms, none (the desk's own stall lines of 2.7–2.8 s in `after-dk2` are the bench's `--digests` step, excluded from its probe: none in `after-dk3` without it) |
| Post-GC heap peak / RSS peak | 0.81 GB / 1.57 GB (cold seek only) | 1.41 GB / 2.62 GB (seek back; previous handoff 1.25 / 2.45 GB — heat columns now carry the ready order book's levels) |
| Day keyframes (job, unthrottled) | 13 v16 sets | v16 sets removed by the job; v17 rebuilt: 12 × 43–44 keyframes, 1,215 MB, 2026-10-23 in ≈ 14 min (MNQZ6 286 s; all three days 15.5 min), **all 49 seeds proven** |

**Isolated hub on the PC** (branch code, the copy, port 8773, nothing connected but the simulator the page starts; stopped after):
`run.mjs --suite charts,studies --charts mboInput,deepDeltaOrder --channel chrome --headless --day 2026-10-23` (the desk's failing run,
charts limited to the two MBO checks; `mbo-warmup\suite\run-030444`): **118 PASS, 1 FAIL**. **STUDY-MBOINPUT PASS** (was FAIL;
`mboState: "ready"`, 1,218 iceberg signals, every compared bar equal). **STUDY-DD-ORDER now runs** (was SKIP: "no MBO book") **and
FAILs on the order feed's own bounds, not on the book**: the check plays 10× until the first 5-minute bar after the feed's start has run 150 s
(feed from 16:57:59.8Z, played to 17:02:30Z), but ESZ6 at noon CT produces more than the feed's 50,000 rows in that time, so the feed's start
moved to 17:00:04.4Z, after the bar's 17:00:00 start: `covered: false`, the chart rightly shows the bar as unknown (null) — the
documented behaviour ([LIVE_PROTOCOL#order-events](../LIVE_PROTOCOL.md#order-events) bounds). Harness follow-up: play to
`firstBar + 60 s` (≈ 20 k rows here) or pick a quieter instrument / time for this check. Every studies check PASS, including those
whose expected books now come from the harness's own warm-up (heat samples, DOM / book speed studies). Hub log: one stall over 1 s, the
simulator's connect burst (1.04 s, known); one keyframe seek 3.85 s over its 2 s budget (a replay-written keyframe, as in earlier runs).

**Same results:** at 11:58 CT the cold seek from the range start (`after-cold`, warm-up in the workers) and the cold seek from the
v17 day keyframe (`after-dk2`) have **12 of 12 equal `stateDigest()+metaDigest()`** and the same position (347,461,703 lines, per-
instrument counts, clock, next grid time, seed — the same position as the day-keyframes handoff's runs).
**Found on the way:** the first branch build (no heat gate) proved none of the 12 day sets for the replay's seed (6CZ6's earlier first
message): every set refused it and the cold seek fell back to the range start (167 s). Fixed by the heat rule above; the day-keyframe
test now covers it (fails without the gate).

## Tests
- New `tests/desk-replay-book-warmup.test.mjs` (8): books at the range start and at later times equal a replay started at the image
  (orders with born/updated/peak, levels, counters, rebuild bookkeeping, MBP, BBO), nothing output before the range start, prints
  equal a replay without warm-up; workers / keyframes / kept checkpoints / a reopen equal the desk thread; day keyframes with the image
  on the previous day equal the cold replay, a later-seeded instrument's set proves the earlier seed (fails without the heat gate),
  served as `day-keyframe`; no image / image > 24 h → unchanged digests; rebuild-start rule (after DE / INC, at GAP, image under way
  not counted) equal to a fresh market fed from that line; recorder index events = scanHour = sidecar scan; harness warm-up = desk
  books; a keyframe built on a warm-up refused after the pre-range segment changes.
- `npx tsc --noEmit -p .` clean, `npm run -s build` clean. Full `npm test`: **1,419 tests, 1,407 pass, 12 fail — exactly the known guarded
  set (S02×2, S03×2, H08×2, M06, M07×2, A05×3)**; engine lock passes with v17. `desk-day-keyframes` "the job gives way …" failed once
  in a full run under load from other sessions (a keyframe landed during the 1 s pause window; the file then hangs on the paused worker,
  as on main) and passed alone 2× and in the whole file 2×; main 8cc1feb passes it the same way.

## Limits and open items
- **Images only at subscriptions.** Rithmic sends no daily MBO image; the recording holds one per desk start / feed-gap rebuild. A desk
  up for more than 24 h gives replays of the next days no warm-up (order book rebuilding, as before). Options for the PM: the desk asks
  for an MBO rebuild (`rebuild` command, already in the bridge) at each session open, so every session's recording starts with an image;
  or the warm-up chains from the previous day's day keyframes. Not built (provider request / larger change).
- **Open of a full day now takes the warm-up** on the desk thread, in pieces (2026-10-23: 5.85 s, MNQZ6 3.24 M lines; was 0.15 s; budget 60 s), even
  when the next Go to is served from a day keyframe. Could run in the seek workers.
- The bench copy holds only 20–23 UTC of 2026-10-22; the real store holds the whole day (same latest image, 23:03Z, for all 12).
- **STUDY-DD-ORDER on a busy full day** fails on the order feed's 50,000-row bound (above), not on the book: harness change for the PM
  (not made here — another session works on the acceptance suites).
- Heat columns now carry MBO levels beyond the MBP range from the range start (the order book is ready): larger snapshots / keyframes
  for full MBO days (day sets 1.22 GB vs 1.24 GB before — about the same).

## Desk checklist (PM)
1. Merge, install, restart. ~1 min later the day-keyframe job removes v16 sets and rebuilds the newest 3 days as v17 (`server.log`
   `day keyframes …` lines; ~10 min for 2026-10-23).
2. `node scripts\acceptance\run.mjs --suite charts,studies --channel chrome --day 2026-10-23`: STUDY-DD-ORDER and STUDY-MBOINPUT run on a
   ready order book (`mboState: "ready"` at 11:58 CT).
3. Replay panel, whole day 2026-10-23, all 12: Go to 11:58 CT — every DOM shows its order book (no "rebuilding").
