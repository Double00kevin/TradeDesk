# Final acceptance matrix

Generated from `scripts/acceptance/matrix.mjs` (`node scripts/acceptance/matrix.mjs --write`); edit that file, not this one. Every Complete row of [PROJECT](../PROJECT.md#full-feature-checklist) outside the [licensed-data appendix](../PROJECT.md#appendix--requires-licensed-data-outside-complete) — F06.01–F19.08, the E records and the additional retained capabilities — with its automated check(s) and/or one manual step, the data it needs and how it passes. Budgets: [DEFINITIONS](DEFINITIONS.md#budgets). Commands: [RUNBOOK](../RUNBOOK.md#final-acceptance).

**Results produced in the container or from the synthetic fixture are harness checks, never acceptance.** Acceptance is a run on Kevin's desk against the 2026-10-12 recording, a live RTH session and Schwab, each report labelled `desk`.

Data: *rec 2026-10-12* = replay of the 12-instrument recording (default target 11:58:00 CT); *live RTH* = live Rithmic 08:30–15:00 CT with recording on; *Schwab* = TradeDesk's own Schwab connection (stocks / ETFs, chains); *user CSV / files* = Kevin's own files; *none* = no market data.

## Automated checks

Checks marked `--suite charts` run with `node scripts/acceptance/run.mjs --suite charts` (after the base checks, through the desk's real UI; `--two-at "<Chicago time>"` chooses the two-session target, default the run's); `node scripts/acceptance/run.mjs --print-expected charts` prints the expected values its remaining manual steps need.

| Check | Script | What is compared (expected side from `scripts/acceptance/lib/recording.mjs` + `expect.mjs`, never desk code) |
|---|---|---|
| `RP-CLOCK` | run.mjs | every replay market in the browser is at the seek target (store replay position clock = target) |
| `RP-TAPE` | run.mjs | each instrument's browser tape (all rows: time, price, size, side) = the tape re-derived from the recording files (order-independent digest, counts, volume, buy, sell) |
| `RP-SESSION` | run.mjs | session volume, buy, sell, trades, open, high, low, last per instrument = independent session totals (session from the 17:00 CT open) |
| `CH-TIMEBARS` | run.mjs | 5-minute bars: last bar start and the statistics grid (volume, delta, trades, orders, buy, sell, no-side, delta high / low) of the visible tape bars = independent bars |
| `CH-TICKBARS` | run.mjs | trade-count bars (500 T): volume and trades of the visible tape bars = independent bars (no trade split) |
| `CH-VOLBARS` | run.mjs | volume bars (1,000 V): volume and trades of the visible tape bars = independent bars (crossing trade kept whole) |
| `CH-PROFILE` | run.mjs | session volume profile column: total, POC, VAH, VAL (70 %, pairs rule, lower-price POC tie) = independent profile |
| `CH-CVD` | run.mjs | CVD lower pane: value at the newest bar = session buy − sell |
| `CH-FOOTPRINT` | run.mjs | footprint cells (sell / buy / no side per price) of every visible tape bar = independent cells |
| `CH-TPO` | run.mjs | TPO column (30 min, ETH): periods, prices, TPO count, value area = independent observed-price TPO profile |
| `DOM-BBO` | run.mjs | DOM draws the best bid / ask = the last recorded best bid / offer at the target |
| `DOM-VWAP` | run.mjs | DOM session VWAP (when drawn) = Σ price·size ÷ Σ size of the session |
| `TAPE-NEWEST` | run.mjs | Time & Sales drew the newest tape row; last price = the last recorded print |
| `WS-POPOUT` | run.mjs | three panels popped out keep drawing in their own windows; returned to the main window they draw again |
| `HARNESS-RESTORE` | run.mjs | after the run the desk's watch list and saved replays equal those before it (harness integrity, not a PROJECT row) |
| `A11Y-NAMES` | run.mjs --suite charts | chart / DOM / Time & Sales regions are named "<symbol> · <what> — <KEY>, replay <group>, data ready"; the plot's name gives bar type, style and bar count; the keyboard bar cursor (Shift+End, Shift+←) reads the newest bars' OHLC, volume and delta = independent 5 m bars |
| `CH-LIBPIN` | run.mjs --suite charts | chart library pinned at lightweight-charts 5.2.0 in package.json and package-lock (no automatic version change; F03 stays a recorded decision) |
| `CH-RANGE` | run.mjs --suite charts | 8R range bars (Bar type menu, Fit all, Export → Visible bars as CSV): start, OHLC, volume, trades of every exported bar = independent range bars |
| `CH-RENKO` | run.mjs --suite charts | 4Rk Renko bricks (CSV): brick open / close levels, volume, trades (empty bricks: no prices, 0 volume) = independent bricks; the forming brick's close is its open (docs/CHART.md#bars) |
| `CH-VOLBAR` | run.mjs --suite charts | 8/4VB vol bars (CSV): start, OHLC, volume, trades = independent target / reversal bars |
| `CH-PNF` | run.mjs --suite charts | 4x3PF point-and-figure columns (CSV): start, box-edge OHLC, volume, trades = independent columns |
| `CH-PRECISION` | run.mjs --suite charts | History → Tick data only: no shaded history band, every exported bar from the tape = independent 5 m bars; tape bars identical in minute mode; minute history (when present) inside the band |
| `CH-SERIES` | run.mjs --suite charts | Chart style line / candles / bars / body / hidden, colour by delta, width by volume: statistics grid, CVD pane and readout identical in every mode; each mode draws a different image |
| `CH-MARKERS` | run.mjs --suite charts | paused replay: readout bar state and countdown = bar end − replay clock, unchanged 3 s later; price line = last print; prev-close readout (tape-only: "not loaded") |
| `CH-HOVER` | run.mjs --suite charts | the 11:55 bar (3 min before the target) through the keyboard bar cursor and the pointer: OHLC, volume, buy / sell / no side, delta, trades, orders, duration, as-of, largest print, session VWAP = independent; tooltip text matches |
| `DRAW-TYPES` | run.mjs --suite charts | each of the 14 drawing tools placed with the pointer: anchors on bar starts and whole ticks; Fibonacci / projection / fan / channel levels from the anchors; Ctrl+Z / Ctrl+Y exact; ↑ / Shift+↑ / → nudges; delete all and undo |
| `DRAW-BOX` | run.mjs --suite charts | volume-profile box over 11:00–11:50 (58 → 8 min before the target): total, POC and every row = the recording's trades in the box |
| `DRAW-STYLE` | run.mjs --suite charts | drawing dialog: colour / width saved as a named style, applied to another drawing (values copied); the style deleted again |
| `DRAW-COPY` | run.mjs --suite charts | 3 drawings copied ESZ6 → ESZ6 (identical, new ids); to another instrument: the keep-prices question (declined: nothing; accepted: same prices); export file (format, version, prices) and import (replace) identical |
| `DRAW-RR` | run.mjs --suite charts | reward / risk drawing: side, risk / reward ticks, ratio, which of target / stop traded first and when = the recording's prints after the entry bar |
| `CH-CROSSHAIR` | run.mjs --suite charts | link group (link chip): hovering one ESZ6 chart draws the linked time and price on the other ESZ6 chart, time only on another instrument; the group Inspector follows the hovered bar; Alt-drag zoom fills the plot with the box's bars and prices |
| `CH-HTF` | run.mjs --suite charts | HTF 30 m vertical, newest 3, prior extended (Studies dialog): settings saved; the HTF candle of hovered bars = independent 30 m bars |
| `STUDY-INSTANCES` | run.mjs --suite charts | two VWAP instances (menu) renamed, one hidden, reordered, a moving average moved to a lower pane (Studies dialog): saved as set, both = session VWAP, in the workspace file, one off leaves the other unchanged |
| `STUDY-INPUTS` | run.mjs --suite charts | moving average of volume (lower pane) and of the session VWAP study's output = independent SMA of those inputs |
| `STUDY-REGISTER` | run.mjs --suite charts | SMA 20, RSI 14, Bollinger 20/2, Donchian 20, Williams %R 14, Momentum 10, ROC 10: newest values = independent formulas (docs/STUDIES.md, TA-Lib definitions) |
| `STUDY-VWAP` | run.mjs --suite charts | session VWAP (menu) and anchored VWAP from 09:00 (toolbar tool, click the bar): value and ±1σ at the 11:55 bar = Σp·v ÷ Σv and the volume-weighted σ |
| `STUDY-DEEPDELTA` | run.mjs --suite charts | Deep Delta four size ranges, volume and aggregated-order units: newest bar per range (delta, unknown) = the bar's prints filtered by size |
| `STUDY-CONTEXT` | run.mjs --suite charts | Swing Point 3/3 confirmed high / low, Speed of Tape 60 s prints / contracts per second at the newest bars = independent; Gap Detector unknown without a prior session |
| `STUDY-OWN` | run.mjs --suite charts | TD Effort (effort, z, direction), TD Pace & Pressure (r, P at the bar's last evaluated second) and TD ORP opening range at the newest bars = DEFINITIONS F08.06 / F08.07 from the prints |
| `FP-GROUP` | run.mjs --suite charts | footprint 4-tick rows with size filter ≥ 10 (prints, then aggressive orders; chart Settings): every visible bar's cells and shown / total disclosure = raw prints; unfiltered rows conserve volume |
| `FP-IMBALANCE` | run.mjs --suite charts | imbalances ratio 3, minimum 5, diagonal, stacked 3 over 11:00–11:50: buy / sell rows and stacked runs per bar = independent rule |
| `PROF-KINDS` | run.mjs --suite charts | VP-LAY composite (fixed column) and visible-range profile: POC, VAH, VAL (and total) = the recording's trades |
| `PROF-LEVELS` | run.mjs --suite charts | Profile levels developing POC / VAH / VAL at 10:00 (118 min before the target) and at the newest bar = the session's trades so far |
| `TPO-IB` | run.mjs --suite charts | RTH TPO (30 min) with its IB (2 periods) and the Initial Balance study (RTH 60): TPO prices, count, periods, VA (POC when untied), IB high / low = the recording |
| `STATS-COT` | run.mjs --suite charts | statistics grid COT H / L and COT % H / L, from the first and from the last print at the extreme: every visible bar = raw prints |
| `RESET-SEGMENTS` | run.mjs --suite charts | Session reset RTH split and custom 09:00–11:00: the grid's session volume / delta restart at each segment = bars summed by segment |
| `ALERT-DRAWING` | run.mjs --suite charts | horizontal line → Alert… (crosses, re-arm 0, once, replay opt-in), replay played at 60×: fires once, at the first crossing print (time, price) of the recording, REPLAY-marked, with its toast |
| `CHARTS-RESTORE` | run.mjs --suite charts | after the chart suite: none of its panels, alert rules or styles left; the replay back at the target (harness integrity, not a PROJECT row) |
| `BUD-FRAME` | budgets.mjs | frame time per visible window p95 ≤ 16.7 ms, p99 ≤ 33 ms; long tasks > 200 ms ≤ 1 per 10 min (12/6/3 workload) |
| `BUD-INPUT` | budgets.mjs | input latency (key / pointer → next painted frame, Event Timing API) p95 ≤ 50 ms, p99 ≤ 100 ms |
| `BUD-DATALAT` | budgets.mjs | live data latency (print receive time → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms |
| `BUD-BHEAP` | budgets.mjs | browser JS heap: main window ≤ 1 GB, each child ≤ 512 MB |
| `BUD-HUB` | budgets.mjs | hub post-GC heap ≤ 2.0 GB, RSS ≤ 3 GB; no event-loop stall > 1 s |
| `BUD-SEEK-COLD` | budgets.mjs | cold first seek, full day: ≤ 60 s to state, ≤ 90 s with browser delivery |
| `BUD-SEEK-CKPT` | budgets.mjs | seek in a range already replayed ≤ 15 s |
| `BUD-SEEK-KF` | budgets.mjs | keyframe seek ≤ 2 s |
| `BUD-SEEK-FWD` | budgets.mjs | forward seek with delivery to the 12/6/3 workload (warmed) ≤ 20 s |
| `BUD-REOPEN-EXACT` | budgets.mjs | exact reopen with its checkpoint (after a desk restart) ≤ 10 s |
| `BUD-REOPEN-COLD` | budgets.mjs | cold reopen (no checkpoint, no keyframe; after a desk restart) ≤ 60 s to state, ≤ 90 s delivered |
| `END-RUN` | endurance.mjs | 6.5 h RTH run on the 12/6/3 workload: every budget above sampled each minute; memory growth hour 1 → end (hub post-GC ≤ 10 % or ≤ 200 MB; browser ≤ 15 %) |
| `PL-REPLAY-CONTROLS` | platform.mjs | Replay panel (its own controls): open the 12 instruments for the day, Go to the target, +10 s, Next 5-min bar, speed 10×, play, pause — the primary's tape equals the recording at every resulting clock; speed reported as replay ÷ wall seconds (≤ 10) |
| `PL-REPLAY-SYNC` | platform.mjs | after play / pause every replay market is at the one clock and each tape equals the recording there; an Unlinked chart from a Replay row is panned / zoomed without moving the clock or any linked panel |
| `PL-SEEK-SUPERSEDE` | platform.mjs | Go to a time two hours into the day, then at once Go to the target: the clock ends exactly at the newer target and the tape equals the recording there |
| `PL-PATTERN-RULE` | platform.mjs | Pattern Builder editor (its selects / inputs): AND[ close > SMA(close, 20), OR[ volume > V, trades > T ] ] (V, T = 40th percentile of the day's 5-min bars), saved: the saved rule tree equals what was built, no validation problems |
| `PL-PATTERN-STATS` | platform.mjs | Run on 5-min bars (long, exit after 3, every bar, session tape) and Export report (JSON): every hit (bar time, ticks), count, total, win rate, complete bars and exit-pending = the harness's own evaluation of the rule on the recording's bars (last bar forming); hit markers on a chart = hit count |
| `PL-PATTERN-COSTS` | platform.mjs | the same run with costs qty 2, fee 2.10 / side, slippage 1 tick, touch, delay 0: each hit's costed status, filled quantity, net ticks, fees and value, and the totals = docs/BACKTEST.md's simulated order re-derived on the recording's bars (volume at the order price from the footprint) |
| `PL-JOURNAL-IMPORT` | platform.mjs | Journal (only when empty before the run): harness CSV (worked example A + one NQZ6 round trip) imported twice with the R|Trader Pro preset through the file input and preview: 6 fills / 0 problems, then 0 new / 6 already there |
| `PL-JOURNAL-REVIEW` | platform.mjs | Review dialog: tags, note and a PNG screenshot saved on the NQZ6 trade; its Replay opens the Rithmic recording of NQZ6 from entry − 2 min to exit + 2 min |
| `PL-JOURNAL-LEDGER` | platform.mjs | ESZ6 only: FIFO and average cost — realized 200.00, day nets 989.50 / −802.10 vs 789.50 / −602.10, day drawdown 802.10 vs 602.10, round trip net 187.40 (docs/JOURNAL.md worked example A, hand-derived) |
| `PL-JOURNAL-HYPO` | platform.mjs | Hypothetical ▾ → New reward/risk scenario 6500 / 6490 / 6530, fee 2.10: R:R 3.00, net R:R 2.97, risk 504.20, reward 1,495.80, break-even 25.2 % (docs/JOURNAL.md#scenario); saved hypothetical, fills unchanged; the PL-PATTERN-STATS report imported as a hypothetical backtest book |
| `PL-JOURNAL-EXPORT` | platform.mjs | Export ▾ Trades (CSV) / Everything (JSON): 2 trades, nets 187.40 and 198.00, tags; Delete review with a wrong word keeps it, with DELETE removes it; Delete everything empties the journal |
| `PL-PICKER` | platform.mjs | Instrument picker (offline source): 'NQ' is classified as a product and Select refuses it (chart unchanged); 'NQZ6' resolves exactly; Contracts… NQ lists NQZ6 with last trade 2026-12-18 (third Friday, harness rule) |
| `PL-REGISTRY` | platform.mjs | Picker ⓘ details of ZNZ6, 6JZ6, ESZ6: tick, tick value, point value and currency = CME Group specifications held by the harness (ZN 1/64 = $15.625, 6J 0.0000005 = $6.25, ES 0.25 = $12.50); ZN notation 32nds |
| `PL-OVERLAY` | platform.mjs | Chart → Overlay symbol… (picker) on the primary 5-min chart, % change: anchor bar, factor (chart close ÷ overlay price at the anchor) and the latest % changes = the harness's own bars and prints (DEFINITIONS H6) |
| `PL-SESSIONS` | platform.mjs | Sessions panel on the replay at the target: trade date, session 17:00 CT → 16:00 CT, RTH 08:30–15:00 CT, clock, and the CME Globex preset segments (Asia / London / US regular / Post) = the harness's weekday table |
| `PL-MARKET-STATE` | platform.mjs | market state at the replay clock in the Sessions panel, Session stats and the status-bar chip = the harness's CME equity schedule (open · regular in RTH) |
| `PL-ROLLS` | platform.mjs | Sessions panel roll calendar for the primary (default 8 calendar days, then '5 business days'): expiry (third Friday) and roll date → next contract for three quarters = the harness's rule |
| `PL-WORKSPACE` | platform.mjs | chart + DOM (popped out) + tape: Window → Save workspace as…, pop-out closed, page reloaded, Window → Open workspace…: same panel ids / kinds / markets, pop-out reopened, dragged sizes restored, chart draws, file version 3 (the named file is removed at restore) |
| `PL-PANES` | platform.mjs | drag the session profile column's left edge 40 px and the CVD pane's top edge 50 px (found by their resize cursor): width +40 px (40–400) and height +50 px ÷ chart height (5–60 %) in the chart's saved settings |
| `PL-CONFIG-OBJECTS` | platform.mjs | Save as chart template… → { format tradedesk.templates, version, items } without drawings; Load chart template → Merge onto a new chart adds its column / pane; a theme saved by name is active after reload; the named workspace reads back as version 3 |
| `PL-PRESETS` | platform.mjs | preset slots P1–P7 (built-in option presets) each on a fresh chart: on changes its part, off restores the chart's settings (compared by meaning); a template slot in toggle mode applies and restores |
| `PL-THEME` | platform.mjs | Options → Skin / theme → High Contrast → Set as default: main window and a popped-out DOM carry High Contrast (--chartBg #000000, --text #ffffff, --panelBg #000000) and the chart canvas background is #000000 |
| `PL-EXPORT` | platform.mjs | Chart → Export → Visible bars as CSV: every tick-tape bar's OHLC, volume, buy, sell, no side and trades = the harness's 5-min bars; Save image (PNG) width = chart canvas; Copy image puts a PNG on the clipboard |
| `PL-TOOL` | platform.mjs | Options → Manage runtime tools… installs the harness's probe tool (API 2, quote channel, trusted); a Runtime tool panel runs it on the primary (quote last = the recording's last print); Remove → the panel says not installed (stored versions deleted at restore) |
| `PL-KEYS` | platform.mjs | Ctrl+F6, Ctrl+F6, Ctrl+Shift+F6 move the active panel along the workspace order (wrapping); store versions, tapes and every panel's market unchanged |
| `PL-PRECISION` | platform.mjs | treasury and currency futures of the replay: Session stats Last and every DOM price cell = the price written by the harness's rule (ZN 112'16.5 32nds; 6J 7 decimals); tick / point value = CME specs |
| `PL-A11Y` | platform.mjs | each Session stats panel's accessible name = title — KEY, replay <group>, data ready |
| `PL-SCANNER` | platform.mjs | Scanner, List… = the replay's 12 instruments, sorted by Volume (▼): every volume and the order = session volumes re-derived from the recording |
| `PL-CORRELATION` | platform.mjs | Correlation panel (30 min, 1 min, log, forward-fill) fed by the Scanner's ⇄: ρ (2 decimals) and n of primary × NQ = the harness's sampling and Pearson on the recording (docs/SCANNER.md#correlation) |
| `PL-DIAGNOSTICS` | platform.mjs | Diagnostics panel: a row for every panel (by id), workspace file version 3, server link connected, every source; Copy report (clipboard JSON) lists the same panels |
| `PL-COVERAGE` | platform.mjs | Replay panel coverage notes for every instrument of the day (UTC): recording start / end, stretches ≥ 2 min without a message, hours not recorded, damaged segments, GAP count = the harness's own reading of the files |
| `PL-DAY-COVERAGE` | platform.mjs | a replay of the primary for the target's whole session (17:00 CT → 16:00 CT): its notes equal the files, and the files cover the session (start ≤ 1 min after the open, end ≤ 5 min before the close, no stretch ≥ 2 min, no hour, damage) |
| `PLL-WATCHLIST` | platform-live.mjs | Watchlist (live): each row's Last and Volume = today's recording at the moment read (± 3 s receive time); equity futures: days to expiry and the ≤ 8-day roll warning = the harness's third-Friday rule |
| `PLL-SCANNER` | platform-live.mjs | Scanner (desk markets, live) sorted by Volume ▼: order descending, volumes = recording (± 3 s), contract title names the expiry, Data codes present |
| `PLL-SEARCH` | platform-live.mjs | picker on the live source, Contracts… NQ → Listed contracts: NQZ6 with expiry 2026-12-18 (read-only reference lookup) |
| `PLL-CAPS` | platform-live.mjs | instrument details from the Scanner for each live source: capability header names the source; every desk feature not enabled gives its reason |
| `PLL-ADD` | platform-live.mjs | a non-ES/NQ product (default COMEX:HGZ6) chosen in a chart's picker and opened in a DOM: data arrives, DOM draws; removed from the watch list at restore |
| `PLL-MARKET-STATE` | platform-live.mjs | status-bar chips of live CME equity-index markets = the harness's weekday schedule at this moment |
| `END-LOSS` | endurance.mjs | zero recorder write failures (dropped durable trades) and zero heartbeat-lost bridge exits over the run |
| `FL-TAPE-RAW` | run.mjs --suite flow | Time & Sales set to raw prints and a minimum size in its settings dialog: the rows drawn (time, price, size, side) = the newest recorded prints of at least that size |
| `FL-TAPE-DETAIL` | run.mjs --suite flow | Time & Sales: a click on the newest row opens its detail line, which names the print's aggressor and passive order ids as recorded |
| `FL-TAPE-SCROLL` | run.mjs --suite flow | Time & Sales ↓ key with the size filter on: view pauses and scrolls back 3 rows per press through the filtered rows = the filtered recorded prints after the skipped rows; End catches up |
| `FL-TAPE-SPEED` | run.mjs --suite flow | Time & Sales header instant speed (prints, then contracts chosen in the dialog) = recorded prints / contracts placed in the last 1 s before the newest print |
| `FL-BUBBLES-MANUAL` | run.mjs --suite flow | Chart big-trade bubbles set in their dialog to one per print, volume, manual minimum: bubbles drawn = recorded prints at or above it from the first visible minute |
| `FL-BUBBLES-AUTO` | run.mjs --suite flow | Same with the automatic threshold (99.5th nearest-rank pct of the trailing 30 min, same session, floor 10, 100 groups minimum): bubbles drawn = independent count |
| `FL-DOM-SPREAD` | run.mjs --suite flow | DOM spread (ticks, state) and the BBO it is taken from = the recorded best bid / offer at the target |
| `FL-DOM-MBP` | run.mjs --suite flow | DOM book source switched with B to MBP only: every visible bid / ask cell = the market-by-price book rebuilt from QI / Q lines (beyond its range: not covered) |
| `FL-DOM-MBO` | run.mjs --suite flow | B again (MBO only): every visible bid / ask cell = the market-by-order level totals rebuilt from D lines |
| `FL-DOM-MINORDER` | run.mjs --suite flow | Book dialog minimum order size 5 (MBO): every visible bid / ask cell = Σ size of the recorded resting orders ≥ 5 at that price |
| `FL-DOM-COLUMNS` | run.mjs --suite flow | DOM column moved (header menu), width changed and a column hidden (Columns dialog); after save and a page reload the DOM draws the same columns and widths |
| `FL-DOM-PROFILES` | run.mjs --suite flow | Two DOM profiles (session; since reset) from the Profiles dialog; the reset profile reset from its header menu: it shows nothing, the session one = the independent session volume per price |
| `FL-DOM-CONTEXT` | run.mjs --suite flow | DOM context line: last, open (provider OP of the session, else first trade), prior close (dated settlement, else previous-session trade), session volume and trades = the recording |
| `FL-DOM-RECENTER` | run.mjs --suite flow | Wheel on the ladder turns follow off and scrolls; C recentres: follow on, last price row inside the middle half |
| `FL-HEAT-BAND` | run.mjs --suite flow | Heatmap chart: the newest heat column (time on the 250 ms grid) holds, at every MBP level within ±10 ticks of the best prices, the size of the MBP book rebuilt at that time |
| `FL-HEAT-SETTINGS` | run.mjs --suite flow | Heatmap settings dialog: palette, size filter ≥ 50, depth 20 ticks, 2 ticks per row: legend states each, heat still drawn |
| `FL-HEAT-SPREAD` | run.mjs --suite flow | Bid/ask spread and book speed panes added from the menu, TD Regime strip shown: newest heat column spread = recorded best ask − best bid at its time; panes drawn |
| `FL-HEAT-CLOCK` | run.mjs --suite flow | Heatmaps of two instruments after the seek: both stores at the seek target and their newest heat column at the last 250 ms grid time ≤ the target |
| `FL-SIG-SWEEPS` | run.mjs --suite flow | The hub's sweep / stop-run signals (time, side, from, to, levels, size, prints, stop run) = sweeps re-derived from the live prints (aggressor id else time + side, ≥ 3 prices; stop run beyond the session extreme) |
| `FL-SIG-ABSORPTION` | run.mjs --suite flow | The hub's absorption signals (time, price, absorbing side, size, prints, threshold, broken) = flows re-derived from the live prints (one level within 10 s, not traded through; threshold max(25, 4 × p99 of closed aggressive orders)) |
| `FL-SIG-ICEBERG` | run.mjs --suite flow | Native icebergs filled beyond their displayed peak: size and shown peak = fills naming the order as passive and its largest displayed size in the D lines; MBO panel lists each with its model id / version |
| `FL-SIG-SEEK` | run.mjs --suite flow | Replay sought back 10 min and forward again: no signal later than the clock; the signals held then = those known by then; MBO panel cumulative iceberg / stop = Σ side × size known by then; restored at the target |
| `FL-DEEPDELTA` | run.mjs --suite flow | DOM Deep Delta strip from its dialog (60 s bars, ranges [1,5), [5,20), [20,∞), all sizes): newest bar delta, shadow high / low and no-side volume per range = recorded prints |
| `FL-LIQFLOW` | run.mjs --suite flow | Liquidity added − removed pane from the Heatmap menu: per bar added, removed, removed by executions = independent steps between the 2 s heat samples (10 ticks from the previous best bid / ask; removals linked to prints at that price and side) |
| `CH-PERIODBARS` | run.mjs --suite charts | 1D / 1W / 1Mo (Bar type menu, CSV): start (00:00 CT of the trading date / its Monday / the 1st), OHLC, volume, buy, sell, trades = trades grouped by trading date (two-session replay when recorded) |
| `CH-HISTWINDOW` | run.mjs --suite charts | History → Intraday history 5 days: one "bars" request of the 5-day minute window, none when chosen again; 1D → Day / week / month history 2 years: one daily request of 730 days; saved with the chart |
| `CH-DELTABARS` | run.mjs --suite charts | delta bars NΔ (CSV): OHLC, volume, buy, sell, trades = |buy − sell| closes once reached, no trade split; readout over completed bars: overshoot |Δ| − N, no-side note when a bar has no-side volume |
| `CH-NAV` | run.mjs --suite charts | drag (rightIndex − 6 bars, follow off), wheel zoom, PageUp, End (newest at the right margin), F (fit all) on one chart: another chart's view and the replay clock unchanged |
| `DRAW-HANDLE` | run.mjs --suite charts | a selected trend line: dragging its second handle moves only that anchor (bar start, whole tick); dragging the body moves both by the same bars and ticks |
| `DRAW-ROLLPASTE` | run.mjs --suite charts | drawings pasted on another contract of the same product: the roll question (empty = cancelled), "same" keeps ticks, "back" with a 4-tick difference shifts every tick by 4 |
| `CH-ZOOMESC` | run.mjs --suite charts | Alt-drag zoom box, Escape before release: the view (spacing, right index, top, scale) unchanged; the same box without Escape zooms |
| `STUDY-MBOINPUT` | run.mjs --suite charts | SMA 3 of the input "MBO-derived: icebergs" (Studies dialog offers it): per bar = SMA of iceberg contracts booked per bar (PATTERN.md#mbo, time bars end at start + period: STUDIES.md#chart-inputs) from the published size histories |
| `STUDY-VWAP-ROLLING` | run.mjs --suite charts | Rolling VWAP 30 minutes (menu) ±1/2σ and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar = trades in (t − 30 min, t] and VWAP × (1 ± k/100) |
| `STUDY-DD-ORDER` | run.mjs --suite charts | Deep Delta unit Order, ranges all / [1,5) / [5,∞), replay played 60× from the target: newest bar = (bid added − pulled) − (ask added − pulled) from the D lines, fills excluded (LIVE_PROTOCOL#order-events) |
| `STUDY-PACE-EVENTS` | run.mjs --suite charts | TD Pace & Pressure: acceleration / slowdown / exhaustion marks (kind, direction, bar) and per-bar I, r, P, b once the 30-min baseline is full = DEFINITIONS #td-pace-acceptance from the prints |
| `FP-MODES` | run.mjs --suite charts | footprint OF-B/A, OF-ΔV, OF-VP, OF-Δ, OF-P: mode set and every drawn bar's cells = raw prints; Bid × Ask histograms: each side's bar from the centre ∝ side ÷ largest side (pixels); boxes again |
| `CH-PREVCLOSE` | run.mjs --suite charts | two-session replay: readout "vs prev close" = the previous session's last trade, its trading date, change and % (docs/CHART.md#markers) |
| `STUDY-SESSIONLEVELS` | run.mjs --suite charts | two-session replay, Studies → Session levels: PDH / PDL / PDC and Open / SH / SL at the newest bar = the previous and current sessions' trades |
| `PROF-NAKED` | run.mjs --suite charts | two-session replay, Profile levels: the previous session's naked POC listed at each current bar until the first trade at that price, gone after it |
| `PROF-COMPOSITE2` | run.mjs --suite charts | two-session replay, VP-LAY composite of the last 2 sessions: POC / VAH / VAL = both sessions' trades (70 %, desk POC rule) |
| `CH-SESSMARK` | run.mjs --suite charts | Session Marker (ETH open, RTH open / close): marker bars = session and RTH boundaries of the bars; two-session replay: the dashed session break at the 17:00 CT open drawn (pixels) |
| `CH-OVERLAY-FX` | run.mjs --suite charts | Overlay symbol mapped by FX: refused (reason, toast) without rate / source / as-of or for one currency; with EUR→USD 1.1, source, as-of on a EUR market: label names them, value = price × 1.1 |
| `JRNL-RR-SCENARIO` | run.mjs --suite charts | reward / risk drawing → Copy selected drawing → Journal Hypothetical ▾ → Scenario from the copied drawing: symbol, entry, stop, target, tick and risk / reward ticks carried over (closed, not saved) |
| `CH-COPYIMAGE` | run.mjs --suite charts | Export → Copy image: the clipboard PNG (decoded) = the chart canvas pixels with a caption strip (22 px, or 16 px lines + 6) holding text below |
| `CORR-CAPTIONS` | run.mjs --suite charts | Correlation panel (1 min, 30 min, forward-fill) scale selector: % change / indexed name the anchor time, ratio the factor at the anchor, own scales say no comparability, FX on one currency refused |
| `LOOK-RENKO-PNF` | run.mjs --suite charts | pixels: every Renko body (empty bricks too) in its direction's colour at its brick levels; P&F X boxes drawn through the box centre, O boxes with an open centre |
| `LOOK-SERIES` | run.mjs --suite charts | pixels: candles / body only filled in the direction colour, OHLC bars a stem and no body, hidden draws no series, line through the closes, colour by delta up / down / neutral, width ∝ volume (≥ 20 %) |
| `LOOK-HTF` | run.mjs --suite charts | HTF 30 m vertical, newest 3, prior extended: shown candles = the newest three 30 m bars (forming flagged); separators drawn for those three only; prior O / H / L / C lines across the current period (pixels) |
| `LOOK-FP-FORMAT` | run.mjs --suite charts | footprint numbers compact / full in the hover (Vol); chosen bid / ask colours (Series and footprint colours…) drawn in the Buy/Sell profile rows (pixels) |
| `LOOK-FP-DOMINANT` | run.mjs --suite charts | Highlight → dominant side: per row the larger side (inspection) = raw prints; its number drawn in its side's colour and the other side plain (pixels) |
| `LOOK-TPO-SPLIT` | run.mjs --suite charts | TPO Periods split, blocks then letters (10 min): one column per period; along a price row one block per period that traded it (pixels); letters drawn (screenshot) |
| `LOOK-RESET-LINES` | run.mjs --suite charts | Session reset RTH split: VWAP and the CVD histogram restart at the RTH open bar (values); a dashed session break drawn at the split (pixels) |
| `LOOK-BUBBLES` | run.mjs --suite charts | big trades (1 s windows, manual threshold, style hidden): delta mode coloured by sign; split mode pies of buy / sell / no-side shares from the top, clockwise (pixels inside non-overlapping bubbles) |
| `STUDY-RELOAD` | run.mjs --suite charts | two VWAP instances (named, one hidden, reordered) and an MA in a pane, page reloaded: the same instances, order, flags and settings; values = session VWAP |
| `DRAW-DEFAULTSTYLE` | run.mjs --suite charts | a style saved from a drawing and made the horizontal-line default (Drawing styles… → Default for…), page reloaded: a new horizontal line takes its colour, width and name; library { format, version } |
| `RP-CLOCK` | run.mjs | every replay market in the browser is at the seek target (store replay position clock = target) |
| `RP-TAPE` | run.mjs | each instrument's browser tape (all rows: time, price, size, side) = the tape re-derived from the recording files (order-independent digest, counts, volume, buy, sell) |
| `RP-SESSION` | run.mjs | session volume, buy, sell, trades, open, high, low, last per instrument = independent session totals (session from the 17:00 CT open) |
| `CH-TIMEBARS` | run.mjs | 5-minute bars: last bar start and the statistics grid (volume, delta, trades, orders, buy, sell, no-side, delta high / low) of the visible tape bars = independent bars |
| `CH-TICKBARS` | run.mjs | trade-count bars (500 T): volume and trades of the visible tape bars = independent bars (no trade split) |
| `CH-VOLBARS` | run.mjs | volume bars (1,000 V): volume and trades of the visible tape bars = independent bars (crossing trade kept whole) |
| `CH-PROFILE` | run.mjs | session volume profile column: total, POC, VAH, VAL (70 %, pairs rule, lower-price POC tie) = independent profile |
| `CH-CVD` | run.mjs | CVD lower pane: value at the newest bar = session buy − sell |
| `CH-FOOTPRINT` | run.mjs | footprint cells (sell / buy / no side per price) of every visible tape bar = independent cells |
| `CH-TPO` | run.mjs | TPO column (30 min, ETH): periods, prices, TPO count, value area = independent observed-price TPO profile |
| `DOM-BBO` | run.mjs | DOM draws the best bid / ask = the last recorded best bid / offer at the target |
| `DOM-VWAP` | run.mjs | DOM session VWAP (when drawn) = Σ price·size ÷ Σ size of the session |
| `TAPE-NEWEST` | run.mjs | Time & Sales drew the newest tape row; last price = the last recorded print |
| `WS-POPOUT` | run.mjs | three panels popped out keep drawing in their own windows; returned to the main window they draw again |
| `HARNESS-RESTORE` | run.mjs | after the run the desk's watch list and saved replays equal those before it (harness integrity, not a PROJECT row) |
| `A11Y-NAMES` | run.mjs | chart / DOM / Time & Sales regions are named "<symbol> · <what> — <KEY>, replay <group>, data ready"; the plot's name gives bar type, style and bar count; the keyboard bar cursor (Shift+End, Shift+←) reads the newest bars' OHLC, volume and delta = independent 5 m bars |
| `CH-LIBPIN` | run.mjs | chart library pinned at lightweight-charts 5.2.0 in package.json and package-lock (no automatic version change; F03 stays a recorded decision) |
| `CH-RANGE` | run.mjs | 8R range bars (Bar type menu, Fit all, Export → Visible bars as CSV): start, OHLC, volume, trades of every exported bar = independent range bars |
| `CH-RENKO` | run.mjs | 4Rk Renko bricks (CSV): brick open / close levels, volume, trades (empty bricks: no prices, 0 volume) = independent bricks; the forming brick's close is its open (docs/CHART.md#bars) |
| `CH-VOLBAR` | run.mjs | 8/4VB vol bars (CSV): start, OHLC, volume, trades = independent target / reversal bars |
| `CH-PNF` | run.mjs | 4x3PF point-and-figure columns (CSV): start, box-edge OHLC, volume, trades = independent columns |
| `CH-PRECISION` | run.mjs | History → Tick data only: no shaded history band, every exported bar from the tape = independent 5 m bars; tape bars identical in minute mode; minute history (when present) inside the band |
| `CH-SERIES` | run.mjs | Chart style line / candles / bars / body / hidden, colour by delta, width by volume: statistics grid, CVD pane and readout identical in every mode; each mode draws a different image |
| `CH-MARKERS` | run.mjs | paused replay: readout bar state and countdown = bar end − replay clock, unchanged 3 s later; price line = last print; prev-close readout (tape-only: "not loaded") |
| `CH-HOVER` | run.mjs | the 11:55 bar (3 min before the target) through the keyboard bar cursor and the pointer: OHLC, volume, buy / sell / no side, delta, trades, orders, duration, as-of, largest print, session VWAP = independent; tooltip text matches |
| `DRAW-TYPES` | run.mjs | each of the 14 drawing tools placed with the pointer: anchors on bar starts and whole ticks; Fibonacci / projection / fan / channel levels from the anchors; Ctrl+Z / Ctrl+Y exact; ↑ / Shift+↑ / → nudges; delete all and undo |
| `DRAW-BOX` | run.mjs | volume-profile box over 11:00–11:50 (58 → 8 min before the target): total, POC and every row = the recording's trades in the box |
| `DRAW-STYLE` | run.mjs | drawing dialog: colour / width saved as a named style, applied to another drawing (values copied); the style deleted again |
| `DRAW-COPY` | run.mjs | 3 drawings copied ESZ6 → ESZ6 (identical, new ids); to another instrument: the keep-prices question (declined: nothing; accepted: same prices); export file (format, version, prices) and import (replace) identical |
| `DRAW-RR` | run.mjs | reward / risk drawing: side, risk / reward ticks, ratio, which of target / stop traded first and when = the recording's prints after the entry bar |
| `CH-CROSSHAIR` | run.mjs | link group (link chip): hovering one ESZ6 chart draws the linked time and price on the other ESZ6 chart, time only on another instrument; the group Inspector follows the hovered bar; Alt-drag zoom fills the plot with the box's bars and prices |
| `CH-HTF` | run.mjs | HTF 30 m vertical, newest 3, prior extended (Studies dialog): settings saved; the HTF candle of hovered bars = independent 30 m bars |
| `STUDY-INSTANCES` | run.mjs | two VWAP instances (menu) renamed, one hidden, reordered, a moving average moved to a lower pane (Studies dialog): saved as set, both = session VWAP, in the workspace file, one off leaves the other unchanged |
| `STUDY-INPUTS` | run.mjs | moving average of volume (lower pane) and of the session VWAP study's output = independent SMA of those inputs |
| `STUDY-REGISTER` | run.mjs | SMA 20, RSI 14, Bollinger 20/2, Donchian 20, Williams %R 14, Momentum 10, ROC 10: newest values = independent formulas (docs/STUDIES.md, TA-Lib definitions) |
| `STUDY-VWAP` | run.mjs | session VWAP (menu) and anchored VWAP from 09:00 (toolbar tool, click the bar): value and ±1σ at the 11:55 bar = Σp·v ÷ Σv and the volume-weighted σ |
| `STUDY-DEEPDELTA` | run.mjs | Deep Delta four size ranges, volume and aggregated-order units: newest bar per range (delta, unknown) = the bar's prints filtered by size |
| `STUDY-CONTEXT` | run.mjs | Swing Point 3/3 confirmed high / low, Speed of Tape 60 s prints / contracts per second at the newest bars = independent; Gap Detector unknown without a prior session |
| `STUDY-OWN` | run.mjs | TD Effort (effort, z, direction), TD Pace & Pressure (r, P at the bar's last evaluated second) and TD ORP opening range at the newest bars = DEFINITIONS F08.06 / F08.07 from the prints |
| `FP-GROUP` | run.mjs | footprint 4-tick rows with size filter ≥ 10 (prints, then aggressive orders; chart Settings): every visible bar's cells and shown / total disclosure = raw prints; unfiltered rows conserve volume |
| `FP-IMBALANCE` | run.mjs | imbalances ratio 3, minimum 5, diagonal, stacked 3 over 11:00–11:50: buy / sell rows and stacked runs per bar = independent rule |
| `PROF-KINDS` | run.mjs | VP-LAY composite (fixed column) and visible-range profile: POC, VAH, VAL (and total) = the recording's trades |
| `PROF-LEVELS` | run.mjs | Profile levels developing POC / VAH / VAL at 10:00 (118 min before the target) and at the newest bar = the session's trades so far |
| `TPO-IB` | run.mjs | RTH TPO (30 min) with its IB (2 periods) and the Initial Balance study (RTH 60): TPO prices, count, periods, VA (POC when untied), IB high / low = the recording |
| `STATS-COT` | run.mjs | statistics grid COT H / L and COT % H / L, from the first and from the last print at the extreme: every visible bar = raw prints |
| `RESET-SEGMENTS` | run.mjs | Session reset RTH split and custom 09:00–11:00: the grid's session volume / delta restart at each segment = bars summed by segment |
| `ALERT-DRAWING` | run.mjs | horizontal line → Alert… (crosses, re-arm 0, once, replay opt-in), replay played at 60×: fires once, at the first crossing print (time, price) of the recording, REPLAY-marked, with its toast |
| `CHARTS-RESTORE` | run.mjs | after the chart suite: none of its panels, alert rules or styles left; the replay back at the target (harness integrity, not a PROJECT row) |
| `BUD-FRAME` | budgets.mjs | frame time per visible window p95 ≤ 16.7 ms, p99 ≤ 33 ms; long tasks > 200 ms ≤ 1 per 10 min (12/6/3 workload) |
| `BUD-INPUT` | budgets.mjs | input latency (key / pointer → next painted frame, Event Timing API) p95 ≤ 50 ms, p99 ≤ 100 ms |
| `BUD-DATALAT` | budgets.mjs | live data latency (print receive time → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms |
| `BUD-BHEAP` | budgets.mjs | browser JS heap: main window ≤ 1 GB, each child ≤ 512 MB |
| `BUD-HUB` | budgets.mjs | hub post-GC heap ≤ 2.0 GB, RSS ≤ 3 GB; no event-loop stall > 1 s |
| `BUD-SEEK-COLD` | budgets.mjs | cold first seek, full day: ≤ 60 s to state, ≤ 90 s with browser delivery |
| `BUD-SEEK-CKPT` | budgets.mjs | seek in a range already replayed ≤ 15 s |
| `BUD-SEEK-KF` | budgets.mjs | keyframe seek ≤ 2 s |
| `BUD-SEEK-FWD` | budgets.mjs | forward seek with delivery to the 12/6/3 workload (warmed) ≤ 20 s |
| `BUD-REOPEN-EXACT` | budgets.mjs | exact reopen with its checkpoint (after a desk restart) ≤ 10 s |
| `BUD-REOPEN-COLD` | budgets.mjs | cold reopen (no checkpoint, no keyframe; after a desk restart) ≤ 60 s to state, ≤ 90 s delivered |
| `END-RUN` | endurance.mjs | 6.5 h RTH run on the 12/6/3 workload: every budget above sampled each minute; memory growth hour 1 → end (hub post-GC ≤ 10 % or ≤ 200 MB; browser ≤ 15 %) |
| `PL-REPLAY-CONTROLS` | run.mjs --suite platform | Replay panel (its own controls): open the 12 instruments for the day, Go to the target, +10 s, Next 5-min bar, speed 10×, play, pause — the primary's tape equals the recording at every resulting clock; speed reported as replay ÷ wall seconds (≤ 10) |
| `PL-REPLAY-SYNC` | run.mjs --suite platform | after play / pause every replay market is at the one clock and each tape equals the recording there; an Unlinked chart from a Replay row is panned / zoomed without moving the clock or any linked panel |
| `PL-SEEK-SUPERSEDE` | run.mjs --suite platform | Go to a time two hours into the day, then at once Go to the target: the clock ends exactly at the newer target and the tape equals the recording there |
| `PL-PATTERN-RULE` | run.mjs --suite platform | Pattern Builder editor (its selects / inputs): AND[ close > SMA(close, 20), OR[ volume > V, trades > T ] ] (V, T = 40th percentile of the day's 5-min bars), saved: the saved rule tree equals what was built, no validation problems |
| `PL-PATTERN-STATS` | run.mjs --suite platform | Run on 5-min bars (long, exit after 3, every bar, session tape) and Export report (JSON): every hit (bar time, ticks), count, total, win rate, complete bars and exit-pending = the harness's own evaluation of the rule on the recording's bars (last bar forming); hit markers on a chart = hit count |
| `PL-PATTERN-COSTS` | run.mjs --suite platform | the same run with costs qty 2, fee 2.10 / side, slippage 1 tick, touch, delay 0: each hit's costed status, filled quantity, net ticks, fees and value, and the totals = docs/BACKTEST.md's simulated order re-derived on the recording's bars (volume at the order price from the footprint) |
| `PL-JOURNAL-IMPORT` | run.mjs --suite platform | Journal (only when empty before the run): harness CSV (worked example A + one NQZ6 round trip) imported twice with the R|Trader Pro preset through the file input and preview: 6 fills / 0 problems, then 0 new / 6 already there |
| `PL-JOURNAL-REVIEW` | run.mjs --suite platform | Review dialog: tags, note and a PNG screenshot saved on the NQZ6 trade; its Replay opens the Rithmic recording of NQZ6 from entry − 2 min to exit + 2 min |
| `PL-JOURNAL-LEDGER` | run.mjs --suite platform | ESZ6 only: FIFO and average cost — realized 200.00, day nets 989.50 / −802.10 vs 789.50 / −602.10, day drawdown 802.10 vs 602.10, round trip net 187.40 (docs/JOURNAL.md worked example A, hand-derived) |
| `PL-JOURNAL-HYPO` | run.mjs --suite platform | Hypothetical ▾ → New reward/risk scenario 6500 / 6490 / 6530, fee 2.10: R:R 3.00, net R:R 2.97, risk 504.20, reward 1,495.80, break-even 25.2 % (docs/JOURNAL.md#scenario); saved hypothetical, fills unchanged; the PL-PATTERN-STATS report imported as a hypothetical backtest book |
| `PL-JOURNAL-EXPORT` | run.mjs --suite platform | Export ▾ Trades (CSV) / Everything (JSON): 2 trades, nets 187.40 and 198.00, tags; Delete review with a wrong word keeps it, with DELETE removes it; Delete everything empties the journal |
| `PL-PICKER` | run.mjs --suite platform | Instrument picker (offline source): 'NQ' is classified as a product and Select refuses it (chart unchanged); 'NQZ6' resolves exactly; Contracts… NQ lists NQZ6 with last trade 2026-12-18 (third Friday, harness rule) |
| `PL-REGISTRY` | run.mjs --suite platform | Picker ⓘ details of ZNZ6, 6JZ6, ESZ6: tick, tick value, point value and currency = CME Group specifications held by the harness (ZN 1/64 = $15.625, 6J 0.0000005 = $6.25, ES 0.25 = $12.50); ZN notation 32nds |
| `PL-OVERLAY` | run.mjs --suite platform | Chart → Overlay symbol… (picker) on the primary 5-min chart, % change: anchor bar, factor (chart close ÷ overlay price at the anchor) and the latest % changes = the harness's own bars and prints (DEFINITIONS H6) |
| `PL-SESSIONS` | run.mjs --suite platform | Sessions panel on the replay at the target: trade date, session 17:00 CT → 16:00 CT, RTH 08:30–15:00 CT, clock, and the CME Globex preset segments (Asia / London / US regular / Post) = the harness's weekday table |
| `PL-MARKET-STATE` | run.mjs --suite platform | market state at the replay clock in the Sessions panel, Session stats and the status-bar chip = the harness's CME equity schedule (open · regular in RTH) |
| `PL-ROLLS` | run.mjs --suite platform | Sessions panel roll calendar for the primary (default 8 calendar days, then '5 business days'): expiry (third Friday) and roll date → next contract for three quarters = the harness's rule |
| `PL-WORKSPACE` | run.mjs --suite platform | chart + DOM (popped out) + tape: Window → Save workspace as…, pop-out closed, page reloaded, Window → Open workspace…: same panel ids / kinds / markets, pop-out reopened, dragged sizes restored, chart draws, file version 3 (the named file is removed at restore) |
| `PL-PANES` | run.mjs --suite platform | drag the session profile column's left edge 40 px and the CVD pane's top edge 50 px (found by their resize cursor): width +40 px (40–400) and height +50 px ÷ chart height (5–60 %) in the chart's saved settings |
| `PL-CONFIG-OBJECTS` | run.mjs --suite platform | Save as chart template… → { format tradedesk.templates, version, items } without drawings; Load chart template → Merge onto a new chart adds its column / pane; a theme saved by name is active after reload; the named workspace reads back as version 3 |
| `PL-PRESETS` | run.mjs --suite platform | preset slots P1–P7 (built-in option presets) each on a fresh chart: on changes its part, off restores the chart's settings (compared by meaning); a template slot in toggle mode applies and restores |
| `PL-THEME` | run.mjs --suite platform | Options → Skin / theme → High Contrast → Set as default: main window and a popped-out DOM carry High Contrast (--chartBg #000000, --text #ffffff, --panelBg #000000) and the chart canvas background is #000000 |
| `PL-EXPORT` | run.mjs --suite platform | Chart → Export → Visible bars as CSV: every tick-tape bar's OHLC, volume, buy, sell, no side and trades = the harness's 5-min bars; Save image (PNG) width = chart canvas; Copy image puts a PNG on the clipboard |
| `PL-TOOL` | run.mjs --suite platform | Options → Manage runtime tools… installs the harness's probe tool (API 2, quote channel, trusted); a Runtime tool panel runs it on the primary (quote last = the recording's last print); Remove → the panel says not installed (stored versions deleted at restore) |
| `PL-KEYS` | run.mjs --suite platform | Ctrl+F6, Ctrl+F6, Ctrl+Shift+F6 move the active panel along the workspace order (wrapping); store versions, tapes and every panel's market unchanged |
| `PL-PRECISION` | run.mjs --suite platform | treasury and currency futures of the replay: Session stats Last and every DOM price cell = the price written by the harness's rule (ZN 112'16.5 32nds; 6J 7 decimals); tick / point value = CME specs |
| `PL-A11Y` | run.mjs --suite platform | each Session stats panel's accessible name = title — KEY, replay <group>, data ready |
| `PL-SCANNER` | run.mjs --suite platform | Scanner, List… = the replay's 12 instruments, sorted by Volume (▼): every volume and the order = session volumes re-derived from the recording |
| `PL-CORRELATION` | run.mjs --suite platform | Correlation panel (30 min, 1 min, log, forward-fill) fed by the Scanner's ⇄: ρ (2 decimals) and n of primary × NQ = the harness's sampling and Pearson on the recording (docs/SCANNER.md#correlation) |
| `PL-DIAGNOSTICS` | run.mjs --suite platform | Diagnostics panel: a row for every panel (by id), workspace file version 3, server link connected, every source; Copy report (clipboard JSON) lists the same panels |
| `PL-COVERAGE` | run.mjs --suite platform | Replay panel coverage notes for every instrument of the day (UTC): recording start / end, stretches ≥ 2 min without a message, hours not recorded, damaged segments, GAP count = the harness's own reading of the files |
| `PL-DAY-COVERAGE` | run.mjs --suite platform | a replay of the primary for the target's whole session (17:00 CT → 16:00 CT): its notes equal the files, and the files cover the session (start ≤ 1 min after the open, end ≤ 5 min before the close, no stretch ≥ 2 min, no hour, damage) |
| `PLL-WATCHLIST` | run.mjs --suite platform-live | Watchlist (live): each row's Last and Volume = today's recording at the moment read (± 3 s receive time); equity futures: days to expiry and the ≤ 8-day roll warning = the harness's third-Friday rule |
| `PLL-SCANNER` | run.mjs --suite platform-live | Scanner (desk markets, live) sorted by Volume ▼: order descending, volumes = recording (± 3 s), contract title names the expiry, Data codes present |
| `PLL-SEARCH` | run.mjs --suite platform-live | picker on the live source, Contracts… NQ → Listed contracts: NQZ6 with expiry 2026-12-18 (read-only reference lookup) |
| `PLL-CAPS` | run.mjs --suite platform-live | instrument details from the Scanner for each live source: capability header names the source; every desk feature not enabled gives its reason |
| `PLL-ADD` | run.mjs --suite platform-live | a non-ES/NQ product (default COMEX:HGZ6) chosen in a chart's picker and opened in a DOM: data arrives, DOM draws; removed from the watch list at restore |
| `PLL-MARKET-STATE` | run.mjs --suite platform-live | status-bar chips of live CME equity-index markets = the harness's weekday schedule at this moment |
| `END-LOSS` | endurance.mjs | zero recorder write failures (dropped durable trades) and zero heartbeat-lost bridge exits over the run |
| `FL-TAPE-RAW` | run.mjs | Time & Sales set to raw prints and a minimum size in its settings dialog: the rows drawn (time, price, size, side) = the newest recorded prints of at least that size |
| `FL-TAPE-DETAIL` | run.mjs | Time & Sales: a click on the newest row opens its detail line, which names the print's aggressor and passive order ids as recorded |
| `FL-TAPE-SCROLL` | run.mjs | Time & Sales ↓ key with the size filter on: view pauses and scrolls back 3 rows per press through the filtered rows = the filtered recorded prints after the skipped rows; End catches up |
| `FL-TAPE-SPEED` | run.mjs | Time & Sales header instant speed (prints, then contracts chosen in the dialog) = recorded prints / contracts placed in the last 1 s before the newest print |
| `FL-BUBBLES-MANUAL` | run.mjs | Chart big-trade bubbles set in their dialog to one per print, volume, manual minimum: bubbles drawn = recorded prints at or above it from the first visible minute |
| `FL-BUBBLES-AUTO` | run.mjs | Same with the automatic threshold (99.5th nearest-rank pct of the trailing 30 min, same session, floor 10, 100 groups minimum): bubbles drawn = independent count |
| `FL-DOM-SPREAD` | run.mjs | DOM spread (ticks, state) and the BBO it is taken from = the recorded best bid / offer at the target |
| `FL-DOM-MBP` | run.mjs | DOM book source switched with B to MBP only: every visible bid / ask cell = the market-by-price book rebuilt from QI / Q lines (beyond its range: not covered) |
| `FL-DOM-MBO` | run.mjs | B again (MBO only): every visible bid / ask cell = the market-by-order level totals rebuilt from D lines |
| `FL-DOM-MINORDER` | run.mjs | Book dialog minimum order size 5 (MBO): every visible bid / ask cell = Σ size of the recorded resting orders ≥ 5 at that price |
| `FL-DOM-COLUMNS` | run.mjs | DOM column moved (header menu), width changed and a column hidden (Columns dialog); after save and a page reload the DOM draws the same columns and widths |
| `FL-DOM-PROFILES` | run.mjs | Two DOM profiles (session; since reset) from the Profiles dialog; the reset profile reset from its header menu: it shows nothing, the session one = the independent session volume per price |
| `FL-DOM-CONTEXT` | run.mjs | DOM context line: last, open (provider OP of the session, else first trade), prior close (dated settlement, else previous-session trade), session volume and trades = the recording |
| `FL-DOM-RECENTER` | run.mjs | Wheel on the ladder turns follow off and scrolls; C recentres: follow on, last price row inside the middle half |
| `FL-HEAT-BAND` | run.mjs | Heatmap chart: the newest heat column (time on the 250 ms grid) holds, at every MBP level within ±10 ticks of the best prices, the size of the MBP book rebuilt at that time |
| `FL-HEAT-SETTINGS` | run.mjs | Heatmap settings dialog: palette, size filter ≥ 50, depth 20 ticks, 2 ticks per row: legend states each, heat still drawn |
| `FL-HEAT-SPREAD` | run.mjs | Bid/ask spread and book speed panes added from the menu, TD Regime strip shown: newest heat column spread = recorded best ask − best bid at its time; panes drawn |
| `FL-HEAT-CLOCK` | run.mjs | Heatmaps of two instruments after the seek: both stores at the seek target and their newest heat column at the last 250 ms grid time ≤ the target |
| `FL-SIG-SWEEPS` | run.mjs | The hub's sweep / stop-run signals (time, side, from, to, levels, size, prints, stop run) = sweeps re-derived from the live prints (aggressor id else time + side, ≥ 3 prices; stop run beyond the session extreme) |
| `FL-SIG-ABSORPTION` | run.mjs | The hub's absorption signals (time, price, absorbing side, size, prints, threshold, broken) = flows re-derived from the live prints (one level within 10 s, not traded through; threshold max(25, 4 × p99 of closed aggressive orders)) |
| `FL-SIG-ICEBERG` | run.mjs | Native icebergs filled beyond their displayed peak: size and shown peak = fills naming the order as passive and its largest displayed size in the D lines; MBO panel lists each with its model id / version |
| `FL-SIG-SEEK` | run.mjs | Replay sought back 10 min and forward again: no signal later than the clock; the signals held then = those known by then; MBO panel cumulative iceberg / stop = Σ side × size known by then; restored at the target |
| `FL-DEEPDELTA` | run.mjs | DOM Deep Delta strip from its dialog (60 s bars, ranges [1,5), [5,20), [20,∞), all sizes): newest bar delta, shadow high / low and no-side volume per range = recorded prints |
| `FL-LIQFLOW` | run.mjs | Liquidity added − removed pane from the Heatmap menu: per bar added, removed, removed by executions = independent steps between the 2 s heat samples (10 ticks from the previous best bid / ask; removals linked to prints at that price and side) |
| `CH-PERIODBARS` | run.mjs | 1D / 1W / 1Mo (Bar type menu, CSV): start (00:00 CT of the trading date / its Monday / the 1st), OHLC, volume, buy, sell, trades = trades grouped by trading date (two-session replay when recorded) |
| `CH-HISTWINDOW` | run.mjs | History → Intraday history 5 days: one "bars" request of the 5-day minute window, none when chosen again; 1D → Day / week / month history 2 years: one daily request of 730 days; saved with the chart |
| `CH-DELTABARS` | run.mjs | delta bars NΔ (CSV): OHLC, volume, buy, sell, trades = |buy − sell| closes once reached, no trade split; readout over completed bars: overshoot |Δ| − N, no-side note when a bar has no-side volume |
| `CH-NAV` | run.mjs | drag (rightIndex − 6 bars, follow off), wheel zoom, PageUp, End (newest at the right margin), F (fit all) on one chart: another chart's view and the replay clock unchanged |
| `DRAW-HANDLE` | run.mjs | a selected trend line: dragging its second handle moves only that anchor (bar start, whole tick); dragging the body moves both by the same bars and ticks |
| `DRAW-ROLLPASTE` | run.mjs | drawings pasted on another contract of the same product: the roll question (empty = cancelled), "same" keeps ticks, "back" with a 4-tick difference shifts every tick by 4 |
| `CH-ZOOMESC` | run.mjs | Alt-drag zoom box, Escape before release: the view (spacing, right index, top, scale) unchanged; the same box without Escape zooms |
| `STUDY-MBOINPUT` | run.mjs | SMA 3 of the input "MBO-derived: icebergs" (Studies dialog offers it): per bar = SMA of iceberg contracts booked per bar (PATTERN.md#mbo, time bars end at start + period: STUDIES.md#chart-inputs) from the published size histories |
| `STUDY-VWAP-ROLLING` | run.mjs | Rolling VWAP 30 minutes (menu) ±1/2σ and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar = trades in (t − 30 min, t] and VWAP × (1 ± k/100) |
| `STUDY-DD-ORDER` | run.mjs | Deep Delta unit Order, ranges all / [1,5) / [5,∞), replay played 60× from the target: newest bar = (bid added − pulled) − (ask added − pulled) from the D lines, fills excluded (LIVE_PROTOCOL#order-events) |
| `STUDY-PACE-EVENTS` | run.mjs | TD Pace & Pressure: acceleration / slowdown / exhaustion marks (kind, direction, bar) and per-bar I, r, P, b once the 30-min baseline is full = DEFINITIONS #td-pace-acceptance from the prints |
| `FP-MODES` | run.mjs | footprint OF-B/A, OF-ΔV, OF-VP, OF-Δ, OF-P: mode set and every drawn bar's cells = raw prints; Bid × Ask histograms: each side's bar from the centre ∝ side ÷ largest side (pixels); boxes again |
| `CH-PREVCLOSE` | run.mjs | two-session replay: readout "vs prev close" = the previous session's last trade, its trading date, change and % (docs/CHART.md#markers) |
| `STUDY-SESSIONLEVELS` | run.mjs | two-session replay, Studies → Session levels: PDH / PDL / PDC and Open / SH / SL at the newest bar = the previous and current sessions' trades |
| `PROF-NAKED` | run.mjs | two-session replay, Profile levels: the previous session's naked POC listed at each current bar until the first trade at that price, gone after it |
| `PROF-COMPOSITE2` | run.mjs | two-session replay, VP-LAY composite of the last 2 sessions: POC / VAH / VAL = both sessions' trades (70 %, desk POC rule) |
| `CH-SESSMARK` | run.mjs | Session Marker (ETH open, RTH open / close): marker bars = session and RTH boundaries of the bars; two-session replay: the dashed session break at the 17:00 CT open drawn (pixels) |
| `CH-OVERLAY-FX` | run.mjs | Overlay symbol mapped by FX: refused (reason, toast) without rate / source / as-of or for one currency; with EUR→USD 1.1, source, as-of on a EUR market: label names them, value = price × 1.1 |
| `JRNL-RR-SCENARIO` | run.mjs | reward / risk drawing → Copy selected drawing → Journal Hypothetical ▾ → Scenario from the copied drawing: symbol, entry, stop, target, tick and risk / reward ticks carried over (closed, not saved) |
| `CH-COPYIMAGE` | run.mjs | Export → Copy image: the clipboard PNG (decoded) = the chart canvas pixels with a caption strip (22 px, or 16 px lines + 6) holding text below |
| `CORR-CAPTIONS` | run.mjs | Correlation panel (1 min, 30 min, forward-fill) scale selector: % change / indexed name the anchor time, ratio the factor at the anchor, own scales say no comparability, FX on one currency refused |
| `LOOK-RENKO-PNF` | run.mjs | pixels: every Renko body (empty bricks too) in its direction's colour at its brick levels; P&F X boxes drawn through the box centre, O boxes with an open centre |
| `LOOK-SERIES` | run.mjs | pixels: candles / body only filled in the direction colour, OHLC bars a stem and no body, hidden draws no series, line through the closes, colour by delta up / down / neutral, width ∝ volume (≥ 20 %) |
| `LOOK-HTF` | run.mjs | HTF 30 m vertical, newest 3, prior extended: shown candles = the newest three 30 m bars (forming flagged); separators drawn for those three only; prior O / H / L / C lines across the current period (pixels) |
| `LOOK-FP-FORMAT` | run.mjs | footprint numbers compact / full in the hover (Vol); chosen bid / ask colours (Series and footprint colours…) drawn in the Buy/Sell profile rows (pixels) |
| `LOOK-FP-DOMINANT` | run.mjs | Highlight → dominant side: per row the larger side (inspection) = raw prints; its number drawn in its side's colour and the other side plain (pixels) |
| `LOOK-TPO-SPLIT` | run.mjs | TPO Periods split, blocks then letters (10 min): one column per period; along a price row one block per period that traded it (pixels); letters drawn (screenshot) |
| `LOOK-RESET-LINES` | run.mjs | Session reset RTH split: VWAP and the CVD histogram restart at the RTH open bar (values); a dashed session break drawn at the split (pixels) |
| `LOOK-BUBBLES` | run.mjs | big trades (1 s windows, manual threshold, style hidden): delta mode coloured by sign; split mode pies of buy / sell / no-side shares from the top, clockwise (pixels inside non-overlapping bubbles) |
| `STUDY-RELOAD` | run.mjs | two VWAP instances (named, one hidden, reordered) and an MA in a pane, page reloaded: the same instances, order, flags and settings; values = session VWAP |
| `DRAW-DEFAULTSTYLE` | run.mjs | a style saved from a drawing and made the horizontal-line default (Drawing styles… → Default for…), page reloaded: a new horizontal line takes its colour, width and name; library { format, version } |

## Matrix

| Row | Target | Data | Automated | Manual step | Pass |
|---|---|---|---|---|---|
| F06.01 | Second … monthly bars; history window | rec 2026-10-12, live RTH | `CH-TIMEBARS` `CH-PERIODBARS` `CH-HISTWINDOW` | Live RTH: Intraday history 5 days on a minute-history chart loads 5 days (the band reaches 5 sessions back). | Bars equal independent values; empty periods have no bar. |
| F06.02 | Trade-count, volume, absolute-delta bars | rec 2026-10-12 | `CH-TICKBARS` `CH-VOLBARS` `CH-DELTABARS` | None beyond CH-DELTABARS (the no-side note shows only where a bar has prints without a side). | No trade split; volumes sum to the tape. |
| F06.03 | Range, Renko, Vol Bars, P&F | rec 2026-10-12 | `CH-RANGE` `CH-RENKO` `CH-VOLBAR` `CH-PNF` `LOOK-RENKO-PNF` | None beyond LOOK-RENKO-PNF (pixels); screens/charts2-renko.png and charts2-pnf.png for the record. | OHLC / rows equal the rules in docs/CHART.md#bars. |
| F06.04 | Tick vs minute history precision | rec 2026-10-12, live RTH | `CH-PRECISION` | Live RTH chart: minute history before the tape shaded and labelled "minute history"; hover a band bar: source minute history. | Band and source shown; tape bars unchanged. |
| F06.05 | Series modes, delta colour, volume width | rec 2026-10-12 | `CH-SERIES` `LOOK-SERIES` | None beyond LOOK-SERIES (pixels per mode); screens/charts-series-1…7.png for the record. | Studies identical across modes; drawn as named. |
| F06.06 | Price line, countdown, prev-close change, session markers | rec 2026-10-12 | `CH-MARKERS` `CH-PREVCLOSE` `STUDY-SESSIONLEVELS` `CH-SESSMARK` | Two-session checks SKIP without the previous session recorded: then re-run with --two-at on a day that has it. | Values equal the recording / history. |
| F06.07 | Pan, scale, fit, return-to-latest, follow | rec 2026-10-12 | `BUD-INPUT` `CH-NAV` | None beyond CH-NAV and the input-latency budget. | Navigation local to the chart; input latency in budget. |
| F07.01 | Drawing types | rec 2026-10-12 | `DRAW-TYPES` `DRAW-HANDLE` | Look at screens/charts-drawings.png: each type drawn as named (handle drag is DRAW-HANDLE). | Anchors on bars and whole ticks; undo exact. |
| F07.02 | Box profile, drawing styles | rec 2026-10-12 | `DRAW-BOX` `DRAW-STYLE` | Automated (box 11:00–11:50 and a saved / applied style); nothing manual. | Box totals equal the recording. |
| F07.03 | Copy drawings, annotation files | rec 2026-10-12 | `DRAW-COPY` `DRAW-ROLLPASTE` | DRAW-ROLLPASTE SKIPs without another ES contract in the replay: --keys with a recorded ESH7 (or live). | Identical drawings; another instrument asks first. |
| F07.04 | Crosshairs, zoom selection, detached readout | rec 2026-10-12 | `CH-CROSSHAIR` `CH-ZOOMESC` | Look once with real windows: the linked line on the other chart (values are CH-CROSSHAIR). | Linked line only on same instrument. |
| F07.05 | Hover OHLCV, study values, execution detail | rec 2026-10-12 | `CH-TIMEBARS` `CH-HOVER` | Automated (11:55 bar); nothing manual. | Hover values equal the statistics grid and recording. |
| F07.06 | HTF overlay, highlighting, extend prior values | rec 2026-10-12 | `CH-HTF` `LOOK-HTF` | None beyond LOOK-HTF (pixels); screens/charts2-htf.png for the record. | HTF OHLC equal 30 m bars. |
| F07.07 | Reward / risk measurement | rec 2026-10-12 | `DRAW-RR` | Automated (first touch vs recording); nothing manual. | Touch times equal the recording. |
| F08.01 | Study instances | rec 2026-10-12 | `STUDY-INSTANCES` `STUDY-RELOAD` | None beyond STUDY-INSTANCES and STUDY-RELOAD (page reload). | Each instance independent; saved with workspace. |
| F08.02 | Study inputs | rec 2026-10-12 | `STUDY-INPUTS` `STUDY-MBOINPUT` | None beyond STUDY-INPUTS and STUDY-MBOINPUT. | Values follow the chosen input. |
| F08.03 | MA family and conventional studies | rec 2026-10-12 | `STUDY-REGISTER` | Automated (7 studies vs independent formulas); nothing manual. | Within the documented tolerance. |
| F08.04 | Rolling / session / anchored VWAP | rec 2026-10-12 | `DOM-VWAP` `STUDY-VWAP` `STUDY-VWAP-ROLLING` | None beyond STUDY-VWAP and STUDY-VWAP-ROLLING (rolling 30 min, percent envelopes). | Session VWAP = Σp·v ÷ Σv. |
| F08.05 | Classic / filtered delta | rec 2026-10-12 | `CH-CVD` `STUDY-DEEPDELTA` `STUDY-DD-ORDER` | Automated (four ranges, volume / aggregate / Order units); nothing manual. | Classic CVD = session delta; filtered by size. |
| F08.06 | TD Pace & Pressure | rec 2026-10-12 | `STUDY-OWN` `STUDY-PACE-EVENTS` | None beyond STUDY-PACE-EVENTS (marks after the 30-min baseline; DEFINITIONS #td-pace-acceptance). | Matches the definition's pass example. |
| F08.07 | TD Effort, Wall, opening-range projection | rec 2026-10-12 | `STUDY-OWN` | TD ORP projections with ≥ 20 sessions of history on a minute-history chart; TD Wall: see F13.05. | Matches definitions' pass examples. |
| F08.08 | Study / drawing alert conditions | rec 2026-10-12 | `ALERT-DRAWING` | Hear the chime once when ALERT-DRAWING fires (sound); a study alert (RSI crosses 50) likewise. | Fires once at the crossing print. |
| F08.09 | Session / gap / swing / speed studies | rec 2026-10-12 | `STUDY-CONTEXT` | Gap Detector on a minute-history chart: gap = --print-expected charts F08_09 values. | Match the register definitions. |
| F09.01 | Footprint modes and displays | rec 2026-10-12 | `CH-FOOTPRINT` `FP-MODES` | None beyond FP-MODES (every mode, histograms by pixels). | Cells equal the recording in every mode. |
| F09.02 | Grouping, size filters, formats, colours | rec 2026-10-12 | `FP-GROUP` `LOOK-FP-FORMAT` | None beyond LOOK-FP-FORMAT (compact differs from full only on rows of 1,000 or more). | Grouped / filtered totals equal raw; disclosed. |
| F09.03 | Imbalance / dominant highlights | rec 2026-10-12 | `FP-IMBALANCE` `LOOK-FP-DOMINANT` | None beyond LOOK-FP-DOMINANT (pixels). | Marks at exactly those rows. |
| F09.04 | Profile kinds and scopes | rec 2026-10-12 | `CH-PROFILE` `PROF-KINDS` `PROF-COMPOSITE2` | PROF-COMPOSITE2 SKIPs without the previous session recorded: re-run with --two-at. | POC / VA per the desk definition. |
| F09.05 | POC, developing POC, VA, nodes, values | rec 2026-10-12 | `CH-PROFILE` `PROF-LEVELS` `PROF-NAKED` | PROF-NAKED SKIPs without the previous session recorded: re-run with --two-at. | Equal to independent values. |
| F09.06 | TPO, splitting, filters, IB | rec 2026-10-12 | `CH-TPO` `TPO-IB` `LOOK-TPO-SPLIT` | Look at screens/charts2-tpo-letters.png: letters drawn (blocks are probed by LOOK-TPO-SPLIT). | TPO counts and VA equal; IB equal. |
| F09.07 | Bar statistics, COT | rec 2026-10-12 | `CH-TIMEBARS` `STATS-COT` | Automated (COT and COT % both anchors); nothing manual. | Every grid value equals raw. |
| F09.08 | Overlays honour exchange time / ETH-RTH reset | rec 2026-10-12 | `RESET-SEGMENTS` `LOOK-RESET-LINES` | None beyond LOOK-RESET-LINES (values and the break line at the RTH split). | Segments start at the reset times. |
| F10.01 | Time & Sales | rec 2026-10-12, live RTH | `RP-TAPE` `TAPE-NEWEST` `FL-TAPE-RAW` `FL-TAPE-DETAIL` `BUD-DATALAT` | Live RTH only: new ESZ6 prints appear in T&S within 1 s with BUY / SELL (replay steps are automated). | Rows equal the recording; metadata shown. |
| F10.02 | Bubbles modes and filters | rec 2026-10-12 | `FL-BUBBLES-MANUAL` `LOOK-BUBBLES` | None beyond LOOK-BUBBLES (colours and pie shares by pixels). | Bubble count equals qualifying prints. |
| F10.03 | Large-trade thresholds and styling | rec 2026-10-12 | `FL-BUBBLES-AUTO` | Hover a bubble of the newest minute: its threshold = bubbleAutoThreshold of flow.mjs --print-expected. | Threshold per docs/TAPE.md. |
| F10.05 | Tape speed, burst, filtered history | rec 2026-10-12 | `FL-TAPE-SPEED` `FL-TAPE-SCROLL` | Optional --at "2026-10-12 11:55:00": header speed / p95 = tape.speed of --print-expected; BURST when ≥ p95. | Speed equals prints per window from the recording. |
| F11.01 | Ladder, spread, resting sizes | rec 2026-10-12, live RTH | `DOM-BBO` `FL-DOM-SPREAD` `BUD-DATALAT` | Live RTH only: DOM footer reads "book ready + MBO" and the spread line follows the live BBO. | Best bid / ask equal the recording. |
| F11.02 | MBP / MBO and order-size filter | rec 2026-10-12, live RTH | `FL-DOM-MBP` `FL-DOM-MBO` `FL-DOM-MINORDER` | Live RTH only: with min order size 5 a changed row shows dim until its read answers, then the filtered size. | Level sizes equal the book source. |
| F11.03 | DOM columns | rec 2026-10-12 | `FL-DOM-COLUMNS` | Resize a column by dragging its header edge; reload keeps the width (move / hide / dialog width automated). | Columns saved and drawn as set. |
| F11.04 | Independent DOM profiles | rec 2026-10-12 | `FL-DOM-PROFILES` | Replay playing: after a reset the reset profile counts only later prints; the session profile is unchanged. | Each profile independent. |
| F11.05 | Instrument context | rec 2026-10-12, live RTH | `RP-SESSION` `FL-DOM-CONTEXT` | Live RTH with a dated settlement: context line prior close = prior settlement and date (no SP line in replay). | Session totals equal the recording. |
| F11.06 | Recenter, inspection, rebuild / stale | rec 2026-10-12, live RTH | `FL-DOM-RECENTER` | Live RTH only: "stale" after 5 s without book updates; "rebuilding" from a feed gap to the next image. | States labelled; recenter exact. |
| F12.01 | Heatmap bands with bubbles | rec 2026-10-12 | `FL-HEAT-BAND` | Look once: the top-bid band is drawn up to the target; hover shows the size FL-HEAT-BAND compared. | Resting size equals the book at that time. |
| F12.02 | Heatmap palette, filters, resolution | rec 2026-10-12 | `FL-HEAT-SETTINGS` | Look once: sizes below 50 vanish, 2-tick rows and the chosen palette are drawn as the legend states. | Filtered levels hidden; legend correct. |
| F12.03 | Added / removed liquidity, pull / stack | rec 2026-10-12 | `FL-LIQFLOW` | Look once: each liquidity-flow bar shows net = added − removed; hover: removed by executions ≤ removed. | Matches the recorded book changes. |
| F12.04 | Book speed, spread, depth, regime | rec 2026-10-12 | `FL-HEAT-SPREAD` | Look once: regime strip under the plot with its readout label; book speed and spread panes drawn. | Spread equals ask − bid. |
| F12.05 | Historical depth on a shared clock | rec 2026-10-12 | `RP-CLOCK` `FL-HEAT-CLOCK` | Pop out both heatmaps after a seek: each window draws up to the same clock (visual). | Every replay market at the seek target. |
| F13.01 | Iceberg / replenishment markers | rec 2026-10-12 | `FL-SIG-ICEBERG` | Click one iceberg in the MBO panel: evidence names its order id, shown peak and fills (FL-SIG-ICEBERG values). | Evidence labelled native / inferred. |
| F13.02 | Stop-run markers, cumulative iceberg / stop | rec 2026-10-12 | `FL-SIG-SEEK` | Look once: MBO panel cumulative iceberg / stop line = FL-SIG-SEEK values before and after the seek back. | Totals deduplicated, retracted on seek. |
| F13.03 | TD Reload bands | rec 2026-10-12 | — | Add TD Reload at 11:58: one band vs DEFINITIONS example, MBP-inferred stated (no independent TD Reload yet). | Matches the definition. |
| F13.04 | TD Liquidity Scan | rec 2026-10-12 | — | Add TD Liquidity Scan at 11:58: value vs definition (no independent TD Liquidity Scan in the harness yet). | Matches the definition. |
| F13.05 | Absorption, wall, regime studies | rec 2026-10-12 | `FL-SIG-ABSORPTION` | TD Wall on the DOM TD column at 11:58 vs DEFINITIONS (absorption itself is automated). | Matches the definitions. |
| F13.06 | Model version, evidence, invalidation | rec 2026-10-12 | `FL-SIG-SEEK` `FL-SIG-ICEBERG` | Click a signal in the MBO panel: model id / version, evidence and invalidation lines shown. | No future signal after seek back. |
| F14.01 | Chain / expiry / strike profiles | Schwab, live RTH | — | Gamma panel QQQ→NQ at the latest capture: OI, volume and GEX totals of 3 expiries = the capture's own sums (as-of shown). | Totals equal the captured chain. |
| F14.02 | Option levels and gamma envelopes | Schwab, live RTH | — | NQZ6 chart GAMMA levels, expiry filter all / 0DTE: zero, major and minor levels = the gamma panel's for the same capture. | Levels from the captured chain. |
| F14.03 | GEX profiles and heatmap | Schwab, live RTH | — | After ≥ 2 captures: net / split GEX profile and TD GEX Heatmap; heatmap buckets = captures (5 min), net = profile sum. | Profile equals the captured chain. |
| F14.04 | TD Hedging Profile | Schwab, live RTH | — | Gamma panel Hedging view: class at spot and both crossings = docs/DEFINITIONS.md TD Hedging Profile on that capture. | Per docs/DEFINITIONS.md. |
| F14.05 | Expected move | Schwab, live RTH | — | Expected move: daily band = spot × ATM IV × √(1/365); 30 min = spot × IV × √(1/17520) at the capture time. | Band = spot × IV × √t. |
| F14.07 | Option lower panes | Schwab, live RTH | — | NQ chart Call/Put Volume and Option Summary panes: last values = the capture's call / put volume sums and summary. | Values from the captured chain. |
| F14.13 | As-of options history, paired views | Schwab | — | Gamma panel as-of an earlier capture: values from that capture only; paired QQQ / NQ shows both at one as-of. | As-of uses only that capture. |
| F15.01 | Replay dates, controls, reconstruction | rec 2026-10-12 | `RP-CLOCK` `RP-TAPE` `BUD-SEEK-COLD` `PL-REPLAY-CONTROLS` | Watch one 10× play for a minute: clock and panels advance smoothly (pacing is visual; state is PL-REPLAY-CONTROLS). | State equals the recording at every position. |
| F15.02 | Synchronized multi-symbol replay | rec 2026-10-12 | `RP-CLOCK` `BUD-SEEK-FWD` `PL-REPLAY-SYNC` | None beyond PL-REPLAY-SYNC on the desk's 12 instruments. | All windows on one clock. |
| F15.03 | Pattern editor | rec 2026-10-12 | `PL-PATTERN-RULE` | None beyond PL-PATTERN-RULE (optional: a study-of-a-study input reads as described). | Hits equal the rule on independent bars. |
| F15.04 | Pattern markers, alerts, statistics | rec 2026-10-12 | `PL-PATTERN-STATS` | Alert on this market from the saved rule on a live market: fires once at the bar close, logged (replays refuse). | Statistics equal hits re-derived. |
| F15.05 | Simulated report, comparison, journal handoff | rec 2026-10-12 | `PL-PATTERN-COSTS` | None beyond PL-PATTERN-COSTS (report labelled hypothetical; journal import in PL-JOURNAL-HYPO). | Labelled hypothetical; numbers re-derived. |
| F15.06 | Durable checkpoints, restart, bounded loading | rec 2026-10-12 | `BUD-SEEK-KF` `BUD-SEEK-CKPT` `BUD-REOPEN-EXACT` `BUD-REOPEN-COLD` `BUD-HUB` `PL-SEEK-SUPERSEDE` | None beyond PL-SEEK-SUPERSEDE and the seek / reopen budget runs. | Seek budgets met; reopen exact. |
| F16.01 | Journal import, preview, dedup | user CSV | `PL-JOURNAL-IMPORT` | Import Kevin's own R|Trader Pro CSV twice: preview counts match his file; the second import adds 0. | Repeat import deduplicated. |
| F16.02 | Trade review, tags, screenshots, replay links | user CSV, rec 2026-10-12 | `PL-JOURNAL-REVIEW` | On one of Kevin's trades: tag + screenshot; Replay opens his recording 2 min before entry. | Link opens the replay at the trade. |
| F16.03 | Results, commissions, FX, drawdown | user CSV | `PL-JOURNAL-LEDGER` | Kevin's trades: FIFO and average totals equal his platform statement (commissions included). | Totals equal hand sums. |
| F16.04 | Hypothetical scenarios, backtest import | rec 2026-10-12 | `PL-JOURNAL-HYPO` `JRNL-RR-SCENARIO` | None beyond PL-JOURNAL-HYPO and JRNL-RR-SCENARIO. | Labelled hypothetical; separate book. |
| F16.05 | Export, retention, privacy | user CSV | `PL-JOURNAL-EXPORT` | Export Kevin's journal (JSON, trades CSV) and keep the files; never delete his data in acceptance. | Export complete; deletion confirmed. |
| F17.01 | Search / browse exact contracts | live RTH | `PL-PICKER` `PLL-SEARCH` | None beyond PL-PICKER and PLL-SEARCH (live listed contracts). | Exact venue / expiry shown. |
| F17.02 | Registry fields | live RTH | `PL-REGISTRY` | None beyond PL-REGISTRY (ZN, 6J, ES against CME specifications). | Equal the exchange specification. |
| F17.03 | Capability matrix | live RTH, Schwab | `PLL-CAPS` | With Schwab connected and a stock watched, PLL-CAPS lists the Schwab row; reasons read sensibly. | Disabled features give reasons. |
| F17.04 | No fixed instrument allowlist | live RTH | `PLL-ADD` | None beyond PLL-ADD (HGZ6 chart + DOM during RTH). | Works without host changes. |
| F17.05 | Compare / overlay scales | rec 2026-10-12, live RTH | `PL-OVERLAY` `CH-OVERLAY-FX` | The mapped FX case needs a market in another currency in the replay or live (e.g. EUREX FDAX). | Mapping stated; values correct. |
| F18.01 | Calendars, trading dates, RTH / ETH / custom | rec 2026-10-12 | `PL-SESSIONS` | None beyond PL-SESSIONS (2026-10-12: 17:00 → 16:00 CT, RTH 08:30–15:00, CDT). | Equal the checked-in calendar. |
| F18.02 | Auction, halt / price-limit context | live RTH | `PL-MARKET-STATE` `PLL-MARKET-STATE` | On a holiday or halt day the chip shows closed / halted with the reason from the calendar table. | State equals the calendar. |
| F18.03 | Rollover vs continuous series | live RTH | `PL-ROLLS` | Continuous ES chart (daily, live history): roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels. | Roll per the roll calendar. |
| F18.04 | Corporate actions, symbol changes | Schwab | — | Sessions panel actions [AAPL split 2020-08-31 ratio 4]: adjusted closes before 08-31 = close ÷ 4 (Schwab daily bars). | Adjustment stated and applied. |
| F18.05 | Option exercise style, expiry, multiplier | Schwab | — | Instrument info of an SPX option (Schwab): European, cash-settled, multiplier 100 (SPXW PM, SPX AM). | Equal the contract specification. |
| F19.01 | Tabs, docking, pop-outs, saved arrangement | rec 2026-10-12 | `WS-POPOUT` `PL-WORKSPACE` | Desk restart (TradeDesk.cmd stop / start) between Save and Open workspace: layout and pop-out return. | Stable panel ids; pop-outs redraw. |
| F19.02 | Profile columns and lower panes | rec 2026-10-12 | `CH-PROFILE` `CH-CVD` `PL-PANES` | None beyond PL-PANES (sizes restored in PL-WORKSPACE). | Saved sizes restored. |
| F19.03 | Versioned configuration objects | none | `PL-CONFIG-OBJECTS` `DRAW-DEFAULTSTYLE` | None beyond PL-CONFIG-OBJECTS and DRAW-DEFAULTSTYLE. | Each object versioned and independent. |
| F19.04 | Option preset shortcuts | Schwab | `PL-PRESETS` | With Schwab connected each preset draws its chain part on the NQ chart (P1 bands … P7 GEX history). | Toggle restores settings. |
| F19.05 | Themes | none | `PL-THEME` | Look at High Contrast on Kevin's monitors: chart, DOM and a pop-out legible. | Applied in every window. |
| F19.06 | Screenshot / export | rec 2026-10-12 | `PL-EXPORT` `CH-COPYIMAGE` | Optional: paste into Paint once on Windows (CH-COPYIMAGE decodes the copied PNG and its caption strip). | CSV rows equal the recording. |
| F19.07 | Runtime tools | none | `PL-TOOL` | None beyond PL-TOOL (probe tool installed, run and removed through the desk). | Runs without rebuild; removal clean. |
| F19.08 | Keyboard, focus, DPI, hidden panels, endurance | live RTH | `BUD-FRAME` `BUD-INPUT` `BUD-DATALAT` `BUD-BHEAP` `BUD-HUB` `END-RUN` `PL-KEYS` | Move a pop-out to the second monitor and back: it redraws (Ctrl+F6 is PL-KEYS). | Budgets met; focus never changes data. |
| E01 | Deep Delta (TD) | rec 2026-10-12 | `CH-CVD` `FL-DEEPDELTA` | Chart Deep Delta study, same four ranges, 1-min bars: newest bar = deepDelta60s of --print-expected. | Filtered deltas equal raw. |
| E02 | Footprint (TD) | rec 2026-10-12 | `CH-FOOTPRINT` `CH-TIMEBARS` | See F09.01–F09.03. | Cells and statistics equal raw. |
| E03 | Volume profile (TD) | rec 2026-10-12 | `CH-PROFILE` | See F09.04. | Profile equals raw. |
| E04 | Swing profiles (TD) | rec 2026-10-12 | — | Session profiles "Swing legs": one leg's total / POC vs recording (chart study values: hover only). | Equal the definition. |
| E05 | Profile values without histogram | rec 2026-10-12 | — | Add TD Profile Values: POC / VAH / VAL labels = session.profile of flow.mjs --print-expected. | Same numbers as the profile. |
| E06 | Bar statistics (TD) | rec 2026-10-12 | `CH-TIMEBARS` | See F09.07. | Grid equals raw. |
| E08 | TD Pace & Pressure | rec 2026-10-12 | — | See F08.06. | Per definition. |
| E09 | TD Effort | rec 2026-10-12 | — | See F08.07 (NQ, 40 Range). | Per definition. |
| E10 | TD Wall | rec 2026-10-12 | — | See F13.05. | Per definition (MBP-inferred stated). |
| E11 | TD Opening Range Projections | rec 2026-10-12 | — | See F08.07. | Per definition. |
| E12 | Pattern Builder | rec 2026-10-12 | `PL-PATTERN-RULE` `PL-PATTERN-STATS` | See F15.03 / F15.04. | Per F15.03. |
| E13 | Auto-backtester | rec 2026-10-12 | `PL-PATTERN-COSTS` | See F15.05. | Per F15.05. |
| E14 | Iceberg detector (TD) | rec 2026-10-12 | `FL-SIG-ICEBERG` | See F13.01. | Per F13.01. |
| E15 | TD Reload | rec 2026-10-12 | — | See F13.03. | Per definition. |
| E16 | TD Liquidity Scan | rec 2026-10-12 | — | See F13.04. | Per definition. |
| E17 | Absorption (TD) | rec 2026-10-12 | `FL-SIG-ABSORPTION` | DOM Sig column shows A at the prices of FL-SIG-ABSORPTION within its lookback (visual). | Per docs/TAPE.md rule. |
| E18 | Stop Run / Stop Spotter (TD) | rec 2026-10-12 | `FL-SIG-SWEEPS` | MBO panel Stop Spotter at 11:58: each entry is a stop-run sweep of FL-SIG-SWEEPS (pools per definition). | Per definition (proxy stated). |
| E19 | Cumulative iceberg / stop | rec 2026-10-12 | `FL-SIG-SEEK` | See F13.02. | Per F13.02. |
| E20 | Liquidity Tracker / Regime | rec 2026-10-12 | — | Regime strip and Liquidity Tracker at 11:58 vs DEFINITIONS (no independent TD Regime in the harness yet). | Per definition. |
| E21 | Option profile | Schwab, live RTH | — | See F14.01. | Per F14.01. |
| E22 | Option levels | Schwab, live RTH | — | See F14.02. | Per F14.02. |
| E24 | Option envelopes | Schwab, live RTH | — | See F14.02. | Per F14.02. |
| E26 | Expected move | Schwab, live RTH | — | See F14.05. | Per F14.05. |
| E27 | GEX profile | Schwab, live RTH | — | See F14.03. | Per F14.03. |
| E28 | TD GEX Heatmap | Schwab, live RTH | — | See F14.03. | Per definition. |
| E29 | TD Hedging Profile | Schwab, live RTH | — | See F14.04. | Per definition. |
| E32 | Option volume pane | Schwab, live RTH | — | See F14.07. | Per F14.07. |
| E33 | Option summary (classic) | Schwab, live RTH | — | See F14.07. | Per F14.07. |
| F01 instrument-aware precision | Exact ticks / fractions | live RTH | `RP-TAPE` `PL-PRECISION` `PL-REGISTRY` | ZN and 6J must be among the replay's instruments for PL-PRECISION; else open their live DOM and compare. | Prices exact on the tick grid. |
| F02 accessible chart identity | Accessible names | none | `A11Y-NAMES` `PL-A11Y` | Narrator on: Tab into a chart, Shift+← / → read bars aloud; panel names read with instrument and state. | Names present and current. |
| F03 chart-library patch evaluation | Engineering backlog | none | `CH-LIBPIN` | Not an end-user check: 5.2.0 → 5.2.1 stays UNRESOLVED (decided outside acceptance). | Recorded decision; no automatic version change. |
| F04 chart workflow | Chart workflow (F06–F19) | rec 2026-10-12 | `CH-TIMEBARS` | Covered by F06–F19 rows. | All F06–F19 rows pass. |
| F05 flow/options exploration | Flow / options (F09–F15, E rows) | rec 2026-10-12, Schwab | `CH-FOOTPRINT` `FP-GROUP` `FP-IMBALANCE` `CH-PROFILE` `PROF-KINDS` `PROF-LEVELS` `TPO-IB` `STATS-COT` `RESET-SEGMENTS` | Covered by F09–F15 and E rows (their manual steps). | Those rows pass. |
| Watchlist and confluence | Watchlist, roll warning, confluence | live RTH | `PLL-WATCHLIST` | Confluence Identifier on an ESZ6 chart: its levels are the inputs it names (visual). | Values current; warning shown. |
| Scanner | Scanner | live RTH | `PL-SCANNER` `PLL-SCANNER` | None beyond PL-SCANNER and PLL-SCANNER. | Sorted values equal stats. |
| Correlation viewer | Correlation viewer | rec 2026-10-12 | `PL-CORRELATION` `CORR-CAPTIONS` | None beyond PL-CORRELATION and CORR-CAPTIONS. | Coefficient equals independent calculation. |
| Runtime tool installation | Runtime tools | none | `PL-TOOL` | See F19.07. | Per F19.07. |
| Read-only diagnostics | Diagnostics | live RTH | `PL-DIAGNOSTICS` | None beyond PL-DIAGNOSTICS. | Report matches state. |
| Manual prep and session review | Prep / review | user files | — | Open the local prep / review output for the last session. | No fabricated facts. |
| Preserved history and provenance | Preserved data, provenance | rec 2026-10-12 | `PL-COVERAGE` | A damaged segment (if any) is named with records read / dropped; PL-COVERAGE compares counts. | Drops counted and shown. |
| Full trading-day coverage | Overnight and extended hours | live RTH | `PL-DAY-COVERAGE` | None beyond PL-DAY-COVERAGE for the target's session. | No gap in coverage. |
| Durable history and shared events | Durable history | rec 2026-10-12, live RTH | `BUD-REOPEN-EXACT` `END-LOSS` | Kill-free restart: replay reopens exactly. | Zero dropped durable trades. |
| One provider owner and controlled transition | Provider ownership | live RTH | `END-LOSS` | R|Trader Pro stays connected through a desk stop / start. | Zero heartbeat-lost exits. |
| Backup and recovery | Backup and recovery | none | — | Not exercised by the harness: bounded preservation evidence only. | Recorded scope. |

A row passes when every automated check listed PASSes on a `desk` run and its manual step passes on the desk; SKIP (data or panel not present) is not a pass. A budget miss is a defect for the acceptance wave, not a reason to change the budget (DEFINITIONS).
