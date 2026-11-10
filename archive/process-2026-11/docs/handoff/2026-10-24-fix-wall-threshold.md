# fix/wall-threshold — TD Wall (E10): legend ask threshold 595 vs harness 600

October 24, 2026 · Claude Code cloud session · branch from main b6f9e5c · **desk study change (`BOOK_STUDIES_VERSION` 1 → 2; browser-side study, not replay state: `REPLAY_ENGINE_VERSION` unchanged)** plus harness wording. Synthetic tests and an offline reproduction on the recording; not acceptance.

## What was reported

Screenshot review, replay CME:ESZ6 2026-10-12, clock 11:27:04 CT, look F13.05: the desk's TD Wall legend read `1.00 / 557.50 / 595.00` (active / bid / ask threshold) and the harness said ask 600. Best-10 asks on the DOM: 69 … 146, median (119 + 121) ÷ 2 = 120 → 600. A second question: what "thr" in a wall's label means (E10 showed thr 500 on an ended wall where the harness's framed line said 557.5 "at confirmation").

## Verdict: the desk was wrong; the median convention was not the cause

- **Not the median.** The desk (`src/core/bookstudies.mjs` `median10`) and the harness (`expect-studies.mjs` `median`) both take the mean of the two middle values. Both count the side's best 10 non-empty levels in price order, from the same MBP-inside / MBO-beyond book.
- **Cause: timing from the order feed.** `WallTracker` applies a heat column inside the per-order feed's coverage only once the feed's rows are complete through it (`OrderMirror.through`). The hub keeps that 1 s behind its data clock (`order-feed.mjs` `RECONCILE_US`). After the look's backward seek, the hub restored a checkpoint and replayed forward, and the feed reattached part-way through. So the 11:27:03.000 column (tape clock 11:27:03.179) waited, and the whole tracker, thresholds included, stopped at 11:27:02. The 11:27:02 asks sort to …118, 120… → 119 → **595**. At 11:27:03 they sort to …119, 121… → **600**.
- **Reproduced offline** on the uploaded recording with the real hub and desk code: `DeskService` replay, seek, `OrderFeed` attached 30 s before the clock, then `WallTracker` on the hub's columns and tape. Without the feed the result is [557.5, 600] at 11:27:03. With the feed it was [557.5, 595] at 11:27:02 before the fix and is [557.5, 600] after it. The walls' own clock still stays at 11:27:02.
- **Why the desk side.** In DEFINITIONS#td-wall the threshold reads displayed sizes only and is "recomputed each second" on the data clock. P5 reads it "at the newest whole second up to the newest column before the tape clock". The old desk value also depended on when the order feed started, so the same replay clock could show 595 or 600. That breaks the C5 "same at C" rule. The hold-back exists so the MBO pull rule is final when shown, and that still applies to the walls.

## Changes

- `src/core/bookstudies.mjs`: new export `wallThreshold(levels, side, o)`, shared by the walls' walk. `WallTracker` gets a second column walk (`thrLoop`) that is gated by the tape only and feeds `result().thr` (the study's `bidThr` / `askThr`) plus a new `thrClock`. `clock` stays the walls' newest second. A candidate's `thr` now updates each second like an active wall's (before, it kept its first second's threshold until confirmation). `BOOK_STUDIES_VERSION` 2.
- `scripts/acceptance/lib/expect-studies.mjs` `WallReading`: the same candidate `thr` rule, with a doc line saying so.
- `scripts/acceptance/checks/looks.mjs` `describe`: "· thr X (at the clock)" or "(at its end, hh:mm:ss)" instead of "confirmed … (threshold X)", which read as the threshold at confirmation.
- `docs/DEFINITIONS.md` E10 Drawn, one sentence: the label's "thr" is the threshold at the wall's newest evaluated second (current while it is a candidate or active, at its end second once it has ended). The study's bid / ask thresholds come from the newest second before the data clock and never wait for the order feed's reconcile window. So the E10 "thr 500" (ended wall, at its end second) and the framed "557.5" (live at 11:27:04) were both right. Only the harness wording was misleading.
- `docs/STUDIES.md`: version mention 2.

## Checks run

- New `tests/desk-wall-threshold.test.mjs` (4 tests), all written from hand values:
  - The even-count best-10 sets from the replay give asks 600 (lower middle would give 595, upper 605) and bids 557.5, in the desk and the harness alike.
  - With an `OrderMirror` complete only through T + 2.923 s, the thresholds are 600 at T + 3 s while the walls' clock stays at T + 2 s. The result is the same with no feed or with a feed attached later. The tape clock still gates (595 when prints stop at T + 2.684 s). An incremental update equals a fresh walk.
  - Through `computeStudy('tdwall')` (the legend path), with the feed attached part-way: 557.5 / 600.
  - Label thr: a candidate shows 220 after the threshold rises, an active wall 220, a wall pulled at 12 s shows 240 (the threshold at its end second). The desk and `WallReading` agree.
  - Tests 2–4 fail on main's `bookstudies.mjs`.
- `npm run typecheck`, `npm run build`, `npm test`: see the session report.

## Limits / residuals

- TD Reload's auto threshold uses the same feed-gated walk (`ReloadTracker`), so its newest `threshold` can trail by up to 1 s while the feed covers. It is a trailing 5-minute median of one sample per second, so one second rarely moves it. Not changed here.
- A wall's own label `thr` and the `active` count still follow the walls' clock, up to 1 s behind the legend thresholds while the feed's rows are pending. This is by design, so the MBO pull rule is final.
- Desk check: look F13.05 at 11:27:04 on the 2026-10-12 replay, where the legend should read `1.00 / 557.50 / 600.00`.
