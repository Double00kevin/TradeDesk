# Handoff — `feat/chart-residuals` (step 1–4 code residuals and chart wiring), October 22, 2026

Base: `main` 1a53d2f. Claude Code cloud session (scheduled run); offline only — no provider, login, account or data spending.
Rules written first in [CHART](../CHART.md) (bars, series, markers, drawings, inspection, workspace objects and the new
[options on the chart](../CHART.md#options-on-chart) and [adjusted history](../CHART.md#adjusted-history) sections),
[STUDIES](../STUDIES.md) (TPO, layouts, E04, Session Imbalance), [HEATMAP](../HEATMAP.md#regime), [OPTIONS](../OPTIONS.md) §15/§17
and [SESSIONS](../SESSIONS.md#corporate-actions). Synthetic tests and the minimal-DOM chart only: **nothing here is desk,
recording or live acceptance.** PROJECT.md not edited; no replay-engine source, `server/desk/*.mjs`, DOM/MBO panel,
`pattern.mjs`, `alerts.mjs` or `ownstudies.mjs` change (their exports are consumed).

## Visible outcome

- **Chart, Options gamma menu:** *TD Hedging Profile column* (price-pane side column: hedge change per grid price at the
  chart's prices, buy right / sell left, class background, neutral crossing, "est. · as of hh:mm"; hover with the full
  label) and *TD GEX Heatmap over the chart* (E28 tiles under the price series at projected strike prices, provisional
  bucket dashed, hover value / capture time / OI note; opacity setting).
- **Call/Put Volume pane:** draws the live Schwab near-ATM subset's per-minute flow when the gamma result has it (label
  "live near-ATM subset (N contracts, unsigned, per minute from hh:mm)"), else chain samples.
- **Session volume profiles, swing legs (E04):** the developing leg outlined dashed ("developing leg (provisional)"); the
  hover names each leg's swings with their confirming bars, its statistics and the developing leg's provisional revision.
  New setting *Developing POC / value area per bar* (visible bars, swing legs, single sessions and dates).
- **Session Imbalance (TD):** marks on the session / delta profile column's edge (buy rows right, sell left, stacked runs,
  "SI ±ratio").
- **History menu:** *Continuous series* (off / unadjusted / back / ratio; day / week / month charts of futures: roll marks
  "ESU6→ESZ6 +4.25", label in the readout) and *Corporate actions* (US stocks: splits by default, splits + dividends, off;
  the Sessions panel's table, re-applied within a second when edited).
- **TD Regime strip:** its own 7 px band under the price plot (never over bars), label in the readout, hover per minute;
  Heatmap → *TD Regime strip also without the heatmap*.
- **Bars:** point and figure **close method** (`4x3PFc1m`; boxes from completed 1-minute closes).
- **View → Series and footprint colours…:** per-element series colours (bodies, wicks, no-side bars, line) and footprint
  colours per cell part (bid / ask, POC, volume, text, imbalance marks).
- **Readout:** market halted / closed / pre-open from the exchange calendar with the exchange's mode ("market halted —
  Thanksgiving Day halt 12:00 (calendar)").
- **Inspector / hover details:** values of profile / level studies at the bar (developing POC / VA and untraded naked
  levels; the session profile holding the bar; IB; session levels; the HTF candle).
- **Profile columns:** *Column settings…* (session / visible / delta: value area 50–95 %, numbers auto / on / off).
- **Drawings → Drawing styles…:** style manager (list with defaults, rename, delete, default for a type). **Profile range
  tool** (VP↔): drag across bars → a typed range of the session profiles.
- **TPO:** scope *Chosen trading dates* (side by side or combined), *Last N* scrolled back with the mouse wheel, *Also
  naked TPO VAH / VAL*.

## Changes

| File | Change |
|---|---|
| `src/desk/chart/options-chart.ts` (new) | `chartHedging` (shared hedging calculation with the definition's defaults, projected to ticks, clock check), `hedgingBands`, `heatOverlayCells` (placement, blank buckets, no hindsight, unplaced count), `heatOverlayScale`, `optionVolumeSource`, `CHART_CHAIN_SELECTION`. |
| `src/desk/chart/adjust.ts` (new) | `adjustHistoryRows` (corporate actions on rows incl. VWAP / profile, ex-date ≤ clock date), `continuousRows`, `rollsToContract`, `continuousHistoryOf` (roll chain → daily rows ≤ clock → `buildContinuous` → rows). |
| `src/desk/chart/edge-marks.ts` (new) | `sessionImbalanceEdge` (the study's rows and rule for the newest segment). |
| `src/desk/chart/chart.ts` | Host hooks (`optionChain`, `gexHeat`, `marketState`, `corporateActions`, `continuousHistory`); hedging column, GEX overlay, regime band (`Layout.regime`, `regimeShown`, `regimeNow`, `drawRegimeStrip`), roll marks, session-imbalance edge, E04 outline / hover, developing layout levels (`developingOf`), level-study inspection (`levelStudyAt`), column settings (`readColumnSettings`), series / footprint palettes, history rows kept and rebuilt (`buildHistory`, corporate re-check once a second), Profile range drag (`pickedRange`, `chart-pick-range`), TPO dates / scroll offset, naked TPO VAH / VAL drawing, market state in the readout; `readChartView` normalises the new optional fields. |
| `src/desk/chart/types.ts` | Optional `seriesColors`, `gexHeat`, `continuous`, `corporate`, `regimeAlways`; column `settings`; column `hedging`. |
| `src/desk/chart/series.ts` | `seriesPalette`, `readSeriesColors`. |
| `src/desk/chart/study-defs.ts` | VP-LAY field *Developing POC / value area per bar*. |
| `src/desk/bars.ts` | P&F close method (spec, label, parse, builder). |
| `src/desk/footprint.ts` | `colors` per cell part (read / reported), `footprintPalette`, `FOOTPRINT_COLOR_PARTS`. |
| `src/desk/profiles.ts` | Optional `developing` setting; `developingWholeBars`. |
| `src/desk/tpo.ts` | Scope `dates` (+ `datesCombine`, `parseTpoDates`), `offset` for *Last N*, `nakedVa` and `tpoNakedPocs` VAH / VAL (`kind`). |
| `src/desk/panels/chart-panel.ts` | Hooks wired (chain / heatmap requests as the gamma panel makes them, polled from the draw; market state; corporate table; continuous via `continuousHistoryOf`), menus, *Column settings*, *Series and footprint colours*, *Drawing styles*, Profile range tool, TPO dialog fields, `4x3PFc1m`. |
| `src/desk/panels/drawing-tools.ts` | `styleList`, `renameStyle`, `deleteStyle`. |
| `tests/desk-chart-residuals.test.mjs` (new) | 21 tests (below). |
| `tests/desk-replay-causal.test.mjs` | Extended: P&F close-method columns, developing whole-bar levels and the session-imbalance edge in the no-future-data comparison, with a data-present check. |
| Docs | CHART, STUDIES, HEATMAP, OPTIONS, SESSIONS (rules above). |

## Checks actually run

- `npm run typecheck` — 0 errors. `npm run build` — succeeds (the existing chunk-size warning only).
- `node --test tests/desk-chart-residuals.test.mjs` — 21/21. `tests/desk-replay-causal.test.mjs` — 2/2 (with the extension).
- Full `npm test` (after `npm run build`, final code): **932 tests, 920 pass, 12 fail — exactly the known guarded-environment set** (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3). (Before the build, the three workspace-launch tests also fail on unmodified main in this container: they need `dist/`.)
- Hand-worked expected values (in the test comments): P&F close method (columns 10–15 / 8–13, the reversing close at 181 s,
  prefixes at 150 s and 120 s, incremental = whole); series and footprint colours on the draw calls; F19.02 visible column
  VA 70 % → 100–102, 95 % → 100–104; developing whole-bar levels [102, 104] / VAH [102, 104] / VAL [100, 102]; drag-picked
  range [09:00, 09:02); naked TPO VAH / VAL on the desk-tpo-step2 fixture (S2 106 / 105, S1 100 / 100 touched at bar 9);
  TPO chosen dates and *Last N* offsets (1 → S1, S2 with POC 105; 5 → clamped at 2); style manager; **E29 on the chart**
  (ratio 41.5: 101 → tick 16,766, +1,445.6 shares = 0.6967 futures, spot tick 16,600, crossing tick 16,887, classes equal to
  the shared calculation, column hover); **E28 overlay** (−141,750,000 at 4,500 → tick 18,000, half-gap cells, a blank
  bucket, captures after the clock left out, unplaced without ratio, hover); Call/Put Volume live flow vs chain samples
  (5 / 30 vs 7 / 2); **E04** (outline [4,4,12,10]; before b4 [2,3,13,7]; hover swings 3.50 → 1.75 with confirming bars);
  **Session Imbalance** (5001–5003 stacked buy, ratio 0.567073, equal to the study's own zones); **continuous series**
  (back +4: 104, 105, 106, 107; ratio 105 ÷ 101; refusal without a common bar; the chain ends at the chart's contract; nothing
  after the clock; the chart's bars, roll mark index and readout); **corporate actions** (2-for-1: 200 → 100, 1,000 →
  2,000, profile rows, factor 0.99, nothing before the ex-date's clock date; on a stock chart, re-adjusted when the table
  changes, off); market state in the readout; level-study inspection (dPOC 102, HTF 100 / 104 / 100 / 104); regime band
  geometry; the chart panel's wiring (chain / heatmap requested, column drawn, two dragged ranges appended).
- Reverted-change checks (each source file back to main 1a53d2f, the new test file run): `bars.ts` → 1 test fails (P&F close), `tpo.ts` → 2 (naked TPO VA, TPO dates / scroll), `chart/chart.ts` → 15, `footprint.ts` → 15 (the chart module no longer loads), `profiles.ts` → 15, `panels/drawing-tools.ts` → 2 (style manager, panel wiring); restored → 21/21.

## Residuals: addressed or left

| Row | Residual named in PROJECT / handoffs | Here |
|---|---|---|
| F06.01 | Provider corrections to history rows, complete-history coverage, real-data acceptance | Left: needs provider data / acceptance. |
| F06.02 | Provider IDs/semantics, oversized events on real data | Left: needs data. |
| F06.03 | P&F close-method variant | **Built.** Real-data / browser acceptance left. |
| F06.04 | Tick history beyond the session tape | Left: needs a provider download (data). |
| F06.05 | Per-element colour pickers | **Built.** |
| F06.06 | Halt detection beyond the market mode | **Built** for calendar halts / closes / pre-open (with the mode). A pause inferred from a silent tape: left (needs a definition from real data). |
| F06.07 | Browser / keyboard acceptance | Acceptance only. |
| F07.01, F07.04, F07.06, F07.07 | Browser / pointer / real-data acceptance | Acceptance only. |
| F07.02 | Style manager beyond the drawing dialog | **Built.** |
| F07.03 | Roll / back-adjusted transforms | Built by 10b (paste / import); acceptance left. |
| F07.05 | Study values for profile / level studies | **Built** (profile levels, session profiles, IB, session levels, HTF). TPO column values stay in its hover / dialog. |
| F09.01 | Windows / real / live conservation acceptance | Acceptance only. |
| F09.02 | Colour pickers per cell part; a filter for other studies | **Colours built.** "A filter for other studies": left — needs a definition of which studies and units (the bubbles have their own execution filter). |
| F09.03 | New options as alert / Pattern Builder inputs | Left: `alerts.mjs` / `pattern.mjs` are other lanes. |
| F09.04 | Drag-picked ranges; floating panel; developing levels on scopes | **Drag-picked ranges and developing levels (visible, swings, single sessions / dates) built.** Developing on composites / typed ranges not defined (stated). Floating panel: left (the composite panel and the fixed column exist; needs a design decision). |
| F09.05 | Developing levels on scopes / columns; naked levels for TPO composites; naked TPO VAH / VAL | **Developing on scopes and naked TPO VAH / VAL built.** Naked levels for TPO composites: left (a composite with the current session is never complete; custom-range composites not built). |
| F09.06 | Other sessions than newest N / a range; scrolling side by side; IB references / composites; alerts on IB; naked TPO VAH / VAL; holiday calendar | **Chosen dates, scrolling and naked VAH / VAL built.** IB on composites: not drawn by definition (no single opening window). Other IB extension references: need a definition. Alerts on IB: other lane. Calendar: 10b. |
| F09.07 | Pattern Builder / alert inputs for new rows | Left: other lanes. |
| F09.08 | Holiday / early-close calendar | Browser side built by 10b; the server-side resets stay with the engine lane. |
| F19.02 | Per-column settings beyond the dialogs | **Built** for the session / visible / delta columns (VA, numbers); book / HTF / GEX columns keep their own. |
| F19.04 | Shortcuts for non-chart panels | Left: other panels' files (outside this lane). |
| F19.05, F19.06 | Cross-window / clipboard acceptance | Acceptance only. |
| 11c | Hedging profile as a price-pane side column; GEX heatmap as a chart overlay | **Built.** |
| Schwab capabilities | Call/Put Volume pane from the live subset flow | **Built.** |
| 11b | E04 developing leg outline and hover statement; Session Imbalance profile-edge marks | **Built.** |
| 10b | Continuous series as a chart series; corporate actions in the main chart | **Built** (day / week / month continuous; splits / dividends; symbol changes not joined in the chart). |
| 6c | Regime strip placement in the chart | **Built** (own band, readout label, optional without the heatmap). |
| F08.x | Step 5 / 11 residuals in F08 rows | Not this batch (steps 5 / 11). |

## Limits

- The hedging column and the heatmap overlay use the definition's default selection and carry (r = q = 0), not the gamma
  panel's current choices; replay columns depend on captures at or before the clock (none before step 8a).
- The chain / heatmap requests are polled from the chart's draw (on a new gamma stamp, once a minute live, once per replay
  minute): a chart that does not redraw does not refetch.
- Continuous series: day / week / month charts only (daily rows); TradeDesk's default roll dates (the Sessions panel's
  volume rule is not offered here); ratio prices rounded to the tick grid for drawing.
- Corporate actions: splits / dividends from the user's table only; symbol changes are not joined in the chart; adjusted
  prices are rounded to the tick grid.
- Developing levels: not on composites or typed ranges. Naked levels for TPO composites, IB on composites and other IB
  extension references, a floating profile panel, a size filter for other studies and non-chart shortcuts remain.
- No Windows, browser, recording or live acceptance; no cost measurement (the hedging grid is computed once per chain, the
  overlay and edge marks per draw).

## Desk checklist (Claude; ≤ 10, the 2026-10-12 replay and live)

1. Live ES chart, Schwab connected: Profile columns → TD Hedging Profile: rows at ES prices, "est. · as of hh:mm", hover
   says shares and futures; values match the gamma panel's hedging view with its default selection.
2. Options gamma → TD GEX Heatmap over the chart: tiles at ES prices every 5 minutes, newest dashed; hover matches the
   gamma panel's heatmap tile.
3. Call/Put Volume pane on live ES: label "live near-ATM subset …" once the subset streams; values per minute.
4. 2026-10-12 replay, VP-LAY swing legs: the newest leg outlined dashed; hover on an older leg names its swings; step past
   a swing confirmation: the outline moves to the next leg.
5. Session Imbalance (TD) with the session column: edge marks at the study's stacked zone prices; "SI ±ratio" equals the
   study's lower-pane ratio.
6. Live ES 1D chart → History → Continuous series → back-adjusted: roll marks with differences; switching off returns the
   contract's own history.
7. A US stock 1D chart with a split entered in the Sessions panel: bars before the ex-date divided; deleting the row
   restores them within a second.
8. Heatmap on: the regime strip sits below the plot (not on candles); label in the readout; hover a minute.
9. 4x3PFc1m on the replay: columns change only at minute closes; Drawing styles… rename / delete; Column settings VA 95.
10. TPO → chosen dates and Last N scrolled back (wheel over the slices); naked TPO VAH / VAL lines.
