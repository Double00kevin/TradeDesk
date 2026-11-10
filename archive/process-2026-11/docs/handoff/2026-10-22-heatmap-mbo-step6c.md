# Heatmap and MBO step 6c — `feat/heatmap-mbo-step6c`

October 22, 2026, Claude Code cloud session (scheduled run), branch from main 688f15d. Scope: F12.01–F12.04, F12.05 code parts, F13.01, F13.02 (before E19), F13.06, E14 labels. Rules written first in [docs/HEATMAP.md](../HEATMAP.md) (TradeDesk's own; the regime is E20 of [DEFINITIONS](../DEFINITIONS.md#td-liquidity-regime)). Offline tests and a container browser smoke only: nothing here was checked on the desk, on a real recording or live.

## Visible outcome

- **Heatmap settings** (Chart → Heatmap → Heatmap settings…, or right-click HEAT): palette (theme, thermal, mono, viridis-like, by side), log/sqrt/linear scale, automatic (percentile) or fixed saturation, value at a price (bid-else-ask, sum, larger, bid, ask), size filter that **hides** (still in the saturation) or **removes**, depth limit from each sample's best bid/ask, ticks per row, time resolution 250 ms / 2 s / 5 s / 15 s / 1 min buckets (max, mean or last).
- **Legend** on the plot: unit (resting contracts, displayed size), side rule, resolution/aggregation, the size that gets the top colour and how, filter effect, depth rule.
- **Coverage**: "no depth recorded" before the first sample, "no depth samples (gap)" for column gaps > 5 s, "stale book" for ≥ 5 s without book updates — shaded, never filled from a later snapshot; a dotted line where the 250 ms series begins.
- **TD Regime strip** along the bottom of the heatmap (E20: Stressed / Thin / Active / Thick / Normal; range-only Active / Quiet / Normal without a book), status label with the confirmed regime and the forming minute's provisional class.
- **Book speed / spread panes**: smoothing none / EMA / SMA (heatmap settings); bars containing a heat gap are empty and the smoothing restarts after them.
- **Liquidity added − removed pane**: added / removed at N ticks from the best bid/ask per 2 s sample, removals linked to same-side prints at that price ("removed by executions"), the rest "unknown cause"; cumulative series with session / none / anchor reset and half-life decay.
- **MBO panel → Signals**: each signal with an evidence badge (NATIVE / INFERRED / UNCLASSIFIED), click for model id and version, rule, inputs, evidence, size history as known, invalidation and limitations; filter by evidence class; this session's cumulative iceberg and stop-run totals (iceberg "unavailable" without MBO).

## Changes

- `server/desk/signals.mjs` (engine source, minimal): `SIGNAL_RULES_VERSION` 2; iceberg detail gains `basis` (native / unclassified, sticky once native), `overfill`, `refills`, `readds`; sweep detail gains `grouping` (order-id / time-side); per-order `readds` counter. Detection, times and sizes unchanged.
- `server/desk/keyframes.mjs`: **REPLAY_ENGINE_VERSION 8** (`2d6b1f6f…803f`). Why: signal details and the saved order state gain fields, so the replay state digest differs from v7 although the same signals fire at the same times; v7 keyframes must not be resumed into v8 state. `src/core/heatmap.mjs` unchanged.
- New: `src/core/heat-view.mjs` (settings reader, palettes, projection, aggregation, scale, legend, coverage), `src/core/regime.mjs` (TD Regime, gap detection, smoothing), `src/core/heat-flow.mjs` (added/removed, attribution, bars with reset/decay), `src/core/signal-models.mjs` (model registry, per-signal evidence, cumulative iceberg/stop ledger), `src/desk/chart/heat-derived.ts` (per-market shared trackers, palette LUTs).
- `src/desk/chart/chart.ts`: heatmap drawing (`drawHeat`, new `drawHeatDecor`), speed/spread smoothing (`heatSmoothed`), `liqflow` pane (`liquidityFlow`), heat settings normalised in `readChartView`. Small supporting edits outside the listed lane: `src/desk/chart/types.ts` (heatmap settings type, `liqflow` pane), `src/desk/panels/chart-panel.ts` (Heatmap menu, `heatDialog`, pane menu entry), `src/desk/desk.css` (MBO signal list styles).
- `src/desk/panels/mbo-panel.ts`: signals inspection, evidence filter, cumulative totals.
- Docs: `docs/HEATMAP.md` (rules), this report, one STATUS bullet. PROJECT.md not edited.

## Checks actually run (cloud container, Linux, Node 22.22)

- `tests/desk-heatmap-step6c.test.mjs` — 14 tests (regime and flow also applied in frame-sized pieces: same result), hand-worked values through the real paths: the DEFINITIONS E20 validation sequence (minute 30 d 0.45, u 2.5 → Stressed candidate; confirmed at the end of minute 31; kept through Normal minute 32; warm-up 10 minutes); column-gap and stale-book gaps (no-data minute, medians restart); session restart; **incremental = fresh** and **prefix at C = full run up to C** at three positions including inside the provisional minute; range-only mode; near-mid depth; EMA/SMA with gaps; projection (depth 2, rows of 2, side rules, hide vs remove), scale (sat 99, log level of 9 = 128), legend text, settings reader; 250 ms → 1 s aggregation through the real `HeatSeries` encoder (max 30, mean 15, last 20); coverage intervals; flow attribution (added 25, removed 30, executed 12, unknown 18; unknown-side and cancelled prints excluded), gaps, decay 10 → 15, session and anchor reset; **E14 labels through the real `Market` path** (refill in place native, over-fill native, re-add unclassified, no passive id → no iceberg); sweep grouping and inferred stop runs; E19 example (iceberg cum 40 → 20, stop −120, as-of excludes later growth, unavailable without MBO); real `Market` heat columns → flow (−12 executed, +20, +5, −18 unknown) and prefix equality.
- With `server/desk/signals.mjs` reverted to main, the two label tests fail (checked).
- `tests/desk-replay-engine-lock.test.mjs` passes with v8; `tests/desk-replay-causal.test.mjs` passes.
- `npm run typecheck`: 0 errors. `npm run build`: ok.
- Full `npm test` (after the build): 840 tests, 828 pass; the 12 failures are the known guarded-environment ones (S02 ×2, S03 ×2, H08 ×2, A05 ×3, M06, M07 ×2). The engine lock (v8) and `desk-replay-causal` pass. (Untouched main before any build failed the same 12 plus the 3 launcher tests that need `dist/`.)
- Container browser smoke (headless Chromium 1194, isolated hub on 127.0.0.1:8799 with its own desk runtime, simulator only): heatmap chart and MBO panel on simulated ESZ6 — legend lines present, 681 cells drawn, coverage "no depth recorded" before the hub start, regime "warming up"; a second chart with thermal palette, 15 s mean buckets, depth 10, 2-tick rows, size filter removing < 50, EMA speed pane and liquidity pane drew without page errors; MBO signals listed iceberg NATIVE / absorption INFERRED with model `td-iceberg` v2, the open detail showed rule, evidence ("filled beyond its displayed peak", "2 refills in place"), size history 2 → 4 and limitations. Synthetic data: not acceptance.

## Limits

- Heat columns do not record which levels are MBP and which MBO (server merge rule; `market.mjs` is another lane). No MBO-only historical projection.
- Cancel attribution is not supported by the heat data: removal not linked to a print is "unknown cause"; within one 2 s sample only net change is visible; print source time and heat sample time are on different clocks (exchange vs data clock), so attribution at an interval edge can shift by the feed latency.
- Liquidity flow uses the 2 s coarse series only (whole session); the 250 ms series is not used for flow.
- The regime runs on 2 s columns; the TD Liquidity Tracker (E20's other output) is left to `feat/own-studies-step11a`. Regime strip only on the chart (DOM header is another lane). A late print still counts in its completed minute's range (pure-function rule).
- Synthetic (new-id) icebergs are not detected; native evidence still relies on our reading of CME order-id behaviour; detectors remain unvalidated. Signals are not revised by trade corrections, so E19 correction rebooking and its lower pane remain for E19.
- F12.05: shared trackers and rebuild on reset are code only; Windows multi-window, real-recording and P02 acceptance remain.
- Book-update speed `e` = 0 for 5 s is treated as stale; a very quiet book could be marked stale.
- Cost (Node, synthetic worst case — 41,400 coarse columns of 800 levels all changing every sample, 1.24 M prints): applying a full session took 1.36 s for the regime and 2.38 s for the flow tracker, so the browser applies at most 1,000 columns per frame (≈ 40–80 ms per call in that case) and shows "reading the session…" until done; each regime evaluation then took 27–36 ms and runs at most once a second per market. Not measured in a browser or on real data; budgets belong to the final acceptance wave.

## Desk checklist (2026-10-12 replay, ≤ 10 items)

1. ESZ6 replay paused around 10:30 CT: heatmap chart shows the legend; saturation value changes with contrast.
2. Heatmap settings: thermal palette, depth 10, rows of 2 → only levels near the inside drawn, rows twice as tall.
3. Size filter ≥ 200 hidden vs removed: the legend says which; saturation changes only with "removed".
4. Seek to 08:25 (before RTH data if the recording starts later): "no depth recorded" / gap shading where the recording has none.
5. After 10+ minutes of replay: regime strip cells appear; the label shows a confirmed regime; seek back and forward gives the same strip.
6. Book speed pane with EMA 4: smooth line, empty bars at any shaded gap.
7. Liquidity added − removed pane: bars and inspection hook values; executed + unknown = removed for each bar.
8. MBO panel on ESZ6 (recorded MBO): icebergs badged NATIVE / UNCLASSIFIED, sweeps' grouping shown, stop runs "inferred"; click shows model v2 and limitations.
9. Cumulative iceberg / stop totals reset at the session start.
10. Two charts of ESZ6 (main + pop-out): same regime strip; closing one does not change the other.
