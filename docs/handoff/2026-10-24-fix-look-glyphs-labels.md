# fix/look-glyphs-labels — TD Pace bar glyphs; mark / band labels inside the plot and over the candles

October 24, 2026 · Claude Code cloud session · branch from main cacf00d · **desk drawing only; no study calculation, no replay engine change (`REPLAY_ENGINE_VERSION` and `FLOW_STUDIES_VERSION` unchanged).** TD Pace's slowdown / exhaustion marks gain a drawing field (`glyph`); every value and label is as before.

Review being answered: an independent reviewer of the October 24 desk screenshots (follow-up to [fix/look-defects](2026-10-24-fix-look-defects.md)).

## Per item

| # | Item | Verdict | Cause | Fix | Test |
|---|---|---|---|---|---|
| 1 | TD Pace slowdown / exhaustion look like accelerations when their label is hidden | **defect** | `drawLibMarks` drew every `_marks` entry as a ▲ / ▼ triangle; ◇ / ✕ were only in the label text. DEFINITIONS#td-pace "Drawn": "▲/▼ acceleration, ◇ slowdown, ✕ exhaustion" | `src/core/ownflow.mjs` `tdPaceStudy`: slowdown marks carry `glyph: 'diamond'`, exhaustion `glyph: 'cross'`. `src/desk/chart/mark-labels.ts` `markShape` / `markPaths`: the bar glyph is the mark's own glyph (◇ outlined, ✕ two strokes; dashed while provisional), else the ▲ / ▼ triangle. Glyphs on one side of one bar stack 12 px apart (slowdown and exhaustion share a bar). `studyMarks()` hook reports the glyph. `src/desk/chart/revisions.ts`: the glyph is part of a mark's C6 identity and is kept on a withdrawn mark | "glyph shapes…", "TD Pace on the chart: the slowdown is a ◇ and the exhaustion a ✕…" (real study on the DEFINITIONS validation tape, labels off: one ▲ under, ◇ 8 px over the high, ✕ 20 px over it), "corrections (C6) keep a mark's glyph…"; step11a registration test asserts the glyph field |
| 2a | TD Wall band labels cut by the price axis ("bid wall 579 · absorbed 0% · p…") | **defect** | Zone labels started at the band's left edge + 2 px with no right bound; a band starting near the newest bar ran under the axis (clipped) | `fitLabelX`: a label is kept inside the plot — a mark's label that would cross the axis goes on the other side of its glyph; a zone's label shifts left to end 2 px inside; never left of the plot. `LabelSpace` (bounded) keeps nudged boxes inside the plot's height | "label x inside the plot…" (unit), "labels stay inside the plot…" (chart: a 51-character wall label from the newest bar drawn whole, ending at 832 of 834 px; every label inside) |
| 2b | Delta % "−38%" hidden under the next candle | **defect** | Labels are drawn in the studies' over-layer after the candles, but in the candle's own colour with no background, so over the next candle's body they did not read (and bubbles / signals / markers / drawings drawn later could cover them) | Placed labels are queued (`LabelSpace.queue`) and drawn by `drawMarkLabels` at the end of the price plot (after the candles and every overlay, before the plot clip ends), each on a chart-colour background (82 %) | chart test: bar 2's body drawn before the "-50%" label that sits over it (x and y inside the body); a background `fillRect` right before each label covers its text; every label after every candle op of the plot |
| 2c | TD Wall label read "absorbed 0" without "%" | **not a format defect** | `tdWallStudy` always writes `absorbed <n>%` (`pct`); the "%" was lost to clipping (2a) or a candle (2b) | none beyond 2a / 2b. Format: "bid wall 260 · absorbed 8% · pulled (MBP) · thr 200" — absorbed ratio as a percent and the end state (DEFINITIONS#td-wall) | "TD Wall label: the absorbed ratio as a percent and the end state" (real `computeStudy('tdwall')` on the DEFINITIONS "pulled" variant; passes on the base too) |

The existing chart test "labels of library marks never overlap…" asserted the newest bar's label at x(29) + 7 = 837 — outside the 834 px plot (invisible on the desk). It now expects the flipped place 773 (left of the glyph) and every label inside the plot.

Docs: [STUDIES.md#mark-glyphs](../STUDIES.md#mark-glyphs) updated in place.

## Checks run

- `node --test tests/desk-look-defects.test.mjs tests/desk-own-studies-step11a.test.mjs`: 34/34 pass. Against the unfixed source (src reverted, new tests kept) 5 of the look tests fail (glyph shapes, label fit, TD Pace glyphs on the chart, labels inside / over candles, and the updated newest-label place); the wall-label format test passes (format already right).
- `npm run typecheck` clean; `npm run build` ok.
- `npm test`: 1456 tests, 1443 pass, 13 fail — the 12 known guarded failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3) plus `desk-backfill-equivalence` "full-scale days … far under the budget" (a timing budget; the run shared a 2-core box with two other test runs), which passes alone.

## Limits

- Offline evidence only (fake canvas recording draw calls); no desk screenshot taken. Desk checklist below.
- A label wider than the plot starts at the left edge and is still clipped on the right (no truncation added).
- The label background is the chart colour at 82 % opacity: the candle under it shows faintly.

## Desk checklist (2026-10-12 replay, 11:58 CT)

1. TD Pace on ESZ6 1-min, zoomed out until labels hide: slowdowns are ◇ and exhaustions ✕ on the bar (accelerations ▲ / ▼); a bar with both shows ◇ nearest the bar, ✕ above it.
2. TD Wall: a band starting near the newest bar shows its whole label ("… · absorbed n% · pulled …") left of the price axis.
3. Delta % Highlight: the label of a bar next to a taller candle reads on its dark background over that candle.
