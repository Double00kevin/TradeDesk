# fix/book-warmup-chain — a replay's books carried over the day keyframes on a desk that runs for days

Cloud session, October 24, 2026. Branch `fix/book-warmup-chain` from `fix/replay-mbo-warmup` c93909c (engine v17, not yet merged).
**Replay engine v17 → v18** (replays of days with no image in the 24 h window change by design: their books become ready; replays
with both images in the window are digest-identical to v17). Measured on Kevin's desk PC on the copy of the 2026-10-23 recording
(`runtime\acceptance\fullday-replay\rt`), headless bench (`runtime\acceptance\book-chain\`); no hub started, the main desk on 8740
not touched, nothing pulled or committed on the PC repo. PROJECT row states unchanged.

## Problem
v17 warms a replay market's books up from the latest image in [range start − 24 h, range start). Rithmic recordings hold MBO / MBP
images only at a desk (re)subscription or a feed-gap rebuild — not daily — so on a desk left running for several days (Kevin's
normal mode) most days have no image within 24 h of their start and their replays still show a `rebuilding` order book (and a
partial price book).

## Rule as built (TradeDesk's own, the PM's decision; [LIVE_PROTOCOL#book-warmup-chain](../LIVE_PROTOCOL.md#book-warmup-chain))
- **When:** a fresh replay market (every path v17 warms: open, rebuild from the range start, parallel seek workers from the range
  start, the day-keyframe job and its seed proofs) whose order book and/or price book has no image in the 24 h window, with
  persisted keyframes on.
- **From what:** the latest day keyframe (manifest `times`) before the range start of the range's own UTC day, else of the
  instrument's previous recorded day (at most 3 calendar days back: weekend, holiday), in the day set's context for this
  source / instrument / engine / replay settings (`dayContext`), that is:
  from a proven session seed; whose own books were warm at its range start (its warm-up entry in its read identity says image /
  gap / chain for that book); whose read identity still verifies (every byte it was built from — that identity inherits the
  previous link's, so a change on **any** day back to the image refuses it); whose instrument has the same price grid.
- **Applied:** the keyframe's order book (orders with born / updated / peak, level totals, rebuild bookkeeping, clock, counters)
  and/or price book + BBO + image wait become the market's (only the root and `mbo` part of the state are decoded:
  `checkpoint.mjs decodeFields`; one instrument at a time per thread), then the recorded book lines from the keyframe's position
  to the first line at or after the range start (`readRangeBatches` resumed at its line count, seek-indexed) are applied with
  `Market.warmBookLine` — book state only, the v17 no-output rule (no print, bar, heat column, signal, order event, counter).
  A book that has an image in the window still comes from its image (v17 unchanged).
- **The chain:** each day's set is built warmed (from an image or from its day before), so the books carry over any number of
  days without a fresh image. Bound: the lines from the keyframe to the range start (≤ the rest of that day + the range day's
  own lines before its start).
- **Broken chain → as before, and said:** no set (not built / other settings / other engine), no keyframe before the start, an
  unproven seed, a set that began cold, a changed recording, another price grid, keyframes off. `replays[].warmup.keys[KEY].note`,
  the open reply's and `replay-info`'s `books` (`{ mbo, mbp, anchor, note }`), and the Replay panel's "What the recording holds"
  (e.g. "order and price books: no image in the 24 h before the range start and no day keyframe to carry them over (2026-10-08:
  no day keyframes for this engine and settings) — the order book rebuilds until its next image; …"). A note is given only for a
  book the recording has (the range's first 20,000 lines hold D / Q lines).
- **Never stuck on cold books (identity, derived entries):** every warm-up notes `{ kind: 'warmup', key, fromUs, mbo, mbp, anchor,
  looked, note }` in the read identity (`ReadTrace.note`; `identityFor` / `joinIdentities` / snapshots carry `derived`). A warm-up
  that found no usable set records the sets it looked at and what they held (`looked`: day, context hash, latest time before the
  start, its header's size / time, proven); `verifyWarmups` (called by `DeskService.verifyIdentity`, so for kept checkpoints,
  keyframes, day keyframes and durable checkpoints) refuses the state once a set appeared or changed there — the replay is
  rebuilt by replay with the chain. A positive entry is not re-checked: books carried from a verified keyframe stay right when that
  keyframe later goes (retention), so the chain does not collapse when the derived budget removes an old day.
- **Day-keyframe job:** days built **oldest first**; a fresh build whose books would need the previous recorded day's set while
  it does not exist returns `needs` (worker-side `chainWanted`) and that day is built first — also a day before the window, at most
  `DAY_CHAIN_BACK_DAYS` = 3 calendar days before the window's oldest day (bootstrap after an engine change / on a desk that had run
  for days); beyond that, built cold with the reason in its manifest. A set whose books began cold for want of a set that now
  exists is removed and rebuilt (its `books.looked` no longer verifies). **Retention:** a day leaving the window keeps each set's
  last keyframe (`trimToAnchor`: manifest `times: [last]`, `trimmed: true`; the folder's other keyframes go) — the next day's chain
  starts from it. Manifest `books` = the set's warm-up entry. Status `dayKeyframes.waiting`, `withoutChain`.

## Engine version
`REPLAY_ENGINE_VERSION` 18 (fingerprint `fd2321df…e45f`, lock test passes). Replay output changes for exactly the cases v17 left
cold (books now carried); for cases with both images in the window the state is the same: `scripts/bench/replay-digests.mjs`
identical v17 vs v18 on all 25 fixture points, and a two-instrument simulator replay starting after its images (with a GAP in range)
gives identical `stateDigest+metaDigest` on the desk thread and in workers. v17 day sets are removed by the job and rebuilt as v18.

## Measurements (desk PC, headless `scripts/bench/book-chain.mjs` on the copy; `book-chain\run1.log`, `run2.log`)
v18 day sets of 2026-10-23 built by the job's worker (unthrottled): MNQZ6 241 s / 43 keyframes / 377 MB, ESZ6 72 s / 137 MB, 6CZ6
11 s / 28 MB (warmed from the 10-22 23:03 image). Then two fresh markets per time: (a) the v17 image warm-up, (b) the chain with the
image search disabled.

| range start | instrument | (a) image warm-up | (b) chain: lookup + verify / total / lines | books (a) vs (b) | longest event-loop gap (b) |
|---|---|---|---|---|---|
| 10-23 15:10 | MNQZ6 | 180.3 s, 124.7 M lines | 0.61 / **3.9 s** / 3.72 M (from 15:00) | **equal** (12,786 orders) | 34 ms |
| 10-23 15:10 | ESZ6 | 40.6 s, 29.3 M | 0.16 / **1.1 s** / 1.0 M | **equal** (12,346) | 22 ms |
| 10-23 15:10 | 6CZ6 | 3.0 s, 2.1 M | 0.02 / 0.09 s / 57 k | **equal** (2,222) | 2 ms |
| 10-24 00:00 | MNQZ6 | 11.8 s (image 10-23 21:16) | 0.97 / 1.1 s / 0 (from 23:30) | levels equal; ages differ* | 50 ms |
| 10-24 00:00 | ESZ6 | 2.2–5.8 s | 0.20 / 0.24 s / 0 | levels equal; ages differ* | 19 ms |
| 10-24 00:00 | 6CZ6 | 0.05–0.13 s | 0.02 / 0.03 s / 0 | levels equal; ages differ* | 0 ms |

\* Same orders, same level totals, MBP and BBO; differ only in `born` / `updated` / `peak` (ESZ6: 4,113 / 4,288 / 855 of 6,563
orders) and the counters / clock: the day set ran through the 21:16 resubscription, whose image keeps a resting order's first-seen
time and largest size (`OrderBook.beginRebuild` `before`), while a warm-up started at that image cannot know them. This is the
"run through from the image" result the rule asks for; at 00:00 on 10-24 v18 still uses the image (it is in the window).
Heap for (b): +1–25 MB. The anchor identity check without the desk's verified-read cache is most of (b) at 00:00 (25 segments
hashed); on the desk it is cached.

## Tests
- New `tests/desk-book-warmup-chain.test.mjs` (4), fixture: simulator subscribed once on 2026-10-06 23:00:05 (the only images),
  recorded every 10 s to the end of 2026-10-09:
  1. Job (now 10-09 06:00) builds oldest first: 10-06 cold, 10-07 from the image, 10-08 chained (anchor 10-07 23:30). A replay of
     10-09 (no set of its own; image 2 d 1 h back): both books `ready`, chain from 10-08 23:30, **books equal to a replay started
     before the subscription and run through** at the range start and at 00:40 / 02:15 / 05:59; nothing output before the range;
     prints / tape / meta equal to the cold replay; worker threads from the range start give the same digests; the 10-08 day
     keyframe serves a cold seek (`day-keyframe`) with the desk thread's chained state.
  2. Broken chain: 10-08 set moved away → rebuilding, note in warm-up / open reply / `replay-info`; its keyframes and kept
     checkpoints are refused once the set is back, and a seek back rebuilds with the chain (books then = through-run); unproven
     seed (manifest edited), other settings (heat window 300), keyframes off → notes.
  3. Changed source file: a byte of a 10-08 segment → the 10-08 keyframe refused (note); restored → used; a byte of a **10-07**
     segment also refuses it (the identity holds the chain's reads: days 10-06, 10-07, 10-08).
  4. Job ordering / retention: window of 2 days (10-08, 10-09): 10-08 waits for 10-07, which is built first (from its image) and
     trimmed to its 23:30 keyframe; 10-08 and 10-09 chained. With `chainBackDays: 0`: 10-08 built cold (reason in its manifest),
     10-09 cold ("began without warmed books"); widening the window builds 10-07 and rebuilds 10-08, then 10-09, with the chain.
- Updated: `desk-replay-book-warmup` (no-image result carries `chain: null` and the note), `desk-day-keyframes` retention (days
  leaving the window keep their last keyframe, `trimmed`), `acceptance-fullday` spread guard: `this.apply` in flow-expect
  (Books.apply, from fix/replay-mbo-warmup) added to the bounded list — it failed on c93909c itself (a false positive: a method
  named apply).
- `npx tsc --noEmit -p .` clean, `npm run -s build` clean. Full `npm test` (server code final): **1,444 tests, 1,430 pass, 14 fail** = the 12 known guarded failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3) + the spread guard (fixed during the run, above) + the broken-chain test once (its kept checkpoints were thinned by the heap the file's first test left in that process: the test now gives its desk a fixed memory reading); both files then 10 / 10 pass. Engine lock passes with v18.

## Limits and open items
- **Retention:** the chain holds while every recorded day since the image is kept (30 days / 50 GB): a pruned day fails the
  identity of every keyframe built on it, and the books start cold again until a desk restart's image.
- **The chain's first set after an engine change:** the job walks back at most 3 days before the window; a desk up for longer
  than that before the first v18 job run has its oldest window day(s) cold until the next restart's image, then chains on.
- **A set that began cold but saw an image later that day** (a mid-day restart) does not carry a chain (its start was cold); the
  next day finds that image in its own window directly. Only a Friday restart image followed by a weekend falls outside both.
- **Gap time:** a feed gap between the keyframe (or image) and the range start leaves the price book waiting for its image with
  no gap time (as v17 from an image); a run-through holds the last print's time for the later rebuild notice.
- **Durable replay checkpoints** saved by v17 code carry no warm-up entry: a saved replay reopened from one keeps its v17 books
  until a seek back rebuilds it (then chained).
- **Follow-up for the PM:** a mid-day custom range on a busy day pays the v17 image warm-up (MNQZ6 15:10: 180 s, 124.7 M lines)
  although the chain gives equal books in 3.9 s; preferring the chain when its keyframe is closer would change v17 results only in
  order ages after a resubscription image (above) — not done here (would be an engine-result change for v17-covered cases).
- The acceptance harness's own warm-up (`flow-expect.mjs streamWarmup`) knows only the 24 h image rule: on a desk running for days
  its expected books for chained days stay cold (harness follow-up; another session owns the suites).

## Desk checklist (PM)
1. Merge after `fix/replay-mbo-warmup`, install, restart. The day-keyframe job removes v17 sets and rebuilds the newest 3 days as
   v18, oldest first (`server.log` `day keyframes …`, `waits for … (book warm-up chain)` lines; status `dayKeyframes.waiting`).
2. On a day whose window has no image (the first full day after the desk has run > 24 h): Replay panel, whole day, Go to midday —
   every DOM shows its order book; `replays[].warmup.keys[KEY].mbo.from === 'chain'`.
3. A broken case shows its note under "What the recording holds".
