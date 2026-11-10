# Tape, big trades and order-flow signal controls (step 6a)

Rules for F10.01 (time and sales), F10.02/F10.03 (big-trade bubbles: modes, filters, styling, hover; raw versus grouped prints), F10.05 (tape speed, burst context, previous-print placement), the E17 absorption and E18 stop-run controls and the Big Trades tool. Version `TAPEFLOW_VERSION 2` (`src/core/tapeflow.mjs`; 2 = order grouping by aggressor order id, [DEFINITIONS R1](DEFINITIONS.md#td-order-grouping), batch `feat/residuals-tape-dom2`). Conventions are [DEFINITIONS](DEFINITIONS.md#conventions) C2–C8 and the [F10.05 default](DEFINITIONS.md#f10-05); this page states how they apply. Branch report: [handoff](../archive/process-2026-11/docs/handoff/2026-10-21-tape-step6a.md).

<a id="data"></a>
## What the browser holds per print

The Time & Sales panel and the chart read the market store's tape (`src/core/tape.mjs`): **placement time** (µs), price tick, size, aggressor side (buy / sell / none), flags (back-filled history, condition trade, late, cancelled, corrected, uncertain), a late print's own **source time** (`lateSource`) and a corrected print's original values (`originals`).

<a id="limits"></a>**Order ids (since `fix/server-residuals` and `feat/residuals-tape-dom2`).** The browser also holds each print's aggressor order id, passive order id, receive time and condition text where the feed supplied them, for the newest 50,000 prints per market (`tape.meta`). So:
- an aggressive order = consecutive prints with a known side and the same **aggressor order id**; a print without an id falls back to the same **source time** and side and joins only other id-less prints ([DEFINITIONS R1](DEFINITIONS.md#td-order-grouping)). Every order row, the bubbles' status and the DOM Big Trades footer say which rule was used;
- the Time & Sales detail line shows the order's TD execution structure (single / block / sweep, levels, passive orders filled; [R2](DEFINITIONS.md#td-execution-structure)). F10.04's four order-linked classes stay in the licensed-data appendix;
- prints older than the kept 50,000 (or from a feed without ids) group by time and side, as before.

<a id="times"></a>
## Times: source and placement (previous-print placement)

- **Source time** = the print's own exchange time. **Placement time** = where the desk put it: a late print (source time earlier than the previous print's) is placed at the previous print's time, so it lands in the bar that was open when it arrived (its bar coordinate, [LIVE_PROTOCOL](LIVE_PROTOCOL.md#five-different-times-g1-s7)).
- Grouping (orders, windows) uses **source time**; bar coordinate, windows of speeds and the bubble's x position use **placement time** ("late prints count at their bar coordinate").
- Time & Sales: time column = source time (default), placement time, or both; a late row is flagged `LATE` and its detail says "placed at hh:mm:ss.mmm (previous print)". Times in exchange time by default (setting: computer / UTC).

<a id="time-and-sales"></a>
## Time & Sales (F10.01)

- **Rows**, newest first. *Grouped* (default): aggressive orders as above (the header counts orders by id and by time + side); price = the order's furthest price, `↕n` = ticks spanned, `(n)` = prints. *Raw*: every print. A print without a side is never grouped.
- **Columns:** time, price, size, side (BUY / SELL / —), flags `HIST` back-filled, `COND` condition trade, `LATE`, `CXL` cancelled, `COR` corrected, `?` uncertain correction. Click a row for its detail line: row indices, source and placement time, prints and price range, a corrected print's original price × size × side, the order ids / receive time / condition text, and the grouping rule with the execution structure.
- **Corrections:** a cancelled print counts for nothing. Raw view lists it struck through with its original size (option: hide); the grouped view never lists it. A corrected print shows its corrected values and `COR`.
- **Filters:** minimum and maximum size (of the row: order or print), sides (buy / sell / none), condition trades, back-filled rows, hide cancelled, *Big trades only* (rows ≥ the highlight size; also hides cancelled). Highlight size: rows ≥ it are shaded and bold.
- **Keys** ([SHORTCUTS](SHORTCUTS.md)): Space pause / catch up, End catch up, ↓ / ↑ scroll back / forward, G grouped / raw, B big trades only, O filters, ? the list.
- **Pause and catch-up:** Pause freezes the view at the tape length when pressed; data keeps arriving and the header counts "n new print(s)". Wheel down scrolls back through the *filtered* rows (pauses first); wheel up scrolls toward the pause point. Catch up (→| button, or Pause again) returns to the newest rows. A resnapshot (correction, history insert) keeps the paused position where it still exists.
- **Display under load:** the view redraws at most once per animation frame and always from the data; no print is dropped. When more prints arrived since the previous redraw than rows fit, the header says "n prints since last redraw (display coalesced, none dropped)".

<a id="speed"></a>
## Tape speed in the header (F10.05)

Instant speed per [DEFINITIONS Speed of Tape (Instant)](DEFINITIONS.md#speed-of-tape): units with placement time in (now − 1 s, now], per second, at the **data clock** (the newest placement time; in replay this only advances as lines are applied). Units (setting): prints, contracts (corrected sizes) or aggressive orders (first print of each order; prints without a side are not orders). A cancel removes a print's count once; a correction changes contracts, never the print count.
**Burst context:** the 95th percentile (nearest rank) of the instant value sampled every 250 ms of data time over the trailing 30 minutes, same session, never before the first print held. Fewer than 10 minutes of samples → "burst: warming up". `BURST` when the value is > 0 and ≥ that p95. The per-bar Speed of Tape histogram is the step-11a study (lower pane), not this batch.

<a id="bubbles"></a>
## Big-trade bubbles (F10.02, F10.03, Big Trades)

Chart menu → Big trades → *Big-trade settings…* (toolbar bubble button toggles them).
1. **Execution-size filter.** Prints with size < smallest or > largest (0 = no bound) are left out *before* grouping (they make no group and no reference value).
2. **Grouping** (raw versus grouped prints): *order* (default; aggressive orders by id, else time + side; `status.groupedBy` counts each), *raw* (each print) or *time window* — all prints, both sides, whose **source time** falls in the same epoch-aligned window of 10, 25, 50, 100 (default), 250, 500 or 1000 ms and the same trading session. Every choice divides a minute, so a window never crosses a minute or session start, and the grouping never depends on where a scan began.
3. **Mode (quantity q).** *Volume*: q = contracts, colour = side (mixed or none: neutral). *Delta*: q = |buy − sell|, colour = sign; unknown-side contracts are never in delta, and a group with no known side has no delta (no bubble, never 0). *Split*: q = contracts, drawn as a pie of buy / sell / no-side shares.
4. **Threshold.** *Manual*: q ≥ n. *Automatic* (C8): for a group placed in minute M, the reference set is the q of every completed group placed in minutes [M − 30, M) of the **same session**; threshold = max(floor 10, nearest-rank 99.5th percentile). Fewer than 100 reference groups → warming up (no bubble). Settings: percentile, trailing minutes, minimum sample, floor. Because the window ends before M, a bubble's threshold never uses its own or later data, and it is the same whatever part of the chart is in view (the scan starts at the minute boundary 30 minutes before the view).
5. **Visual-size filter.** Bubbles with q above a maximum (0 = none) are hidden (isolate a size band).
6. **Marker style.** Radius = 6 px × size × f(q ÷ the bubble's own threshold), f = √ (area ∝ size, default), linear or 1 + ln; clamped to smallest / largest radius (3 / 40 px). Fill opacity, outline width, size text; colours in Theme → Trades. Zoom and scrolling change positions only, never the set of bubbles or their radii.
7. **States.** A group that can still grow is provisional (dashed outline, half fill): an order whose source time equals the data clock and is the newest row; a window not yet ended at the data clock. It is never in a reference set.
8. **Hover.** Kind (print / order / window), provisional, exchange time to the millisecond, price or range with average, q (delta signed), contracts by side and no side, prints, the threshold and its basis ("auto 99.5th pct of n groups, trailing 30 min (same session) = x" or "manual ≥ n"), the execution filter, and late / corrected / uncertain / back-filled counts.
9. **Big Trades tool.** `bigTradesByPrice` sums the bubbles' own sides per price (a DOM / ladder column). The chart shows bubbles; showing the column in the DOM is the DOM batch's (`dom-panel.ts` is outside this lane).

The pre-6a `bigTrades` (studies.ts: visible-span 99.5th percentile, unknown-side prints grouped) is kept unchanged (existing tests use it); the chart no longer uses it.

<a id="signals"></a>
## E17 absorption and E18 stop-run controls

The desk server detects signals with fixed rules (`server/desk/signals.mjs`; SIGNAL_DEFAULTS: sweep ≥ 3 levels; absorption = traded ≥ max(25, 4 × the 99th percentile of aggressive order size so far) into one level within 10 s without trading through). Those parameters are part of the replay engine and its keyframe context, so changing them is a server change (engine version bump), not a display setting. The chart controls (Order-flow signals → *Absorption and stop-run controls…*) only **hide or fade** what was detected:
- **Absorption (E17):** minimum size, minimum prints, at least k × the detection threshold the signal records, and broken signals (price later traded through) faded (default), shown or hidden.
- **Sweeps and stop runs (E18) are separate controls.** Plain sweeps: toggle, minimum size, minimum levels. **Stop runs** (the Stop Spotter controls): own toggle, minimum size, minimum levels; labelled `STOP RUN?`. A stop run is *inferred*: a sweep that traded beyond the session high or low. Rithmic sends no stop-order flag, so a stop origin is never confirmed (C2: confirmed stops unavailable). The step-11a Stop Spotter study (pools, follow-through) is separate.

<a id="calibration"></a>
### E17 calibration plan (not run; needs Kevin's labelled examples)

1. **Data:** recorded CME sessions only (ES, NQ; at least 10 RTH sessions), split by session: first 70 % for tuning, last 30 % held out (as F15.04's split).
2. **Labels:** Kevin marks, on the replay, levels where aggressive volume met a resting level that held (price did not trade through within 60 s) and levels that broke; candidates are every level with ≥ 25 contracts traded into it within 10 s. Labelling is blind to the detector's output.
3. **Grid:** factor 2–8, floor 10–50, window 5–30 s (the engine's three parameters).
4. **Metrics:** precision and recall of "absorption" against "held" labels; broken-within-60 s rate of emitted signals; signals per hour.
5. **Pass:** on the held-out sessions, precision ≥ 0.6 at recall ≥ 0.4, and the chosen parameters' precision within 0.1 of the tuning sessions'. A pass changes SIGNAL_DEFAULTS in a server batch with an engine-version bump; until then E17 stays "own rule, not calibrated".

<a id="replay"></a>
## Replay (C5) and corrections (C6)

Every value above is a function of the tape a window holds; a replay window holds only lines received at or before the replay clock, and the data clock comes only from applied lines. Automatic thresholds and burst percentiles use earlier data only; provisional groups are excluded from references. `tests/desk-replay-causal.test.mjs` compares bubbles (three settings), tape rows and speeds from a replay paused at C with a recording cut at C, at five clocks. Corrections arrive as resnapshots (a new tape): bubbles, rows and speed indexes are rebuilt from the corrected tape.
