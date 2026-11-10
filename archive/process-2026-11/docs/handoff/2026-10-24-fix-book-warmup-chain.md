# fix/book-warmup-chain — a replay's books carried over the day keyframes (chain first, image scan as fallback)

Cloud session, October 24, 2026. Branch `fix/book-warmup-chain` from `fix/replay-mbo-warmup` c93909c (engine v17, not yet merged).
**Replay engine v17 → v18** (replay results change by design: where v17 left the books cold they are now ready; with a day keyframe
at hand an order resting across a resubscription image keeps its first-seen time / largest size, as in a replay run through;
levels, orders and sizes stay those v17 gave wherever v17 had an image). Measured on Kevin's desk PC on the copy of the 2026-10-23
recording (`runtime\acceptance\fullday-replay\rt`), headless bench (`runtime\acceptance\book-chain\`); no hub started, the main desk
on 8740 not touched, nothing pulled or committed on the PC repo. PROJECT row states unchanged.

## Problem
v17 warms a replay market's books up from the latest image in [range start − 24 h, range start). Rithmic recordings hold MBO / MBP
images only at a desk (re)subscription or a feed-gap rebuild — not daily — so on a desk left running for several days (Kevin's
normal mode) most days have no image within 24 h of their start and their replays still show a `rebuilding` order book (and a
partial price book). And where an image is found, the scan can be a whole day of lines (MNQZ6, range start 10-23 15:10: 124.7 M
lines, 180 s — over the 60 s cold-open budget).

## Rule as built (TradeDesk's own, the PM's decisions; [LIVE_PROTOCOL#book-warmup-chain](../LIVE_PROTOCOL.md#book-warmup-chain))
- **Definition:** a fresh replay market holds, at its range start, the books a replay run through from the latest image would
  hold there. **The day keyframes are the way to get them; the image scan (v17) is the fallback.**
- **Chain (first, image in the window or not, keyframes on):** the latest day keyframe (manifest `times`) before the range start
  of the range's own UTC day, else of the instrument's previous recorded day (at most 3 calendar days back: weekend, holiday), in
  the day set's context for this source / instrument / engine / replay settings (`dayContext`), that is: from a proven session
  seed; whose own books were warm at its range start (its warm-up entry in its read identity: chain / image / gap for that book);
  whose read identity still verifies (every byte it was built from — that identity inherits the previous link's, so a change on
  **any** day back to the image refuses it); whose instrument has the same price grid. Its order book (orders with born / updated /
  peak, level totals, rebuild bookkeeping, clock, counters) and/or price book + BBO + image wait become the market's (only the root
  and `mbo` part of the state are decoded: `checkpoint.mjs decodeFields`; one instrument at a time per thread), then the recorded
  book lines from the keyframe's position to the first line at or after the range start (`readRangeBatches` resumed at its line
  count, seek-indexed) are applied with `Market.warmBookLine` — book state only, the v17 no-output rule.
- **Fallback:** a book no day keyframe supplies comes from the latest image in the 24 h window (a replay started at that image,
  v17); with neither it starts as before.
- **Order ages follow the run-through:** levels, orders and sizes are those of the latest image onward (equal to the image scan's
  on real data, below), but an order resting across a later resubscription image keeps its first-seen time, last update and largest
  shown size (`OrderBook.beginRebuild` keeps them for the same order); the image scan restarts them at the image.
- **The chain:** each day's set is built the same way, so the books carry across any number of days without a fresh image. Bound:
  the lines from the keyframe to the range start (≤ the rest of that day + the range day's own lines before its start; on today's
  day, which has no set until complete, up to a day for a range starting late in it).
- **Broken chain → said:** no set (not built / other settings / other engine), no keyframe before the start, an unproven seed, a
  set that began cold, a changed recording, another price grid, keyframes off → the fallback; if that finds no image either the
  book starts as before and the replay says why: `replays[].warmup.keys[KEY].note`, the open reply's and `replay-info`'s `books`
  (`{ mbo, mbp, anchor, note }`), the Replay panel's "What the recording holds" (e.g. "order and price books: no day keyframe to
  carry them over (2026-10-08: no day keyframes for this engine and settings) and no image in the 24 h before the range start — the
  order book rebuilds until its next image; …"). Only for a book the recording has (D / Q lines in the range's first 20,000).
- **Never on books another path would not give (identity, derived entries):** every warm-up notes `{ kind: 'warmup', key, fromUs,
  mbo, mbp, anchor, looked, note }` in the read identity (`ReadTrace.note`; `identityFor` / `joinIdentities` / snapshots carry
  `derived`). A warm-up that found no usable set (cold or from an image) records the sets it looked at and what they held
  (`looked`); `verifyWarmups` (in `DeskService.verifyIdentity`: kept checkpoints, keyframes, day keyframes, durable checkpoints)
  refuses the state once a set appeared or changed there — the replay is rebuilt with the chain. A chained entry is not re-checked
  (books from a verified keyframe stay right when it later goes), so the derived budget removing an old day does not collapse the chain.
- **Day-keyframe job:** days built **oldest first**; a fresh build whose books have no image in the window and whose previous
  recorded day has no set returns `needs` (worker-side `chainWanted`) and that day is built first — also a day before the window,
  at most `DAY_CHAIN_BACK_DAYS` = 3 calendar days before the window's oldest day; beyond that, built from its image or cold, with the
  reason in its manifest. A set whose warm-up's `looked` no longer verifies is removed and rebuilt. **Retention:** a day leaving the
  window keeps each set's last keyframe (`trimToAnchor`: `times: [last]`, `trimmed: true`). Manifest `books` = the set's warm-up
  entry. Status `dayKeyframes.waiting`, `withoutChain`.
- **Acceptance harness** (`scripts/acceptance/lib/flow-expect.mjs streamWarmup`, still importing nothing from server/): the same
  definition without day keyframes — it streams the book lines from the latest image any number of days back (as far as the
  instrument is recorded; default `lookbackUs` none) to the range start. Memory: the books plus the walked segments' image marks
  (no data-sized arrays, no call spreads). Slow on busy multi-day stretches by design. It keeps no first-seen times, and
  `icebergEvidence` counts sizes shown from that image on.

## Engine version
`REPLAY_ENGINE_VERSION` 18 (fingerprint `773a0055…dfef`, lock test passes; v18 was not shipped before, so its entry was updated
in place). Replay results change where v17 was cold and, with a day keyframe at hand, in order ages after a resubscription image
(test 5). Where no day keyframe serves, v18 = v17: `scripts/bench/replay-digests.mjs` identical on all 25 fixture points, and a
two-instrument simulator replay starting after its images (GAP in range) identical `stateDigest+metaDigest` on the desk thread and
in workers (v17 outputs kept from c93909c). v17 day sets are removed by the job and rebuilt as v18.

## Measurements (desk PC, headless `scripts/bench/book-chain.mjs` on the copy; `book-chain\run1.log`, `run2.log`)
v18 day sets of 2026-10-23 built by the job's worker (unthrottled): MNQZ6 241 s / 43 keyframes / 377 MB, ESZ6 72 s / 137 MB, 6CZ6
11 s / 28 MB. Then two fresh markets per time: (a) the image scan, (b) the chain (bench built before the chain-first change; (b)
is what v18 now does at these times).

| range start | instrument | (a) image scan | (b) chain: lookup + verify / total / lines | books (a) vs (b) | longest event-loop gap (b) |
|---|---|---|---|---|---|
| 10-23 15:10 | MNQZ6 | 180.3 s, 124.7 M lines | 0.61 / **3.9 s** / 3.72 M (from 15:00) | **equal** (12,786 orders) | 34 ms |
| 10-23 15:10 | ESZ6 | 40.6 s, 29.3 M | 0.16 / **1.1 s** / 1.0 M | **equal** (12,346) | 22 ms |
| 10-23 15:10 | 6CZ6 | 3.0 s, 2.1 M | 0.02 / 0.09 s / 57 k | **equal** (2,222) | 2 ms |
| 10-24 00:00 | MNQZ6 | 11.8 s (image 10-23 21:16) | 0.97 / 1.1 s / 0 (from 23:30) | levels equal; ages differ* | 50 ms |
| 10-24 00:00 | ESZ6 | 2.2–5.8 s | 0.20 / 0.24 s / 0 | levels equal; ages differ* | 19 ms |
| 10-24 00:00 | 6CZ6 | 0.05–0.13 s | 0.02 / 0.03 s / 0 | levels equal; ages differ* | 0 ms |

\* Same orders, level totals, MBP and BBO; differ only in `born` / `updated` / `peak` (ESZ6: 4,113 / 4,288 / 855 of 6,563 orders)
and the counters / clock: the day set ran through the 21:16 resubscription (ages kept), the image scan starts at that image — the
"ages follow the run-through" rule above. Heap for (b): +1–25 MB. Without the desk's verified-read cache the anchor identity check
is most of (b) at 00:00 (25 segments hashed); on the desk it is cached.

## Tests
- New `tests/desk-book-warmup-chain.test.mjs` (5), fixture: simulator subscribed once on 2026-10-06 23:00:05 (the only images),
  recorded every 10 s to the end of 2026-10-09:
  1. Job (now 10-09 06:00) builds oldest first: 10-06 cold, 10-07 from the image, 10-08 chained (anchor 10-07 23:30). A replay of
     10-09 (no set of its own; image 2 d 1 h back): both books `ready`, chain from 10-08 23:30, **books equal to a replay started
     before the subscription and run through** at the range start and at 00:40 / 02:15 / 05:59; **the harness's own books equal**
     (from the 10-06 image); nothing output before the range; prints / tape / meta equal to the cold replay; workers from the range
     start give the same digests; the 10-08 day keyframe serves a cold seek (`day-keyframe`) with the desk thread's chained state.
  2. Broken chain: 10-08 set moved away → rebuilding, note in warm-up / open reply / `replay-info`; its keyframes and kept
     checkpoints are refused once the set is back, and a seek back rebuilds with the chain (books = through-run); unproven seed,
     other settings, keyframes off → notes.
  3. Changed source file: a byte of a 10-08 segment → the 10-08 keyframe refused (note); restored → used; a byte of a **10-07**
     segment also refuses it (the identity holds the chain's reads: 10-06, 10-07, 10-08).
  4. Job ordering / retention: window of 2 days: 10-08 waits for 10-07 (built first, from its image, then trimmed to 23:30); 10-08
     and 10-09 chained. `chainBackDays: 0`: 10-08 cold (reason in manifest), 10-09 cold; widening the window builds 10-07 and
     rebuilds 10-08, then 10-09, with the chain.
  5. Chain over an image in the window: a second subscription on 10-07 12:00:05; a replay from 10-07 14:10 takes the 10-07 14:00 day
     keyframe (not the 12:00 image); books equal the run-through from the 10-06 image; the image scan gives the same orders and
     levels but later first-seen times for orders resting since before 12:00.
- `desk-day-keyframes` "the job gives way to replay work…" made robust (it failed under load on c93909c and then hung `npm test` on
  the paused worker): the worker now answers a pause in control word 2 (1 while held), the test waits on that and on conditions with
  deadlines instead of fixed sleeps, has a 300 s timeout, and its `finally` unpauses, halts and terminates the worker — checked with an
  injected failure while paused (the process exits in 3 s).
- Updated: `desk-replay-book-warmup` (no-image result carries `chain: null` and the note), `desk-day-keyframes` retention (days
  leaving the window keep their last keyframe, `trimmed`), `acceptance-fullday` spread guard: `this.apply` in flow-expect
  (Books.apply, from fix/replay-mbo-warmup) on the bounded list — it failed on c93909c itself (a method named apply).
- `npx tsc --noEmit -p .` clean, `npm run -s build` clean. Full `npm test` on the final code: **1,445 tests, 1,433 pass, 12 fail — exactly the known guarded set (S02×2, S03×2, H08×2, M06, M07×2, A05×3)**; engine lock passes with v18.

## Limits and open items
- **Retention:** the chain holds while every recorded day since the image is kept (30 days / 50 GB): a pruned day fails the
  identity of every keyframe built on it; the books then come from an image in the window, or start cold, until a restart's image.
- **After an engine change** the job walks back at most 3 days before the window; a desk up longer than that before the first
  v18 run has its oldest window day from its image (if any in its window) or cold, and chains on from there.
- **A set that began cold but saw an image later that day** does not carry a chain; the next day finds that image in its window.
- **Gap time:** a feed gap between the keyframe (or image) and the range start leaves the price book waiting for its image with no
  gap time (as v17); a run-through holds the last print's time for the later rebuild notice.
- **Durable replay checkpoints** saved by v17 carry no warm-up entry: a saved replay reopened from one keeps its v17 books until a
  seek back rebuilds it.
- **Harness vs desk on a broken chain:** the harness has no 24 h bound, so where the desk's chain is broken and no image is in its
  window (desk cold, with its note) the harness expects warm books — such a mismatch is the desk's documented limit, not a defect;
  checks may read `replays[].warmup.keys[KEY].note`. Harness iceberg peaks start at the latest image (the desk's run-through can
  hold a larger peak from before a resubscription).

## Desk checklist (PM)
1. Merge after `fix/replay-mbo-warmup`, install, restart. The day-keyframe job removes v17 sets and rebuilds the newest 3 days as
   v18, oldest first (`server.log` `day keyframes …`, `waits for … (book warm-up chain)`; status `dayKeyframes.waiting`).
2. Replay panel, whole day of the newest complete day, all 12: open and Go to midday — every DOM shows its order book;
   `replays[].warmup.keys[KEY].mbo.from === 'chain'` (from the previous day's 23:30 keyframe), open well inside the 60 s budget.
3. A custom range starting mid-day on a complete day: warm-up in seconds (from that day's own keyframe).
4. A broken case shows its note under "What the recording holds".
