# fix/legibility-r6 — chart legibility from the round 6 screenshot reviews

October 24, 2026 · Claude Code cloud session · branch from main 4eab1a4 · **drawing only: no study output changed** (no `FLOW_STUDIES_VERSION` / `OWN_STUDIES_VERSION` / `BOOK_STUDIES_VERSION` / `REPLAY_ENGINE_VERSION` change). Every fix is checked with synthetic fake-canvas tests only. None of this is acceptance.

## What was reported

Two independent screenshot reviewers looked at the round 6 replays. They found 7 minor legibility items. Neither disagreed with any number.

## Changes, per item

1. **Mark labels over neighbouring candle bodies** (`mark-labels.ts`, `chart.ts` `drawLibMarks` / `drawMarkLabels` / `bodyBoxes`).
   - **The rule.** The visible bars' candle bodies (candles, body and footprint styles) are *soft* obstacles for mark and zone labels. A label is tried at these places, in order:
     1. its own place or one of its nudges, clear of every body;
     2. its place moved just past the bodies under it, outwards (at most `MAX_CLEAR` 48 px, with a leader line to its glyph);
     3. an alternative place, clear of the bodies.

     Only when none of these is free is the label placed as before, over a body. A body never causes a label to be left out. Value labels are not affected.
   - **Short text at narrow zoom.** An event mark's label can be wider than `COMPACT_SPAN` 1.28 × the bar spacing (then it would reach into a neighbour's body column). Such a label is drawn short as its glyph and its first value (`compactLabel`):
     - "▲ pace 3.3× (b 20.0/s, P 0.69)" becomes "▲ 3.3×".
     - "◇ slowdown 0.60×" becomes "◇ 0.60×".
     - A label with no leading glyph or no value stays whole (On Candle Stats "V 12 · Δ +4", Delta % "−38%").
   - **Full text.** Every mark's full text is in the bar's hover details and Inspector. `StudyAt.marks` is rendered as "marks: …" by `inspectionHtml`.
   - **Glyphs keep their full size.** Glyph boxes are obstacles with a `GLYPH_CLEAR` 1 px margin, so no chip comes nearer than 1 px. The glyphs are still drawn last at 10 × 8 px.
   - Documented in `docs/STUDIES.md#mark-glyphs`.
2. **Price axis tags.**
   - The last-price tag stays at its price. A bid or ask tag that would overlap a tag already placed is moved a whole tag height (16 px) away from it: the ask up, the bid down. A 4 × 2 px notch marks its own price on the axis edge.
   - The round 4 countdown placement uses the drawn tag positions, so it stays clear. With the bid moved, the countdown goes under the bid tag.
   - The crosshair's price label is still drawn on top (overlay canvas). When it covers the last-price tag, that tag is drawn again just beside it: on its price's side, or on the other side at the plot's edge.
   - Inspection hooks: `axisTags.at` gives each tag's price y; `overlay.dataset.crosshairLast` gives where the copy was drawn.
3. **Drawing labels** (`drawDrawings` → `drawingLabel`). Fib and fan levels, measure, reward / risk, horizontal-line price, volume-profile box total and text notes are now queued. They are drawn in the final label pass (`drawMarkLabels`), after the candles and overlays and before the study glyphs, each on a 0.94 chip of the chart colour at the same position as before. They are never moved or left out. Inspection hook: `drawingLabels`. The parallel channel draws no text, so it has nothing to change.
4. **TD Pace lower pane** (`drawLibPane`, `paneStatusText`).
   - The status line names its values: "I −1.08 · P −0.17 · rate 18.00 · baseline 16.60" (`PANE_VALUE_NAMES`, the study's own outputs I / P / r / b). Other studies keep "a / b / c".
   - The status chip is now opaque (0.94, was 0.82), so the intensity line no longer shows through it.
   - The two unexplained right-axis readouts were the second scale's hi / lo (round 4 #1). Each axis readout now carries its scale's caption:
     - "I 2.40" / "I −5.64" in the axis colour (the intensity scale);
     - "rate 78.4" / "rate 8.8" in the rate line's colour (the second scale).
   - Captions appear only when a second scale is in use.
5. **Time axis.** A time label whose right edge would pass the plot's right edge + 2 px is left out, so it does not reach the "1m · CME time" caption that starts at + 4. Inspection hook: `timeLabels`.
6. **Label chips over wicks.** All queued labels (mark, zone, value, drawing) and the pane status line use `LABEL_CHIP_ALPHA` 0.94 (was 0.82), so a wick under a TD Wall label flush with the plot edge shows at only 6 %. The GEX level labels (call / put wall, flip; right-aligned, previously without a background) now have the same chip.
7. **E20 strip** (`drawRegimeStrip`). Each cell state now has its own style:
   - **"no data":** diagonal hatch strokes (textDim 0.65) on an almost clear cell (0.06).
   - **warming:** plain mid grey (textDim 0.3).
   - **provisional classified minute:** its class colour at 0.35.
   - **current classified minute:** its class colour at 0.85.

   `docs/HEATMAP.md#regime` is updated.

## Checks run

- **New tests.** `tests/desk-look-defects.test.mjs` has 9 new tests (round 6 #1 ×4, #2, #3, #4, #5, #6) and `tests/desk-regime-current.test.mjs` has 1 (#7). Expected positions are worked by hand in their comments:
  - compactLabel;
  - a wide label moved two lines up, clear of the neighbour bodies, with a leader; past `MAX_CLEAR` it keeps its old place and is not hidden;
  - TD Pace short labels at 40 px and full labels at 200 px, plus the full text in `studiesAt` / `inspectionHtml`;
  - GLYPH_CLEAR;
  - stacked bid / ask / last tags with notches, the countdown under the moved bid, and the crosshair's last-price copy;
  - fib / measure labels after every candle on chips;
  - TD Pace named values, the opaque chip and the axis captions;
  - the time label left out at the caption and shown once scrolled;
  - the wall chip drawn after the crossing wick;
  - the three distinct strip styles.
- **Updated round 4 tests.**
  - The chip alpha is now 0.94.
  - The TD Pace label test now expects short labels at 40 px.
  - In the TD Reload ended-band test, the label beside the band may move off a body.
  - In the countdown test, the bid tag is now stacked, so the countdown is 6 px lower.
- `npm run typecheck` and `npm run build` pass. `npm test`: 1512 tests, 1500 pass; the 12 failures are the known guarded ones (S02×2, S03×2, H08×2, M06, M07×2, A05×3).

## Limits / residuals

- A label is kept off **bodies only**, not wicks (a wick is 1 px and the chip is opaque).
- In a strong trend where neighbour bodies reach more than 48 px past the label's place, the label still covers them, as before.
- The extra places a label tries take room in the label space, so in a crowded frame another label may now be left out where it was not before. Priorities are unchanged.
- The short-label rule follows the bar spacing, not the chip's actual overlap. A short label is used even when the neighbours' bodies happen to be far away.
- The value names live in the chart (`PANE_VALUE_NAMES`, TD Pace only). Other multi-output pane studies keep "a / b / c".
- **Desk check** (needs a replay on Kevin's PC; not done here):
  - TD Pace / Delta % labels at ~59 px a bar around 11:36–11:40;
  - the ask one tick from the last price, and the crosshair over the last price;
  - a fib drawing over candles;
  - the TD Pace pane status line and axis;
  - the time axis at the right edge;
  - wall labels at the right edge;
  - the E20 strip across a gap and its warm-up.
