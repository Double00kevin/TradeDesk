# fix/confluence-status-pace-z — study status at one bar; glyphs drawn last and never under a label

October 24, 2026 · Claude Code cloud session · branch from main d6337ca · **desk drawing only; no study calculation, no replay engine change (`REPLAY_ENGINE_VERSION`, `OWN_STUDIES_VERSION` and `FLOW_STUDIES_VERSION` unchanged; replay-visible study values unchanged).**

Review being answered: the independent screenshot reviewer, round 3 (2026-10-23 replay).

## Per item

| # | Item | Verdict | Cause | Fix | Test |
|---|---|---|---|---|---|
| 1 | Confluence Identifier pane read "7677 / 2.00 / 0.00 / 0.00" at a newest bar with no band (count 0), and a "Strongest confluence …76.50" label stayed at the right edge from a band that had ended ~10:47 | **defect (drawing)** | The study output was right (price / score / confirmed null, count 0 at that bar). `drawLibPane` took each output's *latest non-null value in view separately*, so price / score / confirmed came from the band's last bar beside today's count; `drawLibOverlay`'s `valueLabel` did the same for the price line | One bar for every output: `paneStatusBar` — the keyboard bar cursor's bar when in view (pane only), else the newest bar in view at which the study has any value; each output read at that bar, "—" where it has none. Overlay value labels use the same bar (no label when the output has none there); a display-shifted line (Ichimoku) keeps its latest drawn value. Moving the pointer off / Escape after the cursor redraws | "Confluence Identifier pane: the status line reads one bar…" (real study on a one-session RTH tape: cluster score 4 at 30705 on bars 0–1, none after the IB → "— / — / 0 / —", hook `pane_cf` "\|\|0\|"; cursor on bar 1 → "7676.25 / 4 / 1 / 0.00"); "Confluence Identifier on the price pane: no 'Strongest confluence'…" (no label when the newest bar has no band; "Strongest confluence 7676.25" when it has one) |
| 2 | Confluence status price shown as an integer ("7675" for 7675.25) | **defect** | Pane values ≥ 1000 were printed `toFixed(0)` whatever their unit | Price-unit outputs (`isPriceUnit`: level, distance) in the instrument's `priceDecimals`; whole `count` outputs as integers; others unchanged | as above ("7676.25", score "4", count "1") |
| 3 | The plotted line ran through the pane's status text | **defect** | Text drawn over the lines with no background | `paneStatusText`: the library-study pane's status line on a chart-colour background (82 %), after the lines | pane test: a `fillRect` right before the status text covers it; every line stroke of the pane is drawn before it |
| 4 | TD Pace / lib glyphs (▲ ▼ ◇ ✕) hidden under candle bodies or label backgrounds | **defect** | Glyphs were drawn in the studies' over-layer: before bubbles, signals, markers, drawings and the labels' final pass, whose 82 % backgrounds could cover another mark's glyph (labels of an earlier study were placed before later studies' glyphs existed); a ▲ inside a candle body of its own colour (TD Pace's ▲ sits under the window's extreme, inside the bar) did not read | Glyphs are queued (`LabelSpace.glyph`) and drawn by `drawMarkLabels` after the labels, each first outlined in the chart colour (`GLYPH_HALO_ALPHA` 0.9). Labels are queued (`pending`) and placed only in the final pass after every glyph box of the frame is blocked (`placePending`), in the same order as before (study order, newest first) — LabelSpace's no-overlap rule now covers glyph boxes; `marklabels_<id>` counts come from that pass | "mark glyphs are drawn last…" (two Delta % studies; the second's ▼ on bar 2 under the first's "-50%" place → the label moves one line up; no label background intersects any glyph; every glyph op after every candle and label op; each glyph outlined first) |

Existing tests adjusted (geometry unchanged): `tests/desk-look-defects.test.mjs` glyph filters skip the outline stroke (`HALO`); "labels of library marks never overlap…" now expects the newest label one line (11 px) up — at its glyph's height it would lie over bar 28's ▼.

Docs: [STUDIES.md](../STUDIES.md) "Value labels" and [#mark-glyphs](../STUDIES.md#mark-glyphs) updated in place.

## Checks run

- `node --test tests/desk-look-defects.test.mjs`: 18/18 pass. Against the unfixed source (src stashed, new tests kept) the 3 new tests fail.
- `npm run typecheck` clean; `npm run build` ok.
- `npm test`: 1465 tests, 1453 pass, 12 fail — exactly the 12 known guarded failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3).

## Limits

- Offline evidence only (fake canvas recording draw calls); no desk screenshot taken.
- Pointer hover does not move a pane's status line (it would redraw the whole chart per bar); the hovered bar's values are in the hover details and the Inspector. The keyboard bar cursor does move it.
- At tight zoom more labels move or are left out than before (glyphs are obstacles); zoom in to see them (inspection hook `marklabels_<id>`).
- Other panes' title lines (volume, delta, options, Deep Delta) are unchanged.

## Desk checklist (2026-10-23 replay)

1. Confluence Identifier in a lower pane, newest bar after a band has ended: status "— / — / 0 / —", no "Strongest confluence" label at the right edge.
2. Same pane with a band at the newest bar: price with two decimals (e.g. 7676.25); the line does not run through the text.
3. TD Pace with labels on, on a busy stretch: every ▲ / ▼ / ◇ / ✕ visible over candles and labels; no label box over a glyph.
