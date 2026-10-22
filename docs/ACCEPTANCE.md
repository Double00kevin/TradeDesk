# Final acceptance matrix

Generated from `scripts/acceptance/matrix.mjs` (`node scripts/acceptance/matrix.mjs --write`); edit that file, not this one. Every Complete row of [PROJECT](../PROJECT.md#full-feature-checklist) outside the [licensed-data appendix](../PROJECT.md#appendix--requires-licensed-data-outside-complete) — F06.01–F19.08, the E records and the additional retained capabilities — with its automated check(s) and/or one manual step, the data it needs and how it passes. Budgets: [DEFINITIONS](DEFINITIONS.md#budgets). Commands: [RUNBOOK](../RUNBOOK.md#final-acceptance).

**Results produced in the container or from the synthetic fixture are harness checks, never acceptance.** Acceptance is a run on Kevin's desk against the 2026-10-12 recording, a live RTH session and Schwab, each report labelled `desk`.

Data: *rec 2026-10-12* = replay of the 12-instrument recording (default target 11:58:00 CT); *live RTH* = live Rithmic 08:30–15:00 CT with recording on; *Schwab* = TradeDesk's own Schwab connection (stocks / ETFs, chains); *user CSV / files* = Kevin's own files; *none* = no market data.

## Automated checks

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

## Matrix

| Row | Target | Data | Automated | Manual step | Pass |
|---|---|---|---|---|---|
| F06.01 | Second … monthly bars; history window | rec 2026-10-12 | `CH-TIMEBARS` | 1D / 1W / 1Mo on ESZ6 at 11:58: day bar OHLCV = recording; history window menu changes days loaded. | Bars equal independent values; empty periods have no bar. |
| F06.02 | Trade-count, volume, absolute-delta bars | rec 2026-10-12 | `CH-TICKBARS` `CH-VOLBARS` | Delta bars 500: readout overshoot shown; "no side" note when sides are absent. | No trade split; volumes sum to the tape. |
| F06.03 | Range, Renko, Vol Bars, P&F | rec 2026-10-12 | — | Range 8, Renko 4, 8/4VB, 4x3PF on ESZ6: one bar of each re-derived from the recording. | OHLC / rows equal the rules in docs/CHART.md#bars. |
| F06.04 | Tick vs minute history precision | rec 2026-10-12, live RTH | — | Switch history precision minute ↔ tick-only; shaded band and readout source change. | Band and source shown; tape bars unchanged. |
| F06.05 | Series modes, delta colour, volume width | rec 2026-10-12 | — | Cycle line / candle / OHLC / body / hidden + colour by delta + volume width. | Studies identical across modes; drawn as named. |
| F06.06 | Price line, countdown, prev-close change, session markers | rec 2026-10-12 | — | Paused replay: countdown fixed; previous-close change vs Friday close. | Values equal the recording / history. |
| F06.07 | Pan, scale, fit, return-to-latest, follow | rec 2026-10-12 | `BUD-INPUT` | Drag / wheel / PgUp / End / F fit on a chart; other charts unchanged. | Navigation local to the chart; input latency in budget. |
| F07.01 | Drawing types | rec 2026-10-12 | — | Draw each type once; Ctrl+Z / Ctrl+Y; keyboard nudge. | Anchors on bars and whole ticks; undo exact. |
| F07.02 | Box profile, drawing styles | rec 2026-10-12 | — | Box profile 11:00–11:50 total / POC vs recording; save and apply a style. | Box totals equal the recording. |
| F07.03 | Copy drawings, annotation files | rec 2026-10-12 | — | Copy 3 drawings ESZ6 → ESZ6 → NQZ6 (keep-prices question); export / import. | Identical drawings; another instrument asks first. |
| F07.04 | Crosshairs, zoom selection, detached readout | rec 2026-10-12 | — | Linked crosshair on two ESZ6 charts; zoom box; Inspector follows hover. | Linked line only on same instrument. |
| F07.05 | Hover OHLCV, study values, execution detail | rec 2026-10-12 | `CH-TIMEBARS` | Hover the 11:55 bar: readout / Inspector values vs recording. | Hover values equal the statistics grid and recording. |
| F07.06 | HTF overlay, highlighting, extend prior values | rec 2026-10-12 | — | HTF 30 m vertical, newest 3, prior values extended on a wide chart. | HTF OHLC equal 30 m bars. |
| F07.07 | Reward / risk measurement | rec 2026-10-12 | — | Long R:R drawing: stop / target first-touch times vs recording. | Touch times equal the recording. |
| F08.01 | Study instances | rec 2026-10-12 | — | Add two VWAP instances, rename, hide, reorder, move to lower pane. | Each instance independent; saved with workspace. |
| F08.02 | Study inputs | rec 2026-10-12 | — | SMA on volume and on another study; MBO input on a replay chart. | Values follow the chosen input. |
| F08.03 | MA family and conventional studies | rec 2026-10-12 | — | Add 5 register studies; compare last values with the TA-Lib reference script. | Within the documented tolerance. |
| F08.04 | Rolling / session / anchored VWAP | rec 2026-10-12 | `DOM-VWAP` | Chart session VWAP and anchored VWAP from 09:00: values at 11:55. | Session VWAP = Σp·v ÷ Σv. |
| F08.05 | Classic / filtered delta | rec 2026-10-12 | `CH-CVD` | Deep Delta four size ranges on 5 m: last bar values vs recording. | Classic CVD = session delta; filtered by size. |
| F08.06 | TD Pace & Pressure | rec 2026-10-12 | — | Add TD Pace & Pressure; one bar re-derived per docs/DEFINITIONS.md. | Matches the definition's pass example. |
| F08.07 | TD Effort, Wall, opening-range projection | rec 2026-10-12 | — | TD Effort zones and TD Opening Range Projections at 11:58 vs definitions. | Matches definitions' pass examples. |
| F08.08 | Study / drawing alert conditions | rec 2026-10-12 | — | Price-cross alert on a drawing during replay play: toast, sound, log entry. | Fires once at the crossing print. |
| F08.09 | Session / gap / swing / speed studies | rec 2026-10-12 | — | Add Gap Detector, Swing Point (TD), Speed of Tape: values at 11:58. | Match the register definitions. |
| F09.01 | Footprint modes and displays | rec 2026-10-12 | `CH-FOOTPRINT` | Cycle bid/ask, volume, delta, delta + volume; boxes ↔ histograms. | Cells equal the recording in every mode. |
| F09.02 | Grouping, size filters, formats, colours | rec 2026-10-12 | — | Footprint 4-tick grouping and size filter ≥ 10: one bar vs recording. | Grouped / filtered totals equal raw; disclosed. |
| F09.03 | Imbalance / dominant highlights | rec 2026-10-12 | — | Ratio 3, min 5 on 11:00–11:50: marks vs independent imbalances. | Marks at exactly those rows. |
| F09.04 | Profile kinds and scopes | rec 2026-10-12 | `CH-PROFILE` | VP-LAY composite and visible-range profiles: total / POC vs recording. | POC / VA per the desk definition. |
| F09.05 | POC, developing POC, VA, nodes, values | rec 2026-10-12 | `CH-PROFILE` | Developing POC at 10:00 and naked POC touch time vs recording. | Equal to independent values. |
| F09.06 | TPO, splitting, filters, IB | rec 2026-10-12 | `CH-TPO` | RTH TPO + IB 60 m: IB high / low vs recording. | TPO counts and VA equal; IB equal. |
| F09.07 | Bar statistics, COT | rec 2026-10-12 | `CH-TIMEBARS` | Grid rows COT H / L and COT % on 3 bars vs recording. | Every grid value equals raw. |
| F09.08 | Overlays honour exchange time / ETH-RTH reset | rec 2026-10-12 | — | RTH split: session rows restart 08:30; custom window 09:00–11:00. | Segments start at the reset times. |
| F10.01 | Time & Sales | rec 2026-10-12, live RTH | `RP-TAPE` `TAPE-NEWEST` `BUD-DATALAT` | Live: prints show BUY / SELL and order ids; filter by size. | Rows equal the recording; metadata shown. |
| F10.02 | Bubbles modes and filters | rec 2026-10-12 | — | Bubbles volume / delta / split, size filter 20: count vs prints ≥ 20. | Bubble count equals qualifying prints. |
| F10.03 | Large-trade thresholds and styling | rec 2026-10-12 | — | Adaptive threshold on: shown threshold vs the trailing rule. | Threshold per docs/TAPE.md. |
| F10.05 | Tape speed, burst, filtered history | rec 2026-10-12 | — | Instant speed and burst at 11:55; scroll back with a size filter. | Speed equals prints per window from the recording. |
| F11.01 | Ladder, spread, resting sizes | rec 2026-10-12, live RTH | `DOM-BBO` `BUD-DATALAT` | Live DOM: "book ready + MBO", spread ticks match best bid / ask. | Best bid / ask equal the recording. |
| F11.02 | MBP / MBO and order-size filter | rec 2026-10-12, live RTH | — | Switch MBP ↔ MBO; min order size 5 hides smaller orders. | Level sizes equal the book source. |
| F11.03 | DOM columns | rec 2026-10-12 | — | Reorder, resize, hide a column; reload keeps it. | Columns saved and drawn as set. |
| F11.04 | Independent DOM profiles | rec 2026-10-12 | — | Two DOM profiles: daily and user reset; reset one only. | Each profile independent. |
| F11.05 | Instrument context | rec 2026-10-12, live RTH | `RP-SESSION` | DOM context line: prior close / open change vs history. | Session totals equal the recording. |
| F11.06 | Recenter, inspection, rebuild / stale | rec 2026-10-12, live RTH | — | Recenter (C), manual scroll, simulated stale state shown after a source stop. | States labelled; recenter exact. |
| F12.01 | Heatmap bands with bubbles | rec 2026-10-12 | — | Heatmap chart at 11:58: band at the top bid level vs recorded book. | Resting size equals the book at that time. |
| F12.02 | Heatmap palette, filters, resolution | rec 2026-10-12 | — | Change palette, filter ≥ 50, depth 20, resolution; legend updates. | Filtered levels hidden; legend correct. |
| F12.03 | Added / removed liquidity, pull / stack | rec 2026-10-12 | — | Liquidity-flow pane: one bar's added / removed vs MBO lines. | Matches the recorded book changes. |
| F12.04 | Book speed, spread, depth, regime | rec 2026-10-12 | — | Book speed / spread panes and regime strip present at 11:58. | Spread equals ask − bid. |
| F12.05 | Historical depth on a shared clock | rec 2026-10-12 | `RP-CLOCK` | Two instruments' heatmaps after a seek show the same clock. | Every replay market at the seek target. |
| F13.01 | Iceberg / replenishment markers | rec 2026-10-12 | — | MBO panel at 11:58: one iceberg's evidence list vs MBO lines. | Evidence labelled native / inferred. |
| F13.02 | Stop-run markers, cumulative iceberg / stop | rec 2026-10-12 | — | Cumulative iceberg / stop totals in the MBO panel after a seek back. | Totals deduplicated, retracted on seek. |
| F13.03 | TD Reload bands | rec 2026-10-12 | — | Add TD Reload; one band vs DEFINITIONS example (MBP-inferred stated). | Matches the definition. |
| F13.04 | TD Liquidity Scan | rec 2026-10-12 | — | Add TD Liquidity Scan; value at 11:58 vs definition. | Matches the definition. |
| F13.05 | Absorption, wall, regime studies | rec 2026-10-12 | — | Absorption signal at 11:58 and TD Wall on DOM vs definitions. | Matches the definitions. |
| F13.06 | Model version, evidence, invalidation | rec 2026-10-12 | — | MBO signal inspection shows model id / version; seek back removes later ones. | No future signal after seek back. |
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
| F16.04 | Hypothetical scenarios, backtest import | rec 2026-10-12 | `PL-JOURNAL-HYPO` | Copy a chart reward/risk drawing → Scenario from the copied drawing: entry / stop / target carried over. | Labelled hypothetical; separate book. |
| F16.05 | Export, retention, privacy | user CSV | `PL-JOURNAL-EXPORT` | Export Kevin's journal (JSON, trades CSV) and keep the files; never delete his data in acceptance. | Export complete; deletion confirmed. |
| F17.01 | Search / browse exact contracts | live RTH | `PL-PICKER` `PLL-SEARCH` | None beyond PL-PICKER and PLL-SEARCH (live listed contracts). | Exact venue / expiry shown. |
| F17.02 | Registry fields | live RTH | `PL-REGISTRY` | None beyond PL-REGISTRY (ZN, 6J, ES against CME specifications). | Equal the exchange specification. |
| F17.03 | Capability matrix | live RTH, Schwab | `PLL-CAPS` | With Schwab connected and a stock watched, PLL-CAPS lists the Schwab row; reasons read sensibly. | Disabled features give reasons. |
| F17.04 | No fixed instrument allowlist | live RTH | `PLL-ADD` | None beyond PLL-ADD (HGZ6 chart + DOM during RTH). | Works without host changes. |
| F17.05 | Compare / overlay scales | rec 2026-10-12, live RTH | `PL-OVERLAY` | Overlay mapped by FX: refused until rate, source and as-of are given; label names them. | Mapping stated; values correct. |
| F18.01 | Calendars, trading dates, RTH / ETH / custom | rec 2026-10-12 | `PL-SESSIONS` | None beyond PL-SESSIONS (2026-10-12: 17:00 → 16:00 CT, RTH 08:30–15:00, CDT). | Equal the checked-in calendar. |
| F18.02 | Auction, halt / price-limit context | live RTH | `PL-MARKET-STATE` `PLL-MARKET-STATE` | On a holiday or halt day the chip shows closed / halted with the reason from the calendar table. | State equals the calendar. |
| F18.03 | Rollover vs continuous series | live RTH | `PL-ROLLS` | Continuous ES chart (daily, live history): roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels. | Roll per the roll calendar. |
| F18.04 | Corporate actions, symbol changes | Schwab | — | Sessions panel actions [AAPL split 2020-08-31 ratio 4]: adjusted closes before 08-31 = close ÷ 4 (Schwab daily bars). | Adjustment stated and applied. |
| F18.05 | Option exercise style, expiry, multiplier | Schwab | — | Instrument info of an SPX option (Schwab): European, cash-settled, multiplier 100 (SPXW PM, SPX AM). | Equal the contract specification. |
| F19.01 | Tabs, docking, pop-outs, saved arrangement | rec 2026-10-12 | `WS-POPOUT` `PL-WORKSPACE` | Desk restart (TradeDesk.cmd stop / start) between Save and Open workspace: layout and pop-out return. | Stable panel ids; pop-outs redraw. |
| F19.02 | Profile columns and lower panes | rec 2026-10-12 | `CH-PROFILE` `CH-CVD` `PL-PANES` | None beyond PL-PANES (sizes restored in PL-WORKSPACE). | Saved sizes restored. |
| F19.03 | Versioned configuration objects | none | `PL-CONFIG-OBJECTS` | Save a drawing style from a drawing's style dialog; a new drawing uses it after a reload. | Each object versioned and independent. |
| F19.04 | Option preset shortcuts | Schwab | `PL-PRESETS` | With Schwab connected each preset draws its chain part on the NQ chart (P1 bands … P7 GEX history). | Toggle restores settings. |
| F19.05 | Themes | none | `PL-THEME` | Look at High Contrast on Kevin's monitors: chart, DOM and a pop-out legible. | Applied in every window. |
| F19.06 | Screenshot / export | rec 2026-10-12 | `PL-EXPORT` | Paste the copied image into Paint: the caption strip (instrument, bars, time) is in the image. | CSV rows equal the recording. |
| F19.07 | Runtime tools | none | `PL-TOOL` | None beyond PL-TOOL (probe tool installed, run and removed through the desk). | Runs without rebuild; removal clean. |
| F19.08 | Keyboard, focus, DPI, hidden panels, endurance | live RTH | `BUD-FRAME` `BUD-INPUT` `BUD-DATALAT` `BUD-BHEAP` `BUD-HUB` `END-RUN` `PL-KEYS` | Move a pop-out to the second monitor and back: it redraws (Ctrl+F6 is PL-KEYS). | Budgets met; focus never changes data. |
| E01 | Deep Delta (TD) | rec 2026-10-12 | `CH-CVD` | DOM and chart Deep Delta with four ranges: one bar vs recording. | Filtered deltas equal raw. |
| E02 | Footprint (TD) | rec 2026-10-12 | `CH-FOOTPRINT` `CH-TIMEBARS` | See F09.01–F09.03. | Cells and statistics equal raw. |
| E03 | Volume profile (TD) | rec 2026-10-12 | `CH-PROFILE` | See F09.04. | Profile equals raw. |
| E04 | Swing profiles (TD) | rec 2026-10-12 | — | Session profiles "Swing legs": one leg's total / POC vs recording. | Equal the definition. |
| E05 | Profile values without histogram | rec 2026-10-12 | — | Profile values only: POC / VAH / VAL labels match CH-PROFILE. | Same numbers as the profile. |
| E06 | Bar statistics (TD) | rec 2026-10-12 | `CH-TIMEBARS` | See F09.07. | Grid equals raw. |
| E08 | TD Pace & Pressure | rec 2026-10-12 | — | See F08.06. | Per definition. |
| E09 | TD Effort | rec 2026-10-12 | — | See F08.07 (NQ, 40 Range). | Per definition. |
| E10 | TD Wall | rec 2026-10-12 | — | See F13.05. | Per definition (MBP-inferred stated). |
| E11 | TD Opening Range Projections | rec 2026-10-12 | — | See F08.07. | Per definition. |
| E12 | Pattern Builder | rec 2026-10-12 | `PL-PATTERN-RULE` `PL-PATTERN-STATS` | See F15.03 / F15.04. | Per F15.03. |
| E13 | Auto-backtester | rec 2026-10-12 | `PL-PATTERN-COSTS` | See F15.05. | Per F15.05. |
| E14 | Iceberg detector (TD) | rec 2026-10-12 | — | See F13.01. | Per F13.01. |
| E15 | TD Reload | rec 2026-10-12 | — | See F13.03. | Per definition. |
| E16 | TD Liquidity Scan | rec 2026-10-12 | — | See F13.04. | Per definition. |
| E17 | Absorption (TD) | rec 2026-10-12 | — | Signals column absorption at 11:58 vs the rule. | Per docs/TAPE.md rule. |
| E18 | Stop Run / Stop Spotter (TD) | rec 2026-10-12 | — | Stop Spotter list in the MBO panel at 11:58. | Per definition (proxy stated). |
| E19 | Cumulative iceberg / stop | rec 2026-10-12 | — | See F13.02. | Per F13.02. |
| E20 | Liquidity Tracker / Regime | rec 2026-10-12 | — | Regime strip and Liquidity Tracker at 11:58. | Per definition. |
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
| F02 accessible chart identity | Accessible names | none | `PL-A11Y` | Narrator reads a panel's name with instrument and data state. | Names present and current. |
| F03 chart-library patch evaluation | Engineering backlog | none | — | Not an end-user check: UNRESOLVED, decided outside acceptance. | Recorded decision. |
| F04 chart workflow | Chart workflow (F06–F19) | rec 2026-10-12 | `CH-TIMEBARS` | Covered by F06–F19 rows. | All F06–F19 rows pass. |
| F05 flow/options exploration | Flow / options (F09–F15, E rows) | rec 2026-10-12, Schwab | — | Covered by F09–F15 and E rows. | Those rows pass. |
| Watchlist and confluence | Watchlist, roll warning, confluence | live RTH | `PLL-WATCHLIST` | Confluence Identifier on an ESZ6 chart: its levels are the inputs it names (visual). | Values current; warning shown. |
| Scanner | Scanner | live RTH | `PL-SCANNER` `PLL-SCANNER` | None beyond PL-SCANNER and PLL-SCANNER. | Sorted values equal stats. |
| Correlation viewer | Correlation viewer | rec 2026-10-12 | `PL-CORRELATION` | Change the scale selector (%, indexed, ratio): caption states the mapping. | Coefficient equals independent calculation. |
| Runtime tool installation | Runtime tools | none | `PL-TOOL` | See F19.07. | Per F19.07. |
| Read-only diagnostics | Diagnostics | live RTH | `PL-DIAGNOSTICS` | None beyond PL-DIAGNOSTICS. | Report matches state. |
| Manual prep and session review | Prep / review | user files | — | Open the local prep / review output for the last session. | No fabricated facts. |
| Preserved history and provenance | Preserved data, provenance | rec 2026-10-12 | `PL-COVERAGE` | A damaged segment (if any) is named with records read / dropped; PL-COVERAGE compares counts. | Drops counted and shown. |
| Full trading-day coverage | Overnight and extended hours | live RTH | `PL-DAY-COVERAGE` | None beyond PL-DAY-COVERAGE for the target's session. | No gap in coverage. |
| Durable history and shared events | Durable history | rec 2026-10-12, live RTH | `BUD-REOPEN-EXACT` `END-LOSS` | Kill-free restart: replay reopens exactly. | Zero dropped durable trades. |
| One provider owner and controlled transition | Provider ownership | live RTH | `END-LOSS` | R|Trader Pro stays connected through a desk stop / start. | Zero heartbeat-lost exits. |
| Backup and recovery | Backup and recovery | none | — | Not exercised by the harness: bounded preservation evidence only. | Recorded scope. |

A row passes when every automated check listed PASSes on a `desk` run and its manual step passes on the desk; SKIP (data or panel not present) is not a pass. A budget miss is a defect for the acceptance wave, not a reason to change the budget (DEFINITIONS).
