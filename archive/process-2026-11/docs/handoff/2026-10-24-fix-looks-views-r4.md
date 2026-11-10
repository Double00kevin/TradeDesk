# fix/looks-views-r4 — looks harness views after the third screenshot review (October 24, 2026)

Branch `fix/looks-views-r4` from main d6337ca. Harness only (`scripts/acceptance/checks/looks.mjs`, `scripts/acceptance/lib/expect.mjs`, tests); no `src/` or `server/` change. Container checks only — **not acceptance**: the screenshots that count come from Kevin's desk run on the recording.

Review: round 3, 2026-10-23 replay, target 11:58 CT.

## Changes (per review item)

1. **E18 Stop Spotter — which chart supplies the pools.** The desk took swing pools from a 5-minute ESZ6 chart linked in the same group: by DEFINITIONS R12 the first chart of the market in the link group, in workspace order. The harness had assumed 1-minute pools. The look now reads every panel of the workspace first and puts its 1-minute chart and the MBO panel in a link group no open panel uses (`freeLinkGroup`; failing that, a group with no chart of the primary). After setup it reads the group back the way the desk does (`linkedCharts` = mbo-panel `linkedChartSpecs`) and computes the expected pools from that first chart's time bars. If some other chart came first, the expected pools follow that chart's bars and the numbers say so. looks.md names the chart that supplies the pools, why that group was chosen, and the panel's own pools note as read from the page.
2. **E08 TD Pace — fewer bars, room for labels.** The view is a 1-minute chart at `paceSpacing` (≥ 40 px per bar, about 25 bars ending at the target). Marks sit on the bar that contains the event time, so the timeframe only spreads them out. The look reads the desk's own label count (canvas `marklabels_*`: placed / left out). If the desk still leaves labels out, the same window is split into two screenshots at twice the width: `looks-E08-pace-1-newer.png` (End) and `-2-older.png` (panned back; they overlap by a few bars and never leave a gap). Each screenshot lists exactly the expected events on its bars (`paceViewLines`) and the desk's label counts.
3. **E04 swing hover — the newest bar at the right edge.** The look no longer pans to the leg's end. It presses End and sets the spacing so that the completed leg's first bar through the newest bar fit (`swingSpacing`, 3–14 px). That keeps the developing leg in view. If the leg cannot fit even at 3 px, looks.md says so.
4. **Confluence — the hovered bar is the bar the numbers describe.** The pointer now sits on the newest bar, at the strongest band's price (or the close), on every confluence chart. Before, it sat 2 bars back. looks.md states which bar is hovered.
5. **F07.01 — every drawn level in view.** `drawingPriceRange` collects every anchor, the projection levels up to 261.8 %, the channel's second line and the ray / fan rays at the right edge. The price axis is fitted to that range before the screenshot. looks.md prints the range and whether the plot holds it.
6. **ua-tracker — the axis is no longer compressed.** `uaFrame` keeps the levels whose line touches the view and that are priced within 4 ticks of the bars in view. The axis is fitted to those levels plus the bars in view, ± 2 ticks. An open level far away no longer stretches the axis. Such levels are listed as outside the frame. The look also widens the bars, so fewer bars are in view, until the frame gives ≥ 8 px per tick. `fitPrice` itself was rewritten (`priceFitStep`): it now zooms **in** as well as out (wheel over the price axis anchored at the range's middle, to about 1.4 × the range), then centres the range with ↑ / ↓. The old version could only zoom out, which is why the axis stayed compressed. Every look that frames prices uses it: F13.03 / E10 / F13.05 framing, text, confluence, dom-important, F07.01.
7. **dom-important — the expected levels in view.** The chart's price axis is fitted to all expected levels ± 3 ticks. The DOM, whose row height is fixed, is centred on the window of its rows that holds the most levels (`domWindow`). looks.md lists which expected levels each view shows, and for the DOM which ones are outside its rows.
8. **F13.03 text — one reading to judge, the right phase name.** `tradingPhase` gains `post`: inside the session after the RTH close, up to the session close. For CME equity index futures that is 15:00–16:00 CT, the Globex "Post" segment of docs/SESSIONS.md (calendar-sessions preset `cme-globex`). For US stocks it is post-market; for Eurex 17:30–22:00 Berlin. `overnight` now means before the RTH open only. `post` ranks with `overnight`, so picks are unchanged. The framed view's phase is now taken from the framed item and the replay clock: a 15:02 clock reads "post-RTH session segment", not "overnight". The day scan's pick is written only as *where* to look: side, price, start and phase, without its synthetic-sampling counts or end (`scanLocated`). A new line says that the day scan only locates the band and the page-column reading is what to judge. The "framed" line says which reading it is.

## Checks actually run (container; synthetic fixture — not acceptance)

- `node --check` on looks.mjs and expect.mjs.
- `node --test tests/acceptance-looks.test.mjs tests/acceptance-fullday.test.mjs`: 22 + 7 pass. New or changed tests:
  - tradingPhase edges: 14:59:59 rth, 15:00 / 15:02 / 15:59:59 post, NYMEX 14:00 post, Eurex 18:00 post, Sunday / weekday evening overnight.
  - framedPhase: an RTH band with the replay at 15:02 → post.
  - scanLocated: no counts or end in the text.
  - freeLinkGroup / linkedCharts / specText.
  - Stop Spotter pools from 1-minute vs 5-minute bars: a "swing high" entry only with the 1-minute bars.
  - paceSpacing, swingSpacing.
  - priceFitStep converging on a model of the chart's wheel / arrow behaviour: zoom in, zoom out for a 261.8 % level, a range off the plot.
  - drawingPriceRange, uaFrame, domWindow.
  - The full-day guard caught two `Math.min(...ticks)` spreads; they are replaced by loops.
- `run.mjs --suite looks --looks F07.01,E04,E08,E18,confluence,ua-tracker,dom-important,F13.03 --source sim --headless`. This ran against a scratch hub from this branch on a synthetic fixture: `make-fixture` 3 instruments + prev day, `flow-fixture`, `book-fixture`, port 8797. Result `{ PASS: 22, LOOK: 8 }`, LOOKS-RESTORE PASS. Screenshots viewed:
  - F07.01: 261.8 % at 6497.25 inside the axis.
  - E04: newest bar 11:57 at the right edge, developing leg box in view, tooltip = harness note.
  - E08: overview 71 px per bar, the desk placed 74 labels and left out 19, so it was split into 148 px halves 11:44–11:53 and the newer one.
  - E18: group red; panel note "Swing-point pools from the linked chart's 1m bars".
  - Confluence: crosshair on the 11:57 bar.
  - dom-important: 11 of 11 levels on the chart and in the 48-row DOM.
  - F13.03: framed line marked as the page reading; the scan line carries no counts.
  - ua-tracker, re-run after the frame change: bars and the 6489.00 open level at 35 px per tick.
- `npm run build`, then `npm test`: 1471 tests, 1459 pass, 12 fail — exactly the known guarded failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

## Limits

- Not run on the desk. The E18 group choice, E08 label counts and price fitting are only proven on the container fixture. Real ES / NQ ranges on 2026-10-23 decide whether ua-tracker reaches 8 px per tick within 80 px bars; looks.md prints the px per tick it got.
- E08: with the real density, both halves may still leave labels out at twice the width. looks.md prints the desk's counts per screenshot. A third split is not made.
- Observation for the PM, not changed (desk drawing): on the fixture, UA-T draws the open low 6489.00 slightly below that price's axis label.

## Desk checklist

1. `node scripts\acceptance\run.mjs --channel chrome --suite looks --day 2026-10-23 --looks E18,E08,E04,confluence,F07.01,ua-tracker,dom-important,F13.03`.
2. E18: the "Swing pools from" line names the look's own 1m chart as the only one in its group, and the panel note says 1m bars.
3. E08: the desk's left-out count is 0 on the judged screenshot(s); every listed glyph is on the picture.
4. E04: the newest bar is at the right edge. Confluence: the pointer is on the bar the numbers name. F07.01: every level is in view.
5. ua-tracker: lines are distinguishable (px per tick printed). dom-important: the listed in-view levels match both views.
6. F13.03: a 15:00–16:00 CT clock reads "post-RTH session segment"; the band appears once with counts (the page reading).
