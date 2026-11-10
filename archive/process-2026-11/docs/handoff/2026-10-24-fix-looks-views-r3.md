# fix/looks-views-r3 — looks harness view setup after the second screenshot review (October 24, 2026)

Branch `fix/looks-views-r3` from main cacf00d (keeps PR #66's holdKey). Harness only (`scripts/acceptance/checks/looks.mjs`, `scripts/acceptance/lib/expect.mjs`, tests); no desk code changed. Container checks only — **not acceptance**: the looks were not run (the desk is on Kevin's PC).

## Changes

1. **F13.05 / F13.03 / E10 — session preference in the book picks.** On 2026-10-23 the F13.05 day scan framed a wall at 16:16 CT, which formed from book changes after the 16:00 CT close. New `tradingPhase(key, us)` (lib/expect.mjs, hours transcribed from docs/SESSIONS.md: CME / CBOT 17:00 → 16:00 CT, RTH 08:30–15:00; NYMEX RTH 08:00–13:30; COMEX 07:20–12:30; CBOT grains 19:00 → 13:20 with the 07:45–08:30 break; Eurex 01:10–22:00 Berlin; US 04:00–20:00 NY; holidays not modelled) → `rth` / `overnight` / `closed`. `pickNow` / `pickScan` choose the newest band / wall whose start, end and (day scan) seek clock all lie in RTH, else in the overnight session. `findBook` moves to the next instrument when one has only bands / walls outside trading hours, and uses such one only when no instrument has any inside, marked **FALLBACK** in looks.md. After a seek the page-column reading frames the scan's own band / wall (`sameItem`: same side and price, start within 5 s), not merely the newest. Every listed band / wall shows its phase (`[RTH]`, `[overnight session]`, `[OUTSIDE trading hours]`).
2. **F19.05 — pop-out in High Contrast.** The look now uses **Set as default** (the stored default every window applies, pop-outs included) instead of Apply (this page only), and restores the user's theme in a `finally`: the stored default picked again and Set as default; a default key that did not exist before is removed again; a page-only theme is applied again. looks.md prints before / after; **LOOKS-RESTORE** now also compares the theme (page theme and stored default) before and after the suite.
3. **E08 — every event in view.** looks.md lists the bars in view (first – last) and every expected event on them, oldest first, one line each (glyph, bar, kind, event time, I). The newest-14 cut is gone.
4. **Confluence — second screenshot always, then a scan.** With no band at the defaults, `looks-confluence-2-tol12-min2.png` (tolerance 12, 2 types) is always saved and listed. If that has no band either, `confluencePick` goes through every instrument's recorded day (primary first) with ST-CONFLUENCE's rule on 1-minute bars (defaults first, then 12 / 2; RTH preferred, outside trading hours only as a stated fallback), seeks the replay to 1 s before that bar's end and saves `looks-confluence-3-scan.png` with the harness's clusters at that clock (back to the target afterwards).
5. **F13.03 — no reload band all day on 10-12: no change.** `pickScan('reload')` takes any band the reading produces. `ReloadReading` matches DEFINITIONS#td-reload: removal = size ≤ max over (t − 1 s, t] − threshold, reload = ≥ size + 0.5 × A within 5 s, band at the 2nd reload within 60 s, ends 2 ticks through or 60 s without a reload, auto threshold max(20, 3 × median displayed size over ±20 ticks, trailing 5 min) with the C8 warm-up of 60 s. The rule itself is strict on ES / NQ (thresholds of hundreds of contracts that must leave a level within 1 s and come back twice within 60 s). The only differences from the text: the 250 ms sampling (the page's fine heat columns, what the desk's study reads) cannot see a dip and refill within one column, and the day scan also restarts at a session start and after 5 s without a book update (studies.mjs restarts, as the page does). Neither makes it stricter than the desk's own reading. The new session filter keeps the "none" result honest: it cannot remove a band, only re-order which is framed.

## Checks run

- `node --check` on looks.mjs and expect.mjs.
- `node --test tests/acceptance-looks.test.mjs tests/acceptance-fullday.test.mjs`: 19 / 19 pass. New tests: tradingPhase edges (CME 16:16 closed, 15:59:59 overnight, 08:30 RTH, Thursday 16:59 / 17:00, weekend and Sunday open, rates, energy, grains close and break, YM, Eurex); day-scan picks (the 16:16 wall loses to an older RTH one, overnight before closed, closed only as fallback, a wall running into the close, ended walls preferred, a reload band whose seek clock is after the close, `sameItem`); E08 lines (30 events in view → 30 lines); confluence day scan (an RTH IB bar on the second instrument beats a post-close band on the primary; post-close alone is a stated fallback).
- `npm test`: 1439 / 1454 pass; the 12 known guarded failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3) plus workspace-launch ×3, which need a built `dist/` (fresh worktree): after `npm run build` that file passes 3 / 3.

## Limits

- Not run against a desk or a hub: the new picks, the theme restore and the confluence seek run only on Kevin's desk run (`run.mjs --suite looks`, best with `--day 2026-10-23`).
- `tradingPhase` uses an ordinary weekday's hours; holiday halts and early closes (the calendar table) are not modelled.

## Desk checklist

1. `run.mjs --channel chrome --suite looks --day 2026-10-23`: F13.05's framed wall shows `[RTH]` (or a stated FALLBACK), not 16:16 CT.
2. F19.05: the pop-out screenshot is black / white; the theme line in looks.md says "(as before)"; LOOKS-RESTORE PASS with `theme.before` = `theme.after`.
3. E08: one line per glyph in view.
4. Confluence: `looks-confluence-2-tol12-min2.png` listed whenever the defaults have no band; `-3-scan.png` when 12 / 2 has none at the target.
