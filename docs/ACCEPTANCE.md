# Final acceptance matrix

Generated from `scripts/acceptance/matrix.mjs` (`node scripts/acceptance/matrix.mjs --write`); edit that file, not this one. Every Complete row of [PROJECT](../PROJECT.md#full-feature-checklist) outside the [licensed-data appendix](../PROJECT.md#appendix--requires-licensed-data-outside-complete) — F06.01–F19.08, the E records and the additional retained capabilities — with its automated check(s) and/or one manual step, the data it needs and how it passes. Budgets: [DEFINITIONS](DEFINITIONS.md#budgets). Commands: [RUNBOOK](../RUNBOOK.md#final-acceptance).

**Results produced in the container or from the synthetic fixture are harness checks, never acceptance.** Acceptance is a run on Kevin's desk against the 2026-10-12 recording, a live RTH session and Schwab, each report labelled `desk`.

Data: *rec 2026-10-12* = replay of the 12-instrument recording (default target 11:58:00 CT); *live RTH* = live Rithmic 08:30–15:00 CT with recording on; *Schwab* = TradeDesk's own Schwab connection (stocks / ETFs, chains); *Alpaca* = TradeDesk's own Alpaca connection (US stocks / ETFs: trades, quotes, minute bars; keys stored by Kevin with `TradeDesk.cmd alpaca-keys`; the `iex` feed unless Algo Trader Plus is held); *user CSV / files* = Kevin's own files; *none* = no market data.

## Automated checks

Checks marked `--suite charts` run with `node scripts/acceptance/run.mjs --suite charts` (after the base checks, through the desk's real UI; `--two-at "<Chicago time>"` chooses the two-session target, default the run's); `node scripts/acceptance/run.mjs --print-expected charts` prints the expected values its remaining manual steps need.

Manual steps that are a look name a screenshot of `node scripts/acceptance/run.mjs --suite looks` (on the same replay; `--day 2026-10-23` for the two-session ones): it sets up each look's view, saves `screens/looks-*.png` and writes `looks.md` (per screenshot: rows, what to look for, numbers re-derived by the harness). Looks are reported as LOOK, never PASS: the step passes when the PM accepts the screenshot. The TD Reload / TD Wall looks are framed where the harness's own reading finds a band / wall (the primary at the target, else a whole-day scan of each instrument and a seek there, `--looks-scan target` to stay at the target), with that reading's list in `looks.md`.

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
| `CH-VOLUME-PANE` | run.mjs --suite charts | Volume pane with no-side volume left out and a 3-bar average (DEFINITIONS #volume-study): the newest 12 visible 5-min values = buy + sell per bar and their 3-bar means; units contracts |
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
| `BUD-DATALAT` | budgets.mjs | live data latency (the hub's receive time of the print, from the recording → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms |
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
| `PL-PATTERN-INPUTS` | platform.mjs | Pattern Builder editor: register studies (tddeltapct, tdimportant, tdprofvals) and Dynamic POC are offered as rule studies and Deep Delta offers the Order unit; the rule close > Dynamic POC (poc) run on 5-min bars (long, exit after 3): every hit (bar time, ticks), complete bars and exit-pending = the harness's own developing POC from the recorded prints (DEFINITIONS B4) |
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
| `PL-REPLAY-PACING` | platform.mjs | Replay panel speed 10×, play for 60 s wall time, pause: replay clock samples every 250 ms — overall rate 9.0–11.0 replay s per wall s, every sliding 5-s window 5–15×, no wall interval > 1 s with the browser store's clock unchanged, the primary chart redraws a newer store version in every 5-s window its tape grew; the tape equals the recording at the paused clock (DEFINITIONS P1) |
| `PL-POPOUT-SIZE` | platform.mjs | a tape panel popped out (Window → Pop out active panel), its window resized like the user does (window bounds): content size after each of 3 page refreshes within ±2 px of the size set, no drift; the saved layout holds that size (DEFINITIONS P2, docs/WORKSPACE.md §3) |
| `PL-RESTART` | platform.mjs | opt-in (--with-restart, PM on the desk): chart + popped-out DOM + tape, Window → Save workspace as…, the desk stopped with TradeDesk.cmd stop and started again, the saved replay reopened from the Replay panel, Window → Open workspace…: same panel ids / kinds / instruments, pop-out back at its size (±2 px), chart draws, replay clock = before (DEFINITIONS P3); SKIP without the flag |
| `PL-ASOF` | platform.mjs | Gamma panel on a replay of NQ (or ES) positioned after a stored QQQ (SPY) capture: the As-of list = the stored capture times (that day and the previous stored day) at or before the replay's cap, the AS-OF line = the latest capture at or before it (time, spot, ×ratio to the future recorded with it); an earlier capture chosen from the list shows that capture only; gex-chain at a time between captures returns the earlier one, rows equal the file (DEFINITIONS P4) |
| `PL-PREP` | platform.mjs | Prep panel on a replay of the primary: during a session 'unavailable: no completed session' (nothing guessed); after the next 17:00 CT open the prior session's open / high / low / close / POC / VAH / VAL / volume / trades and coverage = the harness's reading of the recording; Save prep with two key levels → version 1 (docs/SCANNER.md#prep, DEFINITIONS P5) |
| `PL-REVIEW` | platform.mjs | Review panel on the same replay: the completed session's O / H / L / C / volume, the prep used ('written after the open'), each key level touched or not with its first-touch time (UTC) = the recording; journal trades read only (docs/SCANNER.md#prep, DEFINITIONS P5) |
| `PLL-WATCHLIST` | platform-live.mjs | Watchlist (live): each row's Last and Volume = today's recording at the moment read (± 3 s receive time); equity futures: days to expiry and the ≤ 8-day roll warning = the harness's third-Friday rule |
| `PLL-SCANNER` | platform-live.mjs | Scanner (desk markets, live) sorted by Volume ▼: order descending, volumes = recording (± 3 s), contract title names the expiry, Data codes present |
| `PLL-SEARCH` | platform-live.mjs | picker on the live source, Contracts… NQ → Listed contracts: NQZ6 with expiry 2026-12-18 (read-only reference lookup) |
| `PLL-CAPS` | platform-live.mjs | instrument details from the Scanner for each live source: capability header names the source; every desk feature not enabled gives its reason |
| `PLL-ADD` | platform-live.mjs | a non-ES/NQ product (default CME:NKDZ6, an entitled CME product; COMEX depth is not subscribed) chosen in a chart's picker and opened in a DOM: data arrives, DOM draws; removed from the watch list at restore |
| `PLL-MARKET-STATE` | platform-live.mjs | status-bar chips of live CME equity-index markets = the harness's weekday schedule at this moment |
| `PL-PROVENANCE` | platform-final.mjs | the day's provenance manifest the desk builds (hub provenance-build): every recording file's path, bytes and SHA-256, its records, each instrument's GAP count and missing hours = the harness's own reading of the files; Replay panel → Provenance names that version and file count |
| `PL-BACKUP` | platform-final.mjs | TradeDesk.cmd backup (scripts/desk/backup.mjs) of the desk runtime into a temporary folder: files = the harness's own listing of the DEFINITIONS P1 desk-state set with equal SHA-256, no credential / log / process / cache file; scratch-restore verification n of n; a restore into a new scratch runtime gives equal hashes; a restore against the running desk is refused |
| `PL-EMCAL` | platform-final.mjs | expected-move calibration (hub em-calibration): every observation the capture files allow is kept; z of kept observations = |ΔS| ÷ the harness's own expected move (OPTIONS §3–5, §13); 'insufficient sessions' until 20 daily pairs / 10 sessions + 100 windows, then 1σ / 2σ hits = the kept z |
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
| `FL-DOM-FEATURES` | run.mjs --suite flow | DOM Sig column (all kinds) and Spread strip turned on from its dialogs, on a replay of a recording: every feature it uses is listed "limited — as recorded" (replays hold only what was recorded), none disabled, no ⊘ header and no "Disabled —" line |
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
| `FL-TAPE-BURST` | run.mjs --suite flow | Time & Sales header at the target, contracts then prints: BURST shown exactly when the instant value is > 0 and ≥ the p95 re-derived from the recording (else "p95 n" / warming up) |
| `FL-TAPE-SPEED-EARLIER` | run.mjs --suite flow | Time & Sales header after the seek back 10 min (FL-SIG-SEEK): instant speed, p95 and BURST = re-derived from the recording at that clock (the F10.05 "earlier time" step) |
| `FL-BUBBLE-HOVER` | run.mjs --suite flow | Pointer over the newest automatic-threshold bubble at its computed position: the tooltip names the print's price and "auto 99.5th pct of N groups … = X" with N and X = the trailing-30-min reference re-derived for its minute |
| `FL-DEEPDELTA-CHART` | run.mjs --suite flow | Chart Deep Delta study (Studies dialog: ranges [1,5), [5,20), [20,∞), all; volume unit) on 1-min bars: newest bar delta, shadow high / low and no-side volume per range = recorded prints |
| `FL-DOM-RESIZE` | run.mjs --suite flow | DOM Bid column header edge dragged 30 px right with the pointer: width = drag ÷ the panel's width scale (saved); after a page reload the same width is drawn |
| `FL-DOM-PROFILE-PLAY` | run.mjs --suite flow | Replay playing at 10×: "Reset this profile" from the header menu, then pause: the reset profile = volume per price of the prints placed at or after the saved reset time up to the paused clock; the session profile = session volume (recording read to that clock) |
| `FL-DOM-BIGTRADES` | run.mjs --suite flow | DOM Big Trades column (Catalog: minimum = p99 of order sizes, last 10 minutes): count · largest per price = aggressive orders (aggressor id, else source time + side; no-side print alone) at their volume-weighted tick, re-derived; footer grouping counts |
| `FL-DOM-SIGCOL` | run.mjs --suite flow | DOM Signals column (lookback 600 s): A at re-derived absorption levels, S / W at re-derived sweeps' last price (stop run / other), I at the hub's native icebergs (detection: FL-SIG-ICEBERG) = every visible row's marks |
| `FL-DOM-POC` | run.mjs --suite flow | DOM POC Dynamic column: developing POC / VAH / VAL (70 %) and the minute path of POCs, and the POC / VAH / VAL / p1–p3 marks of the visible rows = the session prints re-derived |
| `FL-DOM-SESSIMB` | run.mjs --suite flow | DOM Session Imbalance column: buy / sell imbalance prices (ratio 3, minimum 50, zero opposite skipped), stacked runs of 3, session ratio and no-side volume = the session prints re-derived |
| `FL-DOM-VSWING` | run.mjs --suite flow | DOM Volume Swing column (60 s bars, reversal 20 ticks): the last four marks (H / L leg volume at the ending swing, developing leg h / l … at its extreme) = Zig Zag legs re-derived from the session's bars |
| `FL-DOM-DELTABAR` | run.mjs --suite flow | DOM Delta Bar strip (30 s, 20 bars): each bar's start, delta and no-side volume = the session prints re-derived |
| `FL-DOM-CVD` | run.mjs --suite flow | DOM CVD strip (30 s points): prints ≥ the p80 print size (at least 2), then aggressive orders ≥ 2 × that: value, no-side volume and every point = re-derived with the same filter |
| `FL-DOM-BOOKSPEED` | run.mjs --suite flow | DOM Book Speed strip (60 s, 4-column mean): current value, gaps and coverage (columns, %, text) = book updates per 250 ms column re-derived from the recorded lines at the desk's column times |
| `FL-DOM-SPREADSTRIP` | run.mjs --suite flow | DOM Spread strip (60 s, EMA 4): newest raw spread, smoothed value, min / max / mean and gaps = the rebuilt book's best ask − best bid at the desk's column times |
| `FL-DOM-ICESTOP` | run.mjs --suite flow | DOM Cumulative Iceberg / Stop strip (E19, 60 s points): bucket starts and cumulative iceberg / stop values = the E19 ledger of the hub's signals (size histories) re-booked independently |
| `FL-DOM-VWAP-PERIODS` | run.mjs --suite flow | DOM VWAP column for each period (session, RTH, week, month, anchored 60 min back, rolling 300 s / 15 min / 500 orders; ±1 / ±2 σ, then 0.1 / 0.25 %): VWAP and envelopes (ticks) = re-derived from the prints the period selects |
| `FL-HEAT-PIXELS` | run.mjs --suite flow | Heatmap (1 tick per row, size filter 50 hide): at computed pixels of the last 30 s, levels held ≥ 50 are drawn (colour ≠ background) and levels held below 50 are not (background), resting sizes from the rebuilt book |
| `FL-LIQFLOW-DRAW` | run.mjs --suite flow | Liquidity added − removed pane: each of the last 10 bars is drawn at its computed x in the up colour when net > 0, the down colour when net < 0, nothing for a gap; net = added − removed and removed by executions ≤ removed in the inspection data |
| `FL-REGIME-STRIP` | run.mjs --suite flow | TD Regime strip directly under the price plot (never over it): every classified minute cell drawn at its x (colour ≠ background); its label in the readout; spread and book-speed panes drawn |
| `FL-HEAT-POPOUT` | run.mjs --suite flow | Both heatmaps popped out: each draws in its own window at the shared replay clock (store at the target, newest heat column on the last grid time ≤ target, heat pixels drawn); returned to the main window afterwards |
| `FL-SIG-EVIDENCE` | run.mjs --suite flow | MBO panel: a click on an iceberg / sweep / absorption row opens model id and version (td-iceberg / td-sweep / td-stop-run / td-absorption v3), evidence lines with the re-derived order id, fills, peak / levels, prints, size / threshold, and the invalidation line exactly when broken |
| `FL-SIG-CUMTEXT` | run.mjs --suite flow | MBO panel cumulative line (text the user reads) before and after the seek back: iceberg and stop-run totals = the ledger of the signals known by each clock |
| `ST-MA` | run.mjs --suite studies | Moving Average SMA / EMA / WMA / SMMA / DEMA / TEMA / HMA / VWMA 20, offset 3, EMA 9 of hl2, SMA 5 of volume (pane), WMA 7 of trades: newest 40 one-minute bars (bar cursor) = independent formulas |
| `ST-T3` | run.mjs --suite studies | Tillson T3 5 / 0.7 and 8 / 0.5: newest 40 one-minute bars (bar cursor) = six chained EMAs with Tillson's coefficients |
| `ST-STDEV` | run.mjs --suite studies | Standard deviation 20 population and 10 sample: newest 40 one-minute bars (bar cursor) = independent |
| `ST-BOLLINGER` | run.mjs --suite studies | Bollinger 20 / 2 with SMA, EMA, WMA, SMMA middle; sample σ × 1.5: middle / upper / lower newest 40 one-minute bars (bar cursor) |
| `ST-RSI` | run.mjs --suite studies | RSI 14 Wilder, SMA (Cutler), EMA smoothing; RSI 9 of delta: newest 40 one-minute bars (bar cursor) |
| `ST-MACD` | run.mjs --suite studies | MACD 12 / 26 / 9 EMA and SMA / SMA: MACD, signal, histogram newest 40 one-minute bars (bar cursor) |
| `ST-MOMENTUM` | run.mjs --suite studies | Momentum 10 (close) and 4 (ohlc4): newest 40 one-minute bars (bar cursor) |
| `ST-ROC` | run.mjs --suite studies | Rate of change 10 and 5: newest 40 one-minute bars (bar cursor) |
| `ST-KST` | run.mjs --suite studies | KST (Pring 10/15/20/30, 10/10/10/15, signal 9): KST and signal newest 40 one-minute bars (bar cursor) |
| `ST-LINREG` | run.mjs --suite studies | Linear regression 20 (close) and 8 (hlc3): endpoint value and slope newest 40 one-minute bars (bar cursor) |
| `ST-REGCHANNEL` | run.mjs --suite studies | Regression channel 100 / 2 σ of residuals and 30 / 1 × largest residual: middle / upper / lower newest 40 one-minute bars (bar cursor) |
| `ST-ICYCLE` | run.mjs --suite studies | Inverse Cyber Cycle α 0.07 and 0.2 (hl2), two-line 10 / 28 (A, B, cross): newest 40 one-minute bars (bar cursor) = Ehlers cycle → 100·tanh |
| `ST-ATR` | run.mjs --suite studies | ATR 14 Wilder, SMA, EMA: newest 40 one-minute bars (bar cursor) |
| `ST-KELTNER` | run.mjs --suite studies | Keltner 20 / 2 / 10 EMA + ATR, SMA middle, high − low range bands: newest 40 one-minute bars (bar cursor) |
| `ST-DONCHIAN` | run.mjs --suite studies | Donchian 20 and 5: upper / middle / lower newest 40 one-minute bars (bar cursor) |
| `ST-STOCHASTIC` | run.mjs --suite studies | Stochastic 14 / 3 / 3 SMA and EMA smoothing: %K / %D newest 40 one-minute bars (bar cursor) |
| `ST-WILLIAMS` | run.mjs --suite studies | Williams %R 14: newest 40 one-minute bars (bar cursor) |
| `ST-CCI` | run.mjs --suite studies | CCI 20: newest 40 one-minute bars (bar cursor) |
| `ST-ADX` | run.mjs --suite studies | ADX / DMI 14 / 14 and 7 / 10 (Wilder): ADX, +DI, −DI newest 40 one-minute bars (bar cursor) |
| `ST-AROON` | run.mjs --suite studies | Aroon Up / Down 25: newest 40 one-minute bars (bar cursor) |
| `ST-AROONOSC` | run.mjs --suite studies | Aroon Oscillator 25 and 10: newest 40 one-minute bars (bar cursor) |
| `ST-AO` | run.mjs --suite studies | Awesome Oscillator 5 / 34: newest 40 one-minute bars (bar cursor) |
| `ST-CHAIKIN` | run.mjs --suite studies | Chaikin A/D line and oscillator 3 / 10: newest 40 one-minute bars (bar cursor) |
| `ST-ICHIMOKU` | run.mjs --suite studies | Ichimoku 9 / 26 / 52 / 26: conversion, base, spans A / B at the bar, lagging newest 40 one-minute bars (bar cursor) |
| `ST-PSAR` | run.mjs --suite studies | Parabolic SAR 0.02 / 0.02 / 0.2 and 0.01 / 0.01 / 0.1: SAR and trend newest 40 one-minute bars (bar cursor) from the second reversal |
| `ST-SUPERTREND` | run.mjs --suite studies | Super Trend 10 / 3 Wilder and SMA ATR: value and trend newest 40 one-minute bars (bar cursor) |
| `ST-STDIFF` | run.mjs --suite studies | Super Trend Difference 10 / 3 and SMA ATR × 2: close − Super Trend newest 40 one-minute bars (bar cursor) |
| `ST-ZIGZAG` | run.mjs --suite studies | Zig Zag 20 and 6 ticks, 0.05 %, 2 × ATR 14: last confirmed swing, direction, provisional extreme newest 40 one-minute bars (bar cursor) from the second pivot |
| `ST-PML` | run.mjs --suite studies | Price Movement Levels: open + 0.5 % × 3, 8 ticks × 2, grow (3 ticks), custom time base, prior close (two-session replay): base and ±1…5 newest 40 one-minute bars (bar cursor) |
| `ST-PIVOTS` | run.mjs --suite studies | Pivot Points classic, Fibonacci, Camarilla, Woodie of the prior session (two-session replay); week / month periods (null: no complete earlier period) |
| `ST-ADR` | run.mjs --suite studies | ADR 1 session (prior high − low; targets from the session low / high so far), 10 sessions and 1 week (null without them), two-session replay |
| `ST-SWING` | run.mjs --suite studies | Swing Point 3 / 3 (library) and 2 / 2 (TradeDesk): confirmed and provisional highs / lows newest 40 one-minute bars (bar cursor) |
| `ST-FVG` | run.mjs --suite studies | FVG Identifier library (0 ticks, age 500) and TradeDesk (1 tick, 50 % mitigation): newest open zones, open / mitigated counts newest 40 one-minute bars (bar cursor) |
| `ST-GAPS` | run.mjs --suite studies | Gap Detector library ETH, RTH and minimum size (two-session replay): gap, prior close, open, filled; TradeDesk bar-to-bar gaps: remaining zone, % and count newest 40 one-minute bars (bar cursor) |
| `ST-DIVERGENCE` | run.mjs --suite studies | Divergence Detector library (RSI / MACD histogram, swings 3 / 3) and TradeDesk (Zig Zag 20 vs session CVD; RSI): signal newest 40 one-minute bars (bar cursor) |
| `ST-VOLSWING` | run.mjs --suite studies | Volume Swing library (0.1 %, 6 ticks) and TradeDesk (20, 6 ticks): leg / last leg volume, delta, travel, volume per tick newest 40 one-minute bars (bar cursor) |
| `ST-SESSIMB` | run.mjs --suite studies | Session Imbalance (TradeDesk; 3 / 50 / 3 skip, and minimum zero rule): ratio, buy / sell rows, stacked zones, unsided bars newest 40 one-minute bars (bar cursor) |
| `ST-SHIFT` | run.mjs --suite studies | Shift Candle (TradeDesk; run 3, 1.5, beyond on / off): signal newest 40 one-minute bars (bar cursor) |
| `ST-AGAP` | run.mjs --suite studies | Auction Gap Tracker RTH 4 ticks and ETH 1 tick (two-session replay): gap, previous close, open, fill %, filled |
| `ST-IMPORTANT` | run.mjs --suite studies | Important Levels (two-session replay): prior H / L / C and POC / VAH / VAL, open, session high / low, overnight high / low, until touched |
| `ST-ABSOLUTE` | run.mjs --suite studies | Absolute Levels grid 100 ticks and 8 ticks: below / above the close, loaded high / low newest 40 one-minute bars (bar cursor) |
| `ST-CONFLUENCE` | run.mjs --suite studies | Confluence Identifier (TradeDesk; tape-only sources: session VWAP, developing POC, IB): strongest cluster price, score, count, confirmed newest 40 one-minute bars (bar cursor) |
| `ST-SPRINT` | run.mjs --suite studies | Volume / Delta Sprint (10 s, 30 min median, × 3): V, Δ and their trailing medians at each bar's last evaluated second newest 40 one-minute bars (bar cursor) |
| `ST-BARPOC` | run.mjs --suite studies | Bar POC by volume (low / high / close ties), bid, ask, delta: newest 40 one-minute bars (bar cursor) |
| `ST-DPOC` | run.mjs --suite studies | Dynamic POC with value area 70 % and 80 %: developing POC / VAH / VAL of the session so far newest 40 one-minute bars (bar cursor) |
| `ST-DELTAPCT` | run.mjs --suite studies | Delta % Highlight: (buy − sell) ÷ volume × 100 newest 40 one-minute bars (bar cursor) |
| `ST-CVD` | run.mjs --suite studies | Delta Bar / CVD: per-bar delta; CVD from the chart / session reset and with no reset (histogram, line, band high / low) newest 40 one-minute bars (bar cursor) |
| `ST-RATIO` | run.mjs --suite studies | Ratio Highlight (V 1 and 20): top = ask at the high ÷ ask one tick below, bottom = bid at the low ÷ bid one tick above newest 40 one-minute bars (bar cursor) |
| `ST-IMBTRACK` | run.mjs --suite studies | Imbalance Tracker (3 / 5 / 3, minimum zero rule; buy side; horizontal): open zones until revisited newest 40 one-minute bars (bar cursor) |
| `ST-IMBREJ` | run.mjs --suite studies | Imbalance Rejector (3 / 5 / 3 within 3): signal and active zones newest 40 one-minute bars (bar cursor) |
| `ST-UNFINISHED` | run.mjs --suite studies | Unfinished Auction (V 1 and 3): open unfinished highs / lows until traded beyond newest 40 one-minute bars (bar cursor) |
| `ST-MSTATS` | run.mjs --suite studies | Market Statistics (chart reset): volume, delta, Δ %, buy ÷ sell, volume / min, trades / min, average trade, unknown-side % newest 40 one-minute bars (bar cursor) |
| `ST-CANDLESTATS` | run.mjs --suite studies | On Candle Stats (volume ≥ V, every Nth bar): which bars are written newest 40 one-minute bars (bar cursor) |
| `ST-OVERLAY` | run.mjs --suite studies | Overlay Chart 60 and 15 min from the session open: period open / high / low / close so far, midpoint, previous period high / low newest 40 one-minute bars (bar cursor) |
| `ST-NOTES` | run.mjs --suite studies | Annotations Overlay: typed notes (one inside the loaded bars, one before them): count shown and outside |
| `ST-TEXT` | run.mjs --suite studies | Text on Chart: shown at the newest bar |
| `ST-SPEED` | run.mjs --suite studies | Speed of Tape library (60 s) and TradeDesk per bar (prints, contracts, aggressive orders): units ÷ seconds newest 40 one-minute bars (bar cursor) |
| `ST-SPEEDI` | run.mjs --suite studies | Speed of Tape (Instant) library (3 s) at each bar's last print newest 40 one-minute bars (bar cursor) |
| `ST-E04` | run.mjs --suite studies | Session volume profiles, Swing legs (Zig Zag 20 ticks): the developing leg's POC / VAH / VAL at the newest bar = the leg's prints |
| `ST-E05` | run.mjs --suite studies | TD Profile Values of the current session (developing) and the prior session (two-session replay): POC, VAH, VAL, HVN, LVN, high, low, mid |
| `ST-E08` | run.mjs --suite studies | TD Pace & Pressure: r, P, baseline b and intensity I at each bar's last evaluated second newest 40 one-minute bars (bar cursor) |
| `ST-E09` | run.mjs --suite studies | TD Effort on NQ 40-tick range bars (else the primary): effort, z, direction, effort average newest 40 one-minute bars (bar cursor) |
| `ST-E10` | run.mjs --suite studies | TD Wall: per-side thresholds max(50, 5 × median of the best 10 levels) at the newest whole second from the rebuilt book |
| `ST-E18` | run.mjs --suite studies | Stop Spotter: qualified stop runs and the p95 of the session's sweep sizes (sweeps re-derived from the prints) |
| `ST-E20` | run.mjs --suite studies | TD Liquidity Tracker: depth within ±10 ticks of mid and d = depth ÷ trailing 30-min median at the newest heat column, from the rebuilt book |
| `ST-RELOAD` | run.mjs --suite studies | TD Reload: auto threshold max(20, 3 × median monitored level size, trailing 5 min) and the reloads / pulled of the newest bars from the rebuilt book |
| `ST-SCAN` | run.mjs --suite studies | TD Liquidity Scan (D 10, linear, EMA 8, sizes): smoothed B, A, difference and ratio at the newest heat columns from the rebuilt book |
| `STUDIES-RESTORE` | run.mjs --suite studies | after the study suite: none of its panels left, its own replay closed, run.mjs's replay at the target (harness integrity, not a PROJECT row) |
| `CH-PERIODBARS` | run.mjs --suite charts | 1D / 1W / 1Mo (Bar type menu, CSV): start (00:00 CT of the trading date / its Monday / the 1st), OHLC, volume, buy, sell, trades = trades grouped by trading date (two-session replay when recorded) |
| `CH-HISTWINDOW` | run.mjs --suite charts | History → Intraday history 5 days: one "bars" request of the 5-day minute window, none when chosen again; 1D → Day / week / month history 2 years: one daily request of 730 days; saved with the chart |
| `CH-DELTABARS` | run.mjs --suite charts | delta bars NΔ (CSV): OHLC, volume, buy, sell, trades = |buy − sell| closes once reached, no trade split; readout over completed bars: overshoot |Δ| − N, no-side note when a bar has no-side volume |
| `CH-NAV` | run.mjs --suite charts | drag (rightIndex − 6 bars, follow off), wheel zoom, PageUp, End (newest at the right margin), F (fit all) on one chart: another chart's view and the replay clock unchanged |
| `DRAW-HANDLE` | run.mjs --suite charts | a selected trend line: dragging its second handle moves only that anchor (bar start, whole tick); dragging the body moves both by the same bars and ticks |
| `DRAW-ROLLPASTE` | run.mjs --suite charts | drawings pasted on another contract of the same product: the roll question (empty = cancelled), "same" keeps ticks, "back" with a 4-tick difference shifts every tick by 4 |
| `CH-ZOOMESC` | run.mjs --suite charts | Alt-drag zoom box, Escape before release: the view (spacing, right index, top, scale) unchanged; the same box without Escape zooms |
| `STUDY-MBOINPUT` | run.mjs --suite charts | SMA 3 of the input "MBO-derived: icebergs" (Studies dialog offers it): per bar = SMA of iceberg contracts booked per bar (PATTERN.md#mbo, time bars end at start + period: STUDIES.md#chart-inputs) from the published size histories |
| `STUDY-VWAP-ROLLING` | run.mjs --suite charts | Rolling VWAP 30 minutes (menu) ±1/2σ and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar = trades in (t − 30 min, t] and VWAP × (1 ± k/100) |
| `STUDY-DD-ORDER` | run.mjs --suite charts | Deep Delta unit Order, ranges all / [1,5) / [5,∞) on a 1-minute chart, replay played 10× from the target until 55 s into the first bar the order feed covers from its start: that bar = (bid added − pulled) − (ask added − pulled) from the D lines, fills excluded (LIVE_PROTOCOL#order-events) |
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
| `LOOK-TPO-SPLIT` | run.mjs --suite charts | TPO Periods split, blocks then letters (10 min): one column per period; along a price row one block per period that traded it (pixels); letters drawn — price axis zoomed to ≥ 12 px rows, the column's drawn display = letters (rows < 9 px fall back to blocks) |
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
| `CH-VOLUME-PANE` | run.mjs | Volume pane with no-side volume left out and a 3-bar average (DEFINITIONS #volume-study): the newest 12 visible 5-min values = buy + sell per bar and their 3-bar means; units contracts |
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
| `BUD-DATALAT` | budgets.mjs | live data latency (the hub's receive time of the print, from the recording → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms |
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
| `PL-PATTERN-INPUTS` | run.mjs --suite platform | Pattern Builder editor: register studies (tddeltapct, tdimportant, tdprofvals) and Dynamic POC are offered as rule studies and Deep Delta offers the Order unit; the rule close > Dynamic POC (poc) run on 5-min bars (long, exit after 3): every hit (bar time, ticks), complete bars and exit-pending = the harness's own developing POC from the recorded prints (DEFINITIONS B4) |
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
| `PL-REPLAY-PACING` | run.mjs --suite platform | Replay panel speed 10×, play for 60 s wall time, pause: replay clock samples every 250 ms — overall rate 9.0–11.0 replay s per wall s, every sliding 5-s window 5–15×, no wall interval > 1 s with the browser store's clock unchanged, the primary chart redraws a newer store version in every 5-s window its tape grew; the tape equals the recording at the paused clock (DEFINITIONS P1) |
| `PL-POPOUT-SIZE` | run.mjs --suite platform | a tape panel popped out (Window → Pop out active panel), its window resized like the user does (window bounds): content size after each of 3 page refreshes within ±2 px of the size set, no drift; the saved layout holds that size (DEFINITIONS P2, docs/WORKSPACE.md §3) |
| `PL-RESTART` | run.mjs --suite platform | opt-in (--with-restart, PM on the desk): chart + popped-out DOM + tape, Window → Save workspace as…, the desk stopped with TradeDesk.cmd stop and started again, the saved replay reopened from the Replay panel, Window → Open workspace…: same panel ids / kinds / instruments, pop-out back at its size (±2 px), chart draws, replay clock = before (DEFINITIONS P3); SKIP without the flag |
| `PL-ASOF` | run.mjs --suite platform | Gamma panel on a replay of NQ (or ES) positioned after a stored QQQ (SPY) capture: the As-of list = the stored capture times (that day and the previous stored day) at or before the replay's cap, the AS-OF line = the latest capture at or before it (time, spot, ×ratio to the future recorded with it); an earlier capture chosen from the list shows that capture only; gex-chain at a time between captures returns the earlier one, rows equal the file (DEFINITIONS P4) |
| `PL-PREP` | run.mjs --suite platform | Prep panel on a replay of the primary: during a session 'unavailable: no completed session' (nothing guessed); after the next 17:00 CT open the prior session's open / high / low / close / POC / VAH / VAL / volume / trades and coverage = the harness's reading of the recording; Save prep with two key levels → version 1 (docs/SCANNER.md#prep, DEFINITIONS P5) |
| `PL-REVIEW` | run.mjs --suite platform | Review panel on the same replay: the completed session's O / H / L / C / volume, the prep used ('written after the open'), each key level touched or not with its first-touch time (UTC) = the recording; journal trades read only (docs/SCANNER.md#prep, DEFINITIONS P5) |
| `PLL-WATCHLIST` | run.mjs --suite platform-live | Watchlist (live): each row's Last and Volume = today's recording at the moment read (± 3 s receive time); equity futures: days to expiry and the ≤ 8-day roll warning = the harness's third-Friday rule |
| `PLL-SCANNER` | run.mjs --suite platform-live | Scanner (desk markets, live) sorted by Volume ▼: order descending, volumes = recording (± 3 s), contract title names the expiry, Data codes present |
| `PLL-SEARCH` | run.mjs --suite platform-live | picker on the live source, Contracts… NQ → Listed contracts: NQZ6 with expiry 2026-12-18 (read-only reference lookup) |
| `PLL-CAPS` | run.mjs --suite platform-live | instrument details from the Scanner for each live source: capability header names the source; every desk feature not enabled gives its reason |
| `PLL-ADD` | run.mjs --suite platform-live | a non-ES/NQ product (default CME:NKDZ6, an entitled CME product; COMEX depth is not subscribed) chosen in a chart's picker and opened in a DOM: data arrives, DOM draws; removed from the watch list at restore |
| `PLL-MARKET-STATE` | run.mjs --suite platform-live | status-bar chips of live CME equity-index markets = the harness's weekday schedule at this moment |
| `PL-PROVENANCE` | run.mjs --suite platform-final | the day's provenance manifest the desk builds (hub provenance-build): every recording file's path, bytes and SHA-256, its records, each instrument's GAP count and missing hours = the harness's own reading of the files; Replay panel → Provenance names that version and file count |
| `PL-BACKUP` | run.mjs --suite platform-final | TradeDesk.cmd backup (scripts/desk/backup.mjs) of the desk runtime into a temporary folder: files = the harness's own listing of the DEFINITIONS P1 desk-state set with equal SHA-256, no credential / log / process / cache file; scratch-restore verification n of n; a restore into a new scratch runtime gives equal hashes; a restore against the running desk is refused |
| `PL-EMCAL` | run.mjs --suite platform-final | expected-move calibration (hub em-calibration): every observation the capture files allow is kept; z of kept observations = |ΔS| ÷ the harness's own expected move (OPTIONS §3–5, §13); 'insufficient sessions' until 20 daily pairs / 10 sessions + 100 windows, then 1σ / 2σ hits = the kept z |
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
| `FL-DOM-FEATURES` | run.mjs | DOM Sig column (all kinds) and Spread strip turned on from its dialogs, on a replay of a recording: every feature it uses is listed "limited — as recorded" (replays hold only what was recorded), none disabled, no ⊘ header and no "Disabled —" line |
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
| `FL-TAPE-BURST` | run.mjs | Time & Sales header at the target, contracts then prints: BURST shown exactly when the instant value is > 0 and ≥ the p95 re-derived from the recording (else "p95 n" / warming up) |
| `FL-TAPE-SPEED-EARLIER` | run.mjs | Time & Sales header after the seek back 10 min (FL-SIG-SEEK): instant speed, p95 and BURST = re-derived from the recording at that clock (the F10.05 "earlier time" step) |
| `FL-BUBBLE-HOVER` | run.mjs | Pointer over the newest automatic-threshold bubble at its computed position: the tooltip names the print's price and "auto 99.5th pct of N groups … = X" with N and X = the trailing-30-min reference re-derived for its minute |
| `FL-DEEPDELTA-CHART` | run.mjs | Chart Deep Delta study (Studies dialog: ranges [1,5), [5,20), [20,∞), all; volume unit) on 1-min bars: newest bar delta, shadow high / low and no-side volume per range = recorded prints |
| `FL-DOM-RESIZE` | run.mjs | DOM Bid column header edge dragged 30 px right with the pointer: width = drag ÷ the panel's width scale (saved); after a page reload the same width is drawn |
| `FL-DOM-PROFILE-PLAY` | run.mjs | Replay playing at 10×: "Reset this profile" from the header menu, then pause: the reset profile = volume per price of the prints placed at or after the saved reset time up to the paused clock; the session profile = session volume (recording read to that clock) |
| `FL-DOM-BIGTRADES` | run.mjs | DOM Big Trades column (Catalog: minimum = p99 of order sizes, last 10 minutes): count · largest per price = aggressive orders (aggressor id, else source time + side; no-side print alone) at their volume-weighted tick, re-derived; footer grouping counts |
| `FL-DOM-SIGCOL` | run.mjs | DOM Signals column (lookback 600 s): A at re-derived absorption levels, S / W at re-derived sweeps' last price (stop run / other), I at the hub's native icebergs (detection: FL-SIG-ICEBERG) = every visible row's marks |
| `FL-DOM-POC` | run.mjs | DOM POC Dynamic column: developing POC / VAH / VAL (70 %) and the minute path of POCs, and the POC / VAH / VAL / p1–p3 marks of the visible rows = the session prints re-derived |
| `FL-DOM-SESSIMB` | run.mjs | DOM Session Imbalance column: buy / sell imbalance prices (ratio 3, minimum 50, zero opposite skipped), stacked runs of 3, session ratio and no-side volume = the session prints re-derived |
| `FL-DOM-VSWING` | run.mjs | DOM Volume Swing column (60 s bars, reversal 20 ticks): the last four marks (H / L leg volume at the ending swing, developing leg h / l … at its extreme) = Zig Zag legs re-derived from the session's bars |
| `FL-DOM-DELTABAR` | run.mjs | DOM Delta Bar strip (30 s, 20 bars): each bar's start, delta and no-side volume = the session prints re-derived |
| `FL-DOM-CVD` | run.mjs | DOM CVD strip (30 s points): prints ≥ the p80 print size (at least 2), then aggressive orders ≥ 2 × that: value, no-side volume and every point = re-derived with the same filter |
| `FL-DOM-BOOKSPEED` | run.mjs | DOM Book Speed strip (60 s, 4-column mean): current value, gaps and coverage (columns, %, text) = book updates per 250 ms column re-derived from the recorded lines at the desk's column times |
| `FL-DOM-SPREADSTRIP` | run.mjs | DOM Spread strip (60 s, EMA 4): newest raw spread, smoothed value, min / max / mean and gaps = the rebuilt book's best ask − best bid at the desk's column times |
| `FL-DOM-ICESTOP` | run.mjs | DOM Cumulative Iceberg / Stop strip (E19, 60 s points): bucket starts and cumulative iceberg / stop values = the E19 ledger of the hub's signals (size histories) re-booked independently |
| `FL-DOM-VWAP-PERIODS` | run.mjs | DOM VWAP column for each period (session, RTH, week, month, anchored 60 min back, rolling 300 s / 15 min / 500 orders; ±1 / ±2 σ, then 0.1 / 0.25 %): VWAP and envelopes (ticks) = re-derived from the prints the period selects |
| `FL-HEAT-PIXELS` | run.mjs | Heatmap (1 tick per row, size filter 50 hide): at computed pixels of the last 30 s, levels held ≥ 50 are drawn (colour ≠ background) and levels held below 50 are not (background), resting sizes from the rebuilt book |
| `FL-LIQFLOW-DRAW` | run.mjs | Liquidity added − removed pane: each of the last 10 bars is drawn at its computed x in the up colour when net > 0, the down colour when net < 0, nothing for a gap; net = added − removed and removed by executions ≤ removed in the inspection data |
| `FL-REGIME-STRIP` | run.mjs | TD Regime strip directly under the price plot (never over it): every classified minute cell drawn at its x (colour ≠ background); its label in the readout; spread and book-speed panes drawn |
| `FL-HEAT-POPOUT` | run.mjs | Both heatmaps popped out: each draws in its own window at the shared replay clock (store at the target, newest heat column on the last grid time ≤ target, heat pixels drawn); returned to the main window afterwards |
| `FL-SIG-EVIDENCE` | run.mjs | MBO panel: a click on an iceberg / sweep / absorption row opens model id and version (td-iceberg / td-sweep / td-stop-run / td-absorption v3), evidence lines with the re-derived order id, fills, peak / levels, prints, size / threshold, and the invalidation line exactly when broken |
| `FL-SIG-CUMTEXT` | run.mjs | MBO panel cumulative line (text the user reads) before and after the seek back: iceberg and stop-run totals = the ledger of the signals known by each clock |
| `ST-MA` | run.mjs | Moving Average SMA / EMA / WMA / SMMA / DEMA / TEMA / HMA / VWMA 20, offset 3, EMA 9 of hl2, SMA 5 of volume (pane), WMA 7 of trades: newest 40 one-minute bars (bar cursor) = independent formulas |
| `ST-T3` | run.mjs | Tillson T3 5 / 0.7 and 8 / 0.5: newest 40 one-minute bars (bar cursor) = six chained EMAs with Tillson's coefficients |
| `ST-STDEV` | run.mjs | Standard deviation 20 population and 10 sample: newest 40 one-minute bars (bar cursor) = independent |
| `ST-BOLLINGER` | run.mjs | Bollinger 20 / 2 with SMA, EMA, WMA, SMMA middle; sample σ × 1.5: middle / upper / lower newest 40 one-minute bars (bar cursor) |
| `ST-RSI` | run.mjs | RSI 14 Wilder, SMA (Cutler), EMA smoothing; RSI 9 of delta: newest 40 one-minute bars (bar cursor) |
| `ST-MACD` | run.mjs | MACD 12 / 26 / 9 EMA and SMA / SMA: MACD, signal, histogram newest 40 one-minute bars (bar cursor) |
| `ST-MOMENTUM` | run.mjs | Momentum 10 (close) and 4 (ohlc4): newest 40 one-minute bars (bar cursor) |
| `ST-ROC` | run.mjs | Rate of change 10 and 5: newest 40 one-minute bars (bar cursor) |
| `ST-KST` | run.mjs | KST (Pring 10/15/20/30, 10/10/10/15, signal 9): KST and signal newest 40 one-minute bars (bar cursor) |
| `ST-LINREG` | run.mjs | Linear regression 20 (close) and 8 (hlc3): endpoint value and slope newest 40 one-minute bars (bar cursor) |
| `ST-REGCHANNEL` | run.mjs | Regression channel 100 / 2 σ of residuals and 30 / 1 × largest residual: middle / upper / lower newest 40 one-minute bars (bar cursor) |
| `ST-ICYCLE` | run.mjs | Inverse Cyber Cycle α 0.07 and 0.2 (hl2), two-line 10 / 28 (A, B, cross): newest 40 one-minute bars (bar cursor) = Ehlers cycle → 100·tanh |
| `ST-ATR` | run.mjs | ATR 14 Wilder, SMA, EMA: newest 40 one-minute bars (bar cursor) |
| `ST-KELTNER` | run.mjs | Keltner 20 / 2 / 10 EMA + ATR, SMA middle, high − low range bands: newest 40 one-minute bars (bar cursor) |
| `ST-DONCHIAN` | run.mjs | Donchian 20 and 5: upper / middle / lower newest 40 one-minute bars (bar cursor) |
| `ST-STOCHASTIC` | run.mjs | Stochastic 14 / 3 / 3 SMA and EMA smoothing: %K / %D newest 40 one-minute bars (bar cursor) |
| `ST-WILLIAMS` | run.mjs | Williams %R 14: newest 40 one-minute bars (bar cursor) |
| `ST-CCI` | run.mjs | CCI 20: newest 40 one-minute bars (bar cursor) |
| `ST-ADX` | run.mjs | ADX / DMI 14 / 14 and 7 / 10 (Wilder): ADX, +DI, −DI newest 40 one-minute bars (bar cursor) |
| `ST-AROON` | run.mjs | Aroon Up / Down 25: newest 40 one-minute bars (bar cursor) |
| `ST-AROONOSC` | run.mjs | Aroon Oscillator 25 and 10: newest 40 one-minute bars (bar cursor) |
| `ST-AO` | run.mjs | Awesome Oscillator 5 / 34: newest 40 one-minute bars (bar cursor) |
| `ST-CHAIKIN` | run.mjs | Chaikin A/D line and oscillator 3 / 10: newest 40 one-minute bars (bar cursor) |
| `ST-ICHIMOKU` | run.mjs | Ichimoku 9 / 26 / 52 / 26: conversion, base, spans A / B at the bar, lagging newest 40 one-minute bars (bar cursor) |
| `ST-PSAR` | run.mjs | Parabolic SAR 0.02 / 0.02 / 0.2 and 0.01 / 0.01 / 0.1: SAR and trend newest 40 one-minute bars (bar cursor) from the second reversal |
| `ST-SUPERTREND` | run.mjs | Super Trend 10 / 3 Wilder and SMA ATR: value and trend newest 40 one-minute bars (bar cursor) |
| `ST-STDIFF` | run.mjs | Super Trend Difference 10 / 3 and SMA ATR × 2: close − Super Trend newest 40 one-minute bars (bar cursor) |
| `ST-ZIGZAG` | run.mjs | Zig Zag 20 and 6 ticks, 0.05 %, 2 × ATR 14: last confirmed swing, direction, provisional extreme newest 40 one-minute bars (bar cursor) from the second pivot |
| `ST-PML` | run.mjs | Price Movement Levels: open + 0.5 % × 3, 8 ticks × 2, grow (3 ticks), custom time base, prior close (two-session replay): base and ±1…5 newest 40 one-minute bars (bar cursor) |
| `ST-PIVOTS` | run.mjs | Pivot Points classic, Fibonacci, Camarilla, Woodie of the prior session (two-session replay); week / month periods (null: no complete earlier period) |
| `ST-ADR` | run.mjs | ADR 1 session (prior high − low; targets from the session low / high so far), 10 sessions and 1 week (null without them), two-session replay |
| `ST-SWING` | run.mjs | Swing Point 3 / 3 (library) and 2 / 2 (TradeDesk): confirmed and provisional highs / lows newest 40 one-minute bars (bar cursor) |
| `ST-FVG` | run.mjs | FVG Identifier library (0 ticks, age 500) and TradeDesk (1 tick, 50 % mitigation): newest open zones, open / mitigated counts newest 40 one-minute bars (bar cursor) |
| `ST-GAPS` | run.mjs | Gap Detector library ETH, RTH and minimum size (two-session replay): gap, prior close, open, filled; TradeDesk bar-to-bar gaps: remaining zone, % and count newest 40 one-minute bars (bar cursor) |
| `ST-DIVERGENCE` | run.mjs | Divergence Detector library (RSI / MACD histogram, swings 3 / 3) and TradeDesk (Zig Zag 20 vs session CVD; RSI): signal newest 40 one-minute bars (bar cursor) |
| `ST-VOLSWING` | run.mjs | Volume Swing library (0.1 %, 6 ticks) and TradeDesk (20, 6 ticks): leg / last leg volume, delta, travel, volume per tick newest 40 one-minute bars (bar cursor) |
| `ST-SESSIMB` | run.mjs | Session Imbalance (TradeDesk; 3 / 50 / 3 skip, and minimum zero rule): ratio, buy / sell rows, stacked zones, unsided bars newest 40 one-minute bars (bar cursor) |
| `ST-SHIFT` | run.mjs | Shift Candle (TradeDesk; run 3, 1.5, beyond on / off): signal newest 40 one-minute bars (bar cursor) |
| `ST-AGAP` | run.mjs | Auction Gap Tracker RTH 4 ticks and ETH 1 tick (two-session replay): gap, previous close, open, fill %, filled |
| `ST-IMPORTANT` | run.mjs | Important Levels (two-session replay): prior H / L / C and POC / VAH / VAL, open, session high / low, overnight high / low, until touched |
| `ST-ABSOLUTE` | run.mjs | Absolute Levels grid 100 ticks and 8 ticks: below / above the close, loaded high / low newest 40 one-minute bars (bar cursor) |
| `ST-CONFLUENCE` | run.mjs | Confluence Identifier (TradeDesk; tape-only sources: session VWAP, developing POC, IB): strongest cluster price, score, count, confirmed newest 40 one-minute bars (bar cursor) |
| `ST-SPRINT` | run.mjs | Volume / Delta Sprint (10 s, 30 min median, × 3): V, Δ and their trailing medians at each bar's last evaluated second newest 40 one-minute bars (bar cursor) |
| `ST-BARPOC` | run.mjs | Bar POC by volume (low / high / close ties), bid, ask, delta: newest 40 one-minute bars (bar cursor) |
| `ST-DPOC` | run.mjs | Dynamic POC with value area 70 % and 80 %: developing POC / VAH / VAL of the session so far newest 40 one-minute bars (bar cursor) |
| `ST-DELTAPCT` | run.mjs | Delta % Highlight: (buy − sell) ÷ volume × 100 newest 40 one-minute bars (bar cursor) |
| `ST-CVD` | run.mjs | Delta Bar / CVD: per-bar delta; CVD from the chart / session reset and with no reset (histogram, line, band high / low) newest 40 one-minute bars (bar cursor) |
| `ST-RATIO` | run.mjs | Ratio Highlight (V 1 and 20): top = ask at the high ÷ ask one tick below, bottom = bid at the low ÷ bid one tick above newest 40 one-minute bars (bar cursor) |
| `ST-IMBTRACK` | run.mjs | Imbalance Tracker (3 / 5 / 3, minimum zero rule; buy side; horizontal): open zones until revisited newest 40 one-minute bars (bar cursor) |
| `ST-IMBREJ` | run.mjs | Imbalance Rejector (3 / 5 / 3 within 3): signal and active zones newest 40 one-minute bars (bar cursor) |
| `ST-UNFINISHED` | run.mjs | Unfinished Auction (V 1 and 3): open unfinished highs / lows until traded beyond newest 40 one-minute bars (bar cursor) |
| `ST-MSTATS` | run.mjs | Market Statistics (chart reset): volume, delta, Δ %, buy ÷ sell, volume / min, trades / min, average trade, unknown-side % newest 40 one-minute bars (bar cursor) |
| `ST-CANDLESTATS` | run.mjs | On Candle Stats (volume ≥ V, every Nth bar): which bars are written newest 40 one-minute bars (bar cursor) |
| `ST-OVERLAY` | run.mjs | Overlay Chart 60 and 15 min from the session open: period open / high / low / close so far, midpoint, previous period high / low newest 40 one-minute bars (bar cursor) |
| `ST-NOTES` | run.mjs | Annotations Overlay: typed notes (one inside the loaded bars, one before them): count shown and outside |
| `ST-TEXT` | run.mjs | Text on Chart: shown at the newest bar |
| `ST-SPEED` | run.mjs | Speed of Tape library (60 s) and TradeDesk per bar (prints, contracts, aggressive orders): units ÷ seconds newest 40 one-minute bars (bar cursor) |
| `ST-SPEEDI` | run.mjs | Speed of Tape (Instant) library (3 s) at each bar's last print newest 40 one-minute bars (bar cursor) |
| `ST-E04` | run.mjs | Session volume profiles, Swing legs (Zig Zag 20 ticks): the developing leg's POC / VAH / VAL at the newest bar = the leg's prints |
| `ST-E05` | run.mjs | TD Profile Values of the current session (developing) and the prior session (two-session replay): POC, VAH, VAL, HVN, LVN, high, low, mid |
| `ST-E08` | run.mjs | TD Pace & Pressure: r, P, baseline b and intensity I at each bar's last evaluated second newest 40 one-minute bars (bar cursor) |
| `ST-E09` | run.mjs | TD Effort on NQ 40-tick range bars (else the primary): effort, z, direction, effort average newest 40 one-minute bars (bar cursor) |
| `ST-E10` | run.mjs | TD Wall: per-side thresholds max(50, 5 × median of the best 10 levels) at the newest whole second from the rebuilt book |
| `ST-E18` | run.mjs | Stop Spotter: qualified stop runs and the p95 of the session's sweep sizes (sweeps re-derived from the prints) |
| `ST-E20` | run.mjs | TD Liquidity Tracker: depth within ±10 ticks of mid and d = depth ÷ trailing 30-min median at the newest heat column, from the rebuilt book |
| `ST-RELOAD` | run.mjs | TD Reload: auto threshold max(20, 3 × median monitored level size, trailing 5 min) and the reloads / pulled of the newest bars from the rebuilt book |
| `ST-SCAN` | run.mjs | TD Liquidity Scan (D 10, linear, EMA 8, sizes): smoothed B, A, difference and ratio at the newest heat columns from the rebuilt book |
| `STUDIES-RESTORE` | run.mjs | after the study suite: none of its panels left, its own replay closed, run.mjs's replay at the target (harness integrity, not a PROJECT row) |
| `CH-PERIODBARS` | run.mjs | 1D / 1W / 1Mo (Bar type menu, CSV): start (00:00 CT of the trading date / its Monday / the 1st), OHLC, volume, buy, sell, trades = trades grouped by trading date (two-session replay when recorded) |
| `CH-HISTWINDOW` | run.mjs | History → Intraday history 5 days: one "bars" request of the 5-day minute window, none when chosen again; 1D → Day / week / month history 2 years: one daily request of 730 days; saved with the chart |
| `CH-DELTABARS` | run.mjs | delta bars NΔ (CSV): OHLC, volume, buy, sell, trades = |buy − sell| closes once reached, no trade split; readout over completed bars: overshoot |Δ| − N, no-side note when a bar has no-side volume |
| `CH-NAV` | run.mjs | drag (rightIndex − 6 bars, follow off), wheel zoom, PageUp, End (newest at the right margin), F (fit all) on one chart: another chart's view and the replay clock unchanged |
| `DRAW-HANDLE` | run.mjs | a selected trend line: dragging its second handle moves only that anchor (bar start, whole tick); dragging the body moves both by the same bars and ticks |
| `DRAW-ROLLPASTE` | run.mjs | drawings pasted on another contract of the same product: the roll question (empty = cancelled), "same" keeps ticks, "back" with a 4-tick difference shifts every tick by 4 |
| `CH-ZOOMESC` | run.mjs | Alt-drag zoom box, Escape before release: the view (spacing, right index, top, scale) unchanged; the same box without Escape zooms |
| `STUDY-MBOINPUT` | run.mjs | SMA 3 of the input "MBO-derived: icebergs" (Studies dialog offers it): per bar = SMA of iceberg contracts booked per bar (PATTERN.md#mbo, time bars end at start + period: STUDIES.md#chart-inputs) from the published size histories |
| `STUDY-VWAP-ROLLING` | run.mjs | Rolling VWAP 30 minutes (menu) ±1/2σ and a session VWAP with percent envelopes 0.1 / 0.25 % at the 11:55 bar = trades in (t − 30 min, t] and VWAP × (1 ± k/100) |
| `STUDY-DD-ORDER` | run.mjs | Deep Delta unit Order, ranges all / [1,5) / [5,∞) on a 1-minute chart, replay played 10× from the target until 55 s into the first bar the order feed covers from its start: that bar = (bid added − pulled) − (ask added − pulled) from the D lines, fills excluded (LIVE_PROTOCOL#order-events) |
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
| `LOOK-TPO-SPLIT` | run.mjs | TPO Periods split, blocks then letters (10 min): one column per period; along a price row one block per period that traded it (pixels); letters drawn — price axis zoomed to ≥ 12 px rows, the column's drawn display = letters (rows < 9 px fall back to blocks) |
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
| F06.05 | Series modes, delta colour, volume width | rec 2026-10-12 | `CH-SERIES` `CH-VOLUME-PANE` `LOOK-SERIES` | None beyond LOOK-SERIES (pixels per mode); screens/charts-series-1…7.png for the record. | Studies identical across modes; drawn as named. |
| F06.06 | Price line, countdown, prev-close change, session markers | rec 2026-10-12 | `CH-MARKERS` `CH-PREVCLOSE` `STUDY-SESSIONLEVELS` `CH-SESSMARK` | Two-session checks SKIP without the previous session recorded: then re-run with --two-at on a day that has it. | Values equal the recording / history. |
| F06.07 | Pan, scale, fit, return-to-latest, follow | rec 2026-10-12 | `BUD-INPUT` `CH-NAV` | None beyond CH-NAV and the input-latency budget. | Navigation local to the chart; input latency in budget. |
| F07.01 | Drawing types | rec 2026-10-12 | `DRAW-TYPES` `DRAW-HANDLE` | Look at screens/looks-F07.01-drawings.png (`--suite looks`): each type drawn as named (handle drag is DRAW-HANDLE). | Anchors on bars and whole ticks; undo exact. |
| F07.02 | Box profile, drawing styles | rec 2026-10-12 | `DRAW-BOX` `DRAW-STYLE` | Automated (box 11:00–11:50 and a saved / applied style); nothing manual. | Box totals equal the recording. |
| F07.03 | Copy drawings, annotation files | rec 2026-10-12 | `DRAW-COPY` `DRAW-ROLLPASTE` | DRAW-ROLLPASTE SKIPs without another ES contract in the replay: --keys with a recorded ESH7 (or live). | Identical drawings; another instrument asks first. |
| F07.04 | Crosshairs, zoom selection, detached readout | rec 2026-10-12 | `CH-CROSSHAIR` `CH-ZOOMESC` | Look at screens/looks-F07.04-crosshair.png (`--suite looks`): linked line on the other ESZ6 chart, time only on NQ (CH-CROSSHAIR). | Linked line only on same instrument. |
| F07.05 | Hover OHLCV, study values, execution detail | rec 2026-10-12 | `CH-TIMEBARS` `CH-HOVER` | Automated (11:55 bar); nothing manual. | Hover values equal the statistics grid and recording. |
| F07.06 | HTF overlay, highlighting, extend prior values | rec 2026-10-12 | `CH-HTF` `LOOK-HTF` | None beyond LOOK-HTF (pixels); screens/charts2-htf.png for the record. | HTF OHLC equal 30 m bars. |
| F07.07 | Reward / risk measurement | rec 2026-10-12 | `DRAW-RR` | Automated (first touch vs recording); nothing manual. | Touch times equal the recording. |
| F08.01 | Study instances | rec 2026-10-12 | `STUDY-INSTANCES` `STUDY-RELOAD` | None beyond STUDY-INSTANCES and STUDY-RELOAD (page reload). | Each instance independent; saved with workspace. |
| F08.02 | Study inputs | rec 2026-10-12 | `STUDY-INPUTS` `STUDY-MBOINPUT` | None beyond STUDY-INPUTS and STUDY-MBOINPUT. | Values follow the chosen input. |
| F08.03 | MA family and conventional studies | rec 2026-10-12 | `STUDY-REGISTER` | Automated (7 studies vs independent formulas); nothing manual. | Within the documented tolerance. |
| F08.04 | Rolling / session / anchored VWAP | rec 2026-10-12 | `DOM-VWAP` `STUDY-VWAP` `FL-DOM-VWAP-PERIODS` `STUDY-VWAP-ROLLING` | None beyond STUDY-VWAP and STUDY-VWAP-ROLLING (rolling 30 min, percent envelopes). | Session VWAP = Σp·v ÷ Σv. |
| F08.05 | Classic / filtered delta | rec 2026-10-12 | `CH-CVD` `STUDY-DEEPDELTA` `STUDY-DD-ORDER` | Automated (four ranges, volume / aggregate / Order units); nothing manual. | Classic CVD = session delta; filtered by size. |
| F08.06 | TD Pace & Pressure | rec 2026-10-12 | `STUDY-OWN` `STUDY-PACE-EVENTS` | None beyond STUDY-PACE-EVENTS (marks after the 30-min baseline; DEFINITIONS #td-pace-acceptance). | Matches the definition's pass example. |
| F08.07 | TD Effort, Wall, opening-range projection | rec 2026-10-12 | `STUDY-OWN` | TD ORP projections: ≥ 20 sessions of minute history (live); TD Wall: screens/looks-F13.05-wall-dom.png (`--suite looks`). | Matches definitions' pass examples. |
| F08.08 | Study / drawing alert conditions | rec 2026-10-12 | `ALERT-DRAWING` | Hear the chime once when ALERT-DRAWING fires (sound); a study alert (RSI crosses 50) likewise. | Fires once at the crossing print. |
| F08.09 | Session / gap / swing / speed studies | rec 2026-10-12 | `STUDY-CONTEXT` | Gap Detector on a minute-history chart: gap = --print-expected charts F08_09 values. | Match the register definitions. |
| F09.01 | Footprint modes and displays | rec 2026-10-12 | `CH-FOOTPRINT` `FP-MODES` | None beyond FP-MODES (every mode, histograms by pixels). | Cells equal the recording in every mode. |
| F09.02 | Grouping, size filters, formats, colours | rec 2026-10-12 | `FP-GROUP` `LOOK-FP-FORMAT` | None beyond LOOK-FP-FORMAT (compact differs from full only on rows of 10,000 or more). | Grouped / filtered totals equal raw; disclosed. |
| F09.03 | Imbalance / dominant highlights | rec 2026-10-12 | `FP-IMBALANCE` `LOOK-FP-DOMINANT` | None beyond LOOK-FP-DOMINANT (pixels). | Marks at exactly those rows. |
| F09.04 | Profile kinds and scopes | rec 2026-10-12 | `CH-PROFILE` `PROF-KINDS` `PROF-COMPOSITE2` | PROF-COMPOSITE2 SKIPs without the previous session recorded: re-run with --two-at. | POC / VA per the desk definition. |
| F09.05 | POC, developing POC, VA, nodes, values | rec 2026-10-12 | `CH-PROFILE` `PROF-LEVELS` `PROF-NAKED` | PROF-NAKED SKIPs without the previous session recorded: re-run with --two-at. | Equal to independent values. |
| F09.06 | TPO, splitting, filters, IB | rec 2026-10-12 | `CH-TPO` `TPO-IB` `LOOK-TPO-SPLIT` | Look at screens/looks-F09.06-tpo-letters.png (`--suite looks`): letters drawn, label without "zoom" (blocks: LOOK-TPO-SPLIT). | TPO counts and VA equal; IB equal. |
| F09.07 | Bar statistics, COT | rec 2026-10-12 | `CH-TIMEBARS` `STATS-COT` | Automated (COT and COT % both anchors); nothing manual. | Every grid value equals raw. |
| F09.08 | Overlays honour exchange time / ETH-RTH reset | rec 2026-10-12 | `RESET-SEGMENTS` `LOOK-RESET-LINES` | None beyond LOOK-RESET-LINES (values and the break line at the RTH split). | Segments start at the reset times. |
| F10.01 | Time & Sales | rec 2026-10-12, live RTH | `RP-TAPE` `TAPE-NEWEST` `FL-TAPE-RAW` `FL-TAPE-DETAIL` `BUD-DATALAT` | Live RTH only: new ESZ6 prints appear in T&S within 1 s with BUY / SELL (replay steps are automated). | Rows equal the recording; metadata shown. |
| F10.02 | Bubbles modes and filters | rec 2026-10-12 | `FL-BUBBLES-MANUAL` `LOOK-BUBBLES` | None beyond LOOK-BUBBLES (colours and pie shares by pixels). | Bubble count equals qualifying prints. |
| F10.03 | Large-trade thresholds and styling | rec 2026-10-12 | `FL-BUBBLES-AUTO` `FL-BUBBLE-HOVER` | None (the hover's threshold and reference count are automated). | Threshold per docs/TAPE.md. |
| F10.05 | Tape speed, burst, filtered history | rec 2026-10-12 | `FL-TAPE-SPEED` `FL-TAPE-SCROLL` `FL-TAPE-BURST` `FL-TAPE-SPEED-EARLIER` | None (speed, p95 and BURST at the target and 10 min earlier are automated). | Speed equals prints per window from the recording. |
| F11.01 | Ladder, spread, resting sizes | rec 2026-10-12, live RTH | `DOM-BBO` `FL-DOM-SPREAD` `BUD-DATALAT` | Live RTH only: DOM footer reads "book ready + MBO" and the spread line follows the live BBO. | Best bid / ask equal the recording. |
| F11.02 | MBP / MBO and order-size filter | rec 2026-10-12, live RTH | `FL-DOM-MBP` `FL-DOM-MBO` `FL-DOM-MINORDER` | Live RTH only: with min order size 5 a changed row shows dim until its read answers, then the filtered size. | Level sizes equal the book source. |
| F11.03 | DOM columns | rec 2026-10-12 | `FL-DOM-COLUMNS` `FL-DOM-RESIZE` `FL-DOM-BIGTRADES` `FL-DOM-POC` `FL-DOM-SESSIMB` `FL-DOM-VSWING` `FL-DOM-DELTABAR` `FL-DOM-CVD` | None (move, hide, dialog width, header-edge drag and reload; the catalog columns and strips are automated). | Columns saved and drawn as set. |
| F11.04 | Independent DOM profiles | rec 2026-10-12 | `FL-DOM-PROFILES` `FL-DOM-PROFILE-PLAY` | None (reset while paused and while playing are automated). | Each profile independent; a reset counts only later prints. |
| F11.05 | Instrument context | rec 2026-10-12, live RTH | `RP-SESSION` `FL-DOM-CONTEXT` | Live RTH with a dated settlement: context line prior close = prior settlement and date (no SP line in replay). | Session totals equal the recording. |
| F11.06 | Recenter, inspection, rebuild / stale | rec 2026-10-12, live RTH | `FL-DOM-RECENTER` | Live RTH only: "stale" after 5 s without book updates; "rebuilding" from a feed gap to the next image. | States labelled; recenter exact. |
| F12.01 | Heatmap bands with bubbles | rec 2026-10-12 | `FL-HEAT-BAND` `FL-HEAT-PIXELS` | None (sizes and the drawn pixels of held levels are automated; the heatmap has no hover). | Resting size equals the book at that time; held levels drawn. |
| F12.02 | Heatmap palette, filters, resolution | rec 2026-10-12 | `FL-HEAT-SETTINGS` `FL-HEAT-PIXELS` | Optional look: the chosen palette's colours (legend and pixels of filtered levels automated). | Filtered levels hidden; legend correct. |
| F12.03 | Added / removed liquidity, pull / stack | rec 2026-10-12 | `FL-LIQFLOW` `FL-LIQFLOW-DRAW` | None (values, sign colours at each bar and executed ≤ removed are automated). | Matches the recorded book changes. |
| F12.04 | Book speed, spread, depth, regime | rec 2026-10-12 | `FL-HEAT-SPREAD` `FL-REGIME-STRIP` `FL-DOM-BOOKSPEED` `FL-DOM-SPREADSTRIP` | None (spread, regime strip position / cells / readout label, both panes drawn and the DOM Book Speed / Spread strips are automated). | Spread equals ask − bid. |
| F12.05 | Historical depth on a shared clock | rec 2026-10-12 | `RP-CLOCK` `FL-HEAT-CLOCK` `FL-HEAT-POPOUT` | None (both heatmaps popped out draw at the shared clock; returned afterwards). | Every replay market at the seek target. |
| F13.01 | Iceberg / replenishment markers | rec 2026-10-12 | `FL-SIG-ICEBERG` `FL-SIG-EVIDENCE` | None (the clicked iceberg's order id, fills, peak and model are automated). | Evidence labelled native / inferred. |
| F13.02 | Stop-run markers, cumulative iceberg / stop | rec 2026-10-12 | `FL-SIG-SEEK` `FL-SIG-CUMTEXT` `FL-DOM-ICESTOP` | None (the panel's cumulative line before / after the seek back and the DOM E19 strip are automated). | Totals deduplicated, retracted on seek. |
| F13.03 | TD Reload bands | rec 2026-10-12 | `ST-RELOAD` | Look at screens/looks-F13.03-reload.png (`--suite looks`): TD Reload bands vs DEFINITIONS#td-reload (threshold automated). | Matches the definition. |
| F13.04 | TD Liquidity Scan | rec 2026-10-12 | `ST-SCAN` | None beyond ST-SCAN. | Matches the definition. |
| F13.05 | Absorption, wall, regime studies | rec 2026-10-12 | `FL-SIG-ABSORPTION` `ST-E10` | Look at screens/looks-F13.05-wall-dom.png (`--suite looks`): W rows of the DOM TD column = the chart's TD Wall walls. | Matches the definitions. |
| F13.06 | Model version, evidence, invalidation | rec 2026-10-12 | `FL-SIG-SEEK` `FL-SIG-ICEBERG` `FL-SIG-EVIDENCE` | None (a click on each signal kind: model id / version, evidence, invalidation exactly when broken). | No future signal after seek back. |
| F14.01 | Chain / expiry / strike profiles | Schwab, live RTH | — | Gamma panel QQQ→NQ at the latest capture: OI, volume and GEX totals of 3 expiries = the capture's own sums (as-of shown). | Totals equal the captured chain. |
| F14.02 | Option levels and gamma envelopes | Schwab, live RTH | — | NQZ6 chart GAMMA levels, expiry filter all / 0DTE: zero, major and minor levels = the gamma panel's for the same capture. | Levels from the captured chain. |
| F14.03 | GEX profiles and heatmap | Schwab, live RTH | — | After ≥ 2 captures: net / split GEX profile and TD GEX Heatmap; heatmap buckets = captures (5 min), net = profile sum. | Profile equals the captured chain. |
| F14.04 | TD Hedging Profile | Schwab, live RTH | — | Gamma panel Hedging view: class at spot and both crossings = docs/DEFINITIONS.md TD Hedging Profile on that capture. | Per docs/DEFINITIONS.md. |
| F14.05 | Expected move | Schwab, live RTH | — | Daily band = spot × ATM IV × √(1/252); 30 min = spot × ATM IV × √(30/390/252) (OPTIONS §13; S 100, IV 0.20 → 1.259882 / 0.349428). | Band = spot × IV × √h, h per OPTIONS §13. |
| F14.07 | Option lower panes | Schwab, live RTH | — | NQ chart Call/Put Volume and Option Summary panes: last values = the capture's call / put volume sums and summary. | Values from the captured chain. |
| F14.13 | As-of options history, paired views | rec 2026-10-12, Schwab | `PL-ASOF` | None beyond PL-ASOF (needs ≥ 2 QQQ / SPY captures on a recorded day; else SKIP: look once at an as-of view of the latest capture). | As-of uses only that capture. |
| F15.01 | Replay dates, controls, reconstruction | rec 2026-10-12 | `RP-CLOCK` `RP-TAPE` `BUD-SEEK-COLD` `PL-REPLAY-CONTROLS` `PL-REPLAY-PACING` | None beyond PL-REPLAY-PACING (10× for a minute, measured). | State equals the recording at every position; pacing per DEFINITIONS P1. |
| F15.02 | Synchronized multi-symbol replay | rec 2026-10-12 | `RP-CLOCK` `BUD-SEEK-FWD` `PL-REPLAY-SYNC` | None beyond PL-REPLAY-SYNC on the desk's 12 instruments. | All windows on one clock. |
| F15.03 | Pattern editor | rec 2026-10-12 | `PL-PATTERN-RULE` `PL-PATTERN-INPUTS` | None beyond PL-PATTERN-RULE (optional: a study-of-a-study input reads as described). | Hits equal the rule on independent bars. |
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
| F17.03 | Capability matrix | live RTH, Schwab | `PLL-CAPS` `FL-DOM-FEATURES` | With Schwab connected and a stock watched, PLL-CAPS lists the Schwab row; reasons read sensibly. | Disabled features give reasons. |
| F17.04 | No fixed instrument allowlist | live RTH | `PLL-ADD` | None beyond PLL-ADD (NKDZ6 chart + DOM during RTH). | Works without host changes. |
| F17.05 | Compare / overlay scales | rec 2026-10-12, live RTH | `PL-OVERLAY` `CH-OVERLAY-FX` | The mapped FX case needs a market in another currency in the replay or live (e.g. EUREX FDAX). | Mapping stated; values correct. |
| F18.01 | Calendars, trading dates, RTH / ETH / custom | rec 2026-10-12 | `PL-SESSIONS` | None beyond PL-SESSIONS (2026-10-12: 17:00 → 16:00 CT, RTH 08:30–15:00, CDT). | Equal the checked-in calendar. |
| F18.02 | Auction, halt / price-limit context | live RTH | `PL-MARKET-STATE` `PLL-MARKET-STATE` | On a holiday or halt day the chip shows closed / halted with the reason from the calendar table. | State equals the calendar. |
| F18.03 | Rollover vs continuous series | live RTH | `PL-ROLLS` | Continuous ES chart (daily, live history): roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels. | Roll per the roll calendar. |
| F18.04 | Corporate actions, symbol changes | Schwab | — | Sessions panel actions [AAPL split 2020-08-31 ratio 4]: adjusted closes before 08-31 = close ÷ 4 (Schwab daily bars). | Adjustment stated and applied. |
| F18.05 | Option exercise style, expiry, multiplier | Schwab | — | Instrument info of an SPX option (Schwab): European, cash-settled, multiplier 100 (SPXW PM, SPX AM). | Equal the contract specification. |
| F19.01 | Tabs, docking, pop-outs, saved arrangement | rec 2026-10-12 | `WS-POPOUT` `PL-WORKSPACE` `PL-POPOUT-SIZE` `PL-RESTART` | None beyond PL-RESTART (run.mjs --suite platform --with-restart, the PM on the desk: stop / start between Save and Open workspace). | Stable panel ids; pop-outs redraw at their size. |
| F19.02 | Profile columns and lower panes | rec 2026-10-12 | `CH-PROFILE` `CH-CVD` `PL-PANES` | None beyond PL-PANES (sizes restored in PL-WORKSPACE). | Saved sizes restored. |
| F19.03 | Versioned configuration objects | none | `PL-CONFIG-OBJECTS` `DRAW-DEFAULTSTYLE` | None beyond PL-CONFIG-OBJECTS and DRAW-DEFAULTSTYLE. | Each object versioned and independent. |
| F19.04 | Option preset shortcuts | Schwab | `PL-PRESETS` | With Schwab connected each preset draws its chain part on the NQ chart (P1 bands … P7 GEX history). | Toggle restores settings. |
| F19.05 | Themes | none | `PL-THEME` | High Contrast on Kevin's monitors: chart, DOM and a pop-out legible (first look: screens/looks-F19.05-high-contrast.png). | Applied in every window. |
| F19.06 | Screenshot / export | rec 2026-10-12 | `PL-EXPORT` `CH-COPYIMAGE` | Optional: paste into Paint once on Windows (CH-COPYIMAGE decodes the copied PNG and its caption strip). | CSV rows equal the recording. |
| F19.07 | Runtime tools | none | `PL-TOOL` | None beyond PL-TOOL (probe tool installed, run and removed through the desk). | Runs without rebuild; removal clean. |
| F19.08 | Keyboard, focus, DPI, hidden panels, endurance | live RTH | `BUD-FRAME` `BUD-INPUT` `BUD-DATALAT` `BUD-BHEAP` `BUD-HUB` `END-RUN` `PL-KEYS` | Move a pop-out to the second monitor and back: it redraws (Ctrl+F6 is PL-KEYS). | Budgets met; focus never changes data. |
| F20.01 | Alpaca stream, feed setting, reconnect, stall watch, plan limits | Alpaca | — | Keys stored: watch SPY on iex; the panel header badge reads LIVE · ALPACA · SIDE INFERRED; one network drop → resubscribed, reconnects = 1. | Connected; facts show feed, plan, limits; refusals as SE. |
| F20.02 | Inferred aggressor side (quote rule), labelled everywhere | Alpaca | — | Time & Sales on SPY: BUY / SELL / — with "side inferred"; instrument info (capability row Aggressor side) shows the counts by basis. | Side = quote rule; labelled inferred; never exchange-stated. |
| F20.03 | Stock footprint, delta, VWAP, tape and sweep through the trade path | Alpaca | — | SPY 1-min footprint, CVD and VWAP in RTH; iceberg / absorption off with the stated reason. | Cells and totals = the recorded Alpaca prints. |
| F20.04 | Session back-fill on subscribe and reconnect, no future data | Alpaca | — | Add SPY at 10:00 CT: the tape holds prints from the session start; after a reconnect the gap is filled once. | No print twice; nothing after now; HTE 1 only on failure. |
| F20.05 | Snapshot route serves Alpaca markets with side provenance | Alpaca | — | GET /api/desk/snapshot?market=alpaca%7CUS%3ASPY: sideBasis inferred-quote-rule in price, session, bars, footprint. | Fields per docs/SNAPSHOT_API.md. |
| F20.06 | Schwab books combined (NYSE + Nasdaq), market makers kept and shown | Schwab | — | Schwab connected, RTH: the SPY DOM sums both books; a level's market makers on hover; info reads "Schwab books, NYSE + Nasdaq, 1 s". | Sums equal the per-venue snapshots; makers recorded; label honest. |
| F20.07 | Two-line stock market: Alpaca trades + Schwab book → absorption | Alpaca, Schwab | — | A SPY market on both lines shows, on one chart, the Alpaca prints (volume, footprint) and the Schwab book column; also the Alpaca tape, the Schwab DOM and the absorption signal, with both provenances labelled. | Absorption inputs labelled; one line missing degrades to one-line behaviour. |
| E01 | Deep Delta (TD) | rec 2026-10-12 | `CH-CVD` `FL-DEEPDELTA` `FL-DEEPDELTA-CHART` | None (DOM strip and chart study, four ranges, 1-min bars, are automated). | Filtered deltas equal raw. |
| E02 | Footprint (TD) | rec 2026-10-12 | `CH-FOOTPRINT` `CH-TIMEBARS` | See F09.01–F09.03. | Cells and statistics equal raw. |
| E03 | Volume profile (TD) | rec 2026-10-12 | `CH-PROFILE` | See F09.04. | Profile equals raw. |
| E04 | Swing profiles (TD) | rec 2026-10-12 | `ST-E04` | Look at screens/looks-E04-swing-hover.png (`--suite looks`): the hovered leg's note names both swings and their confirming bars. | Per DEFINITIONS#e04. |
| E05 | Profile values without histogram | rec 2026-10-12 | `ST-E05` | None beyond ST-E05. | Same numbers as the profile. |
| E06 | Bar statistics (TD) | rec 2026-10-12 | `CH-TIMEBARS` | See F09.07. | Grid equals raw. |
| E08 | TD Pace & Pressure | rec 2026-10-12 | `ST-E08` | Look at screens/looks-E08-pace.png (`--suite looks`): marks vs DEFINITIONS#td-pace (needs the 30-min baseline: --day 2026-10-23). | Per definition. |
| E09 | TD Effort | rec 2026-10-12 | `ST-E09` | None beyond ST-E09 (NQ 40-tick range bars). | Per definition. |
| E10 | TD Wall | rec 2026-10-12 | `ST-E10` | Look at screens/looks-E10-wall.png (`--suite looks`): TD Wall bands held / broken / pulled vs DEFINITIONS#td-wall. | Per definition (MBP-inferred stated). |
| E11 | TD Opening Range Projections | rec 2026-10-12 | — | See F08.07. | Per definition. |
| E12 | Pattern Builder | rec 2026-10-12 | `PL-PATTERN-RULE` `PL-PATTERN-STATS` `PL-PATTERN-INPUTS` | See F15.03 / F15.04. | Per F15.03. |
| E13 | Auto-backtester | rec 2026-10-12 | `PL-PATTERN-COSTS` | See F15.05. | Per F15.05. |
| E14 | Iceberg detector (TD) | rec 2026-10-12 | `FL-SIG-ICEBERG` `FL-SIG-EVIDENCE` | See F13.01. | Per F13.01. |
| E15 | TD Reload | rec 2026-10-12 | `ST-RELOAD` | See F13.03. | Per definition. |
| E16 | TD Liquidity Scan | rec 2026-10-12 | `ST-SCAN` | See F13.04. | Per definition. |
| E17 | Absorption (TD) | rec 2026-10-12 | `FL-SIG-ABSORPTION` `FL-DOM-SIGCOL` | None (the DOM Sig column marks at the re-derived absorption / sweep prices are automated). | Per docs/TAPE.md rule. |
| E18 | Stop Run / Stop Spotter (TD) | rec 2026-10-12 | `FL-SIG-SWEEPS` `ST-E18` | Look at screens/looks-E18-stop-spotter.png (`--suite looks`): each Stop Spotter entry is a stop-run sweep of FL-SIG-SWEEPS. | Per definition (proxy stated). |
| E19 | Cumulative iceberg / stop | rec 2026-10-12 | `FL-SIG-SEEK` `FL-SIG-CUMTEXT` `FL-DOM-ICESTOP` | See F13.02. | Per F13.02. |
| E20 | Liquidity Tracker / Regime | rec 2026-10-12 | `ST-E20` | screens/looks-E20-regime.png: regime strip sequence (cells = regime in force; class in the hover) vs DEFINITIONS#td-liquidity-regime. | Per definition. |
| E21 | Option profile | Schwab, live RTH | — | See F14.01. | Per F14.01. |
| E22 | Option levels | Schwab, live RTH | — | See F14.02. | Per F14.02. |
| E24 | Option envelopes | Schwab, live RTH | — | See F14.02. | Per F14.02. |
| E26 | Expected move | Schwab, live RTH | `PL-EMCAL` | See F14.05; TradeDesk.cmd em-calibration (insufficient sessions until enough own captures). | Per F14.05; calibration per DEFINITIONS P3. |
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
| Watchlist and confluence | Watchlist, roll warning, confluence | live RTH | `PLL-WATCHLIST` | Look at screens/looks-confluence.png (`--suite looks`): the Confluence Identifier's levels are the inputs it names. | Values current; warning shown. |
| Scanner | Scanner | live RTH | `PL-SCANNER` `PLL-SCANNER` | None beyond PL-SCANNER and PLL-SCANNER. | Sorted values equal stats. |
| Correlation viewer | Correlation viewer | rec 2026-10-12 | `PL-CORRELATION` `CORR-CAPTIONS` | None beyond PL-CORRELATION and CORR-CAPTIONS. | Coefficient equals independent calculation. |
| Runtime tool installation | Runtime tools | none | `PL-TOOL` | See F19.07. | Per F19.07. |
| Read-only diagnostics | Diagnostics | live RTH | `PL-DIAGNOSTICS` | None beyond PL-DIAGNOSTICS. | Report matches state. |
| Manual prep and session review | Prep / review | rec 2026-10-12 | `PL-PREP` `PL-REVIEW` | None beyond PL-PREP and PL-REVIEW (journal trades in the Review: Kevin's own journal, read only). | Levels from completed sessions only; no fabricated facts. |
| Preserved history and provenance | Preserved data, provenance | rec 2026-10-12 | `PL-COVERAGE` `PL-PROVENANCE` | TradeDesk.cmd provenance view lists each day's versions; a damaged segment is named with records read / dropped. | Manifest hashes = files; drops counted and shown; versions never overwritten. |
| Full trading-day coverage | Overnight and extended hours | live RTH | `PL-DAY-COVERAGE` | None beyond PL-DAY-COVERAGE for the target's session. | No gap in coverage. |
| Durable history and shared events | Durable history | rec 2026-10-12, live RTH | `BUD-REOPEN-EXACT` `END-LOSS` | Kill-free restart: replay reopens exactly. | Zero dropped durable trades. |
| One provider owner and controlled transition | Provider ownership | live RTH | `END-LOSS` | R|Trader Pro stays connected through a desk stop / start. | Zero heartbeat-lost exits. |
| Backup and recovery | Backup and recovery | none | `PL-BACKUP` | Kevin's folder: TradeDesk.cmd backup <folder> prints "verified … n of n hashes equal". | Restored hashes equal the backup; what a restore replaces is kept. |

## Study inventory

PROJECT's complete study inventory (conventional, auction / context, flow / inspection, exact DOM catalog names, additional named implementations; the register studies E01–E33 are the E rows above). Checks `ST-*` run with `node scripts/acceptance/run.mjs --suite studies`: each study is added through the chart's Studies dialog and its values over the newest bars (keyboard bar cursor, hover details) are compared with independent re-derivations; pass rules and tolerances: [DEFINITIONS](DEFINITIONS.md#b2-study-acceptance). *rec, 2 sessions* = the suite's own replay of the primary from the newest earlier recorded day.

| Row | Target | Data | Automated | Manual step | Pass |
|---|---|---|---|---|---|
| Conventional: Aroon Oscillator | Aroon Oscillator | rec 2026-10-12 | `ST-AROONOSC` | None beyond ST-AROONOSC. | Within 1e-7 relative of the documented formula. |
| Conventional: Aroon Up/Down | Aroon Up/Down | rec 2026-10-12 | `ST-AROON` | None beyond ST-AROON. | Within 1e-7 relative of the documented formula. |
| Conventional: ADR Target | ADR Target | rec 2026-10-12, rec, 2 sessions | `ST-ADR` | None beyond ST-ADR (needs an earlier recorded day; SKIP otherwise). | Within 1e-7 relative of the documented formula. |
| Conventional: ADX | ADX | rec 2026-10-12 | `ST-ADX` | None beyond ST-ADX. | Within 1e-7 relative of the documented formula. |
| Conventional: ATR | ATR | rec 2026-10-12 | `ST-ATR` | None beyond ST-ATR. | Within 1e-7 relative of the documented formula. |
| Conventional: Awesome Oscillator | Awesome Oscillator | rec 2026-10-12 | `ST-AO` | None beyond ST-AO. | Within 1e-7 relative of the documented formula. |
| Conventional: Bollinger Bands | Bollinger Bands | rec 2026-10-12 | `ST-BOLLINGER` | None beyond ST-BOLLINGER. | Within 1e-7 relative of the documented formula. |
| Conventional: Chaikin Accumulation/Distribution | Chaikin Accumulation/Distribution | rec 2026-10-12 | `ST-CHAIKIN` | None beyond ST-CHAIKIN. | Within 1e-7 relative of the documented formula. |
| Conventional: CCI | CCI | rec 2026-10-12 | `ST-CCI` | None beyond ST-CCI. | Within 1e-7 relative of the documented formula. |
| Conventional: Donchian Channel | Donchian Channel | rec 2026-10-12 | `ST-DONCHIAN` | None beyond ST-DONCHIAN. | Within 1e-7 relative of the documented formula. |
| Conventional: Ichimoku | Ichimoku | rec 2026-10-12 | `ST-ICHIMOKU` | None beyond ST-ICHIMOKU. | Within 1e-7 relative of the documented formula. |
| Conventional: Inverse Cyber Cycle | Inverse Cyber Cycle | rec 2026-10-12 | `ST-ICYCLE` | None beyond ST-ICYCLE. | Within 1e-7 relative of the documented formula. |
| Conventional: Keltner Channel | Keltner Channel | rec 2026-10-12 | `ST-KELTNER` | None beyond ST-KELTNER. | Within 1e-7 relative of the documented formula. |
| Conventional: KST | KST | rec 2026-10-12 | `ST-KST` | None beyond ST-KST. | Within 1e-7 relative of the documented formula. |
| Conventional: Linear Regression | Linear Regression | rec 2026-10-12 | `ST-LINREG` | None beyond ST-LINREG. | Within 1e-7 relative of the documented formula. |
| Conventional: MACD | MACD | rec 2026-10-12 | `ST-MACD` | None beyond ST-MACD. | Within 1e-7 relative of the documented formula. |
| Conventional: Momentum | Momentum | rec 2026-10-12 | `ST-MOMENTUM` | None beyond ST-MOMENTUM. | Within 1e-7 relative of the documented formula. |
| Conventional: Moving Average | Moving Average | rec 2026-10-12 | `ST-MA` | None beyond ST-MA. | Within 1e-7 relative of the documented formula. |
| Conventional: Parabolic SAR | Parabolic SAR | rec 2026-10-12 | `ST-PSAR` | None beyond ST-PSAR. | Within 1e-7 relative of the documented formula. |
| Conventional: Pivot Points | Pivot Points | rec 2026-10-12, rec, 2 sessions | `ST-PIVOTS` | None beyond ST-PIVOTS (needs an earlier recorded day; SKIP otherwise). | Within 1e-7 relative of the documented formula. |
| Conventional: Price Movement Levels | Price Movement Levels | rec 2026-10-12 | `ST-PML` | None beyond ST-PML. | Within 1e-7 relative of the documented formula. |
| Conventional: ROC | ROC | rec 2026-10-12 | `ST-ROC` | None beyond ST-ROC. | Within 1e-7 relative of the documented formula. |
| Conventional: Regression Channel | Regression Channel | rec 2026-10-12 | `ST-REGCHANNEL` | None beyond ST-REGCHANNEL. | Within 1e-7 relative of the documented formula. |
| Conventional: RSI | RSI | rec 2026-10-12 | `ST-RSI` | None beyond ST-RSI. | Within 1e-7 relative of the documented formula. |
| Conventional: Standard Deviation | Standard Deviation | rec 2026-10-12 | `ST-STDEV` | None beyond ST-STDEV. | Within 1e-7 relative of the documented formula. |
| Conventional: Stochastic | Stochastic | rec 2026-10-12 | `ST-STOCHASTIC` | None beyond ST-STOCHASTIC. | Within 1e-7 relative of the documented formula. |
| Conventional: Super Trend | Super Trend | rec 2026-10-12 | `ST-SUPERTREND` | None beyond ST-SUPERTREND. | Within 1e-7 relative of the documented formula. |
| Conventional: Super Trend Difference | Super Trend Difference | rec 2026-10-12 | `ST-STDIFF` | None beyond ST-STDIFF. | Within 1e-7 relative of the documented formula. |
| Conventional: Tillson T3 | Tillson T3 | rec 2026-10-12 | `ST-T3` | None beyond ST-T3. | Within 1e-7 relative of the documented formula. |
| Conventional: William%R | William%R | rec 2026-10-12 | `ST-WILLIAMS` | None beyond ST-WILLIAMS. | Within 1e-7 relative of the documented formula. |
| Conventional: Zig Zag | Zig Zag | rec 2026-10-12 | `ST-ZIGZAG` | None beyond ST-ZIGZAG. | Within 1e-7 relative of the documented formula. |
| Context: Absolute Levels | Absolute Levels | rec 2026-10-12 | `ST-ABSOLUTE` | None beyond ST-ABSOLUTE. | Per DEFINITIONS#absolute-levels. |
| Context: Auction Gap Tracker | Auction Gap Tracker | rec, 2 sessions | `ST-AGAP` | None beyond ST-AGAP (needs an earlier recorded day). | Per DEFINITIONS#auction-gap-tracker. |
| Context: Confluence Identifier | Confluence Identifier | rec 2026-10-12, Schwab | `ST-CONFLUENCE` | With Schwab gamma levels: a band naming a gamma level among its members (replay view: screens/looks-confluence.png). | Per DEFINITIONS#confluence-identifier. |
| Context: Divergence Detector | Divergence Detector | rec 2026-10-12 | `ST-DIVERGENCE` | None beyond ST-DIVERGENCE. | Signal at the confirmation bar only. |
| Context: FVG Identifier | FVG Identifier | rec 2026-10-12 | `ST-FVG` | None beyond ST-FVG. | Per DEFINITIONS#fvg-identifier. |
| Context: Gap Detector | Gap Detector | rec 2026-10-12, rec, 2 sessions | `ST-GAPS` | None beyond ST-GAPS (session gaps need an earlier recorded day). | Per STUDIES#context-studies, DEFINITIONS#gap-detector. |
| Context: Important Levels | Important Levels | rec, 2 sessions | `ST-IMPORTANT` | None beyond ST-IMPORTANT (needs an earlier recorded day). | Per DEFINITIONS#important-levels. |
| Context: Session Marker | Session Marker | rec 2026-10-12 | `CH-SESSMARK` | None beyond CH-SESSMARK (lines at 17:00 CT and 08:30 CT labelled with the trading date). | Boundaries equal the exchange calendar. |
| Context: Session Imbalance | Session Imbalance | rec 2026-10-12 | `ST-SESSIMB` | None beyond ST-SESSIMB (the profile-edge marks are visual). | Per DEFINITIONS#session-imbalance. |
| Context: Shift Candle | Shift Candle | rec 2026-10-12 | `ST-SHIFT` | None beyond ST-SHIFT. | Per DEFINITIONS#shift-candle. |
| Context: Swing Point | Swing Point | rec 2026-10-12 | `ST-SWING` | None beyond ST-SWING. | Confirmed at j + R only. |
| Context: Volume Swing | Volume Swing | rec 2026-10-12 | `ST-VOLSWING` | DOM Volume Swing column: see the DOM row. | Per DEFINITIONS#volume-swing. |
| Context: Volume/Delta Sprint | Volume/Delta Sprint | rec 2026-10-12 | `ST-SPRINT` | Sprint marks need the 30-min baseline: on the desk replay at 11:58 (automated there). | Per DEFINITIONS#volume-delta-sprint. |
| Flow: Bar POC | Bar POC | rec 2026-10-12 | `ST-BARPOC` | None beyond ST-BARPOC. | Per DEFINITIONS#bar-poc. |
| Flow: Dynamic POC | Dynamic POC | rec 2026-10-12 | `ST-DPOC` `PROF-LEVELS` | None beyond ST-DPOC (rule / alert input is batch feat/rules-inputs-final). | Equals the session's developing POC / VA. |
| Flow: Delta % Highlight | Delta % Highlight | rec 2026-10-12 | `ST-DELTAPCT` | Look at screens/looks-delta-pct.png (`--suite looks`): highlighted bars marked ▲ / ▼ with the value. | Per DEFINITIONS#delta-pct-highlight. |
| Flow: Delta Bar | Delta Bar | rec 2026-10-12 | `ST-CVD` | None beyond ST-CVD (delta mode). | Per DEFINITIONS#delta-cvd-variants. |
| Flow: Delta Cumulative Candlestick | Delta Cumulative Candlestick | rec 2026-10-12 | `ST-CVD` `CH-CVD` | None beyond ST-CVD (band high / low = the candles' rule). | Per DEFINITIONS#delta-cvd-variants. |
| Flow: Delta Cumulative Histogram | Delta Cumulative Histogram | rec 2026-10-12 | `ST-CVD` `CH-CVD` | None beyond ST-CVD and CH-CVD. | Per DEFINITIONS#delta-cvd-variants. |
| Flow: Imbalance Rejector | Imbalance Rejector | rec 2026-10-12 | `ST-IMBREJ` | None beyond ST-IMBREJ. | Per DEFINITIONS#imbalance-rejector. |
| Flow: Imbalance Tracker | Imbalance Tracker | rec 2026-10-12 | `ST-IMBTRACK` | None beyond ST-IMBTRACK. | Per DEFINITIONS#imbalance-tracker. |
| Flow: Ratio Highlight | Ratio Highlight | rec 2026-10-12 | `ST-RATIO` | None beyond ST-RATIO. | Per DEFINITIONS#ratio-highlight. |
| Flow: Speed of Tape | Speed of Tape | rec 2026-10-12 | `ST-SPEED` | None beyond ST-SPEED. | Per DEFINITIONS#speed-of-tape. |
| Flow: Speed of Tape (Instant) | Speed of Tape (Instant) | rec 2026-10-12 | `ST-SPEEDI` `FL-TAPE-SPEED` | None beyond ST-SPEEDI and FL-TAPE-SPEED. | Per DEFINITIONS#speed-of-tape. |
| Flow: Stop Spotter | Stop Spotter | rec 2026-10-12 | `ST-E18` `FL-SIG-SWEEPS` | MBO panel Stop Spotter list at 11:58: screens/looks-E18-stop-spotter.png (`--suite looks`); see E18. | Per DEFINITIONS#stop-spotter (inferred). |
| Flow: Unfinished Auction | Unfinished Auction | rec 2026-10-12 | `ST-UNFINISHED` | None beyond ST-UNFINISHED. | Per DEFINITIONS#unfinished-auction. |
| Flow: Volume | Volume | rec 2026-10-12 | `CH-TIMEBARS` `CH-VOLUME-PANE` | None beyond CH-VOLUME-PANE (definition and settings: feat/chart-studies-final, PR #42). | Bar volume equals the tape. |
| Flow: Market Statistics | Market Statistics | rec 2026-10-12 | `ST-MSTATS` | None beyond ST-MSTATS. | Per DEFINITIONS#market-statistics. |
| Flow: On Candle Stats | On Candle Stats | rec 2026-10-12 | `ST-CANDLESTATS` | Look at screens/looks-candle-stats.png (`--suite looks`): the written numbers at the candles (k format, signed delta). | Per DEFINITIONS#on-candle-stats. |
| Flow: Overlay Chart | Overlay Chart | rec 2026-10-12 | `ST-OVERLAY` | None beyond ST-OVERLAY. | Per DEFINITIONS#overlay-chart. |
| Flow: Overlay Symbol | Overlay Symbol | rec 2026-10-12 | `PL-OVERLAY` | Multi-day overlay from history bars (feat/chart-studies-final, PR #42): look at a two-day overlay. | Per DEFINITIONS#overlay-symbol. |
| Flow: Annotations Overlay | Annotations Overlay | rec 2026-10-12 | `ST-NOTES` | Look at screens/looks-annotations.png (`--suite looks`): the note drawn at its bar and price. | Per DEFINITIONS#annotations-overlay. |
| Flow: Text on Chart | Text on Chart | rec 2026-10-12 | `ST-TEXT` | Look at screens/looks-text.png (`--suite looks`): the text drawn at its price. | Per DEFINITIONS#text-on-chart. |
| DOM: Absorption | DOM Absorption | rec 2026-10-12 | `FL-SIG-ABSORPTION` | See E17 (DOM Sig column at the absorption prices). | Per docs/TAPE.md rule. |
| DOM: Big Trades | DOM Big Trades | rec 2026-10-12 | `FL-BUBBLES-MANUAL` | DOM Big Trades column at 11:58: rows ≥ N equal the prints (batch acceptance/flow2). | Equals qualifying prints. |
| DOM: Book Speed | DOM Book Speed | rec 2026-10-12 | `FL-HEAT-SPREAD` | DOM Book Speed strip: updates/s with coverage (batch acceptance/flow2). | Equals book updates per second. |
| DOM: Cumulative Iceberg/Stop | DOM Cumulative Iceberg/Stop | rec 2026-10-12 | `FL-SIG-SEEK` | DOM E19 strip totals = MBO panel (batch acceptance/flow2). | Per DEFINITIONS#td-dom-ice-stop. |
| DOM: Cumulative Volume Delta | DOM CVD | rec 2026-10-12 | `CH-CVD` | DOM CVD strip with a size filter (batch acceptance/flow2). | Equals session delta. |
| DOM: Delta Bar | DOM Delta Bar | rec 2026-10-12 | `ST-CVD` | DOM Delta Bar strip at 11:58 (batch acceptance/flow2). | Equals bar delta. |
| DOM: Important Levels | DOM Important Levels | rec, 2 sessions | `ST-IMPORTANT` | DOM Important Levels rows = the chart study: screens/looks-dom-important.png (`--suite looks`); prior levels: --day 2026-10-23. | Equals the chart study. |
| DOM: POC Dynamic | DOM POC Dynamic | rec 2026-10-12 | `ST-DPOC` | DOM POC column at 11:58 = ST-DPOC's newest POC (batch acceptance/flow2). | Per DEFINITIONS#td-dom-variants. |
| DOM: Volume Profile | DOM Volume Profile | rec 2026-10-12 | `FL-DOM-PROFILES` | None beyond FL-DOM-PROFILES. | Each profile independent. |
| DOM: Session Imbalance | DOM Session Imbalance | rec 2026-10-12 | `ST-SESSIMB` | DOM Session Imbalance column rows = ST-SESSIMB rows (batch acceptance/flow2). | Per DEFINITIONS#td-dom-variants. |
| DOM: Spread Bid/Ask | DOM Spread | rec 2026-10-12 | `FL-DOM-SPREAD` `FL-HEAT-SPREAD` | None beyond FL-DOM-SPREAD and FL-HEAT-SPREAD. | Spread equals ask − bid. |
| DOM: Stop Run | DOM Stop Run | rec 2026-10-12 | `FL-SIG-SWEEPS` | None beyond FL-SIG-SWEEPS. | Per E18. |
| DOM: Volume | DOM Volume | rec 2026-10-12 | `FL-DOM-PROFILES` | Look at screens/looks-dom-volume-1…4-*.png (`--suite looks`): the VP column per setting (plain, split, no side out, %). | Equals traded volume per price. |
| DOM: Volume Swing | DOM Volume Swing | rec 2026-10-12 | `ST-VOLSWING` | DOM Volume Swing column = ST-VOLSWING legs (batch acceptance/flow2). | Per DEFINITIONS#td-dom-variants. |
| DOM: VWAP + Envelopes | DOM VWAP + Envelopes | rec 2026-10-12 | `DOM-VWAP` | DOM VWAP RTH / week / rolling periods (batch acceptance/flow2). | Session VWAP = Σp·v ÷ Σv. |
| Named: Session VWAP and deviation bands | Session VWAP and deviation bands | rec 2026-10-12 | `STUDY-VWAP` `DOM-VWAP` `STUDY-VWAP-ROLLING` | None beyond STUDY-VWAP-ROLLING (rolling and percent envelopes). | Per docs/STUDIES.md#vwap. |
| Named: Imbalance and stacked imbalance | Imbalance and stacked imbalance | rec 2026-10-12 | `FP-IMBALANCE` `ST-IMBTRACK` | None beyond FP-IMBALANCE and ST-IMBTRACK. | Marks at exactly those rows. |
| Named: Unfinished Auction Tracker | Unfinished Auction Tracker | rec 2026-10-12 | `ST-UNFINISHED` | Look at screens/looks-ua-tracker.png (`--suite looks`): the built-in tracker's lines end where ST-UNFINISHED repairs them. | Per DEFINITIONS#unfinished-auction. |
| Named: Higher timeframe overlay | Higher timeframe overlay | rec 2026-10-12 | `CH-HTF` `ST-OVERLAY` | None beyond CH-HTF and ST-OVERLAY. | HTF OHLC equal the higher period. |
| Named: Session levels | Session levels | rec, 2 sessions | `ST-IMPORTANT` `STUDY-SESSIONLEVELS` | None beyond STUDY-SESSIONLEVELS (prior H / L / C on a two-session replay). | Equal the prior session. |
| Named: Visible range volume profile | Visible range volume profile | rec 2026-10-12 | `PROF-KINDS` | None beyond PROF-KINDS. | Profile equals the visible bars. |
| Named: Net GEX | Net GEX | Schwab, live RTH | — | Gamma panel Net GEX = Σ the capture's per-strike GEX (Schwab during RTH). | Equals the captured chain. |
| Named: Sweep | Sweep | rec 2026-10-12 | `FL-SIG-SWEEPS` | None beyond FL-SIG-SWEEPS. | Grouped by aggressor id. |
| Named: Implied volatility and Black-76 gamma | Implied volatility and Black-76 gamma | Schwab, live RTH | — | Schwab: IV units of LEVELONE_OPTIONS and schwab-fop Black-76 gamma vs the formula (CME entitlement: Kevin). | Model and units per docs/OPTIONS.md. |

A row passes when every automated check listed PASSes on a `desk` run and its manual step passes on the desk; SKIP (data or panel not present) is not a pass. A budget miss is a defect for the acceptance wave, not a reason to change the budget (DEFINITIONS).
