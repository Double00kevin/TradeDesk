# TradeDesk's own study definitions and defaults (step 11)

**Written October 21, 2026 (Claude, Kevin's direction of October 21). These are TradeDesk's own definitions, written from public descriptions. No vendor formula, parameter set or equivalence is claimed; a familiar name is a comparison reference only. Kevin may change any of them.** Definition set version: `TD_DEFS 1`. A batch that implements a definition gives the study its own version constant, as the [study library](STUDIES.md) does; a change to a calculation here bumps it.

Scope: every PROJECT step-11 row (F08.06/E08, F08.07/E09/E10/E11, F13.03/E15, F13.04/E16, E04, E19, E20, F14.04/E29, E28), the 14 BLOCKED register names, the delegated open decisions and the resource budgets for final acceptance. Contents: [conventions](#conventions) · [flow studies (11a)](#flow) · [context and chart studies (11b)](#context) · [options studies (11c)](#options) · [register names](#register) · [open-decision defaults](#defaults) · [resource budgets](#budgets) · [build map](#build-map).

<a id="conventions"></a>
## Conventions (apply to every definition below)

**C1. Desk inputs.** Names below refer to these, as defined in [LIVE_PROTOCOL](LIVE_PROTOCOL.md#bridge-lines-stdout):

| Input | Fields used | Source |
|---|---|---|
| Tape | source time, price (tick), size, aggressor side (buy / sell / unknown), aggressor order id, passive order id, receive time, cancel/correction flags | Rithmic `T`/`TC`/`TX`/`TR` |
| MBP book | price, size, order count, implied, image / update | Rithmic `QI`/`Q`/`BB` |
| MBO | op (add / change / delete), side, price, size (−1 = not supplied), order id, queue priority, source time | Rithmic `D` |
| Heat columns | 250 ms samples: book-update speed `e`, spread `s` | desk heat engine |
| History bars | OHLC, volume, buy/sell volume (0/0 = unknown sides), per-price profile when present | Rithmic / Schwab `BAR` |
| Option chain | expiry, strike, call/put, bid/ask/mark, volume, OI, IV, delta, gamma, multiplier, underlying quote, quote time | Schwab chains (TradeDesk's own login) |
| Level 1 | bid/ask/last/sizes/volume, 1-minute bars; **no per-trade size or side** | Schwab streamer |

**C2. Missing data.** A study that needs a data type the market does not have shows "unavailable: needs ‹type›" in its status and draws nothing; its outputs are null, never 0. Unknown aggressor side is never assigned a side: it stays in totals and rates, is left out of every directional quantity (delta, pressure, buy/sell) and is shown as "(?n)". An MBO size of −1 is "size unknown": that order is left out of size sums and the sum is labelled partial. Stocks/ETFs on Level 1 have no tape sides or depth, so flow studies are unavailable for them unless stated.

**C3. Times.** Windows and durations are measured in **source time** (exchange time). Evaluation happens on the **data clock**: the largest source time applied so far, which advances only when a line is applied (live: on receipt; replay: when the replay clock passes the line's receive time). A study evaluated "every second" runs when the data clock crosses each whole second. Bars use the desk's bar coordinate ([five times](LIVE_PROTOCOL.md#five-different-times-g1-s7)).

**C4. Provisional, confirmed, invalidated.** Each signal has a state. *Provisional*: may change or disappear; drawn hollow or dashed. *Confirmed*: fixed at its confirmation time (the data-clock time of the event that confirmed it); drawn solid; never moved or deleted afterwards. *Invalidated / expired*: a later event; the confirmed marker stays and is drawn faded from that time on, with the reason. A study reading confirmed values (Pattern Builder, alerts) reads them as of their confirmation time, never earlier.

**C5. Replay rule (no future data).** At replay clock C a study's state equals what a live run would have shown at C: only lines with receive time ≤ C, the data clock as in C3, history capped as the desk already does. Required test for every study: run the real calculation on a recording truncated at C and compare with the full replay paused at C (the `desk-replay-causal` pattern), at ≥ 3 positions including one inside a provisional signal. Seek and keyframe restore must give the same state as a cold run (state is either included in keyframes or rebuilt deterministically).

**C6. Corrections.** A trade cancel or correction rebuilds the affected bars; event detectors recompute from the corrected print onward. A confirmed signal whose evidence changes is not silently removed: it is marked "revised (correction)" with its new values, or "withdrawn (correction)".

**C7. Gaps and book resets.** A gap is a source stop, a recording gap of > 5 s while the market is open, or a new MBP image / MBO rebuild. At a gap: rolling windows, baselines being accumulated across it, smoothing and book-state trackers restart; provisional signals end as "cancelled (gap)"; confirmed ones keep their state. A window that would span a gap is not computed until it lies wholly after the gap.

**C8. Automatic thresholds ("auto").** Calibrated only from the same instrument's data available before the current data-clock time (trailing window, stated per study), never from later data. Until the minimum sample exists the study reports "warming up" and emits nothing. Every auto value used is shown in the study status so a result can be reproduced.

**C9. Units.** Prices in ticks internally and price units on screen (the study library's [unit rules](STUDIES.md#units)); sizes in contracts/shares; rates per second.

**C10. Validation.** Each definition below gives a pass/fail criterion with a hand-worked example. Tests feed synthetic desk lines through the real calculation path, compare with the hand values exactly (or within the stated tolerance), and add: prefix/causality (C5), incremental equals full recomputation, a missing-data case (C2) and a gap case (C7). Synthetic tests are not acceptance; real-recording and desk checks follow the [AGENTS](../AGENTS.md) wave checks.

<a id="flow"></a>
## Flow studies — batch `feat/own-studies-step11a` (needs step 6 DOM/MBO)

<a id="td-pace"></a>
### F08.06 / E08 — TD Pace & Pressure (comparison reference: Deep V-Tracker)

- **Purpose.** Show when aggressive trading speeds up, slows or exhausts, and the levels where that pressure traded or was absorbed.
- **Inputs.** Tape (size, side, source time). History bars have no tape: unavailable for them. Unknown side counts in rates, not in pressure (C2). Stocks/ETFs on Level 1: unavailable.
- **Calculation** (evaluated each second of data clock, C3). Parameters and defaults: window W = 10 s; baseline span B = 30 min (minimum 10 min of data, C8); acceleration ratio `accel` 2.0; rise factor 1.5; slowdown ratio `slow` 0.75; follow window F = 60 s; extension ticks `ext` 1; absorption advance `absTicks` 2.
  1. Rate r(t) = all traded volume with source time in (t − W, t] ÷ W (contracts/s).
  2. Baseline b(t) = median of r sampled each second over (t − B, t − W]. Intensity I(t) = r(t) ÷ b(t).
  3. Pressure P(t) = (buy − sell) ÷ (buy + sell) over the window; null when buy + sell = 0.
  4. **Acceleration** in direction d = sign(P) at t when I(t) ≥ accel, r(t) ≥ 1.5 × r(t − W) and |P| ≥ 0.3. One event per episode: it re-arms only after I < accel for a full W.
  5. **Slowdown**: within F after an acceleration, the first t with I(t) ≤ slow.
  6. **Exhaustion**: a slowdown where, between the acceleration and the slowdown, price never exceeded the acceleration window's extreme in direction d by ≥ `ext` ticks.
  7. **Pressure level**: the price with the most d-side aggressive volume in the acceleration window (ties: the price nearest the window's last trade). It is an **absorption level** when the window's advance in direction d (extreme minus first trade) is ≤ `absTicks`.
- **States.** Acceleration, slowdown and exhaustion are confirmed at the second they are evaluated true (no provisional state). A level is active from confirmation until invalidated.
- **Invalidation/reset.** A level ends when price trades ≥ 2 ticks beyond it in direction d (absorption failed: "broken"), after 60 min ("expired"), at session end, or at a gap (C7: "gap"). Baseline restarts at session start and at gaps.
- **Drawn.** Lower pane: intensity I as a histogram coloured by sign of P, with the `accel` and `slow` lines. Price pane: ▲/▼ acceleration, ◇ slowdown, ✕ exhaustion at the bar containing the event time; pressure/absorption levels as horizontal lines from confirmation to invalidation, absorption dashed. DOM: optional marks on the ladder rows of active levels.
- **Replay.** Per C5; the per-second evaluation clock comes only from applied lines.
- **Validation (pass/fail).** b = 20 contracts/s. In (t − 10 s, t]: buy 380, sell 70, unknown 30; r(t − 10 s) = 25. Expect r = 48, I = 2.4, P = 310/450 = 0.6889 → buy acceleration at t (48 ≥ 37.5). Window volume at price: 5010: 200 buy, 5011: 150, 5012: 30; first trade 5009, high 5012 → pressure level 5010, advance 3 ticks > 2 → not absorption. At t + 30 s r = 14 → I = 0.70 → slowdown; high still 5012 → exhaustion at t + 30 s. Pass = these exact events, times and level; the unknown 30 changes r but not P; a 6 s gap inside the window suppresses evaluation until a full window follows it.

<a id="td-wall"></a>
### E10 (F08.07 part) — TD Wall (comparison reference: Deep Wall)

- **Purpose.** Mark large resting liquidity near the market that persists, and say whether it absorbed trading, held, was pulled or broke.
- **Inputs.** MBP book (level sizes), tape (sides), optional MBO (exact order deletes). No book: unavailable. Unknown-side prints at the wall price count as traded volume at the level, not as absorption by side.
- **Calculation.** Defaults: size factor k = 5; floor 50; persistence 10 s; max distance 10 ticks from the same-side best price; hold distance 4 ticks; pull share 0.25.
  1. Wall size threshold per side = max(floor, k × median displayed size of that side's best 10 levels), recomputed each second.
  2. A level is a **candidate** when its displayed size ≥ threshold and it is within max distance; it is **confirmed** when it stays so for the persistence time.
  3. From confirmation: traded = aggressive volume at the level against the wall (sells into a bid wall, buys into an ask wall); peak = largest displayed size; absorbed ratio = traded ÷ peak.
  4. **Held**: traded ≥ threshold and price then moves hold distance away from the wall (bid wall: best bid ≥ wall + 4 ticks) without trading through it.
  5. **Broken**: a trade beyond the wall (below a bid wall, above an ask wall).
  6. **Pulled**: displayed size falls below pull share × peak and the fall exceeds the volume traded at the level in the same second (MBP); with MBO, the size removed by deletes/decreases not matched to fills by passive order id exceeds the traded part.
- **States.** Candidate (provisional, hollow) → confirmed → held / broken / pulled / expired (farther than 2 × max distance from best for 60 s). Gap (C7): all candidates cancelled; confirmed walls end "gap".
- **Drawn.** Chart and heatmap: a horizontal band at the wall price from confirmation to its end, thickness by peak size, label with absorbed ratio and end state. DOM: the row outlined while active.
- **Replay.** Per C5; one-second evaluation on the data clock.
- **Validation.** Bid side best-10 median 40 → threshold 200. Level 5000 shows 260 at t = 0 and stays ≥ 200 and within 3 ticks of best bid → confirmed at t = 10 s. Sells at 5000: 90 then 70 → traded 160, absorbed 160/260 = 0.615. Displayed 260 → 100 equals the 160 traded — not pulled. Later, traded reaches 210 ≥ 200 and best bid reaches 5004 with no trade below 5000 → "held" at that time. Variant: displayed 260 → 40 within one second with 20 traded → "pulled". Pass = exact states and times.

<a id="td-reload"></a>
### F13.03 / E15 — TD Reload (comparison reference: Deep Reload)

- **Purpose.** Find price levels where liquidity is removed and quickly put back, repeatedly.
- **Inputs.** MBP book and tape; MBO when supplied (exact add/delete per order). No book: unavailable. With MBP only, a removal can be consumed (traded) or pulled; the split uses volume traded at the level.
- **Calculation.** Defaults: monitored range ±20 ticks of mid, or a manual list of monitored prices; pull threshold auto = max(20, 3 × median displayed level size over the monitored range, trailing 5 min, C8) or a manual number; look-back 1 s; reload window 5 s; reload fraction 0.5; band count 2; band window 60 s.
  1. **Removal** at level L, time t: size(t) ≤ max size over (t − 1 s, t] − pull threshold. Removed amount A = that max − size(t); consumed = volume traded at L in that second (≤ A), pulled = A − consumed. After a removal the reference restarts at size(t).
  2. **Reload**: the first time in (t, t + 5 s] when size ≥ size(t) + 0.5 × A. MBO: new adds at L; a re-add by the same order id is counted and labelled "refresh" (shared evidence with E14).
  3. **Band**: confirmed at the reload that brings the level's reloads within the band window to the band count.
  4. **Trend filter** (optional, default off): bid bands only while price is above session VWAP, ask bands only while below.
- **Invalidation/reset.** A band ends when price trades 2 ticks through it, or when no reload occurs for a band window ("inactive"). Gap or book image: all tracking restarts.
- **Drawn.** Heatmap/chart: a band across the level from confirmation to end, labelled with reload count and pulled/consumed totals. DOM: reload count beside the row.
- **Replay.** Per C5.
- **Validation.** Median level size 30 → threshold 90. Bid 5000: 150 at t = 0; 40 at 0.4 s with 20 traded → removal A = 110 (consumed 20, pulled 90). 120 at 2.0 s ≥ 40 + 55 → reload 1. 20 at 10.0 s (max in (9, 10] = 120, no trades) → removal A = 100. 90 at 13.0 s ≥ 20 + 50 → reload 2 → band confirmed at 13.0 s. Pass = exact events/times; a book image at 11 s instead yields no band.

<a id="td-liquidity-scan"></a>
### F13.04 / E16 — TD Liquidity Scan (comparison reference: Deep Liquidity Scan)

- **Purpose.** Weighted bid-versus-ask resting liquidity near the market, against its own recent last/peak reference.
- **Inputs.** MBP book to depth D; MBO for order ages. Book not ready: sample null. No MBO: the age option is disabled with a message.
- **Calculation** (each 250 ms heat sample). Defaults: depth D = 10 ticks from each best price (empty ticks count 0); weighting flat | linear | exponential (default linear); exponential half-life 5 ticks; smoothing EMA of n = 8 samples (2 s); reference "peak" (default) or "last"; minimum order age 0 s.
  1. Weight of the k-th tick (k = 1 at best): flat 1; linear (D − k + 1) ÷ D; exponential 0.5^((k − 1) ÷ 5).
  2. Bid B = Σ w(k) × bid size at best bid − (k − 1) ticks; ask A likewise above the best ask. With a minimum age, only MBO orders resting at least that long (since their add or last priority change) count.
  3. Difference = B − A; ratio = B ÷ (B + A).
  4. Smoothed values: EMA with α = 2 ÷ (n + 1), seeded with the first sample.
  5. Reference: peak = largest smoothed B (and A) since session start or the last reset; "last" = previous sample. Displayed as % of reference.
- **Invalidation/reset.** Session start, manual reset, gap or book image (C7): EMA and peak restart.
- **Drawn.** Lower pane under the heatmap/chart: B and A lines (or % of peak) and the difference histogram; DOM: a two-sided bar in the header.
- **Replay.** Samples follow the heat-column clock, which already comes from applied lines.
- **Validation.** D = 3, linear weights 1, 2/3, 1/3. Bids 100, 60, 90 → B = 170; asks 50, 120, 30 → A = 140; difference 30. With n = 3 (α = 0.5) and previous smoothed difference 10 → 20. Pass = exact (to 1e-9); an empty second tick contributes 0; with a 5 s minimum age, an order added 2 s ago is excluded.

<a id="td-cumulative-ice-stop"></a>
### E19 — TD Cumulative Iceberg / Stop series

- **Purpose.** Running totals of the desk's own iceberg and stop-run detections, without double counting.
- **Inputs.** E14 iceberg signals (id, passive side, filled quantity, growing in place) and E18 sweep signals with the stop-run flag (id, side, size). No MBO / passive order ids: the iceberg series is unavailable (null); the stop series still works.
- **Calculation.** A ledger keyed by signal id holds the quantity already counted. Each time a signal is created or grows, the increment (new − counted) is added at the **time of that update**, signed: iceberg on the bid (passive buyer) +, on the ask −; buy stop run +, sell stop run −. A correction that shrinks or withdraws a signal books a negative increment at the correction's time and marks the affected bars "revised (correction)". Reset: the chart's session reset segments (default), none, or an anchor time.
- **States.** Increments are final when booked; past bars change only by corrections (C6).
- **Drawn.** Lower pane: cumulative iceberg and cumulative stop lines; optional per-bar increment histogram. Status: "inferred by TradeDesk detectors, not exchange-confirmed".
- **Replay.** Each increment is booked at its own data-clock time, so a bar never receives quantity from a later update.
- **Validation.** Session reset, 1-minute bars. Iceberg A (bid) detected 10:00:05 with 40, grows to 70 at 10:01:10; iceberg B (ask) 10:01:30 with 50; sell stop run 120 at 10:00:40. Expect iceberg cum: 10:00 → +40; 10:01 → 40 + 30 − 50 = 20. Stop cum: 10:00 → −120. A correction at 10:02:05 reducing B to 35 → 10:02 bar +15, cum 35. Pass = exact values and that A's 70 counts once.

<a id="td-liquidity-regime"></a>
### E20 — TD Liquidity Tracker and TD Regime (two named outputs; also the F12.04 regime)

- **Purpose.** Tracker: how much resting liquidity sits near the market now versus normal. Regime: a labelled market state per minute from liquidity, book speed and range.
- **Inputs.** MBP book, heat columns (book speed `e`, spread `s`), tape or 1-minute bars for range. No book (Level 1 stocks): the tracker is unavailable and the regime runs range-only (Active / Normal / Quiet).
- **Tracker calculation.** Each 250 ms sample: depth = displayed size within ±10 ticks of mid, both sides. Depth ratio d = depth ÷ median depth over the trailing 30 min (C8, minimum 10 min). Events: "thin" when d < 0.5 for 5 s, "thick" when d > 1.5 for 5 s.
- **Regime calculation.** Per completed minute: d = median sample depth ÷ trailing 30-min median; u = mean book updates/s ÷ its 30-min median; v = minute high − low ÷ 30-min median of the same; first matching class: **Stressed** d < 0.5 and (u > 2 or v > 2); **Thin** d < 0.7; **Active** u > 1.5 or v > 1.5; **Thick** d > 1.5 and v < 0.75; else **Normal**. Range-only: Active v > 1.5, Quiet v < 0.5, else Normal.
- **States.** A new class becomes the regime only after 2 consecutive completed minutes meet it (confirmed at the end of the second); the forming minute's class is provisional.
- **Invalidation/reset.** Medians restart at session start and gaps (C7); minutes containing a gap are "no data".
- **Drawn.** Tracker: lower pane line of d with 0.5/1.5 guides. Regime: a coloured strip along the bottom of the chart/heatmap, one cell per minute, label in the status bar; DOM header shows the current regime.
- **Validation.** Medians: depth 2,000, updates 400/s, range 6 ticks. Minute 1: depth 900, 1,000 updates/s, range 8 → d 0.45, u 2.5 → Stressed (candidate). Minute 2 the same → regime Stressed confirmed at minute 2's end. Minute 3 Normal only → regime stays Stressed. Pass = exact class sequence.

### Register names built in 11a

Speed of Tape, Speed of Tape (Instant), Volume/Delta Sprint and Stop Spotter are defined in the [register section](#register).

<a id="context"></a>
## Context and chart studies — batch `feat/own-studies-step11b`

<a id="td-effort"></a>
### F08.07 / E09 — TD Effort zones (comparison reference: Deep-M Effort)

- **Purpose.** Compare effort (traded volume) with result (price movement) per bar; mark directional zones of unusually high effort, with an effort average.
- **Inputs.** Completed bars with volume, buy/sell volume and per-price rows (tape-built bars). Any bar type; settings saved per instrument (the vendor reference is NQ 40-tick range bars; our defaults are not calibrated per instrument). History bars without sides: effort computed, direction unknown, no zone. Bars without price rows: zone falls back to the bar's low–high, labelled.
- **Calculation.** Defaults: N = 20 bars; zone threshold z ≥ 2.0; direction share 0.2; average EMA length 20.
  1. Effort E = volume ÷ max(1, |close − open| in ticks).
  2. z = E ÷ mean E of the previous N completed bars.
  3. Direction = sign(delta) when |delta| ÷ (buy + sell) ≥ 0.2, else none.
  4. Zone when z ≥ 2.0 and direction exists: the bar's value area rows (the desk's `finishProfile`, 70 %).
- **States.** Confirmed at bar completion; the forming bar shows a provisional z only.
- **Invalidation.** A buy zone ends when a completed bar closes below its low; a sell zone when one closes above its high; newest 10 zones kept.
- **Drawn.** Price pane: shaded zones (buy green, sell red) extended right to their end. Lower pane: z histogram and the EMA of E as the "effort average".
- **Validation.** Mean E of previous 20 = 50. Bar open 18000, close 18003 (ticks), volume 600: buy 420, sell 170, unknown 10; rows 18000: 60, 18001: 240, 18002: 200, 18003: 100. Expect E = 200, z = 4.0, |delta| share 250/590 = 0.424 → buy zone; value area (two-row expansion from POC 18001: up 300 vs down 60) = 18001–18003. Pass = exact.

<a id="td-orp"></a>
### E11 (F08.07 part) — TD Opening Range Projections (comparison reference: Deep-M IVB)

- **Purpose.** From the instrument's own history, project how far price has typically extended beyond the 15/30/60-minute opening range.
- **Inputs.** Session table (RTH open; ETH open where no RTH split), intraday bars of earlier sessions (1-minute history suffices; no sides needed — works for stocks too). Sessions shorter than 80 % of normal length or missing the opening range are skipped (no holiday calendar yet).
- **Calculation.** Defaults: opening range length 30 min (15/30/60); N = 60 earlier sessions, minimum 20; quantiles 50/75/90 %.
  1. Today: H, L of the opening range; R = H − L at its end.
  2. For each earlier usable session: up = max(0, session high after the range − its H) ÷ its R; down = max(0, its L − session low after the range) ÷ its R.
  3. Quantiles by linear interpolation (position (n − 1) × q of the sorted values).
  4. Levels H + q·R and L − q·R, rounded to the nearest tick. Readouts: share of sessions that broke above, below, both.
- **States.** Levels appear at the opening range's end and do not change during the session. Only sessions that ended before today's started are used.
- **Invalidation.** None within the session; "insufficient history" below 20 sessions (no levels).
- **Drawn.** Price pane: OR box, projection lines labelled "+0.8R (50 %)", etc., from OR end to session end; break percentages in the label.
- **Validation.** H 4510.00, L 4500.00, R 10.00, tick 0.25. Five earlier sessions (test override of the minimum): up = 0, 0.5, 0.8, 1.0, 1.6. Expect 50 % → 4518.00, 75 % → 4520.00, 90 % → 1.36 R → 4523.60 → 4523.50; broke above 4/5 = 80 %. Pass = exact; adding a session dated after today changes nothing.

<a id="e04"></a>
### E04 — Profile swing: decision on the built Zig Zag swing-leg profile

**Decision: the built *Swing legs (Zig Zag)* layout of [session volume profiles](STUDIES.md) is TradeDesk's E04 definition.** It already has causal confirmed swings (studylib `zigzag`, reversal in ticks), legs between confirmed swings, a developing newest leg, completed legs that never change, and the profile variants and levels. What is **missing** before E04 is complete:

1. **Confirmation shown.** Each swing's confirmation time and the confirming bar in the status dialog; the developing leg outlined dashed until its end swing is confirmed. (The bars between a swing bar and its confirming bar move from the developing leg to the next leg when the swing confirms — a declared, provisional revision; it must be stated in the hover.)
2. **Leg statistics label** per leg: volume, delta, duration, ticks travelled (shared with [Volume Swing](#volume-swing)).
3. **Reversal modes:** ticks (built), percent of price, and ATR multiple (ATR(14) of the same bars, value at the swing bar).
4. **Whole-bar limit stated:** the swing bar's volume belongs to the leg it ends; a bar's trades are not split at the extreme.
5. **Tests and acceptance:** the example below, prefix equality at a position inside an unconfirmed swing, and real-data/Windows acceptance.

- **Validation.** Reversal 4 ticks. Bars (H/L): b0 10/8, b1 14/11, b2 13/9, b3 12/7, b4 12/10; volumes b2 300, b3 500. Expect swing high b1 confirmed at b2 (14 − 9 ≥ 4), swing low b3 confirmed at b4 (12 − 7 ≥ 4); completed leg = b2–b3, volume 800; at the position before b4 completes, b2–b3 are in the developing leg. Pass = exact.
- **Builds in:** 11b (items 1–5).

### Register names built in 11b

Auction Gap Tracker, Confluence Identifier, Divergence Detector, FVG Identifier, Gap Detector, Session Imbalance, Shift Candle, Swing Point, Volume Swing and Imbalance Rejector ([register section](#register)).

<a id="options"></a>
## Options studies — batch `feat/own-studies-step11c`

<a id="td-hedging"></a>
### F14.04 / E29 — TD Hedging Profile, classic (comparison reference: GEX Profile Hedging)

- **Purpose.** Estimate how the delta hedge of an *assumed* dealer position would change as the underlying moves, and whether that hedging would amplify or attenuate the move. An estimate from public chains, not observed dealer trades.
- **Inputs.** A Schwab chain snapshot: per contract strike, call/put, expiry (expiry time as the desk's `parseExpiry`), IV, OI, multiplier, underlying price and quote time. Contracts without IV or OI are left out and counted in the status. Futures (NQ/ES) use the QQQ/SPY chains and the desk's ETF→futures ratio.
- **Sign convention (classic).** Assumed dealer position s = +1 per call OI, −1 per put OI — the same labelling convention as the desk's `cumulative_strike_gex_proxy_v1`, not measured positioning.
- **Calculation.** Defaults: Black–Scholes repricing for equity/ETF options with each contract's IV held fixed (sticky strike); r = 0, q = 0 (settings); time to expiry in years of 365 days; price grid S0 ± 5 % in 41 points; neutral band 5 % of the largest |gamma| on the grid; expiries: the chain selection in use (default the desk's `selectNear`: 2 expiries, 40 strikes, ≤ 45 days).
  1. Dealer delta D(S) = Σ s·OI·mult·Δ(S); dealer gamma G(S) = Σ s·OI·mult·Γ(S).
  2. Hedge H(S) = −D(S) shares; hedge change for a move S0 → S = H(S) − H(S0).
  3. Class at S: **amplifying** when G(S) < −band, **attenuating** when G(S) > band, else **neutral**.
  4. Futures units: shares × ETF price ÷ (futures price × contract multiplier), using the capture's ratio.
- **States.** Each profile is for one snapshot (as-of = chain quote time); a new snapshot replaces it. No hindsight: the profile at time t uses the newest snapshot received ≤ t.
- **Drawn.** Gamma panel and a price-pane side column: hedge-change bars per grid price (buy right, sell left), background by class, the neutral crossing(s) marked; label "estimated, assumed +call/−put dealer position, as of hh:mm".
- **Validation.** S0 = 100, T = 30/365, IV 0.20, r = q = 0, mult 100; call K 100 OI 1,000; put K 95 OI 2,000. Expect Δc(100) 0.511436, Δp(100) −0.177940, Γc 0.069548, Γp 0.045433 → D(100) = 86,731.6, G(100) = −2,131.8 → amplifying; D(101) = 85,286.0 → hedge change +1,445.6 shares (buy into the rise). Pass = within 0.1 share and 1e-6 on Greeks; a contract with no IV is excluded and counted.

<a id="td-gex-heatmap"></a>
### E28 — TD GEX Heatmap from TradeDesk's own captures (classic)

- **Purpose.** Historical time × strike tiles of the classic signed GEX proxy, from chain snapshots TradeDesk records itself.
- **Inputs and capture (new, part of 11c; store aligned October 22, server-residuals).** Each successful chain fetch the desk already makes (≤ 1 per minute per symbol) is kept in the step-8a capture store, one file per fetch: `runtime/options-chains/<SYMBOL>/<New York date>/<receive ms>.json.gz` (packed chain v1, `server/desk/gex.mjs` ChainStore; the futures ratio used is in `ratios.jsonl` beside it). Each holds the receive time (`capturedAt`, the as-of time), Schwab's chain quote time (`quoteTime`: the underlying's quote time, else the newest contract quote time; null when Schwab sends neither), the underlying price, and per contract expiry, strike, call/put, OI, IV, delta, gamma, multiplier, bid/ask/last/mark, Schwab's contract quote time, volume. Futures-option chains are captured too (≤ 1 per minute per future and source, while a gamma view uses them; never from a replay): `CME-<future>` (the feed's option quotes, Black-76 by TradeDesk) and `SFOP-<future>` (Schwab's futures-option stream, Black-76 by TradeDesk); their strikes are the future's own (no ratio) and they carry bid/ask/last (+ mark for SFOP), no provider quote time. A future without an ETF, or one whose gamma source is options on the future, reads its futures-option captures. Retention 30 days ([D07](../PROJECT.md#adopted-defaults)). No new data source or spending; nothing before the capture started exists.
- **Calculation.** Defaults: bucket 5 min; strikes the chain selection in use; scale symmetric, ± the largest |value| among visible tiles.
  1. Each bucket uses its **last capture received ≤ bucket end** (and ≤ the replay clock). No capture in the bucket: blank tile, never interpolated or carried forward.
  2. Tile value = net GEX at the strike from that capture, by the desk's `computeGex` (±gamma × OI × multiplier × spot², +call/−put, per 1.0 underlying move).
  3. NQ/ES: strikes projected with the capture's own ratio.
- **States.** A completed bucket is final; the current bucket is provisional (drawn with a dashed outline) until its end.
- **Drawn.** Gamma panel or a chart overlay: tiles at (bucket, strike), diverging colours around 0; hover shows value, capture time and OI date (Schwab OI is the previous close's).
- **Validation.** Captures 09:31 and 09:34 in bucket 09:30–09:35 → the 09:34 one is used. Spot 450; call 450 gamma 0.02 OI 1,000; put 450 gamma 0.018 OI 1,500; mult 100 → 405,000,000 − 546,750,000 = −141,750,000. A bucket 09:35–09:40 with no capture is blank. Pass = exact.

<a id="register"></a>
## The 14 BLOCKED register names

Each is TradeDesk's own definition. Defaults are settings. All follow C1–C10.

<a id="auction-gap-tracker"></a>
### Auction Gap Tracker (11b)
- **Purpose.** Track the gap between the previous session's close and this session's open until it fills.
- **Inputs.** Session table, bars (any source; works on Level 1). Mode RTH (default, previous RTH close vs RTH open) or ETH (previous session last trade vs session first trade).
- **Calculation.** Gap = open − previous close; tracked when |gap| ≥ 4 ticks. Fill % = (open − lowest low since open) ÷ gap for a gap up (mirror for down), capped 0–100 %. Filled when price trades at the previous close. Optional statistics: share of the last 60 sessions' gaps of the same direction and ≥ this size that filled the same session.
- **States.** Created at the open (confirmed); fill % only rises; ends filled or at session end ("unfilled").
- **Drawn.** Zone from previous close to open, line at the previous close, label with fill % and fill time.
- **Validation.** Previous close 4500.00, open 4510.00, low since open 4504.00 → gap +10.00 (40 ticks), 60 % filled; a later low 4499.75 → filled at that trade's time.

<a id="confluence-identifier"></a>
### Confluence Identifier (11b)
- **Purpose.** Mark prices where several independent levels coincide.
- **Inputs.** Levels the desk already computes: previous-session high/low/close, session POC/VAH/VAL and naked POCs, IB high/low, VWAP and bands, gamma levels (call/put walls, zero cross), opening-range projections. Each source is optional.
- **Calculation.** Tolerance 4 ticks, minimum 3 distinct source types. Sort levels; greedy clusters: start at the lowest unassigned level and take every level ≤ start + tolerance. Score = distinct source types; price = mean of members rounded to tick.
- **States.** Provisional while any member is a developing value (VWAP, developing POC); confirmed when all members are final.
- **Drawn.** Price-pane band at the cluster price, thickness by score, hover lists members.
- **Validation.** Tick 0.25: call wall 5011.75, previous POC 5012.25, previous high 5012.75, VWAP 5013.00, IB high 5020.00 → cluster {5011.75, 5012.25, 5012.75}, score 3, price 5012.25, confirmed; VWAP alone and IB high alone are not confluences.

<a id="divergence-detector"></a>
### Divergence Detector (11b)
- **Purpose.** Price makes a new swing extreme that an indicator does not confirm.
- **Inputs.** Confirmed Zig Zag swings (reversal 20 ticks); indicator default session CVD (unknown-side bars → indicator null → no divergence there), alternatives RSI(14) or Deep Delta.
- **Calculation.** Regular bearish: swing high 2 > swing high 1 while the indicator at swing high 2 < its value at swing high 1 (bullish mirror on lows). Hidden (optional): price lower high, indicator higher high. Swings at most 50 bars apart.
- **States.** Confirmed at the confirmation of swing 2, never earlier; once confirmed it stays. The next swing is compared with swing 2 as a new pair.
- **Drawn.** Lines joining the two swing points on price and on the indicator pane, label "bear div".
- **Validation.** SH1 5020 with CVD +1,500; SH2 5028 with CVD +900 → bearish regular divergence at SH2's confirmation bar; before that bar nothing is shown.

<a id="fvg-identifier"></a>
### FVG Identifier (11b)
- **Purpose.** Three-bar fair value gaps.
- **Calculation.** Bullish at bar i when low[i] > high[i−2]: zone [high[i−2], low[i]]; bearish when high[i] < low[i−2]. Minimum size 1 tick. Mitigated at 50 % when a later bar trades to the zone's midpoint; filled when a later bar trades through the whole zone.
- **States.** Confirmed at bar i's completion; mitigated/filled from the bar that does it.
- **Drawn.** Box from bar i−1 extended right until filled; faded when mitigated.
- **Validation.** Bars (H/L): 100/95, 108/99, 112/104 → bullish FVG 100–104 (4 ticks); a later low 102 → mitigated; a later low 100 → filled.

<a id="gap-detector"></a>
### Gap Detector (11b)
- **Purpose.** Bar-to-bar price gaps (distinct from session gaps above).
- **Calculation.** Gap up at bar i when low[i] > high[i−1] by ≥ 1 tick: zone [high[i−1], low[i]]; gap down mirror. A later bar trading into the zone shrinks it; trading through fills it.
- **States.** Confirmed at bar i's completion if the gap still exists; provisional while bar i is forming.
- **Drawn.** Zone box extended right until filled; remaining part only.
- **Validation.** Bar 1 H 5005 L 5000; bar 2 L 5007 H 5010 → gap up 5005–5007; later low 5006 → remaining 5005–5006 (50 %); later low 5005 → filled.

<a id="session-imbalance"></a>
### Session Imbalance (11b) — no public standard; TradeDesk version
- **Purpose.** Imbalances in the whole session's traded volume, not per bar.
- **Inputs.** Session per-price bid/ask aggressor volume (tape-built bars; history bars without sides excluded and stated). Reset: the chart's session reset segments.
- **Calculation.** The footprint's diagonal rule (`imbalances`, ratio 3, minimum 50, stacked 3) applied to the session's cumulative per-price rows; plus session delta ratio = (ask − bid) ÷ (ask + bid).
- **States.** Developing (provisional) through the session; final at session end. Zones may appear and disappear while developing.
- **Drawn.** Marks on the session profile edge and price-pane zones for stacked session imbalances; ratio in the label.
- **Validation.** Rows bid/ask: 5000 400/300, 5001 100/1,350, 5002 120/500, 5003 90/420 → buy imbalances at 5001 (1,350 ≥ 1,200), 5002 (500 ≥ 300), 5003 (420 ≥ 360) → stacked buy zone 5001–5003; ratio 1,860/3,280 = 0.567.

<a id="shift-candle"></a>
### Shift Candle (11b) — no public standard; TradeDesk version
- **Purpose.** A bar where control shifts: price and aggressor delta both turn against a run of bars.
- **Calculation.** Run K = 3 preceding completed bars all in one direction (close vs open) with delta of the same sign. The bar is a shift candle when its close direction and delta sign are opposite, |delta| ≥ 1.5 × mean |delta| of the run, and (default on) it closes beyond the previous bar's high (bullish) or low (bearish). Bars with unknown delta never qualify or belong to a run.
- **States.** Confirmed at bar completion.
- **Drawn.** Bar outlined/marked ▲ or ▼.
- **Validation.** Run: three down bars with delta −200, −150, −250 (mean 200); previous high 5004. Bar: up, delta +320 ≥ 300, close 5005 → bullish shift candle; delta +290 → not.

<a id="swing-point"></a>
### Swing Point (11b)
- **Purpose.** Fractal swing highs and lows (distinct from Zig Zag's reversal rule).
- **Calculation.** Swing high at bar i when high[i] is strictly greater than the highs of the L = 2 bars before and R = 2 bars after; lows mirror. Equal highs: no swing.
- **States.** Confirmed when bar i + R completes; drawn at bar i but only from confirmation on.
- **Drawn.** Small marks above/below the swing bars; optional lines extended until taken out.
- **Validation.** Highs 10, 12, 15, 13, 11 → swing high at bar 2, confirmed at bar 4's completion; with highs 10, 12, 15, 15, 11 no swing at bar 2.

<a id="volume-swing"></a>
### Volume Swing (11b)
- **Purpose.** Volume, delta, duration and travel of each swing leg.
- **Inputs.** The E04 legs (confirmed Zig Zag swings).
- **Calculation.** Per leg: Σ volume, Σ delta (null if any bar's sides are unknown; then "partial" with the known part), duration, ticks between its swings, volume per tick.
- **States.** As E04: completed legs final; developing leg provisional.
- **Drawn.** Label at each swing point; developing leg's label dashed.
- **Validation.** E04 example leg b2–b3 (volume 800, travel 14 − 7 = 7 ticks) → 800, 114.29 per tick.

<a id="volume-delta-sprint"></a>
### Volume/Delta Sprint (11a)
- **Purpose.** Simple burst markers when short-window volume or delta is far above normal.
- **Calculation.** Each second: V = volume over the last 10 s, Δ = delta over 10 s. Volume sprint when V ≥ 3 × median V over the trailing 30 min; delta sprint when |Δ| ≥ 3 × median |Δ|, in Δ's direction. Re-arms when the quantity falls below 1 × its median. (Distinct from TD Pace: no rise, slowdown or exhaustion logic.)
- **States.** Confirmed when evaluated true.
- **Drawn.** Marker on the bar containing the second; optional DOM header flash.
- **Validation.** Median V 150, V 520 → volume sprint; median |Δ| 60, Δ +260 → buy delta sprint; Δ +170 → none.

<a id="imbalance-rejector"></a>
### Imbalance Rejector (11b)
- **Purpose.** Stacked imbalance zones that price returns to and rejects.
- **Inputs.** The Imbalance Tracker's stacked zones (footprint rule).
- **Calculation.** For a buy zone (support): price trades into the zone, then within 3 bars a bar closes above the zone's high without any close below its low → rejection; a close below the low first → failed. Sell zones mirror.
- **States.** Confirmed at the closing bar; zone ends at failure.
- **Drawn.** Marker at the rejecting bar; failed zones faded.
- **Validation.** Buy zone 5001–5003; bar low 5002 close 5002, next bar close 5004 → rejection at bar 2; a close at 5000 first → failed.

<a id="speed-of-tape"></a>
### Speed of Tape and Speed of Tape (Instant) (11a; F10.05)
- **Purpose.** How fast the tape prints: per bar, and right now.
- **Inputs.** Tape. Unit setting: prints, contracts or aggressive orders (grouping per [F10.05](#f10-05)). Level 1 stocks: unavailable.
- **Calculation.** *Speed of Tape*: per bar, units ÷ bar seconds (time bars: the period; other bars: from bar start to the next bar's start, or to the last print for the forming bar). *Instant*: units with source time in the last 1 s, at each 250 ms sample. Highlight when ≥ the 95th percentile of the trailing 30-min instant values.
- **States.** Bar value final at completion; instant values are samples.
- **Drawn.** Speed of Tape: lower-pane histogram. Instant: line in the pane and number in the DOM/tape header.
- **Validation.** 1-minute bar with 1,260 prints → 21 prints/s. Last 1 s: 48 prints, p95 40 → 48/s highlighted. A cancelled print is not counted; a correction changes nothing in counts.

<a id="stop-spotter"></a>
### Stop Spotter (11a)
- **Purpose.** Sweeps that run through a likely stop pool. Inferred; never a claim of stop-order origin.
- **Inputs.** E18 sweeps (one aggressive order through ≥ 3 levels); pools: session high/low, previous-session high/low, IB high/low, confirmed Swing Points.
- **Calculation.** A sweep qualifies when it trades ≥ 1 tick beyond a pool level (within 2 ticks of it at the sweep's start) and its size ≥ the 95th percentile of the session's sweep sizes so far (C8, minimum 20 sweeps). Follow-through 30 s later: price still beyond the pool → "run continued", back on the near side → "run reversed".
- **States.** Confirmed at the sweep's close; follow-through added at +30 s.
- **Drawn.** Marker at the pool price with arrow; label pool name and outcome.
- **Validation.** Session high 5020; buy sweep 5019→5022, 4 levels, size 380; p95 250 → probable stop run through the session high; at +30 s price 5023 → "run continued".

<a id="defaults"></a>
## Open-decision defaults (delegated by Kevin, October 21)

Where a running batch (`feat/studies-step5`, `feat/journal-step9a`) has already documented a different choice, its documented choice stands and this section is updated at merge.

| Item | TradeDesk default |
|---|---|
| **F08.04 VWAP weighting and variance** | Keep the built rules: every traded contract once at its trade price, cancels excluded, corrections at corrected values; σ = volume-weighted **population** deviation √(Σq·p²/Σq − VWAP²). History bars contribute their per-price rows when present, else the window is unknown. Weekly anchor = first session of the trading week (trading dates Monday–Friday); monthly = first session of the trading date's calendar month. |
| **F08.05 magnitude bands and "Order" input** | Size ranges stay execution-size filters. The other reading is offered as a **display option** "colour classic delta by magnitude band" (bar coloured by which [min, max) band its \|delta\| falls in; no new arithmetic). **Order input** = net passive-liquidity change per bar: (bid quantity added − bid quantity pulled) − (ask added − ask pulled), fills excluded via passive order ids (MBO); MBP fallback: level-size changes minus traded volume, labelled approximate; size ranges apply to the order size. |
| **Inverse Cyber Cycle two-line** | Two instances of the built single-line calculation: Cycle A α = 2/(10 + 1), Cycle B α = 2/(28 + 1) (lengths settable), each 100·tanh(cycle); marker where A crosses B. Pass: a line with α 0.07 equals the built `icycle` bar for bar; the cross is at the bar where sign(A − B) changes. |
| **F12.04 market regime** | The [TD Regime](#td-liquidity-regime) model (E20), shown beside the heatmap; book-update speed stays distinct from execution speed. |
| <a id="f10-05"></a>**F10.05 clock and grouping** | Speeds use source time; late prints count at their bar coordinate; a cancel removes a print's count once, a correction leaves counts unchanged. An aggressive order = prints sharing the aggressor order id when supplied, otherwise the same source time and side (equal on CME, where one order's fills share one exchange time). Times displayed in exchange time by default (tape setting). Display under load: never drop prints from data; the tape view may coalesce redraws, and states it ("display behind by n prints"). |
| **F11.06 DOM navigation** | Follow on by default: recentre when the last price leaves the middle 50 % of rows. Wheel/drag scrolls and turns follow off; C, double-click or Center turns it on and recentres; an instrument change resets. Book states shown in the header: "rebuilding" from a gap/image request to the next image (rows greyed), "stale" after 5 s without book updates while the market is open. Deltas before the first image are discarded. MBO size −1 shows "?" and is left out of sums. |
| **F15.04 alert timing and overlap** | Fire on **completed bars** only (built). Optional "intrabar first true" per rule, default off, fires at most once per bar and is labelled provisional. Each rule fires at most once per bar; different rules fire independently; cooldown per rule (default 60 s); several hits in one pass fire the first unless cooldown is 0 (built). A revision of a completed bar never fires. Rules read only confirmed study values (C4). Backtest statistics also report a held-out split: first 70 % of sessions vs last 30 %. |
| **F16.01 import formats** | CSV only (comma, semicolon or tab; UTF-8 with or without BOM; header row required); the built column detection plus a preview/mapping step. Time-zone chosen at import (default the computer's). Platform presets are added only from a sample file Kevin supplies; none assumed. Spreadsheets: save as CSV first. Duplicate identical rows in one file stay distinct fills (built multiset rule). |
| **F16.03 FX** | A user-entered table of dated rates (date, currency → base, rate); base currency USD. A trade converts at the rate dated on or before its exchange trade date; no rate → that trade stays in its own currency and the converted total is withheld and stated. Example: EUR +500 on 2026-10-14, rates 10-13 1.0850 and 10-15 1.0900 → 542.50 USD. |
| **F16.05 retention and privacy** | Journal data stays until Kevin deletes it; no automatic deletion or upload. Delete an import batch (with confirmation) and export everything as JSON + CSV. Screenshots under `runtime/desk/journal/`. Recorder and chain captures keep D07 (30 days / 50 GB). |
| **F18.04 splits/dividends** | Original observations are never rewritten; adjustment is applied at display from a user-entered corporate-actions table (plus provider data if supplied). Splits: on by default for stocks — bars before the ex-date: prices ÷ ratio, volume × ratio. Dividends: off by default; when on, prices before the ex-date × (1 − D ÷ previous close). Symbol changes: a table (old, new, effective date) joins the histories. Example: 2:1 split, ex 2026-06-10: 06-09 close 200, volume 1,000 → 100, 2,000; dividend 1.00 with previous close 100 → factor 0.99. |

<a id="budgets"></a>
## Resource budgets for final acceptance

Workload: 12 instruments, 6 charts, 3 child windows (D06), live Rithmic with recording on, on Kevin's desk PC. Measured over the **6.5 h endurance run** (one RTH session, 08:30–15:00 CT), plus the seek runs on the 2026-10-12 recording. Grounding: October 13 staged run (frame p95 8.2–10.5 ms, zero long tasks), October 16 seeks (keyframe 0.69–1.30 s, second replay 9.3–9.4 s, exact reopen 4.2 s, cold first seek 56.8 s headless / 70–95 s cold reopen on the desk), October 21 stall bench (longest stalls 1.27 s back-fill merge, 2.37 s across a 4 h gap; heap peak ≈ 1.1 GB; 512 MB checkpoint cap).

| Measure | Budget (pass) | Today |
|---|---|---|
| UI frame time, each visible window | p95 ≤ 16.7 ms, p99 ≤ 33 ms; long tasks > 200 ms ≤ 1 per 10 min | p95 8.2–10.5 ms (Oct 13) |
| Input latency (key/pointer → next painted frame) | p95 ≤ 50 ms, p99 ≤ 100 ms | not measured |
| Live data latency (hub receive → painted in browser) | p95 ≤ 250 ms, p99 ≤ 500 ms | not measured |
| Hub event-loop stall | **no stall > 1 s** at any time (the stall log is the evidence) | 1.27 s merge, 2.37 s gap seek: must be fixed before this passes |
| Hub heap | post-GC heap ≤ 2.0 GB at all times; RSS ≤ 3 GB | peak ≈ 1.1 GB synthetic |
| Browser JS heap | main window ≤ 1 GB, each child ≤ 512 MB | not measured |
| Memory growth over 6.5 h | post-GC hub heap grows ≤ 10 % (or ≤ 200 MB) from hour 1 to the end; browser windows ≤ 15 % | not measured |
| Data loss | zero dropped durable trades; zero heartbeat-lost bridge exits | Oct 21 exit open |
| Keyframe seek | ≤ 2 s | 0.69–1.30 s |
| Seek in a range already replayed | ≤ 15 s | 9.3–9.4 s |
| Exact reopen with checkpoint | ≤ 10 s | 4.2 s |
| Cold first seek / cold reopen, full day | ≤ 60 s to state and ≤ 90 s including browser delivery | 56.8 s headless; 70–95 s desk |
| Forward seek with delivery to 12/6/3 windows (warmed) | ≤ 20 s | 15.4–15.9 s warmed, 63.5 s cold |

A budget miss is a defect for the final acceptance wave, not a reason to change the budget without Kevin.

<a id="build-map"></a>
## Build map

| Batch | Definitions |
|---|---|
| `feat/own-studies-step11a` (flow; after step 6 DOM/MBO) | F08.06/E08 TD Pace & Pressure · E10 TD Wall · F13.03/E15 TD Reload · F13.04/E16 TD Liquidity Scan · E19 cumulative iceberg/stop · E20 Liquidity Tracker and Regime (F12.04) · Speed of Tape, Speed of Tape (Instant) · Volume/Delta Sprint · Stop Spotter |
| `feat/own-studies-step11b` (context/chart) | F08.07/E09 TD Effort · E11 TD Opening Range Projections · E04 swing-leg profile completion · Auction Gap Tracker · Confluence Identifier · Divergence Detector · FVG Identifier · Gap Detector · Session Imbalance · Shift Candle · Swing Point · Volume Swing · Imbalance Rejector · Inverse Cyber Cycle two-line (or `feat/studies-step5` if it is still open) |
| `feat/own-studies-step11c` (options) | F14.04/E29 TD Hedging Profile · E28 TD GEX Heatmap and the chain-capture store |
| Other batches (defaults above) | F08.04, F08.05 → `feat/studies-step5`; F10.05 → `feat/tape-step6a`; F11.06 → `feat/dom-step6b`; F15.04 → `feat/pattern-step7b`; F16.01/F16.03/F16.05 → `feat/journal-step9a`; F18.04 → `feat/sessions-step10b`; budgets → final acceptance wave |

<a id="residuals-platform2"></a>
## Residual register definitions — batch `feat/residuals-platform2`

**Written October 22, 2026 (Claude, delegated by Kevin on October 21).** TradeDesk's own definitions for the register rows whose controls remained; a familiar name is a comparison reference only. Code: `src/core/registerstudies.mjs` (`REGISTER_STUDIES_VERSION` 1), chart study types `lib:<id>` (Studies dialog). Conventions C1–C10 apply: prices in ticks (shown × tick size), causal (the value at bar i uses bars ≤ i only), unknown is null, the newest bar is forming. Shared rules:

- **R1 Session profile.** A session's per-price volume from its bars' price rows (every side, unknown included). Bars without price rows are left out and counted.
- **R2 Value area.** Start at the POC; repeatedly compare the volume of the next two rows above with the next two rows below and add the larger pair (a tie adds the upper pair; at an edge, the remaining side, one row when only one remains) until the area holds ≥ VA % (default 70 %) of the total. VAH / VAL are its top and bottom rows.
- **R3 POC tie.** Equal largest rows: `low` the lowest (default, the profile levels' rule), `high` the highest, `center` the one nearest the profile's midpoint (then the lower); bar POCs also offer `close`, nearest the bar's close (then the lower).
- **R4 Nodes.** Rows smoothed ±s (mean of the rows present; default s = 0). A peak is a row larger than both neighbours (an edge row: than its one neighbour). **HVN** = the largest peak other than the POC with volume ≥ minPct % of the POC's (default 10). **LVN** = the smallest row strictly between the POC and the HVN (ties: nearest the POC). No HVN → no LVN.
- **R5 Touched.** A level is touched by the first later bar whose low ≤ level ≤ high.
- **R6 Revisited zone.** A zone made at bar i is revisited by the first later bar whose range overlaps it; it then stays drawn faded ("filled") or is hidden (setting).

<a id="important-levels"></a>
### Important Levels — `lib:tdimportant`
- **Purpose.** One study holding the session reference levels marked every day, each independently on/off and styled (Output styles).
- **Inputs.** Bars with their sessions, price rows (profile levels), the exchange session table (RTH open).
- **Calculation (each bar of session S).** *Prior*: the previous completed session's high, low, close (PDH / PDL / PDC) and its POC (R3 low), VAH, VAL (R2). *Open*: S's first traded price. *Current*: S's high / low so far. *Overnight*: high / low of S's bars before the RTH open. *Custom*: a typed price list (`5012.25; 5000 Big figure`). Option *until touched* (R5, from S's first bar): a prior or overnight level is drawn through the bar that touched it and ends after it.
- **States.** Prior, open and custom: confirmed from S's first bar. Current: provisional. Overnight: provisional before the RTH open, confirmed from it.
- **Drawn.** Step lines per session with right-edge labels; custom levels as labelled lines.
- **Validation.** S1 bars (o12 h20 l10 c15), (o15 h25 l14 c22); S2 bars (o21 h24 l18 c22), (o22 h30 l23 c29), (o29 h28 l26 c27). On S2: PDH 25, PDL 10, PDC 22, open 21; current high 24, 30, 30, low 18. Until touched: PDH 25 on S2 bars 0 and 1 (bar 1, 23–30, touches it), null on bar 2; PDL 10 stays. Overnight (CME, RTH 08:30 CT): a 17:00 CT bar h30 l20, then an 08:30 CT bar h35 l25 → ONH 30, ONL 20 on both.

<a id="absolute-levels"></a>
### Absolute Levels — `lib:tdabsolute`
- **Purpose.** Levels at fixed absolute prices, independent of sessions: a round-number grid, typed prices and the loaded extremes.
- **Calculation.** Grid step G in price units (0 = auto: 100 ticks); levels at every multiple of G, *major* when the multiple's index is divisible by M (default 4). At bar i: `below` = the largest grid level ≤ close[i], `above` = the next one up. Drawn grid: N levels each side (default 5): below − (N−1)·G … below and above … above + (N−1)·G, around the newest close. *Custom*: typed absolute prices. *Loaded extremes*: highest high / lowest low of the bars so far.
- **States.** Grid and custom levels are confirmed (they depend on no data); extremes are provisional (they may be exceeded).
- **Validation.** Tick 0.25, G 25 (100 ticks), close 5007.50 (20030) → below 5000 (20000; major, 200 ÷ 4), above 5025 (20100); N 2 → 19900, 20000, 20100, 20200. Close exactly 5000 → below 5000, above 5025. Custom "5012.25" → 20049.

<a id="delta-pct-highlight"></a>
### Delta % Highlight — `lib:tddeltapct`
- **Calculation.** Per bar Δ% = (buy − sell) ÷ volume × 100 (no-side volume in the denominator, as Bar statistics); null without sides. Highlighted when |Δ%| ≥ T (default 25), volume ≥ V (default 0) and the side filter (both / buy / sell) passes.
- **Drawn.** Δ% histogram in a lower pane; highlighted bars marked on the price pane (▲ under the low for buying, ▼ over the high for selling) with the value; the forming bar hollow.
- **Validation.** Volume 200, buy 130, sell 70 → +30 %: highlighted at T 25 ("+30%"), not at T 35, not with V 250, not with side "sell"; unknown sides → null, no mark.

<a id="ratio-highlight"></a>
### Ratio Highlight — `lib:tdratio`
- **Calculation.** From the bar's price rows: top ratio = ask volume at the high ÷ ask volume one tick below; bottom ratio = bid volume at the low ÷ bid volume one tick above. Null when the denominator is < V (default 1) or the bar has no sides / rows. Highlight *thin* when ratio ≤ W (default 0.3) and *heavy* when ratio ≥ H (default 3); 0 switches either off. Distinct from imbalances (diagonal within a bar) and from Unfinished Auction (both sides at the extreme).
- **Drawn.** Both ratios in a lower pane; marks at the high / low labelled "thin 0.20" / "heavy 3.50".
- **Validation.** Rows bid/ask 100 30/5, 101 60/20, 103 10/40, 104 2/8; low 100, high 104 → bottom 30 ÷ 60 = 0.5 (no mark); top 8 ÷ 40 = 0.2 → thin high. V 50 → top null (denominator 40).

<a id="bar-poc"></a>
### Bar POC — `lib:tdbarpoc`
- **Calculation.** Each bar's POC from its price rows by basis: volume (all sides), bid, ask, or delta (largest |ask − bid|); ties by R3 (low / high / close). Option *naked*: a bar POC not traded by a later bar (R5) extends right until traded; at most K newest (default 20).
- **Drawn.** The POC series as a line (hide it in Output styles), optional marks at each POC, naked lines (faded once traded).
- **Validation.** Rows 100 10/20 (30), 101 25/5 (30), 102 3/4 (7), close 102: volume tie → low 100, high 101, close 101; bid → 101; ask → 100; delta → 101 (|5 − 25| = 20). Naked (tie high): POC 101 at bar 0; bar 1 103–106 → open; bar 2 low 101 → traded at bar 2.

<a id="delta-cvd-variants"></a>
### Delta Bar / CVD variants — `lib:tdcvd`
- **Calculation.** Mode *delta*: per bar buy − sell; high / low = the intrabar maximum / minimum running delta (tape-built bars). Mode *cvd*: cumulative from the reset; open = previous close, close = open + delta, high = open + max(0, intrabar max), low = open + min(0, intrabar min) (the CVD candles' rule). Reset: chart session reset, session, none, or trading week. After a bar without sides the cumulative value is unknown until the next reset (C2). Style: histogram, line, or band (close plus high and low lines).
- **Validation.** Deltas +50, −20, +30 (session 1), +10 (session 2): session reset → 50, 30, 60, 10; none → 50, 30, 60, 70; delta → 50, −20, 30, 10. Intrabar max 60 and min −5 at CVD open 0 → high 60, low −5.

<a id="imbalance-tracker"></a>
### Imbalance Tracker — `lib:tdimbtrack`
- **Calculation.** Stacked imbalances of each bar by the footprint's rule (ratio, default 3; minimum volume, default 5; stacked rows, default 3; diagonal or horizontal; zero policy). Filters: side (both / buy / sell). A zone extends right until revisited (R6); optionally ends at the next session, or expires after A bars (0 = never); at most K newest (default 50); revisited zones faded or hidden.
- **Validation.** Rows bid/ask 100 10/0, 101 10/40, 102 10/40, 103 5/40 → buy imbalances 101, 102, 103 (40 ≥ 3 × 10) → zone 101–103; side "sell" → none; bar 1 110–115 → open; bar 2 low 102 → revisited at bar 2; A 1 → expired at bar 1 instead.

<a id="unfinished-auction"></a>
### Unfinished Auction — `lib:tdunfinished`
- **Calculation.** A bar's high (low) is unfinished when bid and ask both traded at it, each ≥ V (default 1). It stays open until a later bar trades beyond it (above a high, below a low); optionally ends at the next session or after A bars; side filter (both / highs / lows); repaired ones faded or hidden; at most K newest.
- **Validation.** High 105 with bid/ask 3/2 → unfinished at V 1, not at V 3; next bar high 106 → repaired at bar 1; low 100 with ask 0 → finished.

<a id="market-statistics"></a>
### Market Statistics — `lib:tdmstats`
- **Calculation.** Cumulative from the reset (chart session reset, session, none, or the last N bars): volume, delta, Δ%, buy ÷ sell, volume per minute and trades per minute over the elapsed source time (the first bar's start → this bar's last print), average trade size. Quality outputs: unknown-side share of volume (%) and bars without price rows. `value` is the chosen statistic; quality is always reported. A bar without sides makes delta, Δ% and buy ÷ sell unknown until the next reset.
- **Validation.** Bar 0: start 0, last print 30 s, volume 100 (buy 60, sell 30, 10 unknown), 20 trades; bar 1: start 60 s, last print 120 s, volume 50 (buy 10, sell 40), 10 trades. Bar 0: 100 ÷ 0.5 min = 200/min, delta 30, Δ% 30, buy/sell 2, unknown 10 %. Bar 1: 150 ÷ 2 = 75/min, delta 0, Δ% 0, buy/sell 1, unknown 6.667 %, average trade 5.

<a id="on-candle-stats"></a>
### On Candle Stats — `lib:tdcandlestats`
- **Calculation.** Up to three per-bar statistics (volume, delta, Δ%, trades, buy, sell, duration s) written next to each bar, above the high or below the low; bars with volume < V skipped; every Nth bar (default 1, counted from the first bar). Numbers ≥ 1,000 shown in k with one decimal; delta and Δ% signed; unknown "—".
- **Validation.** Volume 1,234, delta +60 → "V 1.2k · Δ +60"; Δ% → "Δ% +4.9".

<a id="overlay-chart"></a>
### Overlay Chart — `lib:tdoverlay`
- **Calculation.** A higher period P (minutes, counted from the session open) of the same instrument: at each bar its period's open, high, low and close so far (provisional until the period ends) and midpoint; plus the previous completed period's high and low. Scope: only the newest N sessions drawn (0 = all; display only).
- **Validation.** P 2, one-minute bars (o10 h12 l9 c11), (o11 h14 l10 c13), (o13 h13 l8 c9), (o9 h15 l9 c14): period A high 12, 14, low 9; period B open 13, high 13, 15, low 8, close 9, 14, previous high 14, previous low 9.

<a id="annotations-overlay"></a>
### Annotations Overlay — `lib:tdnotes`
- **Calculation.** Its own list of notes "YYYY-MM-DD HH:MM | price | text" (exchange time; ";" between notes), each placed at the bar its time falls in (the last bar starting at or before it) and shown from that bar once its last print has reached the note's time, else from the next bar (a note ahead of the data is not shown yet); scope all or the newest session (drawing only); notes before the loaded bars are counted, not drawn. Independent of the chart's drawings. Copy / import: the list is the study's setting — "Save these settings" puts it in the indicator library, from which any chart adds it.
- **Validation.** CME, "2026-10-12 08:30 | 5012.25 | Open drive" → 13:30Z (CDT), placed at the bar starting 13:30Z, tick 20049 at 0.25; a note on 2026-10-01 with bars from 2026-10-12 → outside 1.

<a id="text-on-chart"></a>
### Text on Chart — `lib:tdtext`
- **Calculation.** One text pinned to a price (0 = the newest close) at the newest bar or the newest session's first bar, optionally with a line to the right edge. A separate study, so each text has its own settings, name and visibility.
- **Validation.** "Watch 5000" at 5000 (tick 20000), newest bar index 4 → label at (4, 20000); price 0 with close 20010 → (4, 20010).

<a id="profile-values"></a>
### E05 Profile Values — `lib:tdprofvals`
- **Calculation.** The R1 profile of the current session (developing at each bar) or the prior completed session (constant through the session): POC (R3 tie rule), VAH / VAL (R2), HVN / LVN (R4), profile high / low and midpoint — each output independently on/off and styled.
- **Validation.** Rows 100:10, 101:30, 102:50, 103:20, 104:40, 105:5 (155) → POC 102; VA 70 % (108.5): above pair 103 + 104 = 60 > below 101 + 100 = 40 → 102–104 holds 110 → VAH 104, VAL 102; HVN 104 (40 ≥ 10 % of 50), LVN 103; high 105, low 100, mid 102.5.

<a id="study-units"></a>
### F08.03 settings and units of the conventional register
Every conventional study's settings are named in words with their unit (bars, ticks, price units, × ATR, %, on/off), and the Studies dialog lists each output's unit for the chosen input (price, price difference, contracts, count, unit-free), from `outputUnit` (docs/STUDIES.md#units); nothing is recomputed and saved settings keep their keys. Validation: RSI → "RSI — unit-free"; ATR → "ATR — price difference"; SMA (`ma`) of volume → "Average — contracts"; Bollinger `length` → "Length (bars)".
