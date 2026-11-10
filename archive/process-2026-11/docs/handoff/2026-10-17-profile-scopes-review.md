# Profile scopes on the chart — independent review (October 17, 2026)

Branch `feat/profile-scopes` from main `c1e0a1c`. Not merged; Kevin reviews and merges.

## Source

- The staged package: `runtime/claude-staging/pscopes/`.
  - `pscopes.patch` sha256 `9aa11c21d15f78b73fd40f4ec5fb865847194cf843d78d3e5c8550e5043f7d79`: verified.
  - `pscopes-files.tar` sha256 `a9043efd9f4bee2424b0647fb44d967b99dabff129c5171db370d41e9c676e9f`: verified.
- Base check. The package's base fingerprints (`pscopes-base.sha256`) match current main for all 7 code, test and STUDIES files. Main changed none of them after the package was staged; a280d71 and the replay-engine commits touch other files. So the code hunks applied without conflicts. After applying, all 8 files match `pscopes-after.sha256`.
- Documentation. The PROJECT and STATUS hunks were not applied as written. They described the batch as "staged, not installed" and would have added a new STATUS paragraph. Instead, the PROJECT rows and the current STATUS section were rewritten in place.

## What the batch does

The *Session volume profiles on the chart* study (VP-LAY) gains four scopes:

- chosen trading dates, each or combined;
- typed exchange-time ranges `[from, to)`, each or combined as their union;
- the visible bars;
- swing legs between the Zig Zag study's confirmed swings.

It also gains a *Placement* setting: start, end or the chart's right edge. Rules are in [STUDIES](../STUDIES.md#profile-layouts).

## Review: what was checked, by reading the code against the rules

| Area | Finding |
|---|---|
| Typed ranges: edges | `rangesLayout` gives `sessionLevels` a segment function: inside interval *j* is 2*j*+1, before it 2*j*. Keys only grow with time, so every range edge behaves exactly like a session boundary. Tape-built bars are split per trade; a history bar crossing an edge, or spanning a gap between combined ranges, is left out and counted in `unsplit`. A trade exactly at `to` is out. A history bar ending exactly at `to` is in, because its last observation is end − 1. Correct. |
| Typed ranges: bar selection | Bars from the last one starting before the first interval whose last observation reaches into it, through the last bar starting before the end. Correct; no bar holding an in-range trade is skipped. |
| Typed ranges: overlap and coverage | Overlapping ranges merge, and touching ranges `[a,b)+[b,c)` merge without an overlap note. Each range has its own coverage notes: before or partly before the loaded data, not reached, still open, no trades. Correct. |
| DST | Ranges are parsed by the composite panel's `parseRange`, which refuses skipped and repeated local times. A new test runs a range across the November change: edge times in CDT and CST, four bar types. |
| Chosen dates | `tradingDate` of each segment's open. With the RTH split, a date's overnight segment (17:00 CT the day before), regular hours and post-close all map to that date. Correct. **Defect:** with the RTH split, 50 dates can be 150 segments. `profileLayout` keeps only the newest 50, and its shortfall note never fires on an excess, so the oldest segments were dropped without a note. |
| Visible bars | Kept: bars whose centre is in `[0, W]`, where centre = `W − (rightIndex − i)·spacing − spacing/2`. That gives `lo = ⌈R − (W − sp/2)/sp⌉` and `hi = ⌊R + ½⌋`, which matches the code. A new test enumerates every bar at fractional scroll positions to confirm it. |
| Swing legs | `zigzag` pushes only confirmed pivots, and its state at bar *i* depends only on bars ≤ *i*, so it is causal. Pivot indices strictly increase, so every leg is non-empty. **Limit (documented, not changed):** a swing confirmed only by the still-forming newest bar can revert inside that bar. Example: the bar's first trade reverses 4 ticks, then its next trade makes a new high. This is the shared Zig Zag rule (a new extreme only extends the leg). The chart's Zig Zag study behaves the same way, so legs stay consistent with it. A leg is final once its confirming bar is complete. Legs depend on where the loaded data starts until the first confirmed swing. |
| Placement | Start and end geometry match STUDIES. **Defect:** right-edge profiles were hidden whenever their own bars scrolled out of the drawing range. A right-edge profile is not drawn at its bars, so this defeated the placement. |
| Replay / no future data | `desk-replay-causal` includes ranges (each and combined, across an outage hour) and swing legs. Dates reuse the session profiles that test already covers. The visible scope uses whole loaded bars only. |
| Missing / partial data | Bars without price detail are reported, never placed. The partial first session and partly loaded ranges are stated. Unknown-side volume is excluded from bid/ask/delta and stated. |

## Fixes made

1. `src/desk/profiles.ts` `datesLayout`: more than 50 chosen sessions keeps the newest 50. A warning now states the count and where the cut falls.
2. `src/desk/chart/chart.ts` `drawLayouts`: with right-edge placement, every profile is drawn (and hoverable) whatever the scroll position.
3. `docs/STUDIES.md`: the 50-session cut, right-edge drawing whatever the scroll position (overflow cut at the left edge), and the Zig Zag forming-bar limit. The new tests are listed.

## Tests added — `tests/desk-profile-scopes-review.test.mjs`

Expected values are worked by hand in the test comments or summed directly from the raw trades.

1. 20 dates with the RTH split are 60 segments. The newest 50 start at 2026-09-24 08:30 CT, and the cut note is exact. Combined, they equal the raw trades from that time on. One date combined equals its whole trading day.
2. A range `2026-10-30 15:00 → 2026-11-01 18:00` across CDT → CST, on 1- and 60-minute, tick and volume bars. The Sunday 17:00 and 17:59 CST trades are in; 18:00 CST is out. Trading dates 2026-10-30 and 2026-11-02 map to their sessions.
3. Swing legs on bars with a real high–low range (reversal 4): legs, POC, sides and totals by hand. Rows and the value area are checked against the raw trades.
4. The forming-bar reversal: a swing confirmed by a bar's first trade reverts when the same bar makes a new high.
5. Visible bars at six spacing and scroll positions, including fractional ones: first and last bar exact, rows equal the raw trades.
6. Right-edge placement with sessions A and B scrolled away: three boxes at the documented geometry. A's row hovers correctly (VAL, in value area, bid 5 · ask 3 · total 8 · Δ −2). End placement draws only C.

Mutation check: with fix 1 and fix 2 reverted, tests 1 and 6 fail (4/6 pass). With them, 6/6 pass.

## Checks run (Kevin's PC, offline)

- `npm run typecheck`: 0. `npm run build`: 0.
- Staging focused set (20 files) on current main with the package applied, before the review changes: 175/175.
- The same set plus the new file, after the changes: **181/181**.
- Full `npm test`: 576 tests, 566 pass. The 10 failures:
  - 9 pre-existing guarded legacy failures (S02, S03, H08, M06, M07).
  - `desk-replay-engine-lock`. It already fails on main: a280d71 added `clockZone` to `src/core/session.mjs`, a fingerprinted replay-engine source, without updating the recorded fingerprint. This branch touches no fingerprinted file.

No desk, bridge, R|Trader Pro, provider or credential action. No browser acceptance.

## Left open

- Browser, real-recording and live acceptance. Multi-session scopes are still unexercised on real data.
- Right-edge profiles:
  - More profiles than fit are cut at the plot's left edge. Five default sessions are 120 % of the width.
  - Their POC/VA lines run from their own bars (possibly off-screen) across the plot to the box. This is consistent with "across the profile's time span and its box", but it can be noisy.
- The forming-bar Zig Zag reversal. It could be avoided by confirming swings only on completed bars, but that changes the shared definition and would no longer match the chart's Zig Zag study.
- Ranges and swings are recomputed on every newest-bar change (no cache, no cost measurement).
- Not built: levels on these scopes, a fixed column, drag-picked ranges, imbalance/ratio variants, alerts.
- Separate from this batch: the replay-engine fingerprint lock fails on main (above).
