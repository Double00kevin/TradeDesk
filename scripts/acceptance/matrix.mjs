// Final-acceptance matrix (single source of docs/ACCEPTANCE.md): every Complete row of PROJECT.md outside the
// licensed-data appendix → its automated check(s) or a one-line manual step, the data it needs and its pass criteria.
//   node scripts/acceptance/matrix.mjs --write   regenerates docs/ACCEPTANCE.md from this file
// tests/acceptance-harness.test.mjs checks that every PROJECT row is here and that the document is current.

import { FLOW_CHECKS } from './checks/flow.mjs';
import { STUDY_CHECKS, STUDY_ROWS, STUDY_ROW_CHECKS } from './study-matrix.mjs';
import { CHARTS2_CHECKS } from './checks/charts2.mjs';

/** Automated checks: id → script and what it compares. Expected values never come from desk code. */
export const CHECKS = {
  'RP-CLOCK': { script: 'run', what: 'every replay market in the browser is at the seek target (store replay position clock = target)' },
  'RP-TAPE': { script: 'run', what: 'each instrument\'s browser tape (all rows: time, price, size, side) = the tape re-derived from the recording files (order-independent digest, counts, volume, buy, sell)' },
  'RP-SESSION': { script: 'run', what: 'session volume, buy, sell, trades, open, high, low, last per instrument = independent session totals (session from the 17:00 CT open)' },
  'CH-TIMEBARS': { script: 'run', what: '5-minute bars: last bar start and the statistics grid (volume, delta, trades, orders, buy, sell, no-side, delta high / low) of the visible tape bars = independent bars' },
  'CH-TICKBARS': { script: 'run', what: 'trade-count bars (500 T): volume and trades of the visible tape bars = independent bars (no trade split)' },
  'CH-VOLBARS': { script: 'run', what: 'volume bars (1,000 V): volume and trades of the visible tape bars = independent bars (crossing trade kept whole)' },
  'CH-PROFILE': { script: 'run', what: 'session volume profile column: total, POC, VAH, VAL (70 %, pairs rule, lower-price POC tie) = independent profile' },
  'CH-CVD': { script: 'run', what: 'CVD lower pane: value at the newest bar = session buy − sell' },
  'CH-FOOTPRINT': { script: 'run', what: 'footprint cells (sell / buy / no side per price) of every visible tape bar = independent cells' },
  'CH-TPO': { script: 'run', what: 'TPO column (30 min, ETH): periods, prices, TPO count, value area = independent observed-price TPO profile' },
  'DOM-BBO': { script: 'run', what: 'DOM draws the best bid / ask = the last recorded best bid / offer at the target' },
  'DOM-VWAP': { script: 'run', what: 'DOM session VWAP (when drawn) = Σ price·size ÷ Σ size of the session' },
  'TAPE-NEWEST': { script: 'run', what: 'Time & Sales drew the newest tape row; last price = the last recorded print' },
  'WS-POPOUT': { script: 'run', what: 'three panels popped out keep drawing in their own windows; returned to the main window they draw again' },
  'HARNESS-RESTORE': { script: 'run', what: 'after the run the desk\'s watch list and saved replays equal those before it (harness integrity, not a PROJECT row)' },
  // run.mjs --suite charts (scripts/acceptance/checks/charts.mjs): each step through the real UI (menus, dialogs, keyboard, pointer, downloads).
  'A11Y-NAMES': { script: 'run', suite: 'charts', what: 'chart / DOM / Time & Sales regions are named "<symbol> · <what> — <KEY>, replay <group>, data ready"; the plot\'s name gives bar type, style and bar count; the keyboard bar cursor (Shift+End, Shift+←) reads the newest bars\' OHLC, volume and delta = independent 5 m bars' },
  'CH-LIBPIN': { script: 'run', suite: 'charts', what: 'chart library pinned at lightweight-charts 5.2.0 in package.json and package-lock (no automatic version change; F03 stays a recorded decision)' },
  'CH-RANGE': { script: 'run', suite: 'charts', what: '8R range bars (Bar type menu, Fit all, Export → Visible bars as CSV): start, OHLC, volume, trades of every exported bar = independent range bars' },
  'CH-RENKO': { script: 'run', suite: 'charts', what: '4Rk Renko bricks (CSV): brick open / close levels, volume, trades (empty bricks: no prices, 0 volume) = independent bricks; the forming brick\'s close is its open (docs/CHART.md#bars)' },
  'CH-VOLBAR': { script: 'run', suite: 'charts', what: '8/4VB vol bars (CSV): start, OHLC, volume, trades = independent target / reversal bars' },
  'CH-PNF': { script: 'run', suite: 'charts', what: '4x3PF point-and-figure columns (CSV): start, box-edge OHLC, volume, trades = independent columns' },
  'CH-PRECISION': { script: 'run', suite: 'charts', what: 'History → Tick data only: no shaded history band, every exported bar from the tape = independent 5 m bars; tape bars identical in minute mode; minute history (when present) inside the band' },
  'CH-VOLUME-PANE': { script: 'run', suite: 'charts', what: 'Volume pane with no-side volume left out and a 3-bar average (DEFINITIONS #volume-study): the newest 12 visible 5-min values = buy + sell per bar and their 3-bar means; units contracts' },
  'CH-SERIES': { script: 'run', suite: 'charts', what: 'Chart style line / candles / bars / body / hidden, colour by delta, width by volume: statistics grid, CVD pane and readout identical in every mode; each mode draws a different image' },
  'CH-MARKERS': { script: 'run', suite: 'charts', what: 'paused replay: readout bar state and countdown = bar end − replay clock, unchanged 3 s later; price line = last print; prev-close readout (tape-only: "not loaded")' },
  'CH-HOVER': { script: 'run', suite: 'charts', what: 'the 11:55 bar (3 min before the target) through the keyboard bar cursor and the pointer: OHLC, volume, buy / sell / no side, delta, trades, orders, duration, as-of, largest print, session VWAP = independent; tooltip text matches' },
  'DRAW-TYPES': { script: 'run', suite: 'charts', what: 'each of the 14 drawing tools placed with the pointer: anchors on bar starts and whole ticks; Fibonacci / projection / fan / channel levels from the anchors; Ctrl+Z / Ctrl+Y exact; ↑ / Shift+↑ / → nudges; delete all and undo' },
  'DRAW-BOX': { script: 'run', suite: 'charts', what: 'volume-profile box over 11:00–11:50 (58 → 8 min before the target): total, POC and every row = the recording\'s trades in the box' },
  'DRAW-STYLE': { script: 'run', suite: 'charts', what: 'drawing dialog: colour / width saved as a named style, applied to another drawing (values copied); the style deleted again' },
  'DRAW-COPY': { script: 'run', suite: 'charts', what: '3 drawings copied ESZ6 → ESZ6 (identical, new ids); to another instrument: the keep-prices question (declined: nothing; accepted: same prices); export file (format, version, prices) and import (replace) identical' },
  'DRAW-RR': { script: 'run', suite: 'charts', what: 'reward / risk drawing: side, risk / reward ticks, ratio, which of target / stop traded first and when = the recording\'s prints after the entry bar' },
  'CH-CROSSHAIR': { script: 'run', suite: 'charts', what: 'link group (link chip): hovering one ESZ6 chart draws the linked time and price on the other ESZ6 chart, time only on another instrument; the group Inspector follows the hovered bar; Alt-drag zoom fills the plot with the box\'s bars and prices' },
  'CH-HTF': { script: 'run', suite: 'charts', what: 'HTF 30 m vertical, newest 3, prior extended (Studies dialog): settings saved; the HTF candle of hovered bars = independent 30 m bars' },
  'STUDY-INSTANCES': { script: 'run', suite: 'charts', what: 'two VWAP instances (menu) renamed, one hidden, reordered, a moving average moved to a lower pane (Studies dialog): saved as set, both = session VWAP, in the workspace file, one off leaves the other unchanged' },
  'STUDY-INPUTS': { script: 'run', suite: 'charts', what: 'moving average of volume (lower pane) and of the session VWAP study\'s output = independent SMA of those inputs' },
  'STUDY-REGISTER': { script: 'run', suite: 'charts', what: 'SMA 20, RSI 14, Bollinger 20/2, Donchian 20, Williams %R 14, Momentum 10, ROC 10: newest values = independent formulas (docs/STUDIES.md, TA-Lib definitions)' },
  'STUDY-VWAP': { script: 'run', suite: 'charts', what: 'session VWAP (menu) and anchored VWAP from 09:00 (toolbar tool, click the bar): value and ±1σ at the 11:55 bar = Σp·v ÷ Σv and the volume-weighted σ' },
  'STUDY-DEEPDELTA': { script: 'run', suite: 'charts', what: 'Deep Delta four size ranges, volume and aggregated-order units: newest bar per range (delta, unknown) = the bar\'s prints filtered by size' },
  'STUDY-CONTEXT': { script: 'run', suite: 'charts', what: 'Swing Point 3/3 confirmed high / low, Speed of Tape 60 s prints / contracts per second at the newest bars = independent; Gap Detector unknown without a prior session' },
  'STUDY-OWN': { script: 'run', suite: 'charts', what: 'TD Effort (effort, z, direction), TD Pace & Pressure (r, P at the bar\'s last evaluated second) and TD ORP opening range at the newest bars = DEFINITIONS F08.06 / F08.07 from the prints' },
  'FP-GROUP': { script: 'run', suite: 'charts', what: 'footprint 4-tick rows with size filter ≥ 10 (prints, then aggressive orders; chart Settings): every visible bar\'s cells and shown / total disclosure = raw prints; unfiltered rows conserve volume' },
  'FP-IMBALANCE': { script: 'run', suite: 'charts', what: 'imbalances ratio 3, minimum 5, diagonal, stacked 3 over 11:00–11:50: buy / sell rows and stacked runs per bar = independent rule' },
  'PROF-KINDS': { script: 'run', suite: 'charts', what: 'VP-LAY composite (fixed column) and visible-range profile: POC, VAH, VAL (and total) = the recording\'s trades' },
  'PROF-LEVELS': { script: 'run', suite: 'charts', what: 'Profile levels developing POC / VAH / VAL at 10:00 (118 min before the target) and at the newest bar = the session\'s trades so far' },
  'TPO-IB': { script: 'run', suite: 'charts', what: 'RTH TPO (30 min) with its IB (2 periods) and the Initial Balance study (RTH 60): TPO prices, count, periods, VA (POC when untied), IB high / low = the recording' },
  'STATS-COT': { script: 'run', suite: 'charts', what: 'statistics grid COT H / L and COT % H / L, from the first and from the last print at the extreme: every visible bar = raw prints' },
  'RESET-SEGMENTS': { script: 'run', suite: 'charts', what: 'Session reset RTH split and custom 09:00–11:00: the grid\'s session volume / delta restart at each segment = bars summed by segment' },
  'ALERT-DRAWING': { script: 'run', suite: 'charts', what: 'horizontal line → Alert… (crosses, re-arm 0, once, replay opt-in), replay played at 60×: fires once, at the first crossing print (time, price) of the recording, REPLAY-marked, with its toast' },
  'CHARTS-RESTORE': { script: 'run', suite: 'charts', what: 'after the chart suite: none of its panels, alert rules or styles left; the replay back at the target (harness integrity, not a PROJECT row)' },
  'BUD-FRAME': { script: 'budgets', what: 'frame time per visible window p95 ≤ 16.7 ms, p99 ≤ 33 ms; long tasks > 200 ms ≤ 1 per 10 min (12/6/3 workload)' },
  'BUD-INPUT': { script: 'budgets', what: 'input latency (key / pointer → next painted frame, Event Timing API) p95 ≤ 50 ms, p99 ≤ 100 ms' },
  'BUD-DATALAT': { script: 'budgets', what: 'live data latency (the hub\'s receive time of the print, from the recording → a completed panel draw holding it) p95 ≤ 250 ms, p99 ≤ 500 ms' },
  'BUD-BHEAP': { script: 'budgets', what: 'browser JS heap: main window ≤ 1 GB, each child ≤ 512 MB' },
  'BUD-HUB': { script: 'budgets', what: 'hub post-GC heap ≤ 2.0 GB, RSS ≤ 3 GB; no event-loop stall > 1 s' },
  'BUD-SEEK-COLD': { script: 'budgets', what: 'cold first seek, full day: ≤ 60 s to state, ≤ 90 s with browser delivery' },
  'BUD-SEEK-CKPT': { script: 'budgets', what: 'seek in a range already replayed ≤ 15 s' },
  'BUD-SEEK-KF': { script: 'budgets', what: 'keyframe seek ≤ 2 s' },
  'BUD-SEEK-FWD': { script: 'budgets', what: 'forward seek with delivery to the 12/6/3 workload (warmed) ≤ 20 s' },
  'BUD-REOPEN-EXACT': { script: 'budgets', what: 'exact reopen with its checkpoint (after a desk restart) ≤ 10 s' },
  'BUD-REOPEN-COLD': { script: 'budgets', what: 'cold reopen (no checkpoint, no keyframe; after a desk restart) ≤ 60 s to state, ≤ 90 s delivered' },
  'END-RUN': { script: 'endurance', what: '6.5 h RTH run on the 12/6/3 workload: every budget above sampled each minute; memory growth hour 1 → end (hub post-GC ≤ 10 % or ≤ 200 MB; browser ≤ 15 %)' },
  'PL-REPLAY-CONTROLS': { script: 'platform', what: 'Replay panel (its own controls): open the 12 instruments for the day, Go to the target, +10 s, Next 5-min bar, speed 10×, play, pause — the primary\'s tape equals the recording at every resulting clock; speed reported as replay ÷ wall seconds (≤ 10)' },
  'PL-REPLAY-SYNC': { script: 'platform', what: 'after play / pause every replay market is at the one clock and each tape equals the recording there; an Unlinked chart from a Replay row is panned / zoomed without moving the clock or any linked panel' },
  'PL-SEEK-SUPERSEDE': { script: 'platform', what: 'Go to a time two hours into the day, then at once Go to the target: the clock ends exactly at the newer target and the tape equals the recording there' },
  'PL-PATTERN-RULE': { script: 'platform', what: "Pattern Builder editor (its selects / inputs): AND[ close > SMA(close, 20), OR[ volume > V, trades > T ] ] (V, T = 40th percentile of the day's 5-min bars), saved: the saved rule tree equals what was built, no validation problems" },
  'PL-PATTERN-INPUTS': { script: 'platform', what: "Pattern Builder editor: register studies (tddeltapct, tdimportant, tdprofvals) and Dynamic POC are offered as rule studies and Deep Delta offers the Order unit; the rule close > Dynamic POC (poc) run on 5-min bars (long, exit after 3): every hit (bar time, ticks), complete bars and exit-pending = the harness's own developing POC from the recorded prints (DEFINITIONS B4)" },
  'PL-PATTERN-STATS': { script: 'platform', what: "Run on 5-min bars (long, exit after 3, every bar, session tape) and Export report (JSON): every hit (bar time, ticks), count, total, win rate, complete bars and exit-pending = the harness's own evaluation of the rule on the recording's bars (last bar forming); hit markers on a chart = hit count" },
  'PL-PATTERN-COSTS': { script: 'platform', what: "the same run with costs qty 2, fee 2.10 / side, slippage 1 tick, touch, delay 0: each hit's costed status, filled quantity, net ticks, fees and value, and the totals = docs/BACKTEST.md's simulated order re-derived on the recording's bars (volume at the order price from the footprint)" },
  'PL-JOURNAL-IMPORT': { script: 'platform', what: "Journal (only when empty before the run): harness CSV (worked example A + one NQZ6 round trip) imported twice with the R|Trader Pro preset through the file input and preview: 6 fills / 0 problems, then 0 new / 6 already there" },
  'PL-JOURNAL-REVIEW': { script: 'platform', what: "Review dialog: tags, note and a PNG screenshot saved on the NQZ6 trade; its Replay opens the Rithmic recording of NQZ6 from entry − 2 min to exit + 2 min" },
  'PL-JOURNAL-LEDGER': { script: 'platform', what: "ESZ6 only: FIFO and average cost — realized 200.00, day nets 989.50 / −802.10 vs 789.50 / −602.10, day drawdown 802.10 vs 602.10, round trip net 187.40 (docs/JOURNAL.md worked example A, hand-derived)" },
  'PL-JOURNAL-HYPO': { script: 'platform', what: "Hypothetical ▾ → New reward/risk scenario 6500 / 6490 / 6530, fee 2.10: R:R 3.00, net R:R 2.97, risk 504.20, reward 1,495.80, break-even 25.2 % (docs/JOURNAL.md#scenario); saved hypothetical, fills unchanged; the PL-PATTERN-STATS report imported as a hypothetical backtest book" },
  'PL-JOURNAL-EXPORT': { script: 'platform', what: "Export ▾ Trades (CSV) / Everything (JSON): 2 trades, nets 187.40 and 198.00, tags; Delete review with a wrong word keeps it, with DELETE removes it; Delete everything empties the journal" },
  'PL-PICKER': { script: 'platform', what: "Instrument picker (offline source): 'NQ' is classified as a product and Select refuses it (chart unchanged); 'NQZ6' resolves exactly; Contracts… NQ lists NQZ6 with last trade 2026-12-18 (third Friday, harness rule)" },
  'PL-REGISTRY': { script: 'platform', what: "Picker ⓘ details of ZNZ6, 6JZ6, ESZ6: tick, tick value, point value and currency = CME Group specifications held by the harness (ZN 1/64 = $15.625, 6J 0.0000005 = $6.25, ES 0.25 = $12.50); ZN notation 32nds" },
  'PL-OVERLAY': { script: 'platform', what: "Chart → Overlay symbol… (picker) on the primary 5-min chart, % change: anchor bar, factor (chart close ÷ overlay price at the anchor) and the latest % changes = the harness's own bars and prints (DEFINITIONS H6)" },
  'PL-SESSIONS': { script: 'platform', what: "Sessions panel on the replay at the target: trade date, session 17:00 CT → 16:00 CT, RTH 08:30–15:00 CT, clock, and the CME Globex preset segments (Asia / London / US regular / Post) = the harness's weekday table" },
  'PL-MARKET-STATE': { script: 'platform', what: "market state at the replay clock in the Sessions panel, Session stats and the status-bar chip = the harness's CME equity schedule (open · regular in RTH)" },
  'PL-ROLLS': { script: 'platform', what: "Sessions panel roll calendar for the primary (default 8 calendar days, then '5 business days'): expiry (third Friday) and roll date → next contract for three quarters = the harness's rule" },
  'PL-WORKSPACE': { script: 'platform', what: "chart + DOM (popped out) + tape: Window → Save workspace as…, pop-out closed, page reloaded, Window → Open workspace…: same panel ids / kinds / markets, pop-out reopened, dragged sizes restored, chart draws, file version 3 (the named file is removed at restore)" },
  'PL-PANES': { script: 'platform', what: "drag the session profile column's left edge 40 px and the CVD pane's top edge 50 px (found by their resize cursor): width +40 px (40–400) and height +50 px ÷ chart height (5–60 %) in the chart's saved settings" },
  'PL-CONFIG-OBJECTS': { script: 'platform', what: "Save as chart template… → { format tradedesk.templates, version, items } without drawings; Load chart template → Merge onto a new chart adds its column / pane; a theme saved by name is active after reload; the named workspace reads back as version 3" },
  'PL-PRESETS': { script: 'platform', what: "preset slots P1–P7 (built-in option presets) each on a fresh chart: on changes its part, off restores the chart's settings (compared by meaning); a template slot in toggle mode applies and restores" },
  'PL-THEME': { script: 'platform', what: "Options → Skin / theme → High Contrast → Set as default: main window and a popped-out DOM carry High Contrast (--chartBg #000000, --text #ffffff, --panelBg #000000) and the chart canvas background is #000000" },
  'PL-EXPORT': { script: 'platform', what: "Chart → Export → Visible bars as CSV: every tick-tape bar's OHLC, volume, buy, sell, no side and trades = the harness's 5-min bars; Save image (PNG) width = chart canvas; Copy image puts a PNG on the clipboard" },
  'PL-TOOL': { script: 'platform', what: "Options → Manage runtime tools… installs the harness's probe tool (API 2, quote channel, trusted); a Runtime tool panel runs it on the primary (quote last = the recording's last print); Remove → the panel says not installed (stored versions deleted at restore)" },
  'PL-KEYS': { script: 'platform', what: "Ctrl+F6, Ctrl+F6, Ctrl+Shift+F6 move the active panel along the workspace order (wrapping); store versions, tapes and every panel's market unchanged" },
  'PL-PRECISION': { script: 'platform', what: "treasury and currency futures of the replay: Session stats Last and every DOM price cell = the price written by the harness's rule (ZN 112'16.5 32nds; 6J 7 decimals); tick / point value = CME specs" },
  'PL-A11Y': { script: 'platform', what: "each Session stats panel's accessible name = title — KEY, replay <group>, data ready" },
  'PL-SCANNER': { script: 'platform', what: "Scanner, List… = the replay's 12 instruments, sorted by Volume (▼): every volume and the order = session volumes re-derived from the recording" },
  'PL-CORRELATION': { script: 'platform', what: "Correlation panel (30 min, 1 min, log, forward-fill) fed by the Scanner's ⇄: ρ (2 decimals) and n of primary × NQ = the harness's sampling and Pearson on the recording (docs/SCANNER.md#correlation)" },
  'PL-DIAGNOSTICS': { script: 'platform', what: "Diagnostics panel: a row for every panel (by id), workspace file version 3, server link connected, every source; Copy report (clipboard JSON) lists the same panels" },
  'PL-COVERAGE': { script: 'platform', what: "Replay panel coverage notes for every instrument of the day (UTC): recording start / end, stretches ≥ 2 min without a message, hours not recorded, damaged segments, GAP count = the harness's own reading of the files" },
  'PL-DAY-COVERAGE': { script: 'platform', what: "a replay of the primary for the target's whole session (17:00 CT → 16:00 CT): its notes equal the files, and the files cover the session (start ≤ 1 min after the open, end ≤ 5 min before the close, no stretch ≥ 2 min, no hour, damage)" },
  // acceptance/platform2 (batch B4): pass rules in docs/DEFINITIONS.md#acceptance-platform2 (TradeDesk's own).
  'PL-REPLAY-PACING': { script: 'platform', what: "Replay panel speed 10×, play for 60 s wall time, pause: replay clock samples every 250 ms — overall rate 9.0–11.0 replay s per wall s, every sliding 5-s window 5–15×, no wall interval > 1 s with the browser store's clock unchanged, the primary chart redraws a newer store version in every 5-s window its tape grew; the tape equals the recording at the paused clock (DEFINITIONS P1)" },
  'PL-POPOUT-SIZE': { script: 'platform', what: "a tape panel popped out (Window → Pop out active panel), its window resized like the user does (window bounds): content size after each of 3 page refreshes within ±2 px of the size set, no drift; the saved layout holds that size (DEFINITIONS P2, docs/WORKSPACE.md §3)" },
  'PL-RESTART': { script: 'platform', what: "opt-in (--with-restart, PM on the desk): chart + popped-out DOM + tape, Window → Save workspace as…, the desk stopped with TradeDesk.cmd stop and started again, the saved replay reopened from the Replay panel, Window → Open workspace…: same panel ids / kinds / instruments, pop-out back at its size (±2 px), chart draws, replay clock = before (DEFINITIONS P3); SKIP without the flag" },
  'PL-ASOF': { script: 'platform', what: "Gamma panel on a replay of NQ (or ES) positioned after a stored QQQ (SPY) capture: the As-of list = the stored capture times (that day and the previous stored day) at or before the replay's cap, the AS-OF line = the latest capture at or before it (time, spot, ×ratio to the future recorded with it); an earlier capture chosen from the list shows that capture only; gex-chain at a time between captures returns the earlier one, rows equal the file (DEFINITIONS P4)" },
  'PL-PREP': { script: 'platform', what: "Prep panel on a replay of the primary: during a session 'unavailable: no completed session' (nothing guessed); after the next 17:00 CT open the prior session's open / high / low / close / POC / VAH / VAL / volume / trades and coverage = the harness's reading of the recording; Save prep with two key levels → version 1 (docs/SCANNER.md#prep, DEFINITIONS P5)" },
  'PL-REVIEW': { script: 'platform', what: "Review panel on the same replay: the completed session's O / H / L / C / volume, the prep used ('written after the open'), each key level touched or not with its first-touch time (UTC) = the recording; journal trades read only (docs/SCANNER.md#prep, DEFINITIONS P5)" },
  'PLL-WATCHLIST': { script: 'platform-live', what: "Watchlist (live): each row's Last and Volume = today's recording at the moment read (± 3 s receive time); equity futures: days to expiry and the ≤ 8-day roll warning = the harness's third-Friday rule" },
  'PLL-SCANNER': { script: 'platform-live', what: "Scanner (desk markets, live) sorted by Volume ▼: order descending, volumes = recording (± 3 s), contract title names the expiry, Data codes present" },
  'PLL-SEARCH': { script: 'platform-live', what: "picker on the live source, Contracts… NQ → Listed contracts: NQZ6 with expiry 2026-12-18 (read-only reference lookup)" },
  'PLL-CAPS': { script: 'platform-live', what: "instrument details from the Scanner for each live source: capability header names the source; every desk feature not enabled gives its reason" },
  'PLL-ADD': { script: 'platform-live', what: "a non-ES/NQ product (default CME:NKDZ6, an entitled CME product; COMEX depth is not subscribed) chosen in a chart's picker and opened in a DOM: data arrives, DOM draws; removed from the watch list at restore" },
  'PLL-MARKET-STATE': { script: 'platform-live', what: "status-bar chips of live CME equity-index markets = the harness's weekday schedule at this moment" },
  // run.mjs --suite platform-final (scripts/acceptance/checks/platform-final.mjs; docs/DEFINITIONS.md#platform-final).
  'PL-PROVENANCE': { script: 'platform-final', what: "the day's provenance manifest the desk builds (hub provenance-build): every recording file's path, bytes and SHA-256, its records, each instrument's GAP count and missing hours = the harness's own reading of the files; Replay panel → Provenance names that version and file count" },
  'PL-BACKUP': { script: 'platform-final', what: "TradeDesk.cmd backup (scripts/desk/backup.mjs) of the desk runtime into a temporary folder: files = the harness's own listing of the DEFINITIONS P1 desk-state set with equal SHA-256, no credential / log / process / cache file; scratch-restore verification n of n; a restore into a new scratch runtime gives equal hashes; a restore against the running desk is refused" },
  'PL-EMCAL': { script: 'platform-final', what: "expected-move calibration (hub em-calibration): every observation the capture files allow is kept; z of kept observations = |ΔS| ÷ the harness's own expected move (OPTIONS §3–5, §13); 'insufficient sessions' until 20 daily pairs / 10 sessions + 100 windows, then 1σ / 2σ hits = the kept z" },
  'END-LOSS': { script: 'endurance', what: 'zero recorder write failures (dropped durable trades) and zero heartbeat-lost bridge exits over the run' },
  ...FLOW_CHECKS, // run.mjs --suite flow (scripts/acceptance/checks/flow.mjs)
  ...STUDY_CHECKS, // run.mjs --suite studies (scripts/acceptance/checks/studies.mjs; batch B2, scripts/acceptance/study-matrix.mjs)
  ...CHARTS2_CHECKS, // run.mjs --suite charts, second batch (scripts/acceptance/checks/charts2.mjs)
};

const R = 'rec 2026-10-12', L = 'live RTH', S = 'Schwab', N = 'none', A = 'Alpaca';
// [id, short title, data, automated checks, manual step (≤ 1 line), pass criteria]
export const ROWS = [
  ['F06.01', 'Second … monthly bars; history window', [R, L], ['CH-TIMEBARS', 'CH-PERIODBARS', 'CH-HISTWINDOW'], 'Live RTH: Intraday history 5 days on a minute-history chart loads 5 days (the band reaches 5 sessions back).', 'Bars equal independent values; empty periods have no bar.'],
  ['F06.02', 'Trade-count, volume, absolute-delta bars', [R], ['CH-TICKBARS', 'CH-VOLBARS', 'CH-DELTABARS'], 'None beyond CH-DELTABARS (the no-side note shows only where a bar has prints without a side).', 'No trade split; volumes sum to the tape.'],
  ['F06.03', 'Range, Renko, Vol Bars, P&F', [R], ['CH-RANGE', 'CH-RENKO', 'CH-VOLBAR', 'CH-PNF', 'LOOK-RENKO-PNF'], 'None beyond LOOK-RENKO-PNF (pixels); screens/charts2-renko.png and charts2-pnf.png for the record.', 'OHLC / rows equal the rules in docs/CHART.md#bars.'],
  ['F06.04', 'Tick vs minute history precision', [R, L], ['CH-PRECISION'], 'Live RTH chart: minute history before the tape shaded and labelled "minute history"; hover a band bar: source minute history.', 'Band and source shown; tape bars unchanged.'],
  ['F06.05', 'Series modes, delta colour, volume width', [R], ['CH-SERIES', 'CH-VOLUME-PANE', 'LOOK-SERIES'], 'None beyond LOOK-SERIES (pixels per mode); screens/charts-series-1…7.png for the record.', 'Studies identical across modes; drawn as named.'],
  ['F06.06', 'Price line, countdown, prev-close change, session markers', [R], ['CH-MARKERS', 'CH-PREVCLOSE', 'STUDY-SESSIONLEVELS', 'CH-SESSMARK'], 'Two-session checks SKIP without the previous session recorded: then re-run with --two-at on a day that has it.', 'Values equal the recording / history.'],
  ['F06.07', 'Pan, scale, fit, return-to-latest, follow', [R], ['BUD-INPUT', 'CH-NAV'], 'None beyond CH-NAV and the input-latency budget.', 'Navigation local to the chart; input latency in budget.'],
  ['F07.01', 'Drawing types', [R], ['DRAW-TYPES', 'DRAW-HANDLE'], 'Look at screens/looks-F07.01-drawings.png (`--suite looks`): each type drawn as named (handle drag is DRAW-HANDLE).', 'Anchors on bars and whole ticks; undo exact.'],
  ['F07.02', 'Box profile, drawing styles', [R], ['DRAW-BOX', 'DRAW-STYLE'], 'Automated (box 11:00–11:50 and a saved / applied style); nothing manual.', 'Box totals equal the recording.'],
  ['F07.03', 'Copy drawings, annotation files', [R], ['DRAW-COPY', 'DRAW-ROLLPASTE'], 'DRAW-ROLLPASTE SKIPs without another ES contract in the replay: --keys with a recorded ESH7 (or live).', 'Identical drawings; another instrument asks first.'],
  ['F07.04', 'Crosshairs, zoom selection, detached readout', [R], ['CH-CROSSHAIR', 'CH-ZOOMESC'], 'Look at screens/looks-F07.04-crosshair.png (`--suite looks`): linked line on the other ESZ6 chart, time only on NQ (CH-CROSSHAIR).', 'Linked line only on same instrument.'],
  ['F07.05', 'Hover OHLCV, study values, execution detail', [R], ['CH-TIMEBARS', 'CH-HOVER'], 'Automated (11:55 bar); nothing manual.', 'Hover values equal the statistics grid and recording.'],
  ['F07.06', 'HTF overlay, highlighting, extend prior values', [R], ['CH-HTF', 'LOOK-HTF'], 'None beyond LOOK-HTF (pixels); screens/charts2-htf.png for the record.', 'HTF OHLC equal 30 m bars.'],
  ['F07.07', 'Reward / risk measurement', [R], ['DRAW-RR'], 'Automated (first touch vs recording); nothing manual.', 'Touch times equal the recording.'],
  ['F08.01', 'Study instances', [R], ['STUDY-INSTANCES', 'STUDY-RELOAD'], 'None beyond STUDY-INSTANCES and STUDY-RELOAD (page reload).', 'Each instance independent; saved with workspace.'],
  ['F08.02', 'Study inputs', [R], ['STUDY-INPUTS', 'STUDY-MBOINPUT'], 'None beyond STUDY-INPUTS and STUDY-MBOINPUT.', 'Values follow the chosen input.'],
  ['F08.03', 'MA family and conventional studies', [R], ['STUDY-REGISTER'], 'Automated (7 studies vs independent formulas); nothing manual.', 'Within the documented tolerance.'],
  ['F08.04', 'Rolling / session / anchored VWAP', [R], ['DOM-VWAP', 'STUDY-VWAP', 'FL-DOM-VWAP-PERIODS', 'STUDY-VWAP-ROLLING'], 'None beyond STUDY-VWAP and STUDY-VWAP-ROLLING (rolling 30 min, percent envelopes).', 'Session VWAP = Σp·v ÷ Σv.'],
  ['F08.05', 'Classic / filtered delta', [R], ['CH-CVD', 'STUDY-DEEPDELTA', 'STUDY-DD-ORDER'], 'Automated (four ranges, volume / aggregate / Order units); nothing manual.', 'Classic CVD = session delta; filtered by size.'],
  ['F08.06', 'TD Pace & Pressure', [R], ['STUDY-OWN', 'STUDY-PACE-EVENTS'], 'None beyond STUDY-PACE-EVENTS (marks after the 30-min baseline; DEFINITIONS #td-pace-acceptance).', 'Matches the definition\'s pass example.'],
  ['F08.07', 'TD Effort, Wall, opening-range projection', [R], ['STUDY-OWN'], 'TD ORP projections: ≥ 20 sessions of minute history (live); TD Wall: screens/looks-F13.05-wall-dom.png (`--suite looks`).', 'Matches definitions\' pass examples.'],
  ['F08.08', 'Study / drawing alert conditions', [R], ['ALERT-DRAWING'], 'Hear the chime once when ALERT-DRAWING fires (sound); a study alert (RSI crosses 50) likewise.', 'Fires once at the crossing print.'],
  ['F08.09', 'Session / gap / swing / speed studies', [R], ['STUDY-CONTEXT'], 'Gap Detector on a minute-history chart: gap = --print-expected charts F08_09 values.', 'Match the register definitions.'],
  ['F09.01', 'Footprint modes and displays', [R], ['CH-FOOTPRINT', 'FP-MODES'], 'None beyond FP-MODES (every mode, histograms by pixels).', 'Cells equal the recording in every mode.'],
  ['F09.02', 'Grouping, size filters, formats, colours', [R], ['FP-GROUP', 'LOOK-FP-FORMAT'], 'None beyond LOOK-FP-FORMAT (compact differs from full only on rows of 10,000 or more).', 'Grouped / filtered totals equal raw; disclosed.'],
  ['F09.03', 'Imbalance / dominant highlights', [R], ['FP-IMBALANCE', 'LOOK-FP-DOMINANT'], 'None beyond LOOK-FP-DOMINANT (pixels).', 'Marks at exactly those rows.'],
  ['F09.04', 'Profile kinds and scopes', [R], ['CH-PROFILE', 'PROF-KINDS', 'PROF-COMPOSITE2'], 'PROF-COMPOSITE2 SKIPs without the previous session recorded: re-run with --two-at.', 'POC / VA per the desk definition.'],
  ['F09.05', 'POC, developing POC, VA, nodes, values', [R], ['CH-PROFILE', 'PROF-LEVELS', 'PROF-NAKED'], 'PROF-NAKED SKIPs without the previous session recorded: re-run with --two-at.', 'Equal to independent values.'],
  ['F09.06', 'TPO, splitting, filters, IB', [R], ['CH-TPO', 'TPO-IB', 'LOOK-TPO-SPLIT'], 'Look at screens/looks-F09.06-tpo-letters.png (`--suite looks`): letters drawn, label without "zoom" (blocks: LOOK-TPO-SPLIT).', 'TPO counts and VA equal; IB equal.'],
  ['F09.07', 'Bar statistics, COT', [R], ['CH-TIMEBARS', 'STATS-COT'], 'Automated (COT and COT % both anchors); nothing manual.', 'Every grid value equals raw.'],
  ['F09.08', 'Overlays honour exchange time / ETH-RTH reset', [R], ['RESET-SEGMENTS', 'LOOK-RESET-LINES'], 'None beyond LOOK-RESET-LINES (values and the break line at the RTH split).', 'Segments start at the reset times.'],
  ['F10.01', 'Time & Sales', [R, L], ['RP-TAPE', 'TAPE-NEWEST', 'FL-TAPE-RAW', 'FL-TAPE-DETAIL', 'BUD-DATALAT'], 'Live RTH only: new ESZ6 prints appear in T&S within 1 s with BUY / SELL (replay steps are automated).', 'Rows equal the recording; metadata shown.'],
  ['F10.02', 'Bubbles modes and filters', [R], ['FL-BUBBLES-MANUAL', 'LOOK-BUBBLES'], 'None beyond LOOK-BUBBLES (colours and pie shares by pixels).', 'Bubble count equals qualifying prints.'],
  ['F10.03', 'Large-trade thresholds and styling', [R], ['FL-BUBBLES-AUTO', 'FL-BUBBLE-HOVER'], 'None (the hover\'s threshold and reference count are automated).', 'Threshold per docs/TAPE.md.'],
  ['F10.05', 'Tape speed, burst, filtered history', [R], ['FL-TAPE-SPEED', 'FL-TAPE-SCROLL', 'FL-TAPE-BURST', 'FL-TAPE-SPEED-EARLIER'], 'None (speed, p95 and BURST at the target and 10 min earlier are automated).', 'Speed equals prints per window from the recording.'],
  ['F11.01', 'Ladder, spread, resting sizes', [R, L], ['DOM-BBO', 'FL-DOM-SPREAD', 'BUD-DATALAT'], 'Live RTH only: DOM footer reads "book ready + MBO" and the spread line follows the live BBO.', 'Best bid / ask equal the recording.'],
  ['F11.02', 'MBP / MBO and order-size filter', [R, L], ['FL-DOM-MBP', 'FL-DOM-MBO', 'FL-DOM-MINORDER'], 'Live RTH only: with min order size 5 a changed row shows dim until its read answers, then the filtered size.', 'Level sizes equal the book source.'],
  ['F11.03', 'DOM columns', [R], ['FL-DOM-COLUMNS', 'FL-DOM-RESIZE', 'FL-DOM-BIGTRADES', 'FL-DOM-POC', 'FL-DOM-SESSIMB', 'FL-DOM-VSWING', 'FL-DOM-DELTABAR', 'FL-DOM-CVD'], 'None (move, hide, dialog width, header-edge drag and reload; the catalog columns and strips are automated).', 'Columns saved and drawn as set.'],
  ['F11.04', 'Independent DOM profiles', [R], ['FL-DOM-PROFILES', 'FL-DOM-PROFILE-PLAY'], 'None (reset while paused and while playing are automated).', 'Each profile independent; a reset counts only later prints.'],
  ['F11.05', 'Instrument context', [R, L], ['RP-SESSION', 'FL-DOM-CONTEXT'], 'Live RTH with a dated settlement: context line prior close = prior settlement and date (no SP line in replay).', 'Session totals equal the recording.'],
  ['F11.06', 'Recenter, inspection, rebuild / stale', [R, L], ['FL-DOM-RECENTER'], 'Live RTH only: "stale" after 5 s without book updates; "rebuilding" from a feed gap to the next image.', 'States labelled; recenter exact.'],
  ['F12.01', 'Heatmap bands with bubbles', [R], ['FL-HEAT-BAND', 'FL-HEAT-PIXELS'], 'None (sizes and the drawn pixels of held levels are automated; the heatmap has no hover).', 'Resting size equals the book at that time; held levels drawn.'],
  ['F12.02', 'Heatmap palette, filters, resolution', [R], ['FL-HEAT-SETTINGS', 'FL-HEAT-PIXELS'], 'Optional look: the chosen palette\'s colours (legend and pixels of filtered levels automated).', 'Filtered levels hidden; legend correct.'],
  ['F12.03', 'Added / removed liquidity, pull / stack', [R], ['FL-LIQFLOW', 'FL-LIQFLOW-DRAW'], 'None (values, sign colours at each bar and executed ≤ removed are automated).', 'Matches the recorded book changes.'],
  ['F12.04', 'Book speed, spread, depth, regime', [R], ['FL-HEAT-SPREAD', 'FL-REGIME-STRIP', 'FL-DOM-BOOKSPEED', 'FL-DOM-SPREADSTRIP'], 'None (spread, regime strip position / cells / readout label, both panes drawn and the DOM Book Speed / Spread strips are automated).', 'Spread equals ask − bid.'],
  ['F12.05', 'Historical depth on a shared clock', [R], ['RP-CLOCK', 'FL-HEAT-CLOCK', 'FL-HEAT-POPOUT'], 'None (both heatmaps popped out draw at the shared clock; returned afterwards).', 'Every replay market at the seek target.'],
  ['F13.01', 'Iceberg / replenishment markers', [R], ['FL-SIG-ICEBERG', 'FL-SIG-EVIDENCE'], 'None (the clicked iceberg\'s order id, fills, peak and model are automated).', 'Evidence labelled native / inferred.'],
  ['F13.02', 'Stop-run markers, cumulative iceberg / stop', [R], ['FL-SIG-SEEK', 'FL-SIG-CUMTEXT', 'FL-DOM-ICESTOP'], 'None (the panel\'s cumulative line before / after the seek back and the DOM E19 strip are automated).', 'Totals deduplicated, retracted on seek.'],
  ['F13.03', 'TD Reload bands', [R], [], 'Add TD Reload at 11:58: one band vs DEFINITIONS example, MBP-inferred stated (no independent TD Reload yet).', 'Matches the definition.'],
  ['F13.04', 'TD Liquidity Scan', [R], [], 'Add TD Liquidity Scan at 11:58: value vs definition (no independent TD Liquidity Scan in the harness yet).', 'Matches the definition.'],
  ['F13.05', 'Absorption, wall, regime studies', [R], ['FL-SIG-ABSORPTION'], 'TD Wall on the DOM TD column at 11:58 vs DEFINITIONS (absorption itself is automated).', 'Matches the definitions.'],
  ['F13.06', 'Model version, evidence, invalidation', [R], ['FL-SIG-SEEK', 'FL-SIG-ICEBERG', 'FL-SIG-EVIDENCE'], 'None (a click on each signal kind: model id / version, evidence, invalidation exactly when broken).', 'No future signal after seek back.'],
  ['F14.01', 'Chain / expiry / strike profiles', [S, L], [], 'Gamma panel QQQ→NQ at the latest capture: OI, volume and GEX totals of 3 expiries = the capture\'s own sums (as-of shown).', 'Totals equal the captured chain.'],
  ['F14.02', 'Option levels and gamma envelopes', [S, L], [], 'NQZ6 chart GAMMA levels, expiry filter all / 0DTE: zero, major and minor levels = the gamma panel\'s for the same capture.', 'Levels from the captured chain.'],
  ['F14.03', 'GEX profiles and heatmap', [S, L], [], 'After ≥ 2 captures: net / split GEX profile and TD GEX Heatmap; heatmap buckets = captures (5 min), net = profile sum.', 'Profile equals the captured chain.'],
  ['F14.04', 'TD Hedging Profile', [S, L], [], 'Gamma panel Hedging view: class at spot and both crossings = docs/DEFINITIONS.md TD Hedging Profile on that capture.', 'Per docs/DEFINITIONS.md.'],
  ['F14.05', 'Expected move', [S, L], [], 'Daily band = spot × ATM IV × √(1/252); 30 min = spot × ATM IV × √(30/390/252) (OPTIONS §13; S 100, IV 0.20 → 1.259882 / 0.349428).', 'Band = spot × IV × √h, h per OPTIONS §13.'],
  ['F14.07', 'Option lower panes', [S, L], [], 'NQ chart Call/Put Volume and Option Summary panes: last values = the capture\'s call / put volume sums and summary.', 'Values from the captured chain.'],
  ['F14.13', 'As-of options history, paired views', [R, S], ['PL-ASOF'], 'None beyond PL-ASOF (needs ≥ 2 QQQ / SPY captures on a recorded day; else SKIP: look once at an as-of view of the latest capture).', 'As-of uses only that capture.'],
  ['F15.01', 'Replay dates, controls, reconstruction', [R], ['RP-CLOCK', 'RP-TAPE', 'BUD-SEEK-COLD', 'PL-REPLAY-CONTROLS', 'PL-REPLAY-PACING'], 'None beyond PL-REPLAY-PACING (10× for a minute, measured).', 'State equals the recording at every position; pacing per DEFINITIONS P1.'],
  ['F15.02', 'Synchronized multi-symbol replay', [R], ['RP-CLOCK', 'BUD-SEEK-FWD', 'PL-REPLAY-SYNC'], 'None beyond PL-REPLAY-SYNC on the desk\'s 12 instruments.', 'All windows on one clock.'],
  ['F15.03', 'Pattern editor', [R], ['PL-PATTERN-RULE', 'PL-PATTERN-INPUTS'], 'None beyond PL-PATTERN-RULE (optional: a study-of-a-study input reads as described).', 'Hits equal the rule on independent bars.'],
  ['F15.04', 'Pattern markers, alerts, statistics', [R], ['PL-PATTERN-STATS'], 'Alert on this market from the saved rule on a live market: fires once at the bar close, logged (replays refuse).', 'Statistics equal hits re-derived.'],
  ['F15.05', 'Simulated report, comparison, journal handoff', [R], ['PL-PATTERN-COSTS'], 'None beyond PL-PATTERN-COSTS (report labelled hypothetical; journal import in PL-JOURNAL-HYPO).', 'Labelled hypothetical; numbers re-derived.'],
  ['F15.06', 'Durable checkpoints, restart, bounded loading', [R], ['BUD-SEEK-KF', 'BUD-SEEK-CKPT', 'BUD-REOPEN-EXACT', 'BUD-REOPEN-COLD', 'BUD-HUB', 'PL-SEEK-SUPERSEDE'], 'None beyond PL-SEEK-SUPERSEDE and the seek / reopen budget runs.', 'Seek budgets met; reopen exact.'],
  ['F16.01', 'Journal import, preview, dedup', ['user CSV'], ['PL-JOURNAL-IMPORT'], 'Import Kevin\'s own R|Trader Pro CSV twice: preview counts match his file; the second import adds 0.', 'Repeat import deduplicated.'],
  ['F16.02', 'Trade review, tags, screenshots, replay links', ['user CSV', R], ['PL-JOURNAL-REVIEW'], 'On one of Kevin\'s trades: tag + screenshot; Replay opens his recording 2 min before entry.', 'Link opens the replay at the trade.'],
  ['F16.03', 'Results, commissions, FX, drawdown', ['user CSV'], ['PL-JOURNAL-LEDGER'], 'Kevin\'s trades: FIFO and average totals equal his platform statement (commissions included).', 'Totals equal hand sums.'],
  ['F16.04', 'Hypothetical scenarios, backtest import', [R], ['PL-JOURNAL-HYPO', 'JRNL-RR-SCENARIO'], 'None beyond PL-JOURNAL-HYPO and JRNL-RR-SCENARIO.', 'Labelled hypothetical; separate book.'],
  ['F16.05', 'Export, retention, privacy', ['user CSV'], ['PL-JOURNAL-EXPORT'], 'Export Kevin\'s journal (JSON, trades CSV) and keep the files; never delete his data in acceptance.', 'Export complete; deletion confirmed.'],
  ['F17.01', 'Search / browse exact contracts', [L], ['PL-PICKER', 'PLL-SEARCH'], 'None beyond PL-PICKER and PLL-SEARCH (live listed contracts).', 'Exact venue / expiry shown.'],
  ['F17.02', 'Registry fields', [L], ['PL-REGISTRY'], 'None beyond PL-REGISTRY (ZN, 6J, ES against CME specifications).', 'Equal the exchange specification.'],
  ['F17.03', 'Capability matrix', [L, S], ['PLL-CAPS', 'FL-DOM-FEATURES'], 'With Schwab connected and a stock watched, PLL-CAPS lists the Schwab row; reasons read sensibly.', 'Disabled features give reasons.'],
  ['F17.04', 'No fixed instrument allowlist', [L], ['PLL-ADD'], 'None beyond PLL-ADD (NKDZ6 chart + DOM during RTH).', 'Works without host changes.'],
  ['F17.05', 'Compare / overlay scales', [R, L], ['PL-OVERLAY', 'CH-OVERLAY-FX'], 'The mapped FX case needs a market in another currency in the replay or live (e.g. EUREX FDAX).', 'Mapping stated; values correct.'],
  ['F18.01', 'Calendars, trading dates, RTH / ETH / custom', [R], ['PL-SESSIONS'], 'None beyond PL-SESSIONS (2026-10-12: 17:00 → 16:00 CT, RTH 08:30–15:00, CDT).', 'Equal the checked-in calendar.'],
  ['F18.02', 'Auction, halt / price-limit context', [L], ['PL-MARKET-STATE', 'PLL-MARKET-STATE'], 'On a holiday or halt day the chip shows closed / halted with the reason from the calendar table.', 'State equals the calendar.'],
  ['F18.03', 'Rollover vs continuous series', [L], ['PL-ROLLS'], 'Continuous ES chart (daily, live history): roll marks at 2026-09-10 and 2026-12-10 with back / ratio labels.', 'Roll per the roll calendar.'],
  ['F18.04', 'Corporate actions, symbol changes', [S], [], 'Sessions panel actions [AAPL split 2020-08-31 ratio 4]: adjusted closes before 08-31 = close ÷ 4 (Schwab daily bars).', 'Adjustment stated and applied.'],
  ['F18.05', 'Option exercise style, expiry, multiplier', [S], [], 'Instrument info of an SPX option (Schwab): European, cash-settled, multiplier 100 (SPXW PM, SPX AM).', 'Equal the contract specification.'],
  ['F19.01', 'Tabs, docking, pop-outs, saved arrangement', [R], ['WS-POPOUT', 'PL-WORKSPACE', 'PL-POPOUT-SIZE', 'PL-RESTART'], 'None beyond PL-RESTART (run.mjs --suite platform --with-restart, the PM on the desk: stop / start between Save and Open workspace).', 'Stable panel ids; pop-outs redraw at their size.'],
  ['F19.02', 'Profile columns and lower panes', [R], ['CH-PROFILE', 'CH-CVD', 'PL-PANES'], 'None beyond PL-PANES (sizes restored in PL-WORKSPACE).', 'Saved sizes restored.'],
  ['F19.03', 'Versioned configuration objects', [N], ['PL-CONFIG-OBJECTS', 'DRAW-DEFAULTSTYLE'], 'None beyond PL-CONFIG-OBJECTS and DRAW-DEFAULTSTYLE.', 'Each object versioned and independent.'],
  ['F19.04', 'Option preset shortcuts', [S], ['PL-PRESETS'], 'With Schwab connected each preset draws its chain part on the NQ chart (P1 bands … P7 GEX history).', 'Toggle restores settings.'],
  ['F19.05', 'Themes', [N], ['PL-THEME'], 'High Contrast on Kevin\'s monitors: chart, DOM and a pop-out legible (first look: screens/looks-F19.05-high-contrast.png).', 'Applied in every window.'],
  ['F19.06', 'Screenshot / export', [R], ['PL-EXPORT', 'CH-COPYIMAGE'], 'Optional: paste into Paint once on Windows (CH-COPYIMAGE decodes the copied PNG and its caption strip).', 'CSV rows equal the recording.'],
  ['F19.07', 'Runtime tools', [N], ['PL-TOOL'], 'None beyond PL-TOOL (probe tool installed, run and removed through the desk).', 'Runs without rebuild; removal clean.'],
  ['F19.08', 'Keyboard, focus, DPI, hidden panels, endurance', [L], ['BUD-FRAME', 'BUD-INPUT', 'BUD-DATALAT', 'BUD-BHEAP', 'BUD-HUB', 'END-RUN', 'PL-KEYS'], 'Move a pop-out to the second monitor and back: it redraws (Ctrl+F6 is PL-KEYS).', 'Budgets met; focus never changes data.'],
  ['F20.01', 'Alpaca stream, feed setting, reconnect, stall watch, plan limits', [A], [], 'Keys stored: watch SPY on iex; the panel header badge reads LIVE · ALPACA · SIDE INFERRED; one network drop → resubscribed, reconnects = 1.', 'Connected; facts show feed, plan, limits; refusals as SE.'],
  ['F20.02', 'Inferred aggressor side (quote rule), labelled everywhere', [A], [], 'Time & Sales on SPY: BUY / SELL / — with "side inferred"; instrument info (capability row Aggressor side) shows the counts by basis.', 'Side = quote rule; labelled inferred; never exchange-stated.'],
  ['F20.03', 'Stock footprint, delta, VWAP, tape and sweep through the trade path', [A], [], 'SPY 1-min footprint, CVD and VWAP in RTH; iceberg / absorption off with the stated reason.', 'Cells and totals = the recorded Alpaca prints.'],
  ['F20.04', 'Session back-fill on subscribe and reconnect, no future data', [A], [], 'Add SPY at 10:00 CT: the tape holds prints from the session start; after a reconnect the gap is filled once.', 'No print twice; nothing after now; HTE 1 only on failure.'],
  ['F20.05', 'Snapshot route serves Alpaca markets with side provenance', [A], [], 'GET /api/desk/snapshot?market=alpaca%7CUS%3ASPY: sideBasis inferred-quote-rule in price, session, bars, footprint.', 'Fields per docs/SNAPSHOT_API.md.'],
  ['F20.06', 'Schwab books combined (NYSE + Nasdaq), market makers kept and shown', [S], [], 'Schwab connected, RTH: the SPY DOM sums both books; a level\'s market makers on hover; info reads "Schwab books, NYSE + Nasdaq, 1 s".', 'Sums equal the per-venue snapshots; makers recorded; label honest.'],
  ['F20.07', 'Two-line stock market: Alpaca trades + Schwab book → absorption', [A, S], [], 'Not scheduled (Kevin, October 31): a SPY market on both lines shows Alpaca tape, Schwab DOM and absorption with both provenances.', 'Absorption inputs labelled; one line missing degrades to one-line behaviour.'],
  ['E01', 'Deep Delta (TD)', [R], ['CH-CVD', 'FL-DEEPDELTA', 'FL-DEEPDELTA-CHART'], 'None (DOM strip and chart study, four ranges, 1-min bars, are automated).', 'Filtered deltas equal raw.'],
  ['E02', 'Footprint (TD)', [R], ['CH-FOOTPRINT', 'CH-TIMEBARS'], 'See F09.01–F09.03.', 'Cells and statistics equal raw.'],
  ['E03', 'Volume profile (TD)', [R], ['CH-PROFILE'], 'See F09.04.', 'Profile equals raw.'],
  ['E04', 'Swing profiles (TD)', [R], [], 'Session profiles "Swing legs": one leg\'s total / POC vs recording (chart study values: hover only).', 'Equal the definition.'],
  ['E05', 'Profile values without histogram', [R], [], 'Add TD Profile Values: POC / VAH / VAL labels = session.profile of flow.mjs --print-expected.', 'Same numbers as the profile.'],
  ['E06', 'Bar statistics (TD)', [R], ['CH-TIMEBARS'], 'See F09.07.', 'Grid equals raw.'],
  ['E08', 'TD Pace & Pressure', [R], [], 'See F08.06.', 'Per definition.'],
  ['E09', 'TD Effort', [R], [], 'See F08.07 (NQ, 40 Range).', 'Per definition.'],
  ['E10', 'TD Wall', [R], [], 'See F13.05.', 'Per definition (MBP-inferred stated).'],
  ['E11', 'TD Opening Range Projections', [R], [], 'See F08.07.', 'Per definition.'],
  ['E12', 'Pattern Builder', [R], ['PL-PATTERN-RULE', 'PL-PATTERN-STATS', 'PL-PATTERN-INPUTS'], 'See F15.03 / F15.04.', 'Per F15.03.'],
  ['E13', 'Auto-backtester', [R], ['PL-PATTERN-COSTS'], 'See F15.05.', 'Per F15.05.'],
  ['E14', 'Iceberg detector (TD)', [R], ['FL-SIG-ICEBERG', 'FL-SIG-EVIDENCE'], 'See F13.01.', 'Per F13.01.'],
  ['E15', 'TD Reload', [R], [], 'See F13.03.', 'Per definition.'],
  ['E16', 'TD Liquidity Scan', [R], [], 'See F13.04.', 'Per definition.'],
  ['E17', 'Absorption (TD)', [R], ['FL-SIG-ABSORPTION', 'FL-DOM-SIGCOL'], 'None (the DOM Sig column marks at the re-derived absorption / sweep prices are automated).', 'Per docs/TAPE.md rule.'],
  ['E18', 'Stop Run / Stop Spotter (TD)', [R], ['FL-SIG-SWEEPS'], 'MBO panel Stop Spotter at 11:58: each entry is a stop-run sweep of FL-SIG-SWEEPS (pools per definition).', 'Per definition (proxy stated).'],
  ['E19', 'Cumulative iceberg / stop', [R], ['FL-SIG-SEEK', 'FL-SIG-CUMTEXT', 'FL-DOM-ICESTOP'], 'See F13.02.', 'Per F13.02.'],
  ['E20', 'Liquidity Tracker / Regime', [R], [], 'Regime strip and Liquidity Tracker at 11:58 vs DEFINITIONS (no independent TD Regime in the harness yet).', 'Per definition.'],
  ['E21', 'Option profile', [S, L], [], 'See F14.01.', 'Per F14.01.'],
  ['E22', 'Option levels', [S, L], [], 'See F14.02.', 'Per F14.02.'],
  ['E24', 'Option envelopes', [S, L], [], 'See F14.02.', 'Per F14.02.'],
  ['E26', 'Expected move', [S, L], ['PL-EMCAL'], 'See F14.05; TradeDesk.cmd em-calibration (insufficient sessions until enough own captures).', 'Per F14.05; calibration per DEFINITIONS P3.'],
  ['E27', 'GEX profile', [S, L], [], 'See F14.03.', 'Per F14.03.'],
  ['E28', 'TD GEX Heatmap', [S, L], [], 'See F14.03.', 'Per definition.'],
  ['E29', 'TD Hedging Profile', [S, L], [], 'See F14.04.', 'Per definition.'],
  ['E32', 'Option volume pane', [S, L], [], 'See F14.07.', 'Per F14.07.'],
  ['E33', 'Option summary (classic)', [S, L], [], 'See F14.07.', 'Per F14.07.'],
  ['F01 instrument-aware precision', 'Exact ticks / fractions', [L], ['RP-TAPE', 'PL-PRECISION', 'PL-REGISTRY'], 'ZN and 6J must be among the replay\'s instruments for PL-PRECISION; else open their live DOM and compare.', 'Prices exact on the tick grid.'],
  ['F02 accessible chart identity', 'Accessible names', [N], ['A11Y-NAMES', 'PL-A11Y'], 'Narrator on: Tab into a chart, Shift+← / → read bars aloud; panel names read with instrument and state.', 'Names present and current.'],
  ['F03 chart-library patch evaluation', 'Engineering backlog', [N], ['CH-LIBPIN'], 'Not an end-user check: 5.2.0 → 5.2.1 stays UNRESOLVED (decided outside acceptance).', 'Recorded decision; no automatic version change.'],
  ['F04 chart workflow', 'Chart workflow (F06–F19)', [R], ['CH-TIMEBARS'], 'Covered by F06–F19 rows.', 'All F06–F19 rows pass.'],
  ['F05 flow/options exploration', 'Flow / options (F09–F15, E rows)', [R, S], ['CH-FOOTPRINT', 'FP-GROUP', 'FP-IMBALANCE', 'CH-PROFILE', 'PROF-KINDS', 'PROF-LEVELS', 'TPO-IB', 'STATS-COT', 'RESET-SEGMENTS'], 'Covered by F09–F15 and E rows (their manual steps).', 'Those rows pass.'],
  ['Watchlist and confluence', 'Watchlist, roll warning, confluence', [L], ['PLL-WATCHLIST'], 'Look at screens/looks-confluence.png (`--suite looks`): the Confluence Identifier\'s levels are the inputs it names.', 'Values current; warning shown.'],
  ['Scanner', 'Scanner', [L], ['PL-SCANNER', 'PLL-SCANNER'], 'None beyond PL-SCANNER and PLL-SCANNER.', 'Sorted values equal stats.'],
  ['Correlation viewer', 'Correlation viewer', [R], ['PL-CORRELATION', 'CORR-CAPTIONS'], 'None beyond PL-CORRELATION and CORR-CAPTIONS.', 'Coefficient equals independent calculation.'],
  ['Runtime tool installation', 'Runtime tools', [N], ['PL-TOOL'], 'See F19.07.', 'Per F19.07.'],
  ['Read-only diagnostics', 'Diagnostics', [L], ['PL-DIAGNOSTICS'], 'None beyond PL-DIAGNOSTICS.', 'Report matches state.'],
  ['Manual prep and session review', 'Prep / review', [R], ['PL-PREP', 'PL-REVIEW'], 'None beyond PL-PREP and PL-REVIEW (journal trades in the Review: Kevin\'s own journal, read only).', 'Levels from completed sessions only; no fabricated facts.'],
  ['Preserved history and provenance', 'Preserved data, provenance', [R], ['PL-COVERAGE', 'PL-PROVENANCE'], 'TradeDesk.cmd provenance view lists each day\'s versions; a damaged segment is named with records read / dropped.', 'Manifest hashes = files; drops counted and shown; versions never overwritten.'],
  ['Full trading-day coverage', 'Overnight and extended hours', [L], ['PL-DAY-COVERAGE'], 'None beyond PL-DAY-COVERAGE for the target\'s session.', 'No gap in coverage.'],
  ['Durable history and shared events', 'Durable history', [R, L], ['BUD-REOPEN-EXACT', 'END-LOSS'], 'Kill-free restart: replay reopens exactly.', 'Zero dropped durable trades.'],
  ['One provider owner and controlled transition', 'Provider ownership', [L], ['END-LOSS'], 'R|Trader Pro stays connected through a desk stop / start.', 'Zero heartbeat-lost exits.'],
  ['Backup and recovery', 'Backup and recovery', [N], ['PL-BACKUP'], 'Kevin\'s folder: TradeDesk.cmd backup <folder> prints "verified … n of n hashes equal".', 'Restored hashes equal the backup; what a restore replaces is kept.'],
];

// ---- study inventory (batch B2, scripts/acceptance/study-matrix.mjs): the suite's checks on register rows above, then the inventory rows ----
for (const [id, checks, manual, pass] of STUDY_ROW_CHECKS) { const r = ROWS.find(x => x[0] === id); if (!r) throw Error('study-matrix: no row ' + id); for (const c of checks) if (!r[3].includes(c)) r[3].push(c); r[4] = manual; r[5] = pass; }
const STUDY_IDS = new Set(STUDY_ROWS.map(r => r[0]));
ROWS.push(...STUDY_ROWS);

export function rowsTable() {
  return ROWS.map(([id, title, data, checks, manual, pass]) => ({ id, title, data, checks, manual, pass }));
}

/** docs/ACCEPTANCE.md text. */
export function acceptanceDoc() {
  const out = [];
  out.push('# Final acceptance matrix');
  out.push('');
  out.push('Generated from `scripts/acceptance/matrix.mjs` (`node scripts/acceptance/matrix.mjs --write`); edit that file, not this one. Every Complete row of [PROJECT](../PROJECT.md#full-feature-checklist) outside the [licensed-data appendix](../PROJECT.md#appendix--requires-licensed-data-outside-complete) — F06.01–F19.08, the E records and the additional retained capabilities — with its automated check(s) and/or one manual step, the data it needs and how it passes. Budgets: [DEFINITIONS](DEFINITIONS.md#budgets). Commands: [RUNBOOK](../RUNBOOK.md#final-acceptance).');
  out.push('');
  out.push('**Results produced in the container or from the synthetic fixture are harness checks, never acceptance.** Acceptance is a run on Kevin\'s desk against the 2026-10-12 recording, a live RTH session and Schwab, each report labelled `desk`.');
  out.push('');
  out.push('Data: *rec 2026-10-12* = replay of the 12-instrument recording (default target 11:58:00 CT); *live RTH* = live Rithmic 08:30–15:00 CT with recording on; *Schwab* = TradeDesk\'s own Schwab connection (stocks / ETFs, chains); *Alpaca* = TradeDesk\'s own Alpaca connection (US stocks / ETFs: trades, quotes, minute bars; keys stored by Kevin with `TradeDesk.cmd alpaca-keys`; the `iex` feed unless Algo Trader Plus is held); *user CSV / files* = Kevin\'s own files; *none* = no market data.');
  out.push('');
  out.push('## Automated checks');
  out.push('');
  out.push('Checks marked `--suite charts` run with `node scripts/acceptance/run.mjs --suite charts` (after the base checks, through the desk\'s real UI; `--two-at "<Chicago time>"` chooses the two-session target, default the run\'s); `node scripts/acceptance/run.mjs --print-expected charts` prints the expected values its remaining manual steps need.');
  out.push('');
  out.push('Manual steps that are a look name a screenshot of `node scripts/acceptance/run.mjs --suite looks` (on the same replay; `--day 2026-10-23` for the two-session ones): it sets up each look\'s view, saves `screens/looks-*.png` and writes `looks.md` (per screenshot: rows, what to look for, numbers re-derived by the harness). Looks are reported as LOOK, never PASS: the step passes when the PM accepts the screenshot. The TD Reload / TD Wall looks are framed where the harness\'s own reading finds a band / wall (the primary at the target, else a whole-day scan of each instrument and a seek there, `--looks-scan target` to stay at the target), with that reading\'s list in `looks.md`.');
  out.push('');
  out.push('| Check | Script | What is compared (expected side from `scripts/acceptance/lib/recording.mjs` + `expect.mjs`, never desk code) |');
  out.push('|---|---|---|');
  for (const [id, c] of Object.entries(CHECKS)) out.push('| `' + id + '` | ' + c.script + '.mjs' + (c.suite ? ' --suite ' + c.suite : '') + ' | ' + c.what + ' |');
  for (const [id, c] of Object.entries(CHECKS)) out.push('| `' + id + '` | ' + (['run', 'budgets', 'endurance'].includes(c.script) ? c.script + '.mjs' : 'run.mjs --suite ' + c.script) + ' | ' + c.what + ' |');
  out.push('');
  out.push('## Matrix');
  out.push('');
  out.push('| Row | Target | Data | Automated | Manual step | Pass |');
  out.push('|---|---|---|---|---|---|');
  const line = r => '| ' + r.id + ' | ' + r.title + ' | ' + r.data.join(', ') + ' | ' + (r.checks.length ? r.checks.map(c => '`' + c + '`').join(' ') : '—') + ' | ' + r.manual + ' | ' + r.pass + ' |';
  for (const r of rowsTable().filter(r => !STUDY_IDS.has(r.id))) out.push(line(r));
  out.push('');
  out.push('## Study inventory');
  out.push('');
  out.push('PROJECT\'s complete study inventory (conventional, auction / context, flow / inspection, exact DOM catalog names, additional named implementations; the register studies E01–E33 are the E rows above). Checks `ST-*` run with `node scripts/acceptance/run.mjs --suite studies`: each study is added through the chart\'s Studies dialog and its values over the newest bars (keyboard bar cursor, hover details) are compared with independent re-derivations; pass rules and tolerances: [DEFINITIONS](DEFINITIONS.md#b2-study-acceptance). *rec, 2 sessions* = the suite\'s own replay of the primary from the newest earlier recorded day.');
  out.push('');
  out.push('| Row | Target | Data | Automated | Manual step | Pass |');
  out.push('|---|---|---|---|---|---|');
  for (const r of rowsTable().filter(r => STUDY_IDS.has(r.id))) out.push(line(r));
  out.push('');
  out.push('A row passes when every automated check listed PASSes on a `desk` run and its manual step passes on the desk; SKIP (data or panel not present) is not a pass. A budget miss is a defect for the acceptance wave, not a reason to change the budget (DEFINITIONS).');
  out.push('');
  return out.join('\n');
}

if (process.argv[1]?.endsWith('matrix.mjs') && process.argv.includes('--write')) {
  const { writeFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { join, dirname } = await import('node:path');
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  await writeFile(join(repo, 'docs', 'ACCEPTANCE.md'), acceptanceDoc());
  console.log('docs/ACCEPTANCE.md written (' + ROWS.length + ' rows)');
}
