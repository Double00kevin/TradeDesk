# Old acceptance pass rules (moved out of docs/DEFINITIONS.md on 2026-11-10)

**History, not instructions.** These were the pass rules of the old acceptance robot, which was retired in the 2026-11-09 process reset. Nothing here is a gate or a rule for current work. The study and feature definitions themselves stay in [docs/DEFINITIONS.md](../../docs/DEFINITIONS.md).

<a id="acceptance-platform2"></a>
## Acceptance pass rules — platform batch B4 (October 23, `acceptance/platform2`)

TradeDesk's own pass rules for the platform rows the harness now measures (`run.mjs --suite platform`); Kevin may change them.
Expected values are re-derived by the harness from the recording files, the capture files and these rules, never by desk code.

<a id="replay-pacing"></a>
### P1. Replay pacing at 10× (F15.01, `PL-REPLAY-PACING`)

Speed 10× chosen in the Replay panel, Play for 60 s of wall time, then Pause. Every 250 ms the harness reads, in one step in the
page, the replay clock (status), the primary store's clock (`replayAt`, what panels draw from), the store's tape length and
version, and the primary chart's last completed draw. Passes when: (1) replay seconds ÷ wall seconds over the play is 9.0–11.0;
(2) every 5-s wall window (sliding: one starting at each sample while playing) advances 25–75 replay seconds (5–15×: no stall, no jump); (3) no
wall interval longer than 1.0 s has the store's clock unchanged while playing; (4) in every 5-s window in which the store's tape
grew, the chart completed a draw of a store version at least the one the window started with plus one; (5) after Pause the
store's tape equals the recording at the paused clock (tape digest).

<a id="popout-size"></a>
### P2. Pop-out window size across refreshes (F19.01, `PL-POPOUT-SIZE`)

A panel popped out with Window → Pop out active panel; its window resized as the user does (window bounds through the browser,
not page code) to a content size W × H. After each of 3 page refreshes (F5 of the main window; the pop-out reopens from the
saved layout) the reopened window's content size is within ±2 px of W × H (docs/WORKSPACE.md §3 tolerance) and does not drift:
refresh n is within ±2 px of W × H, not of refresh n − 1. The saved layout's pop-out position holds W × H (±2 px).

<a id="desk-restart"></a>
### P3. Desk restart between Save and Open workspace (F19.01, `PL-RESTART`, opt-in `--with-restart`)

Opt-in only: the harness asks the desk to stop with `TradeDesk.cmd stop` (on Windows; `--stop-command` overrides) and never
starts it with anything that could prompt for a login — it waits (≤ `--restart-wait` s, default 600) until the desk answers
again: the PM starts it (`TradeDesk.cmd`, detached), or `--start-command` when given. Then: the replay saved by the desk is
reopened from the Replay panel (its Reopen), Window → Open workspace… the name saved before the stop. Passes when the panel ids
and kinds equal the saved ones, every panel shows the same instrument (replay ids rebound to the reopened group), the pop-out
reopened with its content size ±2 px of before, the chart draws, and the reopened replay's clock equals the clock saved.

<a id="asof-captures"></a>
### P4. As-of from stored captures (F14.13, `PL-ASOF`)

Store: `<desk runtime>/options-chains/<SYMBOL>/<New York date>/<capturedAt ms>.json.gz` (docs/OPTIONS.md §9, packed format v1:
`fields` + `rows`), ratios in `ratios.jsonl` of the same folder. The harness picks QQQ (paired with NQ; else SPY with ES), the
latest capture day before today whose UTC day has a recording of that future with at least one earlier capture, and capture
c_k on it (the latest with an earlier one, c_{k−1}); it opens a replay of the future from c_k − 30 min to c_k + 30 min at
c_k + 30 s. Cap = min(replay clock, the future's last recorded trade time at or before it). Passes when: (1) the gamma panel's
As-of list = every stored capture time ≤ cap of the cap's New York date and of the previous stored date; (2) the AS-OF line
names the latest capture ≤ cap (New York time to the second, spot exactly) and, when a ratio for the future's root was recorded
with it, `×ratio` (4 decimals) to the future — the pair shown at one as-of; (3) choosing c_{k−1} from the list shows c_{k−1}'s
time and spot, never a later capture; (4) `gex-chain` at c_{k−1} + 1 ms returns c_{k−1} with rows equal to the file, and at
(first stored capture − 1 ms) returns none. With no such day the check is SKIP (stated), never PASS.

<a id="prep-review-acceptance"></a>
### P5. Prep and Review panels from the loaded tape (Manual prep and session review, `PL-PREP`, `PL-REVIEW`)

A replay of the primary (CME equity-index future) from 00:00 UTC of the day to 10 min after the next 17:00 CT open
(`--prep-day`, default the run's day). At 30 min before the session's 16:00 CT close the Prep panel says the levels are
unavailable (no completed session; nothing guessed). Two key levels are typed (the session high so far, and that price + 200
ticks) and Save prep makes version 1 for the session's trade date. At 5 min after the 17:00 CT open the Prep panel's prior-session
row = the harness's own ETH levels of the completed session from the recording (open = first trade, high, low, close = last
trade, volume, trades, POC / VAH / VAL by docs/CORRELATION_AND_PREP.md#prep's 70 % pairs rule with the lower-price POC tie; cancelled trades
left out) with coverage "partial (data starts n min after the session open)" when the first trade is more than 60 s after the
17:00 CT open. The Review panel for that session shows its O / H / L / C / volume, the saved prep labelled "written after the
open", and for each key level "first at hh:mm:ss UTC" of the first trade at that tick in the session (or "not touched") = the
recording. Prep and review live in the harness's own browser profile (deleted at the end); Kevin's journal is only read.

<a id="acceptance-flow2"></a>
## Acceptance pass rules — flow 2 (October 23, `acceptance/flow2`)

TradeDesk's own pass rules (Claude, delegated October 21; Kevin may change them) for the `run.mjs --suite flow` checks of [ACCEPTANCE](ACCEPTANCE.md) where the rules above leave a detail open. The harness re-derives every expected value from the recording (`tests/helpers/independent/flow-expect.mjs`), never from desk code; its examples are `tests/acceptance-flow2.test.mjs`. Times are placement times (the tape's bar coordinate) unless stated.

- **P1 Aggressive orders and Big Trades.** Orders by [R1](../../docs/DEFINITIONS.md#td-order-grouping); the browser keeps aggressor ids only for its newest 50,000 live prints (history rows neither carry nor count), older prints group by source time + side. An order's price is its volume-weighted tick rounded to the nearest tick (halves up). A Big Trades cell is "count · largest": orders of every side, largest = the first order of the largest size. Example: R1's orders A 5 @400 + 3 @401 → 400.375 → 400; C 6 @399 + 2 @398 → 399; minimum 8 → 400: "1 · 8", 399: "1 · 8", the no-side print 9 @398: "1 · 9".
- **P2 Signals column (E17 on the DOM).** A signal is marked when its time (the first print of its flow / order) is in (now − lookback, now]: A at the absorption level, S (stop-run sweep) and W (other sweep) at the sweep's **last** price, I at the iceberg's level; text = the letters in the order A S W I, each followed by its count when > 1 ("A2 W").
- **P3 Strips.** Delta Bar and CVD buckets are multiples of their period (epoch-aligned) from the session start; a bucket ending at or before the start is null. The CVD size band [min, max] is inclusive (0 = no bound) and filters no-side prints (unit print) or no-side groups (unit order) the same way; they count in "(?n)". Book Speed and Spread are judged at the desk's own 250 ms column times with values re-derived from the lines (book updates per column × 4; rebuilt best ask − best bid). The DOM E19 strip books increments from the session start's bucket to the data clock, signals as the hub published them (their size histories).
- **P4 Zig Zag start (Volume Swing, E04).** Before the first swing the highest high and lowest low since the first bar are tracked; once they lie on different bars and are ≥ the reversal apart, the extreme that came first is the first swing (the [percent rule](../../docs/STUDIES.md)'s "whichever extreme came first", for every mode). The E04 example then also has a swing low at b0 confirmed at b1, ahead of its stated swings (high b1 at b2, low b3 at b4; leg b2–b3 = 800).
- **P5 DOM VWAP periods.** Rolling seconds / minutes: prints with time in (t − W, t], t = the newest print. Rolling orders: the last N runs of consecutive prints with the same placement time and side (as bars count orders); fewer → none. RTH: the segment holding the data clock (ESZ6: before 08:30, 08:30–15:00, after 15:00 CT). Week / month: prints whose trading date (the day after the session's 17:00 CT open) is in the data clock's Monday–Sunday week / calendar month. Envelopes VWAP ± k·σ or VWAP × (1 ± k/100), in ticks; tolerance 1e-6 tick. Coverage notes are reported, not judged (a replay holds only its day).
- **P6 Pixel probes (F12 "look once").** A pixel is *drawn* when its colour differs from both the theme's `chartBg` and `grid` by more than 30 (sum of |ΔR|, |ΔG|, |ΔB|). Heatmap (1 tick per row, size filter 50 hide): probe levels whose displayed size is the same at every 250 ms sample of the last 45 s (so whichever column or bucket covers the pixel shows that size), one side only, ≥ 2 ticks from every print of the last 60 s and ≥ 1 tick from signal marks, below the readout / legend (y ≥ 150 px); at three times in the last 30 s: size ≥ 50 → drawn, 0 < size < 50 → not drawn. Liquidity flow pane: at the bar's x the pane's column holds a pixel within 40 of `candleUp` (net > 0) or `candleDown` (net < 0) drawn at 70 % over `chartBg`, and neither for a gap; inspection data: net = added − removed, removed by executions ≤ removed. Regime strip: its band starts exactly at the plot's bottom edge, every classified minute cell is drawn at its x, its label is in the readout; the spread and book-speed panes each hold a drawn pixel. Pop-outs: each popped-out heatmap's window draws (rendered at its store version), its store is at the target and its newest heat column on the last grid time ≤ the target, with drawn heat pixels.
- **P7 Signal evidence (F13.01, F13.06, E14).** The opened row shows "Model ‹id› v3" with id td-iceberg / td-sweep / td-stop-run / td-absorption (detector rules v3, [HEATMAP](../../docs/HEATMAP.md#evidence)) and "Known at hh:mm:ss"; iceberg: "order id ‹id› (from the feed)" and, for a native over-fill, "filled ‹fills naming the order as passive› · largest displayed ‹peak in the D lines›"; sweep: "‹levels› levels, ‹prints› prints, ‹size› contracts" (+ the session-extreme lines for a stop run); absorption: "‹size› contracts in ‹prints› prints", "threshold ‹t›", and the invalidation "broken: price later traded through the level" exactly when the re-derived flow was broken.
- **P8 DOM interaction.** Header-edge drag (F11.03): the saved width = round(width before + drag ÷ the panel's width scale) within ±1 px, clamped 24–240; the same width saved and drawn after a reload. Reset while playing (F11.04): the reset time is the data clock at the press — at or after the store's replay position read just before the item is chosen, so prints the ladder already shows never count; the reset profile = volume per price of the prints placed at or after the saved reset time, the session profile = session volume, both at the paused clock.
- **P9 Cumulative line (F13.02).** The MBO panel's text reads "iceberg ±n" (— without MBO) and "stop runs ±n" with the ledger of the signals known by the clock (held at the target with their size histories), after the seek back and back at the target.

<a id="b2-study-acceptance"></a>
## Study inventory acceptance — pass rules (batch B2 `acceptance/studies`, October 23)

**TradeDesk's own pass rules (Claude, October 23, 2026; Kevin may change them).** They decide `node archive/process-2026-11/acceptance-robot/scripts/run.mjs --suite studies` (`archive/process-2026-11/acceptance-robot/scripts/checks/studies.mjs`, matrix rows in [ACCEPTANCE](ACCEPTANCE.md#study-inventory)). Expected values come from the recording files and the definitions here and in [STUDIES](../../docs/STUDIES.md) (`tests/helpers/independent/expect-studies.mjs`), never from desk code.

- **P1 What is compared.** Each study is added through the chart's Studies dialog (its own fields, an instance name, Hidden — computed, values in the hover details) on a one-minute, tape-only chart of the replay's primary at the target. The newest W bars (default 40, `--studies-bars`) are read with the keyboard bar cursor from the bar inspection record (what hover details and the Inspector show); every output of every instance on every walked bar is compared, so a signal on a wrong bar, a value where the definition gives none (null) or a missing output fails. The chart's bar count must equal the independent bars first. Built-in chart studies (Dynamic POC, session volume profiles) show ticks; library studies show levels and distances × tick size.
- **P2 Tolerance.** |shown − expected| ≤ 1e-7 × max(1, |expected|) in the shown unit; null only equals null. Chained EMAs (DEMA, TEMA, T3): STUDIES' convergence rule — compared from bar 150 of the series at 1e-6 (the seeding of the chained averages is not specified). Liquidity Scan: 1e-6, and only at bars whose last sample follows the last restart (C7) by ≥ 200 samples (50 s), so the EMA seed is spent.
- **P3 Start-ups the definitions leave open.** Parabolic SAR is compared from its second reversal and Zig Zag from its second confirmed pivot (initial trend / first pivot not specified).
- **P4 Earlier session.** Pivot Points, ADR, PML on the prior close, the session Gap Detector, Auction Gap Tracker, Important Levels and the prior Profile Values need the previous session: the suite opens its own replay of the primary from the newest earlier recorded UTC day (≤ 7 days back) whose recording starts before the target's session, to the target, and closes it again; without one that part is SKIP. Week / month periods use the loaded data's first week / month only when it starts on that period's first trading date (STUDIES#variants).
- **P5 Readings of details the definitions leave open** (stated here so a result can be reproduced):
  - *Auction Gap Tracker*: values on the bars of the basis window only (RTH: the trading date's regular hours); gap, previous close and open whenever a previous close exists; fill % and filled only for a tracked gap (|gap| ≥ minimum), 100 % once filled; history % null without an earlier tracked gap.
  - *Confluence Identifier*: IB high and IB low are two source types; the strongest cluster is the highest score, then the nearest to the bar's close; the VWAP member is not rounded.
  - *Divergence Detector (TradeDesk)*: consecutive confirmed Zig Zag swings of the same kind, the indicator's value at each swing bar. *Gap Detector (TradeDesk)*: remaining % of the newest open gap of either side. *FVG (TradeDesk)*: mitigated = open zones already mitigated.
  - *Imbalance Rejector*: a zone touched by a bar's range is judged on that bar and the next 3 closes (far side: rejection; near side first: failure, the zone ends); after the window it waits for a new touch.
  - *Stop Spotter*: pools on the sweep's side at or beyond its first price, within `near` ticks of it, traded through by ≥ `beyond` ticks — session high / low and the previous session's from the prints before the sweep, the RTH IB high / low once the IB has ended, the last 2 / 2 Swing Point known from the bar after its confirming bar; p95 = nearest rank of the session's earlier sweep sizes (≥ minimum sweeps); per bar the p95 of the newest sweep with a pool in that bar and Σ side × size of the qualified ones.
  - *TD Pace & Pressure, Volume / Delta Sprint*: evaluated at each whole second strictly before the data clock (the newest print), from the first print's next second; per bar the last evaluated second in [bar start, next bar start); baselines from the samples in (t − B, t − W] (Pace) and (t − B, t) (Sprint) since the last restart, at least 600 of them; the median of an even count is the mean of the two middle values. **Restarts (C7; added October 23)** from the page's own 2 s heat columns (hook `heatTimes` 'coarse'), each column's book lines rebuilt from the recording: two columns more than 5 s apart (gap from the earlier to the later column), a column holding a book image (QI with levels or rp 0, or DE — the hub marks the next column), 5 s of columns without a book line, and each session start. A second *s* has a sample only when no gap that began before it ends after s − W; samples from before a gap never enter a later baseline. Without heat columns: session starts only.
  - *Speed of Tape, aggressive orders*: orders by [R1](../../docs/DEFINITIONS.md#td-order-grouping) — the recorded aggressor order id where the browser keeps it (its newest 50,000 live prints), else the same source time and a known side; an order counts in the bar of its first print. (Corrected October 23: the first reading assumed the recording's tape rows carry no aggressor ids; the desk's Rithmic recording does.)
  - *Book studies (Liquidity Scan, Liquidity Tracker, TD Wall threshold, TD Reload threshold)*: samples at the page's own 250 ms heat columns (the read-only hook's `heatTimes`), each the book rebuilt from the recording after every line received at or before its time (MBP inside its range, MBO totals beyond). C7 restarts: > 5 s between columns, a book image (QI, GAP, an MBO image once the order book was ready), a new session, 5 s without a book update. Tracker: d = depth (±10 ticks of mid) ÷ median depth over [t − 30 min, t), at least 10 minutes after the restart. Wall: max(floor, k × median of the side's best non-empty levels) at the newest whole second up to the newest column before the tape clock. Reload: max(20, 3 × median of the monitored sizes, ±20 ticks of the mid rounded half up, one sample per whole second over (t − 5 min, t]), null for 60 s after a restart.
  - *E04*: the Swing legs layout's hover values at the newest bar are the developing leg's (the bars after the last confirmed Zig Zag swing's bar). *E09*: NQ 40-tick range bars; with fewer than 20 of them before the target, 8-tick range bars as well. TD Effort's average: EMA 20 seeded with the first value, from the 20th bar.
- **P6 Self-test.** `--perturb-studies <ids|all>` (never on the desk) shifts every expected number; each check holding a non-null expected value must then FAIL.

<a id="charts2-acceptance"></a>
## Chart acceptance pass rules (October 23, `acceptance/charts2`)

TradeDesk's own pass rules for the chart checks of `run.mjs --suite charts` that needed one (Claude; Kevin may change any). The expected side is always re-derived from the recording files and these documents (`archive/process-2026-11/acceptance-robot/scripts/lib/expect-charts2.mjs`), never from desk code.

<a id="td-pace-acceptance"></a>
### P1. TD Pace & Pressure events on a replay (F08.06, `STUDY-PACE-EVENTS`)

- **Reading of [F08.06](../../docs/DEFINITIONS.md#td-pace) used.** Evaluated seconds: every whole second *t* from a restart + W up to the data clock (the newest print's time). r(t) = volume with time in (t − W, t] ÷ W. The baseline sample of second *s* is the window volume at *s*; b(t) = the median (mean of the two middle values for an even count) of the samples of the seconds in (t − B, t − W] since the restart, ÷ W, defined once there are at least 10 × 60 of them; I = r ÷ b; P over the same window. Steps 4–6 as written (acceleration: I ≥ 2, r ≥ 1.5 × r(t − W), |P| ≥ 0.3, armed; re-armed after I < 2 for W consecutive evaluated seconds; slowdown: the first second within F with I ≤ 0.75; exhaustion: no print beyond the acceleration window's extreme in direction d by ≥ 1 tick between the two).
- **Restarts (C7).** The session open and the end of every stretch of more than 5 s in which the recording holds no line at all for the instrument (any type), searched over the 75 minutes before the target.
- **Pass.** Over the compare window — from a restart + B + W + 60 s (the baseline full, so the exact restart second cannot change it) to the clock — the chart's marks equal the expected events as (kind, direction, bar), none missing or extra; and at each of the newest bars in the window I (signed by P), r, P and b at the bar's last evaluated second equal the expected values within 1e-9. Fewer than 5 minutes of compare window: SKIP with the reason.
- **Validation (tests).** Steady 20 contracts/s for 40 min (b = 20); (t − 20, t − 10] holds 250; (t − 10, t] holds 480 (buy 380 at 5010 / 5011 / 5012, sell 70, unknown 30; first print 5009) → buy acceleration at t (r 48, I 2.4, P 0.6889); 20/s to t + 20, then none → I 0.9, 0.8, 0.7 → slowdown and exhaustion at t + 23.

<a id="dd-order-acceptance"></a>
### P2. Deep Delta "Order" unit on a replay (F08.05, `STUDY-DD-ORDER`)

- **Expected rows** from the recorded `D` and `T` / `TC` lines received after the feed began (the seek target), in recorded order: an add counts its size as added; an increase in place counts the **size added** (the size range is judged on it, docs/STUDIES.md#deep-delta); a decrease or delete splits into fill (prints naming the order as passive since its previous decrease, plus prints within 1 s after the decrease, LIVE_PROTOCOL#order-events) and pull (the size range judged on the order's size before the decrease); a price change is a delete at the old price and an add at the new one. Times: source times made non-decreasing in processing order.
- **Pass.** The replay is played 60× from the target until a 5-minute bar that starts after the feed's coverage start has run ≥ 2 minutes, then paused: that (newest) bar's value per range = Σ (bid added − bid pulled) − (ask added − ask pulled) of the rows from its start to the feed's `through`. An MBO rebuild (`DE`) inside the played window: SKIP. When the shown values equal the same sum with an increase judged on the order's new displayed size, the result says so (named cause).
- **Validation (tests).** H7's −1; a bid of 10 with 4 filled before its decrease to 6 (fill 4, pull 0); a decrease of 4 followed 0.5 s later by a print of 4 naming the order (pull moved to fill); an increase 5 → 8 counted as 3 in range [1, 5) and not in [5, ∞).

<a id="chart-look-probes"></a>
### P3. "Look" steps by pixels (`LOOK-*`, `FP-MODES` histograms, `CH-SESSMARK` session break)

- **Where.** The chart canvas (`canvas.chart-canvas`; the crosshair overlay is a separate canvas) at page coordinates computed from what the chart last drew (`rendered`: right index, spacing, top, tick px — the harness's `geom`) and the documented layout (plot | price axis 66 px | profile columns). Device pixels = CSS pixels × the canvas's ratio.
- **Colours.** The theme's CSS variables (`--candleUp`, `--candleDown`, `--unknown`, `--chartBg`, `--studyC`, `--profileSell`, `--profileBuy`, `--imbalanceAsk`, `--imbalanceBid`, `--bubbleBuy`, `--bubbleSell`, `--bubbleUnknown`) or the colours the check chose. A filled shape matches within 3 per channel; a shape drawn with opacity matches the source-over blend over the chart background within 6; anti-aliased strokes (P&F X, line series) are judged nearer the stroke colour than the background; text marks (dominant side) by any pixel within 40 of the side's colour in the number's box.
- **Lines.** A dashed vertical line (session break, HTF separator) is drawn when at least 8 of 40 pixels sampled 5 px apart down its column differ from the background; not drawn at ≤ 3. Prior HTF values: ≥ 30 % non-background along the row across the current period.
- **Sizes.** Volume width: each visible body's width ÷ the widest = clamp(volume ÷ the largest visible volume, 0.2, 1) within 1.5 px. Histograms: each side's bar covers its span from the centre (½ × side ÷ the largest side × the cell width) and ends there (3 px beyond is not its colour). TPO blocks: along a price row, one run of block pixels per shown period that traded the price (cells ≥ 4 px).
- **Pass** = every probe as above; positions too small to judge (bodies under 5 px, bubbles under 6 px or overlapping another, wedges under 0.6 rad) are skipped and counted, and a check with nothing left to judge fails.

<a id="two-session-acceptance"></a>
### P4. Two-session replay (`CH-PREVCLOSE`, `STUDY-SESSIONLEVELS`, `PROF-NAKED`, `PROF-COMPOSITE2`, `CH-SESSMARK`, `CH-PERIODBARS`)

- A second replay of the primary from the previous recorded session's open (the session of the newest print recorded before the target's session, searched up to 6 days back) to the target (`--two-at` to choose another target). None recorded: those checks SKIP with the reason (the session-independent ones then run on the run's replay: CH-SESSMARK RTH boundaries, CH-PERIODBARS one session).
- Session = 17:00 CT open; trading date = the next calendar day; values from the prints of each session (desk POC / value-area rule, 70 %).
