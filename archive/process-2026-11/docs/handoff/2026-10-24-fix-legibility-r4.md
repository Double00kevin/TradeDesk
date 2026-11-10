# fix/legibility-r4 — chart / axis legibility from the round 4 screenshot reviews

October 24, 2026 · Claude Code cloud session · branch from main a02de0e · **drawing only: no study output changed** (no `FLOW_STUDIES_VERSION` / `OWN_STUDIES_VERSION` / `BOOK_STUDIES_VERSION` / `REPLAY_ENGINE_VERSION` change). The fixes are checked with synthetic fake-canvas tests only. They are not acceptance.

## What was reported

Two independent screenshot reviewers looked at the round 4 replays (2026-10-23, 2026-10-12). They found 12 drawing and legibility defects. None of them contradicts a number.

## Changes, per item

1. **TD Pace pane scale** (`chart.ts` `drawLibPane`). A pane study with a histogram plus guide levels gets its own scale for the histogram, the guides, and any line that fits within that range (TD Pace: intensity, the ±2 / ±0.75 accel and slow guides, and pressure). This applies when the other lines would squeeze the histogram below a third of the pane. Those lines (TD Pace rate and baseline) then use a second scale over the same height. Its hi / lo appear on the axis in the first such line's colour, and each guide is named at its right end. Inspection hook: `paneScale_<id>`.
2. **Glyph contrast** (`drawLibMarks` `glyphOnBody`, `drawMarkLabels`). A glyph whose box lies over a candle body (its own bar's or a neighbour's; candles, body and footprint styles) is drawn on a plate of the chart colour (`GLYPH_PLATE_ALPHA` 0.92, 2 px margin). This comes before the existing halo outline, so a ▼ on a down candle reads as a filled ▼.
3. **TD Pace labels.**
   - A mark's label is now centred on its own bar, over its glyph (▼ ◇ ✕) or under it (▲).
   - When that place is taken, the label moves outwards by up to three lines, then tries beside the glyph (right, then left).
   - A label placed more than 3 px from its glyph gets a leader line to it.
   - The label space places labels by priority (`LABEL_PRIO`): value labels first, then event marks, then zone / level labels. So pressure / absorption level labels are the ones left out first.
   - A bar whose centre is outside the plot has no label.
4. **TD Wall off-axis / header.**
   - A zone whose band is off the price axis gets no label.
   - The label space has a header band (`LabelSpace` bounds `top`: `Chart.headerH()`, at least 18 px or the measured readout height + 6). No label is placed in it.
   - A band just under the header puts its label under the band.
5. **Ended TD Wall band.** Level bands (one price) are drawn by state:
   - **active:** fill 0.45, solid outline 0.9 (a tick-tall band without a weight: 0.2 and 0.7).
   - **ended:** fill 0.22, solid outline 0.55 (without a weight: 0.1 and 0.45), a 2 px end cap at its last bar.
   - **TD Wall candidate** (`weight` set, `filled`, still open): hollow, dashed 3/2 outline.
   - The thickness by peak (`wallBandPx`) is unchanged.
   - An ended band's label goes beside the band's end (else above or below it), never over the band.
6. **TD Reload ended band.** An ended level band is at least 10 px wide (`MIN_BAND_W`), and every un-weighted level band is at least 4 px tall (`MIN_BAND_H`). The label goes beside the band, as in item 5.
7. **Important Levels coincident labels.** Value labels (`valueLabel`) are now queued and placed with the mark labels. Lines at one price get a single label with their names joined, e.g. "Session high · ONH 7887.00". Nearby labels stack through the label space.
8. **Unfinished Auction Tracker** (built-in `uatracker`).
   - Each level is drawn at its tick's centre. Before, highs sat on the tick's top edge and lows on its bottom edge.
   - Highs are dashed 5/3 with a 4 px cap pointing up. Lows are dotted 1.5/2.5 with a cap pointing down.
   - Each level sits on a 3 px halo of the chart colour.
   - A short line (≤ 2.5 bars, repaired soon) is drawn at 0.6 opacity instead of 0.35, so it reads over a candle body.
   - Inspection hook: `ua_<id>`.
9. **Labels running into the next candle** (On Candle Stats, Delta % "−38 %", E08 levels): these all go through the same placement as items 3 and 5: centred on their own bar, kept inside the plot, on the label background pass.
10. **Price axis countdown.**
    - The countdown sits under the last-price tag and under any bid / ask tag touching the space below it. Near the plot's bottom it goes above them instead.
    - Grid prices under a tag or the countdown are no longer printed.
    - The countdown has an opaque chart-colour background.
    - Inspection hook: `axisTags`.
11. **Header / regime contrast** (`desk.css`). Each item of `.chart-readout` (OHLC, state, countdown, "Regime …") is on a chip of the chart colour (84 % opaque) with a stronger text shadow.
12. **Confluence label struck through.** Value labels sit just above their line (below it when that place is taken), on a background, so "Strongest confluence" is no longer struck through by its line.

Docs: `docs/STUDIES.md#mark-glyphs` (the label, band, pane-scale and `uatracker` rules) and `docs/CHART.md` (countdown placement).

## Checks run

- `tests/desk-look-defects.test.mjs`, 13 new tests (round 4 #1–#12). Expected values are worked by hand in the comments.
  - Pane scales and histogram bar height.
  - Glyph plate on a body, none in free space.
  - TD Pace labels centred at 40 px a bar, none hidden.
  - `LabelSpace` priority, leader lines, alternative places and the header band.
  - An event label keeps its place against six newer level labels.
  - No label for an off-axis wall; none in the header.
  - Band states (fill / outline / dash / end cap) and the ended label beside its band.
  - Reload minimum size.
  - Merged value labels above their lines, and Confluence's label above its line.
  - `uatracker` rows and halo.
  - Candle-stats labels on their own bars, none for a cut-off bar.
  - Countdown under the last-price tag and the bid tag, above them near the bottom, and grid prices clear of both.
  - The readout CSS chips.
- Three earlier tests in that file were updated to the new placement, and the old placement was itself defect 3: the label at glyph + 7 px over the next bar. The updated tests now assert the centred place and, in the obstacle test, a leader line. Their candle filter now leaves out glyph plates.
- `tests/desk-residuals-chart2.test.mjs` E10 thickness test: its ended (pulled) wall was drawn with `to: null`, which the new rule reads as a candidate (hollow). It is now passed as active (`filled: false`), and the 2.9 px thickness is unchanged.
- `npm run typecheck` and `npm run build` pass. `npm test`: 1491 tests, 1478 pass. The 13 failures are the 12 known guarded ones (S02×2, S03×2, H08×2, M06, M07×2, A05×3) plus the E10 test above, which was fixed after the run. The 37 chart test files were then re-run: 437 / 437 pass.

## Limits / residuals

- Value labels and mark labels share one space. A crowded right edge (many overlay lines) can push a mark label of the newest bar to its alternatives or leave it out. Value labels win, by design.
- Glyphs of two different studies on the same bar and side do not stack across studies; they still overlap as before. Labels never cover either.
- The header band is the readout's measured height, re-measured when its item count or the chart width changes. A readout that wraps differently at the same item count keeps the earlier height until then.
- `lib:tdunfinished` (the library Unfinished Auction) draws its levels as one-tick boxes coloured by side. It was already tick-centred and was not changed.
- Desk check (needs a replay on Kevin's PC; not done here):
  - E08 at ≥ 40 px a bar (11:46 ▼ label and its neighbours).
  - F13.05 walls near and off the axis.
  - E15 ended bands.
  - Important Levels at 7887.00.
  - UA-T repaired levels.
  - The heatmap readout.
  - The countdown under the last-price tag.
